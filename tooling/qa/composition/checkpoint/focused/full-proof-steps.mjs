import { collectDiagnosticProductCoverage } from '../../../proof/coverage/audit-coverage-step.mjs';
import { runTestCoverageCheck } from '../../../proof/coverage/test-coverage/check.mjs';
import { resolveProductUnitTestPool } from '../../../proof/unit/verify-unit-tests.mjs';
import {
  createFailureStep,
  createSkippedStep,
  createViolationStep,
} from '../focused-qa-results.mjs';
import { timeSyncStep } from '../../../runtime/observability/step-timing.helpers.mjs';

export async function collectFullProofSteps({ codeFiles, pool, maxWorkers, allowRun }) {
  const full = await collectDiagnosticProductCoverage({
    pool: pool ?? resolveProductUnitTestPool() ?? 'threads',
    maxWorkers,
    allowRun,
  });
  if (!full) return null;
  const unit = { ...full.step, label: 'Unit tests' };
  if (unit.status !== 'ok')
    return {
      ...full,
      unit,
      coverage: createSkippedStep('Test coverage', 'blocked: incomplete product proof'),
    };
  const coverage = timeSyncStep(() => {
    try {
      const result = runTestCoverageCheck({
        files: codeFiles,
        coverageReportText: full.coverageReportText,
      });
      if (result.error)
        return createFailureStep('Test coverage', 'failed', { stderr: result.error });
      const step = createViolationStep(
        'Test coverage',
        'Diff-based test coverage violations found:',
        result
      );
      return { ...step, detail: unit.detail + '; current changed-file thresholds checked' };
    } catch (error) {
      return createFailureStep('Test coverage', 'full product coverage report failed', {
        stderr: error.message,
      });
    }
  });
  return { unit, coverage, testFiles: new Set(full.testFiles) };
}
