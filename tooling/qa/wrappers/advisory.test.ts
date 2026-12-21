import { expect, it, vi } from 'vitest';

import {
  collectAdvisoryFindings,
  createRuntimeAdvisoryFixtureRoot,
  createStructuralAdvisoryFixtureRoot,
} from '../composition/advisory/execution/test-support';
import { createTempRoot, initGitRepo, runGit, writeFile } from '../test-support/test-helpers';
import { collectAdvisoryFindings as collectRawAdvisoryFindings } from '../composition/advisory/execution/collectors.mjs';
import {
  classifyAdvisoryFindings,
  createAdvisoryAnalysis,
} from '../composition/advisory/advisory-catalog.data.mjs';
import { formatAdvisoryLog } from '../composition/advisory/execution/report.mjs';
import { parseAdvisory } from '../runtime/observability/analysis-schema.mjs';

it('keeps the run summary readable at the advisory limit and preserves the full log', () => {
  const existing = Array.from({ length: 501 }, (_, line) => ({
    id: 'advisory.structural-function',
    family: 'Structural function pressure',
    file: 'example.ts',
    line: line + 1,
    reason: 'score=2, delta=0',
    severity: 'watch',
    hint: 'Check the owner.',
  }));
  const buckets = { introduced: [], worsened: [], existing };
  const full = formatAdvisoryLog({ buckets });
  const atLimit = createAdvisoryAnalysis({ ...buckets, existing: existing.slice(0, 500) });
  expect(parseAdvisory(atLimit)?.existing).toHaveLength(500);
  const summary = createAdvisoryAnalysis(buckets);
  expect(parseAdvisory(summary)).toEqual(atLimit);
  expect(formatAdvisoryLog({ buckets })).toEqual(full);
  expect(full).toContain('existing=501');
  expect(full).toContain('example.ts:501');
});

it('reuses a supplied structural report instead of recollecting structural findings', () => {
  const file = 'virtual/example.ts';
  const findings = collectRawAdvisoryFindings({
    codeFiles: [file],
    targetFiles: [file],
    structuralReport: {
      violations: [],
      advisories: [
        {
          rule: 'structural-function-risk',
          severity: 'watch',
          file,
          line: 3,
          symbol: 'run',
          reason: 'score=4, delta=0, delta-kind=move-only',
          remediationHint: 'Keep the cohesive owner.',
        },
      ],
    },
  });

  expect(findings).toContainEqual(
    expect.objectContaining({
      id: 'advisory.structural-function',
      file,
      reason: 'score=4, delta=0, delta-kind=move-only',
    })
  );
});

it('classifies advisory findings by their relationship to the current change', () => {
  const findings = [
    {
      id: 'advisory.structural-function',
      family: 'Structural function pressure',
      file: 'src/existing.ts',
      line: 10,
      symbol: 'existing',
      reason: 'score=5, delta=0, delta-kind=same-path',
      hint: 'Keep the owner cohesive.',
      severity: 'watch',
    },
    {
      id: 'advisory.structural-file',
      family: 'Structural file pressure',
      file: 'src/worsened.ts',
      line: null,
      symbol: null,
      reason: 'score=6, delta=2, delta-kind=same-path',
      hint: 'Split only by change reason.',
      severity: 'attention',
    },
    {
      id: 'advisory.root-scatter',
      family: 'Root scatter',
      file: 'src/new-helper.ts',
      line: null,
      symbol: null,
      reason: 'new root helper',
      hint: 'Confirm owner placement.',
      severity: 'watch',
    },
  ];

  expect(classifyAdvisoryFindings(findings, { mode: 'checkpoint' })).toEqual({
    introduced: [findings[2]],
    worsened: [findings[1]],
    existing: [findings[0]],
  });
  expect(classifyAdvisoryFindings(findings, { mode: 'preflight' })).toEqual({
    introduced: [],
    worsened: [findings[1]],
    existing: [findings[0], findings[2]],
  });
});

it('replaces legacy smell collectors with the machine-owned structural catalog', async () => {
  const root = createStructuralAdvisoryFixtureRoot();
  const findings = await collectAdvisoryFindings(root, [
    'src/shared/example-service.ts',
    'apps/extension/src/editor/workspace/panel/controller.tsx',
  ]);

  expect(findings.every((finding) => finding.id.startsWith('advisory.'))).toBe(true);
  expect(findings.map((finding) => finding.family)).not.toEqual(
    expect.arrayContaining([
      'Shared singleton/service roots',
      'Hidden mutable module state',
      'Broad returned object surfaces',
      'Props-builder proliferation',
    ])
  );
});

it('reports root scatter only for files in the current diff and never blocks the advisory run', async () => {
  const root = createTempRoot('verify-advisory-root-scatter-');
  const changedFile = 'src/shared/example-helper.ts';
  const unchangedFile = 'src/shared/unchanged-helper.ts';
  writeFile(root, changedFile, 'export const changed = true;\n');
  writeFile(root, unchangedFile, 'export const unchanged = true;\n');

  const findings = await collectAdvisoryFindings(root, [changedFile], [changedFile]);
  const rootScatter = findings.filter(({ id }) => id === 'advisory.root-scatter');

  expect(rootScatter).toEqual([expect.objectContaining({ file: changedFile, severity: 'watch' })]);
  expect(rootScatter.map(({ file }) => file)).not.toContain(unchangedFile);
});

it('reports oversized inline literals only as current-diff advisory findings', async () => {
  const root = createTempRoot('verify-advisory-inline-literal-');
  const changedFile = 'src/changed.ts';
  const unchangedFile = 'src/unchanged.ts';
  const literal = 'x'.repeat(1201);
  writeFile(root, changedFile, `export const changed = '${literal}';\n`);
  writeFile(root, unchangedFile, `export const unchanged = '${literal}';\n`);

  const findings = await collectAdvisoryFindings(root, [changedFile], [changedFile]);
  const literals = findings.filter(({ id }) => id === 'advisory.oversized-inline-literal');

  expect(literals).toEqual([expect.objectContaining({ file: changedFile, severity: 'watch' })]);
  expect(literals.map(({ file }) => file)).not.toContain(unchangedFile);
});

it('does not duplicate blocking lifecycle/read-path guards in advisory', async () => {
  const root = createRuntimeAdvisoryFixtureRoot();
  const findings = await collectAdvisoryFindings(root, [
    'apps/extension/src/content/hooks/example-controller.ts',
    'apps/extension/src/composition/persistence/storage/example.ts',
    'apps/extension/src/content/runtime/transport.ts',
    'apps/extension/src/popup/shell/runtime/state.ts',
  ]);

  expect(findings.map((finding) => finding.family)).not.toEqual(
    expect.arrayContaining(['Read-path compat / normalization drift'])
  );
});

it('flags broad UI diffs that risk capability loss without a proof matrix', async () => {
  const root = createTempRoot('verify-advisory-ui-proof-');
  const uiFiles = Array.from(
    { length: 6 },
    (_, index) => `apps/extension/src/editor/workspace/floating/toolbar-${index}.tsx`
  );
  for (const file of uiFiles) {
    writeFile(root, file, 'export function ToolbarController() { return null; }\n');
  }

  const findings = await collectAdvisoryFindings(root, uiFiles, uiFiles);

  expect(findings).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: 'advisory.ui-proof-gap', severity: 'attention' }),
    ])
  );
  expect(findings).not.toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: 'advisory.ui-proof-gap', severity: 'watch' }),
    ])
  );
  const wideFinding = findings.find(
    (finding) => finding.id === 'advisory.ui-proof-gap' && finding.severity === 'attention'
  );
  expect(wideFinding?.hint).toContain('state, action, and lifecycle bindings behaviorally');
  expect(wideFinding?.hint).not.toContain('visual states');
});

it('does not count deleted tests as broad UI proof', async () => {
  const root = createTempRoot('verify-advisory-deleted-ui-tests-');
  const uiFiles = Array.from(
    { length: 6 },
    (_, index) => `apps/extension/src/editor/workspace/floating/panel-${index}.ts`
  );
  for (const file of uiFiles) {
    writeFile(root, file, 'export function usePanelController() { return null; }\n');
  }
  const deletedTests = [
    'apps/extension/src/editor/workspace/floating/panel-a.test.ts',
    'apps/extension/src/editor/workspace/floating/panel-b.test.ts',
  ];

  const findings = await collectAdvisoryFindings(root, [...uiFiles, ...deletedTests]);

  expect(findings).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: 'advisory.ui-proof-gap',
        reason: expect.stringContaining('6 UI/controller files changed with 0 changed test'),
        severity: 'attention',
      }),
    ])
  );
});

it('does not let a deleted test suppress capability-loss guidance', async () => {
  const root = createTempRoot('verify-advisory-deleted-capability-test-');
  const capabilityFile = 'apps/extension/src/editor/workspace/floating/tool-commands.tsx';
  const deletedTest = 'apps/extension/src/editor/workspace/floating/tool-commands.test.tsx';
  writeFile(root, capabilityFile, 'export function Toolbar() { return <button />; }\n');

  const findings = await collectAdvisoryFindings(root, [capabilityFile, deletedTest]);

  expect(findings).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: 'advisory.ui-proof-gap',
        reason: expect.stringContaining('capability-loss risk'),
        severity: 'attention',
      }),
    ])
  );
});

it('includes web-snapshot-viewer in UI advisory proof planning', async () => {
  const root = createTempRoot('verify-advisory-web-snapshot-viewer-');
  const uiFile = 'apps/extension/src/web-snapshot-viewer/shell/app/floating-toolbar.tsx';
  writeFile(root, uiFile, 'export function FloatingToolbar() { return <button />; }\n');

  const findings = await collectAdvisoryFindings(root, [uiFile]);

  expect(findings).toEqual(
    expect.arrayContaining([expect.objectContaining({ id: 'advisory.ui-proof-gap' })])
  );
});

it('uses behavioral context instead of visual advisory for state-only modal wiring', async () => {
  const root = createTempRoot('verify-advisory-state-only-modal-');
  const controllerFile = 'apps/extension/src/content/overlay/ai/modal/session/controller.ts';
  const testFile = 'apps/extension/src/content/overlay/ai/modal/session/controller.test.tsx';
  writeFile(root, controllerFile, 'export function useModalController() { return {}; }\n');
  writeFile(root, testFile, "it('binds state', () => {});\n");

  const findings = await collectAdvisoryFindings(root, [controllerFile, testFile]);

  expect(findings.filter((finding) => finding.id === 'advisory.ui-proof-gap')).toEqual([]);
});

it('keeps visual proof advisory for view-bearing modal changes', async () => {
  const root = createTempRoot('verify-advisory-view-modal-');
  const viewFile = 'apps/extension/src/content/overlay/ai/modal/shell/dialog.tsx';
  writeFile(root, viewFile, 'export function Dialog() { return <section />; }\n');

  const findings = await collectAdvisoryFindings(root, [viewFile]);

  expect(findings).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: 'advisory.ui-proof-gap', severity: 'watch' }),
    ])
  );
});

it('does not request visual proof for callback-only JSX rewiring', async () => {
  const root = createTempRoot('verify-advisory-callback-only-jsx-');
  const viewFile = 'apps/extension/src/content/overlay/ai/modal/shell/dialog.tsx';
  initGitRepo(root);
  writeFile(
    root,
    viewFile,
    'export function Dialog({ setOpen }) { return <button onClick={() => setOpen(false)}>Close</button>; }\n'
  );
  runGit(root, 'add', viewFile);
  runGit(root, 'commit', '-m', 'initial view');
  writeFile(
    root,
    viewFile,
    'export function Dialog({ handleClose }) { return <button onClick={handleClose}>Close</button>; }\n'
  );

  const findings = await collectAdvisoryFindings(root, [viewFile]);

  expect(findings.filter((finding) => finding.id === 'advisory.ui-proof-gap')).toEqual([]);
});

it('keeps imperative render changes visible inside an event callback', async () => {
  const root = createTempRoot('verify-advisory-event-render-jsx-');
  const viewFile = 'apps/extension/src/content/overlay/ai/modal/shell/dialog.tsx';
  initGitRepo(root);
  writeFile(
    root,
    viewFile,
    'export function Dialog({ close }) { return <button onClick={() => close()}>Close</button>; }\n'
  );
  runGit(root, 'add', viewFile);
  runGit(root, 'commit', '-m', 'initial view');
  writeFile(
    root,
    viewFile,
    'export function Dialog({ close }) { return <button onClick={() => { ' +
      'close(); render(Confirmation()); }}>Close</button>; }\n'
  );

  const findings = await collectAdvisoryFindings(root, [viewFile]);

  expect(findings).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: 'advisory.ui-proof-gap', severity: 'watch' }),
    ])
  );
});

it('keeps visual proof for presentation attribute changes', async () => {
  const root = createTempRoot('verify-advisory-presentation-jsx-');
  const viewFile = 'apps/extension/src/content/overlay/ai/modal/shell/dialog.tsx';
  initGitRepo(root);
  writeFile(
    root,
    viewFile,
    "export function Dialog() { return <section className='closed' />; }\n"
  );
  runGit(root, 'add', viewFile);
  runGit(root, 'commit', '-m', 'initial view');
  writeFile(root, viewFile, "export function Dialog() { return <section className='open' />; }\n");

  const findings = await collectAdvisoryFindings(root, [viewFile]);

  expect(findings).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: 'advisory.ui-proof-gap', severity: 'watch' }),
    ])
  );
});

it('keeps visual proof advisory for imperative render changes without JSX', async () => {
  const root = createTempRoot('verify-advisory-imperative-render-');
  const viewFile = 'apps/extension/src/content/overlay/ai/modal/shell/render.ts';
  writeFile(root, viewFile, 'export function mount(root) { root.render(Dialog()); }\n');

  const findings = await collectAdvisoryFindings(root, [viewFile]);

  expect(findings).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: 'advisory.ui-proof-gap', severity: 'watch' }),
    ])
  );
});

it('does not treat JavaScript test JSX as a production view change', async () => {
  const root = createTempRoot('verify-advisory-jsx-test-');
  const testFile = 'apps/extension/src/content/overlay/ai/modal/shell/dialog.test.jsx';
  writeFile(root, testFile, 'export function Fixture() { return <section />; }\n');

  const findings = await collectAdvisoryFindings(root, [testFile]);

  expect(findings.filter((finding) => finding.id === 'advisory.ui-proof-gap')).toEqual([]);
});

it('keeps migrated preflight advisory printing out of focused and full wrappers', async () => {
  const focusedSource = await import('node:fs').then((fs) =>
    fs.readFileSync('tooling/qa/wrappers/checkpoint.mjs', 'utf8')
  );
  const fullSource = await import('node:fs').then((fs) =>
    fs.readFileSync('tooling/qa/composition/repository/full-verification/execution.mjs', 'utf8')
  );

  expect(focusedSource.includes('printFocusedGuardrailReport')).toBe(false);
  expect(fullSource.includes('printFocusedGuardrailReport')).toBe(false);
});

it('prints only introduced and worsened details while collapsing existing context', async () => {
  const module = await import('../composition/advisory/execution/report.mjs');
  const stdoutChunks: string[] = [];
  const writeSpy = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    stdoutChunks.push(String(chunk));
    return true;
  });

  module.printAdvisoryReport({
    buckets: {
      introduced: [],
      worsened: [],
      existing: [
        {
          id: 'advisory.structural-function',
          family: 'Structural function pressure',
          file: 'src/existing.ts',
          line: 7,
          reason: 'score=5, delta=0, delta-kind=same-path',
          hint: 'Keep the owner cohesive.',
          severity: 'watch',
        },
      ],
    },
  });

  writeSpy.mockRestore();

  const output = stdoutChunks.join('');
  expect(output).toContain('Advisory: introduced=0, worsened=0, existing=1');
  expect(output).toContain('Existing context: 1 unchanged — see run log');
  expect(output).not.toContain('src/existing.ts');
  expect(output).not.toContain('Non-blocking advisory checks:');
});

it('preserves every advisory bucket in the run-log representation', async () => {
  const { formatAdvisoryLog } = await import('../composition/advisory/execution/report.mjs');
  const finding = {
    id: 'advisory.structural-function',
    family: 'Structural function pressure',
    file: 'src/existing.ts',
    line: 7,
    reason: 'score=5, delta=0, delta-kind=same-path',
    hint: 'Keep the owner cohesive.',
    severity: 'watch',
  };

  const output = formatAdvisoryLog({
    buckets: { introduced: [], worsened: [], existing: [finding] },
  });

  expect(output).toContain('Advisory log: introduced=0, worsened=0, existing=1');
  expect(output).toContain('Existing:');
  expect(output).toContain('src/existing.ts:7');
  expect(output).toContain('score=5, delta=0, delta-kind=same-path');
});

it('keeps the advisory catalog exact and separate from blocking guard IDs', async () => {
  const { ADVISORY_CATALOG } = await import('../composition/advisory/advisory-catalog.data.mjs');
  const { QA_RULE_DEFINITIONS } = await import('../composition/catalog/definitions.mjs');
  expect(Object.keys(ADVISORY_CATALOG).sort()).toEqual([
    'advisory.documentation-prose',
    'advisory.oversized-inline-literal',
    'advisory.root-scatter',
    'advisory.structural-file',
    'advisory.structural-function',
    'advisory.ui-proof-gap',
  ]);
  expect(QA_RULE_DEFINITIONS.map(({ id }) => id)).not.toEqual(
    expect.arrayContaining(Object.keys(ADVISORY_CATALOG))
  );
});
