const assert = require("node:assert/strict");
const { execFile } = require("node:child_process");
const fs = require("node:fs/promises");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { promisify } = require("node:util");

const execute = promisify(execFile);
const cli = path.resolve(__dirname, "../skills/contextweave-scientific-figure/scripts/export_session_asset.cjs");
const { FORMAT_MAP, SUPPORTED_FORMATS, resolveFormat } = require(cli);
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 60">' +
  '<g class="c2FtcGxl"><rect x="3" y="4" width="48" height="22"/><text y="14">Sample</text></g></svg>';

async function workspace(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "scientific motion "));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const input = path.join(dir, "structured input.svg");
  await fs.writeFile(input, svg);
  return { dir, input };
}

async function invoke(args, env = {}) {
  const options = { env: { ...process.env, CW_API_BASE_URL: "https://offline.invalid",
    CONTEXTWEAVE_MCP_API_KEY: "", ...env }, encoding: "utf8", timeout: 60000 };
  try {
    const { stdout, stderr } = await execute(process.execPath, [cli, ...args], options);
    return { code: 0, stdout, stderr };
  } catch (error) {
    return { code: error.code, stdout: error.stdout, stderr: error.stderr };
  }
}

function result(run, code = 0) {
  assert.equal(run.code, code, run.stderr + run.stdout);
  return JSON.parse(run.stdout);
}

async function assertOfflineAssets(data, dir) {
  assert.equal(data.mode, "local_host");
  assert.equal(await fs.readFile(data.saved_svg_file, "utf8"), svg);
  assert.equal(JSON.parse(await fs.readFile(data.saved_storyboard_file, "utf8")).schema, "cw-presentation-motion-v1");
  assert.match(await fs.readFile(data.saved_motion_html_file, "utf8"), /window\.CWPlayer/);
  assert.match(await fs.readFile(data.saved_srt_file, "utf8"), /00:00:00,000 -->/);
  assert.equal(path.dirname(data.saved_motion_html_file), dir);
}

test("existing and local format aliases resolve through the public exports", () => {
  const expected = {
    svg: "svg", vsdx: "vsdx-native", "vsdx-native": "vsdx-native", pptx: "pptx-native",
    "pptx-native": "pptx-native", "pptx-svg": "pptx-svg", "pptx-legacy": "pptx",
    video: "local-video", mp4: "local-video", "motion-html": "local-motion-html",
  };
  assert.deepEqual(FORMAT_MAP, expected);
  assert.deepEqual(SUPPORTED_FORMATS, Object.keys(expected));
  for (const [name, format] of Object.entries(expected)) assert.equal(resolveFormat(name), format);
  assert.equal(resolveFormat("unknown"), null);
  assert.equal(resolveFormat("constructor"), null);
});

test("help and environment check work without an input or a connection", async () => {
  for (const flag of ["-h", "--help"]) {
    const run = await invoke([flag]);
    assert.equal(run.code, 0);
    assert.match(run.stdout, /--svg_file/);
    assert.match(run.stdout, /--video_stage/);
  }
  const env = result(await invoke(["--video_stage", "check"]));
  assert.equal(env.python_ok, true);
  assert.equal(env.can_render_html, true);
  assert.equal(typeof env.can_render_mp4, "boolean");
});

test("old or missing interpreters produce an actionable local error", async (t) => {
  const { dir } = await workspace(t);
  const probe = path.join(dir, "old-python.cjs");
  await fs.writeFile(probe, 'require("node:child_process").spawnSync = () => ({ status: 0, stdout: "3.9" });');
  const run = await invoke(["--video_stage", "check"],
    { NODE_OPTIONS: '--require "' + probe.replaceAll("\\", "/") + '"' });
  const data = result(run, 1);
  assert.equal(data.mode, "local_host");
  assert.equal(data.error.code, "LOCAL_PYTHON_MISSING");
  assert.equal(data.error.recoverable, true);
  assert.match(data.error.message, /3\.10\+.*CW_PYTHON/);
});

test("offline inspect decodes a non-plate SVG and never loads the client module", async (t) => {
  const { dir, input } = await workspace(t);
  const stub = path.join(dir, "offline.cjs");
  await fs.writeFile(stub, [
    'const Module = require("node:module");',
    'const load = Module._load;',
    'Module._load = function(name, ...args) {',
    '  if (name.endsWith("cw_client.cjs")) throw Error("offline mode loaded the cloud client");',
    '  return load.call(this, name, ...args);',
    '};',
  ].join("\n"));
  const data = result(await invoke(["--svg_file", input, "--video_stage", "inspect"],
    { NODE_OPTIONS: '--require "' + stub.replaceAll("\\", "/") + '"' }));
  assert.equal(data.status, "ok");
  assert.equal(data.stage, "inspected");
  assert.equal(data.mode, "local_host");
  assert.equal(data.svg_file, input);
  assert.equal(data.inventory.plate, null);
  assert.equal(data.inventory.nodes[0].id, "sample");
});

test("motion-html and the scaffold-first MP4 flow deliver the editable draft, player and captions", async (t) => {
  const { dir, input } = await workspace(t);
  for (const format of ["motion-html", "mp4"]) {
    const args = ["--format", format, "--svg_file", input, "--output_dir", dir, "--output_name", format];
    const data = result(await invoke(args));
    assert.equal(data.status, "ok");
    await assertOfflineAssets(data, dir);
    assert.equal(data.saved_mp4_file, undefined);
    if (format === "mp4") {
      assert.equal(data.stage, "scaffold_ready");
      assert.match(data.next_step, /headlines.*beats.*narration/i);
      assert.match(data.next_step, /--svg_file.*--storyboard_file.*--format mp4/);
    }
  }
});

test("session video uses only the existing session export and SVG download", async (t) => {
  const { dir } = await workspace(t);
  const requests = [];
  const server = http.createServer(async (req, res) => {
    requests.push([req.method, req.url]);
    if (req.url === "/export-session") {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      if (body.session_id !== "session-fixture" || body.format !== "svg" || req.headers["x-skill-version"] !== "1.8.1") {
        res.writeHead(400).end();
        return;
      }
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ status: "ok", format: "svg", download_url: "/session/export?format=svg",
        html_url: origin + "/unused.html", pptx_url: origin + "/unused.pptx" }));
    } else if (req.url === "/session/export?format=svg") {
      res.setHeader("Content-Type", "image/svg+xml");
      res.end(svg);
    } else {
      res.writeHead(404).end();
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = "http://127.0.0.1:" + server.address().port;
  const data = result(await invoke(["--session_id", "session-fixture", "--format", "video",
    "--output_dir", dir, "--output_name", "session video"],
    { CW_API_BASE_URL: origin, CW_ALLOW_LOCALHOST: "1", NO_PROXY: "127.0.0.1", CW_REQUEST_MAX_RETRIES: "1" }));
  assert.deepEqual(requests, [["POST", "/export-session"], ["GET", "/session/export?format=svg"]]);
  assert.equal(data.stage, "scaffold_ready");
  await assertOfflineAssets(data, dir);
});

test("a Python environment with no pip packages still delivers HTML and SRT on an MP4 dependency error", async (t) => {
  const { dir, input } = await workspace(t);
  const host = result(await invoke(["--video_stage", "check"]));
  const venv = path.join(dir, "stdlib only");
  await execute(host.python_executable, ["-m", "venv", "--without-pip", venv]);
  const env = { CW_PYTHON: path.join(venv, ...(process.platform === "win32" ? ["Scripts", "python.exe"] : ["bin", "python"])),
    PYTHONPATH: "", PYTHONNOUSERSITE: "1" };
  const args = ["--svg_file", input, "--output_dir", dir, "--output_name", "offline"];
  const fallback = result(await invoke([...args, "--format", "mp4", "--auto_render", "true"], env), 1);
  assert.equal(fallback.status, "error");
  assert.equal(fallback.error.code, "LOCAL_VIDEO_DEPS_MISSING");
  assert.equal(fallback.error.recoverable, true);
  assert.ok(fallback.error.missing_deps.includes("playwright"));
  assert.ok(fallback.error.install_commands.length);
  await assertOfflineAssets(fallback, dir);
  const story = JSON.parse(await fs.readFile(fallback.saved_storyboard_file, "utf8"));
  story.bgm = { enabled: true, style: "tech-pulse" };
  await fs.writeFile(fallback.saved_storyboard_file, JSON.stringify(story));
  const html = result(await invoke([...args, "--format", "motion-html", "--storyboard_file", fallback.saved_storyboard_file], env));
  await assertOfflineAssets(html, dir);
});
