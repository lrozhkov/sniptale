import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
  createBuildProofInputs,
  materializeReusableBuildArchive,
  recordSuccessfulBuildProof,
  resolveReusableBuildProof,
} from './build-proof.mjs';

const roots: string[] = [];
const inheritedControlDigest = process.env.SNIPTALE_CANDIDATE_CONTROL_DIGEST;

beforeEach(() => {
  vi.stubEnv('SNIPTALE_BUILD_PROOF_AUTHORITY', undefined);
  vi.stubEnv('SNIPTALE_BUILD_PROOF_PATH', undefined);
  vi.stubEnv('SNIPTALE_BUILD_ARCHIVE_PATH', undefined);
  process.env.SNIPTALE_CANDIDATE_CONTROL_DIGEST = `sha256:${'a'.repeat(64)}`;
});

function createRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sniptale-build-proof-'));
  roots.push(root);
  for (const directory of [
    'apps/extension/src',
    'apps/extension/build',
    'apps/extension/public',
    'packages/example',
    'tooling/release',
    'tooling/configs/qa',
    'build',
  ]) {
    fs.mkdirSync(path.join(root, directory), { recursive: true });
  }
  const policy = JSON.parse(
    fs.readFileSync('tooling/configs/qa/build-proof-reuse.data.json', 'utf8')
  );
  fs.writeFileSync(
    path.join(root, 'tooling/configs/qa/build-proof-reuse.data.json'),
    `${JSON.stringify(policy)}\n`
  );
  for (const file of policy.configFiles.filter(
    (value: string) => value !== 'tooling/configs/qa/build-proof-reuse.data.json'
  )) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), `${file}\n`);
  }
  fs.writeFileSync(path.join(root, 'apps/extension/src/index.ts'), 'export const value = 1;\n');
  fs.writeFileSync(path.join(root, 'apps/extension/public/icon.txt'), 'icon\n');
  fs.writeFileSync(path.join(root, 'packages/example/index.ts'), 'export {};\n');
  fs.writeFileSync(path.join(root, 'tooling/release/package.mjs'), 'export {};\n');
  return root;
}

afterEach(() => {
  vi.unstubAllEnvs();
  if (inheritedControlDigest == null) delete process.env.SNIPTALE_CANDIDATE_CONTROL_DIGEST;
  else process.env.SNIPTALE_CANDIDATE_CONTROL_DIGEST = inheritedControlDigest;
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

it('rejects build reuse across candidate control digests', () => {
  const root = createRoot();
  const archive = path.join(root, 'build/sniptale_0.3.3_2026-08-23.zip');
  fs.writeFileSync(archive, 'verified archive');
  recordSuccessfulBuildProof({
    archivePath: archive,
    cwd: root,
    producerId: 'qa-release-archive-owner',
  });
  process.env.SNIPTALE_CANDIDATE_CONTROL_DIGEST = `sha256:${'b'.repeat(64)}`;
  expect(resolveReusableBuildProof({ cwd: root })).toMatchObject({
    matched: false,
    reason: 'build proof control digest changed',
  });
});

it('reuses a build and ZIP only while every canonical input and archive digest matches', () => {
  const root = createRoot();
  const archive = path.join(root, 'build/sniptale_0.3.3_2026-08-23.zip');
  fs.writeFileSync(archive, 'verified archive');
  const proof = recordSuccessfulBuildProof({
    archivePath: archive,
    cwd: root,
    producerId: 'qa-release-archive-owner',
  });

  expect(resolveReusableBuildProof({ cwd: root })).toMatchObject({ matched: true });
  fs.appendFileSync(path.join(root, 'apps/extension/src/index.ts'), '// changed\n');
  expect(resolveReusableBuildProof({ cwd: root })).toMatchObject({
    matched: false,
    reason: 'build proof inputs changed',
  });
  fs.writeFileSync(path.join(root, 'apps/extension/src/index.ts'), 'export const value = 1;\n');
  fs.appendFileSync(archive, ' changed');
  expect(resolveReusableBuildProof({ cwd: root })).toMatchObject({
    matched: false,
    reason: 'build proof archive changed',
  });
  expect(proof.archive.sha256).toBe(
    crypto.createHash('sha256').update('verified archive').digest('hex')
  );
});

it('materializes an externally verified archive without accepting a ci:build output', () => {
  const sourceRoot = createRoot();
  const candidateRoot = createRoot();
  const sourceArchive = path.join(sourceRoot, 'build/sniptale_0.3.3_2026-08-23.zip');
  fs.writeFileSync(sourceArchive, 'verified archive');
  recordSuccessfulBuildProof({
    archivePath: sourceArchive,
    cwd: sourceRoot,
    producerId: 'qa-release-archive-owner',
  });
  process.env.SNIPTALE_BUILD_PROOF_PATH = path.join(sourceRoot, '.tmp/qa/build-proof.json');
  process.env.SNIPTALE_BUILD_ARCHIVE_PATH = sourceArchive;

  const reusable = resolveReusableBuildProof({ cwd: candidateRoot });
  expect(reusable).toMatchObject({ matched: true, authority: 'external' });
  const materialized = materializeReusableBuildArchive(reusable, { cwd: candidateRoot });
  expect(fs.readFileSync(materialized, 'utf8')).toBe('verified archive');
  expect(createBuildProofInputs({ cwd: candidateRoot }).inputDigest).toBe(
    createBuildProofInputs({ cwd: sourceRoot }).inputDigest
  );
});

it('binds reuse to the source run, attempt, commit and native channel', () => {
  const cwd = createRoot();
  const archivePath = path.join(cwd, 'build/sniptale_0.3.3_2026-08-23.zip');
  fs.writeFileSync(archivePath, 'verified archive');
  const source = {
    SNIPTALE_CANDIDATE_SHA: 'a'.repeat(40),
    SNIPTALE_WORKSPACE_MODE: 'committed',
    GITHUB_RUN_ID: '500',
    GITHUB_RUN_NUMBER: '99',
    GITHUB_RUN_ATTEMPT: '1',
    SNIPTALE_NATIVE_CHANNEL: 'stable',
  };
  for (const [key, value] of Object.entries(source)) vi.stubEnv(key, value);
  recordSuccessfulBuildProof({ archivePath, cwd, producerId: 'qa-release-archive-owner' });
  expect(resolveReusableBuildProof({ cwd }).matched).toBe(true);
  for (const [key, other] of Object.entries({
    SNIPTALE_CANDIDATE_SHA: 'b'.repeat(40),
    GITHUB_RUN_ID: '501',
    GITHUB_RUN_NUMBER: '100',
    GITHUB_RUN_ATTEMPT: '2',
    SNIPTALE_NATIVE_CHANNEL: 'beta',
  })) {
    const original = process.env[key];
    vi.stubEnv(key, other);
    expect(resolveReusableBuildProof({ cwd })).toMatchObject({
      matched: false,
      reason: 'build proof inputs changed',
    });
    vi.stubEnv(key, original);
  }
});

it('refuses to mint provenance without the canonical release-archive owner', () => {
  const root = createRoot();
  const archive = path.join(root, 'build/sniptale_0.3.3_2026-08-23.zip');
  fs.writeFileSync(archive, 'non-canonical build output');
  expect(() => recordSuccessfulBuildProof({ archivePath: archive, cwd: root })).toThrow(
    /canonical release-archive owner/u
  );
  expect(fs.existsSync(path.join(root, '.tmp/qa/build-proof.json'))).toBe(false);
});

it('binds reusable builds to changes and deletion of the axe adapter', () => {
  const cwd = createRoot();
  const file = path.join(cwd, 'tooling/release/package/axe-static.mjs');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'export const version = 1;\n');
  const before = createBuildProofInputs({ cwd });
  fs.writeFileSync(file, 'export const version = 2;\n');
  expect(createBuildProofInputs({ cwd })).not.toEqual(before);
  fs.unlinkSync(file);
  expect(createBuildProofInputs({ cwd })).not.toEqual(before);
});
