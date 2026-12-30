# Operator handbook

Run commands from the repository root after [toolchain setup](wsl-setup.md). Use the [wrapper summary](wrapper-summary.md) to check locks and evidence. Use [CI and release checks](ci-cd.md) for hosted admission.

## Commands

| Purpose | Command |
| --- | --- |
| Inspect the current diff or planned paths | `npm run qa:preflight` or `npm run qa:preflight -- --files <paths...>` |
| Check harness or shared controls | `npm run qa:release-harness` |
| Check the current diff | `npm run qa:checkpoint` |
| Build and commit after the required reviews | `npm run qa:closeout -- -m "message"` |
| Run local Fast proof, then release checks | `npm run ci:proof` then `npm run ci:release` |
| Use the locked container for both steps | `npm run ci:proof:container` then `npm run ci:release:container` |
| Force a fresh local installation | `npm run ci:proof -- --fresh-install` |
| Build without proof | `npm run build` or `npm run ci:build` |
| Build the unpacked release | `npm run build:release` |
| Check packaging with a full typecheck and release build when explicitly requested | `npm run release:package-only` |
| Open [live components](dev-surfaces.md#live-components) | `npm run dev:surface -- components` |
| Run extension smoke tests | `npm run qa:e2e` |
| List optional [preview measurements](preview-performance.md) | `npm run qa:e2e:preview-performance -- --list` |
| Compare [browser export quality](#browser-export-quality) | `node tooling/test/stress/export-quality.mjs` |
| Write an advisory topology report | `npm run qa:structural-audit` |
| Inspect wrapper records | `npm run qa:stats -- [--wrapper <id>] [--task <id>]` |
| Check dependency freshness without changes | `npm run ci:dependencies:plan` |
| Preview GitHub policy changes | `npm run ci:github:plan` |
| Apply authorized GitHub policy changes | `npm run ci:github:apply` |

Run one [blocking wrapper](wrapper-summary.md#locks-and-scheduling) at a time. Checkpoint and closeout accept only the current diff. Closeout requires a commit message. If the task excludes a commit, stop after proof and review.

Local `ci:proof` and `ci:release` accept `--cpu N`, `--memory-mib N` and `--workers N` after `--`. Use the defaults unless you measure contention. The [scheduler](../../tooling/qa/runtime/scheduling/resource-profile.mjs) requires positive integers and at least 6144 MiB for QA. The release profile needs at least two CPU tokens. Scheduling limits do not reduce proof requirements. Release checks require matching Fast proof in the same environment. A native run cannot supply container proof.

## Local environment

Native proof and release checks need no Docker service. For container checks and the local pull request bypass, check `docker version` first. If you use Docker Desktop, enable WSL integration. Restore missing audit tools or browser dependencies before repeating the affected check.

[WebDAV](webdav-e2e.md), [S3](s3-e2e.md), [Web Snapshot](web-snapshot-smoke.md) and [Simplify](../../tooling/simplify-lab/README.md) have separate procedures. [Live AI tests](../../tooling/test/e2e/live/README.md) can incur provider charges. Their local error mode needs no account.

## Browser export quality

Use Playwright Chromium with `PLAYWRIGHT_BROWSERS_PATH` set to the browser directory. For the VP9 Q24 reference alone, run `node tooling/test/stress/export-quality.mjs --reference`. Omit the option for all profiles. The runner rejects other arguments. It uses software codecs and generated frames in a new browser session.

1. Open the printed `.tmp/export-quality-*/` directory. Inspect `results.json` for the input hash, encoder settings, frame counts and errors. A failed configuration causes a nonzero exit.
2. Compare the three regions from frame 136 with `reference.png` at 100% scale. Check text and the worst frame as well as overall PSNR and luma SSIM.
3. Compare the median and range from the three timed passes after the initial verification. The timer covers WebM output creation through finalization. Use an actual project for total export time.

The [scene](../../tooling/test/harness/export-quality/scene.ts) supplies 150 frames at 1920×1080 and 30 FPS. The [browser procedure](../../tooling/test/harness/export-quality/browser.ts) defines the input hash, profiles, timing tolerance and image metrics. Check other scenes, hardware, seeking and audio before changing an encoder default.

## GitHub operations

Ready pull requests to `main` run **Pull request checks** unless the bypass label applies. For publication, follow the [extension release procedure](../oss/release.md#publication). Selectel is the default runner for **Release checks**. Use the GitHub runner when Selectel lacks capacity.

```sh
gh workflow run provenance.yml --ref main -f runner_backend=github -f force_rebuild=false -f diagnostic=false
```

A forced image rebuild needs `force_rebuild_reason`. If a consumer fails after proof upload, diagnose that job before repeating the producer. The workflow resolves the producer attempt from the available artifacts.

For interrupted Selectel cleanup, run **Selectel maintenance** on `main` with `operation=recover`. Supply `recovery_run_id` and `recovery_run_attempt`. Check the receipt for every resource of that attempt. The scheduled sweep cannot supply this evidence.

For publication diagnostics on a branch, select `diagnostic=true` with the matching **Release diagnostics** run. The branch check defers remote tag and attestation checks. On `main`, use the matching tag and **Prepare release** run to include those checks. Neither diagnostic publishes. To select an older valid finalizer result, supply `allow_non_latest_provenance=true` and `bypass_reason`.

### Local pull request proof

Use this exception only for unavailable external capacity or an incident. Start the [launcher](../../tooling/ci/proof.mjs) from a clean checkout at `origin/main`. Only a pull request from the configured release publisher qualifies. The launcher fetches the exact remote candidate and base. It runs container proof and checks that the identities still match.

```sh
npm run ci:proof -- --pr 123 --reason "External runner capacity unavailable"
```

Replace the number and reason with the authorized case. Use one line of at most 500 characters. Omit `--fresh-install`. The command posts evidence to the pull request. Merge remains manual.

For a bootstrap without hosted jobs, open a draft pull request. Apply `ci-local-proof-bypass` before marking it ready. Check the local evidence and absence of hosted jobs before an authorized manual merge.

## Focused diagnostics

Inspect the first blocker and the sanitized run log. Select only the affected check. For a timeout, retry the same case in isolation before changing limits. Preserve the assertions. After correction, repeat the owning wrapper. Avoid repeated full CI runs for local diagnosis.

| Failed check | Diagnostic command |
| --- | --- |
| Documentation facts | `node tooling/qa/policy/documentation/documentation-facts/documentation-facts.mjs` |
| Config policy | `node tooling/qa/guards/product-contracts/config/config-policy/check.mjs` |
| Full typecheck, only on explicit request | `node tooling/qa/proof/typecheck/execution/check.mjs` |
| Oxlint | `node tooling/qa/guards/quality/verify-oxlint.mjs` |
| Oxfmt | `node tooling/qa/guards/quality/verify-oxfmt.mjs` |
| Ast-grep | `node tooling/qa/audits/ast-grep/ast-grep.mjs` |
| Build | `node tooling/qa/composition/build/build-step.mjs` |
| Runtime boundaries | `node tooling/qa/guards/architecture/verify-boundaries.mjs` |
| Runtime topology | `node tooling/qa/guards/architecture/runtime-topology/check.mjs` |
| Manifest permissions | `node tooling/qa/guards/architecture/manifest-permissions/check.mjs` |
| Tooling coverage | `node tooling/qa/proof/unit/verify-unit-tests.mjs --suite harness --coverage` |
