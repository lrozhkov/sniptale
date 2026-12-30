import { describe, expect, it } from 'vitest';

import { parseVideoPreviewCacheRecord } from './model';

const DIGEST_A = `sha256:${'a'.repeat(64)}`;
const DIGEST_B = `sha256:${'b'.repeat(64)}`;

function createRecord() {
  return {
    byteLength: 999,
    codec: 'avc1.42E01E',
    contentRevision: DIGEST_A,
    createdAt: 100,
    fps: 30,
    height: 2160,
    lastAccessedAt: 200,
    mimeType: 'video/mp4',
    projectId: 'project-1',
    range: { endFrame: 120, startFrame: 0 },
    schemaVersion: 2,
    segments: [
      {
        blob: new Blob(['first'], { type: 'video/mp4' }),
        endFrame: 60,
        fingerprint: DIGEST_B,
        index: 0,
        startFrame: 0,
      },
    ],
    storageKey: DIGEST_A,
    width: 3840,
  };
}

describe('video preview cache record boundary', () => {
  it('validates unknown rows and recomputes byte length from segment blobs', () => {
    const parsed = parseVideoPreviewCacheRecord(createRecord());

    expect(parsed).toEqual({ ...createRecord(), byteLength: 5 });
  });

  it('rejects malformed digests, media, dimensions, ranges, and duplicate segments', () => {
    const record = createRecord();
    const malformed = [
      { ...record, contentRevision: 'a'.repeat(64) },
      { ...record, codec: 'avc1.invalid' },
      { ...record, mimeType: 'text/plain' },
      { ...record, width: 3839 },
      { ...record, range: { startFrame: 120, endFrame: 0 } },
      { ...record, segments: [record.segments[0], record.segments[0]] },
      {
        ...record,
        segments: [record.segments[0], { ...record.segments[0], index: 1, startFrame: 30 }],
      },
    ];

    for (const value of malformed) expect(parseVideoPreviewCacheRecord(value)).toBeNull();
  });
});

it('admits export-only WebM records without weakening the preview format boundary', () => {
  const base = createRecord();
  const record = {
    ...base,
    purpose: 'export',
    codec: 'vp8',
    mimeType: 'video/webm',
    segments: [{ ...base.segments[0], blob: new Blob(['chunk'], { type: 'video/webm' }) }],
  };
  expect(parseVideoPreviewCacheRecord(record)).toMatchObject({
    purpose: 'export',
    codec: 'vp8',
    byteLength: 5,
  });
  expect(parseVideoPreviewCacheRecord({ ...record, purpose: undefined })).toBeNull();
  expect(parseVideoPreviewCacheRecord({ ...record, segments: base.segments })).toBeNull();
  expect(parseVideoPreviewCacheRecord({ ...record, codec: 'avc1.42E01E' })).toBeNull();
  const av1 = { ...record, codec: 'av01.0.08M.08' };
  expect(parseVideoPreviewCacheRecord(av1)).toMatchObject({ codec: av1.codec, purpose: 'export' });
  expect(parseVideoPreviewCacheRecord({ ...av1, purpose: undefined })).toBeNull();
  expect(parseVideoPreviewCacheRecord({ ...base, purpose: 'export', codec: av1.codec })).toBeNull();
  for (const codec of [
    'av01.0.02M.08',
    'av01.0.08H.08',
    'av01.0.08M.10',
    'av01.1.08M.08',
    'av1',
    'av01.0.08M.08.',
  ])
    expect(parseVideoPreviewCacheRecord({ ...av1, codec })).toBeNull();
});

it('admits bounded unique opaque media identities only for export records', () => {
  const base = createRecord();
  const entry = {
    ...base,
    purpose: 'export',
    mediaDependencies: ['recording:original', 'project-asset:watermark'],
  };
  expect(parseVideoPreviewCacheRecord(entry)?.mediaDependencies).toEqual([
    'project-asset:watermark',
    'recording:original',
  ]);
  expect(parseVideoPreviewCacheRecord({ ...entry, purpose: undefined })).toBeNull();
  expect(
    parseVideoPreviewCacheRecord({ ...entry, mediaDependencies: ['duplicate', 'duplicate'] })
  ).toBeNull();
  expect(parseVideoPreviewCacheRecord({ ...entry, mediaDependencies: [''] })).toBeNull();
});
