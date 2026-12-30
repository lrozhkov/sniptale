import { expect, it } from 'vitest';
import {
  createTempRoot,
  initGitRepo,
  runGit,
  importFresh,
  withCwd,
  writeFile,
} from '../../../test-support/test-helpers';

it('authenticates tooling for a spec without claiming its product or browser results', async () => {
  const root = createTempRoot('browser-receipt-');
  const spec = 'tooling/test/e2e/extension-critical/editor-compound-shapes.spec.ts';
  const product = 'apps/extension/src/example.ts';
  initGitRepo(root);
  writeFile(root, 'README.md', 'test repository');
  runGit(root, 'add', 'README.md');
  runGit(root, 'commit', '-m', 'fixture');
  writeFile(root, spec, 'export {};');
  writeFile(root, product, 'export const a = 1;');
  await withCwd(root, async () => {
    const { createHarnessState, writeHarnessState, assertFreshHarnessState } = await importFresh<
      typeof import('./state.mjs')
    >('./state.mjs', import.meta.url);
    const context = {
      harnessTargetFiles: [spec],
      allTargetFiles: [spec, product],
      allFingerprint: 'inputs-1',
    };
    const valid = createHarnessState({ context, success: true, producerRunId: 'mixed' });
    writeHarnessState({ ...valid, producerRunId: 'forged' });
    expect(() => assertFreshHarnessState(context, 'checkpoint')).toThrow(/unauthenticated/u);
    writeHarnessState(valid);
    expect(assertFreshHarnessState(context, 'checkpoint')?.producerRunId).toBe('mixed');
    expect(valid).not.toHaveProperty('browserFingerprint');
    expect(
      assertFreshHarnessState({ ...context, allFingerprint: 'inputs-2' }, 'checkpoint')
        ?.producerRunId
    ).toBe('mixed');
    writeFile(root, spec, 'export const changed = true;');
    expect(() => assertFreshHarnessState(context, 'checkpoint')).toThrow(/fingerprint/u);
  });
});

it('accepts a fresh release-harness state for the same harness files', async () => {
  const root = createTempRoot('harness-state-fresh-');
  writeFile(root, 'tooling/qa/core/example.test.ts', 'export const value = 1;\n');

  await withCwd(root, async () => {
    const module = await importFresh<typeof import('./state.mjs')>(
      '../composition/harness/execution/state.mjs'
    );
    const context = {
      harnessTargetFiles: ['tooling/qa/core/example.test.ts'],
    };
    expect(() => module.createHarnessState({ context, success: true })).toThrow(/producer run ID/u);
    module.writeHarnessState(
      module.createHarnessState({
        context,
        success: true,
        producerRunId: 'harness-run-1',
      })
    );

    expect(module.assertFreshHarnessState(context, 'qa:checkpoint')).toEqual({
      producerRunId: 'harness-run-1',
      targetCount: 1,
    });

    writeFile(root, 'tooling/qa/unchanged-owner.mjs', 'export const authority = 1;\n');
    expect(() => module.assertFreshHarnessState(context, 'qa:checkpoint')).toThrow(
      /controlDigest changed/u
    );
  });
});

it.each([
  ['non-boolean success', { success: 'false' }],
  ['skipped execution', { skipped: true }],
])('rejects a matching executable harness receipt with %s', async (_title, invalid) => {
  const root = createTempRoot('harness-state-invalid-success-');
  const target = 'tooling/example.mjs';
  writeFile(root, target, 'export const value = 1;\n');
  await withCwd(root, async () => {
    const { assertFreshHarnessState, createHarnessState, writeHarnessState } = await importFresh<
      typeof import('./state.mjs')
    >('./state.mjs', import.meta.url);
    const context = { harnessVerificationTargetFiles: [target] };
    const accepted = createHarnessState({ context, success: true, producerRunId: 'earlier-run' });
    writeHarnessState({ ...accepted, ...invalid });
    expect(() => assertFreshHarnessState(context, 'qa:checkpoint')).toThrow(/qa:release-harness/u);
  });
});

it('rejects a stale release-harness state when harness files changed', async () => {
  const root = createTempRoot('harness-state-stale-');
  writeFile(root, 'tooling/qa/core/example.test.ts', 'export const value = 1;\n');

  await withCwd(root, async () => {
    const module = await importFresh<typeof import('./state.mjs')>(
      '../composition/harness/execution/state.mjs'
    );
    const context = {
      harnessTargetFiles: ['tooling/qa/core/example.test.ts'],
    };
    module.writeHarnessState(
      module.createHarnessState({
        context,
        success: true,
        producerRunId: 'harness-run-2',
      })
    );

    writeFile(root, 'tooling/qa/core/example.test.ts', 'export const value = 2;\n');

    expect(() => module.assertFreshHarnessState(context, 'qa:checkpoint')).toThrow(
      /qa:release-harness/u
    );
  });
});
