import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { expect, it } from 'vitest';

import { repoRoot } from '../../analysis/repository/shared-paths.mjs';
import { createTempRoot, writeFile } from '../../test-support/test-helpers';
import { runBuild, runExtensionBuildEquivalence } from './build-step.mjs';

const EXTENSION_BUILD_MODES = ['release', 'test-e2e', 'security-e2e'] as const;

let cachedExtensionBuildCwds: Map<string, { buildCwd: unknown; workerCwd: unknown }> | null = null;

function readExtensionBuildCwds() {
  if (cachedExtensionBuildCwds) {
    return cachedExtensionBuildCwds;
  }

  const env = { ...process.env };
  delete env.VITEST;
  delete env.VITEST_POOL_ID;
  delete env.VITEST_WORKER_ID;

  const configPath = path.join(repoRoot, 'apps/extension/vite.config.ts');
  const script = `
import { pathToFileURL } from 'node:url';

const [configPath, ...modes] = process.argv.slice(1);
const { default: extensionViteConfig } = await import(pathToFileURL(configPath).href);
const entries = {};
for (const mode of modes) {
  const config =
    typeof extensionViteConfig === 'function'
      ? await extensionViteConfig({ command: 'build', mode })
      : extensionViteConfig;
  entries[mode] = {
    buildCwd: config?.build?.rollupOptions?.cwd ?? null,
    workerCwd: config?.worker?.rollupOptions?.cwd ?? null,
  };
}
process.stdout.write(JSON.stringify(entries));
`;

  const result = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', script, configPath, ...EXTENSION_BUILD_MODES],
    {
      cwd: repoRoot,
      encoding: 'utf8',
      env,
    }
  );

  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    const exitCode = String(result.status);
    throw new Error(
      [
        `Failed to load apps/extension/vite.config.ts in Node subprocess (exit ${exitCode}):`,
        result.stderr,
      ].join('\n')
    );
  }

  const parsed: unknown = JSON.parse(result.stdout);
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('Unexpected subprocess output while loading apps/extension/vite.config.ts.');
  }

  const cwds = new Map<string, { buildCwd: unknown; workerCwd: unknown }>();
  for (const [mode, value] of Object.entries(parsed)) {
    if (
      typeof value === 'object' &&
      value !== null &&
      'buildCwd' in value &&
      'workerCwd' in value
    ) {
      cwds.set(mode, { buildCwd: value.buildCwd, workerCwd: value.workerCwd });
    }
  }
  cachedExtensionBuildCwds = cwds;
  return cwds;
}

function seedBuildArtifacts(root: string) {
  const popupPath = 'apps/extension/src/popup/index.html';
  const sandboxPath = 'apps/extension/src/effect-runtime-sandbox/index.html';
  const manifest = {
    action: { default_popup: popupPath },
    sandbox: { pages: [sandboxPath] },
  };
  writeFile(
    root,
    'apps/extension/build/layout.data.json',
    JSON.stringify({
      forbiddenOutputRoot: 'apps/extension/dist',
      manifestPath: 'apps/extension/manifest.json',
      outputRoot: 'dist',
      requiredReleaseArtifacts: ['manifest.json', popupPath],
    })
  );
  writeFile(root, 'apps/extension/manifest.json', JSON.stringify(manifest));
  writeFile(root, 'dist/manifest.json', JSON.stringify(manifest));
  writeFile(root, `dist/${popupPath}`, '<main>popup</main>');
}

it('propagates the injected build result without hiding failure', async () => {
  const buildFail = await runBuild({
    buildRunner: () => ({ status: 1, stdout: '', stderr: 'build failed' }),
  });
  expect(buildFail.status).toBe(1);
  expect(buildFail.stderr).toBe('build failed');

  const buildPass = await runBuild({
    buildRunner: () => ({ status: 0, stdout: 'build ok', stderr: '' }),
  });
  expect(buildPass.status).toBe(0);
  expect(buildPass.stdout).toBe('build ok');
});

it('promotes CSS syntax warnings from a zero-exit build to a failure', async () => {
  const buildFail = await runBuild({
    buildRunner: () => ({
      status: 0,
      stdout: '[esbuild css minify]\n[css-syntax-error] Unexpected "$"',
      stderr: '',
    }),
  });

  expect(buildFail.status).toBe(1);
  expect(buildFail.stderr).toContain('Blocking CSS syntax/minify warnings detected');
});

it('keeps non-CSS build warnings advisory after a successful build', async () => {
  const buildPass = await runBuild({
    buildRunner: () => ({
      status: 0,
      stdout: '(!) Some chunks are larger than 500 kB after minification.',
      stderr: '',
    }),
  });

  expect(buildPass.status).toBe(0);
  expect(buildPass.stdout).toContain('Some chunks are larger than 500 kB');
});

it('accepts byte-identical root and app builds with all required artifacts', async () => {
  const root = createTempRoot('extension-build-equivalence-');
  seedBuildArtifacts(root);

  await expect(
    runExtensionBuildEquivalence({
      rootDir: root,
      buildRunner: async () => ({ status: 0, stdout: '', stderr: '' }),
    })
  ).resolves.toEqual(expect.objectContaining({ status: 0, stderr: '' }));
});

it('rejects artifact drift, missing release files, stale app output and manifest drift', async () => {
  const root = createTempRoot('extension-build-equivalence-');
  seedBuildArtifacts(root);
  let buildCount = 0;

  const result = await runExtensionBuildEquivalence({
    rootDir: root,
    buildRunner: async () => {
      buildCount += 1;
      if (buildCount === 2) {
        fs.rmSync(path.join(root, 'dist/apps/extension/src/popup/index.html'));
        writeFile(root, 'apps/extension/dist/stale.js', 'stale');
        writeFile(
          root,
          'dist/manifest.json',
          JSON.stringify({
            action: { default_popup: 'popup.html' },
            sandbox: { pages: ['sandbox.html'] },
          })
        );
      }
      return { status: 0, stdout: '', stderr: '' };
    },
  });

  expect(result.status).toBe(1);
  expect(result.stderr).toContain('app build is missing root artifact');
  expect(result.stderr).toContain('root/app artifact content differs: manifest.json');
  expect(result.stderr).toContain('required artifact is missing');
  expect(result.stderr).toContain('app-local build output must not be created');
  expect(result.stderr).toContain('built popup path differs');
  expect(result.stderr).toContain('built sandbox paths differ');
});

it.each(EXTENSION_BUILD_MODES)(
  'pins Rolldown cwd to the canonical repository root for %s builds',
  (mode) => {
    const cwds = readExtensionBuildCwds().get(mode);

    expect(cwds?.buildCwd).toBe(repoRoot);
    expect(cwds?.workerCwd).toBe(repoRoot);
  }
);
