import { collectCodeFiles } from '../../../analysis/repository/shared-files.mjs';
import { repoRoot } from '../../../analysis/repository/shared-paths.mjs';
import { isDependencyAdmissionInputPath } from '../../../guards/security/verify-dependency-admission.mjs';
import { resolveRepositoryRegularFile } from '../../../policy/paths/repository-contained-paths.mjs';
import { timeAsyncStep } from '../../../runtime/observability/step-timing.helpers.mjs';
import { verificationInputIssue } from '../../../runtime/scope/current-diff.helpers.mjs';
import {
  isBlockingQaStep,
  DIAGNOSTIC_GUARDRAIL_LABELS,
  DIAGNOSTIC_LINT_LABELS,
  DIAGNOSTIC_QUALITY_LABELS,
  PRODUCT_DIAGNOSTIC_LABELS,
} from '../../catalog/contract.mjs';
import { createBlockedStep, createSkippedStep } from '../focused-qa-results.mjs';
import {
  changedInput,
  CHECK_INPUTS,
  GUARDRAIL_INPUTS,
  LINT_INPUTS,
  SHARED_INPUTS,
} from './diagnostic-inputs.mjs';

function blockedDiagnostics(reason, labels = PRODUCT_DIAGNOSTIC_LABELS) {
  return labels.map((label) => createBlockedStep(label, reason));
}

function sourceScope(context) {
  const controls = new Set(context.harnessTargetFiles);
  const targetFiles = context.productTargetFiles.filter((file) => !controls.has(file));
  const existing = context.productExistingTargetFiles.filter((file) => !controls.has(file));
  const codeFiles = existing.length ? collectCodeFiles(existing) : [];
  const code = new Set(codeFiles);
  return {
    allTargetFiles: context.allTargetFiles,
    baseline: context.baseline,
    codeFiles,
    qualityCodeFiles: context.allQualityCodeFiles.filter((file) => code.has(file)),
    qualityJsLikeFiles: context.allQualityJsLikeFiles.filter((file) => code.has(file)),
    targetFiles,
  };
}

async function collectDiagnosticGroups(scope, run, inputIssue) {
  const { allTargetFiles, qualityCodeFiles, targetFiles, baseline } = scope;
  const sourceInputs = ['tooling/qa/composition/checkpoint/focused/source-quality.mjs'];
  // The first group uses the snapshot just verified by finishLocalVerification.
  let started = false;
  const group = async (labels, files, inputs, collect) => {
    if (!files.length) return labels.map((label) => createSkippedStep(label));
    if (changedInput(allTargetFiles, inputs)) {
      return blockedDiagnostics('Source diagnostic inputs changed without harness proof.', labels);
    }
    const issue = started ? inputIssue() : null;
    if (issue) return blockedDiagnostics(issue, labels);
    started = true;
    try {
      return await collect();
    } catch {
      return blockedDiagnostics('The source diagnostic group could not finish.', labels);
    }
  };

  const quality = await group(
    DIAGNOSTIC_QUALITY_LABELS,
    qualityCodeFiles,
    sourceInputs,
    async () => {
      const { collectSourceQualitySteps } = await import('./source-quality.mjs');
      return collectSourceQualitySteps(scope, run);
    }
  );
  const lint = await group(
    DIAGNOSTIC_LINT_LABELS,
    scope.qualityJsLikeFiles,
    LINT_INPUTS,
    async () => {
      const { collectDiagnosticLintSteps } = await import('./diagnostic-lint.mjs');
      return collectDiagnosticLintSteps(scope);
    }
  );
  // Sanitizer ownership also checks files that only changed imports.
  const security = await group(
    ['HTML sanitizer ownership'],
    scope.codeFiles,
    sourceInputs,
    async () => {
      const { runSecurityStep } = await import('./source-quality.mjs');
      return [await run('HTML sanitizer ownership', () => runSecurityStep(scope.codeFiles))];
    }
  );
  const guards = await group(
    DIAGNOSTIC_GUARDRAIL_LABELS,
    qualityCodeFiles,
    GUARDRAIL_INPUTS,
    async () => {
      const { runFocusedCodeSteps } = await import('./source-guardrails.mjs');
      return runFocusedCodeSteps(qualityCodeFiles, targetFiles, baseline, {
        run,
        syntaxChanged:
          changedInput(allTargetFiles, ['tooling/configs/qa/ast-grep/']) ||
          qualityCodeFiles.some((file) => /^[-@]/u.test(file)),
      });
    }
  );
  return [...quality, ...lint, ...security, ...guards];
}

async function diagnoseSources(scope, steps, collectChecks, inputIssue) {
  const { allTargetFiles } = scope;
  if (changedInput(allTargetFiles, SHARED_INPUTS)) {
    return blockedDiagnostics(
      'Shared inputs for source diagnostics changed without harness proof.'
    );
  }
  if (
    allTargetFiles.some(isDependencyAdmissionInputPath) ||
    steps.some((step) => step.label === 'Dependency admission' && isBlockingQaStep(step))
  ) {
    return blockedDiagnostics('Source diagnostics require trusted dependencies.');
  }
  try {
    for (const file of scope.codeFiles) resolveRepositoryRegularFile(repoRoot, file);
  } catch {
    return blockedDiagnostics('Source diagnostics require local files.');
  }
  const run = async (label, check) => {
    if (changedInput(allTargetFiles, CHECK_INPUTS[label] ?? [])) {
      return createBlockedStep(label, 'The source check changed without harness proof.');
    }
    try {
      return await timeAsyncStep(check);
    } catch {
      return createBlockedStep(label, 'The source check could not finish.');
    }
  };
  try {
    return await collectChecks(scope, run, inputIssue);
  } catch {
    return blockedDiagnostics('Source diagnostics could not read their inputs.');
  }
}

function withInputBlocker(result, issue) {
  if (!issue) return result;
  return { ...result, steps: [...result.steps, createBlockedStep('Wrapper lifecycle', issue)] };
}

/** Keep the original refusal and the same admitted input throughout local diagnostics. */
export async function finishLocalVerification(
  result,
  { diagnose = false, collectChecks = collectDiagnosticGroups, ...inputs }
) {
  const { context, steps } = result;
  const format = steps.find((step) => step.label === 'Format');
  if (format?.status === 'failed') return result;
  let issue = verificationInputIssue(context, inputs);
  if (issue) return withInputBlocker(result, issue);
  if (!diagnose || !['ok', 'skipped'].includes(format?.status)) return result;

  const scope = sourceScope(context);
  if (scope.codeFiles.length === 0) return result;
  const inputIssue = () => {
    issue ??= verificationInputIssue(context, inputs);
    return issue;
  };
  const diagnosticSteps = await diagnoseSources(scope, steps, collectChecks, inputIssue);
  const diagnostic = {
    ...result,
    executionMode: 'product-diagnostics',
    steps: [...steps, ...diagnosticSteps],
  };
  return withInputBlocker(diagnostic, inputIssue());
}
