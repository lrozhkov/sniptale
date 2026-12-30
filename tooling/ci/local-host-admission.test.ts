import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { FINDINGS_EXIT, FINDINGS_MARKER } from './workflow-diagnostics.mjs';
import { parseTrustedPhaseReceipt } from './trusted-phase-receipt.mjs';
import { expect, it, vi } from 'vitest';

import { createTempRoot, initGitRepo, runGit, writeFile } from '../qa/test-support/test-helpers';
import {
  acquireHostQaSlot,
  HOST_QUEUE_TICKET_ENV,
  readHostQueueTickets,
} from '../qa/runtime/locking/host-queue.mjs';

const runnerUrl = new URL('../qa/wrappers/observed/runner.mjs', import.meta.url).href;
const queueUrl = new URL('../qa/runtime/locking/host-queue.mjs', import.meta.url).href;
const cliUrl = new URL('../qa/runtime/process/shared-cli.mjs', import.meta.url).href;
const profilesUrl = new URL('../qa/runtime/scheduling/resource-profile.mjs', import.meta.url).href;
const lockUrl = new URL('../qa/runtime/locking/blocking-wrapper-lock.helpers.mjs', import.meta.url)
  .href;

function prepareFixture(root: string, queueRoot: string) {
  for (const name of [
    'local.mjs',
    'run-lane.mjs',
    'proof-wrapper.mjs',
    'release-wrapper.mjs',
    'workflow-diagnostics.mjs',
    'container-command.mjs',
  ])
    writeFile(root, `tooling/ci/${name}`, fs.readFileSync(new URL(name, import.meta.url), 'utf8'));
  const mark =
    "import fs from 'node:fs'; const mark = (value) => fs.appendFileSync('trace.log', value + '\\n');\n";
  writeFile(
    root,
    'tooling/ci/control-digest.mjs',
    `${mark}export function createCandidateControlDigest() {
  mark('digest:' + fs.readFileSync('candidate.txt', 'utf8'));
  return 'fixture-digest';
}`
  );
  writeFile(
    root,
    'tooling/ci/local-toolchain.mjs',
    `${mark}
export async function ensureLocalToolchain() {
  mark('toolchain');
  return { root: process.cwd(), environment: { ...process.env } };
}
export function resolveLocalExecutionEnvironmentIdentity() {
  return { kind: 'host-wsl', digest: 'sha256:' + 'a'.repeat(64) };
}
`
  );
  writeFile(
    root,
    'tooling/ci/seal-lane-artifacts.mjs',
    `${mark}
export function sealLaneArtifacts({ phases, artifactInput }) {
  fs.writeFileSync('receipt.json', JSON.stringify({ phases, status: artifactInput.status }));
  const ticketPath = ${JSON.stringify(queueRoot)} + '/' + process.env.SNIPTALE_QA_HOST_QUEUE_TICKET;
  const ticket = JSON.parse(fs.readFileSync(ticketPath, 'utf8'));
  const lock = JSON.parse(fs.readFileSync('.tmp/qa/locks/blocking-wrapper.lock.json', 'utf8'));
  if (ticket.pid !== process.pid || !ticket.admitted || ticket.released || lock.pid !== process.pid)
    throw new Error('CI released its slots before sealing.');
  mark('seal'); return true;
}`
  );
  for (const file of [
    'local-project-bootstrap.mjs',
    'verify-project-toolchain.mjs',
    'local-workflow-validation.mjs',
  ])
    writeFile(
      root,
      `tooling/ci/${file}`,
      `${mark}mark(process.argv[1].split('/').at(-1) + ':' + (process.argv[2] ?? 'check'));`
    );
  writeFile(
    root,
    'tooling/ci/mediabunny/normalize.mjs',
    `${mark}export function normalizeMediabunny() { mark('normalize'); }`
  );
  writeFile(
    root,
    'tooling/ci/qa-composition.mjs',
    `${mark}
const collect = ({ session }) => {
  mark('gate:' + fs.readFileSync('candidate.txt', 'utf8'));
  return { steps: [], context: { scope: 'workspace' } };
};
export const collectCiProofResults = collect;
export const collectCiReleaseResults = collect;
`
  );
  writeFile(
    root,
    'tooling/qa/runtime/process/shared-cli.mjs',
    `export { isExecutedAsScript } from ${JSON.stringify(cliUrl)};`
  );
  writeFile(
    root,
    'tooling/qa/runtime/scheduling/resource-profile.mjs',
    `export { resolveQaReleaseResourceProfile, resolveQaResourceProfile } from ${JSON.stringify(profilesUrl)};`
  );
  writeFile(
    root,
    'tooling/qa/runtime/locking/blocking-wrapper-lock.helpers.mjs',
    `export { acquireBlockingWrapperLock } from ${JSON.stringify(lockUrl)};`
  );
  writeFile(
    root,
    'tooling/qa/runtime/locking/host-queue.mjs',
    `
import { acquireHostQaSlot as acquire } from ${JSON.stringify(queueUrl)};
export { HOST_QUEUE_TICKET_ENV } from ${JSON.stringify(queueUrl)};
export function acquireHostQaSlot(id, options) {
  return acquire(id, { ...options, sharedRoot: ${JSON.stringify(queueRoot)} });
}
`
  );
  writeFile(
    root,
    'tooling/qa/wrappers/observed/runner.mjs',
    `
import { runObservedWrapper as run } from ${JSON.stringify(runnerUrl)};
import { acquireHostQaSlot } from ${JSON.stringify(queueUrl)};
export function runObservedWrapper(options) {
  return run({
    contractValidator: () => {},
    hostSlotFactory: (id, options) => acquireHostQaSlot(id, {
      ...options, sharedRoot: ${JSON.stringify(queueRoot)}
    }),
    ...options
  });
}
`
  );
  writeFile(
    root,
    'tooling/ci/local-fast-proof-admission.mjs',
    `${mark}
export function prepareLocalFastProofAdmission() {
  mark('admission');
  const proofRoot = process.cwd() + '/.tmp/inherited';
  const admission = {
    artifactKind: 'sniptale-fast-proof-admission', outcome: 'admitted',
    candidateTree: process.env.SNIPTALE_CANDIDATE_TREE, commit: process.env.SNIPTALE_CANDIDATE_SHA,
    executionEnvironment: { kind: 'host-wsl', digest: 'sha256:' + 'a'.repeat(64) },
    workspaceMode: 'local-workspace', proofRoot
  };
  for (const file of ['unit-proof.json', 'coverage-proof.json']) {
    const dest = proofRoot + '/.tmp/qa/' + file;
    fs.mkdirSync(dest.slice(0, dest.lastIndexOf('/')), { recursive: true });
    fs.writeFileSync(dest, '{}');
  }
  for (const file of ['coverage-final.json', 'coverage-summary.json', 'lcov.info', 'html/index.html']) {
    const dest = proofRoot + '/.tmp/coverage/canonical/' + file;
    fs.mkdirSync(dest.slice(0, dest.lastIndexOf('/')), { recursive: true });
    fs.writeFileSync(dest, '{}');
  }
  const admissionPath = process.cwd() + '/.tmp/admission.json';
  fs.writeFileSync(admissionPath, JSON.stringify(admission));
  return { admission, admissionPath };
}
`
  );
  writeFile(root, '.gitignore', '.tmp/\ntrace.log\n');
  writeFile(root, 'candidate.txt', 'before');
  initGitRepo(root);
  runGit(root, 'add', '.');
  runGit(root, 'commit', '-m', 'CLI fixture');
}

it.skipIf(process.platform !== 'linux').each(['proof', 'release'])(
  'admits the actual local %s CLI before setup, proof identity, or checks',
  async (lane) => {
    const root = createTempRoot('ci-host-admission-');
    const queueRoot = createTempRoot('ci-host-admission-queue-');
    fs.chmodSync(queueRoot, 0o700);
    prepareFixture(root, queueRoot);
    const owner = await acquireHostQaSlot('qa:checkpoint', { sharedRoot: queueRoot });
    const environment = {
      ...process.env,
      SNIPTALE_QA_CPU_TOKENS: '2',
      SNIPTALE_QA_MEMORY_MIB: '6144',
      SNIPTALE_QA_VITEST_MAX_WORKERS: '1',
    };
    delete environment[HOST_QUEUE_TICKET_ENV];
    delete environment.SNIPTALE_QA_OBSERVABILITY_ROOT;
    delete environment.SNIPTALE_CI_IN_CONTAINER;
    const child = spawn(process.execPath, [path.join(root, 'tooling/ci/local.mjs'), lane], {
      cwd: root,
      env: environment,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (value) => {
      output += value.toString();
    });
    child.stderr.on('data', (value) => {
      output += value.toString();
    });
    const exited = new Promise<number | null>((resolve, reject) => {
      child.once('exit', resolve);
      child.once('error', reject);
    });
    try {
      await vi.waitFor(
        () =>
          expect(
            fs.existsSync(path.join(root, 'trace.log')) ||
              readHostQueueTickets(queueRoot).length === 2
          ).toBe(true),
        { timeout: 3000 }
      );
      expect(fs.existsSync(path.join(root, 'trace.log'))).toBe(false);
      fs.writeFileSync(path.join(root, 'candidate.txt'), 'after');
      owner.release();
      const code = await exited;
      expect(code, output).toBe(0);
      const trace = fs.readFileSync(path.join(root, 'trace.log'), 'utf8');
      expect(trace).toContain('digest:after');
      expect(trace).toContain('gate:after');
      expect(trace).toContain('normalize');
      expect(trace).toContain('seal');
      if (lane === 'release') expect(trace).toContain('admission');
      expect(readHostQueueTickets(queueRoot)).toHaveLength(0);
    } finally {
      for (const { record } of readHostQueueTickets(queueRoot)) {
        if (record.pid !== process.pid) process.kill(record.pid, 'SIGKILL');
      }
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      owner.release();
      await exited;
    }
  }
);

it.skipIf(process.platform !== 'linux').each(['local', 'run-lane'])(
  'retains the workflow failure and the independent test error in the %s dispatcher',
  (dispatcher) => {
    const root = createTempRoot('ci-workflow-failure-');
    const queue = createTempRoot('ci-workflow-failure-queue-');
    fs.chmodSync(queue, 0o700);
    prepareFixture(root, queue);
    writeFile(
      root,
      'tooling/ci/local-workflow-validation.mjs',
      `
      process.stderr.write('invalid workflow\\n');
      process.stdout.write(${JSON.stringify(FINDINGS_MARKER)});
      process.exitCode = ${FINDINGS_EXIT};
    `
    );
    // Replace only the two isolation executables. Exercise the real phase loops and admission.
    writeFile(
      root,
      'commands.mjs',
      `
      import child from 'node:child_process';
      import fs from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      const original = child.spawnSync;
      child.spawnSync = (command, args, options) => {
        if (command !== 'docker' && command !== '/usr/bin/bwrap') return original(command, args, options);
        if (args.includes('/opt/sniptale-trusted/tooling/ci/validate-workflows.mjs'))
          return original(process.execPath, ['tooling/ci/local-workflow-validation.mjs'], options);
        const receipt = args.find(arg => arg.endsWith(':/opt/sniptale-phase-receipt.json:ro'));
        if (receipt) fs.copyFileSync(receipt.split(':')[0], 'receipt.json');
        if (args.includes('--suite') && args.includes('harness')) return { status: 1 };
        return { status: 0 };
      };
      syncBuiltinESMExports();
    `
    );
    const run = (digest: string) =>
      spawnSync(
        process.execPath,
        ['--import', './commands.mjs', 'tooling/ci/' + dispatcher + '.mjs', 'proof'],
        {
          cwd: root,
          encoding: 'utf8',
          env: {
            PATH: process.env.PATH,
            HOME: root,
            SNIPTALE_CI_TRUSTED_HOST: '1',
            SNIPTALE_CI_IMAGE: 'fixture',
            SNIPTALE_CI_DOCKER_ARGS_JSON: '["run","--rm"]',
            SNIPTALE_TRUSTED_CANDIDATE_CONTROL_DIGEST: digest,
            SNIPTALE_TRUSTED_CONTROL_DIGEST: 'fixture-digest',
          },
        }
      );
    if (dispatcher === 'run-lane') {
      const wrong = run('wrong-digest');
      expect(wrong.stderr).toContain('control digests do not match');
      expect(wrong.stderr).not.toContain('[ci:diagnostic]');
      expect(fs.existsSync(path.join(root, 'receipt.json'))).toBe(false);
    }
    const proof = run('fixture-digest');
    const output = proof.stdout + proof.stderr;
    expect(proof.status, output).toBeGreaterThan(0);
    expect(output).toContain('invalid workflow');
    expect(output).toContain('[ci:diagnostic] harness tests failed');
    expect(output).toContain('[ci:diagnostic] product tests passed');
    expect(output).not.toContain('[ci:phase] start proof');
    const record = JSON.parse(fs.readFileSync(path.join(root, 'receipt.json'), 'utf8'));
    if (dispatcher === 'run-lane')
      expect(parseTrustedPhaseReceipt(record).status).toBe(FINDINGS_EXIT);
    else {
      expect(record.status).toBe('failed');
      const runs = path.join(root, '.tmp/qa-observability/runs');
      const entries = fs
        .readdirSync(runs, { recursive: true })
        .filter((name) => name.endsWith('.json'));
      expect(entries).toHaveLength(1);
      expect(fs.readFileSync(path.join(runs, entries[0]), 'utf8')).toContain(
        'ci.diagnostic.harness-tests'
      );
    }
    const rejected = record.phases.findIndex(
      (phase: { id: string }) => phase.id === 'validate-workflows'
    );
    expect(record.phases[rejected].status).toBe('failed');
    expect(record.phases.at(-1)).toMatchObject({ id: 'proof', status: 'blocked', command: null });
  }
);
