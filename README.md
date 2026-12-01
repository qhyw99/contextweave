# ContextWeave

ContextWeave gives AI agents tools for drawing scientific figures, software architecture diagrams and infographics. The Scientific Figure & Video skill routes a paper abstract, methods section or research outline to one of 14 interdisciplinary templates. It keeps the figure’s labels and relationships addressable as the host agent turns them into an animated explanation. [Scientific skill guide](skills/contextweave-scientific-figure/README.md)

| Export | What you can do with it |
| --- | --- |
| SVG | Place a vector figure in a manuscript or reuse the structured SVG offline. |
| Native PowerPoint `.pptx` | Edit slide shapes, labels and connectors in PowerPoint. |
| Native Visio `.vsdx` | Continue editing the diagram in Visio. |
| Host-rendered animated video | Present the figure as an H.264 `.mp4`, an offline interactive HTML walkthrough and synchronized `.srt` captions. |

Install the scientific skill using either registry.

```sh
npx skills add qhyw99/contextweave --skill contextweave-scientific-figure
clawhub install contextweave-scientific-figure
```

With an existing SVG, the host agent can author a storyboard and build the offline player locally with Python. MP4 encoding adds a local browser and FFmpeg. An existing ContextWeave session can supply the source SVG. [Local video export](skills/contextweave-scientific-figure/references/ops/local-video-export.md)

Other skills in this repository cover [software architecture](skills/interactive-architecture-diagram/SKILL.md) and [interactive infographics](skills/interactive-infographic/SKILL.md). Each package lives under `skills/<skill-name>/`. [MIT license](LICENSE)

## 中文简介

ContextWeave 科研配图与动画技能覆盖 14 类跨学科模板，可导出 SVG、原生 PPTX、原生 Visio 和本机生成的动画视频。提供已有 SVG 即可在本机编排分镜、预览离线 HTML、生成 SRT 字幕并编码 MP4。已有会话也可下载 SVG 后继续。上方两条命令任选其一即可安装。[科研技能入口](skills/contextweave-scientific-figure/SKILL.md)

## SkillHub 安全发布

仓库内置 `skillhub-safe-release`，将发布拆成自动预检和人工确认两个阶段。

首次启用提交 Hook：

```bash
python skills/skillhub-safe-release/scripts/skillhub_release.py install-hook
```

启用后，每次提交若包含 `skills/<name>/` 下的暂存变更，`pre-commit` 会针对暂存区快照执行 SkillHub `dry-run`。Hook 不会执行 `git push` 或正式发布。

手动预检和正式发布：

```bash
python skills/skillhub-safe-release/scripts/skillhub_release.py dry-run skills/interactive-architecture-diagram
python skills/skillhub-safe-release/scripts/skillhub_release.py release skills/interactive-architecture-diagram
```

`release` 会再次预检并要求人工确认；确认后先执行 `git push`，push 成功后才会正式发布到 SkillHub。
