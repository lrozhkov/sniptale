import { createHash } from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { expect, it, vi } from 'vitest';
import {
  createTempRoot,
  initGitRepo,
  importFresh,
  runGit,
  withCwd,
  writeFile,
} from '../../qa/test-support/test-helpers';
import { caseKey, openSelection, selectedBrowserAdmission } from './selected-proof.mjs';
import { browserBuildEnvironment, prepareTestBuild } from './test-build-proof.mjs';
import { benchIdentity } from './bench/transport.mjs';
import { localRuntime } from './bench/proof.mjs';
import { matchCases, parseSelection } from './selected-run.mjs';
import { caseInventory } from './bench/assignment.mjs';

const file =
  'tooling/test/e2e/extension-critical/extension-critical-image-inspector-toolbar.spec.ts';
const first = { file, title: 'expanded image inspector toolbar fits at 1280x560', profile: 'test' };
const second = { ...first, title: 'expanded image inspector toolbar fits at 1920x900' };
const id = 'a'.repeat(20) + '-' + 'b'.repeat(20);
const row = { ...first, id, expected: 'passed' };

it('admits only named leaves, never a path, wildcard, describe prefix or duplicate', () => {
  const args = ['--case', file, first.title];
  expect(parseSelection(args)).toEqual({ mode: 'run', selection: [first] });
  expect(parseSelection([...args, '--case', file, second.title]).selection).toEqual([
    first,
    second,
  ]);
  for (const bad of [
    [],
    [file],
    [first.title],
    ['--case', file],
    ['--case', file, ''],
    [...args, ...args],
    ['--case', file, first.title + '\n' + second.title],
    ['--case', path.dirname(file), 'test'],
    ['--case', file.replace('extension-critical/', '../'), 'test'],
    ['--case', 'tooling/test/e2e/live/upload.spec.ts', 'test'],
    ['--prepare-bench'],
    ['--send-bench', ...args, '--case', file, second.title],
  ]) {
    expect(() => parseSelection(bad)).toThrow();
  }
  expect(matchCases([first], [row])).toEqual([row]);
  for (const rows of [
    [],
    [row, row],
    [{ ...row, title: 'nested › ' + row.title }],
    [{ ...row, expected: 'skipped' }],
    [{ ...row, id: 'bad' }],
  ]) {
    expect(() => matchCases([first], rows)).toThrow();
  }
  const expanded = Array.from({ length: 147 }, (_, n) => ({ ...row, title: 'group › ' + n }));
  expect(() => matchCases([{ ...first, title: 'group' }], expanded)).toThrow();
  expect(() => matchCases([{ ...first, title: '.*' }], [row])).toThrow();
  const nested = caseInventory([
    {
      id,
      title: 'leaf',
      expectedStatus: 'passed',
      tags: [],
      parent: {
        type: 'describe',
        title: 'group',
        parent: { type: 'file', location: { file: path.resolve(file) } },
      },
    },
  ]);
  expect(matchCases([{ ...first, title: 'group › leaf' }], nested)).toHaveLength(1);
});

it.runIf(process.platform === 'linux')(
  'retains failed siblings, rechecks built bytes and identity and rejects an edited success',
  async ({ onTestFinished }) => {
    onTestFinished(() => vi.unstubAllEnvs());
    const root = createTempRoot('named-state-');
    const lab = createTempRoot('external-profile-');
    const browsers = createTempRoot('local-browser-');
    const manifest = '.tmp/e2e-builds/test/manifest.json';
    initGitRepo(root);
    writeFile(root, 'README.md', 'fixture');
    runGit(root, 'add', 'README.md');
    runGit(root, 'commit', '-m', 'fixture');
    for (const name of [
      file,
      'apps/extension/src/example.ts',
      'packages/ui/theme.css',
      'tooling/build/example.ts',
      'node_modules/.package-lock.json',
      'package-lock.json',
      'package.json',
    ])
      writeFile(root, name, '{}');
    for (const name of ['known_hosts', 'run.sh', 'send', 'runner.lock'])
      writeFile(lab, name, 'test');
    const chrome = 'chromium-1260/chrome-linux64/chrome';
    const node = writeFile(browsers, 'node', 'fixture-node');
    const open = fs.openSync;
    // Keep the real binary hashing and admission path without reading gigabytes of Node per case.
    const handles = vi
      .spyOn(fs, 'openSync')
      .mockImplementation((file, flags, mode) =>
        open(file === process.execPath ? node : file, flags, mode)
      );
    onTestFinished(() => handles.mockRestore());
    writeFile(browsers, chrome, 'approved');
    vi.stubEnv('CI', undefined);
    vi.stubEnv('npm_config_user_agent', 'npm/12.2.1');
    vi.stubEnv('PLAYWRIGHT_BROWSERS_PATH', browsers);
    vi.stubEnv('SNIPTALE_QA_BENCH', lab);
    vi.stubEnv('SNIPTALE_QA_BENCH_PIN', createHash('sha256').update('testtesttest').digest('hex'));
    const shell =
      'chromium_headless_shell-1260/chrome-headless-shell-linux64/chrome-headless-shell';
    writeFile(browsers, shell, 'headless');
    const headed = localRuntime('test');
    const headless = localRuntime('smoke');
    expect(localRuntime('player')).toBe(headless);
    expect(headless).not.toBe(headed);
    writeFile(browsers, shell, 'other');
    expect(localRuntime('smoke')).not.toBe(headless);
    expect(localRuntime('test')).toBe(headed);
    await withCwd(root, async () => {
      const { persistCheckpointResult } = await importFresh<
        typeof import('../../qa/composition/checkpoint/checkpoint-result.helpers.mjs')
      >('../../qa/composition/checkpoint/checkpoint-result.helpers.mjs', import.meta.url);
      const { assertFreshCheckpointState, readCheckpointState } =
        await import('../../qa/composition/checkpoint/verify-checkpoint.state.helpers.mjs');
      const candidate = 'partition-1';
      const context = { allFingerprint: candidate, targetFiles: [file], fingerprint: 'product' };
      const producerRunId = 'split';
      const build = prepareTestBuild(
        {
          root,
          candidate,
          environment: browserBuildEnvironment(),
          testBuild: { producerRunId, readPrevious: () => null },
        },
        () => writeFile(root, manifest, '{"manifest_version":3}')
      )?.capture();
      expect(build).toBeTruthy();
      const record = {
        ...first,
        id,
        build,
        identity: benchIdentity(),
        runtime: localRuntime(),
        producerRunId,
        platform: 'win32',
        status: 'passed',
      };
      const admission = () => selectedBrowserAdmission(context);
      const fresh = () => assertFreshCheckpointState(context, 'qa:closeout');
      const denied = () => expect(fresh).toThrow('explicit browser results changed or failed');
      const persist = () =>
        persistCheckpointResult(
          {
            context,
            executionMode: 'harness-only',
            steps: [
              { label: 'Format', status: 'ok' },
              { label: 'Harness QA', status: 'ok' },
            ],
            readyForBuild: true,
            skipped: false,
          },
          { producerRunId }
        );
      expect(admission()).toBeNull();
      openSelection(context).save([{ ...record, status: 'failed' }]);
      openSelection(context).save([{ ...record, ...second, id: id.replaceAll('b', 'c') }]);
      const partial = persist();
      expect(partial.readyForBuild).toBe(false);
      expect(partial.steps.at(-1)).toMatchObject({
        status: 'failed',
        stderr: expect.stringContaining(first.title),
      });
      expect(readCheckpointState()?.success).toBe(false);
      expect(admission()?.evidence?.cases.map((entry: { title: string }) => entry.title)).toEqual([
        second.title,
      ]);
      const ledger = openSelection(context);
      expect(
        [first, second].filter((item) => !ledger.valid(ledger.entries[caseKey(item)]))
      ).toEqual([first]);
      ledger.save([{ ...record, status: 'pending' }]);
      expect(admission()?.step.status).toBe('failed');
      ledger.save([record]);
      expect(persist().readyForBuild).toBe(true);
      expect(readCheckpointState()).toEqual(
        expect.objectContaining({ success: true, selectedBrowser: admission()?.evidence })
      );
      expect(admission()?.evidence?.cases).toHaveLength(2);
      expect(fresh).not.toThrow();
      for (const status of ['pending', 'failed']) {
        ledger.save([{ ...record, status }]);
        denied();
      }
      ledger.save([record]);
      expect(fresh).not.toThrow();
      expect(selectedBrowserAdmission({ ...context, allFingerprint: 'other' })).toBeNull();
      vi.stubEnv('SNIPTALE_QA_BENCH', undefined);
      expect(admission()?.evidence).toBeUndefined();
      denied();
      vi.stubEnv('SNIPTALE_QA_BENCH', lab);
      writeFile(browsers, chrome, 'changed');
      expect(admission()?.evidence).toBeUndefined();
      denied();
      writeFile(browsers, chrome, 'approved');
      writeFile(root, manifest, 'changed');
      expect(admission()?.evidence).toBeUndefined();
      denied();
      writeFile(root, manifest, '{"manifest_version":3}');
      expect(admission()?.evidence?.cases).toHaveLength(2);
      const proof = path.join(root, '.tmp/qa/selected-browser', ledger.snapshot + '.json');
      const bytes = fs.readFileSync(proof, 'utf8');
      fs.unlinkSync(proof);
      denied();
      fs.writeFileSync(proof, bytes.replace(first.title, 'forged'));
      denied();
      expect(persist().readyForBuild).toBe(false);
      expect(admission()?.step.status).toBe('failed');
    });
  }
);
