import fs from 'node:fs';

import { expect, it, vi } from 'vitest';
import {
  FOCUSED_DIRECT_WRAPPER_STEPS,
  FULL_DIRECT_WRAPPER_STEPS,
} from '../../evidence/repo-audit-evidence/registry.mjs';

const VERIFY_ALL_VIOLATION_STEP_ORDER = [
  'Architecture guardrails',
  'Boundary casts',
  'Boundary inputs',
  'ZIP package profile',
  'Network fetch policy',
  'Entrypoint wiring',
  'Config policy',
  'Extension build layout',
  'Dependency admission',
  'Secret storage',
  'Sensitive retention',
  'Fetch ownership',
  'Diagnostic sanitization',
  'Suppression directives',
  'Messaging',
  'Forwarding module drift',
  'Read path side effects',
  'Persistence ownership',
  'Parser snapshot purity',
  'Documentation facts',
  'Manifest integrity',
  'Manifest permissions',
  'Runtime topology',
  'Package boundaries',
  'App-core owners',
  'Target-only paths',
  'OSS release surface',
  'Browser adapters',
  'Root side effects',
  'Shared style ownership',
  'UI automation seams',
  'Interactive controller ownership',
  'Detached controller methods',
  'Domain fixture realism',
];

it('keeps verify-all violation steps in the documented focused-to-broad order', async () => {
  const { VERIFY_ALL_VIOLATION_STEPS } =
    await import('../repository/full-verification/violation-steps.mjs');

  expect(VERIFY_ALL_VIOLATION_STEPS.map(([label]) => label)).toEqual(
    VERIFY_ALL_VIOLATION_STEP_ORDER
  );
});

it('keeps qa:release-harness as the harness-only validation wrapper', () => {
  const source = fs.readFileSync('tooling/qa/wrappers/release-harness.mjs', 'utf8');
  const packageJson = JSON.parse(fs.readFileSync('package.json', 'utf8')) as {
    scripts: Record<string, string>;
  };

  expect(packageJson.scripts['qa:release-harness']).toBe(
    'node tooling/qa/wrappers/release-harness.mjs'
  );
  expect(source).toContain("wrapperId: 'qa:release-harness'");
  expect(source).toContain('collectHarnessStepResults');
  expect(source).toContain('writeHarnessState');
  expect(source).toContain('runObservedWrapper({');
  expect(source).toContain('blocking: true');
  expect(source).not.toContain('SNIPTALE_VITEST_SUITE=product');
});

it('keeps the release wrapper direct steps in the aggregate order around tests and build', () => {
  expect(FULL_DIRECT_WRAPPER_STEPS.map(({ label }) => label)).toEqual([
    'Format',
    'Changed-line readability',
    'Repository readability',
    'Oxlint',
    'Dead commented code',
    'Structural risk',
    'Naming',
    'i18n',
    'Design system',
    'HTML sanitizer ownership',
    'Dependency boundaries',
    'Cycles',
    'Typecheck',
    'Dead exports',
    'Unit tests',
    'Harness unit tests',
    'Test coverage',
    'Build',
    'Release archive',
  ]);
});

it('keeps the focused wrapper direct steps in the aggregate reporting order around dead exports', () => {
  expect(FOCUSED_DIRECT_WRAPPER_STEPS.map(({ label }) => label)).toEqual([
    'Format',
    'Oxlint',
    'Changed-line readability',
    'Dead commented code',
    'Structural risk',
    'HTML sanitizer ownership',
    'Dead exports',
    'Unit tests',
    'Test coverage',
  ]);
});

it('keeps focused guardrail runners on explicit existing code files', async () => {
  const { FOCUSED_CODE_VIOLATION_STEPS } = await import('../checkpoint/focused/code-steps.mjs');
  const { runUiAutomationSeamCheck } =
    await import('../../guards/product-contracts/ui-automation/verify-ui-automation-seams.mjs');
  const ui = FOCUSED_CODE_VIOLATION_STEPS.find(([label]) => label === 'UI automation seams');
  expect(ui?.[2]).toBe(runUiAutomationSeamCheck);
  const codeStepsSource = fs.readFileSync(
    'tooling/qa/composition/checkpoint/focused/code-steps.mjs',
    'utf8'
  );
  expect(codeStepsSource).not.toContain('(files) =>');

  const files = ['src/behavior.ts', 'src/import-only.ts'];
  const behavioral = [files[0]];
  const astGrepReceipt = { version: 2, skipped: true, files: [], violations: [] };
  const filter = vi.fn(() => behavioral);
  const full = vi.fn(() => ({ violations: [] }));
  const limited = vi.fn(() => ({ violations: [] }));
  vi.doMock('../../audits/ast-grep/unified-ast-grep.mjs', () => ({
    runUnifiedAstGrepReceipt: () => astGrepReceipt,
  }));
  vi.doMock('../../analysis/imports/import-only-diff/check.mjs', () => ({
    filterImportOrMockOnlyDiffFiles: filter,
  }));
  vi.doMock('../checkpoint/focused/code-steps.mjs', () => ({
    FOCUSED_CODE_VIOLATION_STEPS: [
      ['All files', 'All', full],
      ['Behavioral files', 'Behavioral', limited, { preserveImportOnly: false }],
    ],
    FOCUSED_CONTEXTUAL_VIOLATION_STEPS: [],
  }));
  try {
    const { runFocusedCodeSteps } = await import('../checkpoint/focused/source-guardrails.mjs');
    await runFocusedCodeSteps(files, [...files, 'src/deleted.ts'], {});
    expect(filter).toHaveBeenCalledExactlyOnceWith(files);
    expect(full).toHaveBeenCalledExactlyOnceWith({ astGrepReceipt, files, scope: 'workspace' });
    expect(limited).toHaveBeenCalledExactlyOnceWith({
      astGrepReceipt,
      files: behavioral,
      scope: 'workspace',
    });
  } finally {
    vi.doUnmock('../checkpoint/focused/code-steps.mjs');
    vi.doUnmock('../../analysis/imports/import-only-diff/check.mjs');
    vi.doUnmock('../../audits/ast-grep/unified-ast-grep.mjs');
    vi.resetModules();
  }
});

it('keeps qa:checkpoint self-contained with advisory and a blocking-wrapper lock', () => {
  const source = fs.readFileSync('tooling/qa/wrappers/checkpoint.mjs', 'utf8');
  const cliSource = fs.readFileSync('tooling/qa/wrappers/checkpoint/checkpoint-cli.mjs', 'utf8');
  const advisoryHelper = fs.readFileSync(
    'tooling/qa/composition/advisory/advisory-report.helpers.mjs',
    'utf8'
  );

  expect(cliSource).toContain("wrapperId: 'qa:checkpoint'");
  expect(source).toContain('qa:checkpoint does not create commits');
  expect(source).toContain('runFormatterWrite(context.existingTargetFiles)');
  expect(source).toContain('collectAndPersistAdvisoryReport(context, {');
  expect(advisoryHelper).toContain('writeAdvisoryState(');
  expect(source).toContain('assertFreshHarnessState');
  expect(cliSource).toContain('runObservedWrapper({');
  expect(cliSource).toContain('blocking: true');
  expect(cliSource).toContain("label: 'QA checkpoint'");
});

it('keeps qa:closeout as checkpoint plus qa:build commit handoff', () => {
  const source = fs.readFileSync('tooling/qa/wrappers/closeout.mjs', 'utf8');
  const handoffSource = fs.readFileSync(
    'tooling/qa/wrappers/closeout/closeout-build-handoff.mjs',
    'utf8'
  );
  const packageJson = JSON.parse(fs.readFileSync('package.json', 'utf8')) as {
    scripts: Record<string, string>;
  };

  expect(packageJson.scripts['qa:checkpoint']).toBe('node tooling/qa/wrappers/checkpoint.mjs');
  expect(packageJson.scripts['qa:closeout']).toBe('node tooling/qa/wrappers/closeout.mjs');
  expect(source).toContain("wrapperId: 'qa:closeout'");
  expect(source).toContain('qa:closeout requires -m "commit message"');
  expect(source).toContain('runCheckpoint');
  expect(handoffSource).toContain('runBuildChild(');
  expect(handoffSource).toContain("path.join(trustedRoot, 'tooling/qa/wrappers/build.mjs')");
  expect(handoffSource).toContain(
    "runNpm(['run', '--silent', 'qa:internal:build', '--', ...buildArgs]"
  );
  expect(source).toContain("label: 'QA closeout'");
  expect(source).toContain('runObservedWrapper({');
  expect(source).toContain('blocking: true');
});

it('keeps qa:preflight read-only and outside closeout state', () => {
  const source = fs.readFileSync('tooling/qa/wrappers/preflight.mjs', 'utf8');
  const packageJson = JSON.parse(fs.readFileSync('package.json', 'utf8')) as {
    scripts: Record<string, string>;
  };

  expect(packageJson.scripts['qa:preflight']).toBe('node tooling/qa/wrappers/preflight.mjs');
  expect(source).toContain('const JS_LIKE_FILE_PATTERN = /\\.(?:ts|tsx|js|mjs|cjs)$/u;');
  expect(source).toContain('collectPreflightReport');
  expect(source).toContain('renderPreflightReport');
  expect(source).not.toContain('runFormatterWrite');
  expect(source).not.toContain('writeAdvisoryState');
  expect(source).not.toContain('writeCheckpointState');
  expect(source).not.toContain('acquireBlockingWrapperLock');
  expect(source).not.toContain('runNpm');
  expect(source).not.toContain('runCommand');
});

it('keeps qa:build gated on fresh checkpoint state with opt-in commit close-out', () => {
  const source = fs.readFileSync('tooling/qa/wrappers/build.mjs', 'utf8');
  const runSource = fs.readFileSync('tooling/qa/wrappers/build/build-run.mjs', 'utf8');
  const commitStepSource = fs.readFileSync(
    'tooling/qa/wrappers/build/execution/commit-steps.mjs',
    'utf8'
  );

  expect(source).toContain("wrapperId: 'qa:build'");
  expect(source).toContain('checkpointStateAsserter = assertFreshCheckpointState');
  expect(runSource).toContain("checkpointStateAsserter(context, 'qa:build');");
  expect(source).toContain("harnessStateAsserter(context, 'qa:build');");
  expect(source).toContain('closeoutStepCollector = collectArtifactBuildSteps');
  expect(source).toContain('fresh checkpoint reused; artifact build only');
  expect(source).toContain('runObservedWrapper({');
  expect(source).toContain('blocking: true');
  expect(source).toContain("parseWrapperArguments('qa:build', argv)");
  expect(source).toContain('qa:build --commit requires -m "commit message"');
  expect(runSource).toContain('collectOptionalCommitSteps');
  expect(commitStepSource).toContain("createProcessStep('Stage changes'");
  expect(commitStepSource).toContain("'Task artifacts'");
  expect(commitStepSource).toContain("'Git commit'");
  expect(source).not.toContain('collectFocusedStepResults(');
  expect(source).not.toContain('collectBuildCloseoutStepResults');
});

it('routes every canonical wrapper entrypoint through the observed lifecycle', () => {
  const entrypoints = [
    'tooling/qa/wrappers/preflight.mjs',
    'tooling/qa/wrappers/checkpoint/checkpoint-cli.mjs',
    'tooling/qa/wrappers/closeout.mjs',
    'tooling/qa/wrappers/build.mjs',
    'tooling/qa/wrappers/release-harness.mjs',
    'tooling/test/e2e/run-e2e.mjs',
  ];

  for (const entrypoint of entrypoints) {
    expect(fs.readFileSync(entrypoint, 'utf8'), entrypoint).toContain('runObservedWrapper({');
  }
});
