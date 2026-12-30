import { createSkippedStep, createViolationStep } from '../checkpoint/focused-qa-results.mjs';
import { timeSyncStep } from '../../runtime/observability/step-timing.helpers.mjs';
import { runPackageBoundaryCheck } from '../../guards/product-contracts/package-boundaries/check.mjs';
import { runAppCoreOwnerCheck } from '../../guards/architecture/app-core/verify-app-core-owners.mjs';
import { runTargetOnlyPathCheck } from '../../policy/targets/verify-target-only-paths.mjs';

const OWNER_GUARDS = Object.freeze({
  appOwners: {
    header: 'App-core owner violations found:',
    label: 'App-core owners',
    runner: runAppCoreOwnerCheck,
  },
  targetPaths: {
    header: 'Target-only path violations found:',
    label: 'Target-only paths',
    runner: runTargetOnlyPathCheck,
  },
});

export const OWNER_GUARD_LANES = Object.freeze(Object.keys(OWNER_GUARDS));

// Package boundaries stay in the light lane. Only the two deferred owners have scheduler slots.
const PACKAGE_BOUNDARIES = {
  label: 'Package boundaries',
  header: 'Package boundary violations found:',
  runner: runPackageBoundaryCheck,
};

export function collectOwnerGuardStep(lane, { reuseSyntax = false } = {}) {
  const guard = lane === 'packageBoundaries' ? PACKAGE_BOUNDARIES : OWNER_GUARDS[lane];
  if (!guard) throw new Error(`Unknown owner guard lane: ${lane}`);
  return timeSyncStep(() => {
    const result = guard.runner({ reuseSyntax });
    const step = createViolationStep(guard.label, guard.header, result);
    if (!result.ownerSyntax) return step;
    const { parsed, reused } = result.ownerSyntax;
    return { ...step, detail: `owner syntax: parsed=${parsed}; reused=${reused}` };
  });
}

export function createDeferredOwnerGuardStep(lane) {
  const guard = OWNER_GUARDS[lane];
  if (!guard) throw new Error(`Unknown owner guard lane: ${lane}`);
  return createSkippedStep(guard.label, 'scheduled in bounded owner lane');
}

export function isOwnerGuardLabel(label) {
  return Object.values(OWNER_GUARDS).some((guard) => guard.label === label);
}

export function replaceDeferredOwnerGuardSteps(steps, ownerSteps) {
  const replacements = new Map(ownerSteps.map((step) => [step.label, step]));
  return steps.map((step) => replacements.get(step.label) ?? step);
}
