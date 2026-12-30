# Preview performance

This optional suite measures playback and canvas interactions in Gallery Review. It accepts only the `gallery` editor profile. The `native` mode selects preview settings in Gallery. A Gallery measurement gives no timing result for a separate editor window.

Ordinary E2E, checkpoint and closeout exclude these measurements. The default run checks sample validity and application errors. An explicit option checks visible cadence for selected release scenarios.

## Commands

List tests without a build. Then select one test by its exact title.

```sh
npm run qa:e2e:preview-performance -- --list
npm run qa:e2e:preview-performance -- --case 'quick preview manual1080p30: two-blur-masks'
```

Omit `--case` for the selected catalog. Add `--headed` for a visible browser. On Linux, this option needs `DISPLAY`. The [runner](../../tooling/test/e2e/run-e2e.mjs) builds the E2E artifact before measurements. The [configuration](../../tooling/test/e2e/preview-performance.config.ts) uses one worker without retries, tracing or video recording.

Use a quiet host with adequate memory. Stop other tests and builds before measurement. Keep the foreground window visible for display checks. The [fixture generator](../../tooling/test/e2e/support/quick-preview-performance-fixture.ts) needs FFmpeg, FFprobe and DejaVu Sans Mono at the specified paths. It checks the encoded video dimensions, codec, duration, frame count and timestamps. It records versions and content hashes.

## Protocols and profiles

Use qualification to check setup. Use measurement for comparisons.

```sh
SNIPTALE_PREVIEW_PERFORMANCE_PROTOCOL=qualification \
SNIPTALE_PREVIEW_PERFORMANCE_CASES=annotation-border,zoom-borders-keys-clicks \
npm run qa:e2e:preview-performance
```

| Playback protocol | Repetitions | Warmup per Play | Sample per Play |
| --- | ---: | ---: | ---: |
| Measurement, ordinary case | 3 | 5 s | 30 s |
| Measurement, release case | 2 | 0 s | 30 s |
| Qualification | 1 | 2 s | 3 s |

The [spec](../../tooling/test/e2e/preview-performance.spec.ts) selects release cases and additional seek checks. A focused measurement replaces the sample duration. For drag tests, use a manual mode. The normal probe uses 60 movements and a 1 s settlement interval. The visible probe uses 12 held positions. Check the actual input intervals.

| Environment variable | Selection |
| --- | --- |
| `SNIPTALE_PREVIEW_PERFORMANCE_PROTOCOL` | `measurement` by default, or `qualification` |
| `SNIPTALE_PREVIEW_PERFORMANCE_EDITORS` | `gallery` only |
| `SNIPTALE_PREVIEW_PERFORMANCE_CASES` | Comma-separated [scenario IDs](../../tooling/test/e2e/support/preview-performance-scenarios.ts). The runner selects `all` by default. |
| `SNIPTALE_PREVIEW_PERFORMANCE_SOURCE` | `720p30`, `720p60`, `1080p30`, `1080p60` (default), `2160p30` or `2160p60` |
| `SNIPTALE_PREVIEW_PERFORMANCE_MODES` | `native`, `manual720p30`, `manual1080p30` (runner default) or `manual1080pCurrent`. Separate multiple modes with commas. |
| `SNIPTALE_PREVIEW_PERFORMANCE_FOCUS_SECONDS` | 1–29 whole seconds for release cases in measurement mode only |
| `SNIPTALE_PREVIEW_PERFORMANCE_VISIBLE` | `1` captures browser compositor images. |
| `SNIPTALE_PREVIEW_PERFORMANCE_GATE` | `1` requires passing cadence for each applicable Play. |
| `SNIPTALE_E2E_VIEWPORT` | A [CSS viewport preset](../../tooling/test/e2e/support/browser-viewport.ts). The default is `1920x900`. |

For a cadence check, enable both visible capture and the gate in measurement mode. Qualification and runs without visible samples cannot supply a passing cadence result. The gate also checks the short source flash and audio fades in their respective scenarios.

```sh
SNIPTALE_PREVIEW_PERFORMANCE_VISIBLE=1 \
SNIPTALE_PREVIEW_PERFORMANCE_GATE=1 \
npm run qa:e2e:preview-performance -- --case 'quick preview manual1080p30: plain'
```

The Current rate uses the project rate. Use a 60 FPS source with `native` or `manual1080pCurrent` for a 60 FPS comparison. Record source dimensions, composition dimensions and preview raster separately. A window header can increase composition height. The CSS viewport does not set the raster.

## Reports and comparisons

Open `.tmp/preview-performance/runs/<run-id>/`. Use `results/` for samples and screenshots, `report/` for the HTML report and `summary.json` for aggregates. The [reporter](../../tooling/test/e2e/support/preview-performance-report.ts) also writes the latest summary to `.tmp/preview-performance/summary.json`. Keep relevant JSON, control frames and failure evidence.

Compare the same fixture, protocol, preview settings and infrastructure. Record the Git revision, local changes, build hash, browser, CPU, GPU, DPR and viewport. Keep software and desktop GPU results separate. Browser GPU information alone cannot establish hardware decoding.

| Observation | Interpretation |
| --- | --- |
| Source callbacks | Video delivery. An overlay can still miss a frame. |
| Publication FPS | Completed composition publications divided by the full window in seconds. A valid sample can report zero. |
| Active publication FPS | Rate between publications. Check the trailing gap if the full-window rate differs. |
| `requestAnimationFrame` intervals | Browser scheduling delays. Count actual publications separately. |
| Visible changes | Compositor images. For physical display timing, capture the foreground window and record observer uncertainty. |
| Drag latency | Time from the latest input to the next geometry or canvas update. The update can reflect an earlier input. |

Require a visible decoded fixture before drag timing. For causal evidence, hold distinct positions and match changed pixels to each input. Check the final authored geometry. Exclude invalid samples from comparisons. A preview failure invalidates the measurement.

## Acceptance for preview changes

Use [live preview](../architecture/video-editor-layering.md#live-preview) to find the affected consumers. Start with the smallest scene that reproduces the failed interval. Separate incorrect pictures from slow presentation.

1. Record the route, renderer, source rate, dimensions and output raster. Include the working raster if it differs.
2. Measure the first Play without prior effect warmup. Repeat Play in the same session.
3. Compare requested and accepted presentation timestamps. Record first picture latency, FPS, the 95th percentile gap and the maximum gap for each interval.
4. Play through entry, middle and exit of the effect. Include adjacent ordinary frames and the first frame after a hold. Use the actual overlap if effects interact.
5. Compare phase, positions and layer order with export at matching control timestamps. State the raster and pixel tolerance. Use a real encoded file for encoder or export claims.

Select cases that exercise the changed behavior.

- Cuts, speed, holds, transitions and continuing animation.
- Window background, header, crop and decoration during 3D motion.
- Source filters, zoom, moving borders, masks and animated annotations.
- Cursor, click feedback, area magnification and action-triggered magnification.
- Camera, text, captions and annotation effects during a transition.
- Original audio, voice and music across cuts or seeks.

For shared execution changes, check the affected Review player and hover paths. Exercise playback updates, pause, seeks in both directions, edits and return to Play where applicable. Include fullscreen for changes to publication or the clock. For hover, check pointer updates, the settled frame and the transfer to playback on click.

| Motion target | Minimum visible FPS | Maximum p95 gap | Maximum gap |
| --- | ---: | ---: | ---: |
| 30 FPS | 29 | 41.7 ms | 100 ms |
| 60 FPS | 58 | 25 ms | 100 ms |

The [cadence calculation](../../tooling/test/e2e/support/preview-visible-frames.ts) accounts for short windows, authored holds and sampling gaps. Use an independently moving control for repeated source pixels. Record inconclusive and failed observations separately. A project average cannot establish that a short interval passed.

Gallery targets 200 ms for hover images and 50 ms for drag. The audio alignment target is one output frame period. Apply these targets to the relevant performance work. Checkpoint does not enforce them automatically.

For a missed target, distinguish unavailable inputs, plan compilation, CPU work, GPU submission, completion, frame selection and display. Check resource reuse and React commits when those owners change. A queued frame or long completion interval alone cannot identify GPU overload. Use GPU timestamps where available. Account for the cost of the probe.

Preserve phase, output size and export quality when reducing live work. Avoid effect-specific admission rules for hardware limitations. Report remaining misses explicitly. Accept hardware limits only with supporting evidence under the agreed release criteria. Resolve reproducible design and correctness regressions before release. Reuse valid proof when the inputs and acceptance criteria remain unchanged.

## Add a case or an editor

Add a stable ID and settings to the scenario catalog. Use the smallest representative scene. Add a combination when individual cases cannot reproduce the workload.

For a different canvas editor, add `preview-performance-<editor>.spec.ts` beside the existing spec. Use the editor's normal interactions. Keep setup outside the measurement. Reuse the environment collector and percentile calculation. Attach JSON as `preview-performance-sample` with `valid`, the editor, operation and applicable measurements. For image interactions, report latency without a synthetic FPS value. Remove observers and callbacks after each sample.
