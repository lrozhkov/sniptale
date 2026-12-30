import { requiresFullOxlintClosure } from '../../../guards/quality/verify-oxlint.mjs';
import {
  measureSyncStep,
  withStepDuration,
} from '../../../runtime/observability/step-timing.helpers.mjs';
import { createBlockedStep, createSkippedStep } from '../focused-qa-results.mjs';
import { runFocusedOxlintWithProjections } from './oxlint-step.mjs';

function isLintConfiguration(file) {
  const name = file.split('/').at(-1);
  return (
    (name.startsWith('tsconfig.') && name.endsWith('.json')) ||
    name === '.oxlintrc' ||
    name.startsWith('.oxlintrc.') ||
    name.startsWith('oxlint.config.')
  );
}

export function collectDiagnosticLintSteps({ qualityJsLikeFiles, allTargetFiles }) {
  if (qualityJsLikeFiles.length === 0) {
    return [createSkippedStep('Oxlint'), createSkippedStep('Logging policy')];
  }
  // Full closure is owned by the harness. A refused harness never authorizes
  // reloading edited rules, plugins or type-aware configuration here.
  if (
    requiresFullOxlintClosure(allTargetFiles) ||
    allTargetFiles.some(isLintConfiguration) ||
    qualityJsLikeFiles.some((file) => /^[-@]/u.test(file))
  ) {
    return [
      createBlockedStep(
        'Oxlint',
        'Focused product lint requires trusted configuration and file arguments.'
      ),
      createBlockedStep('Logging policy', 'No trusted Oxlint result for the product.'),
    ];
  }
  const { durationMs, value } = measureSyncStep(() =>
    runFocusedOxlintWithProjections(qualityJsLikeFiles, { diagnostic: true })
  );
  const product = value.oxlintStep;
  return [
    withStepDuration(
      { ...product, detail: ['Product diagnostics', product.detail].filter(Boolean).join(' — ') },
      durationMs
    ),
    value.loggingStep,
  ];
}
