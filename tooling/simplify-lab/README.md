# Simplify laboratory

Use this optional lab to inspect the Simplify Worker or measure text removal. The [adapter](adapter.mjs) connects the application client to the Simplify service without the extension background. Use the [application checks](#check-the-application) for authorization and capture. For saved pages, use the separate [Web Snapshot procedure](../../docs/tooling/web-snapshot-smoke.md).

| Command | Purpose |
| --- | --- |
| `npm run simplify:lab` | Compare a source and result by eye. |
| `npm run simplify:check` | Check sample settings, cancellation and layout in Chromium. |
| `npm run simplify:corpus` | Generate repeatable local pages, references and masks. |
| `npm run simplify:bench` | Measure text removal against the references or compare two runs. |

Install the [project dependencies and Playwright Chromium](../../docs/tooling/wsl-setup.md). Run commands from the repository root. For the repository browser directory, set `export PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers"`. Public capture, corpus generation and benchmarks require the Chromium sandbox. The automated lab interface uses a separate browser with `--no-sandbox`. Use an isolated test environment.

## Start the laboratory

```sh
npm run simplify:lab
npm run simplify:lab -- --target knowledge-wikipedia
npm run simplify:lab -- --port 0
```

Open the printed loopback address. The default is `http://127.0.0.1:4179`. Port `0` selects a free port. The [server](server.mjs) bundles the current Worker and adapter at startup. Restart it after a source change.

[sites.json](sites.json) supplies public URLs, readiness selectors, locales and optional scroll targets. The server accepts capture requests only as same-origin JSON POSTs for catalog IDs. It caches successful captures for the session. Restart the server to refresh them. You can retry a failed capture.

[Capture](capture.mjs) uses a fresh browser context without your profile or extension. It saves the visible 1280×560 CSS pixels at DPR 1 under `.tmp/simplify-lab-captures/`. The adjacent JSON records the original and final URLs, time, viewport and DPR. An image from the upload control stays in the browser unless you download a result.

## Check a result

1. Select a site or upload an image.
2. Specify the region in image pixels.
3. Choose automatic or manual mode.
4. Set the content, thickness, sensitivity and color.
5. Select **Обработать** to process the region.
6. Compare the source and result.
7. Assess element roles, object integrity, text residue and style.
8. Select **Сохранить оценку** to record the assessment.
9. Download the PNG or JSON report.

**Не проверено** means unreviewed. Live sites have no automatic role annotations. A successful computation leaves visual quality unreviewed. **Отменить** cancels the operation and preserves the last accepted result. A new source clears the result. A late response cannot replace the current selection.

## Run the browser check

```sh
npm run simplify:check
npm run simplify:check -- --target knowledge-wikipedia
npm run simplify:check -- --full
npm run simplify:check -- --out .tmp/simplify-custom-results
node --test tooling/simplify-lab/server.test.mjs tooling/simplify-lab/capture.test.mjs
```

The [browser check](run.mjs) selects three public sites by default. `--full` checks the entire catalog with a sample of settings. The check covers both primary viewports and widths around the layout breakpoints. Inspect `.tmp/simplify-lab-results/report.json`, the output PNGs and interface screenshots. Check the source hash, provenance, bundle hashes, settings, region, algorithm version and computation time.

- `SKIP` covers navigation errors, HTTP errors, access walls and missing readiness selectors.
- `FAIL` covers capture errors after readiness and failures in the Worker or interface.
- A run with no completed computation fails. With skipped sites, draw conclusions only for the completed cases.

## Use a local corpus

```sh
npm run simplify:lab -- --corpus /absolute/path/corpus.json
npm run simplify:check -- --corpus /absolute/path/corpus.json --full
```

For local inputs only, omit `--target`. The manifest contains a `cases` array with unique `id` values, PNG `path` values and SHA-256 `sourceHash` values. The server checks PNG headers and hashes before startup. After symlink resolution, files must stay within the parent of the manifest directory. Without `--full`, the browser check selects up to three local cases. Keep private images and reports out of Git.

## Generate a local text corpus

```sh
npm run simplify:corpus -- --profile smoke --seed 1
npm run simplify:corpus -- --profile full --seed 1
```

The [generator](corpus.mjs) renders each page twice with the same layout. The second version hides the text. Pixel differences identify text ink. Separate masks protect panels, dividers and other geometry. DOM coordinates identify text fragments. Repeated renders measure noise. The renderer blocks network requests.

The [recipes](corpus-recipes.mjs) provide eight smoke pages or seventy full pages. They cover Latin, Cyrillic, Arabic, CJK, handwriting, contrast and region boundaries. Negative cases contain geometry without text. Tuning and holdout pages use separate template families.

Install `fc-query` for font checks. Use the pinned Liberation, DejaVu, Droid and Marck Script resources or specify `--font-config /absolute/path/fonts.json`. The `fonts` array must follow `DEFAULT_CORPUS_FONTS` in [corpus-fonts.mjs](corpus-fonts.mjs). Missing files, changed hashes, unsupported characters and unexpected fallback fonts stop generation.

The default location is `.tmp/simplify-corpus/<fingerprint>/`. Use `--out` to select a new directory. The generator checks a completed corpus before reuse. It rejects unrelated directories and changed artifacts. It preserves partial output on failure.

The fingerprint covers recipes, generator code, fonts, Chromium, viewport, DPR and rendering environment. The report identifies the Simplify engine separately. A resource change can make the baseline incompatible.

## Measure cleanup quality

The [benchmark](bench.mjs) uses `erase: true`. The Worker receives the source, processing region and settings. After computation, the [evaluator](evaluate.mjs) measures text residue, damage to protected geometry, background damage and changes outside the region. Recoloring letters does not remove them. Check ordinary Simplify bands separately from the blank cleanup reference.

```sh
npm run simplify:bench -- --profile smoke --seed 1 --out .tmp/simplify-corpus-runs/smoke-before
npm run simplify:bench -- --profile full --seed 1 --split tuning --out .tmp/simplify-corpus-runs/before
npm run simplify:bench -- --profile full --seed 1 --split tuning --baseline .tmp/simplify-corpus-runs/before/summary.json --out .tmp/simplify-corpus-runs/after
```

1. Use a new output directory for each run. The benchmark generates or checks its input corpus.
2. Before engine changes, keep separate baselines for tuning and holdout. Set quality targets after the initial measurement.
3. Use only tuning results to guide changes. Compare holdouts after tuning.
4. If a holdout guides a correction, record its use and select independent templates for the next comparison. Preserve the original manifests and reports.

Revision 2 replaces the holdout families and retains the tuning recipes. Generate its baseline before the engine change if you need replacement cases.

```sh
npm run simplify:bench -- --profile full --seed 1 --holdout-revision 2 --split holdout --out .tmp/simplify-corpus-runs/replacement-before
```

To replay the same generated input after generator changes, preserve its manifest, checksum and artifacts.

```sh
npm run simplify:corpus -- --profile full --seed 1 --out .tmp/simplify-frozen-inputs
npm run simplify:bench -- --corpus .tmp/simplify-frozen-inputs/manifest.json --split tuning --out .tmp/simplify-corpus-runs/frozen-before
```

The reader checks the saved resources without the original generator or fonts. Omit `--font-config` and `--holdout-revision` with `--corpus`. Explicit `--profile` and `--seed` values must match the saved manifest.

Use repeated `--case-id` options, `--failures-from <failures.jsonl>` or `--limit <count>` for a subset. [Comparison](report-contract.mjs) requires the same corpus, ordered cases, split, settings, evaluator version and thresholds. The engine can change. Better averages cannot cancel new local damage or a new complete text miss.

| Status | Meaning |
| --- | --- |
| `baseline` | Measurement finished without a comparison. |
| `pass` | The selected comparison found no regression. Check residual damage and the quality targets separately. |
| `failed` | A measured regression caused exit code 1. |
| `incomplete` or `cancelled` | Check input, fonts, masks, computation and baseline compatibility. The benchmark retains completed records and returns 2. |

Inspect `summary.json`, `cases.jsonl` and `failures.jsonl`. Fragment records include text, coordinates, tags, settings, input hash, engine identity and residue. The default `--artifacts failures` saves source, result, reference and error images for failures. Use `--artifacts all` or `--artifacts none` to change this selection.

For public sites, preserve the original PNGs and provenance before engine changes. Compare both engines on those exact bytes. Mark changes without annotations as `needs-review`. Manual results apply only to the inspected regions.

## Check the application

Build the extension harness once for unchanged inputs. Select the matching viewport before you start each browser. CSS emulation alone can leave the native capture size unchanged.

```sh
npm run qa:e2e:build
SNIPTALE_EXTENSION_BUILD_DIR=.tmp/e2e-builds/test \
  SNIPTALE_E2E_VIEWPORT=1280x560 npm exec playwright test -- \
  tooling/test/e2e/extension-critical/extension-critical-simplify.spec.ts --grep 1280x560 --workers=1
SNIPTALE_EXTENSION_BUILD_DIR=.tmp/e2e-builds/test \
  SNIPTALE_E2E_VIEWPORT=1920x900 npm exec playwright test -- \
  tooling/test/e2e/extension-critical/extension-critical-simplify.spec.ts --grep 1920x900 --workers=1
```

The [application scenarios](../test/e2e/extension-critical/extension-critical-simplify.spec.ts) cover the editor, page drawing, crop selection and recording. The editor harness substitutes storage and save operations. Computation reaches the actual extension Worker. Other surfaces use extension capture routes. Check text changes, background, resized bands, manual image symbols, flattened screenshots and decoded recording pixels.

Use `SNIPTALE_SIMPLIFY_OBSERVE=1` only to diagnose coordinates. The observer records Worker inputs and responses in the Playwright output directory. It does not record capabilities or change messages. Run the final check without the observer.
