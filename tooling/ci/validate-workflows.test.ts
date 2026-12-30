import { expect, it, vi } from 'vitest';

import { discoverWorkflowFiles, validateWorkflows } from './validate-workflows.mjs';

const clean = { status: 0, stdout: '[]', stderr: '' };
const finding = (filepath = 'tooling/ci/fixtures/actionlint/invalid.yml', line = 10) => ({
  status: 1,
  stderr: '',
  stdout: JSON.stringify([
    { filepath, line, column: 9, kind: 'syntax-check', message: 'invalid step' },
  ]),
});
const format = ['-format', '{{json .}}'];

it('discovers every current workflow without a manually maintained file list', () => {
  expect(discoverWorkflowFiles()).toEqual([
    '.github/workflows/_additional-reports.yml',
    '.github/workflows/_canonical-proof.yml',
    '.github/workflows/pr.yml',
    '.github/workflows/prepare-version.yml',
    '.github/workflows/provenance-finalize.yml',
    '.github/workflows/provenance.yml',
    '.github/workflows/release.yml',
    '.github/workflows/selectel-maintenance.yml',
    '.github/workflows/selectel-smoke.yml',
  ]);
});

it('proves the native analyzer contract before checking the repository workflows', () => {
  const run = vi
    .fn()
    .mockReturnValueOnce(clean)
    .mockReturnValueOnce(finding())
    .mockReturnValueOnce(clean);

  expect(validateWorkflows({ actionlint: '/locked/actionlint', run })).toEqual(
    discoverWorkflowFiles()
  );
  expect(run).toHaveBeenNthCalledWith(
    1,
    '/locked/actionlint',
    [...format, expect.stringMatching(/fixtures\/actionlint\/valid\.yml$/u)],
    expect.objectContaining({ cwd: process.cwd() })
  );
  expect(run).toHaveBeenNthCalledWith(
    2,
    '/locked/actionlint',
    [...format, expect.stringMatching(/fixtures\/actionlint\/invalid\.yml$/u)],
    expect.objectContaining({ cwd: process.cwd() })
  );
  expect(run.mock.calls[2]?.[1]).toEqual([...format, ...discoverWorkflowFiles()]);
});

it('fails closed when the invalid smell fixture becomes accepted', () => {
  const run = vi.fn().mockReturnValueOnce(clean).mockReturnValueOnce(clean);
  expect(() => validateWorkflows({ run })).toThrow(/accepted its invalid workflow fixture/u);
});

it('fails closed when a real workflow is invalid', () => {
  const run = vi
    .fn()
    .mockReturnValueOnce(clean)
    .mockReturnValueOnce(finding())
    .mockReturnValueOnce(finding('.github/workflows/pr.yml', 1));
  expect(() => validateWorkflows({ run })).toThrow(
    /repository workflows[\s\S]*pr.yml":1:9 \[syntax-check\]/u
  );
});

it('rejects a crashed negative control before inspecting repository workflows', () => {
  const run = vi
    .fn()
    .mockReturnValueOnce({ status: 0, stdout: '[]' })
    .mockReturnValueOnce({ status: null, signal: 'SIGKILL', stdout: '' })
    .mockReturnValueOnce({ status: 0, stdout: '[]' });
  expect(() => validateWorkflows({ run })).toThrow(/invalid workflow fixture/u);
  expect(run).toHaveBeenCalledTimes(2);
});

it('does not classify a tool failure or foreign report as a workflow rejection', () => {
  for (const issue of [
    { status: 2, stdout: '[]' },
    { status: 1, stdout: 'not JSON' },
    { status: 1, stdout: '[]' },
    finding('foreign.yml'),
    finding(undefined, 9),
  ]) {
    const run = vi.fn().mockReturnValueOnce(clean).mockReturnValueOnce(issue);
    expect(() => validateWorkflows({ run })).toThrow(/invalid workflow fixture/u);
    expect(run).toHaveBeenCalledTimes(2);
  }
  const run = vi
    .fn()
    .mockReturnValueOnce(clean)
    .mockReturnValueOnce(finding())
    .mockReturnValueOnce(finding('foreign.yml'));
  expect(() => validateWorkflows({ run })).toThrow(
    /Unusable actionlint result for repository workflows/u
  );
});
