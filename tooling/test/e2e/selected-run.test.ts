import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

import { afterEach, expect, it, vi } from 'vitest';
import {
  createTempRoot,
  importFresh,
  initGitRepo,
  runGit,
  withCwd,
  writeFile,
  writeJson,
} from '../../qa/test-support/test-helpers';
import {
  browserBuildEnvironment,
  prepareTestBuild,
  matchesProfileBuild,
  testArtifactDigest,
} from './test-build-proof.mjs';
import { casesDigest } from './bench/assignment.mjs';

const base = 'tooling/test/e2e/';
const editor = base + 'extension-critical/editor-compound-shapes.spec.ts';
const menu = base + 'extension-smoke/gallery-loading-menu.spec.ts';
const smoke = base + 'extension-smoke/extension-smoke.spec.ts';
const security = base + 'security/production-surface.spec.ts';
const player = base + 'tour-player/tour-player-chrome.spec.ts';
const toolbar = base + 'extension-critical/extension-critical-image-inspector-toolbar.spec.ts';
const portable = ['--case', toolbar, 'expanded image inspector toolbar fits at 1280x560'];
const local = ['--case', editor, 'suite › coexisting [one].*'];
const manifest = '.tmp/e2e-builds/test/manifest.json';
const ticket = 'SNIPTALE_QA_HOST_QUEUE_TICKET';
const inputs = [
  'apps/extension/src/example.test.ts',
  'apps/extension/build/plugin.ts',
  'apps/extension/public/resource.png',
  'packages/ui/theme.css',
  'tooling/test/harness/input.html',
  'tooling/build/shims/example.ts',
  'tooling/configs/ci/toolchain.lock.json',
  'node_modules/.package-lock.json',
  'node_modules/vite/dist/example.js',
  'package.json',
  'package-lock.json',
];

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function fixture() {
  const root = createTempRoot('named-cases-');
  for (const file of [
    ...inputs,
    'tsconfig.json',
    'packages/platform/package.json',
    'packages/runtime-contracts/package.json',
    'node_modules/@playwright/test/package.json',
    'node_modules/playwright/package.json',
    'node_modules/playwright-core/package.json',
    'playwright.config.ts',
    base + 'execution-reporter.mjs',
    base + 'bench/assignment.mjs',
    base + 'bench/windows.mjs',
    editor,
    menu,
    smoke,
    security,
    player,
    toolbar,
  ])
    writeFile(root, file, file.endsWith('.json') ? '{}' : 'export {};');
  initGitRepo(root);
  writeFile(root, '.gitignore', '.tmp/\nnode_modules/\n');
  runGit(root, 'add', '.gitignore');
  runGit(root, 'commit', '-m', 'fixture');
  vi.stubEnv('CI', undefined);
  vi.stubEnv('SNIPTALE_QA_BENCH', undefined);
  vi.stubEnv('npm_config_user_agent', 'npm/12.2.1');
  return root;
}

it('rebuilds changed test inputs or altered outputs and never lends them to a different profile', async () => {
  const root = fixture();
  const envFile = 'apps/extension/.env.test-e2e.local';
  writeFile(root, envFile, '{}');
  await withCwd(root, () => {
    let previous: unknown;
    let candidate = 'candidate';
    const checked = (duringBuild?: () => void) => {
      const build = vi.fn(() => {
        writeJson(root, manifest, { manifest_version: 3 });
        duringBuild?.();
      });
      const result = prepareTestBuild(
        {
          root,
          candidate,
          environment: browserBuildEnvironment(),
          testBuild: { producerRunId: 'original', readPrevious: () => previous },
        },
        build
      );
      previous = result?.capture();
      return build.mock.calls.length;
    };
    expect(
      checked(() =>
        fs.unlinkSync(writeFile(root, 'node_modules/vite/dist/generated.mjs', 'temporary'))
      )
    ).toBe(1);
    expect(checked()).toBe(0);
    expect(matchesProfileBuild(previous, candidate, browserBuildEnvironment(), 'security')).toBe(
      false
    );
    candidate = 'other';
    expect(checked()).toBe(1);
    vi.stubEnv('LANG', 'test-build-language');
    expect(checked()).toBe(1);
    for (const file of [...inputs, envFile]) {
      writeFile(root, file, '{ "changed":true }');
      expect(checked(), file).toBe(1);
    }
    fs.unlinkSync(path.join(root, manifest));
    expect(checked()).toBe(1);
    writeJson(root, manifest, { manifest_version: 3, substituted: true });
    expect(checked()).toBe(1);
    const foreign = writeFile(root, '.tmp/e2e-builds/test/stale.js', 'substituted');
    expect(checked()).toBe(1);
    fs.unlinkSync(foreign);
    expect(checked()).toBe(1);
    candidate = 'concurrent-install';
    expect(checked(() => writeFile(root, 'node_modules/vite/dist/installed.js', 'changed'))).toBe(
      1
    );
    expect(previous).toBeNull();
    expect(checked()).toBe(1);
    fs.symlinkSync(path.join(root, editor), foreign);
    expect(() => checked()).toThrow('Unsafe local E2E file');
  });
});

const mutationInstall = 'tooling/test/mutation/node_modules';

function captureTestBuild(root: string) {
  return prepareTestBuild(
    {
      root,
      candidate: 'candidate',
      environment: browserBuildEnvironment(),
      testBuild: { producerRunId: 'original', readPrevious: () => null },
    },
    () => writeJson(root, manifest, { manifest_version: 3 })
  )?.capture();
}

it('binds the installed mutation bin target and its contents to the browser build', async () => {
  const root = fixture();
  await withCwd(root, () => {
    const bin = path.join(root, mutationInstall, '.bin', 'example');
    fs.mkdirSync(path.dirname(bin), { recursive: true });
    const first = writeFile(root, mutationInstall + '/tool/first.js', 'original');
    writeFile(root, mutationInstall + '/tool/second.js', 'original');
    fs.symlinkSync('../tool/first.js', bin);
    const proof = captureTestBuild(root);
    const matches = () =>
      matchesProfileBuild(proof, 'candidate', browserBuildEnvironment(), 'test');
    expect(matches()).toBe(true);
    fs.writeFileSync(first, 'modified');
    expect(matches()).toBe(false);
    fs.writeFileSync(first, 'original');
    expect(matches()).toBe(true);
    fs.unlinkSync(bin);
    fs.symlinkSync('../tool/second.js', bin);
    expect(matches()).toBe(false);
  });
});

it('rejects foreign mutation bins and links in other source and artifact directories', async () => {
  const root = fixture();
  await withCwd(root, () => {
    writeFile(root, mutationInstall + '/tool/cli.js', 'cli');
    writeFile(root, 'tooling/test/mutation/outside.js', 'outside');
    writeFile(root, 'tooling/test/other/node_modules/tool/cli.js', 'foreign');
    for (const [file, destination] of [
      [mutationInstall + '/.bin/external', path.join(root, 'node_modules/vite/dist/example.js')],
      [mutationInstall + '/.bin/escape', '../../outside.js'],
      [mutationInstall + '/.bin/directory', '../tool'],
      [mutationInstall + '/tool/.bin/nested', '../cli.js'],
      ['tooling/test/other/node_modules/.bin/foreign', '../tool/cli.js'],
      ['apps/extension/src/.bin/source', '../example.test.ts'],
    ] as const) {
      const link = path.join(root, file);
      fs.mkdirSync(path.dirname(link), { recursive: true });
      fs.symlinkSync(destination, link);
      expect(captureTestBuild(root), file).toBeUndefined();
      fs.unlinkSync(link);
    }
    const output = path.join(root, path.dirname(manifest), mutationInstall, '.bin', 'injected');
    fs.mkdirSync(path.dirname(output), { recursive: true });
    writeFile(root, path.dirname(manifest) + '/' + mutationInstall + '/tool/cli.js', 'injected');
    fs.symlinkSync('../tool/cli.js', output);
    expect(() => testArtifactDigest(root)).toThrow('Unsafe local E2E file');
  });
});

type Options = { cwd: string; env: Record<string, string> };
function listed(line: string) {
  const [relative, ...parts] = line.split(' › ');
  const file = base + relative;
  const digest = createHash('sha256').update(line).digest('hex');
  return {
    file,
    title: parts.join(' › '),
    expected: 'passed',
    portable: file === toolbar,
    id: digest.slice(0, 20) + '-' + digest.slice(20, 40),
  };
}

// Exercise the actual command, local locks, assignment, archive and sealed results.
// Only the scheduler, formatting, browser binaries and process/transport boundaries are fixtures.
async function commands(root: string) {
  const { runSelectedCommand } = await importFresh<typeof import('./selected-run.mjs')>(
    './selected-run.mjs',
    import.meta.url
  );
  const runners = await import('../../qa/runtime/process/shared-process.mjs');
  const formatting = await import('../../qa/guards/quality/verify-oxfmt.mjs');
  const host = await import('../../qa/runtime/locking/host-queue.mjs');
  const transport = await import('./bench/transport.mjs');
  const proof = await import('./bench/proof.mjs');
  const diff = await import('../../qa/runtime/scope/current-diff.helpers.mjs');
  const { createScopedQaContext } = await import('../../qa/composition/scope/qa-scope.mjs');
  const { selectedBrowserAdmission } = await import('./selected-proof.mjs');
  const scope = { targetFiles: [editor], existingTargetFiles: [editor] };
  vi.spyOn(diff, 'collectCurrentDiffContext').mockImplementation(vi.fn(() => scope));
  const admission = () => selectedBrowserAdmission(createScopedQaContext(scope));
  const release = vi.fn();
  const slot = vi
    .spyOn(host, 'acquireHostQaSlot')
    .mockResolvedValue({ ticketName: 'owned-job', release });
  const format = vi.spyOn(formatting, 'runFormatterWrite').mockImplementation(vi.fn());
  const runtime = vi
    .spyOn(proof, 'localRuntime')
    .mockImplementation((profile = 'test') => 'runtime-' + profile);
  const identity = vi.spyOn(transport, 'benchIdentity');
  const lab = {
    pin: 'pinned',
    platform: 'win32-x64-19045',
    node: 'node',
    playwright: '1.66.1',
    chromium: '1260',
  };
  const reply = { nonce: 'accepted', durationMs: 1, uploadStarted: 10, uploaded: 12, received: 15 };
  const remote = vi.spyOn(transport, 'runOnBench').mockResolvedValue(reply);
  const build = vi.fn((args: string[], _options: Options) => {
    const dir = '.tmp/e2e-builds/' + (args[1].split(':')[3] ?? 'test');
    const fresh = writeJson(root, dir + '/fresh.json', { manifest_version: 3 });
    fs.renameSync(fresh, path.join(root, dir, 'manifest.json'));
    return { status: 0 };
  });
  const executed: string[] = [];
  const onRun = vi.fn((_file: string, _report: string) => ({ status: 0 }));
  const cli = vi.fn((_command: string, args: string[], { env }: Options) => {
    const list = args.find((arg) => arg.startsWith('--test-list='))!.slice('--test-list='.length);
    const rows = fs.readFileSync(list, 'utf8').trimEnd().split('\n').map(listed);
    const report = env.SNIPTALE_BROWSER_EXECUTION_REPORT;
    if (args.includes('--list')) {
      expect(env.SNIPTALE_BROWSER_CASES).toBe('list');
      fs.writeFileSync(report, JSON.stringify(rows));
      return { status: 0 };
    }
    expect(rows).toHaveLength(1);
    const [{ file, title }] = rows;
    const cases = casesDigest(rows);
    expect(env.SNIPTALE_BROWSER_CASES).toBe(cases);
    executed.push(title);
    fs.writeFileSync(report, JSON.stringify({ cases, files: [file] }));
    return onRun(file, report);
  });
  vi.spyOn(runners, 'runCommand').mockImplementation(cli);
  vi.spyOn(runners, 'runNpm').mockImplementation(build);
  return {
    run: runSelectedCommand,
    admission,
    release,
    slot,
    format,
    build,
    cli,
    onRun,
    executed,
    identity,
    lab,
    remote,
    reply,
    runtime,
  };
}

async function usingCommands(check: (c: Awaited<ReturnType<typeof commands>>) => Promise<void>) {
  const root = fixture();
  await withCwd(root, async () => check(await commands(root)));
}

it('propagates the local slot to exact calls, isolates secrets and retries only a failed case', async () => {
  await usingCommands(
    async ({ run, admission, release, slot, format, build, cli, onRun, executed }) => {
      vi.stubEnv(ticket, 'previous');
      vi.stubEnv('SNIPTALE_SAMPLE_CREDENTIAL', 'private-fixture');
      vi.stubEnv('NODE_OPTIONS', '--no-warnings');
      const request = [...local, '--case', editor, 'second'];
      onRun.mockReturnValueOnce({ status: 1 });
      await expect(run(request)).rejects.toThrow('Command did not complete successfully');
      expect(process.env[ticket]).toBe('previous');
      expect(release).toHaveBeenCalledOnce();
      expect(admission()?.step.status).toBe('failed');
      expect(admission()?.evidence?.cases.map(({ title }: { title: string }) => title)).toEqual([
        'second',
      ]);
      await run(request);
      expect(executed).toEqual([local[2], 'second', local[2]]);
      expect(admission()?.evidence?.cases).toHaveLength(2);
      await run(request);
      expect(cli).toHaveBeenCalledTimes(5);
      expect(build).toHaveBeenCalledOnce();
      expect(slot).toHaveBeenCalledTimes(3);
      expect(release).toHaveBeenCalledTimes(3);
      expect(format).toHaveBeenCalledTimes(3);
      expect(process.env[ticket]).toBe('previous');
      expect(browserBuildEnvironment()).not.toHaveProperty(ticket);
      for (const [, args] of cli.mock.calls) {
        expect(args).toEqual(
          expect.arrayContaining(['--workers=1', '--retries=0', '--forbid-only'])
        );
        const filter =
          /(?:^|\/)tooling\/test\/e2e\/extension-critical\/editor-compound-shapes\.spec\.ts$/u;
        expect(args.filter((arg) => arg.endsWith('$'))).toEqual([
          filter.source.replaceAll('\\/', '/'),
        ]);
        expect(
          [
            editor,
            menu,
            editor + '.ts',
            'prefix' + editor,
            editor.replace('.spec.', 'XspecX'),
          ].filter((file) => filter.test(file))
        ).toEqual([editor]);
      }
      for (const { env } of [build.mock.calls[0][1], ...cli.mock.calls.map((call) => call[2])]) {
        expect(env[ticket]).toBe('owned-job');
        expect(env.SNIPTALE_SAMPLE_CREDENTIAL).toBeNull();
        expect(env.NODE_OPTIONS).toBeNull();
        expect(env.HOME).not.toBe(process.env.HOME);
      }
    }
  );
});

it('shares a single test build and binds security, smoke and player to their own artifacts', async () => {
  await usingCommands(async ({ run, admission, build, executed }) => {
    const args = [
      ...local,
      '--case',
      menu,
      'gallery',
      '--case',
      smoke,
      'smoke',
      '--case',
      security,
      'security',
      '--case',
      player,
      'player',
    ];
    await run(args);
    expect(build.mock.calls.map(([args]) => args[1])).toEqual([
      'qa:e2e:build',
      'qa:e2e:build:release',
      'qa:e2e:build:security',
    ]);
    expect(executed).toEqual([local[2], 'gallery', 'smoke', 'security', 'player']);
    const credited = () =>
      admission()?.evidence?.cases.map(({ profile }: { profile: string }) => profile);
    expect(credited()).toEqual(['test', 'test', 'smoke', 'security', 'player']);
    for (const variant of ['security', 'release']) {
      const file = '.tmp/e2e-builds/' + variant + '/manifest.json';
      const original = fs.readFileSync(file);
      fs.writeFileSync(file, 'changed');
      expect(credited()).toEqual(['test', 'test', 'smoke', 'player']);
      fs.writeFileSync(file, original);
    }
    fs.unlinkSync(manifest);
    expect(credited()).toEqual(['security', 'player']);
  });
});

it('refuses outside profiles, spec aliases, missing, stale or substituted builds before execution', async () => {
  await usingCommands(async ({ run, build, cli, executed }) => {
    for (const name of ['providers/s3/upload', 'live/chat', 'preview-performance', 'other/unknown'])
      await expect(run([...local, '--case', base + name + '.spec.ts', 'external'])).rejects.toThrow(
        name === 'preview-performance' ? 'Expected [' : 'Unsupported'
      );
    fs.renameSync(editor, editor + '.real');
    fs.symlinkSync(path.resolve(editor + '.real'), editor);
    await expect(run(local)).rejects.toThrow();
    expect(cli).not.toHaveBeenCalled();
    fs.unlinkSync(editor);
    fs.renameSync(editor + '.real', editor);
    build.mockReturnValue({ status: 0 });
    await expect(run(local)).rejects.toThrow();
    writeJson(process.cwd(), manifest, { manifest_version: 3 });
    await expect(run(local)).rejects.toThrow('stale E2E artifact');
    fs.unlinkSync(manifest);
    fs.symlinkSync(path.resolve(editor), manifest);
    await expect(run(local)).rejects.toThrow();
    expect(build).toHaveBeenCalledTimes(2);
    expect(executed).toEqual([]);
  });
});

it('retains a verified request when its build or browser fails before execution', async () => {
  await usingCommands(async ({ run, build, executed, admission, runtime }) => {
    const other = ['--case', player, 'independent'];
    const request = [...local, ...other];
    build.mockReturnValueOnce({ status: 1 });
    await expect(run(request)).rejects.toThrow('qa:e2e:build');
    expect(executed).toEqual(['independent']);
    await run(other);
    expect(admission()?.step.status).toBe('failed');
    expect(admission()?.step.stderr).toContain(local[2]);
    expect(admission()?.evidence?.cases).toEqual([expect.objectContaining({ file: player })]);

    runtime.mockImplementationOnce(() => {
      throw new Error('Missing local runtime');
    });
    await expect(run(local)).rejects.toThrow('Missing local runtime');
    expect(admission()?.step.status).toBe('failed');
    expect(admission()?.step.stderr).toContain(local[2]);
    await run(request);
    expect(executed).toEqual(['independent', local[2]]);
    expect(admission()?.evidence?.cases).toHaveLength(2);
    expect(admission()?.step.status).toBe('skipped');
  });
});

it('records failed build binding before any browser starts and clears it on a verified retry', async () => {
  await usingCommands(async ({ run, build, executed, admission }) => {
    const original = build.getMockImplementation()!;
    build.mockImplementationOnce((args, options) => {
      const result = original(args, options);
      writeFile(process.cwd(), 'node_modules/vite/dist/installed.js', 'changed');
      return result;
    });
    await expect(run(local)).rejects.toThrow('Cannot bind explicit browser cases');
    expect(executed).toEqual([]);
    expect(admission()?.step.status).toBe('failed');
    expect(admission()?.step.stderr).toContain(local[2]);
    await run(local);
    expect(admission()?.evidence?.cases).toHaveLength(1);
  });
});

it.runIf(process.platform === 'linux')(
  'rejects a changed pinned adapter before crediting a prepared result',
  async () => {
    await usingCommands(async ({ run, remote, reply, admission }) => {
      const lab = createTempRoot('isolated-bench-');
      for (const name of ['known_hosts', 'run.sh', 'send', 'runner.lock'])
        writeFile(lab, name, 'local');
      vi.stubEnv('SNIPTALE_QA_BENCH', lab);
      vi.stubEnv(
        'SNIPTALE_QA_BENCH_PIN',
        createHash('sha256').update('locallocallocal').digest('hex')
      );
      const { readProgress } = await import('./bench/proof.mjs');
      const send = ['--send-bench', ...portable];
      await run(['--prepare-bench', ...portable]);
      remote.mockImplementationOnce(async () => {
        writeFile(lab, 'send', 'changed while running');
        return reply;
      });
      await expect(run(send)).rejects.toThrow('Changed bench transport');
      writeFile(lab, 'send', 'local');
      expect(readProgress()?.completed.portable).toBeUndefined();
      expect(admission()?.step.consoleOutput).toContain('failed test');
      expect(admission()?.evidence).toBeUndefined();
      const previous = process.env['LANG'];
      remote.mockImplementationOnce(async () => {
        vi.stubEnv('LANG', 'different-build-environment');
        return reply;
      });
      await expect(run(send)).rejects.toThrow('Browser inputs changed');
      vi.stubEnv('LANG', previous);
      expect(readProgress()?.completed.portable).toBeUndefined();
      expect(admission()?.step.consoleOutput).toContain('failed test');
      await run(send);
      expect(remote).toHaveBeenCalledTimes(3);
      expect(admission()?.evidence?.cases).toHaveLength(1);
    });
  }
);

it('continues independent variants after failure and stops on a global cancellation', async () => {
  await usingCommands(async ({ run, build, onRun, executed, admission, release }) => {
    const request = [...local, '--case', player, 'view', '--case', security, 'security'];
    build.mockReturnValueOnce({ status: 1 });
    onRun.mockImplementationOnce(() => {
      throw new Error('Browser unavailable');
    });
    await expect(run(request)).rejects.toThrow(/qa:e2e:build[\s\S]+Browser unavailable/u);
    expect(executed).toEqual(['view', 'security']);
    expect(admission()?.evidence?.cases.map(({ profile }: { profile: string }) => profile)).toEqual(
      ['security']
    );
    onRun.mockImplementationOnce(() => {
      throw Object.assign(new Error('cancelled'), { name: 'AbortError' });
    });
    await expect(run(request)).rejects.toThrow('cancelled');
    expect(executed).toEqual(['view', 'security', local[2]]);
    expect(release).toHaveBeenCalledTimes(2);
    expect(admission()?.step.status).toBe('failed');
  });
});

it('requires terminal evidence and unchanged runtime, build and source even after a zero exit', async () => {
  await usingCommands(async ({ run, onRun, runtime, admission }) => {
    for (const report of [
      null,
      [],
      { files: [editor], cases: 'other' },
      { files: [editor, editor] },
    ]) {
      onRun.mockImplementationOnce((_file, target) => {
        if (report) fs.writeFileSync(target, JSON.stringify(report));
        else fs.unlinkSync(target);
        return { status: 0 };
      });
      await expect(run(local)).rejects.toThrow('Playwright execution');
    }
    for (const change of [
      () => runtime.mockReturnValue('different'),
      () => fs.writeFileSync(manifest, 'changed'),
      () => fs.appendFileSync(editor, '// changed'),
    ]) {
      onRun.mockImplementationOnce(() => {
        change();
        return { status: 0 };
      });
      await expect(run(local)).rejects.toThrow(/inputs changed/iu);
      expect(admission()?.evidence).toBeUndefined();
    }
  });
});

it.runIf(process.platform === 'linux')(
  'keeps the Windows result when the assigned Linux case fails and rejects drift',
  async () => {
    await usingCommands(
      async ({ run, admission, identity, lab, remote, onRun, executed, reply }) => {
        identity.mockReturnValue(lab);
        onRun.mockReturnValueOnce({ status: 1 });
        await expect(run([...portable, ...local])).rejects.toThrow();
        expect(admission()?.evidence?.cases).toEqual([
          expect.objectContaining({ platform: 'win32', file: toolbar }),
        ]);
        await run([...portable, ...local]);
        expect(remote).toHaveBeenCalledOnce();
        expect(executed).toEqual([local[2], local[2]]);
        remote.mockImplementationOnce(async () => {
          identity.mockReturnValue(null);
          return reply;
        });
        await expect(
          run(['--case', toolbar, portable[2].replace('1280x560', '1920x900')])
        ).rejects.toThrow('inputs changed');
        const { readProgress } = await import('./bench/proof.mjs');
        expect(readProgress()?.completed.portable).toBeUndefined();
        expect(admission()?.step.status).toBe('failed');
      }
    );
  }
);

it.runIf(process.platform === 'linux')(
  'only sends the exact prepared case and records pending before dispatch, including on drift',
  async () => {
    await usingCommands(async ({ run, admission, identity, lab, remote, reply, format, slot }) => {
      identity.mockReturnValue(lab);
      const send = ['--send-bench', ...portable];
      await run(['--prepare-bench', ...portable]);
      expect(admission()).toBeNull();
      await expect(run([...send.slice(0, 3), 'other'])).rejects.toThrow(
        'No matching prepared case'
      );
      const { sendPrepared } = await import('./bench/dispatch.mjs');
      const { readProgress } = await import('./bench/proof.mjs');
      const before = vi.fn();
      const binding = readProgress()?.binding;
      await expect(
        sendPrepared(
          {
            home: createTempRoot('unrelated-selection-'),
            selection: [],
            environment: browserBuildEnvironment(),
          },
          { specs: binding.files },
          lab,
          () => binding.candidate,
          before
        )
      ).rejects.toThrow('No matching prepared');
      expect(before).not.toHaveBeenCalled();
      expect(remote).not.toHaveBeenCalled();
      remote.mockImplementationOnce(async () => {
        expect(admission()?.step.consoleOutput).toContain('pending test');
        fs.writeFileSync(manifest, 'changed');
        return reply;
      });
      await expect(run(send)).rejects.toThrow('No matching prepared');
      expect(admission()?.step.stderr).toContain(portable[2]);
      expect(slot).not.toHaveBeenCalled();
      expect(format).toHaveBeenCalledOnce();
      await run(['--prepare-bench', ...portable]);
      await run(send);
      await run(send);
      expect(remote).toHaveBeenCalledTimes(2);
      expect(admission()?.evidence?.cases[0]).toMatchObject({
        platform: 'win32',
        title: portable[2],
      });
    });
  }
);
