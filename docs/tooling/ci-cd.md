# CI and release checks

Use this page to trace a candidate through hosted checks. The [operator handbook](operator-handbook.md) gives commands and recovery steps. The [release procedure](../oss/release.md) covers publication.

## Authorities

The [workflows](../../.github/workflows/) select jobs and permissions. [CI policy](../../tooling/configs/ci/) defines inputs, runners and trusted checks. [QA policy](../../tooling/configs/qa/) defines proof inputs. Consult [generated project facts](../engineering/project-facts.md) for current repository settings.

The dependency freshness check reads registered dependencies without changing them. For an npm or bundled `tar` finding, check the exact [npm lock](../../tooling/configs/ci/npm/package-lock.json). Use `.tmp/osv/results.json` from the same candidate to determine the [OSV result](../../tooling/qa/audits/osv/check.mjs). High and critical findings block the check. A missing report cannot establish a fix. Update npm and its lock through the toolchain process. Do not waive findings or change their classification.

## Installation

The toolchain and the product require separate installations with lifecycle scripts disabled.

- [npm setup](../../tooling/ci/npm-runtime.mjs) checks the dedicated lock, replaces reviewed bundled dependencies and checks resolution from their consumers. Cache reuse requires matching inputs and versions.
- The [npm adapter](../../tooling/ci/npm-adapter/) checks the source and output hashes for each changed file. It updates archive operations for `tar` 8 and replaces the bundled `promzard` loader. It checks the installed packages against the lock. If setup fails, start with a clean installation.
- The [Node action](../../.github/actions/setup-locked-node/action.yml) prepares a private directory from the control checkout. It checks both command paths before it adds the directory to the search path. The image uses the same adapter files and package locks.
- After root `npm ci --ignore-scripts`, run `npm run dependencies:normalize`. The [Mediabunny installer](../../tooling/ci/mediabunny/normalize.mjs) checks package identity, paths, license, payload and file hashes. It accepts a complete original or modified installation. Unknown bytes, symlinks, concurrent writes or mixed files stop installation.
- Use `node tooling/ci/mediabunny/normalize.mjs --check` for a read-only check. After an interrupted installation, repeat the clean root installation and normalization. See [WSL setup](wsl-setup.md#install).

CI prepares the candidate without credentials. Build, unit, coverage, CodeQL and typecheck inputs include the patch artifacts. Direct build and test tools check the installed bytes. See [modified dependency source](../oss/provenance.md#modified-dependency-source) for reconstruction.

## Proof graph

[Pull request checks](../../.github/workflows/pr.yml) run for ready pull requests to `main` unless the authorized local bypass applies. A push to `main` alone does not repeat this workflow. The reusable [Checks workflow](../../.github/workflows/_canonical-proof.yml) calls the [QA implementation](../../tooling/ci/qa-composition.mjs).

A successful local checkpoint covers the selected diff. Fast proof and release checks cover additional risks. The [product control policy](../../tooling/ci/product-control-policy.mjs) and [audit profiles](../../tooling/configs/qa/audit-profiles.data.json) define the required evidence.

| Stage | Required result |
| --- | --- |
| Fast prerequisites | Pass repository checks, including readability, lint, type safety, dependencies, cycles and dead exports. Pass the selected harness tests. Build the production extension and pass `qa:ui:release` against `dist/`. |
| Fast audit | Run the full product suite with coverage. Pass npm audit, OSV, Gitleaks on the working tree, license inventory, ast-grep, Knip and jscpd. |
| Release | Supply matching Fast proof. Pass the release build and archive checks. Pass npm audit, OSV, license inventory, Gitleaks on the working tree and Git history, and CodeQL. |

Fast waits for each prerequisite that it starts. The [release UI tests](../../tooling/test/e2e/release-ui.config.ts) use tags to identify the required cases. They check editor startup, project reopening, the Gallery storage menu and the image filter catalog. The video cases cancel the selection and then open a local video. The reporter checks each required variant and its final result.

The coverage run supplies the product unit result. CI uses repository readability and full product coverage in place of changed-line checks and [local file thresholds](code-quality.md#coverage-and-assurance). For example, an unreviewed duplicate can pass checkpoint and then fail jscpd in Fast.

If lint, type checks, harness tests or the production build fail, Fast proof reports independent audit and product test failures. This diagnostic run cannot grant Fast proof. Missing prerequisites or an interruption can prevent the audit.

The [release policy](../../tooling/ci/release-inheritance-policy.mjs) carries forward the Fast production build result, product coverage, ast-grep, Knip and jscpd. Release also requires its own build and archive results. Trusted code checks the evidence and required jobs for the selected runner. A successful **Tests and build** job alone cannot establish success.

The [Additional reports workflow](../../.github/workflows/_additional-reports.yml) starts after the required result if the candidate passed the test and build job. It collects advisory audit, topology and mutation reports. These reports cannot satisfy a required check. The required result can appear while the reports are pending. Wait for the full release run to finish before finalization.

If actionlint reports a workflow error, the workflow check fails. The dispatcher blocks all later proof phases. After a successful installation and toolchain check, it can run separate diagnostics for lint, types and tests. The diagnostics require an isolated Linux process with Bubblewrap or the locked container. They have no network access and cannot supply proof. If the validator fails a control case, check the tool before you rerun CI.

## Candidate admission

The candidate receives no GitHub token, Selectel credentials, OIDC authority or write access to the trusted checkout. [Trusted admission](../../tooling/ci/admit-candidate-proof.mjs) checks candidate identity, required phases, receipt formats and hashes, environment and artifact inventory.

A change to the control digest selects `candidate-controls`. The candidate runs its changed controls. They become trusted after merge to `main`. For shallow history without a merge base, CI compares the exact base and candidate trees. Full history retains the merge-base comparison. Missing or unreadable trees fail the check.

## Proof identity and reuse

[Fast proof reuse](../../tooling/ci/classify-fast-gate.mjs) requires successful base evidence, equal input and control digests and only paths outside the gate. An unknown path requires candidate execution. Download caches cannot replace installation or a test result.

Receipts bind the candidate tree, inputs, controls, environment and output hashes. Resource budgets affect scheduling. Never edit a receipt to obtain reuse. Local WSL proof supports diagnosis. Hosted release checks require the locked environment. Local container release requires the matching sealed container proof. See [wrapper freshness](wrapper-summary.md#freshness-and-reuse).

## Selectel lifecycle

[Release checks](../../.github/workflows/provenance.yml) default to `runner_backend=selectel`. The `github` option uses a GitHub-hosted Ubuntu runner without Selectel provisioning or controller access. Both modes use the same pinned QA image and require trusted admission. Unknown selectors fail before resource allocation.

Each Selectel attempt owns its runner registration, network resources, VM and boot volume. The controller records the attempt identity before allocation. It requests server creation once. After an uncertain response, it can reconcile only resources for that attempt.

Cleanup runs even if QA fails. A successful Selectel result requires cleanup evidence for the attempt. Use [maintenance](../../.github/workflows/selectel-maintenance.yml) to recover a specific run and attempt. The scheduled sweep provides a fallback. [Connectivity](../../.github/workflows/selectel-smoke.yml) checks controller access without provisioning. Smoke mode creates one disposable runner and must prove cleanup.

Keep credentials, raw project identifiers, runner registration data, cloud-init and registry tokens out of logs and artifacts.

## Release admission

Commit the [product version](../architecture/versioning.md#extension) before you dispatch **Release checks** on `main`. A scheduled or diagnostic run cannot supply this release input. Require successful **Checks / Release result** and **Release result** jobs in the attempt that produced the ZIP and both image receipts.

[Prepare release](../../.github/workflows/provenance-finalize.yml) accepts the same source commit. For a later commit on `main`, the full difference must pass the [post-proof-only classifier](../../tooling/ci/post-proof-classifier.mjs). An empty difference between distinct commits fails. Changes to the product, build or execution of the required checks require new proof.

A later report attempt can use the original complete evidence. If a new ZIP or image receipt lacks the other matching results, repeat all **Release checks**. Use the successful **Prepare release** run ID for publication. The selected artifact must match its latest successful attempt. The source proof and image receipts for a manual release expire after 30 days.

Keep the version tag on the proven source commit. [Publish release](../../.github/workflows/release.yml) checks the tag, finalizer result, source attempt, assets and attestations. Admission and publication use the same policy from the publication workflow commit on `main`. Only the publisher job on `main` can publish. It uses the prepared files without rebuilding or provisioning another runner. Diagnostic mode cannot enter that job.
