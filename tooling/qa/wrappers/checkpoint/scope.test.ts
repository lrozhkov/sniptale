import { expect, it } from 'vitest';

import { PRODUCT_SOURCE_ROOTS } from '../../analysis/repository/src-production-targets.mjs';

import {
  createTempRoot,
  importFresh,
  initGitRepo,
  runGit,
  withCwd,
  writeFile,
  writeJson,
} from '../../test-support/test-helpers';

async function seedFreshAdvisoryState() {
  const diffHelpers = await importFresh<
    typeof import('../../runtime/scope/current-diff.helpers.mjs')
  >('../runtime/scope/current-diff.helpers.mjs');
  const advisoryHelpers = await importFresh<
    typeof import('../../composition/advisory/execution/state.mjs')
  >('../composition/advisory/execution/state.mjs');
  const context = diffHelpers.collectCurrentDiffContext();
  advisoryHelpers.writeAdvisoryState(
    advisoryHelpers.createAdvisoryState({
      context,
      success: true,
    })
  );
}

function seedRequiredQualityBaseline(root: string) {
  writeFile(
    root,
    'tooling/configs/qa/quality-baseline.json',
    '{"schemaVersion":2,"rationales":[],"allowances":[]}\n'
  );
}

it('rejects explicit file scopes because focused verify is diff-only', async () => {
  const module = await import('../checkpoint.mjs');

  await expect(
    module.runFocusedVerification({
      files: ['docs/agent-tooling/agent-tooling.zip', 'tooling/qa/wrappers/checkpoint.mjs'],
    })
  ).rejects.toThrow(/current uncommitted diff only/u);
}, 15000);

it('discovers changed tracked and untracked files when no explicit files are provided', async () => {
  const root = createTempRoot('verify-focused-');
  initGitRepo(root);
  seedRequiredQualityBaseline(root);
  writeFile(root, '.gitignore', '.tmp/\n');
  writeFile(root, 'package.json', '{"name":"verify-focused-temp"}\n');
  writeFile(root, 'tracked.ts', 'export const value = 1;\n');
  runGit(root, 'add', '.');
  runGit(root, 'commit', '-m', 'init');

  writeFile(root, 'tracked.ts', 'export const value = 2;\n');
  writeFile(root, 'untracked.ts', 'export const next = 3;\n');

  const result = await withCwd(root, async () => {
    await seedFreshAdvisoryState();
    const focused = await importFresh<typeof import('../checkpoint.mjs')>(
      '../checkpoint.mjs',
      import.meta.url
    );
    return focused.runFocusedVerification();
  });

  expect(result.targetFiles).toEqual(['tracked.ts', 'untracked.ts']);
  expect(result.existingTargetFiles).toEqual(['tracked.ts', 'untracked.ts']);
  expect(result.codeFiles).toEqual(['tracked.ts', 'untracked.ts']);
});

it('excludes changed harness files from focused product verification', async () => {
  const root = createTempRoot('verify-focused-product-scope-');
  initGitRepo(root);
  seedRequiredQualityBaseline(root);
  writeFile(root, '.gitignore', '.tmp/\n');
  writeFile(root, 'package.json', '{"name":"verify-focused-temp"}\n');
  writeFile(root, 'src/example.ts', 'export const value = 1;\n');
  writeFile(root, 'tooling/qa/core/example.test.ts', 'export const testValue = 1;\n');
  runGit(root, 'add', '.');
  runGit(root, 'commit', '-m', 'init');

  writeFile(root, 'src/example.ts', 'export const value = 2;\n');
  writeFile(root, 'tooling/qa/core/example.test.ts', 'export const testValue = 2;\n');

  const result = await withCwd(root, async () => {
    await seedFreshAdvisoryState();
    const focused = await importFresh<typeof import('../checkpoint.mjs')>(
      '../checkpoint.mjs',
      import.meta.url
    );
    return focused.runFocusedVerification();
  });

  expect(result.targetFiles).toEqual(['src/example.ts']);
  expect(result.harnessTargetFiles).toEqual(['tooling/qa/core/example.test.ts']);
});

it('ignores tasks artifacts when resolving focused diff targets', async () => {
  const root = createTempRoot('verify-focused-task-artifacts-');
  initGitRepo(root);
  seedRequiredQualityBaseline(root);
  writeFile(root, '.gitignore', '.tmp/\n');
  writeFile(root, 'package.json', '{"name":"verify-focused-temp"}\n');
  writeFile(root, 'tracked.ts', 'export const value = 1;\n');
  writeFile(root, 'tasks/plan.md', '# initial plan\n');
  runGit(root, 'add', '.');
  runGit(root, 'commit', '-m', 'init');

  writeFile(root, 'tracked.ts', 'export const value = 2;\n');
  writeFile(root, 'tasks/plan.md', '# changed plan\n');
  writeFile(root, 'tasks/local-note.md', '# root untracked note\n');

  const result = await withCwd(root, async () => {
    await seedFreshAdvisoryState();
    const focused = await importFresh<typeof import('../checkpoint.mjs')>(
      '../checkpoint.mjs',
      import.meta.url
    );
    return focused.runFocusedVerification();
  });

  expect(result.targetFiles).toEqual(['tracked.ts']);
  expect(result.existingTargetFiles).toEqual(['tracked.ts']);
  expect(result.codeFiles).toEqual(['tracked.ts']);
});

it('tracks deleted paths in the focused fingerprint without treating them as existing code files', async () => {
  const root = createTempRoot('verify-focused-deleted-');
  initGitRepo(root);
  seedRequiredQualityBaseline(root);
  writeFile(root, '.gitignore', '.tmp/\n');
  writeFile(root, 'package.json', '{"name":"verify-focused-temp"}\n');
  writeFile(root, 'tracked.ts', 'export const value = 1;\n');
  runGit(root, 'add', '.');
  runGit(root, 'commit', '-m', 'init');

  runGit(root, 'rm', 'tracked.ts');

  const result = await withCwd(root, async () => {
    await seedFreshAdvisoryState();
    const focused = await importFresh<typeof import('../checkpoint.mjs')>(
      '../checkpoint.mjs',
      import.meta.url
    );
    return focused.runFocusedVerification();
  });

  expect(result.targetFiles).toEqual(['tracked.ts']);
  expect(result.existingTargetFiles).toEqual([]);
  expect(result.codeFiles).toEqual([]);
  expect(result.jsLikeFiles).toEqual([]);
});

it('uses changed guarded files for focused i18n coverage', async () => {
  const module = await import('../checkpoint.mjs');

  expect(
    module.collectFocusedI18nFiles([
      'apps/extension/src/content/overlay/toolbar/view.tsx',
      'src/shared/logger.ts',
    ])
  ).toEqual(['apps/extension/src/content/overlay/toolbar/view.tsx']);
});

it('expands focused i18n coverage when i18n contracts change', async () => {
  const module = await import('../checkpoint.mjs');

  expect(module.collectFocusedI18nFiles(['apps/extension/src/platform/i18n/index.ts'])).toContain(
    'apps/extension/src/content/overlay/toolbar/view.tsx'
  );
});

it('selects the dependency graph for nested modules and module resolution inputs', async () => {
  const { shouldRunDependencyGraph } = await import('../checkpoint.mjs');

  for (const file of [
    'apps/extension/src/content/overlay/toolbar/view.tsx',
    'apps/extension/src/features/video/review/visual-anchor.ts',
    'apps/extension/src/composition/video-review/sequence-clip.tsx',
    'apps/extension/src/editor/controller/input/window-events.test.ts',
    'apps/extension/src/index.mjs',
    'apps/extension/src/editor/worker.cts',
    'apps/extension/src/editor/types.d.ts',
    'apps/extension/src/editor/nested/package.json',
    'apps/extension/vite.config.ts',
    'apps/extension/package.json',
    'packages/foundation/package.json',
    'packages/platform/tsconfig.json',
    'packages/ui/src/component.tsx',
    'tsconfig.node.json',
    'package-lock.json',
  ]) {
    expect(shouldRunDependencyGraph([file]), file).toBe(true);
  }
});

it('keeps unrelated content and extension styles outside the module graph', async () => {
  const { shouldRunDependencyGraph } = await import('../checkpoint.mjs');

  expect(
    shouldRunDependencyGraph([
      'README.md',
      'apps/extension/src/editor/nested/toolbar.css',
      'apps/extension/src/editor/nested/toolbar.tsx.md',
      'tasks/example/tsconfig.json',
    ])
  ).toBe(false);
});

async function runFixtureGraph(target: string, sources: Record<string, string>) {
  const { collectFocusedGraphLane } =
    await import('../../composition/checkpoint/focused/execution.mjs');
  const root = createTempRoot('focused-graph-');
  const src = 'apps/extension/src';
  writeJson(root, 'package.json', { name: 'focused-graph', type: 'module' });
  writeJson(root, 'tsconfig.json', {
    compilerOptions: {
      module: 'ESNext',
      moduleResolution: 'bundler',
      paths: { '@editor/*': ['./apps/extension/src/editor/*'] },
    },
    include: PRODUCT_SOURCE_ROOTS,
  });
  for (const dir of PRODUCT_SOURCE_ROOTS) writeFile(root, `${dir}/empty.ts`, 'export {};');
  for (const [file, contents] of Object.entries(sources)) {
    writeFile(root, `${src}/${file}`, contents);
  }
  const targetFiles = [`${src}/${target}`];
  const existingTargetFiles = Object.hasOwn(sources, target) ? targetFiles : [];
  const { dependencySteps } = await withCwd(root, () =>
    collectFocusedGraphLane(
      { targetFiles, existingTargetFiles },
      { deadExportsRunner: () => ({ skipped: true }) }
    )
  );
  return dependencySteps;
}

it('reports a cycle through a nested dynamic import, re-export and type-only return', async () => {
  const steps = await runFixtureGraph('editor/nested/view.tsx', {
    'editor/nested/view.tsx':
      "export type View = string; export const load = () => import('../index');",
    'editor/index.ts': "export { draw } from './draw';",
    'editor/draw.ts':
      "import type { View } from './nested/view'; export const draw = (v: View) => v;",
  });

  expect(steps).toMatchObject([
    { label: 'Dependency boundaries', status: 'ok' },
    { label: 'Cycles', status: 'failed', failures: [expect.stringContaining('nested/view.tsx')] },
  ]);
});

it('reports a broken incoming import when the only changed module was deleted', async () => {
  const steps = await runFixtureGraph('editor/nested/deleted.ts', {
    'editor/unchanged.ts': "export { draw } from './nested/deleted';",
  });

  expect(steps).toMatchObject([
    {
      label: 'Dependency boundaries',
      status: 'failed',
      stdout: expect.stringContaining('not-to-unresolvable'),
    },
    { label: 'Cycles', status: 'ok' },
  ]);
});

it('rejects an incoming type re-export across runtime boundaries through an alias', async () => {
  const steps = await runFixtureGraph('editor/nested/shape.ts', {
    'editor/nested/shape.ts': 'export type Shape = string;',
    'popup/unchanged.ts': "export type { Shape } from '@editor/nested/shape';",
  });

  expect(steps).toMatchObject([
    {
      label: 'Dependency boundaries',
      status: 'failed',
      stdout: expect.stringContaining('runtime-isolation-popup'),
    },
    { label: 'Cycles', status: 'ok' },
  ]);
});

it('runs focused typecheck for TypeScript-bearing changes outside topology triggers too', async () => {
  const module = await import('../checkpoint.mjs');

  expect(
    module.shouldRunFocusedTypecheck(['apps/extension/src/content/overlay/toolbar/view.tsx'])
  ).toBe(true);
  expect(module.shouldRunFocusedTypecheck(['tooling/qa/wrappers/checkpoint.mjs'])).toBe(false);
});

it('includes changed app-owned product TypeScript in focused dead-export coverage', async () => {
  const root = createTempRoot('verify-focused-dead-exports-');
  initGitRepo(root);
  seedRequiredQualityBaseline(root);
  writeFile(root, '.gitignore', '.tmp/\n');
  writeFile(root, 'package.json', '{"name":"verify-focused-temp"}\n');
  writeFile(
    root,
    'apps/extension/src/content/selection/frame-runtime/react/useFrameManager.ts',
    'export const value = 1;\n'
  );
  writeFile(root, 'docs/tooling/wrapper-summary.md', '# wrapper\n');
  runGit(root, 'add', '.');
  runGit(root, 'commit', '-m', 'init');

  writeFile(
    root,
    'apps/extension/src/content/selection/frame-runtime/react/useFrameManager.ts',
    'export const value = 2;\n'
  );
  writeFile(root, 'docs/tooling/wrapper-summary.md', '# wrapper updated\n');

  const result = await withCwd(root, async () => {
    await seedFreshAdvisoryState();
    const focused = await importFresh<typeof import('../checkpoint.mjs')>(
      '../checkpoint.mjs',
      import.meta.url
    );
    return focused.runFocusedVerification();
  });

  expect(result.existingTargetFiles).toEqual([
    'apps/extension/src/content/selection/frame-runtime/react/useFrameManager.ts',
    'docs/tooling/wrapper-summary.md',
  ]);
  expect(result.codeFiles).toEqual([
    'apps/extension/src/content/selection/frame-runtime/react/useFrameManager.ts',
  ]);
});

it('resolves focused diff-coverage targets only for rollout-covered production files', async () => {
  const module = await import('../checkpoint.mjs');

  expect(
    module.resolveFocusedCoverageTargetFiles([
      'docs/tooling/wrapper-summary.md',
      'tooling/qa/wrappers/checkpoint.mjs',
      'apps/extension/src/gallery/library/actions/backup.ts',
    ])
  ).toEqual(['apps/extension/src/gallery/library/actions/backup.ts']);
});
