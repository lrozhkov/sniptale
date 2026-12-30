import { createSkippedStep, createViolationStep } from '../focused-qa-results.mjs';
import { filterAllowedViolations } from '../../../policy/baselines/shared-baseline.mjs';
import { timeAsyncStep } from '../../../runtime/observability/step-timing.helpers.mjs';

export async function runSecurityStep(codeFiles) {
  if (codeFiles.length === 0) {
    return createSkippedStep('HTML sanitizer ownership');
  }

  const { runHtmlSanitizerOwnershipCheck } =
    await import('../../../guards/security/html-sanitizer-ownership/check.mjs');
  const securityResult = runHtmlSanitizerOwnershipCheck(codeFiles);
  return createViolationStep(
    'HTML sanitizer ownership',
    'HTML sanitizer ownership violations found:',
    {
      violations: securityResult.violations,
    }
  );
}

async function runDeadCommentedCodeStep(codeFiles, baseline) {
  const { collectDeadCommentedCodeViolations } =
    await import('../../quality/dead-commented-code.mjs');
  const { filterImportOrMockOnlyDiffFiles } =
    await import('../../../analysis/imports/import-only-diff/check.mjs');
  const behavioralCodeFiles = filterImportOrMockOnlyDiffFiles(codeFiles);
  const result =
    behavioralCodeFiles.length === 0
      ? { skipped: true, violations: [] }
      : {
          skipped: false,
          violations: filterAllowedViolations(
            collectDeadCommentedCodeViolations(behavioralCodeFiles),
            baseline
          ),
        };

  return createViolationStep('Dead commented code', 'Dead commented code found:', result);
}

/** Check structural risk within the supplied code population. */
export async function runStructuralRiskStep(codeFiles, baseline) {
  const { runStructuralRiskCheck } = await import('../../../analysis/structural-risk/check.mjs');
  if (codeFiles.length === 0) {
    return {
      ...createSkippedStep('Structural risk'),
      structuralReport: { violations: [], advisories: [] },
    };
  }
  const result = runStructuralRiskCheck({
    files: codeFiles,
    reportScope: 'current-diff',
    enforce: true,
  });
  return {
    ...createViolationStep('Structural risk', 'Structural risk violations found:', {
      ...result,
      violations: filterAllowedViolations(result.violations, baseline),
    }),
    structuralReport: {
      violations: result.report.violations,
      advisories: result.report.advisories,
    },
  };
}

async function runChangedLineReadabilityStep(codeFiles) {
  const { runLineLengthCheck } =
    await import('../../../guards/quality/readability/line-length/check.mjs');
  return createViolationStep(
    'Changed-line readability',
    'Changed-line length violations found:',
    runLineLengthCheck({ files: codeFiles, scope: 'workspace' })
  );
}

export async function collectSourceQualitySteps(
  { qualityCodeFiles, baseline },
  run = (_label, check) => timeAsyncStep(check)
) {
  return [
    await run('Changed-line readability', () => runChangedLineReadabilityStep(qualityCodeFiles)),
    await run('Dead commented code', () => runDeadCommentedCodeStep(qualityCodeFiles, baseline)),
    await run('Structural risk', () => runStructuralRiskStep(qualityCodeFiles, baseline)),
  ];
}
