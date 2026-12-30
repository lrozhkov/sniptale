import { createReviewPrivacy } from '../../features/video/review/annotation-effects/shape';
import { SpeedRamp } from '../../features/video/review/speed-ramp';
import { linkSequenceContent } from '../../features/video/review/montage/links';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import { projectSequenceVisuals } from '../../features/video/review/montage/materials';
import '../../composition/persistence/infrastructure/indexed-db/fake-indexed-db.test-support';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { betaV1Fixture } from '../../composition/persistence/infrastructure/indexed-db/fixtures/beta-v1';
import { createReviewWorkspaceStoreFixture } from '../../composition/persistence/review-workspaces/store.test-support';
import {
  commitVideoWorkspace,
  createVideoWorkspaceProject,
  moveVideoWorkspaceHistory,
  readVideoWorkspace,
  readVideoWorkspaceOpening,
  saveVideoWorkspaceAdvanced,
  saveVideoWorkspaceDraft,
  saveVideoWorkspaceSnapshot,
} from '../../composition/persistence/review-workspaces/store';
import type { VideoWorkspaceOpening } from '../../composition/persistence/review-workspaces/contracts';
import { planRecordingGroup, planSequenceEdit } from '../../features/video/review/montage/history';
import { buildRecordingMediaEntry } from '../../composition/persistence/media-library/entry-mapping';
import { listVideoProjectsForEditing } from '../../composition/persistence/review-workspaces/summaries';
import { visibleReviewNotes } from '../../features/video/review/jobs';
import type { SequenceSource } from '../../features/video/review/montage/model';
import { createVideoReviewSession } from './session';
import type { ReviewSessionPersistence } from './session-types';

const database = vi.hoisted(() => vi.fn());
vi.mock('../../composition/persistence/infrastructure/indexed-db/core', async (load) => ({
  ...(await load<typeof import('../../composition/persistence/infrastructure/indexed-db/core')>()),
  initDB: database,
}));
vi.mock('../../composition/persistence/infrastructure/indexed-db/mutation', () => ({
  runWithIndexedDbMutation: async (run: (db: unknown) => Promise<unknown>) => run(await database()),
}));
vi.mock('../../composition/persistence/assets/opfs-store', async (load) => ({
  ...(await load<typeof import('../../composition/persistence/assets/opfs-store')>()),
  listReadyJournals: vi.fn(async () => []),
}));

const aggregateId = 'recording:quick-project:montage';
const trackId = 'initial-track';
const a: SequenceSource = {
  id: 'A',
  mediaId: 'recording:beta-v1-recording',
  assetId: 'beta-v1-recording-asset',
  duration: 12,
  width: 1280,
  height: 720,
  mimeType: 'video/webm',
  size: 15,
  hasAudio: true,
};
const b: SequenceSource = {
  ...a,
  id: 'B',
  mediaId: 'recording:b',
  assetId: 'b-asset',
  duration: 4,
  hasAudio: false,
};
const insert = {
  kind: 'insert',
  trackId,
  source: b,
  time: 12,
  newTrack: false,
  ripple: true,
} as const;
const libraryInsert = {
  kind: 'insert',
  trackId,
  mediaId: b.mediaId!,
  time: 2,
  newTrack: false,
  ripple: true,
  mute: false,
  expected: { id: b.id, duration: b.duration },
} as const;
const removeA = { kind: 'remove', trackId, clipId: 'initial-clip', ripple: true } as const;

beforeEach(() => {
  const { database: db, rows } = createReviewWorkspaceStoreFixture(() => false);
  database.mockResolvedValue(db);
  rows.get('media_library')!.set(b.mediaId!, {
    ...betaV1Fixture.records.media_library[0],
    id: b.mediaId,
    duration: b.duration,
    source: { kind: 'recording', recordingId: 'b' },
  });
  rows.get('recordings')!.set('b', {
    ...betaV1Fixture.records.recordings[0],
    id: 'b',
    assetId: b.assetId,
  });
});
afterEach(() => vi.clearAllMocks());

async function open() {
  return readVideoWorkspaceOpening({
    aggregateId,
    sourceMediaId: a.mediaId!,
    expectedSourceAssetId: a.assetId,
    source: a,
    sequenceSource: a,
  });
}

function mount(opening: VideoWorkspaceOpening) {
  const publishDelta = vi.fn<NonNullable<ReviewSessionPersistence['publishVideoWorkspaceDelta']>>();
  const save = vi.fn(saveVideoWorkspaceSnapshot);
  const append = vi.fn(commitVideoWorkspace);
  const onFirstSave = vi.fn();
  const create = vi.fn(createVideoWorkspaceProject);
  const session = createVideoReviewSession(
    opening.snapshot,
    {
      readVideoWorkspace,
      saveVideoWorkspaceAdvanced,
      saveVideoWorkspaceDraft,
      moveVideoWorkspaceHistory,
      createVideoWorkspaceProject: create,
      commitVideoWorkspace: append,
      saveVideoWorkspaceSnapshot: save,
      publishVideoWorkspaceDelta: publishDelta,
      onFirstSave,
    },
    opening.original
  );
  session.setAutosaveEnabled(false);
  const current = () => session.getSnapshot().document.sequence!;
  const clips = () => current().tracks[0]!.clips;
  return { session, publishDelta, save, append, onFirstSave, create, current, clips };
}

async function reopen() {
  const snapshot = await readVideoWorkspace(aggregateId);
  expect(snapshot?.storageFormatVersion).toBe(8);
  return mount({ snapshot: snapshot! });
}

it('saves the chosen group with its real microphone, then reopens, undoes and removes the displays', async () => {
  const { database: db, rows } = createReviewWorkspaceStoreFixture(() => false);
  database.mockResolvedValue(db);
  function member(
    item: SequenceSource,
    id: string,
    order: number,
    microphone = false
  ): SequenceSource {
    const role = microphone ? ('microphone' as const) : ('display' as const);
    const row = {
      id,
      assetId: item.assetId,
      filename: id + '.webm',
      createdAt: 1,
      size: item.size,
      mimeType: microphone ? 'audio/webm' : 'video/webm',
      recordingGroup: { role, groupId: 'group', order, sourceLabel: null },
    };
    const media = buildRecordingMediaEntry(row);
    rows.get('recordings')!.set(id, row);
    rows.get('media_library')!.set(media.id, media);
    return {
      ...item,
      mediaId: media.id,
      recording: { id, role, groupId: 'group' },
      ...(microphone ? { width: 0, height: 0, mimeType: 'audio/webm' } : {}),
    };
  }
  const first = member(a, 'beta-v1-recording', 0);
  const second = member(b, 'b', 1);
  const sound = member({ ...a, id: 'M', assetId: 'mic-asset' }, 'mic', 2, true);
  const opening = await readVideoWorkspaceOpening({
    aggregateId,
    sourceMediaId: first.mediaId!,
    expectedSourceAssetId: first.assetId,
    source: first,
    sequenceSource: first,
  });
  const owner = mount(opening);
  const plan = planRecordingGroup(
    owner.current(),
    [
      { source: second, offset: 2 },
      { source: sound, offset: -1 },
    ],
    () => crypto.randomUUID()
  );
  await owner.session.commit({
    id: 'group',
    at: 1,
    target: 'sequence',
    action: 'insert',
    change: plan.change,
  });
  expect(owner.current()).toEqual(plan.after);
  expect(owner.save).not.toHaveBeenCalled();
  await owner.session.saveBuffered();
  await owner.session.dispose();
  const saved = await reopen();
  expect(saved.current()).toEqual(plan.after);
  await saved.session.history('undo');
  expect(saved.current().sources).toEqual([first]);
  await saved.session.history('redo');
  for (const track of plan.after.tracks)
    await saved.session.commitSequence({ kind: 'delete-track', trackId: track.id });
  await saved.session.saveBuffered();
  expect(saved.current().sources).toEqual([sound]);
  const [project] = await listVideoProjectsForEditing(sound.mediaId!);
  expect(project?.placements).toMatchObject([{ mediaId: sound.mediaId, clips: 0, sounds: 1 }]);
  await saved.session.commitSequence({
    ...insert,
    source: second,
    time: 0,
    newTrack: true,
    ripple: false,
  });
  await saved.session.saveBuffered();
  const [withVideo] = await listVideoProjectsForEditing(sound.mediaId!);
  expect(withVideo?.sourceMediaId).toBe(second.mediaId);
  expect(withVideo?.aggregateId).toBe(aggregateId);
  await saved.session.dispose();
});

it('refuses late source replacement and preserves one reversible replacement after reopen', async () => {
  const owner = mount(await open());
  const source = { ...b, duration: a.duration, hasAudio: true };
  const replace = {
    kind: 'replace-source',
    sourceId: a.id,
    mediaId: b.mediaId!,
    expected: { id: b.id, duration: source.duration },
  } as const;
  const read = Promise.withResolvers<SequenceSource>();
  const late = owner.session.commitSequence(replace, { prepareInsert: () => read.promise });
  await owner.session.commitSequence({ kind: 'split', trackId, clipId: 'initial-clip', time: 4 });
  read.resolve(source);
  await expect(late).rejects.toThrow('stale');
  expect(owner.current().sources).toEqual([a]);
  await owner.session.commitSequence(replace, { prepareInsert: async () => source });
  await owner.session.saveBuffered();
  await owner.session.dispose();
  const next = await reopen();
  expect(next.current().sources).toEqual([source]);
  expect(next.clips().map((item) => item.sourceId)).toEqual(['B', 'B']);
  await next.session.history('undo');
  expect(next.current().sources).toEqual([a]);
  await next.session.history('redo');
  expect(next.current().sources).toEqual([source]);
  await next.session.dispose();
});

it('rejects a prepared insert after the timeline changes', async () => {
  const { session, clips } = mount(await open());
  const read = Promise.withResolvers<SequenceSource>();
  const delayed = session.commitSequence(libraryInsert, { prepareInsert: () => read.promise });
  await session.commitSequence({ kind: 'split', trackId, clipId: 'initial-clip', time: 7 });
  read.resolve(b);
  await expect(delayed).rejects.toThrow('stale');
  expect(clips().map((clip) => clip.start)).toEqual([0, 7]);
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
  await session.dispose();
});

it('retries a failed library insert as one undoable edit', async () => {
  const { session, clips } = mount(await open());
  const prepareInsert = vi.fn(async () => b).mockRejectedValueOnce(new Error('missing-media'));
  await expect(session.commitSequence(libraryInsert, { prepareInsert })).rejects.toThrow(
    'missing-media'
  );
  await expect(
    session.commitSequence(libraryInsert, { prepareInsert: async () => a })
  ).rejects.toThrow('changed-source');
  await expect(
    session.commitSequence(libraryInsert, {
      prepareInsert: async () => ({ ...b, duration: b.duration + 1 }),
    })
  ).rejects.toThrow('changed-source');
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
  await session.commitSequence(libraryInsert, { prepareInsert });
  expect(prepareInsert).toHaveBeenLastCalledWith(b.mediaId, expect.any(AbortSignal));
  const accepted = clips();
  expect(accepted.map((clip) => [clip.sourceId, clip.start])).toEqual([
    ['A', 0],
    ['B', 2],
    ['A', 6],
  ]);
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
  await session.history('undo');
  expect(clips()).toHaveLength(1);
  await session.history('redo');
  expect(clips()).toEqual(accepted);
  await session.dispose();
});

it('opens one source without writing, saves A B and appends A with stable occurrences through redo', async () => {
  const first = mount(await open());
  expect(first.clips()).toMatchObject([{ sourceId: 'A', occurrenceId: 'initial-occurrence' }]);
  expect(await readVideoWorkspace(aggregateId)).toBeNull();
  await first.session.commitSequence(insert);
  expect(first.clips().map((clip) => clip.sourceId)).toEqual(['A', 'B']);
  expect(first.save).not.toHaveBeenCalled();
  await first.session.saveBuffered();
  expect(first.save).toHaveBeenCalledOnce();
  expect(first.onFirstSave).toHaveBeenCalledOnce();
  expect(first.publishDelta).not.toHaveBeenCalled();
  await first.session.dispose();

  const next = await reopen();
  const secondA = planSequenceEdit(next.current(), { ...insert, time: 16, source: a }, () =>
    crypto.randomUUID()
  )!;
  await next.session.commitDurable({
    id: 'return',
    at: 2,
    target: 'sequence',
    action: 'insert',
    change: secondA.change,
  });
  expect(next.append).toHaveBeenCalledOnce();
  expect(next.clips().map((clip) => clip.sourceId)).toEqual(['A', 'B', 'A']);
  expect(next.clips()[0]!.occurrenceId).not.toBe(next.clips()[2]!.occurrenceId);
  await next.session.history('start');
  expect(next.clips()).toHaveLength(1);
  await next.session.history('redo');
  await next.session.history('redo');
  expect(next.current()).toEqual(secondA.after);
  await next.session.history('undo');
  await next.session.saveBuffered();
  expect(next.publishDelta).not.toHaveBeenCalled();
  await next.session.dispose();
  const saved = await reopen();
  expect(saved.clips()).toHaveLength(2);
  await saved.session.history('redo');
  expect(saved.current()).toEqual(secondA.after);
  await saved.session.dispose();
});

it('preserves note identity and undo when deleting the final video yields an empty project', async () => {
  const opening = await open();
  opening.snapshot.workspace.advanced.ui.review = { clock: 0, jobs: [] };
  const { session } = mount(opening);
  const note = { id: 'marker', anchor: { kind: 'point' as const, time: 1 }, text: 'Check' };
  await session.commit({ id: 'n', at: 1, target: 'annotation', before: null, after: note });
  const saved = session.getSnapshot();
  const review = saved.snapshot.workspace.advanced.ui.review;
  expect(review?.jobs).toMatchObject([{ id: note.id }]);
  await session.commitSequence(removeA);
  const empty = session.getSnapshot();
  expect(empty.document.sequence?.sources).toEqual([]);
  expect(empty.document.annotations).toEqual([note]);
  expect(visibleReviewNotes(empty.document, 0, review)).toEqual([]);
  expect(empty.snapshot.workspace.advanced.ui.review).toEqual(review);
  await session.saveBuffered();
  await session.dispose();
  const reopened = await reopen();
  await reopened.session.history('undo');
  const restored = reopened.session.getSnapshot();
  expect(restored.document).toEqual(saved.document);
  expect(visibleReviewNotes(restored.document, 12, review)).toEqual([note]);
  expect(restored.snapshot.workspace.advanced.ui.review).toEqual(review);
  await reopened.session.dispose();
});

it('saves one framing group after a locked refusal, lost acknowledgement and retry', async () => {
  const owner = mount(await open());
  const { session, current, save } = owner;
  await session.commitSequence({ kind: 'framing-default', fit: 'cover' });
  await session.commitSequence({ ...insert, time: 0, newTrack: true, trackId: 'other' });
  const clips = current().tracks.map((track) => track.clips[0]!);
  expect(clips.map((clip) => clip.framing)).toEqual([undefined, { fit: 'cover' }]);
  const crop = { x: 0, y: 0, width: 1, height: 0.2 };
  const command = {
    kind: 'clip-framing' as const,
    changes: clips.map((clip) => ({ clipId: clip.id, value: { ...clip.framing, crop } })),
  };
  await session.commitSequence({ kind: 'lock', trackId: 'other', locked: true });
  const locked = current();
  await expect(session.commitSequence(command)).rejects.toThrow('track-locked');
  expect(current()).toEqual(locked);
  await session.commitSequence({ kind: 'lock', trackId: 'other', locked: false });
  const before = current();
  await session.commitSequence(command);
  const after = current();
  expect(after.tracks.map((track) => track.clips[0]?.framing)).toEqual([
    { crop },
    { crop, fit: 'cover' },
  ]);
  save.mockImplementationOnce(async (request) => {
    await saveVideoWorkspaceSnapshot(request);
    throw new Error('Acknowledgement lost');
  });
  await expect(session.saveBuffered()).rejects.toThrow('Acknowledgement lost');
  await session.saveBuffered();
  expect(save).toHaveBeenCalledOnce();
  await session.dispose();
  const next = await reopen();
  expect(next.current()).toEqual(after);
  await next.session.history('undo');
  expect(next.current()).toEqual(before);
  await next.session.history('redo');
  expect(next.current()).toEqual(after);
  await next.session.dispose();
});

it('a lost acknowledgement reuses the accepted sequence change without duplicating clips', async () => {
  const { session, save, onFirstSave, clips } = mount(await open());
  save.mockImplementationOnce(async (request) => {
    await saveVideoWorkspaceSnapshot(request);
    throw new Error('Acknowledgement lost');
  });
  await session.commitSequence(insert);
  const captured = clips();
  await expect(session.saveBuffered()).rejects.toThrow('Acknowledgement lost');
  expect(session.getSnapshot()).toMatchObject({ dirty: true, error: 'storage' });
  expect(onFirstSave).not.toHaveBeenCalled();
  await session.saveBuffered();
  expect(session.getSnapshot()).toMatchObject({ dirty: false, error: null });
  expect(clips()).toEqual(captured);
  expect(save).toHaveBeenCalledOnce();
  expect(onFirstSave).toHaveBeenCalledOnce();
  expect((await readVideoWorkspace(aggregateId))?.workspace.history).toHaveLength(1);
  await session.dispose();
});

it('keeps the newer B-only local edit when the A B acknowledgement arrives late', async () => {
  const { session, save, clips, publishDelta } = mount(await open());
  const written = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  save.mockImplementationOnce(async (request) => {
    const saved = await saveVideoWorkspaceSnapshot(request);
    written.resolve();
    await release.promise;
    return saved;
  });
  session.setAutosaveEnabled(true);
  await session.commitSequence(insert);
  const publication = session.flush();
  await written.promise;
  try {
    await session.commitSequence(removeA);
    session.setAutosaveEnabled(false);
  } finally {
    release.resolve();
    await publication;
  }
  expect(session.getSnapshot()).toMatchObject({ dirty: true, error: null });
  expect(clips()).toMatchObject([{ sourceId: 'B', start: 0 }]);
  expect((await readVideoWorkspace(aggregateId))?.workspace.cursor).toBe(1);
  await session.saveBuffered();
  expect((await readVideoWorkspace(aggregateId))?.workspace.cursor).toBe(2);
  expect(save).toHaveBeenCalledTimes(2);
  expect(publishDelta).not.toHaveBeenCalled();
  await session.dispose();
});

it('retains the losing local sequence after a competing writer advances the durable revision', async () => {
  const winner = mount(await open());
  await winner.session.commitSequence(insert);
  await winner.session.saveBuffered();
  const delayed = await reopen();
  await delayed.session.commitSequence(removeA);
  const clipId = delayed.clips()[0]!.id;
  await delayed.session.commitSequence({
    kind: 'clip-framing',
    changes: [{ clipId, value: { scale: 2 } }],
  });
  const local = delayed.current();
  await winner.session.commitSequence({ ...insert, source: a, time: 16 });
  await winner.session.commitSequence({
    kind: 'clip-framing',
    changes: [{ clipId, value: { scale: 0.5 } }],
  });
  await winner.session.saveBuffered();
  const durable = await readVideoWorkspace(aggregateId);
  await expect(delayed.session.saveBuffered()).rejects.toMatchObject({ code: 'conflict' });
  expect(delayed.current()).toEqual(local);
  expect(delayed.clips()[0]?.framing).toEqual({ scale: 2 });
  expect(winner.clips().find((item) => item.id === clipId)?.framing).toEqual({ scale: 0.5 });
  expect(await readVideoWorkspace(aggregateId)).toEqual(durable);
  await winner.session.dispose();
  await delayed.session.dispose();
});

it('requires a current source choice and resets to full B with the original project identity', async () => {
  const { session, current, clips } = mount(await open());
  await session.commitSequence(insert);
  await session.saveBuffered();
  const before = current();
  await expect(session.reset()).rejects.toThrow('choose-source');
  await expect(session.createProject('missing-choice')).rejects.toThrow('choose-source');
  await expect(session.reset('deleted')).rejects.toThrow('missing-source');
  expect(session.getSnapshot()).toMatchObject({ error: null, dirty: false });
  expect(current()).toEqual(before);
  await session.reset('B');
  expect(current().sources).toEqual([b]);
  expect(clips()).toMatchObject([{ sourceId: 'B', sourceStart: 0, sourceEnd: 4, start: 0 }]);
  await session.saveBuffered();
  expect((await readVideoWorkspace(aggregateId))?.workspace).toMatchObject({
    aggregateId,
    sourceAssetId: a.assetId,
    history: [],
    cursor: 0,
    baseline: { sequence: current(), edits: [], annotations: [], canvasComments: [] },
  });
  await session.dispose();
});

it('refuses locked original sound changes and accepts the same transfer after unlocking', async () => {
  const { session, current } = mount(await open());
  const command = { kind: 'detach', lane: 'music', trackId, clipId: 'initial-clip' } as const;
  await session.setTrackControl('originalAudio', { locked: true });
  const before = current();
  await expect(session.commitSequence(command)).rejects.toThrow('track-locked:original-audio');
  expect(current()).toEqual(before);
  await session.setTrackControl('originalAudio', { locked: false });
  await session.setTrackControl('music', { locked: true });
  await expect(session.commitSequence(command)).rejects.toThrow('track-locked');
  expect(current()).toEqual(before);
  await session.setTrackControl('music', { locked: false });
  await session.commitSequence(command);
  expect(current().sounds).toHaveLength(1);
  await session.history('undo');
  expect(current()).toEqual(before);
  await session.dispose();
});

it('rejects locked edits without publishing a partial sequence or suspending the next command', async () => {
  const { session, current, save } = mount(await open());
  await session.commitSequence({ kind: 'lock', trackId, locked: true });
  const locked = current();
  await expect(session.commitSequence(insert)).rejects.toThrow('track-locked');
  expect(current()).toEqual(locked);
  await session.commitSequence({ kind: 'lock', trackId, locked: false });
  await session.setTrackControl('source', { locked: true });
  await expect(session.commitSequence(insert)).rejects.toThrow('track-locked:source');
  await session.setTrackControl('source', { locked: false });
  await session.commitSequence(insert);
  expect(current().sources).toEqual([a, b]);
  expect(save).not.toHaveBeenCalled();
  await session.dispose();
});

it('uses the single remaining source for reset and sibling creation while retaining A for CAS', async () => {
  const { session, create, current } = mount(await open());
  await session.commitSequence(insert);
  await session.commitSequence(removeA);
  await session.saveBuffered();
  const sibling = await session.createProject('sibling');
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({
      sequenceSourceId: b.id,
      expectedSourceAssetId: a.assetId,
    })
  );
  expect(sibling.workspace).toMatchObject({
    formatVersion: 5,
    aggregateId: 'recording:quick-project:sibling',
    sourceAssetId: b.assetId,
    sourceMediaId: b.mediaId,
    baseline: { sequence: { sources: [b] } },
  });
  await session.reset();
  expect(current().sources).toEqual([b]);
  await session.dispose();
});

it('admits drafts beyond the opening file and refuses delayed field edits across a sequence change', async () => {
  const { session } = mount(await open());
  const base = session.getSnapshot();
  await session.commitSequence(insert);
  const content = structuredClone(base.document.advancedContent);
  content.audio.original.volume = 0.3;
  await expect(
    session.applyEditorChange({ kind: 'content', content }, () => true, base)
  ).rejects.toThrow('conflict');
  const annotation = { id: 'n', text: 'On B', anchor: { kind: 'point' as const, time: 14 } };
  await session.saveDraft(annotation, null);
  await session.saveBuffered();
  expect((await readVideoWorkspace(aggregateId))?.draft?.annotation).toEqual(annotation);
  await session.commit(
    { id: 'note', at: 1, target: 'annotation', before: null, after: annotation },
    true
  );
  await session.saveBuffered();
  const reopened = await reopen();
  expect(reopened.session.getSnapshot().document.annotations).toEqual([annotation]);
  await session.dispose();
  await reopened.session.dispose();
});

it('keeps new artwork on the chosen overlapping video across save and history', async () => {
  const { session } = mount(await open());
  await session.commitSequence({ ...insert, time: 0, newTrack: true, trackId: 'second-video' });
  const source = session.getSnapshot().document;
  const second = source.sequence!.tracks[1]!;
  const title = createReviewAnnotationTextClip('owned', 'Second', 1, 3, 0);
  const content = {
    ...source.advancedContent,
    annotationEffects: { enabled: true, instances: [], textClips: [title] },
  };
  const owner = (editor: typeof session) =>
    editor
      .getSnapshot()
      .document.sequence!.tracks.filter((t) =>
        t.clips.some((c) => c.bindings?.some((b) => b.itemId === 'owned'))
      )
      .map((t) => t.id);
  await session.applyEditorChange(
    { kind: 'content', content, videoTrackId: second.id },
    () => true
  );
  expect(owner(session)).toEqual([second.id]);
  await session.saveBuffered();
  await session.dispose();
  const reopened = await reopen();
  try {
    expect(owner(reopened.session)).toEqual([second.id]);
    await reopened.session.history('undo');
    expect(owner(reopened.session)).toEqual([]);
    await reopened.session.history('redo');
    expect(owner(reopened.session)).toEqual([second.id]);
  } finally {
    await reopened.session.dispose();
  }
});

it('duplicates a clip in one step and keeps local title edits separate through save, undo and redo', async () => {
  const { session, clips } = mount(await open());
  const before = session.getSnapshot().document.advancedContent;
  const title = createReviewAnnotationTextClip('linked', 'First', 1, 5, 0);
  const after = {
    ...before,
    annotationEffects: { enabled: true, instances: [], textClips: [title] },
  };
  await session.commit({ id: 'overlay', at: 10, target: 'advancedContent', before, after });
  const command = {
    kind: 'duplicate',
    trackId,
    clipId: 'initial-clip',
    toTrackId: trackId,
    time: 12,
    ripple: true,
  } as const;
  await session.setTrackControl('annotationEffects', { locked: true });
  await expect(session.commitSequence(command)).rejects.toThrow('track-locked:annotation-effects');
  expect(clips()).toHaveLength(1);
  await session.setTrackControl('annotationEffects', { locked: false });
  await session.commitSequence(command);
  const second = clips()[1]!.bindings![0]!.itemId;
  expect(second).not.toBe(title.id);
  const content = session.getSnapshot().document.advancedContent;
  const lane = content.annotationEffects!;
  expect(lane.textClips?.map((item) => item.id)).toEqual([title.id, second]);
  await session.commit({
    id: 'retitle',
    at: 11,
    target: 'advancedContent',
    before: content,
    after: {
      ...content,
      annotationEffects: {
        ...lane,
        textClips: lane.textClips!.map((item) =>
          item.id === second ? { ...item, text: 'Second' } : item
        ),
      },
    },
  });
  await session.saveBuffered();
  await session.dispose();
  const reopened = await reopen();
  function labels() {
    const { sequence, advancedContent } = reopened.session.getSnapshot().document;
    return projectSequenceVisuals(sequence, advancedContent).annotationEffects?.textClips?.map(
      (item) => [item.text, item.visualAnchor?.[0]?.start]
    );
  }
  expect(labels()).toEqual([
    ['First', 1],
    ['Second', 13],
  ]);
  await reopened.session.history('undo');
  expect(labels()).toEqual([
    ['First', 1],
    ['First', 13],
  ]);
  await reopened.session.history('undo');
  expect(labels()).toEqual([['First', 1]]);
  expect(reopened.clips()).toHaveLength(1);
  await reopened.session.history('redo');
  await reopened.session.history('redo');
  expect(labels()).toEqual([
    ['First', 1],
    ['Second', 13],
  ]);
  expect(reopened.clips()[1]!.bindings![0]!.itemId).toBe(second);
  await reopened.session.dispose();
});

it('uses the length of the edited soundtrack for new sequence drafts', async () => {
  const { session } = mount(await open());
  const base = session.getSnapshot();
  const content = structuredClone(base.document.advancedContent);
  content.audio.music = [
    {
      id: 'm',
      assetId: 'music',
      timelineStart: 0,
      binding: 'timeline',
      timeDomain: 'result',
      sourceOffset: 0,
      duration: 20,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
    },
  ];
  await session.applyEditorChange({ kind: 'content', content }, () => true, base);
  const note = { id: 'n', text: 'on music', anchor: { kind: 'point' as const, time: 17 } };
  await session.saveDraft(note, null);
  expect(session.getSnapshot().snapshot.draft?.annotation).toEqual(note);
  await expect(
    session.saveDraft({ ...note, anchor: { ...note.anchor, time: 23 } }, null)
  ).rejects.toThrow();
});

it('inserts a batch atomically, rejects a changed second file and retries', async () => {
  const { session, clips } = mount(await open());
  await session.commitSequence({ kind: 'framing-default', fit: 'contain' });
  const items = [
    { ...libraryInsert, time: 12 },
    { ...libraryInsert, time: 16 },
  ];
  const command = { kind: 'insert-batch' as const, items, audio: [] };
  await expect(
    session.commitSequence(command, {
      prepareInsert: vi
        .fn()
        .mockResolvedValueOnce(b)
        .mockResolvedValueOnce({ ...b, duration: 9 }),
    })
  ).rejects.toThrow('changed-source');
  expect(clips()).toHaveLength(1);
  await session.commitSequence(command, { prepareInsert: async () => b });
  expect(clips().map((c) => c.start)).toEqual([0, 12, 16]);
  expect(clips().map((clip) => clip.framing)).toEqual([
    undefined,
    { fit: 'contain' },
    { fit: 'contain' },
  ]);
  await session.history('undo');
  expect(clips()).toHaveLength(1);
  await session.history('redo');
  expect(clips()).toHaveLength(3);
  await session.dispose();
});
it('limits copied clips to one session, checks missing files and releases the read view', async () => {
  const { session, clips } = mount(await open());
  const other = mount(await open()).session;
  const token = crypto.randomUUID();
  await session.commitSequence({ kind: 'copy-clips', token, trackId, clipId: 'initial-clip' });
  const command = {
    kind: 'paste-clips' as const,
    token,
    time: 12,
    toTrackId: trackId,
    ripple: false,
  };
  const read = vi.fn().mockRejectedValueOnce(Error('missing-media')).mockResolvedValue({});
  const release = vi.fn();
  const admission = { bind: () => ({ generation: 1, read, release }) };
  await expect(other.commitSequence(command, admission)).rejects.toThrow('stale');
  await expect(session.commitSequence(command, admission)).rejects.toThrow('missing-media');
  expect(clips()).toHaveLength(1);
  await session.commitSequence(command, admission);
  expect(clips()).toHaveLength(2);
  expect(release).toHaveBeenCalledTimes(2);
  await session.history('undo');
  expect(clips()).toHaveLength(1);
  await other.dispose();
  await session.dispose();
});

it('pastes a frozen clip after removal and preserves its new identity on reopen', async () => {
  const { session, clips } = mount(await open());
  await session.commitSequence({
    kind: 'clip-framing',
    changes: [{ clipId: 'initial-clip', value: { scale: 1.5 } }],
  });
  const token = crypto.randomUUID();
  await session.commitSequence({ kind: 'copy-clips', token, trackId, clipId: 'initial-clip' });
  await session.commitSequence({ kind: 'framing-default', fit: 'cover' });
  await session.commitSequence(insert);
  await session.commitSequence(removeA);
  expect(clips()).toHaveLength(1);
  await session.commitSequence(
    { kind: 'paste-clips', token, time: 4, toTrackId: trackId, ripple: false },
    { bind: () => ({ generation: 1, read: vi.fn().mockResolvedValue({}), release: vi.fn() }) }
  );
  const pasted = clips()[1]!;
  expect(pasted.start).toBe(4);
  expect(pasted.framing).toEqual({ scale: 1.5 });
  expect(pasted.id).not.toBe('initial-clip');
  await session.saveBuffered();
  await session.dispose();
  const next = await reopen();
  expect(next.clips()[1]).toEqual(pasted);
  await next.session.history('undo');
  expect(next.clips()).toHaveLength(1);
  await next.session.history('redo');
  expect(next.clips()[1]?.id).toBe(pasted.id);
  await next.session.dispose();
});

it.each(['paste', 'batch'])(
  'rejects a stale placement after a competing writer saves during %s preparation',
  async (kind) => {
    const winner = mount(await open());
    await winner.session.commitSequence(insert);
    await winner.session.saveBuffered();
    const delayed = await reopen();
    const token = crypto.randomUUID();
    await delayed.session.commitSequence({
      kind: 'copy-clips',
      token,
      trackId,
      clipId: 'initial-clip',
    });
    const gate = Promise.withResolvers<SequenceSource>();
    const started = Promise.withResolvers<void>();
    const read = vi.fn(() => {
      started.resolve();
      return gate.promise;
    });
    const attempt =
      kind === 'paste'
        ? delayed.session.commitSequence(
            { kind: 'paste-clips', token, time: 16, toTrackId: trackId, ripple: false },
            {
              bind: () => ({
                generation: 1,
                read: vi.fn().mockImplementation(read),
                release: vi.fn(),
              }),
            }
          )
        : delayed.session.commitSequence(
            { kind: 'insert-batch', items: [{ ...libraryInsert, time: 16 }], audio: [] },
            { prepareInsert: read }
          );
    await started.promise;
    await winner.session.commitSequence(removeA);
    await winner.session.saveBuffered();
    const durable = await readVideoWorkspace(aggregateId);
    gate.resolve(b);
    await attempt;
    await expect(delayed.session.saveBuffered()).rejects.toMatchObject({ code: 'conflict' });
    expect(await readVideoWorkspace(aggregateId)).toEqual(durable);
    await delayed.session.dispose();
    await winner.session.dispose();
  }
);

it('edits and autosaves text and the inspector across a retained mask ramp without a speed edit', async () => {
  const opening = await open();
  const original = opening.snapshot.workspace;
  const baseline = original.baseline!;
  const motion = SpeedRamp.create(
    { sourceStart: 2, sourceEnd: 10, curve: 'smooth', inSeconds: 0.4, outSeconds: 0.8 },
    { mode: 'speed', rate: 4 }
  );
  const visualAnchor = [{ start: 2, end: 3, offset: 0, rate: 4, ramp: motion.store(2, 3) }];
  const mask = { ...createReviewPrivacy(2, 2.4, 1, 'cover'), visualAnchor };
  const content = structuredClone(baseline.advancedContent);
  content.annotationEffects = { enabled: true, instances: [], shapeClips: [mask] };
  content.text = {
    version: 1,
    fragments: [
      {
        id: 'phrase',
        start: 0,
        end: 1,
        text: 'A',
        originalText: '',
        revision: 0,
        timingRevision: 0,
        alignment: 'manual',
        timeDomain: 'result',
        showInVideo: false,
      },
    ],
  };
  const sequence = linkSequenceContent(
    baseline.sequence!,
    baseline.advancedContent,
    content,
    trackId
  );
  const workspace = {
    ...original,
    formatVersion: 7 as const,
    advanced: { ...content, ui: original.advanced.ui },
    baseline: { ...baseline, sequence, advancedContent: content },
  };
  const { session } = mount({ ...opening, snapshot: { ...opening.snapshot, workspace } });
  try {
    const advanced = session.getSnapshot().snapshot.workspace.advanced;
    const overlaysVisible = !advanced.ui.overlaysVisible;
    await session.applyEditorChange(
      {
        kind: 'advanced',
        advanced: { ...advanced, ui: { ...advanced.ui, overlaysVisible } },
      },
      () => true
    );
    const base = session.getSnapshot();
    const before = base.document.advancedContent;
    await session.applyEditorChange(
      {
        kind: 'content',
        content: { ...before, actionsEnabled: false },
      },
      () => true
    );
    const muted = structuredClone(before);
    muted.audio.original.muted = true;
    await session.applyEditorChange({ kind: 'content', content: muted }, () => true, base);
    const actionId = crypto.randomUUID();
    for (const [index, text] of ['AB', 'ABC'].entries()) {
      const after = structuredClone(session.getSnapshot().document.advancedContent);
      const fragment = after.text!.fragments[0]!;
      fragment.text = text;
      fragment.revision++;
      const acknowledge = vi.fn();
      session.stageAutosave(
        'content',
        () => ({
          change: {
            kind: 'content',
            content: after,
            typing: {
              actionId,
              writeId: crypto.randomUUID(),
              continuation: index > 0,
              target: { kind: 'text', fragmentId: fragment.id, field: 'text' },
            },
          },
          acknowledge,
          fail: vi.fn(),
        }),
        { delay: 250 }
      );
      await session.flushAutosave(['content']);
      expect(acknowledge).toHaveBeenCalledOnce();
    }
    await session.saveBuffered();
    const saved = await readVideoWorkspace(aggregateId);
    expect(saved).toMatchObject({
      storageFormatVersion: 10,
      workspace: { formatVersion: 7, advanced: { ui: { overlaysVisible } } },
    });
    const reopened = mount({ snapshot: saved! }).session;
    try {
      expect(reopened.getSnapshot().document.advancedContent).toMatchObject({
        annotationEffects: { shapeClips: [{ visualAnchor }] },
        actionsEnabled: false,
        audio: { original: { muted: true } },
        text: { fragments: [{ text: 'ABC' }] },
      });
      await reopened.history('undo');
      expect(reopened.getSnapshot().document.advancedContent.text?.fragments[0]?.text).toBe('A');
    } finally {
      await reopened.dispose();
    }
  } finally {
    await session.dispose();
  }
});
