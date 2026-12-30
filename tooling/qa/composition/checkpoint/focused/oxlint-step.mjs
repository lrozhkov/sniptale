import { createBlockedStep, createOkStep, createSkippedStep } from '../focused-qa-results.mjs';
import { projectLoggingStepFromOxlint } from '../../quality/logging-projection.mjs';
import { DEFAULT_OXLINT_ROOTS, runOxlint } from '../../../guards/quality/verify-oxlint.mjs';

export function runFocusedOxlintStep(jsLikeFiles, { fullClosure = false } = {}) {
  return runFocusedOxlintWithProjections(jsLikeFiles, { fullClosure }).oxlintStep;
}

function projectFocusedLogging(result, files, diagnostic) {
  if (diagnostic && result.step.status === 'skipped') return createSkippedStep('Logging policy');
  try {
    const step = projectLoggingStepFromOxlint({
      step: result.step,
      files,
      lintedFiles: result.targetFiles,
    });
    if (diagnostic && result.step.status === 'failed' && step.status === 'ok') {
      return createBlockedStep(
        'Logging policy',
        'No complete logging result from failed product lint.'
      );
    }
    return step;
  } catch (error) {
    if (!diagnostic) throw error;
    return createBlockedStep('Logging policy', 'Unable to read the Oxlint logging result.');
  }
}

export function runFocusedOxlintWithProjections(
  jsLikeFiles,
  { fullClosure = false, diagnostic = false } = {}
) {
  if (fullClosure) {
    const result = runOxlint({ files: DEFAULT_OXLINT_ROOTS });
    const { step } = result;
    return {
      loggingStep: projectLoggingStepFromOxlint({
        step,
        files: DEFAULT_OXLINT_ROOTS,
        lintedFiles: result.targetFiles,
      }),
      oxlintStep: step.status === 'ok' ? createOkStep('Oxlint', 'full config closure') : step,
    };
  }
  const result = runOxlint({ files: jsLikeFiles, ...(diagnostic ? { threads: 1 } : {}) });
  const { step } = result;
  return {
    loggingStep: projectFocusedLogging(result, jsLikeFiles, diagnostic),
    oxlintStep: step.status === 'skipped' ? createSkippedStep('Oxlint') : step,
  };
}
