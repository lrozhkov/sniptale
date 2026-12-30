import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';

import { createTempRoot, withCwd, writeFile } from '../../test-support/test-helpers';
import { runDependencyGraphCheck } from './dependency-graph-runner.mjs';
import { extract, loadTypedExtractor, shouldUse } from './typed-extraction.mjs';

const config = {
  forbidden: [
    { name: 'no-circular', severity: 'warn', from: {}, to: { circular: true } },
    { name: 'deny-private', severity: 'error', from: {}, to: { path: '/private[.]ts$' } },
  ],
  options: { tsPreCompilationDeps: true, detectJSDocImports: true },
};

it('does not accept an old graph when an incoming edge outside the diff changes', async () => {
  const root = createTempRoot('dependency-graph-incoming-');
  writeFile(root, 'src/a.ts', "export * from './b';\n");
  writeFile(root, 'src/b.ts', 'export type T = number;\n');
  await withCwd(root, async () => {
    const { collectDependencyGraphStepResults } =
      await import('../../composition/repository/full-verification/test-steps.mjs');
    const run = () =>
      collectDependencyGraphStepResults({
        targetFiles: ['src/a.ts'],
        graphRunner: () => runDependencyGraphCheck({ root: 'src', configOverride: config }),
      });
    expect((await run()).map(({ status }) => status)).toEqual(['ok', 'ok']);
    writeFile(root, 'src/b.ts', "import type { T } from './a';\nexport type U = T;\n");
    const [, cycle] = await run();
    expect(cycle?.status).toBe('failed');
    expect(cycle?.stderr).toContain('src/a.ts');
    expect(cycle?.stderr).toContain('src/b.ts');
  });
});

// Exercise the actual Node worker loader and keep one process for consecutive edits.
function runNative(root: string, edits: object[], rules: object = config) {
  const script = `
    import assert from 'node:assert/strict';
    import fs from 'node:fs';
    const { runDependencyGraphCheck } = await import(process.argv[1]);
    const { edits, rules } = JSON.parse(fs.readFileSync(0, 'utf8'));
    const results = [];
    for (const edit of edits) {
      if (edit.write) fs.writeFileSync(...edit.write);
      if (edit.rename) fs.renameSync(...edit.rename);
      if (edit.remove) fs.unlinkSync(edit.remove);
      if (edit.corrupt) {
        const cache = JSON.parse(fs.readFileSync(edit.corrupt, 'utf8'));
        cache.entries.pop();
        fs.writeFileSync(edit.corrupt, JSON.stringify(cache));
      }
      const configOverride = edit.rules ?? rules;
      const current = await runDependencyGraphCheck({ roots: ['src'], configOverride });
      const reference = await runDependencyGraphCheck({ root: 'src', configOverride });
      assert.deepStrictEqual(current.boundary, reference.boundary);
      assert.deepStrictEqual(current.cycles, reference.cycles);
      assert.deepStrictEqual(
        current.cruiseOutput.summary.violations,
        reference.cruiseOutput.summary.violations
      );
      assert.deepStrictEqual(current.cruiseOutput.modules, reference.cruiseOutput.modules);
      results.push(current);
    }
    process.stdout.write(JSON.stringify(results));
  `;
  const runner = new URL('./dependency-graph-runner.mjs', import.meta.url).href;
  const output = execFileSync(process.execPath, ['--input-type=module', '--eval', script, runner], {
    cwd: root,
    encoding: 'utf8',
    input: JSON.stringify({ edits, rules }),
  });
  return JSON.parse(output);
}

it('rechecks all rules, incoming links and dynamic edges from cached syntax', () => {
  const root = createTempRoot('dependency-graph-incremental-');
  writeFile(
    root,
    'src/consumer.ts',
    "export * from './lib';\nexport const load = () => import('./private');"
  );
  writeFile(root, 'src/lib/index.ts', 'export type T = number;');
  writeFile(root, 'src/private.ts', 'export const flag = true;');
  const [cold, warm, cycle, renamed, deleted, recovered] = runNative(root, [
    {},
    {},
    { write: ['src/lib.ts', "import type { T } from './consumer'; export type U = T;"] },
    { rename: ['src/lib.ts', 'src/renamed.ts'] },
    { remove: 'src/private.ts' },
    { corrupt: '.tmp/qa/source-index/dependency-cruiser.json' },
  ]);
  expect(cold.extraction).toEqual({ parsed: 3, reused: 0 });
  expect(warm.extraction).toEqual({ parsed: 0, reused: 3 });
  expect(warm.boundary.exitCode).not.toBe(0);
  expect(warm.boundary.output).toContain('deny-private');
  expect(cycle.extraction).toEqual({ parsed: 1, reused: 3 });
  expect(cycle.cycles).toEqual([['src/consumer.ts', 'src/lib.ts', 'src/consumer.ts']]);
  expect(renamed.cycles).toEqual([]);
  expect(renamed.extraction).toEqual({ parsed: 1, reused: 3 });
  expect(deleted.extraction).toEqual({ parsed: 0, reused: 3 });
  expect(deleted.cruiseOutput.modules).toContainEqual(
    expect.objectContaining({ couldNotResolve: true })
  );
  expect(recovered.extraction).toEqual({ parsed: 3, reused: 0 });
});

it('refreshes package exports and graph rules even when all typed syntax is unchanged', () => {
  const root = createTempRoot('dependency-graph-exports-');
  writeFile(root, 'src/client.ts', "import { x } from 'choice'; export {x};");
  writeFile(root, 'node_modules/choice/a.js', 'export const x = 1;');
  writeFile(root, 'node_modules/choice/private.ts', 'export const x = 2;');
  const select = (name: string) => ({
    write: [
      'node_modules/choice/package.json',
      JSON.stringify({ name: 'choice', version: '1.0.0', exports: './' + name }),
    ],
  });
  const graphConfig = {
    ...config,
    options: { ...config.options, enhancedResolveOptions: { exportsFields: ['exports'] } },
  };
  const [first, changed, otherRules] = runNative(
    root,
    [select('a.js'), select('private.ts'), { rules: { ...graphConfig, forbidden: [] } }],
    graphConfig
  );
  expect(first.boundary.exitCode).toBe(0);
  expect(changed.extraction.reused).toBeGreaterThan(0);
  expect(changed.boundary.output).toContain('deny-private');
  expect(otherRules.boundary.exitCode).toBe(0);
});

it('re-resolves paths and invalidates syntax for parser option changes', () => {
  const root = createTempRoot('dependency-graph-alias-');
  writeFile(root, 'src/client.ts', "export type { T } from '@alias';");
  writeFile(root, 'src/public.ts', 'export type T = number;');
  writeFile(root, 'src/private.ts', 'export type T = string;');
  const select = (name: string) => ({
    write: [
      'tsconfig.json',
      JSON.stringify({
        compilerOptions: { paths: { '@alias': ['./src/' + name] } },
        include: ['src'],
      }),
    ],
  });
  const options = { ...config.options, tsConfig: { fileName: 'tsconfig.json' } };
  const [first, changed, parsed] = runNative(
    root,
    [
      select('public.ts'),
      select('private.ts'),
      { rules: { ...config, options: { ...options, detectJSDocImports: false } } },
    ],
    { ...config, options }
  );
  expect(first.boundary.exitCode).toBe(0);
  expect(changed.extraction).toEqual({ parsed: 0, reused: 3 });
  expect(changed.boundary.output).toContain('deny-private');
  expect(parsed.extraction).toEqual({ parsed: 3, reused: 0 });
});

it('reuses typed require edges and drops them when a local property replaces require', () => {
  const root = createTempRoot('dependency-graph-require-');
  writeFile(root, 'src/client.cts', "const value = require('./private');");
  writeFile(root, 'src/private.ts', 'export const flag = true;');
  const [cold, warm, changed] = runNative(root, [
    {},
    {},
    { write: ['src/client.cts', "const local = { require: String }; local.require('./private');"] },
  ]);

  expect(cold.boundary.output).toContain('deny-private');
  expect(warm.extraction).toEqual({ parsed: 0, reused: 2 });
  expect(warm.boundary.output).toContain('deny-private');
  expect(changed.extraction).toEqual({ parsed: 1, reused: 1 });
  expect(changed.boundary.exitCode).toBe(0);
});

it('uses the original analyzer for an unrecognized dependency-cruiser version', async () => {
  const { cruiseWithSyntaxCache } = await import('./dependency-graph-cache.mjs');
  const failure = new Error('incomplete graph');
  await expect(
    cruiseWithSyntaxCache(async () => {
      throw failure;
    }, 'unknown')
  ).rejects.toBe(failure);
});

it('delegates unscoped extraction to the native TypeScript parser', async () => {
  const root = createTempRoot('dependency-graph-unscoped-');
  writeFile(root, 'mod.ts', "export type { T } from './types';");
  const options = {
    baseDir: root,
    tsPreCompilationDeps: true,
    exoticRequireStrings: [],
    moduleSystems: ['es6'],
  };
  await loadTypedExtractor();
  expect(shouldUse(options, 'mod.ts')).toBe(true);
  expect(extract(options, 'mod.ts')).toContainEqual(
    expect.objectContaining({ module: './types', dependencyTypes: ['type-only', 'export'] })
  );
});
