import { expect, it } from 'vitest';

import {
  createTempRoot,
  initGitRepo,
  runGit,
  writeFile,
  writeJson,
} from '../../test-support/test-helpers';

import {
  createTypecheckStateFingerprint,
  recordSuccessfulTypecheck,
  resolveReusableTypecheckState,
} from './verify-typecheck-cache.mjs';
import { TYPECHECK_PROJECTS } from './typecheck-project-map.mjs';

function createWorkspace(prefix: string) {
  const root = createTempRoot(prefix);
  initGitRepo(root);
  writeFile(root, '.gitignore', '.tmp/\n');
  runGit(root, 'commit', '--allow-empty', '-m', 'fixture');
  writeJson(root, 'tsconfig.json', { compilerOptions: { strict: true }, include: ['src'] });
  writeJson(root, 'tsconfig.node.json', { compilerOptions: { composite: true } });
  writeFile(root, 'apps/extension/vite.config.ts', 'export default {};\n');
  writeFile(root, 'src/example.ts', 'export const value = 1;\n');
  return {
    cwd: root,
    checkedProjectIds: ['workspace', 'node-config'],
    mode: 'full',
    targetFiles: ['src/example.ts'],
  };
}

function record(input: ReturnType<typeof createWorkspace>) {
  return recordSuccessfulTypecheck({
    ...input,
    source: 'focused',
    snapshot: createTypecheckStateFingerprint(input),
  });
}

it('rejects incomplete or legacy full proof even for matching targets', () => {
  const workspace = createWorkspace('verify-typecheck-cache-incomplete-');
  const legacy = TYPECHECK_PROJECTS.map((project) => project.id);
  for (const checkedProjectIds of [[], ['workspace'], ['node-config', 'node-config'], legacy]) {
    const input = { ...workspace, checkedProjectIds };
    expect(record(input)).toBeNull();
    expect(resolveReusableTypecheckState(input).matched).toBe(false);
  }
  expect(recordSuccessfulTypecheck(workspace)).toBeNull();
});

it('binds exact typecheck mode and projects to HEAD and unlisted inputs', () => {
  const input = createWorkspace('verify-typecheck-cache-context-');
  record(input);
  const matches = () => resolveReusableTypecheckState(input).matched;
  expect(matches()).toBe(true);
  expect(resolveReusableTypecheckState({ ...input, mode: 'affected' }).matched).toBe(false);
  runGit(input.cwd, 'commit', '--allow-empty', '-m', 'new HEAD');
  expect(matches()).toBe(false);
  record(input);
  expect(matches()).toBe(true);
  writeFile(input.cwd, 'apps/extension/build/new-node-entry.ts', 'export const flag = true;\n');
  expect(matches()).toBe(false);
});

it('does not certify replacement inputs changed during typecheck', () => {
  const input = createWorkspace('verify-typecheck-cache-race-');
  const snapshot = createTypecheckStateFingerprint(input);
  writeFile(input.cwd, 'src/example.ts', 'export const value: number = "broken";\n');
  expect(recordSuccessfulTypecheck({ ...input, snapshot })).toBeNull();
  expect(resolveReusableTypecheckState(input).matched).toBe(false);
});

it('reuses the cached typecheck state when the workspace fingerprint matches', () => {
  const input = createWorkspace('verify-typecheck-cache-');
  record(input);
  expect(resolveReusableTypecheckState(input)).toEqual({ matched: true, source: 'focused' });
});

it('invalidates the cached typecheck state after a source-file change', () => {
  const input = createWorkspace('verify-typecheck-cache-source-');
  record(input);
  writeFile(input.cwd, 'src/example.ts', 'export const value = 2;\n');
  expect(resolveReusableTypecheckState(input)).toEqual({
    matched: false,
    reason: 'workspace state changed since the last successful typecheck',
  });
});

it('invalidates the cached typecheck state after a config change', () => {
  const input = createWorkspace('verify-typecheck-cache-config-');
  record(input);
  writeJson(input.cwd, 'tsconfig.node.json', { compilerOptions: { composite: false } });
  expect(resolveReusableTypecheckState(input)).toEqual({
    matched: false,
    reason: 'workspace state changed since the last successful typecheck',
  });
});

it('invalidates the cached typecheck state after the compiler lock changes', () => {
  const input = createWorkspace('verify-typecheck-cache-toolchain-');
  writeJson(input.cwd, 'package.json', { devDependencies: { '@typescript/native': '7.0.2' } });
  writeJson(input.cwd, 'package-lock.json', { lockfileVersion: 3, packages: {} });
  record(input);
  writeJson(input.cwd, 'package-lock.json', {
    lockfileVersion: 3,
    packages: { 'node_modules/@typescript/native': { version: '7.0.3' } },
  });
  expect(resolveReusableTypecheckState(input)).toEqual({
    matched: false,
    reason: 'workspace state changed since the last successful typecheck',
  });
});

it('invalidates the cached typecheck state when the checked project set changes', () => {
  const workspace = createWorkspace('verify-typecheck-cache-projects-');
  const input = { ...workspace, checkedProjectIds: ['popup', 'popup-tests'], mode: 'affected' };
  record(input);
  expect(resolveReusableTypecheckState(input).matched).toBe(true);
  expect(resolveReusableTypecheckState(workspace).matched).toBe(false);
  expect(
    resolveReusableTypecheckState({
      ...input,
      checkedProjectIds: ['content', 'content-tests'],
    })
  ).toEqual({
    matched: false,
    reason: 'workspace state changed since the last successful typecheck',
  });
});

it('binds the node-config proof to the release axe adapter', () => {
  const input = createWorkspace('verify-typecheck-axe-');
  const file = 'tooling/release/package/axe-static.mjs';
  writeFile(input.cwd, file, 'export const value = 1;\n');
  const before = createTypecheckStateFingerprint(input)?.fingerprint;
  record(input);
  expect(resolveReusableTypecheckState(input).matched).toBe(true);
  writeFile(input.cwd, file, 'export const value = 2;\n');
  expect(createTypecheckStateFingerprint(input)?.fingerprint).not.toBe(before);
  expect(resolveReusableTypecheckState(input).matched).toBe(false);
});
