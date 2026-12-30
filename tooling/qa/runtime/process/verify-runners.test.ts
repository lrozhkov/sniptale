import fs from 'node:fs';
import path from 'node:path';

import { expect, it, vi } from 'vitest';

vi.mock('../../../ci/mediabunny/normalize.mjs', () => ({ normalizeMediabunny: vi.fn() }));

import { createTempRoot, writeFile, writeJson } from '../../test-support/test-helpers';

function writeDesignSystemFixtures(root: string) {
  writeFile(
    root,
    'packages/ui/src/styles/design-tokens.css',
    `:root, .sniptale-theme-dark, [data-theme=dark], :host([data-theme=dark]),
.sniptale-theme-light, [data-theme=light], :host([data-theme=light]) { --sniptale-color-sample: #abc; }`
  );
  writeJson(root, 'packages/ui/package.json', {
    exports: { './product-modal': './src/product-modal/index.tsx' },
  });
  writeFile(root, 'packages/ui/src/product-modal/index.tsx', 'export const ProductModal = null;\n');
  writeFile(
    root,
    'apps/extension/src/design-system/catalog/registry/product/modal.data.ts',
    [
      "import type { DesignSystemRegistryEntry } from '../types';",
      'export const registry: DesignSystemRegistryEntry[] = [',
      '  {',
      "    componentId: 'product.ui.modal-shell',",
      "    status: 'active',",
      "    scope: 'product-ui',",
      "    previewFidelity: 'canonical',",
      "    canonicalImplementation: '@sniptale/ui/product-modal',",
      "    canonicalPreview: 'apps/extension/src/design-system/previews/product-modal/design-system.tsx',",
      "    sourceFiles: ['@sniptale/ui/product-modal'],",
      '  },',
      '];',
      '',
    ].join('\n')
  );
  writeFile(
    root,
    'apps/extension/src/design-system/previews/product-modal/design-system.tsx',
    [
      "import { designSystemPreview } from '../support/provider';",
      "designSystemPreview('product.ui.modal-shell', 'default', null);",
    ].join('\n')
  );
  writeFile(
    root,
    'apps/extension/src/design-system/index.tsx',
    'export const page = <DesignSystemThemeSurface />;\n'
  );
  writeFile(
    root,
    'apps/extension/src/design-system/shell/page/index.tsx',
    'useDesignSystemThemeSurface();\n'
  );
  writeFile(
    root,
    'apps/extension/src/design-system/theme/index.tsx',
    'export const surface = <div data-ui="design-system.theme-surface" />;\n'
  );
}

it('runs verify-typecheck against a temporary project cwd', async () => {
  const root = createTempRoot('verify-typecheck-');
  writeJson(root, 'tsconfig.json', {
    compilerOptions: {
      target: 'ES2020',
      module: 'ESNext',
      moduleResolution: 'bundler',
      strict: true,
    },
    include: ['src'],
  });
  writeJson(root, 'tsconfig.node.json', { include: ['build'] });
  writeFile(root, 'build/example.ts', 'export const flag = true;\n');
  writeFile(root, 'src/example.ts', 'export const value: string = 1;\n');

  const module = await import('../../proof/typecheck/execution/check.mjs');
  const result = module.runTypecheck({ cwd: root });
  const errorCode =
    result.error &&
    typeof result.error === 'object' &&
    'code' in result.error &&
    typeof result.error.code === 'string'
      ? result.error.code
      : null;

  expect(result.status).not.toBe(0);
  expect(result).toMatchObject({
    typecheckCheckerCount: 4,
    typecheckMode: 'full',
    typecheckToolVersion: '7.1.2',
  });
  expect(
    result.stdout.includes("Type 'number' is not assignable to type 'string'") ||
      result.stderr.includes("Type 'number' is not assignable to type 'string'") ||
      errorCode === 'EPERM'
  ).toBe(true);
}, 20000);

function createReferencedWorkspace() {
  const root = createTempRoot('verify-typecheck-references-');
  const compilerOptions = { strict: true, noCheck: true, skipLibCheck: true };
  writeJson(root, 'tsconfig.json', {
    compilerOptions,
    include: ['src'],
    references: [{ path: './tsconfig.node.json' }],
  });
  writeJson(root, 'tsconfig.node.json', {
    compilerOptions: { ...compilerOptions, composite: true },
    include: ['build'],
  });
  writeFile(root, 'src/owner.ts', 'export const value = 1;\n');
  writeFile(root, 'build/node.ts', 'export const nodeValue: string = 1;\n');
  return root;
}

it('checks referenced Node sources explicitly and accepts only a clean pair', async () => {
  const root = createReferencedWorkspace();
  const { runTypecheck } = await import('../../proof/typecheck/execution/check.mjs');
  const run = () => runTypecheck({ cwd: root, checkerCount: 1 });
  const result = run();
  expect(result.status).not.toBe(0);
  expect(result.stdout).toMatch(/build[/\\]node\.ts.*TS2322/u);
  writeFile(root, 'build/node.ts', 'export const nodeValue = 1;\n');
  expect(run()).toMatchObject({
    status: 0,
    checkedProjectIds: ['workspace', 'node-config'],
    typecheckMode: 'full',
    typecheckCheckerCount: 1,
  });
  expect(fs.existsSync(path.join(root, 'build/node.js'))).toBe(false);
  expect(fs.existsSync(path.join(root, 'src/owner.js'))).toBe(false);
}, 20000);

it('reports both semantic failures when an affected request resolves to full', async () => {
  const root = createReferencedWorkspace();
  writeFile(root, 'src/owner.ts', 'export const value: number = "broken";\n');
  const { runTypecheckAsync } = await import('../../proof/typecheck/execution/check.mjs');
  const result = await runTypecheckAsync({
    cwd: root,
    checkerCount: 1,
    mode: 'affected',
    targetFiles: ['tsconfig.json'],
  });
  expect(result.status).not.toBe(0);
  expect(result.stdout).toMatch(/src[/\\]owner\.ts.*TS2322/u);
  expect(result.stdout).toMatch(/build[/\\]node\.ts.*TS2322/u);
  expect(result).toMatchObject({
    checkedProjectIds: ['workspace', 'node-config'],
    typecheckMode: 'full',
    typecheckCheckerCount: 1,
  });
}, 20000);

it('requires explicit composite inputs and checks inferred local JavaScript exports', async () => {
  const root = createTempRoot('verify-node-typecheck-');
  const compilerOptions = {
    strict: true,
    skipLibCheck: true,
    module: 'ESNext',
    moduleResolution: 'bundler',
  };
  writeJson(root, 'tsconfig.json', { compilerOptions, include: ['src'] });
  writeJson(root, 'tsconfig.node.json', {
    compilerOptions: { ...compilerOptions, allowJs: true, composite: true },
    files: ['tools/settings.mjs', 'src/shared.ts'],
    include: ['build'],
  });
  writeFile(root, 'src/shared.ts', 'export const shared = 1;\n');
  writeFile(
    root,
    'src/consumer.ts',
    "import { shared } from './shared'; export const data: number = shared;\n"
  );
  writeFile(root, 'tools/settings.mjs', 'export const setting = 1;\n');
  writeFile(root, 'tools/missing.ts', 'export const hidden = 1;\n');
  writeFile(
    root,
    'build/node.ts',
    [
      "import { shared } from '../src/shared';",
      "import { setting } from '../tools/settings.mjs';",
      "import { hidden } from '../tools/missing';",
      'export const value: string = setting;',
      'export const total = shared + hidden;',
    ].join('\n')
  );
  const { runTypecheck } = await import('../../proof/typecheck/execution/check.mjs');
  const result = runTypecheck({ cwd: root, checkerCount: 1 });
  expect(result.status).not.toBe(0);
  expect(result.stdout).toContain('TS6307');
  expect(result.stdout).toMatch(/TS2322: Type 'number' is not assignable to type 'string'/u);
  expect(result.stdout).not.toContain('TS6305');
}, 20000);

it('runs verify-boundaries against a temporary source graph', async () => {
  const module = await import('../../guards/architecture/verify-boundaries.mjs');
  let cruiseOptions: unknown = null;
  const result = await module.runBoundaryCheck({
    root: 'src',
    configOverride: {
      forbidden: [
        {
          name: 'synthetic-forbidden',
          severity: 'error',
          from: { path: '^src/a[.]ts$' },
          to: { path: '^src/b[.]ts$' },
        },
      ],
      options: { tsPreCompilationDeps: true },
    },
    cruiseRunner: async (_roots: string[], options: unknown) => {
      cruiseOptions = options;
      return { output: { summary: {} } };
    },
    formatRunner: async () => ({
      output: 'temp-boundary failed',
      exitCode: 1,
    }),
  });

  expect(result.exitCode).not.toBe(0);
  expect(result.output).toContain('temp-boundary');
  expect(cruiseOptions).toEqual(
    expect.objectContaining({
      validate: true,
      ruleSet: expect.objectContaining({
        forbidden: [
          expect.objectContaining({
            name: 'synthetic-forbidden',
          }),
        ],
      }),
      tsPreCompilationDeps: true,
    })
  );
}, 20000);

async function verifyFixture(root: string) {
  const designSystemRoot = path.join(root, 'apps/extension/src/design-system');
  const module = await import('../../guards/product-contracts/verify-design-system.mjs');
  return module.runDesignSystemCheck({
    designSystemRootOverride: designSystemRoot,
    registryRootOverride: path.join(designSystemRoot, 'catalog/registry'),
    previewRootOverride: path.join(designSystemRoot, 'previews'),
    packageJsonPathOverride: path.join(root, 'packages/ui/package.json'),
    repoRootOverride: root,
  });
}

it('runs verify-design-system against a minimal isolated structure', async () => {
  const root = createTempRoot('verify-design-system-');
  writeDesignSystemFixtures(root);
  expect(await verifyFixture(root)).toEqual([]);
});

it('reports an unknown theme role even with a fallback in a consumer', async () => {
  const root = createTempRoot('verify-design-system-');
  writeDesignSystemFixtures(root);
  const owner = 'apps/extension/src/popup/banner.css';
  const role = '--sniptale-color-surface-missing';
  writeFile(root, owner, `.notice { background: var(${role}, #ffffff); }\n`);
  const failures = await verifyFixture(root);
  expect(failures).toEqual([expect.stringContaining(owner)]);
  expect(failures[0]).toContain(role);
});
