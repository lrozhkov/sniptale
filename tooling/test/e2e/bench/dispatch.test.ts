import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { executeSelection, parseSelection } from '../selected-run.mjs';
import { expect, it, vi } from 'vitest';
import { createTempRoot, withCwd, writeFile } from '../../../qa/test-support/test-helpers';
import { assignCases, canDistribute, casesDigest } from './assignment.mjs';
import { browserProgress, localRuntime, readProgress } from './proof.mjs';
import { packageAssignment, restorePacket } from './artifact.mjs';
import { dispatch, executePartitions, sendPrepared } from './dispatch.mjs';
import { benchIdentity, runOnBench, windowsInvocation } from './transport.mjs';

const toolbar =
  'tooling/test/e2e/extension-critical/extension-critical-image-inspector-toolbar.spec.ts';
const native = 'tooling/test/e2e/extension-critical/extension-critical-settings-design.spec.ts';
const wave = { profile: 'test', requiresDisplay: true, builds: ['test'], specs: [toolbar, native] };
const rows = [
  {
    file: toolbar,
    id: 'a'.repeat(20) + '-' + '0'.repeat(20),
    expected: 'passed',
    portable: true,
    title: 'expanded image inspector toolbar fits at 1280x560',
  },
  {
    file: native,
    id: 'b'.repeat(20) + '-' + '1'.repeat(20),
    expected: 'passed',
    portable: true,
    title: 'requires an X11 prompt',
  },
];
const job = assignCases(wave, rows);

it('assigns each reviewed case once and preserves native and non-test obligations', () => {
  expect(job.windows).toEqual([rows[0]]);
  expect(job.linux).toEqual([rows[1]]);
  expect(job.list).toBe(
    'extension-critical/extension-critical-image-inspector-toolbar.spec.ts › ' +
      rows[0].title +
      '\n'
  );
  expect(casesDigest(rows)).toBe(casesDigest([...rows].reverse()));
  expect(casesDigest(job.linux)).not.toBe(casesDigest(rows));
  for (const extra of [
    { profile: 'security' },
    { builds: ['release'] },
    { config: 'custom' },
    { requiresDisplay: false },
  ])
    expect(canDistribute({ ...wave, ...extra })).toBe(false);
  for (const bad of [[], [rows[0]], [...rows, rows[1]], [...rows, { ...rows[1], file: 'outside' }]])
    expect(() => assignCases(wave, bad)).toThrow();
  for (const changes of [{ portable: false }, { expected: 'skipped' }, { title: 'unknown' }])
    expect(assignCases(wave, [{ ...rows[0], ...changes }, rows[1]]).windows).toHaveLength(0);
});

function trial() {
  const scheduled = vi.fn(async () => [{ label: 'Unit tests', status: 'ok' }]);
  const local = vi.fn();
  const remote = vi.fn(async (): Promise<{ nonce: string } | null> => ({ nonce: 'accepted' }));
  const binding = { candidate: 'snapshot', cases: casesDigest(rows) };
  const run = () =>
    executePartitions({ job, local, remote, scheduled, progress: browserProgress(binding) });
  return { run, scheduled, local, remote, binding };
}

it('keeps an authenticated successful partition when its peer fails and runs them concurrently', async () => {
  await withCwd(createTempRoot('split-'), async () => {
    const { run, local, scheduled, remote, binding } = trial();
    const active = Promise.withResolvers<void>();
    scheduled.mockImplementationOnce(async () => {
      active.resolve();
      return [{ label: 'Unit tests', status: 'ok' }];
    });
    remote.mockImplementationOnce(async () => {
      await active.promise;
      throw new Error('disconnected');
    });
    expect((await run()).errors[0].message).toContain('disconnected');
    expect(local.mock.calls).toEqual([['linux']]);
    expect((await run()).errors).toEqual([]);
    expect(remote).toHaveBeenCalledTimes(2);
    expect(scheduled).toHaveBeenCalledOnce();
    expect(local).toHaveBeenCalledOnce();
    expect(browserProgress({ ...binding, candidate: 'new' }).completed).toEqual({});
    const file = '.tmp/qa/browser-progress.json';
    const saved = readProgress();
    fs.writeFileSync(
      file,
      JSON.stringify({ ...saved, completed: { portable: { platform: 'linux' } } })
    );
    expect(readProgress()).toBeNull();
    expect(browserProgress(binding).completed).toEqual({});
  });
});

it('does not repeat Windows after Linux failure or claim Windows when unavailable before dispatch', async () => {
  await withCwd(createTempRoot('split-retry-'), async () => {
    const { run, local, scheduled, remote } = trial();
    local.mockImplementationOnce(() => {
      throw new Error('Linux failed');
    });
    expect((await run()).errors[0].message).toContain('Linux failed');
    expect((await run()).errors).toEqual([]);
    expect(remote).toHaveBeenCalledOnce();
    expect(scheduled).toHaveBeenCalledOnce();
    expect(local.mock.calls).toEqual([['linux'], ['linux']]);
    expect(readProgress()?.completed.portable.platform).toBe('win32');
  });
  await withCwd(createTempRoot('split-offline-'), async () => {
    const { run, local, remote } = trial();
    remote.mockResolvedValueOnce(null);
    expect((await run()).errors).toEqual([]);
    expect(local.mock.calls).toEqual([['linux'], ['portable']]);
    expect(readProgress()?.completed.portable.platform).toBe('linux');
  });
});

it('ignores the local bench in CI and refuses an unpinned transport', ({ onTestFinished }) => {
  onTestFinished(() => vi.unstubAllEnvs());
  vi.stubEnv('SNIPTALE_QA_BENCH', 'invalid');
  vi.stubEnv('CI', 'true');
  expect(benchIdentity()).toBeNull();
  vi.stubEnv('CI', undefined);
  if (process.platform === 'linux') expect(() => benchIdentity()).toThrow('Invalid bench profile');
});

it('refuses foreign or damaged early packages before dispatch without granting harness proof', async () => {
  await withCwd(createTempRoot('split-early-'), async () => {
    const identity = { pin: 'permitted' };
    const binding = { identity, files: wave.specs, candidate: 'old' };
    browserProgress(binding).record('prepared', { windows: job.windows });
    await expect(sendPrepared({}, wave, identity, () => 'changed')).rejects.toThrow('No matching');
    await expect(sendPrepared({}, wave, { pin: 'other' }, () => 'old')).rejects.toThrow(
      'No matching'
    );
    fs.writeFileSync('.tmp/qa/bench-ready.tgz', 'other');
    expect(() => restorePacket(process.cwd(), { archive: 'different' })).toThrow(
      'Changed prepared'
    );
    expect(readProgress().completed.portable).toBeUndefined();
    expect(fs.existsSync('.tmp/qa/release-harness-state.json')).toBe(false);
  });
});

it('invokes the verified Windows controller by filename with literal job arguments', () => {
  const nonce = 'a'.repeat(24);
  const archive = 'b'.repeat(64);
  const cases = 'c'.repeat(64);
  expect(windowsInvocation('windows.mjs', nonce, archive, cases)).toBe(
    `$reply=(& $node 'windows.mjs' '${nonce}' '${archive}' '${cases}')`
  );
  for (const script of ['../windows.mjs', 'other.mjs', "windows.mjs'"]) {
    expect(() => windowsInvocation(script, nonce, archive, cases)).toThrow('Invalid');
  }
  expect(() => windowsInvocation('windows.mjs', nonce, archive, cases + "'")).toThrow('Invalid');
});

function testProfile(check: string) {
  const lab = createTempRoot('profile-');
  const hash = createHash('sha256');
  for (const [file, text] of [
    ['known_hosts', 'local fixture'],
    ['run.sh', check],
    ['send', 'cat >/dev/null'],
  ]) {
    writeFile(lab, file, text);
    hash.update(text);
  }
  writeFile(lab, 'runner.lock', '');
  vi.stubEnv('CI', undefined);
  vi.stubEnv('SNIPTALE_QA_BENCH', lab);
  vi.stubEnv('SNIPTALE_QA_BENCH_PIN', hash.digest('hex'));
  return lab;
}

it.runIf(process.platform === 'linux')(
  'uses the transport temp root even with a custom TMPDIR',
  async ({ onTestFinished }) => {
    onTestFinished(() => vi.unstubAllEnvs());
    const root = createTempRoot('checkout-');
    writeFile(root, toolbar, 'export {};');
    testProfile('exit 1');
    vi.stubEnv('TMPDIR', createTempRoot('operator-'));
    await withCwd(root, async () => {
      const mk = vi.spyOn(fs, 'mkdtempSync').mockImplementationOnce(() => {
        throw new Error('stop before build');
      });
      try {
        await expect(
          executeSelection(parseSelection(['--case', toolbar, rows[0].title]), 'job')
        ).rejects.toThrow('stop before build');
        expect(mk).toHaveBeenCalledWith('/tmp/sniptale-playwright-');
      } finally {
        mk.mockRestore();
      }
    });
  }
);

it.runIf(process.platform === 'linux')(
  'rejects a replaced or unsafe profile before any communication',
  async ({ onTestFinished }) => {
    onTestFinished(() => vi.unstubAllEnvs());
    const lab = testProfile('exit 1');
    expect(benchIdentity()).toMatchObject({ platform: 'win32-x64-19045' });
    await withCwd(path.dirname(lab), () =>
      expect(() => benchIdentity()).toThrow('inside checkout')
    );
    const pin = path.join(lab, 'known_hosts');
    fs.chmodSync(pin, 0o666);
    expect(() => benchIdentity()).toThrow('Unsafe');
    fs.chmodSync(pin, 0o600);
    fs.writeFileSync(pin, 'other');
    expect(() => benchIdentity()).toThrow('Changed');
    fs.renameSync(pin, pin + '.real');
    fs.symlinkSync(pin + '.real', pin);
    expect(() => benchIdentity()).toThrow('Unsafe');
  }
);

it.runIf(process.platform === 'linux')(
  'rejects uncertain availability and mismatched Windows replies through the real transport',
  async ({ onTestFinished }) => {
    onTestFinished(() => vi.unstubAllEnvs());
    vi.stubEnv('TMPDIR', '/tmp');
    const root = createTempRoot('local-transport-');
    const runner = createHash('sha256').update('export {};').digest('hex');
    writeFile(root, 'tooling/test/e2e/bench/windows.mjs', 'export {};');
    const archive = 'a'.repeat(64);
    const cases = 'b'.repeat(64);
    const run = () =>
      runOnBench(createTempRoot('sniptale-playwright-'), { runner, archive, cases });
    await withCwd(root, async () => {
      testProfile('echo UNAVAILABLE');
      expect(await run()).toBeNull();
      const marker = writeFile(root, '.tmp/qa/bench-pending', 'q-previous');
      await expect(run()).rejects.toThrow('unconfirmed');
      expect(fs.readFileSync(marker, 'utf8')).toBe('q-previous');
      fs.unlinkSync(marker);
      // The pinned adapters only inspect generated local scripts and consume an empty upload.
      const respond = (answer: string) =>
        testProfile(
          [
            'if [[ $1 == */check.ps1 ]]; then grep -oE "RESERVED [a-f0-9]{24}" "$1"; exit; fi',
            'nonce=$(grep -oE "q-[a-f0-9]{24}" "$1" | head -1 | cut -c3-)',
            'echo "' + answer + '"',
          ].join('\n')
        );
      const good = 'PASS $nonce ' + archive + ' ' + cases + ' 1';
      for (const bad of [
        good.replace('$nonce', 'old'),
        good.replace(archive, cases),
        good.replace(cases, archive),
        good + '0000000',
        'FAIL 19',
      ]) {
        respond(bad);
        await expect(run()).rejects.toThrow(/unconfirmed|failed in windows/u);
      }
      respond(good);
      expect(await run()).toMatchObject({ durationMs: 1 });
    });
  }
);

it.runIf(process.platform === 'linux')(
  'blocks unsafe archive inputs before writing a transfer packet',
  () => {
    const root = createTempRoot('bundle-source-');
    const put = (file: string, value = '{}') => writeFile(root, file, value);
    for (const name of [
      'package.json',
      'tsconfig.json',
      'packages/platform/package.json',
      'packages/runtime-contracts/package.json',
      'node_modules/@playwright/test/package.json',
      'node_modules/playwright/package.json',
      'node_modules/playwright-core/package.json',
      '.tmp/e2e-builds/test/manifest.json',
    ])
      put(name);
    for (const name of [
      'tooling/test/e2e/execution-reporter.mjs',
      'tooling/test/e2e/bench/assignment.mjs',
      'tooling/test/e2e/bench/windows.mjs',
      'playwright.config.ts',
      toolbar,
    ])
      put(name, 'export {};');
    const pack = () => packageAssignment({ root, home: createTempRoot('bundle-target-') }, job);
    const dotenv = put('apps/extension/.env.test-e2e.local');
    expect(pack).toThrow('environment');
    fs.unlinkSync(dotenv);
    put('outside.ts', 'export {};');
    put(toolbar, "import '../../../../outside.ts';");
    expect(pack).toThrow('Unsupported browser fixture');
    const spec = put(toolbar, '// ' + root);
    expect(pack).toThrow('Local path');
    put(toolbar, 'export {};');
    const link = path.join(root, 'second.ts');
    fs.linkSync(spec, link);
    expect(pack).toThrow('Shared browser');
    fs.unlinkSync(link);
    fs.renameSync(spec, link);
    fs.symlinkSync(link, spec);
    expect(pack).toThrow();
    fs.unlinkSync(spec);
    fs.renameSync(link, spec);
    const conflict = put('.tmp/e2e-builds/test/MANIFEST.json');
    expect(pack).toThrow('Unsafe Windows');
    fs.unlinkSync(conflict);
    expect(pack().specs).toEqual([toolbar]);
  }
);

it('rejects a different build and clears progress when the inputs change during dispatch', async ({
  onTestFinished,
}) => {
  onTestFinished(() => vi.unstubAllEnvs());
  const root = createTempRoot('dispatch-change-');
  vi.stubEnv('PLAYWRIGHT_BROWSERS_PATH', root);
  writeFile(root, 'chromium-1260/chrome-linux64/chrome', 'linux');
  await withCwd(root, async () => {
    const build = { output: 'build' };
    const binding = {
      identity: { pin: 'one' },
      build,
      candidate: 'candidate',
      linux: casesDigest(job.linux),
      files: wave.specs,
      platform: process.platform,
      arch: process.arch,
      localRuntime: localRuntime(),
    };
    const prime = (output: string) =>
      browserProgress({ ...binding, packet: { cases: casesDigest(job.windows), output } }).record(
        'portable',
        { platform: 'win32' }
      );
    const capture = vi.fn().mockReturnValueOnce(build).mockReturnValueOnce(null);
    const sent: string[] = [];
    const run = () =>
      dispatch({
        options: { home: root, candidate: binding.candidate, retry: { capture } },
        identity: binding.identity,
        wave,
        build,
        runWave: (part: { list?: boolean; specs: string[]; cases: string; filter: string }) => {
          if (part.list) return rows;
          expect(part.specs).toEqual([native]);
          expect(part.cases).toBe(casesDigest(job.linux));
          expect(part.filter).toBe('--test-list=' + path.join(root, 'linux-cases.txt'));
          sent.push(fs.readFileSync(part.filter.slice('--test-list='.length), 'utf8'));
          return undefined;
        },
        scheduled: async () => [],
      });
    prime('different');
    await expect(run()).rejects.toThrow('Packaged build differs');
    prime(build.output);
    expect((await run())?.errors[0].message).toContain('inputs changed');
    expect(sent).toEqual([
      'extension-critical/extension-critical-settings-design.spec.ts › requires an X11 prompt\n',
    ]);
    expect(readProgress()).toBeNull();
  });
});
