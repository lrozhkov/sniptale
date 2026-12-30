# Live AI integration E2E

**Live tests send synthetic content to a provider and can incur charges.** Use only an authorized account. Ordinary CI and the default Playwright configuration exclude this suite. To check failures without an account or a key, use [local errors](#deterministic-local-errors).

## Preparation

Install the [repository dependencies and Playwright browser](../../../../docs/tooling/wsl-setup.md). From the repository root, build the test extension once for the current inputs.

```sh
npm run qa:e2e:build
export SNIPTALE_EXTENSION_BUILD_DIR=.tmp/e2e-builds/test
```

Set `PLAYWRIGHT_BROWSERS_PATH` if you use a different browser directory. The default viewport is 1920×900 CSS pixels. Use `SNIPTALE_E2E_VIEWPORT=1280x560` for the shorter primary viewport.

## Deterministic local errors

```sh
npm run qa:e2e:live -- --local-errors
```

The [launcher](run-live.mjs) removes both live credential variables from the child process. It rejects `--profile` and `--config` in this mode. The [local tests](local-errors.spec.ts) use a synthetic endpoint for credential, permission, model, quota, rate and service failures. They check that the source survives the failure and the same project reopens. These results cover local error handling only.

## Explicit provider selection

List the tests for one profile without a key or starting the browser.

```sh
npm run qa:e2e:live -- --profile neuraldeep --list
npm run qa:e2e:live -- --profile routerai --list
```

[Built-in profiles](profiles.ts) specify the endpoint, models and operations. NeuralDeep covers text, recognition and speech. RouterAI covers recognition through audio chat with JSON object output. For task verification, use NeuralDeep first. If service availability or limits prevent the check, select RouterAI separately for recognition. Keep both results.

For each live run, select either `--profile` or `--config`. Provide exactly one of `SNIPTALE_LIVE_API_KEY` and `SNIPTALE_LIVE_KEY_FILE`. Keep the key outside the repository. Never put a key in command arguments, configuration JSON, logs or commits. The key file must contain only one nonempty key on one line. The reader trims surrounding whitespace.

```sh
SNIPTALE_LIVE_KEY_FILE=/absolute/external/neuraldeep.key npm run qa:e2e:live -- --profile neuraldeep --grep 'Scenario text'
SNIPTALE_LIVE_KEY_FILE=/absolute/external/routerai.key npm run qa:e2e:live -- --profile routerai
```

To use another compatible account, copy [config.example.json](config.example.json) outside the repository. Specify the endpoint and exact model IDs. Remove unsupported operations. Set the required audio parameters and voice IDs. Keep at least one operation.

```sh
SNIPTALE_LIVE_KEY_FILE=/absolute/external/provider.key npm run qa:e2e:live -- --config /absolute/external/provider.json
```

[Configuration checks](configuration.ts) reject unknown fields, unsupported operations and invalid model settings before the browser starts. Omit credentials, query and fragment from the endpoint. Use HTTPS except for HTTP on `localhost` or `127.0.0.1`. Workers use the same checked profile even if the file changes.

## Scenarios and results

| Scenario | Expected result |
| --- | --- |
| [Scenario text](scenario-text.spec.ts) | Apply a proposal. After autosave and reload, check the text and contextual selection. |
| [Gallery speech](gallery-speech.spec.ts) | Preview and apply speech. Check playback after reload and after you disable the provider. |
| [Gallery recognition](gallery-recognition.spec.ts) | Use the original and imported voiceover sources. Check the accepted text, media and selection after reload. |

`--grep` selects tests within the chosen profile. Undeclared operations skip. A failed operation does not trigger a retry or a provider change. Catalog access alone gives no evidence that inference works. Record the operation, model, endpoint, account scope and time without exposing credentials.

The [suite](playwright.config.ts) uses one worker and disables traces, video and automatic screenshots. Each test uses a temporary browser profile. [Cleanup](live-fixture.ts) clears password fields, removes test connections through Settings and removes the profile. Keep `.tmp/live-e2e/<run-id>/results/` free of secrets.

## Committed spoken fixtures

The recognition tests read synthetic Russian speech from the files below. The source text is “Проверка распознавания речи в редакторе Sniptale. Этот текст создан специально для теста.” NeuralDeep `qwen3-tts` generated the speech with voice `vivian` on 2026-10-27. The fixtures need no additional provider call or local FFmpeg conversion.

| File | MIME | Duration | SHA-256 |
| --- | --- | --- | --- |
| `fixtures/speaking-source.webm` | `video/webm` | 12.008 seconds | `c532c7e850ba70cb994c10638566a61d433f1cdd419db6f58e358bb323186b03` |
| `fixtures/speaking-upload.wav` | `audio/wav` | 12 seconds | `81badddd5b0dfb0c488c26c3dab25d7a44781a8d9aeb9ae390b02fac28aa4cc7` |

Local error tests use the ordinary media fixture.
