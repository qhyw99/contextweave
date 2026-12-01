"""Portable, offline regression tests for the scientific skill's host renderer."""
import base64
import importlib.util
import json
from pathlib import Path
import subprocess
import sys

import pytest


ENGINE = (Path(__file__).resolve().parents[1] / "skills" / "contextweave-scientific-figure"
          / "scripts" / "render_motion_video.py")
spec = importlib.util.spec_from_file_location("scientific_motion", ENGINE)
motion = importlib.util.module_from_spec(spec)
spec.loader.exec_module(motion)


def cli(*args, stdlib=False):
    flags = ["-S"] if stdlib else []
    return subprocess.run([sys.executable, *flags, "-X", "utf8", str(ENGINE), *map(str, args)],
                          capture_output=True, text=True, encoding="utf-8", check=True)


def diagram(tmp_path, label):
    def encoded(cw_id):
        return base64.urlsafe_b64encode(cw_id.encode()).decode()

    svg = tmp_path / "workflow.svg"
    svg.write_text(f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="-20 -10 220 120">
      <g class="{encoded("source")}" transform="translate(-10 2)">
        <rect width="50" height="20"/><text y="16">{label}</text></g>
      <g class="{encoded("target")}"><rect x="135" y="50" width="50" height="25"/>
        <g data-label-paint="1" aria-label="Readout"/></g>
      <g class="{encoded("(source -> target)[0]")}">
        <path class="connection" d="M 30 15 L 150 62"/></g></svg>''', encoding="utf-8")
    return svg


def test_check_env_reports_stdlib_capability():
    env = json.loads(cli("--check-env", stdlib=True).stdout)
    assert env["python_ok"] and env["can_render_html"]
    assert env["python_version"].startswith(str(sys.version_info.major))
    assert set(env["modules"]) == {"playwright", "pillow", "imageio_ffmpeg", "edge_tts", "numpy", "scipy"}
    assert not env["can_render_mp4"]
    assert {"playwright", "pillow"} <= set(env["missing_for_mp4"])
    assert any("pip install" in cmd for cmd in env["install_commands"])


@pytest.mark.parametrize(("platform", "candidate"), [
    ("darwin", "/Applications/Chromium.app/Contents/MacOS/Chromium"),
    ("win32", "user-apps/Google/Chrome/Application/chrome.exe"),
    ("linux", "/system/chromium-browser"),
])
def test_browser_discovery(monkeypatch, platform, candidate):
    monkeypatch.setattr(sys, "platform", platform)
    monkeypatch.setenv("CW_BROWSER_PATH", "unavailable")
    monkeypatch.setenv("LOCALAPPDATA", "user-apps")
    monkeypatch.setattr(Path, "is_file", lambda path: path.as_posix() == candidate)
    monkeypatch.setattr(motion.shutil, "which",
                        lambda name: candidate if platform == "linux" and name == "chromium-browser" else None)
    assert Path(motion.resolve_browser_executable()).as_posix() == candidate


def test_browser_override_and_bundled_fallback(monkeypatch, tmp_path):
    override = tmp_path / "custom browser"
    override.touch()
    monkeypatch.setenv("CW_BROWSER_PATH", str(override))
    assert motion.resolve_browser_executable() == str(override)
    override.unlink()
    monkeypatch.setattr(Path, "is_file", lambda path: False)
    monkeypatch.setattr(motion.shutil, "which", lambda name: None)
    assert motion.resolve_browser_executable() is None


def test_ffmpeg_discovery(monkeypatch, tmp_path):
    from types import SimpleNamespace
    override = tmp_path / "custom encoder"
    override.touch()
    monkeypatch.setenv("CW_FFMPEG_PATH", str(override))
    monkeypatch.setattr(motion.shutil, "which", lambda name: "/system/ffmpeg")
    assert motion.resolve_ffmpeg_executable() == str(override)
    override.unlink()
    assert motion.resolve_ffmpeg_executable() == "/system/ffmpeg"
    monkeypatch.setattr(motion.shutil, "which", lambda name: None)
    monkeypatch.setitem(sys.modules, "imageio_ffmpeg", SimpleNamespace(get_ffmpeg_exe=lambda: "/bundle/ffmpeg"))
    assert motion.resolve_ffmpeg_executable() == "/bundle/ffmpeg"
    monkeypatch.setitem(sys.modules, "imageio_ffmpeg", None)
    assert motion.resolve_ffmpeg_executable() is None


@pytest.mark.parametrize(("label", "lang", "voice"), [
    ("Sample", "en", "en-US-AndrewMultilingualNeural"),
    ("样本", "zh", "zh-CN-YunxiNeural"),
])
def test_non_plate_inventory_scaffold_and_stdlib_html(tmp_path, label, lang, voice):
    svg = diagram(tmp_path, label)
    story_file = tmp_path / "draft.motion.json"
    inventory = json.loads(cli("--inspect-svg", svg, stdlib=True).stdout)
    assert inventory["plate"] is None
    assert [n["label"] for n in inventory["nodes"]] == [label, "Readout"]
    assert inventory["edges"][0]["target"] == "target"
    cli("--scaffold-storyboard", "--svg", svg, "--out", story_file, "--lang", "auto", stdlib=True)
    story = json.loads(story_file.read_text(encoding="utf-8"))
    assert story["lang"] == lang
    assert story["tts"]["provider"] == "edge-tts" and story["tts"]["voice"] == voice
    assert "content_plate_crop" not in story and "@plate_crop" not in story_file.read_text(encoding="utf-8")
    assert story["scenes"][0]["camera_targets"] == ["@all_content"]
    html = tmp_path / "motion.html"
    motion.build_html(svg, story_file, html)
    assert label in html.read_text(encoding="utf-8")
    cli("--scaffold-storyboard", "--svg", svg, "--out", story_file, "--tts-voice", "custom", stdlib=True)
    assert json.loads(story_file.read_text(encoding="utf-8"))["tts"]["voice"] == "custom"


def test_missing_music_dependencies_leave_playable_html(tmp_path):
    svg = diagram(tmp_path, "Sample")
    story_file = tmp_path / "draft.json"
    cli("--scaffold-storyboard", "--svg", svg, "--out", story_file, stdlib=True)
    result = cli("--svg", svg, "--storyboard", story_file, "--out-html", tmp_path / "motion.html",
                 "--out-srt", tmp_path / "motion.srt", "--bgm-style", "tech-pulse", stdlib=True)
    assert "without BGM" in result.stderr and "numpy" in result.stderr.lower() and "scipy" in result.stderr.lower()
    assert (tmp_path / "motion.srt").stat().st_size > 0
    assert '<audio id="cw-narration-audio"' not in (tmp_path / "motion.html").read_text(encoding="utf-8")


def test_flat_labels_and_structural_edge_types(tmp_path):
    svg = tmp_path / "graph.svg"
    groups = []
    for arrow in ("->", "<-", "<->", "--"):
        encoded = base64.b64encode(f"(a {arrow} b)[0]".encode()).decode()
        groups.append(f'<g class="{encoded}"><path d="M0 0L50 30"/></g>')
    svg.write_text('<svg xmlns="http://www.w3.org/2000/svg" viewBox="-5 -5 60 40"><text>流程</text>'
                   + "".join(groups) + "</svg>", encoding="utf-8")
    inventory = motion.inspect_svg(svg)
    assert inventory["detected_lang"] == "zh"
    assert [(e["source"], e["target"]) for e in inventory["edges"]] == [
        ("a", "b"), ("b", "a"), ("a", "b"), ("a", "b")]


def test_opt_in_speech_retimes_captions_and_emits_clean_json(tmp_path, monkeypatch, capsys):
    import io
    import math
    import struct
    import wave

    if not motion.resolve_ffmpeg_executable():
        pytest.skip("FFmpeg is required for audio encoding.")
    svg = diagram(tmp_path, "样本")
    story_file = tmp_path / "authored.json"
    story = motion.scaffold_storyboard(svg)
    story["scenes"] = [dict(story["scenes"][0], narration="第一步", duration=1)]
    story_file.write_text(json.dumps(story), encoding="utf-8")
    # A synthesized fixture exercises the actual pacing, cache, subtitle and FFmpeg paths offline.
    audible = io.BytesIO()
    with wave.open(audible, "wb") as wav:
        wav.setparams((1, 2, 48000, 0, "NONE", ""))
        wav.writeframes(b"".join(struct.pack("<h", round(4200 * math.sin(i / 18))) for i in range(96000)))
    calls = []

    def speech(provider, text, model, voice, key, scene_id, lang, audio_dir):
        calls.append((provider, voice, lang))
        return audible.getvalue()

    monkeypatch.setattr(motion, "fetch_narration", speech)
    html, srt = tmp_path / "motion.html", tmp_path / "motion.srt"
    monkeypatch.setattr(sys, "argv", [str(ENGINE), "--svg", str(svg), "--storyboard", str(story_file),
                                     "--out-html", str(html), "--out-srt", str(srt), "--tts"])
    for _ in range(2):
        assert motion.main() == 0
        meta = json.loads(capsys.readouterr().out)
        assert meta["duration_seconds"] > 1 and Path(meta["audio_files"]["wav"]).is_file()
        assert 'src="data:audio/mpeg;base64,' in html.read_text(encoding="utf-8")
        assert "00:00:00,140 -->" in srt.read_text(encoding="utf-8")
    assert calls == [("edge-tts", "zh-CN-YunxiNeural", "zh")]


def test_non_plate_overview_and_cover_fit_all_visible_geometry(tmp_path):
    playwright = pytest.importorskip("playwright.sync_api")
    svg = diagram(tmp_path, "Sample")
    story_file, html = tmp_path / "draft.json", tmp_path / "motion.html"
    cli("--scaffold-storyboard", "--svg", svg, "--out", story_file,
        "--platform-preset", "x-16x9", "--cover-aspect", "16:9")
    motion.build_html(svg, story_file, html)
    with playwright.sync_playwright() as pw:
        try:
            browser = pw.chromium.launch(executable_path=motion.resolve_browser_executable())
        except playwright.Error as exc:
            if "Executable doesn't exist" in str(exc):
                pytest.skip("Install Playwright Chromium to exercise geometry.")
            raise
        page = browser.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        for mode, size in [("export", (1920, 1080)), ("cover", (1280, 720))]:
            page.set_viewport_size(dict(zip(("width", "height"), size)))
            page.goto(f"{html.as_uri()}?{mode}=1")
            page.wait_for_function("window.CWPlayer?.ready")
            assert page.evaluate("CWPlayer.stats()") == {"nodes": 2, "edges": 1}
            assert page.evaluate("""() => {
              CWPlayer.seek(0);
              const view = document.querySelector('#diagram-window').getBoundingClientRect();
              return [...document.querySelectorAll('#camera-rig svg > g[class]')].every(group => {
                const b = group.getBoundingClientRect();
                return b.width > 0 && b.height > 0 && b.left >= view.left && b.right <= view.right
                  && b.top >= view.top && b.bottom <= view.bottom;
              });
            }""")
            if mode == "cover":
                assert page.locator(".cover-hl-title").first.inner_text()
        assert errors == []
        browser.close()
