import { filterImportOrMockOnlyDiffFiles } from '../../../analysis/imports/import-only-diff/check.mjs';
import { runUnifiedAstGrepReceipt } from '../../../audits/ast-grep/unified-ast-grep.mjs';
import { AUDIT_ADAPTER_SKIP_REASONS } from '../../../audits/profiles/index.mjs';
import { runMessagingCheck } from '../../../guards/boundaries/verify-messaging.mjs';
import { filterAllowedViolations } from '../../../policy/baselines/shared-baseline.mjs';
import { timeAsyncStep } from '../../../runtime/observability/step-timing.helpers.mjs';
import { runCodeStep } from '../focused-qa-helpers.mjs';
import { createBlockedStep, createViolationStep } from '../focused-qa-results.mjs';
import { FOCUSED_CODE_VIOLATION_STEPS, FOCUSED_CONTEXTUAL_VIOLATION_STEPS } from './code-steps.mjs';

export function resolveFocusedCodeStepFiles(options, codeFiles, behavioralCodeFiles) {
  return options?.preserveImportOnly ? codeFiles : behavioralCodeFiles;
}

function syntaxReceipt(files, diagnostic) {
  if (files.length === 0) return null;
  if (!diagnostic) return runUnifiedAstGrepReceipt({ files });
  if (diagnostic.syntaxChanged) return null;
  try {
    const receipt = runUnifiedAstGrepReceipt({ files, publish: false });
    return receipt.skipReasonId === AUDIT_ADAPTER_SKIP_REASONS.toolUnavailable ? null : receipt;
  } catch {
    return null;
  }
}

export async function runFocusedCodeSteps(codeFiles, targetFiles, baseline, diagnostic = null) {
  let behavioralCodeFiles;
  const astGrepReceipt = syntaxReceipt(codeFiles, diagnostic);
  const steps = [];
  const collect = (label, header, check) => {
    if (diagnostic && !astGrepReceipt && (label === 'Browser adapters' || label === 'Messaging')) {
      return createBlockedStep(label, 'No trusted ast-grep result for the current inputs.');
    }
    const run = async () => {
      const result = await check();
      return createViolationStep(label, header, {
        ...result,
        violations: filterAllowedViolations(result.violations, baseline),
      });
    };
    return diagnostic ? diagnostic.run(label, run) : timeAsyncStep(run);
  };

  for (const [label, header, runner, options] of FOCUSED_CODE_VIOLATION_STEPS) {
    const policy = { preserveImportOnly: true, ...options };
    if (!policy.preserveImportOnly)
      behavioralCodeFiles ??= filterImportOrMockOnlyDiffFiles(codeFiles);
    const stepCodeFiles = resolveFocusedCodeStepFiles(policy, codeFiles, behavioralCodeFiles);
    steps.push(
      await collect(label, header, () =>
        runCodeStep(stepCodeFiles, () =>
          runner({ astGrepReceipt, files: stepCodeFiles, scope: 'workspace' })
        )
      )
    );
  }
  for (const { label, header } of FOCUSED_CONTEXTUAL_VIOLATION_STEPS) {
    steps.push(
      await collect(label, header, () =>
        runMessagingCheck({ astGrepReceipt, files: codeFiles, targetFiles })
      )
    );
  }
  return steps;
}
