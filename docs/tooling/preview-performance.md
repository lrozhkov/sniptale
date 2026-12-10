# Preview performance

This optional E2E suite measures preview playback and canvas interactions. The ordinary E2E suites, checkpoint and closeout do not execute these measurements. Default runs report performance observations and reject invalid measurements or application failures. The explicit Gallery release gate checks cadence for applicable scenarios.

## Commands

List the available tests without a build:

```sh
npm run qa:e2e:preview-performance -- --list
```

Run the complete video catalog:

```sh
npm run qa:e2e:preview-performance
```

Run one named test:

```sh
npm run qa:e2e:preview-performance -- --case 'full editor manual1080p30: two-blur-masks'
```

Use `--headed` for a visible browser. Linux requires a display for this option. The runner builds the E2E artifact before measurements. It uses one worker and disables retries, traces, and video capture. Check host load and available memory before expensive operations. Do not run builds or other tests during measurements. Use a quiet, visible foreground window for display measurements.

## Protocols and profiles

The default measurement protocol uses three repetitions. Each playback repetition has five seconds of warmup and thirty seconds of measurement. Release scenarios use two repetitions. The qualification protocol uses one repetition, two seconds of warmup, and three seconds of measurement. Use qualification to check scenario setup. Do not use qualification results as a performance baseline.

Ordinary drag cases use sixty pointer movements and a settlement interval. Visible drag cases use twelve held positions. Playwright controls input delivery. Reports include the received input intervals.

```sh
SNIPTALE_PREVIEW_PERFORMANCE_PROTOCOL=qualification \
SNIPTALE_PREVIEW_PERFORMANCE_CASES=annotation-border,zoom-borders-keys-clicks \
SNIPTALE_PREVIEW_PERFORMANCE_EDITORS=gallery,native \
npm run qa:e2e:preview-performance
```

| Variable | Values | Default |
| --- | --- | --- |
| `SNIPTALE_PREVIEW_PERFORMANCE_PROTOCOL` | `measurement`, `qualification` | `measurement` |
| `SNIPTALE_PREVIEW_PERFORMANCE_CASES` | Catalog IDs separated by commas, or `all` | `all` through the runner |
| `SNIPTALE_PREVIEW_PERFORMANCE_EDITORS` | `gallery`, `native`, or both separated by a comma | Both through the runner |
| `SNIPTALE_PREVIEW_PERFORMANCE_SOURCE` | `720p30`, `720p60`, `1080p30`, `1080p60`, `2160p30`, `2160p60` | `1080p60` |
| `SNIPTALE_E2E_VIEWPORT` | Repository viewport preset, including `1280x560` | `1920x900` |
| `SNIPTALE_PREVIEW_PERFORMANCE_MODES` | `native`, `manual720p30`, `manual1080p30`, `manual1080pCurrent` | `manual1080p30` through the runner |
| `SNIPTALE_PREVIEW_PERFORMANCE_FOCUS_SECONDS` | Whole seconds 1–29, Gallery release cases in measurement mode | Unset |
| `SNIPTALE_PREVIEW_PERFORMANCE_VISIBLE` | `1` enables browser compositor capture | Unset |
| `SNIPTALE_PREVIEW_PERFORMANCE_GATE` | `1` checks applicable Gallery release cadence | Unset |

The Gallery mode `native` uses Current settings. Measure composition publication when the scene uses a canvas. Source callbacks alone do not prove overlay publication. Native uses Live in every mode. The manual Current mode selects the 1080p raster without a thirty FPS cap. Use a 60 FPS source to test 60 FPS with that mode.

The fixture generator requires FFmpeg, FFprobe, and DejaVu Sans Mono at the paths in the fixture owner. It generates actual encoded video. It checks dimensions, codec, duration, frame count, and timestamps with FFprobe. It records tool versions and content hashes. It never substitutes metadata for encoded 1080p media.

Source dimensions, composition dimensions, and preview backing dimensions are separate values. For example, a window header can increase composition height above the source height. A preview preset specifies raster size. The CSS viewport does not specify the raster size.

## Reports and comparisons

Each run stores its reports under `.tmp/preview-performance/runs/<run-id>/`. Each test stores raw samples and screenshots under that run's `results` directory. The run includes `summary.json` and a Playwright HTML report. `.tmp/preview-performance/summary.json` contains the latest summary. Retain useful JSON, control frames and failure evidence. Remove obsolete local builds and disposable artifacts when their proof no longer needs them.

The summary records the Git revision, dirty state, and build asset hash. Samples record the fixture, protocol, browser, CPU, GPU information, DPR, and viewport. Browser GPU information does not prove that video decoding uses hardware acceleration. Compare runs with the same fixture, protocol, preview settings, and infrastructure. Keep software rendering and desktop GPU rendering in separate comparisons.

Playback reports separate source video callbacks, completed composition publications, and RAF intervals. RAF means `requestAnimationFrame`. RAF intervals measure scheduling delays, not composition FPS. Publication FPS counts publications across the complete measurement window, including periods without publications.

Active publication FPS describes intervals between publications. A trailing publication gap can explain differences between these metrics. Neither metric measures physical display scanout. The optional visible probe captures browser compositor images, not physical scanout. Record its sampling coverage and missing intervals. For a physical claim, capture the actual foreground window and record observer timing uncertainty.

Drag reports separate DOM geometry acknowledgement from canvas publication acknowledgement. These times describe the next observed update after the latest input. A publication can contain an earlier input. These times do not establish causal attribution or physical display latency. For causal proof, hold known distinct positions and match changed material pixels to each input. Check the final authored geometry.

A visible decoded fixture must exist before drag timing. Geometry movement alone does not prove that the canvas updated. Invalid samples do not enter aggregate comparisons. A valid preview can produce a zero FPS result. Preview failures invalidate the measurement.

## Acceptance for preview changes

Use the [live preview architecture](../architecture/video-editor-layering.md#live-preview) as the owner map. Start with a concrete failed window and the smallest scene that reproduces it. Classify a correctness problem separately from a timing problem. Do not start a complete catalog run to investigate one effect.

Record the actual revision, source rate, dimensions, output raster, working raster where different, renderer and route. Include cold first Play without prior effect warmup and repeat Play in the same session. Record the requested presentation timestamps and the timestamps that reach the accepted output. Measure first picture latency, FPS, p95 and maximum gaps within each affected interval.

Use continuous Play across the entry, middle and exit of a transition or effect. Include adjacent ordinary frames, especially the departure from a held sample. Averages across the full project cannot close a failed short window. Use actual overlapping effects when the defect occurs in a combination.

Select the affected combinations from the existing catalog and real project fixtures. Include these families when their owners change:

- Cuts, speed changes, held frames, distinct transition families and continuing animation.
- Window background, header, crop and decoration with 3D motion.
- Source filters with zoom, moving borders, masks and animated annotations.
- Cursor, click feedback, area magnification and action-triggered magnification.
- Camera with text, captions and active annotation effects during a transition.
- Original audio, voice and music across a cut or seek.

Prove exact output pictures at control timestamps against the existing export path. Use a real encoded file for an affected encoder or export claim. Compare phase, positions and layer order at the same timestamps. State the raster and pixel tolerance. Keep comparisons sparse unless denser sampling changes the acceptance decision.

For a changed shared execution contract, exercise the affected Gallery player, hover and Native consumers. Test playback tick ownership, pause, seek in both directions, edit and return to Play when those operations change. Include fullscreen when publication or clock behavior changes. Hover needs movement updates, an exact settled frame and click handoff. Test pointer position separately from image settlement.

The established moving-picture targets are:

| Target rate | Visible FPS | p95 gap | Maximum gap |
| --- | --- | --- | --- |
| 30 FPS | At least 29 | At most 41.7 ms | At most 100 ms |
| 60 FPS | At least 58 | At most 25 ms | At most 100 ms |

Native gesture response and Gallery hover image response target 200 ms. The Gallery drag target is 50 ms. Sound alignment targets one output frame period. These are acceptance targets for applicable performance work, not default checkpoint gates. Use an independently moving control when the source contains repeated pixels.

Distinguish unavailable inputs, plan compilation, CPU work, GPU submission, completion, ready output selection and display observation. Record resource reuse and React commit counts when those owners change. A completed frame waiting in the queue is not GPU overload. A long GPU completion interval alone does not identify shader time. Use GPU timestamps where supported and control for measurement overhead.

If reported output misses the target, reproduce the relevant window and determine the limiting stage. Record failed and inconclusive observations separately. Do not label a slow frame as a hardware limit without evidence. Lower-cost live passes can preserve phase and output size without reducing export quality. Do not add effect-specific admission rules to compensate for a slow GPU.

Accept hardware-only residuals only under the agreed release criteria. Keep the actual missed target visible in the result. Close all reproducible architecture and correctness regressions before release. Do not repeat expensive successful proof if its relevant inputs and acceptance remain valid.

## Add a case or an editor

The video catalog lives in `tooling/test/e2e/support/preview-performance-scenarios.ts`. Add a stable ID and the required scenario settings there. Both video editors consume the same authored scene. Use the smallest scenario that retains a found workload. Add combinations when isolated cases do not reproduce that workload.

For another canvas editor, add a spec with the name `preview-performance-<editor>.spec.ts` beside the existing spec. The optional configuration discovers that prefix. Ordinary Playwright discovery excludes that prefix. Use the editor's normal setup and interaction commands. Reuse the environment collector, percentile calculation, and report attachment format.

Attach each result as `preview-performance-sample` with JSON content. Include `valid`, editor identity, operation, and applicable measurements. Image editor cases can report interaction latency without video playback or a fabricated FPS value. Keep editor preparation outside timing. Remove observers and callbacks after each sample.
