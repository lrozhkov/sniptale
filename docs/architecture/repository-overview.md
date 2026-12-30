# Repository overview

Sniptale contains a Chromium Manifest V3 extension and a local editor service. Use [code organization](code-organization.md) for dependency and placement rules.

## Product source map

Start at `apps/extension/src/` for the extension.

| Area | Source directories |
| --- | --- |
| Browser events and page interaction | `background`, `content` |
| Media and isolated execution | `camera-recorder`, `media-permission`, `offscreen`, `effect-runtime-sandbox`, `tour-preview-sandbox` |
| Pages | `popup`, `settings`, `gallery`, `design-system`, `web-snapshot-viewer` |
| Editing | `editor`, `video-editor`, `scenario-editor` |
| Cross-runtime application code | [App-core owners](code-organization.md#app-core-residency) |
| Reusable libraries outside the application | [Workspace packages](code-organization.md#package-roles) |

For the CLI, MCP server and local service, start at `apps/editor/`. The [editor skill](../../apps/editor/skills/sniptale-editor/SKILL.md) describes the client workflow. See [runtime contexts](runtime-contexts.md) for coordination with the extension.

## Tooling source map

- `apps/extension/build` owns the extension layout. `apps/extension/public` contains static assets.
- `tooling/test` owns browser tests, test pages, fixtures and shared test support.
- `tooling/qa` owns wrappers, guards and policy checks. `tooling/configs` contains machine policy and baselines.
- `tooling/release` packages artifacts and checks their contents. `tooling/agent-tooling` manages the [repository agent kit](../tooling/wsl-setup.md#repository-agent-setup).
- `tooling/backup` writes local archives to `.backup/`. Tools use `.tmp/` for generated output. Keep working notes and evidence in `tasks/`.

## Repository root

Keep a file at the root only when workspace discovery, an external tool, project conventions or release policy require that location. Put implementation in the applicable application, package or tooling directory. Put bundled license texts under `LICENSES/`. Update generated notices through their owner.

Use [package commands](../../package.json), [ignored paths](../../.gitignore) and [path policy](../../tooling/configs/qa/target-only-paths.data.json) to check a proposed location. Before adding an ignored root, check if an existing directory can hold the output. Keep local settings, agent copies, dependencies, caches and build output outside Git. Build policy sources remain tracked.
