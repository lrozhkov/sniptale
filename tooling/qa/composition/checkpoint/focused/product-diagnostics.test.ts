import fs from 'node:fs';
import path from 'node:path';

import { expect, it, vi } from 'vitest';
import {
  PRODUCT_DIAGNOSTIC_LABELS as labels,
  DIAGNOSTIC_QUALITY_LABELS as qualityLabels,
} from '../../catalog/contract.mjs';

import {
  createTempRoot,
  importFresh,
  withCwd,
  writeFile,
} from '../../../test-support/test-helpers';

const product = 'src/example.ts';
const format = { label: 'Format', status: 'ok' as const };
const refused = { label: 'Harness QA', status: 'failed' as const };

async function scenario(
  control: string,
  run: (input: {
    verify: typeof import('./product-diagnostics.mjs').finishLocalVerification;
    context: ReturnType<typeof import('../../scope/qa-scope.mjs').createScopedQaContext>;
    contextCollector: () => { targetFiles: string[]; existingTargetFiles: string[] };
    change: () => void;
  }) => Promise<void>
) {
  const root = createTempRoot('product-diagnostics-');
  writeFile(root, product, 'export const value = 1;\n');
  await withCwd(root, async () => {
    const { finishLocalVerification } = await importFresh<
      typeof import('./product-diagnostics.mjs')
    >('./product-diagnostics.mjs', import.meta.url);
    const { createScopedQaContext } = await import('../../scope/qa-scope.mjs');
    const contextCollector = () => ({
      targetFiles: [control, product],
      existingTargetFiles: [product],
    });
    await run({
      verify: finishLocalVerification,
      context: createScopedQaContext(contextCollector()),
      contextCollector,
      change: () => {
        writeFile(root, product, 'export const value = 2;\n');
      },
    });
  });
}

it('does not load diagnostics with new dependencies or an unstable input', async () => {
  await scenario(
    'packages/example/package.json',
    async ({ verify, context, contextCollector, change }) => {
      const collectChecks = vi.fn();
      const options = { contextCollector, diagnose: true, collectChecks };
      const result = { context, steps: [format, refused] };
      const blocked = await verify(result, options);
      expect(blocked.steps.slice(2)).toMatchObject(
        labels.map((label) => ({ label, status: 'blocked' }))
      );
      change();
      const drift = await verify(result, options);
      expect(drift.steps).toMatchObject([
        format,
        refused,
        { label: 'Wrapper lifecycle', status: 'blocked' },
      ]);
      expect(collectChecks).not.toHaveBeenCalled();
    }
  );
});

it('blocks execution with a failed dependency admission even on unchanged manifests', async () => {
  await scenario('tooling/test.test.ts', async ({ verify, context, contextCollector }) => {
    const collectChecks = vi.fn();
    const result = await verify(
      { context, steps: [format, { ...refused, label: 'Dependency admission' }] },
      { contextCollector, diagnose: true, collectChecks }
    );
    expect(result.steps.slice(2)).toMatchObject(
      labels.map((label) => ({ label, status: 'blocked' }))
    );
    expect(collectChecks).not.toHaveBeenCalled();
  });
});

it.each([
  'tooling/qa/analysis/imports/import-only-diff/check.mjs',
  'tooling/qa/analysis/git/git-fallback.mjs',
  'tooling/qa/policy/paths/repository-contained-paths.mjs',
])('rejects a changed shared input before loading any reader %s', async (file) => {
  await scenario(file, async ({ verify, context, contextCollector }) => {
    const collectChecks = vi.fn();
    const result = await verify(
      { context, steps: [format, refused] },
      { contextCollector, diagnose: true, collectChecks }
    );
    expect(result.steps.slice(2)).toMatchObject(
      labels.map((label) => ({
        label,
        status: 'blocked',
        detail: expect.stringContaining('Shared inputs'),
      }))
    );
    expect(collectChecks).not.toHaveBeenCalled();
  });
});

it('accepts a linked workspace root but rejects links inside the source path', async () => {
  const root = createTempRoot('product-source-repository-');
  const alias = path.join(createTempRoot('product-source-alias-'), 'workspace');
  fs.symlinkSync(root, alias, 'junction');
  writeFile(root, product, 'export const value = 1;\n');

  await withCwd(root, async () => {
    // Some hosts preserve the lexical workspace root, even after changing directory.
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(alias);
    try {
      const { finishLocalVerification } = await importFresh<
        typeof import('./product-diagnostics.mjs')
      >('./product-diagnostics.mjs', import.meta.url);
      const { createScopedQaContext } = await import('../../scope/qa-scope.mjs');
      const contextCollector = () => ({
        targetFiles: ['tooling/test.test.ts', product],
        existingTargetFiles: [product],
      });
      const context = createScopedQaContext(contextCollector());
      const checked = labels.map((label) => ({ label, status: 'ok' }));
      const collectChecks = vi.fn(async () => checked);
      const run = () =>
        finishLocalVerification(
          { context, steps: [format, refused] },
          { contextCollector, diagnose: true, collectChecks }
        );
      expect((await run()).steps).toEqual([format, refused, ...checked]);
      fs.renameSync(path.join(root, 'src'), path.join(root, 'moved'));
      fs.symlinkSync(path.join(root, 'moved'), path.join(root, 'src'), 'junction');
      expect((await run()).steps.slice(2)).toMatchObject(
        labels.map((label) => ({
          label,
          status: 'blocked',
          detail: expect.stringContaining('local files'),
        }))
      );
      expect(collectChecks).toHaveBeenCalledOnce();
    } finally {
      cwd.mockRestore();
    }
  });
});

it('retains the harness refusal when loading source diagnostics fails', async () => {
  await scenario('tooling/test.test.ts', async ({ verify, context, contextCollector }) => {
    const collectChecks = vi.fn().mockRejectedValue(new Error('private-fixture'));
    const result = await verify(
      { context, steps: [format, refused] },
      { contextCollector, diagnose: true, collectChecks }
    );
    expect(result.steps).toMatchObject([
      format,
      refused,
      ...labels.map((label) => ({ label, status: 'blocked' })),
    ]);
    expect(collectChecks).toHaveBeenCalledOnce();
    expect(JSON.stringify(result)).not.toContain('private-fixture');
  });
});

it('does not load diagnostics for failed formatting, empty selections or a green harness', async () => {
  await scenario('tooling/test.test.ts', async ({ verify, context, contextCollector }) => {
    const collectChecks = vi.fn();
    const options = { contextCollector, diagnose: true, collectChecks };
    const failed = { context, steps: [{ ...format, status: 'failed' }] };
    expect(await verify(failed, options)).toEqual(failed);
    const empty = {
      context: { ...context, productExistingTargetFiles: [] },
      steps: [format, refused],
    };
    expect(await verify(empty, options)).toEqual(empty);
    const green = { context, steps: [format, { ...refused, status: 'ok' }] };
    expect(await verify(green, { ...options, diagnose: false })).toEqual(green);
    expect(collectChecks).not.toHaveBeenCalled();
  });
});

it('preserves raw HTML ownership checks when the behavioral selection is empty', async () => {
  await scenario('tooling/test.test.ts', async ({ verify, context, contextCollector }) => {
    const input = { ...context, allQualityCodeFiles: [], allQualityJsLikeFiles: [] };
    const result = await verify(
      { context: input, steps: [format, refused] },
      { contextCollector, diagnose: true }
    );
    const diagnostics = result.steps.slice(2);
    expect(diagnostics.map(({ label }) => label)).toEqual(labels);
    expect(diagnostics.filter(({ status }) => status !== 'skipped')).toMatchObject([
      { label: 'HTML sanitizer ownership', status: 'ok' },
    ]);
  });
});

it('isolates an edited lint executor and a guardrail dependency without hiding HTML results', async () => {
  await scenario(
    'tooling/qa/guards/quality/verify-oxlint.mjs',
    async ({ verify, contextCollector }) => {
      const { createScopedQaContext } = await import('../../scope/qa-scope.mjs');
      const collect = () => ({
        ...contextCollector(),
        targetFiles: [
          ...contextCollector().targetFiles,
          'tooling/qa/guards/architecture/ownership/instance-ownership/check.mjs',
        ],
      });
      const context = createScopedQaContext(collect());
      const result = await verify(
        { context, steps: [format, refused] },
        { diagnose: true, contextCollector: collect }
      );
      const diagnostics = result.steps.slice(2);
      expect(diagnostics.map(({ label }) => label)).toEqual(labels);
      const changed = diagnostics
        .slice(3)
        .filter(({ label }) => label !== 'HTML sanitizer ownership');
      expect(
        changed.every(
          ({ status, detail }) => status === 'blocked' && detail.includes('inputs changed')
        )
      ).toBe(true);
      expect(diagnostics.find(({ label }) => label === 'HTML sanitizer ownership')).toMatchObject({
        status: 'ok',
      });
    }
  );
});

it('stops after a changed snapshot between independent groups', async () => {
  await scenario('tooling/test.test.ts', async ({ verify, context, contextCollector, change }) => {
    const collect = vi.fn(contextCollector);
    const lint = vi
      .spyOn(await import('../../../guards/quality/verify-oxlint.mjs'), 'runOxlint')
      .mockImplementation(() => {
        change();
        return {
          targetFiles: [product],
          skipped: false,
          step: { label: 'Oxlint', status: 'failed', exitCode: 1, stderr: 'lint failed' },
        };
      });
    try {
      const result = await verify(
        { context, steps: [format, refused] },
        { diagnose: true, contextCollector: collect }
      );
      expect(lint).toHaveBeenCalledOnce();
      expect(result.steps.find(({ label }) => label === 'Oxlint')).toMatchObject({
        status: 'failed',
      });
      expect(result.steps.slice(7).every(({ status }) => status === 'blocked')).toBe(true);
      expect(result.steps.at(-1)).toMatchObject({
        label: 'Wrapper lifecycle',
        detail: expect.stringContaining('changed'),
      });
      expect(collect).toHaveBeenCalledTimes(3);
    } finally {
      lint.mockRestore();
    }
  });
});

it('isolates changed readers, local errors and late edits while preserving completed diagnostics', async () => {
  await scenario(
    'tooling/qa/guards/quality/readability/line-length/check.mjs',
    async ({ verify, context, contextCollector, change }) => {
      const calls: string[] = [];
      const collectChecks = vi.fn(
        async (
          { qualityCodeFiles }: { qualityCodeFiles: string[] },
          check: (
            label: string,
            run: () => { label: string; status: string; summary: string }
          ) => Promise<unknown>
        ) => {
          expect(qualityCodeFiles).toEqual([product]);
          const steps = [];
          for (const label of qualityLabels) {
            steps.push(
              await check(label, () => {
                calls.push(label);
                if (label === 'Dead commented code') throw new Error('private-fixture');
                change();
                return { label, status: 'failed', summary: 'independent failure' };
              })
            );
          }
          return steps;
        }
      );
      const result = await verify(
        { context, steps: [format, refused] },
        { contextCollector, diagnose: true, collectChecks }
      );
      expect(collectChecks).toHaveBeenCalledOnce();
      expect(calls).toEqual(qualityLabels.slice(1));
      expect(result.steps).toMatchObject([
        format,
        refused,
        { label: qualityLabels[0], status: 'blocked', detail: expect.stringContaining('changed') },
        {
          label: qualityLabels[1],
          status: 'blocked',
          detail: expect.stringContaining('could not finish'),
        },
        { label: qualityLabels[2], status: 'failed', summary: 'independent failure' },
        { label: 'Wrapper lifecycle', status: 'blocked' },
      ]);
      expect(JSON.stringify(result)).not.toContain('private-fixture');
    }
  );
});
