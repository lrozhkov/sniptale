![Sniptale. Snip the web. Tell the story.](docs/assets/sniptale-github.webp)

[![Release](https://img.shields.io/github/v/release/lrozhkov/sniptale?sort=semver&label=Release)](https://github.com/lrozhkov/sniptale/releases/latest) [![License](https://img.shields.io/github/license/lrozhkov/sniptale?label=License)](LICENSE) [![Release workflow](https://img.shields.io/github/actions/workflow/status/lrozhkov/sniptale/release.yml?label=Release%20workflow)](https://github.com/lrozhkov/sniptale/actions/workflows/release.yml) [![Coverage](https://coveralls.io/repos/github/lrozhkov/sniptale/badge.svg?branch=main)](https://coveralls.io/github/lrozhkov/sniptale?branch=main)

Capture a page, annotate an image or record a workflow in Chrome. Use the same Library to turn your captures into videos, illustrated guides and interactive tours. The core tools run in the browser without an account or a hosted service.

[Install the extension](#installation) · [Build from source](#build-from-source) · [Read the documentation](docs/README.md)

> **Alpha software.** Project and archive formats can change. Keep a separate backup of important work.

## Features

| Task | What you can do |
| --- | --- |
| Capture a page | Capture a region, the visible area or the full page. Use a quick action to repeat a capture with the same destination. |
| Review a design | Attach comments and marks to page elements. Inspect typography, borders and spacing. Copy an element path for a colleague. |
| Edit an image | Crop a screenshot, adjust layers, apply blur and add callouts. Save the editable document or export the result. |
| Record a workflow | Record a tab, region, window, display or webcam. Audio sources depend on your browser and operating system. |
| Review a recording | Open **Annotate and quick edit** from the Library. Add timed comments, mark regions and save an edited copy. |
| Edit video | Arrange clips, audio, overlays and subtitles on a timeline. Export a clip, range or project to MP4 or WebM if your device supports the codec. |
| Write a guide | Combine captured steps, images or video frames. Export HTML or a Markdown archive with images. Use the print dialog for PDF. |
| Build a tour | Link slides with hotspots. Add narration, timing and navigation. Export a self-contained HTML player. |
| Keep a reference | Export content as Markdown or JSON. A web snapshot preserves a screenshot and a sanitized document for read-only inspection. |
| Organize work | Search, tag and filter the Library. Restore selected work from a ZIP backup. Use Drafts for unfinished work. |

Choose English or Russian and a light, dark or system theme. Customize shortcuts, context menus and presets in Settings.

## Installation

This page describes the source tree. A published version can have fewer features. Check the minimum Chrome version in the [generated project facts](docs/engineering/project-facts.md).

1. Download `sniptale_<version>_<date>.zip` from the [latest GitHub release](https://github.com/lrozhkov/sniptale/releases/latest).
2. Extract the archive.
3. Open `chrome://extensions`.
4. Enable **Developer mode**.
5. Select **Load unpacked**.
6. Select the directory that contains `manifest.json`.

Open Sniptale from the browser toolbar. Grant access to a page, microphone or camera when the selected action requires it. Configure browser shortcuts at `chrome://extensions/shortcuts`.

## Build from source

Use the Node.js version in [`.nvmrc`](.nvmrc) and the `packageManager` version in [`package.json`](package.json). The [build](apps/extension/vite.config.ts) requires the modified Mediabunny files. Repeat normalization after each clean dependency installation.

```sh
git clone https://github.com/lrozhkov/sniptale.git
cd sniptale
npm ci --ignore-scripts
npm run dependencies:normalize
npm run build:release
```

Load `dist/` through **Load unpacked**. After a rebuild, reload the extension on the same page. For local development, start Vite with `npm run dev`. See [WSL setup](docs/tooling/wsl-setup.md) for environment requirements.

### Set up an agent

For each new clone or worktree, install dependencies and run `npm run agents:install` from that checkout's root. Read the installed `AGENTS.md` before you start work. See [agent setup](docs/tooling/wsl-setup.md#repository-agent-setup) for the archive contents and conflict handling.

## Local data and privacy

The extension keeps settings, captures, projects and drafts in the browser profile. Export a Library backup before you remove the extension or clear browser data. Optional integrations and some snapshot operations can send data over the network. Check [data handling](docs/security/data-handling.md) and [browser permissions](docs/security/manifest-permissions.md) before you enable them.

## Project structure

- `apps/extension/` contains the Manifest V3 extension and its build inputs.
- `apps/editor/` contains the editor CLI, MCP server and [editor skill](apps/editor/skills/sniptale-editor/SKILL.md).
- `packages/` contains shared primitives, contracts, adapters and UI components.
- `tooling/` contains development, test and release tools.

Use the [repository overview](docs/architecture/repository-overview.md) to find a source directory.

## Documentation and contributing

Start with the [documentation index](docs/README.md). Read [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md) before you submit a report or proposal. Report vulnerabilities privately as described in [SECURITY.md](.github/SECURITY.md).

## License

Copyright (C) 2026 Lev Rozhkov.

Sniptale uses the [GNU Affero General Public License v3 or later](LICENSE) (`AGPL-3.0-or-later`). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for third-party notices.
