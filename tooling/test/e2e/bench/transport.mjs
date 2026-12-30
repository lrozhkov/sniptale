import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFile as execFileCallback, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import {
  resolveRepositoryRegularFile,
  resolveRepositoryWritePath,
} from '../../../qa/policy/paths/repository-contained-paths.mjs';
import { isExecutedAsScript } from '../../../qa/runtime/process/shared-cli.mjs';

const SELF = fileURLToPath(new URL('./transport.mjs', import.meta.url));
const execFile = promisify(execFileCallback);
const NODE = 'ba4e6d110e8c1592a1ecd390f6b05f3da124b13871a5be62b341a07a853c6c32';
const DIGEST = /^[a-f0-9]{64}$/u;

export function benchIdentity() {
  const { SNIPTALE_QA_BENCH: lab, SNIPTALE_QA_BENCH_PIN: pin } = process.env;
  if (!lab || process.env.CI || process.platform !== 'linux') return null;
  if (!path.isAbsolute(lab) || !DIGEST.test(pin ?? '') || fs.realpathSync(lab) !== lab)
    throw new Error('Invalid bench profile');
  if (lab.startsWith(process.cwd() + path.sep)) throw new Error('Bench profile inside checkout');
  const hash = createHash('sha256');
  for (const name of ['known_hosts', 'run.sh', 'send', 'runner.lock']) {
    const file = path.join(lab, name);
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.nlink !== 1 || stat.mode & 0o022 || stat.uid !== process.getuid())
      throw new Error('Unsafe bench profile');
    if (name !== 'runner.lock') hash.update(fs.readFileSync(file));
  }
  if (hash.digest('hex') !== pin) throw new Error('Changed bench transport');
  return { pin, node: NODE, platform: 'win32-x64-19045', chromium: '1260', playwright: '1.66.1' };
}

const GUARD = String.raw`
$ErrorActionPreference='Stop'
$base=Join-Path $env:USERPROFILE 'SniptaleBench'
cd $base
function requireSafe($file){
  if((Get-Item -LiteralPath $file -Force).Attributes -band 1024){throw 'link'}
}
requireSafe $base
requireSafe '.\qa-1260-24210'
$node=Join-Path $base 'qa-1260-24210\node.exe'
requireSafe $node
if ((Get-FileHash $node).Hash -ne '${NODE}') {throw 'runtime'}
function idle {
  $svc=New-Object -ComObject Schedule.Service
  $svc.Connect()
  $running=@($svc.GetRunningTasks(0) | Where-Object { $_.Name -like 'Sniptale-*' })
  $jobs=@(Get-Process node,cargo,rustc,chrome,chromium,msbuild,msiexec,ffmpeg -EA SilentlyContinue)
  return ($running.Count -eq 0 -and $jobs.Count -eq 0)
}
`;

function command(lab, script, args = [], input) {
  return spawnSync('/bin/bash', [path.join(lab, script), ...args], {
    cwd: lab,
    encoding: 'utf8',
    input,
    env: { PATH: '/usr/bin:/bin', HOME: process.env.HOME },
    maxBuffer: 16384,
  });
}

export function windowsInvocation(script, nonce, archive, cases) {
  if (
    script !== 'windows.mjs' ||
    !/^[a-f0-9]{24}$/u.test(nonce) ||
    ![archive, cases].every((value) => DIGEST.test(value))
  )
    throw new Error('Invalid Windows invocation');
  return `$reply=(& $node '${script}' '${nonce}' '${archive}' '${cases}')`;
}

function runBenchNodeEntry(entry, lab, home, nonce, archive, runner, cases) {
  const script = path.basename(entry);
  const invocation = windowsInvocation(script, nonce, archive, cases);
  if (
    !benchIdentity() ||
    createHash('sha256')
      .update(fs.readFileSync(resolveRepositoryRegularFile(process.cwd(), entry)))
      .digest('hex') !== runner ||
    !/^\/tmp\/sniptale-playwright-[\w-]+$/u.test(home) ||
    !DIGEST.test(runner)
  )
    throw new Error('Invalid job');
  function remote(phase, content) {
    const file = path.join(home, phase + '.ps1');
    fs.writeFileSync(file, GUARD + content, { flag: 'wx', mode: 0o600 });
    return command(lab, 'run.sh', [file]);
  }
  const pending = resolveRepositoryWritePath(process.cwd(), '.tmp/qa/bench-pending');
  const folder = 'q-' + nonce;
  const check = remote(
    'check',
    String.raw`
Add-Type -AssemblyName System.Windows.Forms
if ((Get-ChildItem -Force -Filter 'q-????????????????????????') -or !(idle)) {throw 'busy'}
if ([System.Windows.Forms.SystemInformation]::PowerStatus.PowerLineStatus.ToString() -ne 'Online' -or
  !(Get-Process explorer -EA SilentlyContinue) -or [IO.DriveInfo]::new('C').AvailableFreeSpace -lt 4GB){
 'UNAVAILABLE';exit 0
}
[void](New-Item ${folder} -Type Directory -ErrorAction Stop)
'RESERVED ${nonce}'`
  );
  if (check.status === 255 || (check.status === 0 && check.stdout.trim() === 'UNAVAILABLE')) {
    if (fs.existsSync(pending)) throw new Error('Prior bench job not resolved');
    return 'UNAVAILABLE';
  }
  if (check.status !== 0 || check.stdout.trim() !== 'RESERVED ' + nonce)
    throw new Error('Bench readiness unknown');
  // A positive reservation also establishes that no earlier job or directory survived.
  fs.mkdirSync(path.dirname(pending), { recursive: true });
  if (fs.existsSync(pending)) fs.unlinkSync(pending);
  fs.writeFileSync(pending, folder, { flag: 'wx', mode: 0o600 });
  const uploadStarted = Date.now();
  const upload = command(
    lab,
    'send',
    [],
    [script, 'bundle.tgz']
      .map(
        (name) => 'put ' + path.join(home, name) + ' SniptaleBench/' + folder + '/' + name + '\n'
      )
      .join('')
  );
  const uploaded = Date.now();
  const result = remote(
    'run',
    String.raw`
requireSafe '${folder}'
cd '${folder}'
if (!(idle)) {throw 'busy'}
$reply='FAILED'
try {
 if (${upload.status === 0 ? '$true' : '$false'}) {
  requireSafe ${script}
  requireSafe bundle.tgz
  if ((Get-FileHash ${script}).Hash -ne '${runner}') {throw 'runner'}
  $env:NODE_OPTIONS=''
  $env:NODE_PATH=''
  ${invocation}
  if ($LASTEXITCODE -ne 0 -and "$reply" -notmatch '^FAIL [0-9a-f -]{1,768}$') {$reply='FAILED'}
 }
} finally {
 cd $base
 if (!(idle)) {throw 'active'}
 requireSafe '${folder}'
 foreach($file in @('${script}','bundle.tgz')){
  $path=Join-Path '${folder}' $file
  if(Test-Path -LiteralPath $path){requireSafe $path; Remove-Item -LiteralPath $path}
 }
 [IO.Directory]::Delete((Join-Path $base '${folder}'))
}
$reply`
  );
  if (result.status !== 0 || result.signal) throw new Error('Bench completion unknown');
  fs.unlinkSync(pending);
  const reply = result.stdout.trim();
  return reply.startsWith('PASS ') ? [reply, uploadStarted, uploaded, Date.now()].join(' ') : reply;
}

if (isExecutedAsScript(import.meta.url)) {
  try {
    process.stdout.write(
      runBenchNodeEntry(
        'tooling/test/e2e/bench/windows.mjs',
        process.env.SNIPTALE_QA_BENCH,
        ...process.argv.slice(2)
      )
    );
  } catch {
    process.exitCode = 1;
  }
}

export async function runOnBench(home, packet, assigned = []) {
  const lab = process.env.SNIPTALE_QA_BENCH;
  const nonce = randomBytes(12).toString('hex');
  const { archive, runner, cases } = packet;
  let reason = 'unconfirmed completion';
  const lock = path.join(lab, 'runner.lock');
  // Open the existing inode without O_CREAT. A disappearing Desktop lock is an error.
  const fd = fs.openSync(lock, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const { stdout } = await execFile(
      '/usr/bin/flock',
      [
        '-x',
        '-o',
        '/proc/' + process.pid + '/fd/' + fd,
        process.execPath,
        SELF,
        home,
        nonce,
        archive,
        runner,
        cases,
      ],
      {
        maxBuffer: 2048,
        env: {
          PATH: '/usr/bin:/bin',
          HOME: process.env.HOME,
          SNIPTALE_QA_BENCH: lab,
          SNIPTALE_QA_BENCH_PIN: process.env.SNIPTALE_QA_BENCH_PIN,
        },
      }
    );
    if (stdout === 'UNAVAILABLE') return null;
    if (stdout.startsWith('FAIL ')) {
      const [, line, ...ids] = stdout.split(' ');
      const names = assigned.filter((row) => ids.includes(row.id)).map((row) => row.title);
      if (/^\d{1,4}$/u.test(line))
        reason = ['failed in windows.mjs line ' + line, ...names].join('; ');
      throw new Error('Rejected job');
    }
    const prefix = 'PASS ' + [nonce, archive, cases].join(' ') + ' ';
    if (
      !stdout.startsWith(prefix) ||
      !/^[1-9]\d{0,8} \d{13} \d{13} \d{13}$/u.test(stdout.slice(prefix.length))
    )
      throw new Error('Invalid completion');
    const [durationMs, uploadStarted, uploaded, received] = stdout
      .slice(prefix.length)
      .split(' ')
      .map(Number);
    if (uploadStarted > uploaded || uploaded + durationMs > received)
      throw new Error('Invalid bench timing');
    return { nonce, durationMs, uploadStarted, uploaded, received };
  } catch {
    throw new Error('Windows bench q-' + nonce + ' ' + reason + '. Check this job before retry.');
  } finally {
    fs.closeSync(fd);
  }
}
