import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  appendCandidatePhaseInvocation,
  createTrustedPhaseCommands,
} from './container-command.mjs';

// The validator emits both fields only for structured findings from the repository inputs.
export const FINDINGS_EXIT = 42;
export const FINDINGS_MARKER = 'sniptale:workflow-findings:v1\n';
const WORKSPACE = '/workspace';
const PRIVATE_PACKAGES = ['mediabunny', 'canvas'];
// Bind only source inputs. In particular, keep Git metadata, local credentials and proof
// directories outside the child even when they are present in the checkout.
const SOURCE_INPUTS = [
  '.dependency-cruiser.cjs',
  '.github',
  '.gitignore',
  '.nvmrc',
  '.oxfmtignore',
  '.oxfmtrc.json',
  '.oxlintrc.json',
  '.oxlintrc.strict.json',
  'apps',
  'docs',
  'packages',
  'tooling',
  'node_modules',
  'package-lock.json',
  'package.json',
  'playwright.config.ts',
  'vitest.config.ts',
  'tsconfig.json',
  'tsconfig.node.json',
  'jsconfig.json',
  'LICENSE',
  'LICENSES',
  'NOTICE',
  'README.md',
  'THIRD_PARTY_DEPENDENCIES.json',
  'THIRD_PARTY_NOTICES.md',
];

function sourceMounts(root) {
  return SOURCE_INPUTS.flatMap((name) => {
    const source = path.join(root, name);
    if (!fs.existsSync(source)) return [];
    if (fs.realpathSync(source) !== source || source.includes(':'))
      throw new Error('Unverified diagnostic source path');
    return [[source, WORKSPACE + '/' + name]];
  });
}

function mounts(root, scratch) {
  const copies = [];
  for (const name of PRIVATE_PACKAGES) {
    const source = path.join(root, 'node_modules', name);
    if (!fs.existsSync(source)) continue;
    if (fs.realpathSync(source) !== source || !fs.statSync(source).isDirectory()) {
      throw new Error('Unverified diagnostic package path');
    }
    const copy = path.join(scratch, name);
    fs.cpSync(source, copy, {
      recursive: true,
      verbatimSymlinks: true,
      mode: fs.constants.COPYFILE_FICLONE,
    });
    copies.push([copy, WORKSPACE + '/node_modules/' + name]);
  }
  return copies;
}

function temporaryMounts(root) {
  return ['.tmp', 'tasks']
    .map((name) => WORKSPACE + '/' + name)
    .concat(
      ['node_modules/.vite', 'node_modules/.vite-temp']
        .filter((name) => {
          const entry = path.join(root, name);
          if (!fs.existsSync(entry)) return false;
          if (fs.realpathSync(entry) !== entry || !fs.statSync(entry).isDirectory())
            throw new Error('Invalid diagnostic scratch path');
          return true;
        })
        .map((name) => WORKSPACE + '/' + name)
    );
}

// The child sees neither inherited credentials nor writable proof or repository directories.
function diagnosticRunner({ root, scratch, npm, image, dockerArgs, spawn }) {
  const inputs = sourceMounts(root);
  const copies = mounts(root, scratch);
  const temporary = temporaryMounts(root);
  const env = {
    HOME: '/tmp',
    CI: '1',
    GOMAXPROCS: '1',
    SNIPTALE_QA_CPU_TOKENS: '1',
    SNIPTALE_QA_VITEST_MAX_WORKERS: '1',
    RAYON_NUM_THREADS: '1',
    npm_config_offline: 'true',
  };
  if (image) {
    // Keep host limits. Remove all inherited proof mounts and variables from this container.
    const options = [];
    for (let index = 0; index < dockerArgs.length; index++) {
      const arg = dockerArgs[index];
      if (arg === '--volume' || arg === '--env') index++;
      else options.push(arg);
    }
    options.push('--network=none', '--read-only');
    for (const [source, target] of inputs) options.push('--volume', source + ':' + target + ':ro');
    for (const [source, target] of copies) options.push('--volume', source + ':' + target);
    for (const target of temporary) options.push('--tmpfs', target + ':rw,nosuid,nodev');
    for (const [key, value] of Object.entries(env)) options.push('--env', key + '=' + value);
    return (executable, args) =>
      spawn('docker', appendCandidatePhaseInvocation(options, { args, executable, image }), {
        stdio: ['ignore', 'inherit', 'inherit'],
      });
  }
  if (process.platform !== 'linux' || !npm) throw new Error('Local isolation unavailable');
  const options = [
    '--die-with-parent',
    '--unshare-all',
    '--new-session',
    '--ro-bind',
    '/usr',
    '/usr',
    '--symlink',
    'usr/bin',
    '/bin',
    '--symlink',
    'usr/lib',
    '/lib',
    '--symlink',
    'usr/lib64',
    '/lib64',
    '--ro-bind',
    process.execPath,
    '/opt/bin/node',
    '--ro-bind',
    npm,
    '/opt/npm',
    '--proc',
    '/proc',
    '--dev',
    '/dev',
    '--tmpfs',
    '/tmp',
    '--tmpfs',
    WORKSPACE,
  ];
  for (const [source, target] of inputs) options.push('--ro-bind', source, target);
  for (const [source, target] of copies) options.push('--bind', source, target);
  for (const target of temporary) options.push('--tmpfs', target);
  options.push(
    '--remount-ro',
    WORKSPACE,
    '--clearenv',
    '--setenv',
    'PATH',
    '/opt/bin:/opt/npm/node_modules/.bin:/usr/bin'
  );
  for (const [key, value] of Object.entries(env)) options.push('--setenv', key, value);
  options.push('--chdir', WORKSPACE);
  return (executable, args) =>
    spawn('/usr/bin/bwrap', [...options, executable, ...args], {
      stdio: ['ignore', 'inherit', 'inherit'],
      env: { PATH: '/usr/bin' },
    });
}

function runDiagnosticChecks(run, report) {
  const controls = new Map(
    createTrustedPhaseCommands('proof').map(([id, ...command]) => [id, command])
  );
  const check = (name, [executable, args]) => {
    const result = run(executable, args);
    report(name, result.status === 0 && !result.signal && !result.error ? 'passed' : 'failed');
    if (result.signal || result.error || ![0, 1, 2].includes(result.status))
      throw new Error('Interrupted diagnostic');
    return result.status === 0;
  };
  if (!check('normalize dependencies', ['node', ['tooling/ci/mediabunny/normalize.mjs']])) return;
  check('Oxlint', ['node', ['tooling/qa/guards/quality/verify-oxlint.mjs']]);
  for (const project of ['tsconfig.json', 'tsconfig.node.json']) {
    check(project, [
      'node',
      [
        'node_modules/@typescript/native/bin/tsc',
        '--checkers',
        '1',
        '--noEmit',
        '--noCheck',
        'false',
        '--project',
        project,
        '--tsBuildInfoFile',
        '/tmp/' + project + '.tsbuildinfo',
      ],
    ]);
  }
  if (
    !check('verify canvas', controls.get('verify-canvas')) &&
    !(
      check('prepare canvas', controls.get('provision-canvas')) &&
      check('verify rebuilt canvas', controls.get('verify-canvas'))
    )
  ) {
    report('Vitest', 'blocked by missing canvas');
    return;
  }
  for (const suite of ['harness', 'product']) {
    check(suite + ' tests', [
      'node',
      ['tooling/qa/proof/unit/verify-unit-tests.mjs', '--suite', suite, '--maxWorkers', '1'],
    ]);
  }
}

// The caller still records the original failure and blocks all later proof phases.
export function reportWorkflowDiagnostics({
  result,
  phases,
  npm,
  image,
  dockerArgs,
  spawn = spawnSync,
  root = process.cwd(),
  report = (name, status) => process.stderr.write('[ci:diagnostic] ' + name + ' ' + status + '\n'),
}) {
  if (
    result.status !== FINDINGS_EXIT ||
    result.signal ||
    result.error ||
    result.stdout !== FINDINGS_MARKER
  ) {
    if (result.status === 0 && result.stdout) process.stdout.write(result.stdout);
    else if (result.status !== 0)
      report('independent source checks', 'blocked by unavailable workflow validation');
    return;
  }
  const prerequisites = image
    ? ['runtime-parity', 'install', 'verify-project-toolchain']
    : ['install', 'verify-project-toolchain'];
  if (
    phases.length !== prerequisites.length ||
    prerequisites.some((id, i) => phases[i].id !== id || phases[i].status !== 'passed')
  ) {
    report('source checks', 'blocked by unverified prerequisites');
    return;
  }
  let scratch;
  try {
    scratch = fs.mkdtempSync(path.join(tmpdir(), 'workflow-diagnostics-'));
    const run = diagnosticRunner({ root, scratch, npm, image, dockerArgs, spawn });
    runDiagnosticChecks(run, report);
  } catch {
    report('remaining source checks', 'blocked by unavailable isolation, inputs or interruption');
  } finally {
    if (scratch) fs.rmSync(scratch, { recursive: true, force: true });
  }
}
