# Web Snapshot smoke

Use this optional local check to compare a page with its saved copy in Viewer. For image processing, use the separate [Simplify laboratory](../../tooling/simplify-lab/README.md). Neither check replaces [required QA](operator-handbook.md).

Install [Playwright Chromium](wsl-setup.md#browser-smoke-prerequisites). If you use the repository browser directory, set `export PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers"`. Run each command from the repository root. The command builds `dist/` without a typecheck.

**Use an isolated test environment.** The [runner](../../tooling/web-snapshot-smoke/runtime/polygon-runner.mjs) starts Chromium with `--no-sandbox`. It grants `<all_urls>` to a temporary extension copy. Use test inputs without credentials or private content. Keep screenshots, URLs and logs private. Save any necessary evidence before the next run replaces `.tmp/web-snapshot-smoke/results/`.

## External targets

```sh
npm run web-snapshot:smoke
npm run web-snapshot:smoke -- --target wiki-world-wide-web
npm run web-snapshot:smoke -- --extended
```

Select an ID from the [target catalog](../../tooling/web-snapshot-smoke/support/external-targets.mjs). Include `--extended` for an ID outside the default list. An unknown ID stops the run. The catalog specifies the URL, readiness selector, comparison method and tolerances.

The runner captures a fresh reference for each ready page. It saves the page through the extension and opens it in Viewer. It compares the static Web Copy for DOM pages or the retained screenshot for canvas, WebGL and PDF targets.

| Result | Meaning |
| --- | --- |
| `PASS` | The selected comparison and diagnostics passed. |
| `SKIP` | Navigation failed, the server returned HTTP 500 or higher, or the readiness selector stayed hidden. A login page or CAPTCHA can prevent readiness. |
| `FAIL` | The runner could not finish the check or found a capture, Viewer, diagnostic or comparison error. |

Read `report.json` and each target's `metrics.json`. A failed target causes a nonzero exit. Even if every target skips, the exit code can be zero. Count only completed comparisons. Inspect `source.png`, `exported.png`, `diff.png` and `diagnostics-check.json` when available.

## Deterministic fixtures

```sh
npm run web-snapshot:smoke -- --fixtures
SNAPSHOT_SMOKE_CASE=parser-unstable-fixture npm run web-snapshot:smoke -- --fixtures
SNAPSHOT_SMOKE_LOCAL_HTML=/absolute/page.html SNAPSHOT_SMOKE_CASE=local-html npm run web-snapshot:smoke -- --fixtures
SNAPSHOT_SMOKE_URL='https://example.test/page' SNAPSHOT_SMOKE_CASE=external-url npm run web-snapshot:smoke -- --fixtures
```

Replace the example file or URL with your test input. The [fixture runner](../../tooling/web-snapshot-smoke/runtime/runner.mjs) starts a loopback server for local pages. It records the selected names and a digest of the build inputs from `dist/`. Every selected case must finish, including `external-url`. An unknown case fails.

| Setting | Effect |
| --- | --- |
| `SNAPSHOT_SMOKE_POPUP_UI=1` | Use the visible popup to check progress and Viewer navigation. |
| `SNAPSHOT_SMOKE_DOWNLOAD=1` | Check package download, terminal state, lease release and cleanup instead of the save path. |
| `SNAPSHOT_SMOKE_RICH_PACKAGE=1` | Select the full data and files profile. |
| `SNAPSHOT_SMOKE_TIMEOUT_MS` | Set a whole number of milliseconds, at least 10000. Invalid values use the 90000 ms default. |

## Snapshot print

Choose one input. Each print option must appear alone with its value.

```sh
npm run web-snapshot:smoke -- --print-package /absolute/snapshot.sniptale-page-package.zip
npm run web-snapshot:smoke -- --print-url https://example.test/application
```

The [print runner](../../tooling/web-snapshot-smoke/runtime/print-package-runner.mjs) captures the package's inert Web Copy or a live HTTP(S) page into Library. It opens Viewer and prepares a temporary print document. Inspect `screen.png`, `print.png`, portrait and landscape A4 PDFs and `metrics.json` in `results/print-package/`. Check failures for clipped scroll regions, missing height, text loss or excess blank space.

A result applies only to the selected inputs. Closed shadow roots, inaccessible frames, protected media and unavailable resources can limit fidelity. Live video and canvas state can also differ. Static exports must remain sanitized, inert and usable offline.
