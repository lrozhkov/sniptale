import { expect, it, vi } from 'vitest';

import { shouldRunDesignSystem } from './helpers.mjs';

const owners = vi.hoisted(() => ({
  packages: vi.fn(() => ({ violations: [], ownerSyntax: { parsed: 2, reused: 4 } })),
  appCore: vi.fn(() => ({ violations: [] })),
  targetPaths: vi.fn(() => ({ violations: ['stale path'] })),
}));

vi.mock('../../../guards/architecture/app-core/verify-app-core-owners.mjs', () => ({
  runAppCoreOwnerCheck: owners.appCore,
}));
vi.mock('../../../policy/targets/verify-target-only-paths.mjs', () => ({
  runTargetOnlyPathCheck: owners.targetPaths,
}));
vi.mock('../../../policy/documentation/documentation-facts/documentation-facts.mjs', () => ({
  runDocumentationFactsCheck: () => ({ violations: [] }),
}));
vi.mock('../../../guards/product-contracts/package-boundaries/check.mjs', () => ({
  runPackageBoundaryCheck: owners.packages,
}));
vi.mock('../../../audits/licenses/oss-release-surface/check.mjs', () => ({
  runOssReleaseSurfaceCheck: () => ({ violations: [] }),
}));
vi.mock('../../../guards/quality/root-side-effects/check.mjs', () => ({
  runRootSideEffectCheck: () => ({ skipped: true, files: [], violations: [] }),
}));

it('runs design-system guardrail for design-system source-only changes', () => {
  expect(shouldRunDesignSystem(['apps/extension/src/design-system/shell/page/index.tsx'])).toBe(
    true
  );
  expect(shouldRunDesignSystem(['apps/extension/src/design-system/previews/layout.css'])).toBe(
    true
  );
  expect(shouldRunDesignSystem(['docs/agent-tooling/agent-tooling.zip'])).toBe(true);
});

it.each([
  'apps/extension/src/settings/panel.tsx',
  'apps/extension/src/popup/index.html',
  'apps/extension/public/popup-theme-paint.js',
  'apps/editor/viewer.mjs',
  'apps/editor/index.html',
  'packages/ui/src/styles/design-tokens.css',
  'packages/ui/src/ui/icon.svg',
  'tooling/qa/guards/product-contracts/design-system/theme-sources.mjs',
])('checks the theme contract for a single change to %s', (file) => {
  expect(shouldRunDesignSystem([file])).toBe(true);
});

it('uses one graph runner result for focused dependency graph steps', async () => {
  const module = await import('./execution.mjs');
  const graphRunner = vi.fn(async () => ({
    boundary: { output: '', exitCode: 0 },
    cycles: [],
    extraction: { parsed: 1, reused: 4 },
  }));

  const steps = await module.runDependencyGraphTriggeredChecks(
    ['.dependency-cruiser.cjs'],
    graphRunner
  );

  expect(steps.map((step) => [step.label, step.status])).toContainEqual([
    'Dependency boundaries',
    'ok',
  ]);
  expect(steps.map((step) => [step.label, step.status])).toContainEqual(['Cycles', 'ok']);
  expect(steps[0]?.detail).toBe('graph syntax: parsed=1; reused=4');
  expect(graphRunner).toHaveBeenCalledTimes(1);
});

it('skips both focused graph steps when dependency graph is not triggered', async () => {
  const module = await import('./execution.mjs');
  const graphRunner = vi.fn();

  const steps = await module.runDependencyGraphTriggeredChecks(['README.md'], graphRunner);

  expect(steps.map((step) => [step.label, step.status])).toContainEqual([
    'Dependency boundaries',
    'skipped',
  ]);
  expect(steps.map((step) => [step.label, step.status])).toContainEqual(['Cycles', 'skipped']);
  expect(graphRunner).not.toHaveBeenCalled();
});

it('defers heavy owner guards without changing their canonical slots', async () => {
  const module = await import('./execution.mjs');
  owners.appCore.mockClear();
  owners.targetPaths.mockClear();
  const files = { jsLikeFiles: [], targetFiles: [] };
  const deferred = module.runFocusedTriggeredStaticChecks({ ...files, deferOwnerGuards: true });
  expect(owners.appCore).not.toHaveBeenCalled();
  expect(owners.targetPaths).not.toHaveBeenCalled();

  const inline = module.runFocusedTriggeredStaticChecks(files);
  expect(owners.appCore).toHaveBeenCalledOnce();
  expect(owners.targetPaths).toHaveBeenCalledOnce();
  for (const runner of Object.values(owners)) {
    expect(runner).toHaveBeenLastCalledWith({ reuseSyntax: true });
  }
  expect(inline.find(({ label }) => label === 'Package boundaries')?.detail).toBe(
    'owner syntax: parsed=2; reused=4'
  );
  const { collectOwnerGuardStep } = await import('../../shared/owner-guard-step-helpers.mjs');
  collectOwnerGuardStep('appOwners');
  expect(owners.appCore).toHaveBeenLastCalledWith({ reuseSyntax: false });
  expect(deferred.map(({ label }) => label)).toEqual(inline.map(({ label }) => label));

  const start = inline.findIndex(({ label }) => label === 'Package boundaries');
  const scheduled = { status: 'skipped', detail: 'scheduled in bounded owner lane' };
  expect(deferred.slice(start, start + 4)).toMatchObject([
    { label: 'Package boundaries', status: 'ok' },
    { label: 'App-core owners', ...scheduled },
    { label: 'Target-only paths', ...scheduled },
    { label: 'OSS release surface', status: 'ok' },
  ]);
  expect(inline.slice(start + 1, start + 3)).toMatchObject([
    { label: 'App-core owners', status: 'ok' },
    { label: 'Target-only paths', status: 'failed', violations: ['stale path'] },
  ]);
}, 180_000);
