import { expect, it } from 'vitest';

import {
  LocalLaneFailure,
  parseLaneResult,
  parseQaWorkerEnvelope,
  parseQaWorkerMessage,
} from './lane-worker-contract.mjs';

it('rejects malformed worker envelopes before reading lane data', () => {
  expect(() => parseQaWorkerEnvelope({ ok: true }, 'failed')).toThrow(/field population/u);
  expect(() => parseQaWorkerEnvelope({ ok: 'yes', value: {} }, 'failed')).toThrow(/boolean ok/u);
});

it('rejects missing and malformed mode-specific lane results', () => {
  const shapes = { tests: { testSteps: 'steps' } };
  expect(() => parseLaneResult({}, { lane: 'tests', shapes })).toThrow(/field population/u);
  expect(() =>
    parseLaneResult(
      { testSteps: [{ label: 'Unit tests', status: 'unknown' }] },
      { lane: 'tests', shapes }
    )
  ).toThrow(/supported status/u);

  expect(() =>
    parseLaneResult(
      {
        testSteps: [
          {
            label: 'Unit tests',
            status: 'ok',
            violations: [{ file: 'src/example.ts', message: 'hidden failure' }],
          },
        ],
      },
      { lane: 'tests', shapes }
    )
  ).toThrow(/failure evidence with non-failed status/u);
});

it('transfers raw structural findings separately from filtered gate violations', () => {
  const report = {
    advisories: [{ file: 'src/a.ts', id: 'watch' }],
    violations: [{ file: 'src/b.ts', id: 'allowed' }],
  };
  const result = parseLaneResult(
    { qualitySteps: [{ label: 'Structural risk', status: 'ok', structuralReport: report }] },
    { lane: 'light', shapes: { light: { qualitySteps: 'steps' } } }
  );
  expect(result.qualitySteps[0].structuralReport).toEqual(report);
  for (const structuralReport of [{}, { advisories: [], violations: ['invalid'] }]) {
    expect(() =>
      parseLaneResult(
        { qualitySteps: [{ label: 'Structural risk', status: 'ok', structuralReport }] },
        { lane: 'light', shapes: { light: { qualitySteps: 'steps' } } }
      )
    ).toThrow();
  }
});

it('accepts localized failures only while a validated worker is running', () => {
  expect(parseQaWorkerMessage('lane-running', false, 'test')).toEqual({ running: true });
  for (const message of ['lane-timeout', 'lane-assertion']) {
    expect(() => parseQaWorkerMessage(message, false, 'test')).toThrow(/object/u);
    expect(() => parseQaWorkerMessage(message, true, 'test')).toThrow(LocalLaneFailure);
  }
  expect(() => parseQaWorkerMessage('lane-running', true, 'test')).toThrow(/object/u);
  const completed = { ok: true, value: { steps: [] } };
  expect(() => parseQaWorkerMessage(completed, false, 'test')).toThrow(/validating/u);
  expect(parseQaWorkerMessage(completed, true, 'test')).toEqual({ value: completed.value });
});

it('keeps a serialized local error name fatal even after worker admission', () => {
  const error = { name: 'LocalLaneFailure', message: 'lane-timeout', stack: 'example' };
  const load = () => parseQaWorkerMessage({ ok: false, error }, true, 'test');
  expect(load).toThrow('lane-timeout');
  expect(load).not.toThrow(LocalLaneFailure);
});
