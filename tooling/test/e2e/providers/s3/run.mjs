import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { access, mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createLabClient } from './client.ts';
import {
  acquireLab,
  issueCertificate,
  labPort,
  loadCertificate,
  prepareIdentity,
} from './lab-state.ts';

const directory = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(directory, '../../../../..');
const state = path.join(root, '.tmp/s3-lab');
const project = 'sniptale-s3-e2e-' + createHash('sha256').update(root).digest('hex').slice(0, 12);
const stop = new AbortController();
const descriptor = path.join(state, 'active.json');
const dockerHost = '--host=unix:///var/run/docker.sock';
const environment = { ...process.env, SNIPTALE_S3_LAB_STATE: state };
for (const name of Object.keys(environment))
  if (/^(?:AWS_|COMPOSE_|DOCKER_|DEBUG$|PWDEBUG$|NODE_DEBUG$|.*_PROXY$)/iu.test(name))
    delete environment[name];

let stage = 'parse arguments';
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop.abort());

function execute(command, args, { env = environment, capture = false, cleanup = false } = {}) {
  return new Promise((resolve, reject) => {
    if (!cleanup) stop.signal.throwIfAborted();
    // Never relay raw browser messages, form actions, command arguments or provider responses.
    const child = spawn(command, args, {
      cwd: root,
      env,
      detached: true,
      stdio: ['ignore', capture ? 'pipe' : 'ignore', 'ignore'],
    });
    let stdout = '';
    child.stdout?.on('data', (data) => {
      stdout += data.toString('utf8');
    });
    const cancel = () => {
      if (!child.pid) return;
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {
        // A child can exit just before the interrupt.
      }
    };
    if (!cleanup) stop.signal.addEventListener('abort', cancel, { once: true });
    child.once('error', reject);
    child.once('close', (code) => {
      stop.signal.removeEventListener('abort', cancel);
      if (code === 0) resolve(stdout.trim());
      else reject(new Error('S3 lab command failed.'));
    });
  });
}

function compose(args, options) {
  return execute(
    'docker',
    [
      dockerHost,
      'compose',
      '--env-file',
      '/dev/null',
      '-p',
      project,
      '-f',
      path.join(directory, 'compose.yaml'),
      ...args,
    ],
    {
      ...options,
      env: {
        ...environment,
        SNIPTALE_S3_LAB_BUCKET: options?.bucket ?? 'unused-for-stop',
      },
    }
  );
}

async function start() {
  stage = 'check retained volume and credentials';
  const volumes = await execute(
    'docker',
    [
      dockerHost,
      'volume',
      'ls',
      '--filter',
      'label=com.docker.compose.project=' + project,
      '--quiet',
    ],
    { capture: true }
  );
  const identity = await prepareIdentity(state, volumes.length > 0);
  stage = 'start the isolated S3 service';
  await compose(['stop']);
  await rm(descriptor, { force: true });
  await issueCertificate(state);
  const tls = await loadCertificate(state);
  await compose(['up', '-d', '--no-build', '--force-recreate'], { bucket: identity.bucket });
  const address = await compose(['port', 's3', '8334'], { capture: true, bucket: identity.bucket });
  labPort(address);
  stage = 'check signed loopback access';
  const client = createLabClient(address, identity, tls.certPath, stop.signal);
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    stop.signal.throwIfAborted();
    if (await client.ready().catch(() => false)) {
      stage = 'verify refusal of anonymous and incorrectly signed PUT';
      await client.verifyAccess();
      return address;
    }
    await wait(500, undefined, { signal: stop.signal });
  }
  throw new Error('S3 lab startup timed out.');
}

async function run(values, output) {
  console.info('S3 evidence: ' + path.relative(root, output));
  for (const variant of ['security', 'release']) {
    stage = 'prepare the ' + variant + ' extension';
    if (!values['skip-build']) await execute('npm', ['run', 'qa:e2e:build:' + variant]);
    await access(path.join(root, '.tmp/e2e-builds', variant, 'manifest.json'));
  }
  const address = await start();
  stage = 'check S3 transfer between release and security profiles';
  const args = [
    'exec',
    'playwright',
    'test',
    '--',
    '--config',
    path.join(directory, 'playwright.config.ts'),
    '--output',
    path.join(output, 'browser'),
  ];
  if (values.grep) args.push('--grep', values.grep);
  await execute('npm', args, { env: { ...environment, SNIPTALE_S3_LAB_ADDRESS: address } });
}

async function stopService() {
  await compose(['stop'], { cleanup: true }).catch(() => {
    stage = 'stop the isolated S3 service';
    throw new Error('S3 lab cleanup failed.');
  });
  await rm(descriptor, { force: true });
}

async function runAndStop(values) {
  stage = 'prepare private run directory';
  const startedAt = new Date().toISOString();
  const runId = startedAt.replaceAll(':', '-') + '-' + randomBytes(4).toString('hex');
  const output = path.join(root, '.tmp/s3-provider-runs', runId);
  let status = 'failed';
  try {
    try {
      await mkdir(output, { recursive: true, mode: 0o700 });
      await run(values, output);
    } finally {
      await stopService();
    }
    stop.signal.throwIfAborted();
    status = 'passed';
  } finally {
    const result = { project, startedAt, finishedAt: new Date().toISOString(), status, stage };
    await writeFile(path.join(output, 'summary.json'), JSON.stringify(result, null, 2) + '\n', {
      mode: 0o600,
      flag: 'wx',
    });
  }
}

async function keepService() {
  let ready = false;
  try {
    const address = await start();
    stage = 'save private lab address';
    await writeFile(descriptor, JSON.stringify({ project, address }) + '\n', {
      mode: 0o600,
      flag: 'wx',
    });
    stop.signal.throwIfAborted();
    ready = true;
  } finally {
    if (!ready) await stopService();
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    options: { grep: { type: 'string' }, 'skip-build': { type: 'boolean' } },
    allowPositionals: true,
  });
  const command = positionals[0] ?? 'run';
  if (
    positionals.length > 1 ||
    !['run', 'up', 'stop'].includes(command) ||
    (command !== 'run' && Object.keys(values).length)
  )
    throw new Error('Unexpected S3 lab arguments.');
  stage = 'acquire .tmp/s3-lab/runner.lock';
  const release = await acquireLab(state);
  try {
    if (command === 'run') await runAndStop(values);
    else if (command === 'up') await keepService();
    else await stopService();
  } finally {
    await release();
  }
  stop.signal.throwIfAborted();
  console.info('S3 lab ' + command + ' passed.');
}

main().catch(() => {
  console.error('S3 lab failed at ' + stage + '.');
  process.exitCode = stop.signal.aborted ? 130 : 1;
});
