import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, expect, it } from 'vitest';

import fastGatePolicy from '../configs/ci/fast-gate-inputs.json';
import { writeFile, writeJson } from '../qa/test-support/test-helpers';
import { collectLaneArtifacts, copyAdmittedReleaseInput } from './artifacts.mjs';
import { createFastGateInputDigest, FAST_GATE_INPUT_POLICY_PATH } from './fast-gate-inputs.mjs';

const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

it('binds pull-request proof paths and manifests to the candidate rather than the event SHA', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-artifact-candidate-identity-'));
  temporaryRoots.push(root);
  const policyDestination = path.join(root, 'tooling/configs/ci/proof-semantics.json');
  fs.mkdirSync(path.dirname(policyDestination), { recursive: true });
  fs.copyFileSync('tooling/configs/ci/proof-semantics.json', policyDestination);
  const moduleUrl = new URL('./artifacts.mjs', import.meta.url).href;
  const script = [
    `import { collectLaneArtifacts } from ${JSON.stringify(moduleUrl)};`,
    'collectLaneArtifacts({ lane: "proof", startedAtMs: 0, status: "failed", command: [],',
    `containerDigest: "sha256:${'a'.repeat(64)}", trustedControlDigest: "sha256:${'d'.repeat(64)}", controlDigest: "sha256:${'d'.repeat(64)}",`,
    `gateInputDigest: "sha256:${'e'.repeat(64)}" });`,
  ].join(' ');
  const result = spawnSync(process.execPath, ['--input-type=module', '--eval', script], {
    cwd: root,
    env: {
      ...process.env,
      GITHUB_SHA: 'b'.repeat(40),
      GITHUB_RUN_ID: '24',
      GITHUB_RUN_ATTEMPT: '2',
      SNIPTALE_CANDIDATE_SHA: 'c'.repeat(40),
    },
    encoding: 'utf8',
  });

  expect(result.status, result.stderr).toBe(0);
  const bundle = path.join(
    root,
    `build/ci-artifacts/proof-${'c'.repeat(40)}-24-2/proof-manifest.json`
  );
  expect(JSON.parse(fs.readFileSync(bundle, 'utf8'))).toMatchObject({
    commit: 'c'.repeat(40),
    controlAuthority: 'trusted-base',
    controlsChanged: false,
    controlDisposition: 'trusted-controls',
    trustedControlDigest: `sha256:${'d'.repeat(64)}`,
    controlDigest: `sha256:${'d'.repeat(64)}`,
  });
});

function gateCandidate(files: string[]) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-gate-policy-'));
  temporaryRoots.push(root);
  for (const dir of fastGatePolicy.roots) fs.mkdirSync(path.join(root, dir), { recursive: true });
  for (const file of [...fastGatePolicy.files, 'candidate-only.txt']) writeFile(root, file, '{}\n');
  writeJson(root, FAST_GATE_INPUT_POLICY_PATH, { ...fastGatePolicy, files });
  const semantics = 'tooling/configs/ci/proof-semantics.json';
  fs.copyFileSync(semantics, path.join(root, semantics));
  return root;
}

function sealGate(root: string, kind: 'locked-container' | 'host-wsl') {
  const output = collectLaneArtifacts({
    repositoryRoot: root,
    lane: 'proof',
    startedAtMs: 0,
    status: 'failed',
    command: [],
    executionEnvironment: { kind, digest: `sha256:${'a'.repeat(64)}` },
    trustedControlDigest: `sha256:${'b'.repeat(64)}`,
    controlDigest: `sha256:${'c'.repeat(64)}`,
  });
  const manifest: unknown = JSON.parse(
    fs.readFileSync(path.join(root, output, 'proof-manifest.json'), 'utf8')
  );
  return manifest;
}

const reducedFiles = fastGatePolicy.files.filter((file) => file !== 'package-lock.json');

it.each([
  { change: 'adds', files: [...fastGatePolicy.files, 'candidate-only.txt'] },
  { change: 'removes', files: reducedFiles },
])('uses trusted gate inputs when the candidate $change a policy entry', ({ files }) => {
  const cwd = gateCandidate(files);
  const gateInputDigest = createFastGateInputDigest({ cwd, policyRoot: process.cwd() });
  expect(createFastGateInputDigest({ cwd })).not.toBe(gateInputDigest);
  expect(sealGate(cwd, 'locked-container')).toMatchObject({ gateInputDigest });
});

it('refuses to seal a missing trusted input even when the candidate omits it', () => {
  const cwd = gateCandidate(reducedFiles);
  fs.unlinkSync(path.join(cwd, 'package-lock.json'));
  expect(() => sealGate(cwd, 'locked-container')).toThrow(
    'Fast gate input is missing: package-lock.json'
  );
});

it('keeps host-wsl gate inputs local to the workspace', () => {
  const cwd = gateCandidate(reducedFiles);
  const gateInputDigest = createFastGateInputDigest({ cwd });
  expect(sealGate(cwd, 'host-wsl')).toMatchObject({ gateInputDigest });
});

it('does not require evidence for the skipped npm signature audit', () => {
  const source = fs.readFileSync('tooling/ci/artifacts.mjs', 'utf8');
  const admissionPolicy = fs.readFileSync(
    'tooling/configs/ci/trusted-admission-policy.json',
    'utf8'
  );
  expect(source).not.toContain("'.tmp/npm-audit/signatures.json'");
  expect(admissionPolicy).not.toContain('.tmp/npm-audit/signatures.json');
});

it('seals an exact admitted prerequisite without misclassifying its pre-lane timestamp', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-admitted-release-input-'));
  temporaryRoots.push(root);
  const destinationRoot = path.join(root, 'artifact');
  const relative = '.tmp/ci/fast-proof-admission.json';
  const environment = {
    SNIPTALE_CANDIDATE_SHA: 'candidate-sha',
    SNIPTALE_CANDIDATE_TREE: 'candidate-tree',
    SNIPTALE_CI_EXECUTION_ENVIRONMENT_DIGEST: `sha256:${'a'.repeat(64)}`,
    SNIPTALE_FAST_PROOF_PATH: '/proof',
    SNIPTALE_WORKSPACE_MODE: 'local-workspace',
  };
  const source = path.join(root, relative);
  fs.mkdirSync(path.dirname(source), { recursive: true });
  fs.mkdirSync(destinationRoot);
  fs.writeFileSync(
    source,
    `${JSON.stringify({
      artifactKind: 'sniptale-fast-proof-admission',
      outcome: 'admitted',
      candidateTree: environment.SNIPTALE_CANDIDATE_TREE,
      commit: environment.SNIPTALE_CANDIDATE_SHA,
      executionEnvironment: {
        kind: 'host-wsl',
        digest: environment.SNIPTALE_CI_EXECUTION_ENVIRONMENT_DIGEST,
      },
      proofRoot: environment.SNIPTALE_FAST_PROOF_PATH,
      workspaceMode: environment.SNIPTALE_WORKSPACE_MODE,
    })}\n`
  );
  fs.utimesSync(source, new Date(0), new Date(0));

  expect(
    copyAdmittedReleaseInput({ destinationRoot, environment, file: relative, repositoryRoot: root })
  ).toBe(true);
  expect(JSON.parse(fs.readFileSync(path.join(destinationRoot, relative), 'utf8'))).toMatchObject({
    outcome: 'admitted',
    candidateTree: 'candidate-tree',
  });
});

it('ignores only a missing admitted prerequisite when failed-lane artifacts are optional', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-admitted-release-input-optional-'));
  temporaryRoots.push(root);
  const destinationRoot = path.join(root, 'artifact');
  const relative = '.tmp/ci/fast-proof-admission.json';
  fs.mkdirSync(destinationRoot);

  expect(
    copyAdmittedReleaseInput({
      destinationRoot,
      file: relative,
      repositoryRoot: root,
      required: false,
    })
  ).toBe(false);
  expect(() =>
    copyAdmittedReleaseInput({ destinationRoot, file: relative, repositoryRoot: root })
  ).toThrow('ENOENT');
});

it('rejects a FIFO admitted prerequisite without waiting for a writer', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-admitted-release-input-fifo-'));
  temporaryRoots.push(root);
  const destinationRoot = path.join(root, 'artifact');
  const relative = '.tmp/ci/fast-proof-admission.json';
  const source = path.join(root, relative);
  fs.mkdirSync(path.dirname(source), { recursive: true });
  fs.mkdirSync(destinationRoot);
  const result = spawnSync('mkfifo', [source], { encoding: 'utf8' });
  expect(result.status, result.stderr).toBe(0);

  expect(() =>
    copyAdmittedReleaseInput({ destinationRoot, file: relative, repositoryRoot: root })
  ).toThrow(`Unsafe artifact: ${relative}`);
});
