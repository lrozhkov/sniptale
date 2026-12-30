# Code quality

Start with the [implementation rules](../engineering/implementation-rules.md). Use the [wrapper summary](wrapper-summary.md) to select a command and the [operator handbook](operator-handbook.md#focused-diagnostics) to diagnose a failure.

## Source rules

| Before you submit a change | What the tools enforce |
| --- | --- |
| Format supported files with `npm run format:write` when necessary. Keep each Markdown paragraph on one line. | Oxfmt uses the repository configuration. [Documentation policy](../../tooling/qa/guards/documentation/docs-topology.mjs) rejects hard-wrapped prose and formatter admission for authored Markdown. |
| Aim for 100 characters per code line. Split a long expression at a meaningful operation. | The default [limit](../../tooling/qa/policy/quality/quality.config.mjs) is 120. The [line classifier](../../tooling/qa/guards/quality/readability/line-length/utils.mjs) allows 200 for recognized module references, 240 for specific literals and 1000 for recognized data or fixture lines. These limits apply to code. |
| Give the file a [role within its owner](../architecture/code-organization.md#owner-folders). Remove unused exports, duplicate branches and commented code. | Naming, dead code and forwarding rules apply alongside the [dependency rules](../../.dependency-cruiser.cjs). Keep shared modules independent of the application. Avoid cycles. |
| Use type-only imports for types. Narrow unknown values, handle promises and cover every case in a union. | [Oxlint](../../.oxlintrc.json) rejects explicit `any` and unsafe operations in production TypeScript under the extension and package source roots. Test overrides have a separate scope. |
| Resolve all warnings and errors from [`npm run lint`](../../package.json). Check React dependencies, accessibility and security rules. | The runner in `tooling/qa/guards/quality/verify-oxlint.mjs` uses `--deny-warnings`. A warning fails QA. Do not introduce inline ESLint or TypeScript suppressions in production code. |
| Parse [external values](../engineering/implementation-rules.md#boundary-values) before use. Route browser access, network requests, logging and writes through their owners. | Guards inspect listener inputs, assertions, browser adapters, fetch ownership, diagnostics, storage mutations and side effects on read paths. |
| Exercise the public operation and its failure path. Check which tests ran. | Checkpoint rejects an invalid test map. It also rejects a new eligible file without a local test owner. See [coverage](#coverage-and-assurance). |

For example, a new message handler needs more than a type declaration. Reject the wrong sender and malformed data before the write. Test a valid request and both refusals. Check that neither refusal changed storage.

## Blocking and advisory results

An unauthorized import, a dead export or a forbidden write can block QA. A change to a public contract can require review even when the static checks pass. Inspect the [control catalog](../../tooling/qa/composition/catalog/catalog.mjs) for wrapper coverage and the [QA scope](../../tooling/qa/composition/scope/qa-scope.mjs) for product and harness ownership.

[Structural risk](../../tooling/qa/analysis/structural-risk/report.mjs) reports complexity, size, state, effects and cohesion as advisories. A score or line count alone does not require a split. Trace the behavior first. Extract an independent responsibility or keep a cohesive operation together. An enforced boundary violation still blocks QA.

Generated facts must match the generator output. A wording warning requires inspection. Missing required paths, links or contract text can fail the documentation checks.

## Coverage and assurance

Checkpoint selects tests and coverage from the changed code. For each selected product file, meet both [thresholds](../../tooling/qa/proof/coverage/test-coverage/registry.mjs) across the file. A missing result fails the check.

| Product group | Lines | Branches |
| --- | ---: | ---: |
| `core` | 80% | 70% |
| `ui` | 70% | 60% |

The [selector](../../tooling/qa/proof/coverage/test-coverage/thresholds.mjs) uses exact entries, exclusions and path groups. A new eligible file outside a group uses the `ui` thresholds. For example, a `core` file with 85% line coverage and 69% branch coverage fails the branch requirement.

- Add an adjacent test or an exact [owner mapping](../../tooling/qa/proof/focused-coverage/focused-coverage-owner-map.mjs) for new eligible code.
- Checkpoint runs all known tests. If the set of additional tests exceeds the budget, checkpoint runs them in groups. It combines coverage from the same inputs before it checks the thresholds.
- For existing files with ambiguous ownership, checkpoint can use matching full product proof. The editor CLI tests remain separate. Without proof, resolve the ownership gap for [high-risk paths](../../tooling/qa/composition/checkpoint/focused/high-risk-proof.mjs). For other paths, checkpoint runs the full product suite locally. An incomplete result blocks closeout.
- Review uncovered branches on changed lines, even if the file meets both thresholds. If the report has invalid source locations, checkpoint marks the affected branch information as unknown.
- Full product coverage in [Fast proof](ci-cd.md#proof-graph) runs the product tests and reports coverage across the product. A local pass covers only the selected inputs.
- A [harness coverage run](../../vitest.config.ts) requires 70% of statements, 67% of branches, 78% of functions and 70% of lines overall. A harness unit test run alone does not measure these percentages.

## Exceptions

Inspect the flagged code first. Fix established defects. Record only a proven false positive as `tool-noise`. Include the rule, exact scope, owner, reason and removal condition. Include a review date when the schema requires one.

The [quality baseline](../../tooling/configs/qa/quality-baseline.json) binds a rule and file to one line or a content hash. Structural allowances bind the symbol, signature and syntax tree. [Clone allowances](../../tooling/qa/audits/jscpd/jscpd-baseline-contract.mjs) bind both endpoints. The audit rejects unmatched clones, changed identities and expired reviews. An unused clone allowance produces an advisory.

Do not add debt to a baseline. Do not refresh it automatically, weaken a rule or exempt a directory or message pattern. Remove stale exceptions. Only a policy with blocking expiry makes age alone a failure.

## Guard acceptance

Use a custom check only for an invariant that types, maintained analyzers and existing tests cannot express fully.

1. Identify a reachable defect or the exact invariant.
2. Check the owner, scan roots, [consumers](../../tooling/qa/composition/control-inventory/discovery.mjs) and modes against the current tree.
3. Check that the scan examines an eligible target or explicit repository state.
4. Show that valid code passes without artificial files, names or abstractions.
5. For a blocking check, add a deterministic case that must fail.
6. Check the declared scope in both changed-file and full scans.

Remove a redundant check or one that examines no eligible input. Combine checks that use the same evidence for the same invariant. Prefer a maintained analyzer when it preserves the full rule. Use ast-grep for syntax patterns that need no semantic information.

## Interface color checks

The [design system check for colors](../../tooling/qa/guards/product-contracts/design-system/theme-sources.mjs) runs in the [checkpoint](../../tooling/qa/composition/checkpoint/focused-triggered/execution.mjs) and in [full verification](../../tooling/qa/composition/repository/full-verification/execution.mjs). A change to a component alone can start this check. It reads the shared CSS, the extension sources, public scripts, editor and UI package.

- Fix the role in the specified file. A fallback can hide a missing role in the browser.
- Define shared roles for both modes on the page and the shadow host. Remove cycles in the CSS variables.
- Keep the [accent background and label](../design.md#use-color-roles) together. The check covers explicit CSS declarations and literal utility classes.
- Keep colors that belong to user content separate. The check permits literal values in project data.

The [palette tests](../../apps/extension/src/contracts/settings/palette-colors.test.ts) check the presets and the contrast rules. The [token tests](../../apps/extension/src/design-system/catalog/registry/token-groups.test.ts) compare CSS and runtime values. They also check controls on video and marker colors. Static checks cannot predict every computed style. Check the affected states in the product.

Use [exact reader mappings](../../tooling/qa/proof/focused-coverage/maps/local.mjs) for CSS and other resources that tests read from disk. For a new resource, check its [eligibility](../../tooling/qa/proof/focused-coverage/production-targets.mjs) and add a test for a change to that resource alone. Keep executable coverage targets in the code registry.

Run `npm run qa:release-harness` after a change to QA controls. Run `npm run qa:checkpoint` for the complete change. See the [operator handbook](operator-handbook.md) for the other checks.

## Authorities

Use the [catalog entries](../../tooling/qa/composition/catalog/catalog.data.mjs) for control names and the [audit profiles](../../tooling/configs/qa/audit-profiles.data.json) for required external tools. The [baseline validator](../../tooling/qa/policy/baselines/shared-baseline.mjs) defines the exact fields for each allowance. A generated summary cannot authorize an exception.
