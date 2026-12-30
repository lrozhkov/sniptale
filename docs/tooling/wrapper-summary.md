# Wrapper summary

Use the [operator handbook](operator-handbook.md) for command syntax and [code quality](code-quality.md) for exceptions. Local `AGENTS.md` defines when agents must run QA, request review or commit. The wrappers do not record review completion.

## Local wrappers

| Wrapper | What it does |
| --- | --- |
| [`qa:preflight`](../../tooling/qa/wrappers/preflight.mjs) | Inspects the current diff or explicit paths. Records owners, affected consumers, risks and suggested QA steps. It takes no blocking lock and writes no proof state. |
| [`qa:structural-audit`](../../tooling/qa/wrappers/structural-audit.mjs) | Writes an optional report on repository structure. Findings are advisory. |
| [`qa:release-harness`](../../tooling/qa/wrappers/release-harness.mjs) | Formats supported changes, verifies QA composition and dependencies, runs the selected harness tasks and records the resulting inputs. |
| [`qa:checkpoint`](../../tooling/qa/wrappers/checkpoint.mjs) | Formats supported changes, reads the diff again and verifies the required harness evidence. It runs selected controls and tests without building or committing. |
| [`qa:closeout`](../../tooling/qa/wrappers/closeout.mjs) | Reuses a matching checkpoint or runs one. For an eligible diff, it transfers the lock to the internal build and commit steps. |

Preflight needs working Git subprocesses. For a permission error, identify the denied operation and follow the current environment's permission rules. A failed preflight supplies no evidence about the proposed change.

Preflight, checkpoint and checkpoint reuse include advisory analysis. The change-risk report identifies known boundaries and routes reviews. The [test selector](../../tooling/qa/composition/checkpoint/focused/test-steps.mjs) uses a separate policy. An empty risk classification cannot establish test coverage. Compare the actual implementation with the review requirements.

Closeout records `qa:internal:build` as `qa:build`. The [commit steps](../../tooling/qa/wrappers/build/execution/commit-steps.mjs) verify freshness before staging and reject staged `tasks/**`. A failed step stops subsequent commit steps. A plain `ci:build` produces no QA or provenance evidence. A Git push starts no local QA wrapper.

## Freshness and reuse

[Harness state](../../tooling/qa/composition/harness/execution/state.mjs) covers the selected harness and shared controls. [Checkpoint state](../../tooling/qa/composition/checkpoint/verify-checkpoint.state.helpers.mjs) covers the selected targets and the complete diff. Both require success, a valid producer run, matching versions, runtime identity, target lists and content fingerprints.

If bound inputs change, repeat the affected step. A missing or incompatible harness record blocks checkpoint when harness proof applies. Closeout cannot reuse a stale checkpoint. Never edit a record to obtain reuse.

Unit, coverage, build, archive, CodeQL and release tasks use separate receipts. Each consumer verifies the relevant inputs, candidate, controls, environment, suite and output hashes. A changed control digest prevents reuse. Resource settings describe execution and do not reduce scope.

`ci:proof` creates [Fast proof](ci-cd.md#proof-graph) with the release UI scenarios, product tests, coverage and audits. `ci:release` requires matching Fast proof and adds release verification and packaging. See [CI admission](ci-cd.md#proof-identity-and-reuse) for local and external evidence.

## Locks and scheduling

Run one blocking wrapper at a time. This applies to `qa:release-harness`, `qa:checkpoint`, `qa:closeout`, `ci:proof` and `ci:release`. Only closeout can transfer its lock to the internal build. Local CI retains the locks through setup, verification and artifact sealing.

On Linux and WSL, the [host queue](../../tooling/qa/runtime/locking/host-queue.mjs) admits one blocking wrapper per user across directories. It serves waiting commands in arrival order. The wrapper reports the wait once and records `host-admission` separately. Wait for admission or press Ctrl+C to cancel. The wrapper reads the candidate after admission.

The [repository lock](../../tooling/qa/runtime/locking/blocking-wrapper-lock.helpers.mjs) also protects the current directory on other platforms. Look for an active owner if a second command reports a lock. Preflight and help stay outside the host queue.

Private queue records reside in `/tmp/sniptale-qa-<uid>`. Recovery verifies the Linux boot ID and process start time. It stops abandoned descendants only when a readable process environment contains the matching ticket. A PID alone cannot establish ownership.

## Observability and failure

Read the first failed step before repeating a command.

| Location | Evidence |
| --- | --- |
| `.tmp/qa-observability/runs/` | Run ID, task, workflow, scope, controls, waits, resources, reuse, skips and failures |
| `.tmp/qa-logs/` | Bounded, sanitized logs by date and run ID |
| `.tmp/qa/` | Local state for freshness and reuse |
| `build/ci-artifacts/` | CI manifests, reports, receipts, checksums and available artifacts |

The run record separates new, worse and existing advisory findings. It links runs by task and workflow ID. Without an explicit workflow ID, the wrapper derives one from the task and base commit.

For a unit failure, use the test name, assertion, location and reproduction command when available. If the summary lacks a location, inspect the log. A failed CI run can retain diagnostic files. After a timeout, these files can be incomplete. Use [focused diagnostics](operator-handbook.md#focused-diagnostics) before repeating the failed stage.
