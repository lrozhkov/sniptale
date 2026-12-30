import { collectControlDiscovery, readControlPolicy } from '../../control-inventory/discovery.mjs';
import { collectControlPolicyViolations } from '../../control-inventory/policy.mjs';
import { QA_CONTROL_CATALOG } from '../../catalog/catalog.mjs';
import {
  createFailureStep,
  createOkStep,
  createSkippedStep,
  createViolationStep,
} from '../../checkpoint/focused-qa-results.mjs';
import {
  HARNESS_QA_SUITE,
  hasHarnessVerificationQaTargets,
  isBrowserSpecFile,
} from '../../scope/qa-scope.mjs';
import {
  measureAsyncStep,
  measureSyncStep,
} from '../../../runtime/observability/step-timing.helpers.mjs';
import {
  DEFAULT_OXLINT_ROOTS,
  requiresFullOxlintClosure,
  runOxlint,
} from '../../../guards/quality/verify-oxlint.mjs';
import { runFormatterWrite } from '../../../guards/quality/verify-oxfmt.mjs';
import { runTypecheck } from '../../../proof/typecheck/execution/check.mjs';
import { requiresFullTypecheckControlProof } from '../../../proof/typecheck/typecheck-project-map.mjs';
import { runUnitTests } from '../../../proof/unit/verify-unit-tests.mjs';
import {
  expandRelatedTestScope,
  hasOwnerLocalTest,
  isVitestTestFile,
} from '../../../proof/unit/unit-test-plan.mjs';
import { runDependencyAdmissionCheck } from '../../../guards/security/verify-dependency-admission.mjs';
import { collectScheduledHarnessStepResults } from './scheduler.mjs';

function collectMeasuredViolationStep(label, header, runner) {
  const { durationMs, value } = measureSyncStep(runner);
  return { ...createViolationStep(label, header, value), durationMs };
}

export function collectHarnessFormatterStep(context, { formatterWriter = runFormatterWrite } = {}) {
  return measureAsyncStep(async () => {
    const result = formatterWriter(context.allExistingTargetFiles ?? context.existingTargetFiles);
    if (result.candidateFiles.length === 0) {
      return createSkippedStep('Format');
    }

    return createOkStep(
      'Format',
      `formatted=${result.writtenFiles.length}; barrier=sequential-before-verification`
    );
  }).then(({ durationMs, value }) => ({ ...value, durationMs }));
}

export function collectCompositionIntegrityViolations({
  catalog = QA_CONTROL_CATALOG,
  discovery = collectControlDiscovery(),
  policy = readControlPolicy(),
  policyOptions,
} = {}) {
  // Importing the catalog validates its identities, proof files, and scheduler metadata.
  if (catalog.length === 0) {
    return [
      {
        rule: 'qa-catalog-empty',
        file: 'tooling/qa/composition/catalog/catalog.data.mjs',
        line: 1,
        message: 'QA catalog must contain at least one control',
      },
    ];
  }
  return collectControlPolicyViolations(discovery, policy, policyOptions);
}

function collectCompositionIntegrityStep() {
  return collectMeasuredViolationStep(
    'QA composition integrity',
    'QA composition integrity violations found:',
    () => ({ skipped: false, violations: collectCompositionIntegrityViolations() })
  );
}

function collectTypecheckStep(context, { checkerCount } = {}) {
  if (!shouldRunHarnessTypecheck(context)) {
    return createSkippedStep('Typecheck');
  }

  const { durationMs, value } = measureSyncStep(() => runTypecheck({ checkerCount }));
  return value.status === 0
    ? {
        ...createOkStep(
          'Typecheck',
          `typescript=${value.typecheckToolVersion}; checkers=${value.typecheckCheckerCount}`
        ),
        durationMs,
      }
    : createFailureStep('Typecheck', 'failed', {
        stdout: value.stdout,
        stderr: value.stderr,
        durationMs,
      });
}

export function shouldRunHarnessTypecheck(context) {
  return requiresFullTypecheckControlProof(context.harnessTargetFiles);
}

function collectDependencyAdmissionStep(context) {
  return collectMeasuredViolationStep(
    'Dependency admission',
    'Dependency admission violations found:',
    () => runDependencyAdmissionCheck({ files: context.harnessTargetFiles })
  );
}

async function collectUnitTestStep(context, { maxWorkers }) {
  const request = createHarnessUnitTestRequest(context, { maxWorkers });
  if ((request.directFiles ?? request.relatedFiles).length === 0) {
    return createSkippedStep(
      'Unit tests',
      context.harnessTargetFiles.some(isBrowserSpecFile)
        ? 'no Vitest targets; browser cases not run (select with npm run qa:e2e:case)'
        : 'no executable changed harness files'
    );
  }

  const { durationMs, value } = await measureAsyncStep(() =>
    runUnitTests({ ...request, localToolsOnly: true })
  );
  const scope = request.directFiles
    ? 'direct harness tests, files=' + request.directFiles.length
    : 'related harness suite';
  const detail = context.harnessTargetFiles.some(isBrowserSpecFile)
    ? scope + '; browser cases not run (select with npm run qa:e2e:case)'
    : scope;
  return value.status === 0
    ? { ...createOkStep('Unit tests', detail), durationMs }
    : createFailureStep('Unit tests', 'failed', {
        stdout: value.stdout,
        stderr: value.stderr,
        durationMs,
      });
}

// Vitest cannot trace CI inputs read through the filesystem.
const CI_POLICY_TESTS = [
  'tooling/ci/dependency-freshness.test.ts',
  'tooling/ci/local-workflow-validation.test.ts',
];
const ACTION_TESTS = ['tooling/ci/workflow-contract.test.ts', ...CI_POLICY_TESTS];
const REPORT_TESTS = [
  'tooling/ci/workflow-contract.test.ts',
  'tooling/ci/ci-contract.test.ts',
  'tooling/ci/advisory-artifacts.test.ts',
  'tooling/ci/validate-workflows.test.ts',
  'tooling/ci/local-workflow-validation.test.ts',
  'tooling/ci/dependency-freshness.test.ts',
];
const RELEASE_TESTS = [...REPORT_TESTS, 'tooling/ci/mediabunny-integration.test.ts'];
const NPM_TESTS = [
  'tooling/ci/npm-runtime.test.ts',
  'tooling/ci/npm-adapter/verify.test.ts',
  'tooling/ci/ci-contract.test.ts',
  'tooling/ci/local-execution-contract.test.ts',
  'tooling/ci/candidate-image-cache.test.ts',
];
const CI_INPUT_TESTS = new Map([
  ['.github/workflows/prepare-version.yml', RELEASE_TESTS],
  ['.github/workflows/provenance-finalize.yml', RELEASE_TESTS],
  [
    '.github/workflows/release.yml',
    [...RELEASE_TESTS, 'tooling/ci/coverage-proof-contract.test.ts'],
  ],
  ['tooling/ci/local-toolchain.mjs', ['tooling/ci/local-execution-contract.test.ts']],
  [
    'tooling/configs/ci/fast-gate-inputs.json',
    [
      'tooling/ci/fast-gate-inputs.test.ts',
      'tooling/ci/admit-candidate-proof.test.ts',
      'tooling/ci/artifacts.identity.test.ts',
      'tooling/ci/mediabunny-integration.test.ts',
    ],
  ],
  [
    'tooling/ci/Dockerfile',
    [
      'tooling/ci/ci-contract.test.ts',
      'tooling/ci/candidate-image-cache.test.ts',
      'tooling/ci/dockerfile-policy.test.ts',
      'tooling/ci/dependency-freshness.test.ts',
    ],
  ],
  ['tooling/ci/npm-adapter/consumers.patch', NPM_TESTS],
  ['tooling/ci/npm-adapter/inputs.json', NPM_TESTS],
  ['tooling/ci/npm-adapter/init-template.cjs.txt', NPM_TESTS],
  ['tooling/ci/npm-adapter/verify.mjs', NPM_TESTS],
  ['tooling/ci/npm-runtime.mjs', NPM_TESTS],
  ['tooling/configs/ci/npm/package.json', NPM_TESTS],
  [
    'tooling/configs/ci/npm/package-lock.json',
    [...NPM_TESTS, 'tooling/ci/dependency-freshness.test.ts'],
  ],
  [
    '.github/workflows/_additional-reports.yml',
    [...REPORT_TESTS, 'tooling/ci/mediabunny-integration.test.ts'],
  ],
  ['.github/workflows/pr.yml', REPORT_TESTS],
  [
    '.github/workflows/provenance.yml',
    [...REPORT_TESTS, 'tooling/ci/coverage-proof-contract.test.ts'],
  ],
  [
    '.github/actions/setup-locked-node/action.yml',
    ['tooling/ci/ci-contract.test.ts', 'tooling/ci/validate-workflows.test.ts', ...ACTION_TESTS],
  ],
  [
    '.github/workflows/_canonical-proof.yml',
    [
      ...ACTION_TESTS,
      'tooling/ci/ci-contract.test.ts',
      'tooling/ci/advisory-artifacts.test.ts',
      'tooling/ci/codeql-proof-contract.test.ts',
      'tooling/ci/coverage-proof-contract.test.ts',
      'tooling/ci/mediabunny-integration.test.ts',
      'tooling/ci/unit-proof-contract.test.ts',
      'tooling/ci/validate-workflows.test.ts',
    ],
  ],
  [
    'tooling/configs/ci/toolchain.lock.json',
    [
      ...CI_POLICY_TESTS,
      'tooling/ci/ci-contract.test.ts',
      'tooling/ci/candidate-image-cache.test.ts',
      'tooling/ci/infrastructure-smoke.test.ts',
      'tooling/ci/npm-runtime.test.ts',
      'tooling/ci/local-execution-contract.test.ts',
      'tooling/ci/selectel/sdk-controller.test.ts',
      'tooling/ci/verify-project-toolchain.test.ts',
    ],
  ],
]);

// Run only the affected harness test closure.
export function createHarnessUnitTestRequest(context, { maxWorkers = 1 } = {}) {
  const inputs = new Set(
    context.harnessTargetFiles.filter((file) => !file.endsWith('.md') && !isBrowserSpecFile(file))
  );
  for (const [file, readers] of CI_INPUT_TESTS) {
    if (!inputs.has(file)) continue;
    for (const test of readers) inputs.add(test);
  }
  const relatedFiles = [...inputs];
  const directFiles = expandRelatedTestScope(relatedFiles).filter((file) =>
    isVitestTestFile(file, HARNESS_QA_SUITE)
  );
  const tests = new Set(directFiles);
  // A direct test must not hide an unrelated source without a co-located test.
  const exact = relatedFiles.every(
    (file) => CI_INPUT_TESTS.has(file) || tests.has(file) || hasOwnerLocalTest(file, tests)
  );
  return {
    ...(exact && directFiles.length > 0 ? { directFiles } : { relatedFiles }),
    maxWorkers,
    requireTests: true,
    suite: HARNESS_QA_SUITE,
  };
}

export async function collectHarnessStaticLane(context, { collectors = {} } = {}) {
  const resolvedCollectors = {
    collectCompositionIntegrityStep,
    collectDependencyAdmissionStep,
    ...collectors,
  };

  return {
    steps: [
      resolvedCollectors.collectCompositionIntegrityStep(),
      resolvedCollectors.collectDependencyAdmissionStep(context),
    ],
  };
}

export function collectHarnessOxlintLane(context) {
  const files = requiresFullOxlintClosure(context.harnessTargetFiles)
    ? DEFAULT_OXLINT_ROOTS
    : (context.qualityJsLikeFiles ?? context.jsLikeFiles);
  return { oxlintStep: runOxlint({ files }).step };
}

export function collectHarnessTypecheckLane(context, options) {
  return { typecheckStep: collectTypecheckStep(context, options) };
}

export async function collectHarnessTestLane(context, { maxWorkers }) {
  return { unitTestStep: await collectUnitTestStep(context, { maxWorkers }) };
}

function skippedHarness(context, steps = []) {
  const reason =
    context.harnessTargetFiles.length > 0
      ? 'data-only inventory does not require harness execution'
      : 'no changed harness files';
  return { skipped: true, steps: [...steps, createOkStep('QA release harness', reason)] };
}

export async function collectHarnessStepResults({
  context,
  collectors = {},
  refreshAfterFormat,
  scheduledStepCollector = collectScheduledHarnessStepResults,
} = {}) {
  if (!hasHarnessVerificationQaTargets(context)) return skippedHarness(context);

  const formatStep = await (collectors.collectFormatterStep ?? collectHarnessFormatterStep)(
    context
  );
  if (formatStep.status === 'failed') {
    return { skipped: false, steps: [formatStep] };
  }
  const verificationContext = refreshAfterFormat ? refreshAfterFormat() : context;
  if (!hasHarnessVerificationQaTargets(verificationContext)) {
    return skippedHarness(verificationContext, [formatStep]);
  }
  const scheduledSteps = await scheduledStepCollector(verificationContext);
  const steps = [formatStep, ...scheduledSteps];
  return {
    skipped: false,
    steps: steps.map((step) =>
      step.label === 'Oxlint' && step.durationMs == null ? { ...step, durationMs: 0 } : step
    ),
  };
}
