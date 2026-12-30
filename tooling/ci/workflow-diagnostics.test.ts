import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, expect, it, vi } from 'vitest';

import { createTempRoot, writeFile } from '../qa/test-support/test-helpers';
import { createTrustedPhaseCommands } from './container-command.mjs';
import { parseTrustedPhaseReceipt } from './trusted-phase-receipt.mjs';
import {
  FINDINGS_EXIT,
  FINDINGS_MARKER,
  reportWorkflowDiagnostics,
} from './workflow-diagnostics.mjs';

const result = { status: FINDINGS_EXIT, stdout: FINDINGS_MARKER };
const phases = ['install', 'verify-project-toolchain'].map((id) => ({ id, status: 'passed' }));
let root: string;
beforeEach(() => {
  root = createTempRoot('workflow-errors-');
  for (const name of ['canvas', 'mediabunny'])
    writeFile(root, 'node_modules/' + name + '/test.txt', 'original');
  writeFile(root, '.git/config', 'private');
  writeFile(root, '.env', 'private');
  fs.mkdirSync(path.join(root, '.tmp'), { recursive: true });
});

it('keeps diagnostic commands isolated and outside a failed trusted phase receipt', () => {
  const commands = createTrustedPhaseCommands('proof');
  const index = commands.findIndex(([id]) => id === 'validate-workflows');
  const records = commands.map(([id, name, args], i) => ({
    id,
    command: i > index ? null : [name, ...args].join(' '),
    status: i < index ? 'passed' : i === index ? 'failed' : 'blocked',
  }));
  const report = vi.fn();
  const spawn = vi.fn((_executable: string, args: string[]) => ({
    status: args.includes('--project') || args.includes('--suite') ? 1 : 0,
  }));
  reportWorkflowDiagnostics({
    root,
    phases: records.slice(0, index),
    result,
    report,
    spawn,
    image: 'pinned',
    dockerArgs: [
      'run',
      '--rm',
      '--cap-drop=ALL',
      '--env',
      'TOKEN=private',
      '--volume',
      'other:/opt/sniptale-unit-proof.json:ro',
    ],
  });
  const errors = report.mock.calls
    .filter(([, status]) => status === 'failed')
    .map(([label]) => label);
  expect(errors).toEqual(['tsconfig.json', 'tsconfig.node.json', 'harness tests', 'product tests']);
  for (const [command, args] of spawn.mock.calls) {
    expect(command).toBe('docker');
    expect(args).toEqual(
      expect.arrayContaining([
        '--cap-drop=ALL',
        '--network=none',
        '--read-only',
        root + '/node_modules:/workspace/node_modules:ro',
        '--entrypoint=/usr/local/bin/node',
      ])
    );
    expect(args.join(' ')).not.toMatch(
      /\bTOKEN\b|private|proof\.json|wrapper\.mjs|seal-lane|\.yml|\.git\/|\.env/u
    );
  }
  expect(
    parseTrustedPhaseReceipt({
      lane: 'proof',
      status: FINDINGS_EXIT,
      startedAtMs: 1,
      phases: records,
    }).status
  ).toBe(FINDINGS_EXIT);
  expect(records.slice(index + 1).every((phase) => phase.status === 'blocked')).toBe(true);
});

it('refuses validation crashes, a spoofed code and missing toolchain before diagnostic setup', () => {
  const spawn = vi.fn();
  const report = vi.fn();
  const args = { result, phases, root, spawn, report, npm: '/trusted/npm' };
  for (const failure of [
    { ...result, status: 1 },
    { ...result, stdout: '' },
    { ...result, signal: 'SIGTERM' },
    { ...result, error: new Error('spawn') },
    { ...result, status: null },
  ]) {
    reportWorkflowDiagnostics({ ...args, result: failure });
  }
  reportWorkflowDiagnostics({ ...args, phases: phases.slice(0, 1) });
  reportWorkflowDiagnostics({ ...args, phases: [phases[0], { ...phases[1], status: 'failed' }] });
  expect(spawn).not.toHaveBeenCalled();
});

it.skipIf(process.platform !== 'linux')(
  'keeps local type and lint failures when canvas is unavailable and stops at cancellation',
  () => {
    const report = vi.fn();
    const spawn = vi.fn((_command: string, args: string[]) => ({
      status: args.at(-1) === 'tooling/ci/mediabunny/normalize.mjs' ? 0 : 1,
    }));
    const options = { root, result, phases, report, spawn, npm: '/trusted/npm' };
    reportWorkflowDiagnostics(options);
    expect(report).toHaveBeenCalledWith('Oxlint', 'failed');
    expect(report).toHaveBeenCalledWith('tsconfig.node.json', 'failed');
    expect(report).toHaveBeenCalledWith('Vitest', 'blocked by missing canvas');
    for (const [command, args] of spawn.mock.calls) {
      expect(command).toBe('/usr/bin/bwrap');
      expect(args).toEqual(
        expect.arrayContaining([
          '--unshare-all',
          '--ro-bind',
          path.join(root, 'node_modules'),
          '--remount-ro',
          '--clearenv',
          '/workspace/.tmp',
        ])
      );
      expect(args.join(' ')).not.toMatch(
        /\bTOKEN\b|\.git\/|\.env|proof\.json|verify-unit-tests|\.yml/u
      );
    }
    spawn.mockReset().mockReturnValueOnce({ status: 0 }).mockReturnValueOnce({ status: 137 });
    reportWorkflowDiagnostics(options);
    expect(spawn).toHaveBeenCalledTimes(2);
    expect(fs.readFileSync(path.join(root, 'node_modules/canvas/test.txt'), 'utf8')).toBe(
      'original'
    );
  }
);
