import { expect, it } from 'vitest';

import { createCiProductControlOccurrences } from '../../../ci/product-control-policy.mjs';
import { AUDIT_STEPS, CI_COMPOSITION_STEPS, HARNESS_STEPS } from './definitions.data.mjs';
import {
  assertQaExecutionContract,
  assertQaResultContract,
  PRODUCT_DIAGNOSTIC_LABELS,
} from './contract.mjs';

function steps(labels: string[], status: 'failed' | 'ok' = 'ok') {
  return labels.map((label) => ({ label, status }));
}

it('accepts the complete harness population and rejects stale or unknown entries', () => {
  const harnessLabels = HARNESS_STEPS.map(([, label]) => label);
  expect(() =>
    assertQaExecutionContract({
      wrapperId: 'qa:release-harness',
      steps: steps(harnessLabels),
    })
  ).not.toThrow();
  expect(() =>
    assertQaExecutionContract({
      wrapperId: 'qa:release-harness',
      steps: steps(harnessLabels.filter((label) => label !== 'Unit tests')),
    })
  ).toThrow(/missing=.*Unit tests/u);
  expect(() =>
    assertQaExecutionContract({
      wrapperId: 'qa:release-harness',
      steps: steps([...harnessLabels, 'Unregistered execution']),
    })
  ).toThrow(/unexpected=.*Unregistered execution/u);
});

it('requires a complete local population even when the candidate changes', () => {
  const complete = steps(HARNESS_STEPS.map(([, label]) => label));
  const blocked = { label: 'Wrapper lifecycle', status: 'blocked' };
  const verify = (items: Array<{ label: string; status: string }>) =>
    assertQaExecutionContract({ wrapperId: 'qa:release-harness', steps: items });
  expect(() => verify([...complete, blocked])).not.toThrow();
  expect(() =>
    assertQaResultContract({
      wrapperId: 'qa:release-harness',
      result: { skipped: true, steps: steps(['Format', 'QA release harness']) },
    })
  ).not.toThrow();
  expect(() =>
    verify([...complete.filter((step) => step.label !== 'Unit tests'), blocked])
  ).toThrow(/missing=.*Unit tests/u);
  for (const label of ['E2E build', 'Playwright', 'Selected browser cases']) {
    expect(() => verify([...complete, ...steps([label])])).toThrow(/unexpected=/u);
  }
  expect(() => verify([...complete, blocked, blocked])).toThrow(/unexpected=.*Wrapper lifecycle/u);
  expect(() => verify([...complete, { ...blocked, status: 'ok' }])).toThrow(
    /unexpected=.*Wrapper lifecycle/u
  );
  expect(() =>
    assertQaExecutionContract({
      wrapperId: 'qa:closeout',
      mode: 'reused-product-with-build',
      steps: [...steps(['QA checkpoint', 'Full build']), blocked],
    })
  ).toThrow(/unexpected=.*Wrapper lifecycle/u);
});

it('requires a complete failed harness before its product diagnostics', () => {
  const harness = steps(HARNESS_STEPS.map(([, label]) => label));
  const diagnostics = steps([...PRODUCT_DIAGNOSTIC_LABELS]);
  const refused = harness.map((step) =>
    step.label === 'Unit tests' ? { ...step, status: 'failed' } : step
  );
  const complete = [...refused, ...diagnostics];
  const verify = (items: Array<{ label: string; status: string }>, skipped = false) =>
    assertQaExecutionContract({
      wrapperId: 'qa:release-harness',
      mode: 'product-diagnostics',
      steps: items,
      skipped,
    });
  expect(() => verify(complete)).not.toThrow();
  expect(() => verify(complete.filter((step) => step.label !== 'Structural risk'))).toThrow(
    /missing=.*Structural risk/u
  );
  expect(() => verify(complete.filter((step) => step.label !== 'Oxlint'))).toThrow(
    /missing=.*Oxlint/u
  );
  expect(() => verify([...complete, diagnostics[0]])).toThrow(/unexpected=.*Changed-line/u);
  expect(() => verify([...harness, ...diagnostics])).toThrow(/refusal/u);
  const failedProductLint = diagnostics.map((step) =>
    step.label === 'Oxlint' ? { ...step, status: 'failed' } : step
  );
  expect(() => verify([...harness, ...failedProductLint])).toThrow(/refusal/u);
  expect(() =>
    verify([...refused, ...diagnostics.filter(({ label }) => label !== 'Oxlint')])
  ).toThrow(/missing=.*Oxlint/u);
  expect(() =>
    verify([...refused.filter(({ label }) => label !== 'Oxlint'), ...failedProductLint])
  ).toThrow(/missing=.*Oxlint/u);
  expect(() =>
    verify(complete.map((step) => (step.label === 'Format' ? { ...step, status: 'failed' } : step)))
  ).toThrow(/after formatting/u);
  expect(() =>
    verify([...complete, { label: 'No applicable targets', status: 'skipped' }], true)
  ).toThrow(/refusal/u);
});

it('limits prerequisite diagnostics to the two local checkpoint paths without build', () => {
  const diagnostics = steps([...PRODUCT_DIAGNOSTIC_LABELS]);
  const complete = [...steps(['Format']), ...steps(['Harness QA'], 'failed'), ...diagnostics];
  const verify = (wrapperId: string, mode = 'product-diagnostics', items = complete) =>
    assertQaExecutionContract({ wrapperId, mode, steps: items });
  expect(() => verify('qa:checkpoint')).not.toThrow();
  expect(() => verify('qa:closeout', 'executed-product-diagnostics-checkpoint-only')).not.toThrow();
  expect(() => verify('qa:closeout', 'executed-product-diagnostics-with-build')).toThrow(
    /refusal/u
  );
  expect(() => verify('ci:proof')).toThrow(/refusal/u);
  expect(() => verify('qa:checkpoint', 'product-diagnostics', complete.slice(0, -1))).toThrow(
    /missing/u
  );
  expect(() =>
    verify('qa:checkpoint', 'product-diagnostics', [...complete, ...steps(['Build'])])
  ).toThrow(/unexpected/u);
});

it('accepts a format-only harness failure without requiring later lanes', () => {
  expect(() =>
    assertQaExecutionContract({
      wrapperId: 'qa:release-harness',
      steps: steps(['Format'], 'failed'),
    })
  ).not.toThrow();
});

it('accepts the separately scheduled focused messaging step in a failed checkpoint', () => {
  expect(() =>
    assertQaExecutionContract({
      wrapperId: 'qa:checkpoint',
      mode: 'product',
      steps: [
        { label: 'Format', status: 'failed' },
        { label: 'Messaging', status: 'ok' },
      ],
    })
  ).not.toThrow();
});

it('rejects an incomplete harness population after the format barrier passed', () => {
  expect(() =>
    assertQaExecutionContract({
      wrapperId: 'qa:release-harness',
      steps: [
        { label: 'Format', status: 'ok' },
        { label: 'Oxlint', status: 'failed' },
      ],
    })
  ).toThrow(/missing=.*Unit tests/u);
});

it('models help and no-target outcomes as explicit wrapper modes', () => {
  expect(() =>
    assertQaExecutionContract({
      wrapperId: 'qa:build',
      mode: 'help',
      steps: steps(['Wrapper help']),
    })
  ).not.toThrow();
  expect(() =>
    assertQaExecutionContract({
      wrapperId: 'qa:release-harness',
      mode: 'no-targets',
      skipped: true,
      steps: steps(['QA release harness', 'No applicable targets']),
    })
  ).not.toThrow();
});

it('models clean, harness-only, and reused closeout populations explicitly', () => {
  expect(() =>
    assertQaResultContract({
      wrapperId: 'qa:checkpoint',
      result: {
        executionMode: 'no-targets',
        skipped: true,
        steps: steps(['Format'], 'ok').map((step) => ({ ...step, status: 'skipped' })),
      },
    })
  ).not.toThrow();
  expect(() =>
    assertQaResultContract({
      wrapperId: 'qa:checkpoint',
      result: {
        executionMode: 'harness-only',
        skipped: false,
        steps: steps(['Format', 'Harness QA']),
      },
    })
  ).not.toThrow();
  expect(() =>
    assertQaResultContract({
      wrapperId: 'qa:closeout',
      result: {
        executionMode: 'executed-harness-only-with-build',
        skipped: false,
        steps: steps(['Format', 'Harness QA', 'Full build']),
      },
    })
  ).not.toThrow();
  expect(() =>
    assertQaResultContract({
      wrapperId: 'qa:closeout',
      result: {
        executionMode: 'reused-product-with-build',
        skipped: false,
        steps: steps(['QA checkpoint', 'Full build']),
      },
    })
  ).not.toThrow();
});

it('requires fail-late CI evidence after an earlier control failure', () => {
  const proofSteps = createCiProductControlOccurrences('proof').map(({ label }, index) => ({
    label,
    status: index === 0 ? ('failed' as const) : ('ok' as const),
  }));
  const releaseSteps = createCiProductControlOccurrences('release').map(({ label }, index) => ({
    label,
    status: index === 0 ? ('failed' as const) : ('ok' as const),
  }));
  const auditSteps = AUDIT_STEPS.map(([, label]) => ({ label, status: 'ok' as const }));
  const ciGateSteps = CI_COMPOSITION_STEPS.filter(([, label]) => label === 'Production build').map(
    ([, label]) => ({ label, status: 'ok' as const })
  );

  expect(() => assertQaExecutionContract({ wrapperId: 'ci:proof', steps: proofSteps })).toThrow(
    /missing=.*Full product coverage/u
  );
  expect(() =>
    assertQaExecutionContract({
      wrapperId: 'ci:release',
      mode: 'admitted-fast-proof',
      steps: [{ label: 'Fast proof reuse', status: 'ok' }, ...releaseSteps, ...auditSteps],
    })
  ).toThrow(/missing=.*Production build/u);
  expect(() =>
    assertQaExecutionContract({
      wrapperId: 'ci:release',
      mode: 'admitted-fast-proof',
      steps: [
        { label: 'Fast proof reuse', status: 'ok' },
        ...releaseSteps,
        ...auditSteps,
        ...ciGateSteps,
      ],
    })
  ).not.toThrow();
});
