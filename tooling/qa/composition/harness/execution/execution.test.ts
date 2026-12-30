import { expect, it, vi } from 'vitest';
import * as unitRunner from '../../../proof/unit/verify-unit-tests.mjs';

import {
  collectCompositionIntegrityViolations,
  collectHarnessFormatterStep,
  collectHarnessStaticLane,
  collectHarnessTestLane,
  collectHarnessStepResults,
  createHarnessUnitTestRequest,
  shouldRunHarnessTypecheck,
} from './execution.mjs';

it('formats the harness diff before scheduling verification', async () => {
  const formatterWriter = vi.fn(() => ({
    candidateFiles: ['apps/extension/src/example.ts', 'tooling/qa/example.mjs'],
    writtenFiles: ['apps/extension/src/example.ts', 'tooling/qa/example.mjs'],
  }));

  await expect(
    collectHarnessFormatterStep(
      {
        allExistingTargetFiles: ['apps/extension/src/example.ts', 'tooling/qa/example.mjs'],
        existingTargetFiles: ['tooling/qa/example.mjs'],
      },
      { formatterWriter }
    )
  ).resolves.toMatchObject({
    label: 'Format',
    status: 'ok',
    detail: 'formatted=2; barrier=sequential-before-verification',
  });
  expect(formatterWriter).toHaveBeenCalledWith([
    'apps/extension/src/example.ts',
    'tooling/qa/example.mjs',
  ]);
});

const compositionControl = {
  id: 'qa.rule.example',
  kind: 'node',
  lanes: ['harness'],
  semanticClass: 'wrapper / CI composition',
  source: 'tooling/qa/composition/example.mjs',
  tool: 'example.mjs',
  owner: 'qa-platform',
  ruleDoc: 'docs/tooling/wrapper-summary.md',
  remediation: 'Run the exact composition owner proof.',
  truthSource: 'fixture',
  sourceExists: true,
  proofFiles: ['tooling/qa/composition/example.test.ts'],
};

function compositionDiscoveryFixture() {
  return {
    controls: [compositionControl],
    executables: [],
    packageQaScripts: [],
    policyFiles: [
      {
        path: 'tooling/configs/qa/example.data.json',
        consumers: ['tooling/qa/composition/example.mjs'],
      },
    ],
  };
}

function compositionPolicyFixture() {
  return {
    $comment: 'Only real exceptions are checked in.',
    schemaVersion: 4,
    exceptions: [] as Array<{ kind: string; path: string; rationale: string }>,
  };
}

it.each([
  {
    expectedRule: 'qa-executable-orphan',
    mutate: ({ discovery }: { discovery: ReturnType<typeof compositionDiscoveryFixture> }) => {
      discovery.executables.push({
        path: 'tooling/qa/composition/orphan.mjs',
        controlIds: [],
        scriptIds: [],
        origins: ['ast-entry:tooling/qa/composition/orphan.mjs#canonical-js-entry'],
        entrypointKind: 'guarded',
        importSafety: 'safe',
      });
    },
    name: 'new orphan executable',
  },
  {
    expectedRule: 'qa-control-policy-exception-stale',
    mutate: ({ policy }: { policy: ReturnType<typeof compositionPolicyFixture> }) => {
      policy.exceptions.push({
        kind: 'orphan-executable',
        path: 'tooling/qa/composition/removed.mjs',
        rationale: 'Fixture stale exception.',
      });
    },
    name: 'stale exception decision',
  },
  {
    expectedRule: 'qa-policy-file-no-consumer',
    mutate: ({ discovery }: { discovery: ReturnType<typeof compositionDiscoveryFixture> }) => {
      discovery.policyFiles[0].consumers = [];
    },
    name: 'consumerless policy',
  },
])('exposes $name through harness composition integrity', ({ expectedRule, mutate }) => {
  const discovery = compositionDiscoveryFixture();
  const policy = compositionPolicyFixture();
  mutate({ discovery, policy });

  expect(
    collectCompositionIntegrityViolations({
      catalog: [{}],
      discovery,
      policy,
      policyOptions: { readSource: () => '' },
    }).map(({ rule }) => rule)
  ).toContain(expectedRule);
});

const browserFile = 'tooling/test/e2e/extension-critical/editor-compound-shapes.spec.ts';
const unitFile = 'tooling/test/e2e/support/browser-viewport.test.ts';

const lockedAction = '.github/actions/setup-locked-node/action.yml';
const actionTests = [
  'tooling/ci/ci-contract.test.ts',
  'tooling/ci/validate-workflows.test.ts',
  'tooling/ci/workflow-contract.test.ts',
  'tooling/ci/dependency-freshness.test.ts',
  'tooling/ci/local-workflow-validation.test.ts',
];

it('runs the exact readers of the locked Node action without graph discovery', () => {
  const request = createHarnessUnitTestRequest({ harnessTargetFiles: [lockedAction] });
  expect(request).toEqual({
    directFiles: actionTests,
    maxWorkers: 1,
    requireTests: true,
    suite: 'harness',
  });
});

it('keeps the action readers exactly once alongside direct and related inputs', () => {
  const mixed = [lockedAction, unitFile, actionTests[0], browserFile, lockedAction];
  const direct = createHarnessUnitTestRequest({ harnessTargetFiles: mixed });
  expect(direct.directFiles?.slice().sort()).toEqual([...actionTests, unitFile].sort());
  const source = 'tooling/ci/other-source.mjs';
  const related = createHarnessUnitTestRequest({ harnessTargetFiles: [...mixed, source] });
  expect(related.relatedFiles?.slice().sort()).toEqual(
    [...actionTests, lockedAction, unitFile, source].sort()
  );
  expect(
    createHarnessUnitTestRequest({ harnessTargetFiles: ['.github/actions/other/action.yml'] })
      .directFiles
  ).toBeUndefined();
});

const canonicalProof = '.github/workflows/_canonical-proof.yml';
const toolchainLock = 'tooling/configs/ci/toolchain.lock.json';
const workflowTests = [
  ...actionTests,
  'tooling/ci/advisory-artifacts.test.ts',
  'tooling/ci/codeql-proof-contract.test.ts',
  'tooling/ci/coverage-proof-contract.test.ts',
  'tooling/ci/mediabunny-integration.test.ts',
  'tooling/ci/unit-proof-contract.test.ts',
];
const toolchainTests = [
  'tooling/ci/ci-contract.test.ts',
  'tooling/ci/dependency-freshness.test.ts',
  'tooling/ci/local-workflow-validation.test.ts',
  'tooling/ci/candidate-image-cache.test.ts',
  'tooling/ci/infrastructure-smoke.test.ts',
  'tooling/ci/npm-runtime.test.ts',
  'tooling/ci/local-execution-contract.test.ts',
  'tooling/ci/selectel/sdk-controller.test.ts',
  'tooling/ci/verify-project-toolchain.test.ts',
];

it.each([
  { file: canonicalProof, tests: workflowTests },
  {
    file: '.github/workflows/provenance.yml',
    tests: [
      ...actionTests,
      'tooling/ci/advisory-artifacts.test.ts',
      'tooling/ci/coverage-proof-contract.test.ts',
    ],
  },
  {
    file: '.github/workflows/_additional-reports.yml',
    tests: [
      'tooling/ci/workflow-contract.test.ts',
      'tooling/ci/ci-contract.test.ts',
      'tooling/ci/advisory-artifacts.test.ts',
      'tooling/ci/validate-workflows.test.ts',
      'tooling/ci/local-workflow-validation.test.ts',
      'tooling/ci/dependency-freshness.test.ts',
      'tooling/ci/mediabunny-integration.test.ts',
    ],
  },
  { file: toolchainLock, tests: toolchainTests },
])('selects the exact CI policy readers for $file', ({ file, tests }) => {
  const request = createHarnessUnitTestRequest({ harnessTargetFiles: [file] });
  expect(request.directFiles?.slice().sort()).toEqual([...tests].sort());
  expect(request.requireTests).toBe(true);
});

it('combines both CI policies once and keeps direct, owner-local and related tests', () => {
  const policies = [toolchainLock, canonicalProof, toolchainLock];
  const readers = [...new Set([...workflowTests, ...toolchainTests])];
  const both = createHarnessUnitTestRequest({ harnessTargetFiles: policies });
  expect(both.directFiles?.slice().sort()).toEqual([...readers].sort());

  const mixed = [...policies, lockedAction, unitFile, actionTests[0], browserFile];
  const direct = createHarnessUnitTestRequest({
    harnessTargetFiles: [...mixed, 'tooling/ci/runtime-parity.mjs'],
  });
  expect(direct.directFiles?.slice().sort()).toEqual(
    [...readers, unitFile, 'tooling/ci/runtime-parity.test.ts'].sort()
  );

  const unrelated = '.github/workflows/other.yml';
  const related = createHarnessUnitTestRequest({ harnessTargetFiles: [...mixed, unrelated] });
  expect(related.relatedFiles?.slice().sort()).toEqual(
    [...readers, canonicalProof, toolchainLock, lockedAction, unitFile, unrelated].sort()
  );
});

it('routes a lone browser spec away from Vitest without starting an empty suite', () => {
  const request = createHarnessUnitTestRequest({ harnessTargetFiles: [browserFile] });
  expect(request).toEqual({
    relatedFiles: [],
    requireTests: true,
    suite: 'harness',
    maxWorkers: 1,
  });
});

it('keeps real e2e unit tests and specs outside the browser profile in a mixed change', () => {
  const expected = [
    unitFile,
    'tooling/test/e2e/live/configuration.test.ts',
    'tooling/test/e2e/providers/s3/lab-state.test.ts',
    'tooling/test/e2e/support/view.spec.tsx',
    'tooling/qa/control.spec.ts',
  ];
  const request = createHarnessUnitTestRequest({
    harnessTargetFiles: [
      browserFile,
      ...expected,
      unitFile,
      'tooling/test/e2e/live/provider.spec.ts',
    ],
  });
  expect(request).toEqual({
    directFiles: expected,
    requireTests: true,
    suite: 'harness',
    maxWorkers: 1,
  });
});

it('retains the related closure for a source without an exact unit test alongside direct tests', () => {
  const other = 'tooling/ci/other-source.mjs';
  const request = createHarnessUnitTestRequest({
    harnessTargetFiles: [browserFile, unitFile, other, unitFile],
  });
  expect(request).toEqual({
    relatedFiles: [unitFile, other],
    requireTests: true,
    suite: 'harness',
    maxWorkers: 1,
  });
});

it('keeps 147 cases in 22 changed specs and preview performance out of harness execution', async () => {
  const cases = Array.from({ length: 147 }, (_, i) => ({
    file: 'tooling/test/e2e/extension-critical/view-' + (i % 22) + '.spec.ts',
    title: 'case ' + i,
  }));
  const specs = [
    ...new Set(cases.map((item) => item.file)),
    'tooling/test/e2e/preview-performance.spec.ts',
  ];
  expect(specs).toHaveLength(23);
  const browser = vi.fn(() => []);
  const unit = { label: 'Unit tests', status: 'failed', stderr: 'unit failed' };
  const schedule = vi.fn((context) => {
    expect(createHarnessUnitTestRequest(context).directFiles).toEqual([unitFile]);
    return [unit];
  });
  const result = await collectHarnessStepResults({
    context: { harnessTargetFiles: [...specs, unitFile] },
    collectors: {
      collectFormatterStep: () => ({ label: 'Format', status: 'ok' }),
      collectBrowserSteps: browser,
    },
    scheduledStepCollector: schedule,
  });
  expect(schedule).toHaveBeenCalledOnce();
  expect(browser).not.toHaveBeenCalled();
  expect(result.steps).toEqual([{ label: 'Format', status: 'ok' }, unit]);
  const { unitTestStep } = await collectHarnessTestLane(
    { harnessTargetFiles: specs },
    { maxWorkers: 1 }
  );
  expect(unitTestStep).toMatchObject({
    status: 'skipped',
    detail: expect.stringContaining('not run'),
  });
});

it('runs exact changed and owner-local harness tests without broad sibling or graph fan-out', () => {
  expect(
    createHarnessUnitTestRequest(
      {
        harnessTargetFiles: ['tooling/qa/policy/targets/verify-target-only-paths.mjs'],
      },
      { maxWorkers: 4 }
    )
  ).toEqual({
    directFiles: ['tooling/qa/policy/targets/verify-target-only-paths.test.ts'],
    maxWorkers: 4,
    requireTests: true,
    suite: 'harness',
  });
});

it.each([
  [
    'tooling/qa/audits/supply-chain/npm-audit.mjs',
    'tooling/qa/audits/supply-chain/npm-audit.test.ts',
  ],
  [
    'tooling/qa/composition/build/build-step.mjs',
    'tooling/qa/composition/build/build-step.test.ts',
  ],
  ['tooling/release/package/package-dist.mjs', 'tooling/release/package/package-dist.test.ts'],
  [
    'tooling/qa/guards/architecture/architecture-guardrails/check.mjs',
    'tooling/qa/guards/architecture/architecture-guardrails/check.test.ts',
  ],
])('selects exact lifecycle owner proof for %s', (sourceFile, testFile) => {
  expect(
    createHarnessUnitTestRequest({ harnessTargetFiles: [sourceFile] }, { maxWorkers: 4 })
  ).toEqual({
    directFiles: [testFile],
    maxWorkers: 4,
    requireTests: true,
    suite: 'harness',
  });
});

it('keeps the static lane limited to composition integrity and dependency admission', async () => {
  const result = await collectHarnessStaticLane(
    { harnessTargetFiles: ['tooling/qa/composition/harness/execution/execution.mjs'] },
    {
      collectors: {
        collectCompositionIntegrityStep: () => ({
          label: 'QA composition integrity',
          status: 'ok' as const,
        }),
        collectDependencyAdmissionStep: () => ({
          label: 'Dependency admission',
          status: 'skipped' as const,
        }),
      },
    }
  );

  expect(result.steps.map(({ label }) => label)).toEqual([
    'QA composition integrity',
    'Dependency admission',
  ]);
  expect(result.steps).not.toEqual(
    expect.arrayContaining([
      expect.objectContaining({ label: 'Structural risk' }),
      expect.objectContaining({ label: 'Audit' }),
    ])
  );
});

it('runs harness typecheck for typecheck-control changes, not unrelated harness code', () => {
  expect(
    shouldRunHarnessTypecheck({
      harnessTargetFiles: ['tooling/qa/proof/typecheck/typecheck-project-map.mjs'],
    })
  ).toBe(true);
  expect(shouldRunHarnessTypecheck({ harnessTargetFiles: ['package.json'] })).toBe(true);
  expect(
    shouldRunHarnessTypecheck({ harnessTargetFiles: ['tooling/qa/wrappers/checkpoint.test.ts'] })
  ).toBe(false);
});

it('awaits the format barrier before scheduling any harness lane', async () => {
  let releaseFormat: ((value: { label: string; status: 'ok' }) => void) | undefined;
  const formatResult = new Promise<{ label: string; status: 'ok' }>((resolve) => {
    releaseFormat = resolve;
  });
  const scheduledStepCollector = vi.fn(async () => [{ label: 'Oxlint', status: 'ok' as const }]);
  const result = collectHarnessStepResults({
    context: {
      harnessTargetFiles: ['tooling/qa/core/example.mjs'],
      harnessVerificationTargetFiles: ['tooling/qa/core/example.mjs'],
    },
    collectors: { collectFormatterStep: () => formatResult },
    scheduledStepCollector,
  });

  await Promise.resolve();
  expect(scheduledStepCollector).not.toHaveBeenCalled();
  releaseFormat?.({ label: 'Format', status: 'ok' });

  await expect(result).resolves.toMatchObject({
    steps: [{ label: 'Format' }, { label: 'Oxlint' }],
  });
  expect(scheduledStepCollector).toHaveBeenCalledOnce();
});

it('retains the format step without scheduling an empty post-format harness', async () => {
  const schedule = vi.fn();
  const format = vi.fn(async () => ({ label: 'Format', status: 'ok' as const }));
  const result = await collectHarnessStepResults({
    context: { harnessTargetFiles: ['tooling/example.mjs'] },
    refreshAfterFormat: () => ({ harnessTargetFiles: [], harnessVerificationTargetFiles: [] }),
    collectors: { collectFormatterStep: format },
    scheduledStepCollector: schedule,
  });
  expect(format).toHaveBeenCalledOnce();
  expect(schedule).not.toHaveBeenCalled();
  expect(result.skipped).toBe(true);
  expect(result.steps.map(({ label }) => label)).toEqual(['Format', 'QA release harness']);
});

it('does not schedule harness lanes when the format barrier fails', async () => {
  const scheduledStepCollector = vi.fn();
  const result = await collectHarnessStepResults({
    context: {
      harnessTargetFiles: ['tooling/qa/core/example.mjs'],
      harnessVerificationTargetFiles: ['tooling/qa/core/example.mjs'],
    },
    collectors: {
      collectFormatterStep: async () => ({ label: 'Format', status: 'failed' as const }),
    },
    scheduledStepCollector,
  });

  expect(result.steps).toEqual([{ label: 'Format', status: 'failed' }]);
  expect(scheduledStepCollector).not.toHaveBeenCalled();
});

it('restricts direct and related Vitest at the harness lane and never calls it for specs alone', async ({
  onTestFinished,
}) => {
  const run = vi
    .spyOn(unitRunner, 'runUnitTests')
    .mockReturnValue({ status: 0, stdout: '', stderr: '' });
  onTestFinished(() => run.mockRestore());
  const performance = 'tooling/test/e2e/preview-performance.spec.ts';
  const unit = 'tooling/test/e2e/run-e2e.test.ts';
  const source = 'tooling/ci/other-source.mjs';
  const lane = (files: string[]) =>
    collectHarnessTestLane(
      { harnessTargetFiles: [browserFile, performance, ...files] },
      { maxWorkers: 1 }
    );
  expect((await lane([])).unitTestStep.status).toBe('skipped');
  expect(run).not.toHaveBeenCalled();
  expect((await lane([unit])).unitTestStep.status).toBe('ok');
  expect((await lane([unit, source])).unitTestStep.status).toBe('ok');
  const required = { suite: 'harness', maxWorkers: 1, requireTests: true, localToolsOnly: true };
  expect(run.mock.calls).toEqual([
    [{ ...required, directFiles: [unit] }],
    [{ ...required, relatedFiles: [unit, source] }],
  ]);
});

it('preserves direct CI readers for each independent runtime input and graph discovery for code', () => {
  const readers = (file: string) => createHarnessUnitTestRequest({ harnessTargetFiles: [file] });
  for (const name of ['consumers.patch', 'inputs.json', 'init-template.cjs.txt', 'verify.mjs']) {
    const direct = readers('tooling/ci/npm-adapter/' + name).directFiles;
    expect(direct).toContain('tooling/ci/npm-runtime.test.ts');
    expect(direct).toContain('tooling/ci/npm-adapter/verify.test.ts');
  }
  const policy = 'tooling/ci/dependency-freshness.test.ts';
  const docker = readers('tooling/ci/Dockerfile').directFiles;
  expect(docker).toEqual(expect.arrayContaining([policy, 'tooling/ci/dockerfile-policy.test.ts']));
  expect(readers('tooling/configs/ci/npm/package-lock.json').directFiles).toContain(policy);
  expect(readers('tooling/ci/local-toolchain.mjs').directFiles).toContain(
    'tooling/ci/local-execution-contract.test.ts'
  );
  expect(readers('tooling/configs/ci/fast-gate-inputs.json').directFiles).toHaveLength(4);
  expect(readers('tooling/ci/control-digest.mjs').relatedFiles).toContain(
    'tooling/ci/control-digest.mjs'
  );
  for (const name of ['prepare-version', 'provenance-finalize', 'release']) {
    const direct = readers('.github/workflows/' + name + '.yml').directFiles;
    expect(direct).toContain('tooling/ci/mediabunny-integration.test.ts');
    expect(direct).toContain(policy);
    if (name === 'release') expect(direct).toContain('tooling/ci/coverage-proof-contract.test.ts');
  }
});
