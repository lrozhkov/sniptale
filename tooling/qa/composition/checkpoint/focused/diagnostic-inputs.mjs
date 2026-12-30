// Only the fixed source readers below can run without a verified harness. They do
// not select tests, spawn a wrapper, run product code or publish reusable proof.
export const SHARED_INPUTS = [
  '.npmrc',
  '.nvmrc',
  'tooling/configs/qa/quality-baseline.json',
  'tooling/qa/runtime/cache/file-fingerprint.mjs',
  'tooling/qa/analysis/git/',
  'tooling/qa/policy/paths/repository-contained-paths.mjs',
  // allQualityCodeFiles already depends on the import-only diff filter.
  'tooling/qa/analysis/imports/import-only-diff/',
  'tooling/qa/analysis/source/',
  'tooling/qa/analysis/repository/',
  'tooling/qa/policy/baselines/',
  'tooling/qa/policy/quality/',
  'tooling/qa/runtime/scope/',
  'tooling/qa/runtime/process/',
  'tooling/qa/runtime/observability/',
  'tooling/qa/composition/catalog/',
  'tooling/qa/composition/scope/',
  'tooling/qa/guards/security/verify-dependency-admission.mjs',
  'tooling/qa/composition/checkpoint/focused-qa-helpers.mjs',
  'tooling/qa/composition/checkpoint/focused-qa-results.mjs',
  'tooling/qa/composition/checkpoint/focused/product-diagnostics.mjs',
  'tooling/qa/composition/checkpoint/focused/diagnostic-inputs.mjs',
];
export const CHECK_INPUTS = {
  'HTML sanitizer ownership': ['tooling/qa/guards/security/html-sanitizer-ownership/'],
  'Changed-line readability': ['tooling/qa/guards/quality/readability/line-length/'],
  'Dead commented code': [
    'tooling/qa/composition/quality/dead-commented-code.mjs',
    'tooling/qa/guards/quality/dead-code/commented-code/',
  ],
  'Structural risk': [
    'tooling/qa/guards/architecture/runtime-topology/',
    'tooling/qa/analysis/structural-risk/',
    'tooling/qa/composition/preflight/task-topology-lineage.mjs',
    'tooling/configs/qa/structural-risk-allowances.data.json',
  ],
};

export function changedInput(files, inputs) {
  return files.some(
    (file) =>
      !file.endsWith('.test.ts') &&
      inputs.some((input) => (input.endsWith('/') ? file.startsWith(input) : file === input))
  );
}

// The focused adapters form one static module graph. Check its executable inputs
// before importing the registry. A changed syntax policy blocks both projections.
export const GUARDRAIL_INPUTS = [
  'tooling/qa/composition/checkpoint/focused/code-steps.mjs',
  'tooling/qa/composition/checkpoint/focused/source-guardrails.mjs',
  'tooling/qa/composition/control-inventory/verify-quality-contract-step-definitions.mjs',
  'tooling/qa/composition/preflight/task-topology-lineage.mjs',
  'tooling/qa/composition/runtime/',
  'tooling/qa/analysis/dependency-graph/module-import-graph.mjs',
  'tooling/qa/analysis/structural-risk/ast.mjs',
  'tooling/qa/audits/ast-grep/',
  'tooling/qa/audits/contracts/',
  'tooling/qa/audits/profiles/',
  'tooling/qa/evidence/repo-audit-evidence/',
  'tooling/qa/proof/build/build-test-file-classifier.mjs',
  'tooling/qa/policy/browser-adapters/',
  'tooling/qa/policy/messaging/',
  'tooling/qa/tools/tool-cli.mjs',
  'tooling/configs/qa/audit-profiles.data.json',
  'tooling/configs/qa/app-core-owner-policy.data.json',
  'tooling/configs/qa/instance-ownership.data.json',
  'tooling/configs/qa/security-network-ownership.data.json',
  ...[
    'architecture/app-core/',
    'architecture/architecture-guardrails/',
    'architecture/forwarding-module-drift/',
    'architecture/ownership/instance-ownership/',
    'architecture/runtime-topology/',
    'architecture/topology-fragmentation/',
    'audit/execution/',
    'audit/storage/',
    'boundaries/boundary-casts/',
    'boundaries/boundary-inputs/',
    'boundaries/browser/browser-adapters/',
    'boundaries/messaging/',
    'boundaries/verify-messaging.mjs',
    'lifecycle/persistence-ownership/',
    'lifecycle/read-path-side-effects/',
    'product-contracts/archive/',
    'product-contracts/entrypoints/',
    'product-contracts/ui-automation/',
    'product-contracts/verify-domain-fixture-realism.mjs',
    'product-contracts/verify-parser-snapshot-purity.mjs',
    'quality/detached-controller-methods/',
    'quality/naming/',
    'quality/verify-suppression-directives.mjs',
    'security/helpers/',
    'security/network/',
    'security/security-policy-utils.mjs',
  ].map((file) => 'tooling/qa/guards/' + file),
];

export const LINT_INPUTS = [
  'tooling/qa/composition/checkpoint/focused/oxlint-step.mjs',
  'tooling/qa/composition/checkpoint/focused/diagnostic-lint.mjs',
  'tooling/qa/guards/quality/verify-oxlint.mjs',
  'tooling/qa/guards/product-contracts/contracts/contract-enum-guard.mjs',
  'tooling/qa/composition/quality/logging-projection.mjs',
];
