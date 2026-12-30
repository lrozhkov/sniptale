import { expect, it } from 'vitest';
import eventsFixture from '../../features/video/project/recording-events/fixtures.json';
import { parseNativeAppInboundMessage } from './parser';
import { parseRecordingSetMessage } from './parser-recording-set';

const identity = {
  protocolVersion: 2,
  controllerLeaseId: 'lease-1',
  deliveryId: 'd'.repeat(32),
  revision: 1,
  manifestSha256: 'a'.repeat(64),
  acceptId: 'c'.repeat(32),
};
const key = '1'.repeat(32);
const source = {
  key,
  role: 'screen',
  width: 1280,
  height: 720,
  fpsNum: 30,
  fpsDen: 1,
  fileDurationUs: 1_000_000,
  audio: 'none',
  totalBytes: 4,
  chunkCount: 2,
  sha256: 'e'.repeat(64),
  runs: [[0, 1_000_000, 0, 1_000_000]],
  audioRuns: [],
};
const manifestJson = JSON.stringify({
  version: 1,
  deliveryId: identity.deliveryId,
  revision: 1,
  primaryKey: key,
  durationUs: 1_000_000,
  chunkBytes: 3,
  openEditor: false,
  members: [source, { ...source, key: '2'.repeat(32), role: 'camera' }],
  cursor: null,
  events: null,
});
const offer = { ...identity, type: 'app.recording.set.offer', acceptId: null, manifestJson };
const withdraw = { ...identity, type: 'app.recording.set.withdraw' };
const chunk = {
  ...identity,
  type: 'app.recording.set.chunk',
  requestId: 'f'.repeat(32),
  key,
  chunkIndex: 1,
  chunkByteOffset: 3,
  chunkRawBytes: 1,
  chunkSha256: 'b'.repeat(64),
  base64: 'Zg==',
};
const message = {
  type: 'app.recording.events.available',
  protocolVersion: 2,
  controllerLeaseId: identity.controllerLeaseId,
  recordingId: 'recording-' + 'e'.repeat(64),
  eventStreamId: eventsFixture.eventStreamId,
  videoSha256: source.sha256,
  descriptor: eventsFixture.descriptor,
};
const history = { ...identity, type: 'app.recording.set.history', key, message };

function reject(value: unknown) {
  expect(parseNativeAppInboundMessage(value)).toMatchObject({ ok: false });
}

it('routes only the four inbound set messages with exact fields', () => {
  for (const value of [
    offer,
    { ...offer, acceptId: identity.acceptId },
    withdraw,
    { ...withdraw, acceptId: null },
    chunk,
    history,
  ]) {
    expect(parseNativeAppInboundMessage(value)).toStrictEqual({ ok: true, value });
    reject({ ...value, recordingId: message.recordingId });
    for (const field of Object.keys(value)) {
      const missing: Record<string, unknown> = { ...value };
      delete missing[field];
      reject(missing);
    }
  }
  expect(parseRecordingSetMessage(null).ok).toBe(false);
  for (const patch of [
    { type: 'app.recording.set.ack' },
    { type: 'extension.recording.set.chunkRequest' },
    { type: 'app.recording.set.unknown' },
    { protocolVersion: 3 },
    { controllerLeaseId: 'invalid/lease' },
    { deliveryId: 'D'.repeat(32) },
    { revision: 2 },
    { manifestSha256: 'a'.repeat(63) },
    { acceptId: 'a'.repeat(31) },
  ])
    reject({ ...withdraw, ...patch });
});

it('rejects a noncanonical recording set without changing capture', () => {
  expect(parseNativeAppInboundMessage(offer)).toStrictEqual({ ok: true, value: offer });
  for (const invalid of [
    null,
    '{',
    'null',
    ' '.repeat(921_601),
    manifestJson + '\n',
    manifestJson.replace('{', '{"version":1,'),
    manifestJson.replace('1280', '1.28e3'),
    manifestJson.replace('screen', 'scr\\u0065en'),
    manifestJson.replace('"width":1280,"height":720', '"height":720,"width":1280'),
    manifestJson.replace('"events":null', '"events":null,"opaque":true'),
  ])
    reject({ ...offer, manifestJson: invalid });
  reject({ ...offer, deliveryId: 'f'.repeat(32) });
  expect(parseNativeAppInboundMessage(offer, 900 * 1024 + 1)).toMatchObject({
    ok: false,
    reason: 'oversized-payload',
  });
  const single = {
    type: 'app.recording.stopped',
    protocolVersion: 2,
    controllerLeaseId: identity.controllerLeaseId,
    recordingId: 'standalone',
    durationMs: 2000,
    filename: 'capture.mp4',
    mimeType: 'video/mp4',
    totalBytes: 524289,
    width: 1280,
    height: 720,
    fps: 30,
    chunkCount: 2,
    sha256: 'd'.repeat(64),
    telemetry: null,
    openEditor: true,
  };
  expect(parseNativeAppInboundMessage(single)).toStrictEqual({ ok: true, value: single });
});

it('bounds chunk positions and requires exact canonical base64 before dispatch', () => {
  const full = {
    ...chunk,
    chunkIndex: 0,
    chunkByteOffset: 0,
    chunkRawBytes: 524_288,
    base64: btoa('x'.repeat(524_288)),
  };
  expect(parseNativeAppInboundMessage(full).ok).toBe(true);
  for (const patch of [
    { acceptId: null },
    { key: '' },
    { requestId: 'not-an-id' },
    { chunkIndex: 0 },
    { chunkIndex: -1 },
    { chunkIndex: 2 },
    { chunkIndex: 16_386, chunkByteOffset: 16_386 },
    { chunkByteOffset: 0 },
    { chunkByteOffset: 524_289 },
    { chunkIndex: 16_384, chunkByteOffset: 8_589_934_592 },
    { chunkRawBytes: 0 },
    { chunkRawBytes: 524_289 },
    { chunkRawBytes: 2 },
    { chunkSha256: 'C'.repeat(64) },
    { base64: 'Zg' },
    { base64: 'Zh==' },
    { base64: '****' },
    { base64: 'x'.repeat(700_001) },
  ])
    reject({ ...chunk, ...patch });
});

it('keeps history inside the current set envelope and rejects nested handshakes', () => {
  reject({ ...history, acceptId: null });
  reject({ ...history, key: 'unknown' });
  reject({ ...history, message: offer });
  for (const patch of [
    { controllerLeaseId: 'other' },
    { protocolVersion: 1 },
    { recordingId: 'ds1.' + key },
    { eventStreamId: key },
    { descriptor: { ...message.descriptor, finalized: false } },
    { key },
  ])
    reject({ ...history, message: { ...message, ...patch } });
});
