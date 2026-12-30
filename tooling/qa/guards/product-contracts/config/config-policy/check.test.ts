import { expect, it } from 'vitest';

import {
  createTempRoot,
  importFresh,
  writeFile,
  writeJson,
} from '../../../../test-support/test-helpers';

function createPassingPackageJson() {
  return {
    packageManager: 'npm@12.2.1',
    engines: { node: '>=24.21.0 <25' },
    devEngines: {
      runtime: { name: 'node', version: '>=24.21.0 <25', onFail: 'error' },
      packageManager: { name: 'npm', version: '12.2.1', onFail: 'error' },
    },
    dependencies: {
      react: '^19.3.0',
      'react-dom': '^19.3.0',
    },
    devDependencies: {
      '@types/react': '^19.3.0',
      '@types/react-dom': '^19.3.0',
      '@vitejs/plugin-react': '^6.4.0',
    },
  };
}

function createFailingPackageJson() {
  return {
    dependencies: {
      react: '^18.2.0',
      'react-dom': '^18.2.0',
    },
    devDependencies: {
      '@types/react': '^18.2.61',
      '@types/react-dom': '^18.2.19',
      '@vitejs/plugin-react': '^4.2.1',
    },
  };
}

function writeConfigPolicyPackageJson(root, packageJson) {
  writeFile(root, 'package.json', JSON.stringify(packageJson, null, 2));
  writeFile(root, '.nvmrc', '24.21.0\n');
  writeFile(root, '.npmrc', 'loglevel=error\nmin-release-age=7\n');
  writeFile(
    root,
    'package-lock.json',
    JSON.stringify({ packages: { '': { engines: packageJson.engines } } }, null, 2)
  );
}

function writeNodeConfig(root: string, noEmit: boolean | undefined) {
  writeJson(root, 'tsconfig.node.json', {
    compilerOptions: {
      strict: true,
      composite: true,
      allowJs: true,
      noEmit,
      forceConsistentCasingInFileNames: true,
      noUncheckedSideEffectImports: true,
      verbatimModuleSyntax: true,
    },
  });
}

function writePassingConfigPolicyFixture(root, withIde = true) {
  if (withIde)
    writeFile(
      root,
      'jsconfig.json',
      JSON.stringify({ files: [], references: [{ path: './tsconfig.node.json' }] })
    );
  writeConfigPolicyPackageJson(root, createPassingPackageJson());
  writeFile(
    root,
    'tsconfig.json',
    `{
  "compilerOptions": {
    "target": "ES2024",
    "lib": ["ES2024", "DOM", "DOM.Iterable"],
    /* Baseline guardrail */
    "strict": true,
    "forceConsistentCasingInFileNames": true,
    "noUncheckedSideEffectImports": true,
    "verbatimModuleSyntax": true
  }
}
`
  );
  writeNodeConfig(root, true);
  writeFile(
    root,
    'apps/extension/manifest.json',
    JSON.stringify({ minimum_chrome_version: '148' }, null, 2)
  );
  writeFile(
    root,
    'apps/extension/vite.config.ts',
    [
      "import { CHROME_BUILD_TARGET } from './build/manifest.ts';",
      'export default { build: { target: CHROME_BUILD_TARGET } };',
      '',
    ].join('\n')
  );
}

async function importConfigPolicyModule() {
  return importFresh<typeof import('./check.mjs')>('./check.mjs', import.meta.url);
}

function expectConfigPolicyViolationsToContain(violations) {
  expect(violations).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        file: 'tsconfig.json',
        message: 'compilerOptions.target must be "ES2024"',
      }),
      expect.objectContaining({
        file: 'package.json',
        message: 'engines.node must be ">=24.21.0 <25"',
      }),
      expect.objectContaining({
        file: 'package-lock.json',
        message: 'packages[""].engines.node must be ">=24.21.0 <25"',
      }),
      expect.objectContaining({
        file: 'package.json',
        message: expect.stringContaining('dependencies.react must stay on the'),
      }),
      expect.objectContaining({
        file: 'package.json',
        message: expect.stringContaining('devDependencies.@vitejs/plugin-react must stay on the'),
      }),
      expect.objectContaining({
        file: 'tsconfig.json',
        message: 'compilerOptions.noUncheckedSideEffectImports must be true',
      }),
      expect.objectContaining({
        file: 'tsconfig.json',
        message: 'compilerOptions.verbatimModuleSyntax must be true',
      }),
      expect.objectContaining({
        file: 'tsconfig.json',
        message: 'compilerOptions.lib must be ["ES2024","DOM","DOM.Iterable"]',
      }),
      expect.objectContaining({
        file: 'tsconfig.node.json',
        message: 'compilerOptions.noUncheckedSideEffectImports must be true',
      }),
      expect.objectContaining({
        file: 'tsconfig.node.json',
        message: 'compilerOptions.verbatimModuleSyntax must be true',
      }),
      expect.objectContaining({
        file: 'apps/extension/manifest.json',
        message: 'minimum_chrome_version must be a decimal Chrome major version',
      }),
      expect.objectContaining({
        file: 'apps/extension/manifest.json',
        message:
          'message_serialization must remain absent until a production messaging owner requires it',
      }),
      expect.objectContaining({
        file: 'apps/extension/vite.config.ts',
        message: 'build.target must derive from manifest.minimum_chrome_version',
      }),
    ])
  );
}

it('passes when runtime baseline config matches policy', async () => {
  const root = createTempRoot('verify-config-policy-pass-');
  writePassingConfigPolicyFixture(root);
  const module = await importConfigPolicyModule();

  expect(module.collectConfigPolicyViolations({ rootDir: root })).toEqual([]);
});

it('rejects a Node project that could emit over JavaScript inputs', async () => {
  const rootDir = createTempRoot('verify-config-policy-emit-');
  writePassingConfigPolicyFixture(rootDir);
  const { collectConfigPolicyViolations } = await importConfigPolicyModule();

  for (const noEmit of [undefined, false]) {
    writeNodeConfig(rootDir, noEmit);
    expect(collectConfigPolicyViolations({ rootDir })).toEqual([
      {
        file: 'tsconfig.node.json',
        rule: 'config-policy',
        message: 'compilerOptions.noEmit must be true',
      },
    ]);
  }
});

it('rejects a missing, malformed or misdirected Node project link for editors', async () => {
  const rootDir = createTempRoot('verify-config-policy-ide-');
  writePassingConfigPolicyFixture(rootDir, false);
  const { collectConfigPolicyViolations } = await importConfigPolicyModule();
  const expectRejected = () => {
    expect(collectConfigPolicyViolations({ rootDir })).toContainEqual(
      expect.objectContaining({ file: 'jsconfig.json', rule: 'config-policy' })
    );
  };
  expectRejected();
  for (const source of [
    '{',
    '{"files":[],"references":[{"path":"./tsconfig.json"}]}',
    '{"files":["app.ts"],"references":[{"path":"./tsconfig.node.json"}]}',
  ]) {
    writeFile(rootDir, 'jsconfig.json', source);
    expectRejected();
  }
});

it('does not accept a literal Vite build target even when it matches the manifest today', async () => {
  const root = createTempRoot('verify-config-policy-vite-comment-');
  writePassingConfigPolicyFixture(root);
  writeFile(
    root,
    'apps/extension/vite.config.ts',
    ["export default { build: { target: 'chrome148' } };", ''].join('\n')
  );

  const module = await importConfigPolicyModule();

  expect(module.collectConfigPolicyViolations({ rootDir: root })).toEqual([
    expect.objectContaining({
      file: 'apps/extension/vite.config.ts',
      message: 'build.target must derive from manifest.minimum_chrome_version',
    }),
  ]);
});

it('rejects lockfile engine drift independently from the root package', async () => {
  const root = createTempRoot('verify-config-policy-lock-engine-');
  writePassingConfigPolicyFixture(root);
  writeFile(root, 'package-lock.json', JSON.stringify({ packages: { '': {} } }, null, 2));
  const module = await importConfigPolicyModule();

  expect(module.collectConfigPolicyViolations({ rootDir: root })).toContainEqual({
    rule: 'config-policy',
    file: 'package-lock.json',
    message: 'packages[""].engines.node must be ">=24.21.0 <25"',
  });
});

it('rejects the previous React plugin minor even when other versions match', async () => {
  const root = createTempRoot('verify-config-policy-react-plugin-');
  const packageJson = createPassingPackageJson();
  packageJson.devDependencies['@vitejs/plugin-react'] = '^6.1.2';
  writePassingConfigPolicyFixture(root);
  writeConfigPolicyPackageJson(root, packageJson);
  const module = await importConfigPolicyModule();

  expect(module.collectConfigPolicyViolations({ rootDir: root })).toEqual([
    expect.objectContaining({
      file: 'package.json',
      message: expect.stringContaining('devDependencies.@vitejs/plugin-react'),
    }),
  ]);
});

it('rejects malformed versions that merely share the governed prefix', async () => {
  const root = createTempRoot('verify-config-policy-version-prefix-');
  const packageJson = createPassingPackageJson();
  packageJson.dependencies.react = '^19.3.not-semver';
  packageJson.devDependencies['@vitejs/plugin-react'] = '^6.4.preview';
  writePassingConfigPolicyFixture(root);
  writeConfigPolicyPackageJson(root, packageJson);
  const module = await importConfigPolicyModule();

  expect(module.collectConfigPolicyViolations({ rootDir: root })).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ message: expect.stringContaining('dependencies.react') }),
      expect.objectContaining({
        message: expect.stringContaining('devDependencies.@vitejs/plugin-react'),
      }),
    ])
  );
});

it('rejects Node version-manager drift independently from package metadata', async () => {
  const root = createTempRoot('verify-config-policy-nvmrc-');
  writePassingConfigPolicyFixture(root);
  writeFile(root, '.nvmrc', '22.23.2\n');
  const module = await importConfigPolicyModule();

  expect(module.collectConfigPolicyViolations({ rootDir: root })).toContainEqual({
    rule: 'config-policy',
    file: '.nvmrc',
    message: '.nvmrc must contain exactly 24.21.0',
  });
});

it('rejects a committed release-age exclusion instead of making security bypass permanent', async () => {
  const root = createTempRoot('verify-config-policy-release-age-exclusion-');
  writePassingConfigPolicyFixture(root);
  writeFile(
    root,
    '.npmrc',
    ['loglevel=error', 'min-release-age=7', 'min-release-age-exclude[]=@zip.js/zip.js', ''].join(
      '\n'
    )
  );
  const module = await importConfigPolicyModule();

  expect(module.collectConfigPolicyViolations({ rootDir: root })).toEqual([
    expect.objectContaining({ file: '.npmrc', message: expect.stringContaining('exactly') }),
    expect.objectContaining({
      file: '.npmrc',
      message: 'urgent security exclusions must stay one-shot and must not be committed',
    }),
  ]);
});

it('does not accept the Vite build target from an unrelated object', async () => {
  const root = createTempRoot('verify-config-policy-vite-unrelated-object-');
  writePassingConfigPolicyFixture(root);
  writeFile(
    root,
    'apps/extension/vite.config.ts',
    [
      'const fixture = { build: { target: CHROME_BUILD_TARGET } };',
      'void fixture;',
      "export default { build: { target: 'chrome148' } };",
      '',
    ].join('\n')
  );

  const module = await importConfigPolicyModule();

  expect(module.collectConfigPolicyViolations({ rootDir: root })).toEqual([
    expect.objectContaining({
      file: 'apps/extension/vite.config.ts',
      message: 'build.target must derive from manifest.minimum_chrome_version',
    }),
  ]);
});

it('accepts the Vite build target from a defineConfig callback return object', async () => {
  const root = createTempRoot('verify-config-policy-vite-define-config-');
  writePassingConfigPolicyFixture(root);
  writeFile(
    root,
    'apps/extension/vite.config.ts',
    [
      "import { defineConfig } from 'vite';",
      "import { CHROME_BUILD_TARGET } from './build/manifest.ts';",
      'export default defineConfig(() => ({ build: { target: CHROME_BUILD_TARGET } }));',
      '',
    ].join('\n')
  );

  const module = await importConfigPolicyModule();

  expect(module.collectConfigPolicyViolations({ rootDir: root })).toEqual([]);
});

it('rejects a Vite build target that shadows the manifest-owned import', async () => {
  const root = createTempRoot('verify-config-policy-vite-shadowed-target-');
  writePassingConfigPolicyFixture(root);
  writeFile(
    root,
    'apps/extension/vite.config.ts',
    [
      "import { defineConfig } from 'vite';",
      "import { CHROME_BUILD_TARGET } from './build/manifest.ts';",
      'export default defineConfig(() => {',
      "  const CHROME_BUILD_TARGET = 'chrome149';",
      '  return { build: { target: CHROME_BUILD_TARGET } };',
      '});',
      '',
    ].join('\n')
  );

  const module = await importConfigPolicyModule();

  expect(module.collectConfigPolicyViolations({ rootDir: root })).toEqual([
    expect.objectContaining({
      file: 'apps/extension/vite.config.ts',
      message: 'build.target must derive from manifest.minimum_chrome_version',
    }),
  ]);
});

it('reports missing strictness flags, build target, and malformed runtime config', async () => {
  const root = createTempRoot('verify-config-policy-fail-');
  writeConfigPolicyPackageJson(root, createFailingPackageJson());
  writeFile(
    root,
    'tsconfig.json',
    JSON.stringify(
      {
        compilerOptions: {
          target: 'ES2020',
          lib: ['ES2020', 'DOM'],
        },
      },
      null,
      2
    )
  );
  writeFile(root, 'tsconfig.node.json', JSON.stringify({ compilerOptions: {} }, null, 2));
  writeFile(
    root,
    'apps/extension/manifest.json',
    JSON.stringify(
      {
        minimum_chrome_version: 'not-a-version',
        message_serialization: 'structured_clone',
      },
      null,
      2
    )
  );
  writeFile(root, 'apps/extension/vite.config.ts', 'export default { build: {} };\n');

  const module = await importConfigPolicyModule();

  expectConfigPolicyViolationsToContain(module.collectConfigPolicyViolations({ rootDir: root }));
});
