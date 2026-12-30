import fs from 'node:fs';
import path from 'node:path';

import { createOkStep, createViolationStep } from '../checkpoint/focused-qa-results.mjs';
import {
  HARNESS_QA_GUIDANCE,
  hasHarnessQaTargets,
  hasHarnessVerificationQaTargets,
  isFocusedCoverageOwnerMapInventoryFile,
} from '../scope/qa-scope.mjs';
import { assertFreshHarnessState } from './execution/state.mjs';
import { verifyTechnicalDebtReport } from '../../policy/technical-debt/technical-debt-report.mjs';
import { collectCoverageRolloutInventoryViolations } from '../../proof/coverage/test-coverage/registry.mjs';
import {
  collectFocusedCoverageOwnerMapInventoryViolations,
  collectFocusedCoverageOwnerMappingViolations,
} from '../../proof/focused-coverage/focused-coverage-owner-map.mjs';
import {
  collectInstanceOwnershipInventoryReview,
  INSTANCE_OWNERSHIP_INVENTORY,
} from '../../guards/architecture/ownership/instance-ownership/inventory-owner.mjs';
import { collectOwnershipViolationsFromSources } from '../../guards/architecture/ownership/instance-ownership/check.mjs';

const TECHNICAL_DEBT_INVENTORY = 'tooling/configs/qa/technical-debt.data.json';
const COVERAGE_ROLLOUT_INVENTORY = 'tooling/qa/proof/coverage/test-coverage/rollout-files.data.mjs';
const INSTANCE_OWNERSHIP_EXHAUSTIVE_PROOF =
  'tooling/qa/guards/architecture/ownership/instance-ownership/check.test.ts';

function normalizeInventoryViolation(violation, fallback) {
  if (!violation || typeof violation !== 'object' || Array.isArray(violation)) {
    return { ...fallback, message: String(violation) };
  }
  return {
    rule: typeof violation.rule === 'string' ? violation.rule : fallback.rule,
    file: typeof violation.file === 'string' ? violation.file : fallback.file,
    message: typeof violation.message === 'string' ? violation.message : JSON.stringify(violation),
  };
}

export function collectInstanceOwnershipInventoryGuardViolations({
  allowFacadeAdditions = false,
  root = process.cwd(),
  inventoryReviewer = collectInstanceOwnershipInventoryReview,
} = {}) {
  const review = inventoryReviewer({ allowFacadeAdditions, root });
  if (review.violations.length > 0 || review.reclassifications.length === 0) {
    return review.violations;
  }

  const ownershipFacadeFiles = new Set();
  const ownershipStateFiles = new Set();
  for (const target of review.reclassifications) {
    const registry =
      target.rule === 'facade-default-owner' ? ownershipFacadeFiles : ownershipStateFiles;
    registry.add(target.file);
  }

  return collectOwnershipViolationsFromSources(
    review.reclassifications.map((target) => ({
      filePath: path.join(root, target.file),
      relativePath: target.file,
      source: fs.readFileSync(path.join(root, target.file), 'utf8'),
    })),
    { ownershipFacadeFiles, ownershipStateFiles }
  );
}

export function collectHarnessInventoryViolations(
  context,
  {
    coverageInventoryValidator = collectCoverageRolloutInventoryViolations,
    focusedCoverageOwnerMapInventoryValidator = collectFocusedCoverageOwnerMapInventoryViolations,
    focusedCoverageOwnerMapValidator = collectFocusedCoverageOwnerMappingViolations,
    instanceOwnershipInventoryValidator = collectInstanceOwnershipInventoryGuardViolations,
    technicalDebtInventoryValidator = verifyTechnicalDebtReport,
  } = {}
) {
  const inventoryTargets = new Set(context.harnessInventoryTargetFiles ?? []);
  const focusedCoverageOwnerMapTargets = [...inventoryTargets].filter(
    isFocusedCoverageOwnerMapInventoryFile
  );
  return [
    ...(inventoryTargets.has(TECHNICAL_DEBT_INVENTORY)
      ? technicalDebtInventoryValidator().map((violation) =>
          normalizeInventoryViolation(violation, {
            rule: 'technical-debt-inventory',
            file: TECHNICAL_DEBT_INVENTORY,
          })
        )
      : []),
    ...(inventoryTargets.has(COVERAGE_ROLLOUT_INVENTORY)
      ? coverageInventoryValidator().map((message) => ({
          rule: 'coverage-rollout-inventory',
          file: COVERAGE_ROLLOUT_INVENTORY,
          message,
        }))
      : []),
    ...(inventoryTargets.has(INSTANCE_OWNERSHIP_INVENTORY)
      ? instanceOwnershipInventoryValidator({
          allowFacadeAdditions: (context.harnessVerificationTargetFiles ?? []).includes(
            INSTANCE_OWNERSHIP_EXHAUSTIVE_PROOF
          ),
        })
      : []),
    ...(focusedCoverageOwnerMapTargets.length > 0
      ? [
          ...focusedCoverageOwnerMapInventoryValidator(focusedCoverageOwnerMapTargets),
          ...focusedCoverageOwnerMapValidator(),
        ]
      : []),
  ];
}

export function collectHarnessFreshnessStep(
  context,
  harnessStateAsserter = assertFreshHarnessState,
  consumerLabel = 'qa:checkpoint',
  inventoryViolationCollector = collectHarnessInventoryViolations
) {
  if (!hasHarnessQaTargets(context)) {
    return null;
  }

  const inventoryViolations = inventoryViolationCollector(context);
  if (inventoryViolations.length > 0) {
    return createViolationStep('Harness QA', 'Data-only harness inventory violations found:', {
      violations: inventoryViolations,
    });
  }

  if (!hasHarnessVerificationQaTargets(context)) {
    return createOkStep('Harness QA', 'data-only inventory owner validators passed');
  }

  try {
    const receipt = harnessStateAsserter(context, consumerLabel);
    const step = createOkStep(
      'Harness QA',
      (context.harnessInventoryTargetFiles ?? []).length > 0
        ? 'fresh qa:release-harness stamp; inventory owner validators passed'
        : 'fresh qa:release-harness stamp'
    );
    if (!receipt) return step;
    const { producerRunId, targetCount } = receipt;
    const scope = targetCount === 1 ? '1 harness target' : `${targetCount} harness targets`;
    return {
      ...step,
      summary: `Reused qa:release-harness run ${producerRunId} (passed, ${scope})`,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      label: 'Harness QA',
      status: 'failed',
      summary: 'stale qa:release-harness stamp',
      stderr: `${message}\n${HARNESS_QA_GUIDANCE}\n`,
      durationMs: 0,
    };
  }
}
