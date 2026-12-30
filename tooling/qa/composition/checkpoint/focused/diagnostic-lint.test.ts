import { afterEach, expect, it, vi } from 'vitest';

import * as lint from '../../../guards/quality/verify-oxlint.mjs';
import { collectDiagnosticLintSteps } from './diagnostic-lint.mjs';

const file = 'apps/extension/src/example.ts';
const input = { qualityJsLikeFiles: [file], allTargetFiles: [file, 'tooling/example.test.ts'] };

afterEach(() => {
  vi.restoreAllMocks();
});

it('does not re-run a full closure or process unknown configurations or CLI flags', () => {
  const run = vi.spyOn(lint, 'runOxlint').mockImplementation(() => {
    throw new Error('unexpected lint run');
  });
  const blocked = [
    { label: 'Oxlint', status: 'blocked' },
    { label: 'Logging policy', status: 'blocked' },
  ];
  for (const control of [
    '.oxlintrc.json',
    'tooling/configs/qa/lint-rule-migration.data.json',
    'apps/extension/tsconfig.app.json',
    'apps/extension/oxlint.config.ts',
  ]) {
    expect(collectDiagnosticLintSteps({ ...input, allTargetFiles: [file, control] })).toMatchObject(
      blocked
    );
  }
  expect(
    collectDiagnosticLintSteps({ ...input, qualityJsLikeFiles: ['--config=local.ts'] })
  ).toMatchObject(blocked);
  expect(collectDiagnosticLintSteps({ ...input, qualityJsLikeFiles: [] })).toMatchObject([
    { label: 'Oxlint', status: 'skipped' },
    { label: 'Logging policy', status: 'skipped' },
  ]);
  expect(run).not.toHaveBeenCalled();
});

it('retains the original lint failure if its logging projection is unreadable', () => {
  const step = {
    label: 'Oxlint',
    status: 'failed',
    exitCode: 1,
    stderr: 'malformed no-console output',
  };
  const run = vi
    .spyOn(lint, 'runOxlint')
    .mockReturnValue({ step, skipped: false, targetFiles: [file] });
  const [lintStep, projection] = collectDiagnosticLintSteps(input);
  expect(run).toHaveBeenCalledExactlyOnceWith({ files: [file], threads: 1 });
  expect(lintStep).toMatchObject(step);
  expect(projection).toMatchObject({ label: 'Logging policy', status: 'blocked' });
  expect(JSON.stringify(projection)).not.toContain('malformed');
});
