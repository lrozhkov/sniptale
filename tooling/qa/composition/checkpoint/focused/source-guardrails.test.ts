import { afterEach, expect, it, vi } from 'vitest';

import * as syntax from '../../../audits/ast-grep/unified-ast-grep.mjs';
import { loadBaseline } from '../../../policy/baselines/shared-baseline.mjs';
import { DIAGNOSTIC_GUARDRAIL_LABELS } from '../../catalog/contract.mjs';
import { runFocusedCodeSteps } from './source-guardrails.mjs';

const files = ['packages/foundation/src/utils/export-timestamp.ts'];
const run = (_label: string, check: () => Promise<unknown>) => check();

afterEach(() => {
  vi.restoreAllMocks();
});

it('shares a single private syntax receipt and preserves the normal focused checks', async () => {
  const scan = vi.spyOn(syntax, 'runUnifiedAstGrepReceipt').mockReturnValue({
    version: 2,
    skipped: true,
    files: [],
    violations: [],
  });
  const baseline = loadBaseline();
  const normal = await runFocusedCodeSteps(files, files, baseline);
  const diagnostic = await runFocusedCodeSteps(files, files, baseline, {
    run,
    syntaxChanged: false,
  });
  expect(scan).toHaveBeenCalledTimes(2);
  expect(scan).toHaveBeenNthCalledWith(1, { files });
  expect(scan).toHaveBeenNthCalledWith(2, { files, publish: false });
  expect(diagnostic.map(({ label }) => label)).toEqual(DIAGNOSTIC_GUARDRAIL_LABELS);
  expect(normal).toMatchObject(diagnostic);
});

it.each(['changed', 'exception'])(
  'blocks only syntax dependents when ast-grep is %s',
  async (kind) => {
    const scan = vi.spyOn(syntax, 'runUnifiedAstGrepReceipt').mockImplementation(() => {
      throw new Error('private-fixture');
    });
    const dispatch = vi.fn((label: string) => ({ label, status: 'ok' }));
    const steps = await runFocusedCodeSteps(files, files, loadBaseline(), {
      run: dispatch,
      syntaxChanged: kind === 'changed',
    });
    expect(dispatch.mock.calls.map(([label]) => label)).toEqual(
      DIAGNOSTIC_GUARDRAIL_LABELS.filter(
        (label) => !['Browser adapters', 'Messaging'].includes(label)
      )
    );
    expect(scan).toHaveBeenCalledTimes(kind === 'changed' ? 0 : 1);
    expect(steps.map(({ label }) => label)).toEqual(DIAGNOSTIC_GUARDRAIL_LABELS);
    expect(steps.filter(({ status }) => status === 'blocked').map(({ label }) => label)).toEqual([
      'Browser adapters',
      'Messaging',
    ]);
    expect(steps).toContainEqual(expect.objectContaining({ label: 'Naming', status: 'ok' }));
    expect(JSON.stringify(steps)).not.toContain('private-fixture');
  }
);
