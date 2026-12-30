import { delivery, digest, limits, makeOffer, recipient } from './fixtures.test-support';
import { expect, it } from 'vitest';
import {
  identifyRecordingSet,
  randomSetKey,
  readSetClaim,
  setDigest,
  setIdentityKey,
} from './identity';

it('matches the Desktop primary ID and pins the destination without the transient lease', () => {
  expect(delivery.recordingIds[0]).toBe(
    'recording-cba22f59c50574dc362316ecb3e113b31b3272a4cb5a33a96fb737342e930520'
  );
  expect(delivery.totalBytes).toBe(12);
  for (const key of Object.keys(recipient)) {
    const changed = { ...recipient, [key]: 'other' };
    expect(setDigest(changed, makeOffer().deliveryId)).not.toBe(delivery.binding);
  }
  expect(
    identifyRecordingSet(recipient, { ...makeOffer(), controllerLeaseId: 'lease-2' }, limits)
  ).toEqual(delivery);
  expect(randomSetKey()).toMatch(/^[a-f0-9]{32}$/);
});

it('rejects substitutions, offers with a disabled history and smaller negotiated limits', () => {
  const offer = makeOffer();
  const identify = (patch: Partial<typeof offer>) =>
    identifyRecordingSet(recipient, { ...offer, ...patch }, limits);
  expect(() => identify({ manifestSha256: digest('other') })).toThrow();
  expect(() => identify({ manifestJson: '{}' })).toThrow();
  const history = makeOffer({
    cursor: {
      format: 'cursor-trajectory-v1',
      formatVersion: 1,
      algorithm: 'sed-window-v1',
      encoding: 'json-ascii-int-v1',
      trajectoryId: 'd'.repeat(32),
      state: 'complete',
      finalized: true,
      totalBlocks: 1,
      totalRecords: 3,
      totalSamples: 1,
      totalBytes: 1000,
      streamSha256: 'b'.repeat(64),
    },
  });
  expect(() => identify(history)).toThrow(
    expect.objectContaining({ reason: 'unsupported-capability' })
  );
  expect(() =>
    identifyRecordingSet(recipient, history, limits, (kind) => kind === 'events')
  ).toThrow();
  const admitted = identifyRecordingSet(recipient, history, limits, (kind) => kind === 'cursor');
  expect(admitted.historyLease).toBe(history.controllerLeaseId);
  expect(admitted.binding).toBe(delivery.binding);
  for (const key of ['maxChunkBytes', 'maxFps', 'maxHeight', 'maxWidth', 'maxRecordingBytes'])
    expect(() => identifyRecordingSet(recipient, offer, { ...limits, [key]: 1 })).toThrow();
  const key = setIdentityKey(delivery.binding);
  const retired = { key, stage: 'retired' };
  expect(readSetClaim(undefined, delivery.binding)).toBeNull();
  expect(readSetClaim(retired, delivery.binding)).toEqual(retired);
  expect(() => readSetClaim({ ...retired, extra: true }, delivery.binding)).toThrow();
  expect(() => readSetClaim(retired, 'other')).toThrow();
});
