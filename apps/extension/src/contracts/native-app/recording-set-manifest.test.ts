import { expect, it } from 'vitest';
import eventsFixture from '../../features/video/project/recording-events/fixtures.json';
import { matchesRecordingSetManifest, parseRecordingSetManifest } from './recording-set-manifest';

const deliveryId = 'b'.repeat(32);
const primary = {
  key: '1'.repeat(32),
  role: 'screen',
  width: 1920,
  height: 1080,
  fpsNum: 30,
  fpsDen: 1,
  fileDurationUs: 7_600_000,
  audio: 'aac',
  totalBytes: 2_097_152,
  chunkCount: 4,
  sha256: 'a'.repeat(64),
  runs: [[400_000, 8_000_000, 0, 7_600_000]],
  audioRuns: [[400_000, 8_000_000, 0, 7_600_000]],
};
const windowSource = {
  ...primary,
  key: '2'.repeat(32),
  role: 'window',
  width: 1280,
  height: 720,
  fileDurationUs: 6_000_000,
  audio: 'none',
  totalBytes: 900_000,
  chunkCount: 2,
  sha256: 'b'.repeat(64),
  runs: [[1_000_000, 7_000_000, 0, 6_000_000]],
  audioRuns: [],
};
const camera = {
  ...windowSource,
  key: '3'.repeat(32),
  role: 'camera',
  width: 640,
  height: 480,
  totalBytes: 524_288,
  chunkCount: 1,
  sha256: 'c'.repeat(64),
  runs: [
    [0, 3_000_000, 0, 3_000_000],
    [5_000_000, 8_000_000, 3_000_000, 6_000_000],
  ],
};
const other = { ...camera, key: '4'.repeat(32), runs: [[0, 6_000_000, 0, 6_000_000]] };
const manifest = {
  version: 1,
  deliveryId,
  revision: 1,
  primaryKey: primary.key,
  durationUs: 8_000_000,
  chunkBytes: 524_288,
  openEditor: true,
  members: [primary, windowSource, camera, other],
  cursor: null,
  events: null,
};

function accepted(patch: Record<string, unknown>) {
  return matchesRecordingSetManifest(JSON.stringify({ ...manifest, ...patch }), deliveryId);
}

async function digest(text: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}

it('matches the Desktop vector with an early camera, a gap and repeated file contents', async () => {
  const text = JSON.stringify(manifest);
  expect(matchesRecordingSetManifest(text, deliveryId)).toBe(true);
  expect(parseRecordingSetManifest(text, deliveryId)).toEqual(manifest);
  expect(parseRecordingSetManifest(text, 'c'.repeat(32))).toBeNull();
  expect(parseRecordingSetManifest(text + ' ', deliveryId)).toBeNull();
  expect(text.length).toBe(1511);
  expect(await digest(text)).toBe(
    '9a25ee544c6ee4187d40e621be02dbd98fbf2940b105433c003cbd46ca3d6e84'
  );
  expect(await digest('ds1.' + primary.key)).toBe(
    'cba22f59c50574dc362316ecb3e113b31b3272a4cb5a33a96fb737342e930520'
  );
});

it('bounds all files together, including four separately rounded last chunks', () => {
  const sizes = [8_589_934_589, 1, 1, 1];
  const members = manifest.members.map((member, index) => ({
    ...member,
    totalBytes: sizes[index]!,
    chunkCount: index ? 1 : 16_384,
  }));
  expect(accepted({ members })).toBe(true);
  members[3]!.totalBytes++;
  expect(accepted({ members })).toBe(false);
  members[3]!.totalBytes--;
  expect(accepted({ members, chunkBytes: 1 })).toBe(false);
  const tiny = { ...windowSource, totalBytes: 1, chunkCount: 1 };
  const full = { ...primary, totalBytes: 16_386, chunkCount: 16_386 };
  expect(accepted({ chunkBytes: 1, members: [full, tiny] })).toBe(true);
  full.chunkCount++;
  full.totalBytes++;
  expect(accepted({ chunkBytes: 1, members: [full, tiny] })).toBe(false);
});

it('checks every required field, the primary, roles, keys and capture limits', () => {
  for (const key of Object.keys(manifest)) expect(accepted({ [key]: undefined })).toBe(false);
  for (const key of Object.keys(primary)) {
    expect(accepted({ members: [{ ...primary, [key]: undefined }, camera] })).toBe(false);
  }
  for (const patch of [
    { version: 2 },
    { revision: 2 },
    { primaryKey: camera.key },
    { durationUs: 43_200_000_001 },
    { chunkBytes: 524_289 },
    { openEditor: 1 },
    { members: null },
    { members: [primary] },
    { members: [...manifest.members, other] },
    { members: [primary, camera, camera] },
    { members: [primary, camera, windowSource] },
    { members: [primary, { ...windowSource, role: 'screen' }] },
    { members: [primary, { ...camera, audio: 'aac', audioRuns: camera.runs }] },
    { members: [primary, { ...camera, audioRuns: camera.runs }] },
    { members: [primary, { ...camera, key: 'G'.repeat(32) }] },
  ])
    expect(accepted(patch)).toBe(false);
  for (const patch of [
    { role: 'camera' },
    { role: 'microphone' },
    { audio: 'unknown' },
    { audioRuns: [] },
    { width: 7681 },
    { height: 4321 },
    { fpsNum: 61 },
    { fpsDen: 0 },
    { fpsDen: 2 ** 32 },
    { fileDurationUs: 43_200_000_001 },
    { totalBytes: 0 },
    { chunkCount: 3 },
    { sha256: 'A'.repeat(64) },
    { path: 'unexpected' },
  ])
    expect(accepted({ members: [{ ...primary, ...patch }, camera] })).toBe(false);
});

it('admits separate AAC coverage and either compact or discontinuous presentation times', () => {
  const main = {
    ...primary,
    role: 'region',
    fpsNum: 30_000,
    fpsDen: 1001,
    runs: [
      [400_000, 800_000, 0, 400_000],
      [1_000_000, 8_000_000, 600_000, 7_600_000],
    ],
  };
  expect(accepted({ members: [main, camera] })).toBe(true);
  const silent = { ...main, role: 'window', audio: 'none', audioRuns: [] };
  const runs = [camera.runs[0], [5_000_000, 8_000_000, 5_000_000, 8_000_000]];
  expect(accepted({ members: [silent, { ...camera, fileDurationUs: 8_000_000, runs }] })).toBe(
    true
  );
  const many = Array.from({ length: 256 }, (_, i) => [i, i + 1, i, i + 1]);
  expect(accepted({ members: [{ ...primary, runs: many, audioRuns: many }, camera] })).toBe(true);
  many.push([256, 257, 256, 257]);
  expect(accepted({ members: [{ ...primary, runs: many }, camera] })).toBe(false);
});

it('rejects overlaps, mismatched lengths and unsafe or missing time boundaries', () => {
  for (const runs of [
    null,
    [],
    [[0, 0, 0, 0]],
    [[-1, 1, 0, 2]],
    [[0, 1, -1, 0]],
    [[0, 2, 0, 1]],
    [[0, 2, 0]],
    [[0, 1.5, 0, 1.5]],
    [[0, 2 ** 53, 0, 2 ** 53]],
    [[0, 6_000_001, 0, 6_000_001]],
    [[7_000_000, 8_000_001, 0, 1_000_001]],
    [camera.runs[0], [2_999_999, 3_000_000, 3_000_000, 3_000_001]],
    [camera.runs[0], [5_000_000, 6_000_000, 2_999_999, 3_999_999]],
  ])
    expect(accepted({ members: [primary, { ...camera, runs }] })).toBe(false);
});

it('admits only finalized descriptors in their canonical field order', () => {
  const cursor = {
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
  };
  const events = eventsFixture.descriptor;
  expect(accepted({ cursor, events })).toBe(true);
  expect(accepted({ cursor: { ...cursor, finalized: false } })).toBe(false);
  expect(accepted({ events: { ...events, finalized: false } })).toBe(false);
  const { state, ...rest } = cursor;
  expect(accepted({ cursor: { state, ...rest } })).toBe(false);
  expect(accepted({ events: { ...events, totalBytes: -1 } })).toBe(false);
});
