// @vitest-environment jsdom

import { expect, it } from 'vitest';

import { parseEffectRuntimeFrameResult } from './result-boundary';

const identity = {
  effectInstanceId: 'effect-1',
  requestId: 'request-1',
  sequenceId: 1,
  snapshotId: 'snapshot-1',
};

it('accepts an exact cache miss result and rejects extra boundary fields', () => {
  const result = {
    ...identity,
    code: 'cacheMiss',
    kind: 'error',
    missingRef: 'document',
  } as const;

  expect(parseEffectRuntimeFrameResult(result)).toEqual(result);
  expect(parseEffectRuntimeFrameResult({ ...result, source: '{}' })).toBeNull();
});

it('admits only fixed startup causes on terminal circuit refusals', () => {
  const result = {
    ...identity,
    code: 'circuitOpen',
    kind: 'error',
    startupFailureCode: 'crashed',
  } as const;
  expect(parseEffectRuntimeFrameResult(result)).toEqual(result);
  expect(parseEffectRuntimeFrameResult({ ...result, startupFailureCode: 'malformed' })).toEqual({
    ...result,
    startupFailureCode: 'malformed',
  });
  expect(
    parseEffectRuntimeFrameResult({ ...result, startupFailureCode: 'private path' })
  ).toBeNull();
  expect(parseEffectRuntimeFrameResult({ ...result, startupFailureCode: undefined })).toBeNull();
  expect(parseEffectRuntimeFrameResult({ ...result, code: 'timeout' })).toBeNull();
  expect(parseEffectRuntimeFrameResult({ ...result, message: 'private exception' })).toBeNull();
});

it('requires exact immutable-ref acknowledgements on successful frames', () => {
  const bitmap = { close() {}, height: 20, width: 20 } as ImageBitmap;
  const result = {
    ...identity,
    acknowledged: {
      assetSelectionId: 'b'.repeat(64),
      documentId: 'a'.repeat(64),
    },
    bitmap,
    height: 20,
    kind: 'frame',
    width: 20,
  } as const;

  expect(parseEffectRuntimeFrameResult(result)).toEqual(result);
  expect(parseEffectRuntimeFrameResult({ ...result, acknowledged: undefined })).toBeNull();
  expect(
    parseEffectRuntimeFrameResult({
      ...result,
      acknowledged: { ...result.acknowledged, unexpected: true },
    })
  ).toBeNull();
});

it('admits collateral renderer-reset markers only for known worker faults on the broker boundary', () => {
  const resetCodes = ['crashed', 'malformed', 'outputRejected', 'stale', 'timeout'] as const;
  for (const code of resetCodes) {
    const packet = { ...identity, code, kind: 'error', rendererReset: true } as const;
    expect(parseEffectRuntimeFrameResult(packet)).toBeNull();
    expect(parseEffectRuntimeFrameResult(packet, { allowRendererReset: false })).toBeNull();
    expect(parseEffectRuntimeFrameResult(packet, { allowRendererReset: true })).toEqual(packet);
  }

  const invalidCases: unknown[] = [
    { ...identity, code: 'timeout', kind: 'error', rendererReset: false },
    { ...identity, code: 'timeout', kind: 'error', rendererReset: undefined },
    { ...identity, code: 'timeout', kind: 'error', rendererReset: 1 },
    { ...identity, code: 'timeout', kind: 'error', rendererReset: 'true' },
    { ...identity, code: 'timeout', kind: 'error', rendererReset: true, extra: true },
    {
      ...identity,
      code: 'cacheMiss',
      kind: 'error',
      missingRef: 'document',
      rendererReset: true,
    },
    { ...identity, code: 'circuitOpen', kind: 'error', rendererReset: true },
    {
      ...identity,
      code: 'circuitOpen',
      kind: 'error',
      rendererReset: true,
      startupFailureCode: 'crashed',
    },
    { ...identity, code: 'inputRejected', kind: 'error', rendererReset: true },
    { ...identity, code: 'mediaDecodeFailed', kind: 'error', rendererReset: true },
    { ...identity, code: 'queueDepthExceeded', kind: 'error', rendererReset: true },
    { ...identity, code: 'resourceLimit', kind: 'error', rendererReset: true },
    {
      ...identity,
      acknowledged: { assetSelectionId: 'b'.repeat(64), documentId: 'a'.repeat(64) },
      bitmap: { close() {}, height: 20, width: 20 } as ImageBitmap,
      height: 20,
      kind: 'frame',
      rendererReset: true,
      width: 20,
    },
  ];
  for (const invalid of invalidCases) {
    expect(parseEffectRuntimeFrameResult(invalid, { allowRendererReset: true })).toBeNull();
  }
});
