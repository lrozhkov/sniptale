import { expect, it } from 'vitest';
import { createQuickEditAdvancedState } from '../../../features/video/review/advanced/defaults';
import { reviewAdvancedContentBaseline } from '../../../features/video/review/document';
import { planSequenceEdit } from '../../../features/video/review/montage/history';
import type { SequenceSource } from '../../../features/video/review/montage/model';
import { sequenceFixture } from '../../../features/video/review/montage/test-support';
import {
  buildProjectAssetMediaEntry,
  buildProjectExportMediaEntry,
  buildRecordingMediaEntry,
} from '../media-library/entry-mapping';
import type { StoredRecordingEntry } from '../recordings/contracts';
import type { VideoWorkspace } from './contracts';
import { areNewReviewSourcesAvailable } from './new-reference-admission';
import { assertSequenceSources, retainedSequenceSources } from './sequence-sources';

const fixture = sequenceFixture();
const screen: SequenceSource = { ...fixture.sources[0]!, mediaId: 'recording:A' };
const camera: SequenceSource = {
  ...screen,
  id: 'B',
  assetId: 'bytes-B',
  mediaId: 'recording:B',
  recording: { id: 'B', groupId: 'capture', role: 'camera' },
};
const trash = { storageClass: 'library', savedAt: 1, updatedAt: 3, trashedAt: 3 } as const;

function recording(source: SequenceSource): StoredRecordingEntry {
  return {
    id: source.id,
    assetId: source.assetId,
    filename: 'video.webm',
    mimeType: 'video/webm;codecs=vp9,opus',
    size: source.size,
    createdAt: 1,
    ...(source.recording
      ? { recordingGroup: { role: 'webcam', order: 1, groupId: 'capture', sourceLabel: null } }
      : {}),
  };
}

function transaction() {
  const tables = new Map<string, Map<string, unknown>>();
  function rows(name: string) {
    const table = tables.get(name) ?? new Map<string, unknown>();
    tables.set(name, table);
    return table;
  }
  const recordings = rows('recordings');
  const media = rows('media_library');
  for (const source of [screen, camera]) {
    const row = recording(source);
    const entry = buildRecordingMediaEntry(row);
    recordings.set(row.id, row);
    media.set(entry.id, entry);
  }
  const objectStore = (name: string) => ({ get: async (id: string) => rows(name).get(id) });
  return { objectStore, recordings, media, rows };
}

function workspace(first = screen): VideoWorkspace {
  const advanced = createQuickEditAdvancedState();
  return {
    aggregateId: 'review',
    formatVersion: 5,
    generation: 'generation',
    sourceMediaId: first.mediaId!,
    sourceAssetId: first.assetId,
    source: first,
    updatedAt: 1,
    createdAt: 1,
    revision: 1,
    history: [],
    cursor: 0,
    advanced,
    baseline: {
      sequence: { ...fixture, sources: [first] },
      annotations: [],
      edits: [],
      canvasComments: [],
      advancedContent: reviewAdvancedContentBaseline(advanced),
    },
  };
}

function history(source = camera) {
  const next = workspace();
  let i = 0;
  const ids = () => 'new' + ++i;
  const added = planSequenceEdit(
    next.baseline!.sequence!,
    { kind: 'insert', trackId: 'camera', source, time: 0, newTrack: true, ripple: false },
    ids
  )!;
  const removed = planSequenceEdit(added.after, { kind: 'delete-track', trackId: 'camera' }, ids)!;
  next.history = [
    { target: 'sequence', action: 'insert', id: 'add', at: 1, change: added.change },
    { target: 'sequence', action: 'delete-track', id: 'drop', at: 2, change: removed.change },
  ];
  return next;
}

it('checks retained media for every cursor and the released side before compacting', async () => {
  const tx = transaction();
  const next = history();
  for (const cursor of [0, 1, 2]) {
    next.cursor = cursor;
    expect(retainedSequenceSources(next)).toEqual([screen, camera]);
    await assertSequenceSources(tx, next);
  }
  const before = structuredClone(next);
  tx.recordings.delete('B');
  await expect(assertSequenceSources(tx, next)).rejects.toMatchObject({ code: 'missing-media' });
  await expect(assertSequenceSources(tx, workspace(), next)).rejects.toMatchObject({
    code: 'missing-media',
  });
  tx.recordings.set('B', recording(camera));
  await assertSequenceSources(tx, next);
  expect(next).toEqual(before);
});

it('retains the same group start in the recording row, catalogue and history', async () => {
  const tx = transaction();
  const row = recording(camera);
  const changed = { ...row, recordingGroup: { ...row.recordingGroup!, startedAt: 2 } };
  tx.recordings.set('B', changed);
  await expect(assertSequenceSources(tx, history())).rejects.toMatchObject({
    code: 'changed-source',
  });
  tx.media.set(camera.mediaId!, buildRecordingMediaEntry(changed));
  await expect(assertSequenceSources(tx, history())).rejects.toMatchObject({
    code: 'changed-source',
  });
  await assertSequenceSources(
    tx,
    history({ ...camera, recording: { ...camera.recording!, startedAt: 2 } })
  );
});

it('rejects source substitution and disagreements between the two sides of history', async () => {
  const tx = transaction();
  const next = history();
  const op = next.history[1]!;
  if (op.target !== 'sequence' || !op.change.sources) throw new Error('Expected removal');
  op.change.sources.before = [{ ...camera, hasAudio: false }];
  await expect(assertSequenceSources(tx, next)).rejects.toMatchObject({ code: 'changed-source' });
  const retained = history();
  for (const changed of [
    { ...screen, width: 42 },
    { ...screen, duration: 11 },
  ]) {
    await expect(assertSequenceSources(tx, workspace(changed), retained)).rejects.toMatchObject({
      code: 'changed-source',
    });
  }
  const { mediaId: _missing, ...unlinked } = camera;
  await expect(assertSequenceSources(tx, history(unlinked))).rejects.toMatchObject({
    code: 'invalid',
  });
});

it('checks the recording owner, physical bytes, video type and group provenance', async () => {
  const tx = transaction();
  const row = recording(camera);
  const entry = buildRecordingMediaEntry(row);
  for (const patch of [
    { id: 'C' },
    { size: 101 },
    { mimeType: 'video/mp4' },
    { assetId: 'bytes-C' },
    { recordingGroup: { ...row.recordingGroup, groupId: 'another-capture' } },
  ]) {
    tx.recordings.set(row.id, { ...row, ...patch });
    await expect(assertSequenceSources(tx, history())).rejects.toMatchObject({
      code: 'changed-source',
    });
  }
  tx.recordings.set(row.id, row);
  for (const patch of [{ id: 'alias' }, { size: 99 }, { mimeType: 'audio/webm' }]) {
    tx.media.set(entry.id, { ...entry, ...patch });
    await expect(assertSequenceSources(tx, history())).rejects.toMatchObject({
      code: 'changed-source',
    });
  }
  tx.media.set(entry.id, entry);
  for (const patch of [{ id: 'other' }, { groupId: 'other' }, { role: 'display' as const }]) {
    const next = history({ ...camera, recording: { ...camera.recording!, ...patch } });
    await expect(assertSequenceSources(tx, next)).rejects.toMatchObject({ code: 'changed-source' });
  }
});

it.each(['catalogue', 'recording'])(
  'keeps retained Trash rights local to the same generation and descriptor (%s)',
  async (mirror) => {
    const tx = transaction();
    const next = history();
    const row = recording(camera);
    const entry = buildRecordingMediaEntry(row);
    if (mirror === 'catalogue') tx.media.set(entry.id, { ...entry, lifecycle: trash });
    else tx.recordings.set(row.id, { ...row, lifecycle: trash });
    await assertSequenceSources(tx, next, next);
    await assertSequenceSources(tx, structuredClone(next), next);
    await expect(assertSequenceSources(tx, next)).rejects.toMatchObject({ code: 'missing-media' });
    await expect(assertSequenceSources(tx, next, workspace())).rejects.toMatchObject({
      code: 'missing-media',
    });
    await expect(
      assertSequenceSources(tx, history({ ...camera, id: 'alias' }), next)
    ).rejects.toMatchObject({
      code: 'missing-media',
    });
    await expect(
      assertSequenceSources(tx, next, { ...next, generation: 'retired' })
    ).rejects.toMatchObject({
      code: 'conflict',
    });
  }
);

it('resolves imported video and rendered output via their own durable rows', async () => {
  const tx = transaction();
  const asset = { id: 'A', assetId: 'bytes-A', mimeType: screen.mimeType, createdAt: 1, size: 100 };
  const rendered = {
    ...asset,
    id: 'B',
    assetId: 'bytes-B',
    projectId: 'original',
    filename: 'export.webm',
    duration: 12,
    width: 1920,
    height: 1080,
    fps: 30,
  };
  const imported = buildProjectAssetMediaEntry(asset);
  const output = buildProjectExportMediaEntry(rendered);
  tx.rows('project_assets').set(asset.id, asset);
  tx.rows('project_exports').set(rendered.id, rendered);
  tx.media.set(imported.id, imported);
  tx.media.set(output.id, output);
  const first = workspace({ ...screen, mediaId: imported.id });
  const second = history({ ...screen, id: 'B', mediaId: output.id, assetId: 'bytes-B' });
  await assertSequenceSources(tx, first);
  await assertSequenceSources(tx, second);
  tx.rows('project_assets').set(asset.id, { ...asset, assetId: 'other' });
  tx.rows('project_exports').set(rendered.id, { ...rendered, projectId: 'other' });
  await expect(assertSequenceSources(tx, first)).rejects.toMatchObject({ code: 'changed-source' });
  await expect(assertSequenceSources(tx, second)).rejects.toMatchObject({ code: 'changed-source' });
});

it('admits only project images with available originals for new sequence style references', async () => {
  const tx = transaction();
  const previous = workspace();
  const stores = {
    assets: tx.objectStore('project_assets'),
    media: tx.objectStore('media_library'),
  };
  const prepared = { assets: new Map(), libraryAudioClaims: [] };
  const poster = { id: 'frame', assetId: 'pixels', mimeType: 'image/png', createdAt: 1, size: 5 };
  const mirror = buildProjectAssetMediaEntry(poster);
  function styled(assetId: string) {
    const next = workspace();
    const background = { enabled: false, rememberedImage: { assetId, imageFit: 'cover' } } as const;
    const style = { id: 'style', start: 2, end: 4, appearance: { background } };
    const plan = planSequenceEdit(
      next.baseline!.sequence!,
      { kind: 'style', trackId: 'screen', replace: false, style },
      () => 'style'
    )!;
    next.history = [
      { target: 'sequence', action: 'style', id: 'style', at: 1, change: plan.change },
    ];
    return next;
  }
  const next = styled(mirror.id);
  const available = (before = previous) =>
    areNewReviewSourcesAvailable(next, before, stores, prepared);
  expect(await available()).toBe(false);
  tx.rows('project_assets').set(poster.id, { ...poster, mimeType: 'audio/webm' });
  expect(await available()).toBe(false);
  tx.rows('project_assets').set(poster.id, poster);
  expect(await available()).toBe(true);
  expect(await areNewReviewSourcesAvailable(styled('pixels'), previous, stores, prepared)).toBe(
    false
  );
  tx.media.set(mirror.id, { ...mirror, lifecycle: trash });
  expect(await available()).toBe(false);
  expect(await available(next)).toBe(true);
  tx.media.delete(mirror.id);
  tx.rows('project_assets').set(poster.id, { ...poster, originMediaId: 'original' });
  tx.media.set('original', { ...mirror, id: 'original', lifecycle: trash });
  expect(await available()).toBe(false);
});
