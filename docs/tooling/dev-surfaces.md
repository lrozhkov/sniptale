# Development surfaces

Use `dev:ui` for the installed extension behavior in a temporary Chromium profile. Use `dev:surface` to open a page with browser adapters, load a fixture or collect diagnostics. Run the commands from the repository root.

## Live components

```sh
npm run dev:surface -- components
```

Open the loopback URL that the launcher prints. To select Russian and a specific port, run `npm run dev:surface -- components --locale ru --port 8791`. The [live catalog](../../apps/extension/src/design-system/) shows the components and their examples. Check [parity tests](../../apps/extension/src/design-system/parity/) for the behavior they cover. Then check the interaction on the actual product screen.

## Release UI

```sh
npm run qa:e2e:install
npm run dev:ui -- image-editor
```

The [watcher](../../tooling/dev-surface/release-watch.ts) accepts one profile. The default is `image-editor`. Other choices are `video-editor`, `scenario-editor`, `gallery-editor`, `library`, `popup` and `settings`.

The watcher builds in release mode. After a successful rebuild, it reloads the extension and restores open extension tabs at their current URLs. A failed build leaves the last successful version available. Saved work persists across reloads. Closing Chromium or pressing Ctrl+C ends the session and removes the temporary profile.

For separate release UI checks, run `npm run build:release` followed by `npm run qa:ui:release`. If you set `SNIPTALE_EXTENSION_BUILD_DIR`, point it at `dist/` for the checks. The [release setup](../../tooling/test/e2e/support/require-release-ui-artifact.mjs) rejects harness pages.

## Fixture and diagnostic surfaces

```sh
npm run dev:surface -- list
npm run dev:surface -- gallery-editor --fixture .tmp/project-backup.zip
npm run dev:surface -- image-editor --id IMAGE_ID
npm run dev:surface -- video-editor --id PROJECT_ID
npm run dev:surface -- settings --locale ru --theme light
```

Replace the example paths and IDs with your test data. The [profile list](../../tooling/dev-surface/profiles.mjs) also includes `components`, `image-inspector` and `content-preparation`. The [launcher](../../tooling/dev-surface/cli.mjs) prints the URL and checkout path. It starts a background server on port 4188 by default. To keep a new server in the terminal, add `--foreground`.

- Select `--locale en` or `--locale ru` and `--theme light` or `--theme dark`. In source mode, Settings resets mock values on reload. Browser speech input appears unavailable.
- Use `--fixture` with a supported media backup. An extension ZIP cannot supply project data. An invalid archive blocks entry without a generated substitute. Successful imports retain local edits across reloads.
- Use `--id` to select an existing item. The standalone video editor accepts a Review workspace ID. Without an ID, the page can select an existing item. Inspect `window.__sniptaleDevSurface` for the selected ID, preparation status, dimensions and errors.
- Use `--library-demo` only with the source `library` profile and no `--id`.

## Source and built modes

Source mode reloads updated code and maintains a separate build for the annotation sandbox. A manual browser needs no Playwright session.

```sh
npm run qa:e2e:build
npm run dev:surface -- library --mode built --build-dir .tmp/e2e-builds/test
```

The default built directory contains the test harness. If the launcher reports a missing entry, check the selected directory and build mode.

For a production build, run `npm run build`. Then use `npm run dev:surface -- library --mode built --build-dir dist`. Only `library` and `gallery-editor` support this mode. Import backups through Gallery. For a test video project, you can also specify `--seed-archive` with a nonempty ZIP up to 64 MiB. Open the printed seed URL. The [seed page](../../tooling/dev-surface/prod-seed.ts) checks the digest and reopens or imports the project without overwriting existing items. Production builds refuse `--fixture`.

## Managed diagnostics

```sh
npm run dev:surface -- gallery-editor --fixture .tmp/project-backup.zip \
  --viewport 1280x560 --screenshot --errors --trace
npm run dev:surface -- video-editor --id PROJECT_ID --time 2 --screenshot
npm run dev:surface -- image-editor --id IMAGE_ID --tool Rectangle --screenshot
```

[Diagnostics](../../tooling/dev-surface/diagnostics.mjs) require Playwright Chromium. The browser sets DPR 1 and a [CSS viewport](../../tooling/test/e2e/support/browser-viewport.ts) before navigation. The default is 1920×900. A manual tab controls its own viewport. The viewport and composition can have different dimensions.

- `--time` accepts nonnegative seconds within the Review timeline for `gallery-editor` and `video-editor`. The browser clicks the ruler. The allowed difference is the greater of 0.05 seconds and the duration of two timeline pixels.
- `--tool` and `--inspector` accept exact accessible button names in those profiles, `image-editor` and `image-inspector`. Missing, ambiguous or disabled controls fail the check. Unsupported options fail before the browser starts.
- Managed Review sessions choose Advanced editing when the chooser appears. Manual sessions retain the choice.

Successful runs write `summary.json` under `.tmp/dev-surface/runs/<run>/`. The capture options add `screenshot.png`, `errors.json` and `trace.zip`. Inspect the error count and the visible result. Profiles persist by port. Close an active managed session before you reuse its profile. Keep test data, traces and profiles private.

## Inspect and stop

```sh
npm run dev:surface -- status
npm run dev:surface -- stop
npm run dev:surface -- stop --port 8791
```

Use the server's port for both commands. The launcher checks the stored identity and token against the live server. It refuses to stop an unverified process. Stop the owning server or select another port before changing mode, build directory, demo setting or archive. Shutdown closes the server and its watchers.
