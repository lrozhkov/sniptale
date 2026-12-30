// Invoked through the pinned lab transport, never installed on the bench.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';

const root = process.cwd();
const tools = path.resolve(root, '../qa-1260-24210');
const chrome = path.join(tools, 'chromium-1260/chrome-win64');
const project = path.join(root, 'w');
const [nonce, archive, cases] = process.argv.slice(2);
check(
  process.platform === 'win32' &&
    path.basename(path.dirname(root)) === 'SniptaleBench' &&
    /^q-[a-f0-9]{24}$/u.test(path.basename(root)) &&
    path.basename(root) === 'q-' + nonce
);
check(!fs.existsSync(project) && !fs.existsSync(path.join(root, 'u')));

function check(condition) {
  if (!condition) throw new Error('Rejected Windows browser job');
}

function digest(file) {
  const stat = fs.lstatSync(file);
  check(stat.isFile() && stat.nlink === 1);
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function tree(directory) {
  const files = [];
  function visit(base) {
    for (const entry of fs.readdirSync(path.join(directory, base), { withFileTypes: true })) {
      check(!entry.isSymbolicLink());
      const file = base + entry.name;
      if (entry.isDirectory()) visit(file + '/');
      else files.push(file);
    }
  }
  visit('');
  return files.sort();
}

function verifyChrome() {
  const h = createHash('sha256');
  for (const file of tree(chrome)) h.update(digest(path.join(chrome, file)) + ' ' + file + '\n');
  check(h.digest('hex') === '8e76188fd6e8215299285ad78d5dd1b838c9a6ef76a7c63b65c950b5bbe2082b');
}

function verifySources() {
  const manifest = JSON.parse(fs.readFileSync(path.join(project, 'bench-files.json'), 'utf8'));
  const actual = tree(project).filter((file) => file !== 'bench-files.json');
  check(isDeepStrictEqual(actual, Object.keys(manifest).sort()));
  for (const file of actual) check(digest(path.join(project, file)) === manifest[file]);
  for (const pkg of ['playwright', 'playwright-core', '@playwright/test']) {
    const file = path.join(project, 'node_modules', pkg, 'package.json');
    check(JSON.parse(fs.readFileSync(file, 'utf8')).version === '1.66.1');
  }
  return actual.filter((file) => file.startsWith('tooling/test/e2e/') && file.endsWith('.spec.ts'));
}

let failures = [];
function run() {
  check(process.platform === 'win32' && process.arch === 'x64' && process.version === 'v24.21.0');
  check(os.release() === '10.0.19045' && digest('bundle.tgz') === archive);
  verifyChrome();
  fs.mkdirSync(project);
  const windows = process.env.SystemRoot;
  const system = path.join(windows, 'System32');
  const home = path.join(root, 'u');
  fs.mkdirSync(home);
  const local = path.join(home, 'AppData/Local');
  const roaming = path.join(home, 'AppData/Roaming');
  fs.mkdirSync(local, { recursive: true });
  fs.mkdirSync(roaming, { recursive: true });
  const env = {
    PATH: system + ';' + tools,
    SystemRoot: windows,
    WINDIR: windows,
    USERPROFILE: home,
    HOME: home,
    LOCALAPPDATA: local,
    APPDATA: roaming,
    TEMP: home,
    TMP: home,
    PLAYWRIGHT_BROWSERS_PATH: tools,
    PLAYWRIGHT_HEADLESS: '0',
    SNIPTALE_QA_PLAYWRIGHT_WORKERS: '1',
    SNIPTALE_EXTENSION_BUILD_DIR: '.tmp/e2e-builds/test',
    SNIPTALE_BROWSER_EXECUTION_REPORT: path.join(home, 'report.json'),
    SNIPTALE_BROWSER_CASES: cases,
    PW_TEST_CACHE_DIR: path.join(home, 'cache'),
  };
  const unpack = spawnSync(path.join(system, 'tar.exe'), ['-xf', 'bundle.tgz', '-C', project], {
    env,
  });
  check(unpack.status === 0);
  const specs = verifySources();
  check(specs.length > 0);
  const links = path.join(project, 'node_modules/@sniptale');
  fs.mkdirSync(links);
  for (const name of ['platform', 'runtime-contracts']) {
    fs.symlinkSync(path.join(project, 'packages', name), path.join(links, name), 'junction');
  }
  const started = performance.now();
  const result = spawnSync(
    process.execPath,
    [
      'node_modules/playwright/cli.js',
      'test',
      '--config=playwright.config.ts',
      '--workers=1',
      '--retries=0',
      '--forbid-only',
      '--test-list=bench-list.txt',
      '--reporter=./tooling/test/e2e/execution-reporter.mjs',
      '--output=' + path.join(home, 'out'),
    ],
    { cwd: project, env, windowsHide: true }
  );
  const duration = Math.ceil(performance.now() - started);
  // Never return the remote console, buffers, profile paths or trace data.
  if (result.status !== 0)
    failures = Array.from(
      (result.stderr?.toString() ?? '').matchAll(
        /^BENCH_FAILED ([a-f0-9]{20}-[a-f0-9]{20})\r?$/gmu
      ),
      (match) => match[1]
    ).slice(0, 16);
  check(result.status === 0 && !result.error && !result.signal);
  const report = JSON.parse(fs.readFileSync(env.SNIPTALE_BROWSER_EXECUTION_REPORT, 'utf8'));
  check(isDeepStrictEqual(report, { cases, files: specs }));
  for (const name of ['platform', 'runtime-contracts']) fs.unlinkSync(path.join(links, name));
  fs.rmdirSync(links);
  verifySources();
  verifyChrome();
  return duration;
}

try {
  const duration = run();
  process.stdout.write('PASS ' + [nonce, archive, cases, duration].join(' '));
} catch (error) {
  const line = error.stack?.match(/windows\.mjs:(\d+):\d+\)\s+at [^\n]+windows\.mjs:(\d+)/u);
  process.stdout.write(['FAIL', line?.[2] ?? '0', ...failures].join(' '));
  process.exitCode = 1;
} finally {
  for (const directory of [project, path.join(root, 'u')])
    fs.rmSync(directory, { recursive: true, force: true, maxRetries: 3 });
}
