import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createReviewCaptionSettings } from '../../../features/video/review/text-document';
import { SpeedRamp } from '../../../features/video/review/speed-ramp';
import { USAGE_INDEX_MARKER, usageReferenceKey } from '../media-library/usage-index-keys';
import { readSpeedRamps } from '../../../features/video/review/speed-ramp-storage';
import { betaV1Fixture } from '../infrastructure/indexed-db/fixtures/beta-v1';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { replayReviewHistory } from '../../../features/video/review/document';
import { differenceOfSequence } from '../../../features/video/review/montage/history';
import { moveStoredItemsToTrash, restoreStoredItemsFromTrash } from '../library-lifecycle/trash';
import { buildRecordingMediaEntry } from '../media-library/entry-mapping';
import type { StoredRecordingEntry } from '../recordings/contracts';
import { annotation, sequenceWithSources } from './backup-restore.test-support';
import {
  deleteVideoWorkspaceProject,
  renameVideoWorkspaceProject,
  setVideoWorkspaceCover,
} from './project-commands';
import {
  computeReviewDocumentDigest,
  workspaceStorageHead,
  workspaceStorageRows,
} from './storage-format';
import {
  isRampWorkspace,
  type RampWorkspaceOpening,
  type RampWorkspaceSnapshot,
} from './contracts';
import {
  openVideoWorkspace,
  saveVideoWorkspaceSnapshot,
  duplicateVideoWorkspaceProject,
  prepareRampWorkspaceCopy,
  publishVideoWorkspaceDelta,
  readRampWorkspaceOpening,
  readVideoWorkspace,
  saveRampWorkspaceSnapshot,
  saveVideoWorkspaceDraft,
} from './store';
import { createReviewWorkspaceStoreFixture } from './store.test-support';

const harness = vi.hoisted(() => ({
  db: vi.fn(),
  failing: '',
  writes: Promise.resolve<unknown>(undefined),
}));
vi.mock('../video-preview-cache', async (original) => ({
  ...(await original<typeof import('../video-preview-cache')>()),
  deleteVideoPreviewCacheProjectRecords: vi.fn(async () => ({ removedCount: 0 })),
}));
vi.mock('../infrastructure/indexed-db/core', async (original) => ({
  ...(await original<typeof import('../infrastructure/indexed-db/core')>()),
  initDB: harness.db,
}));
vi.mock('../assets/opfs-store', async (original) => ({
  ...(await original<typeof import('../assets/opfs-store')>()),
  listReadyJournals: vi.fn(async () => []),
}));
vi.mock('../infrastructure/indexed-db/mutation', () => ({
  runWithIndexedDbMutation: (operation: (db: unknown) => Promise<unknown>) => {
    const result = harness.writes.then(async () => operation(await harness.db()));
    harness.writes = result.catch(() => undefined);
    return result;
  },
}));

const recording = betaV1Fixture.records.recordings[0]!;
const id = 'recording:beta-v1-recording';
const source = { duration: 12, width: 640, height: 360, mimeType: 'video/webm', size: 15 };
const ramp = {
  version: 1,
  mode: 'speed',
  curve: 'smooth',
  sourceStart: 2,
  sourceEnd: 10,
  seconds: 2.45,
  inSeconds: 0.4,
  outSeconds: 0.8,
  windowStart: 0,
  windowEnd: 2.45,
} as const;
let rows: ReturnType<typeof createReviewWorkspaceStoreFixture>['rows'];

beforeEach(() => {
  const locks = navigator.locks;
  const namespace = crypto.randomUUID();
  vi.stubGlobal('navigator', {
    locks: {
      request: <T>(name: string, options: LockOptions, action: LockGrantedCallback<T>) =>
        locks.request(`${namespace}:${name}`, options, action),
    },
  });
  const fixture = createReviewWorkspaceStoreFixture((store) => store === harness.failing);
  rows = fixture.rows;
  harness.failing = '';
  harness.writes = Promise.resolve();
  harness.db.mockResolvedValue(fixture.database);
});
afterEach(() => vi.unstubAllGlobals());

async function openExisting() {
  await openVideoWorkspace(id, source);
  return readRampWorkspaceOpening(readSpeedRamps, id);
}

function edit(opening: RampWorkspaceOpening): RampWorkspaceSnapshot {
  return {
    workspace: {
      ...opening.workspace,
      formatVersion: 6,
      history: [
        {
          id: 'speed-op',
          at: 2,
          target: 'edit',
          before: null,
          after: {
            id: 'speed',
            kind: 'speed',
            start: 2,
            end: 10,
            requestedStart: 2,
            requestedEnd: 10,
            rate: 4,
            audio: 'speed',
            ramp,
          },
        },
      ],
      cursor: 1,
    },
    draft: opening.draft,
  };
}

async function refused(operation: () => Promise<unknown>, code?: string) {
  const before = structuredClone(rows);
  if (code) await expect(operation()).rejects.toMatchObject({ code });
  else await expect(operation()).rejects.toThrow();
  expect(rows).toEqual(before);
}

it('serializes competing saves and refuses legacy partial publication', async () => {
  const first = await openExisting();
  const second = await readRampWorkspaceOpening(readSpeedRamps, id);
  const snapshot = edit(first);
  const command = saveRampWorkspaceSnapshot(first, snapshot);
  snapshot.workspace.history.length = 0;
  const results = await Promise.allSettled([
    command,
    saveRampWorkspaceSnapshot(second, edit(second)),
  ]);
  expect(results.map((entry) => entry.status).sort()).toEqual(['fulfilled', 'rejected']);
  expect(results).toContainEqual({
    status: 'rejected',
    reason: expect.objectContaining({ code: 'conflict' }),
  });
  const accepted = await readRampWorkspaceOpening(readSpeedRamps, id);
  const { workspace } = accepted;
  expect(workspace).toMatchObject({
    formatVersion: 6,
    revision: first.workspace.revision + 1,
    cursor: 1,
    history: [{ after: { ramp } }],
  });
  expect(await readVideoWorkspace(id)).toEqual(accepted);
  await refused(
    () =>
      publishVideoWorkspaceDelta({
        aggregateId: id,
        expectedRevision: workspace.revision,
        expectedDraftRevision: null,
        expectedSourceAssetId: workspace.sourceAssetId,
        expectedGeneration: workspace.generation,
        requestToken: 'attempt-to-downgrade',
        delta: { kind: 'cursor', direction: 'undo' },
      }),
    'invalid'
  );
  await refused(
    () => saveRampWorkspaceSnapshot(structuredClone(accepted), edit(accepted)),
    'conflict'
  );
  const retry = edit(accepted);
  retry.workspace.cursor = 0;
  const saved = await saveRampWorkspaceSnapshot(accepted, retry);
  expect(saved.workspace.revision).toBe(workspace.revision + 1);
  expect(rows.get('video_workspaces')!.get(id)).toMatchObject({ formatVersion: 9, cursor: 0 });
  expect(await readRampWorkspaceOpening(readSpeedRamps, id)).toEqual(saved);
});

it('rejects a concurrent draft and restores all rows on draft failure', async () => {
  const opening = await openExisting();
  const draft = (revision: number, draftRevision: number | null, discard = false) =>
    saveVideoWorkspaceDraft({
      aggregateId: id,
      expectedRevision: revision,
      expectedSourceAssetId: recording.assetId,
      expectedDraftRevision: draftRevision,
      annotation: discard ? null : annotation,
      before: null,
    });
  const first = await draft(opening.workspace.revision, null);
  await refused(() => saveRampWorkspaceSnapshot(opening, edit(opening)), 'conflict');
  const stale = await readRampWorkspaceOpening(readSpeedRamps, id);
  const cleared = await draft(first.workspace.revision, first.draft!.revision, true);
  const recreated = await draft(cleared.workspace.revision, null);
  expect(recreated.draft?.revision).toBe(first.draft?.revision);
  await refused(() => saveRampWorkspaceSnapshot(stale, edit(stale)), 'conflict');
  const current = await readRampWorkspaceOpening(readSpeedRamps, id);
  const candidate = edit(current);
  harness.failing = 'video_workspace_drafts';
  await refused(() => saveRampWorkspaceSnapshot(current, candidate));
  harness.failing = '';
  const saved = await saveRampWorkspaceSnapshot(current, candidate);
  expect(saved.workspace.history).toHaveLength(1);
  expect(saved.draft).toMatchObject({ annotation, revision: 2 });
  expect(await readRampWorkspaceOpening(readSpeedRamps, id)).toEqual(saved);
});

it('fences deletion restore and replacement at the same revision', async () => {
  const opening = await openExisting();
  const candidate = edit(opening);
  const oldHead = structuredClone(rows.get('video_workspaces')!.get(id));
  const targets = (expectedRevision: number) => [
    { kind: 'quick-edit-project' as const, id, expectedRevision },
  ];
  await moveStoredItemsToTrash(targets(opening.workspace.revision), 10);
  await refused(() => saveRampWorkspaceSnapshot(opening, candidate), 'conflict');
  await restoreStoredItemsFromTrash(targets(opening.workspace.revision + 1), 20);
  await refused(() => saveRampWorkspaceSnapshot(opening, candidate), 'conflict');
  // Simulate a restore that also replays the old envelope. Only the restore fence now differs.
  rows.get('video_workspaces')!.set(id, oldHead);
  await refused(() => saveRampWorkspaceSnapshot(opening, candidate), 'conflict');
  const current = await readRampWorkspaceOpening(readSpeedRamps, id);
  await deleteVideoWorkspaceProject(id, current.workspace.revision);
  await refused(() => saveRampWorkspaceSnapshot(current, edit(current)), 'conflict');
  const replacement = await openExisting();
  expect(replacement.workspace.revision).toBe(current.workspace.revision);
  expect(replacement.workspace.generation).not.toBe(current.workspace.generation);
  await refused(() => saveRampWorkspaceSnapshot(current, edit(current)), 'conflict');
  const head = rows.get('video_workspaces')!.get(id);
  if (!isRecord(head)) throw new Error('Expected physical head');
  rows.get('video_workspaces')!.set(id, { ...head, generation: 'replaced' });
  await refused(() => saveRampWorkspaceSnapshot(replacement, edit(replacement)), 'conflict');
  rows.get('video_workspaces')!.set(id, head);
  const saved = await saveRampWorkspaceSnapshot(replacement, edit(replacement));
  expect(saved.workspace.generation).toBe(replacement.workspace.generation);
});

it('guards the first save before a session exists', async () => {
  const aggregateId = 'recording:quick-project:before-session';
  const open = () =>
    readRampWorkspaceOpening(readSpeedRamps, {
      aggregateId,
      sourceMediaId: id,
      expectedSourceAssetId: recording.assetId,
      source,
    });
  const first = await open();
  expect(rows.get('video_workspaces')!.size).toBe(0);
  const targets = [{ kind: 'media', id }] as const;
  await moveStoredItemsToTrash(targets, 10);
  await restoreStoredItemsFromTrash(targets, 20);
  await refused(() => saveRampWorkspaceSnapshot(first, edit(first)), 'conflict');
  const opening = await open();
  const candidate = edit(opening);
  const save = () => saveRampWorkspaceSnapshot(opening, candidate);
  const key = JSON.stringify(['retired-project', aggregateId]);
  rows.get('video_review_identities')!.set(key, { key, generation: 'removed', retiredRevision: 7 });
  await refused(save, 'conflict');
  rows.get('video_review_identities')!.delete(key);
  const orphan = JSON.stringify([aggregateId, 0]);
  rows.get('video_workspace_history')!.set(orphan, { aggregateId, ordinal: 0 });
  await refused(save, 'conflict');
  rows.get('video_workspace_history')!.delete(orphan);
  rows.get('recordings')!.set(recording.id, { ...recording, assetId: 'other-bytes' });
  await refused(save, 'changed-source');
  rows.get('recordings')!.set(recording.id, recording);
  const accepted = await save();
  expect(accepted.workspace).toMatchObject({
    sourceMediaId: id,
    revision: 2,
    generation: opening.workspace.generation,
  });
  await refused(save, 'conflict');
  expect(await readRampWorkspaceOpening(readSpeedRamps, aggregateId)).toEqual(accepted);
});

async function sequenceProject() {
  const group = {
    role: 'webcam' as const,
    order: 1,
    groupId: 'session',
    sourceLabel: null,
    startedAt: 123,
  };
  const camera = {
    ...recording,
    id: 'camera',
    assetId: 'bytes-camera',
    recordingGroup: group,
  };
  function setCamera(row: StoredRecordingEntry) {
    const media = buildRecordingMediaEntry(row);
    rows.get('recordings')!.set(row.id, row);
    rows.get('media_library')!.set(media.id, media);
  }
  setCamera(camera);
  const old = sequenceWithSources(
    0,
    { ...source, id: 'A', assetId: recording.assetId, mediaId: id, hasAudio: true },
    {
      ...source,
      id: 'B',
      assetId: camera.assetId,
      mediaId: 'recording:camera',
      hasAudio: false,
      recording: {
        id: 'camera',
        groupId: group.groupId,
        role: 'camera',
        startedAt: group.startedAt,
      },
    }
  );
  const project = old.aggregateId;
  rows.get('video_workspaces')!.set(project, workspaceStorageHead(old, []));
  for (const row of workspaceStorageRows(old))
    rows.get('video_workspace_history')!.set(JSON.stringify([project, row.ordinal]), row);
  const opening = await readRampWorkspaceOpening(readSpeedRamps, project);
  const sequence = replayReviewHistory(old.history, 2, old.source, old.baseline).sequence!;
  const track = sequence.tracks[0]!;
  const clip = { ...track.clips[0]!, sourceStart: 2, sourceEnd: 10, rate: 4, ramp };
  const change = differenceOfSequence(sequence, {
    ...sequence,
    tracks: [{ ...track, clips: [clip] }],
  });
  const candidate: RampWorkspaceSnapshot = {
    workspace: {
      ...old,
      formatVersion: 7,
      history: [...old.history, { id: 'ramp', target: 'sequence', action: 'speed', at: 3, change }],
    },
    draft: null,
  };
  return { opening, candidate, project, group, camera, setCamera };
}

it('revalidates retained sources and refuses active sync', async () => {
  const { opening, candidate, project, group, camera, setCamera } = await sequenceProject();
  const save = () => saveRampWorkspaceSnapshot(opening, candidate);
  for (const row of [
    { ...camera, assetId: 'new-bytes' },
    { ...camera, recordingGroup: { ...group, groupId: 'another' } },
    { ...camera, recordingGroup: { ...group, startedAt: group.startedAt + 1 } },
  ]) {
    setCamera(row);
    await refused(save, 'changed-source');
  }
  setCamera(camera);
  rows.get('sync_capture')!.set('profile', {
    version: 1,
    kind: 'profile',
    key: 'profile',
    enabled: true,
    createdAt: 1,
    spaceId: 'ramp-test',
    connectionGeneration: 1,
  });
  await refused(save, 'conflict');
  rows.get('sync_capture')!.delete('profile');
  const saved = await save();
  expect(saved.workspace).toMatchObject({ formatVersion: 7, cursor: 0 });
  expect(rows.get('video_workspaces')!.get(project)).toMatchObject({ formatVersion: 10 });
  const again = await readRampWorkspaceOpening(readSpeedRamps, project);
  expect(again).toEqual(saved);
  const moved = await saveRampWorkspaceSnapshot(again, {
    workspace: { ...saved.workspace, cursor: 3 },
    draft: null,
  });
  expect(moved.workspace.history[2]).toEqual(candidate.workspace.history[2]);
  const stale = await readRampWorkspaceOpening(readSpeedRamps, project);
  rows.get('video_workspace_history')!.delete(JSON.stringify([project, 3]));
  await refused(() => saveRampWorkspaceSnapshot(stale, moved), 'invalid');
});

const copyId = 'recording:quick-project:independent';

async function savedReview() {
  const opening = await openExisting();
  await saveRampWorkspaceSnapshot(opening, edit(opening));
  return readRampWorkspaceOpening(readSpeedRamps, id);
}

it.each([9, 10])(
  'reopens format %i ramps saved with schema 68 without rewriting the rows',
  async (format) => {
    let saved: RampWorkspaceOpening;
    if (format === 9) {
      saved = await savedReview();
    } else {
      const { opening, candidate } = await sequenceProject();
      candidate.workspace.cursor = 3;
      saved = await saveRampWorkspaceSnapshot(opening, candidate);
    }
    const key = saved.workspace.aggregateId;
    const head = rows.get('video_workspaces')!.get(key);
    const history = rows.get('video_workspace_history')!;
    const baseline = history.get(JSON.stringify([key, 0]));
    const current = history.get(JSON.stringify([key, -1]));
    if (
      !isRecord(head) ||
      head['formatVersion'] !== format ||
      !isRecord(baseline) ||
      !isRecord(baseline['baseline']) ||
      !isRecord(baseline['baseline']['advancedContent']) ||
      !isRecord(current) ||
      !isRecord(current['document']) ||
      !isRecord(current['document']['advancedContent'])
    )
      throw new Error('Expected complete ramp storage');
    const before = baseline['baseline']['advancedContent'];
    const after = current['document']['advancedContent'];
    const asStored = (version: number) => {
      before['schemaVersion'] = version;
      after['schemaVersion'] = version;
      head['baselineSchemaVersion'] = version;
      head['currentDocumentDigest'] = computeReviewDocumentDigest(current['document']);
    };
    const open = () => readRampWorkspaceOpening(readSpeedRamps, key);
    asStored(68);
    const original = structuredClone(rows);
    const digest = head['currentDocumentDigest'];
    const savedDocument = structuredClone(current['document']);
    const reopened = await open();
    expect(reopened).toEqual(saved);
    expect(await readVideoWorkspace(key)).toEqual(saved);
    expect(rows).toEqual(original);

    head['currentDocumentDigest'] = '0'.repeat(64);
    await refused(open, 'invalid');
    asStored(68);
    before['schemaVersion'] = 67;
    head['baselineSchemaVersion'] = 67;
    await refused(open, 'invalid');
    asStored(67);
    await refused(open, 'invalid');
    asStored(68);
    const captions = createReviewCaptionSettings();
    const withMargin = { ...captions, style: { ...captions.style, margin: 0 } };
    before['captions'] = withMargin;
    after['captions'] = withMargin;
    head['currentDocumentDigest'] = computeReviewDocumentDigest(current['document']);
    await refused(open, 'invalid');
    delete before['captions'];
    delete after['captions'];
    after['actionsEnabled'] = !after['actionsEnabled'];
    head['currentDocumentDigest'] = computeReviewDocumentDigest(current['document']);
    await refused(open, 'invalid');

    // Recover the original rows, then undo and redo the ramp through ordinary saves.
    current['document'] = savedDocument;
    head['currentDocumentDigest'] = digest;
    const snapshot = saved.workspace;
    if (!isRampWorkspace(snapshot)) throw new Error('Expected ramp snapshot');
    const undone = await saveRampWorkspaceSnapshot(reopened, {
      workspace: { ...snapshot, cursor: snapshot.cursor - 1 },
      draft: saved.draft,
    });
    const retained = await open();
    expect(retained).toEqual(undone);
    const redone = await saveRampWorkspaceSnapshot(retained, {
      workspace: { ...undone.workspace, cursor: snapshot.cursor },
      draft: saved.draft,
    });
    expect(await open()).toEqual(redone);
    expect(redone.workspace.history).toEqual(snapshot.history);
  }
);

it('duplicates the admitted ramp document and replays only the same attempt', async () => {
  const opening = await openExisting();
  const fitted = SpeedRamp.create(
    { sourceStart: 2, sourceEnd: 10, inSeconds: 0.4, outSeconds: 0.8, curve: 'smooth' },
    { mode: 'duration', duration: 2 }
  ).resize({ mode: 'duration', duration: 0.8 });
  const { rate, entryEnd: _entry, exitStart: _exit, ...motion } = fitted.profile;
  const profile = {
    ...motion,
    requested: fitted.requested,
    version: 1,
    mode: 'duration',
    windowStart: 0,
    windowEnd: motion.seconds,
  } as const;
  const candidate = edit(opening);
  const step = candidate.workspace.history[0]!;
  if (step.target !== 'edit' || step.after?.kind !== 'speed') throw new Error('Expected speed');
  candidate.workspace.history = [{ ...step, after: { ...step.after, rate, ramp: profile } }];
  candidate.draft = { aggregateId: id, annotation, before: null, revision: 1, updatedAt: 1 };
  const saved = await saveRampWorkspaceSnapshot(opening, candidate);
  const original = await readRampWorkspaceOpening(readSpeedRamps, id);
  const options = {
    newProjectId: copyId,
    name: '  Copy  ',
    initialCover: new Blob(['cover'], { type: 'image/png' }),
  };
  const command = prepareRampWorkspaceCopy(original, options);
  options.name = 'Changed after preparation';
  const copy = await command.commit();
  expect(copy.draft).toBeNull();
  expect(copy.workspace).toMatchObject({
    formatVersion: 6,
    aggregateId: copyId,
    revision: 1,
    project: { name: 'Copy' },
    history: [],
    cursor: 0,
    baseline: { edits: [{ rate, ramp: profile }] },
  });
  expect(copy.workspace.generation).not.toBe(saved.workspace.generation);
  expect(rows.get('thumbnails')!.get(copyId)).toMatchObject({
    assetId: copyId,
    blob: { type: 'image/png' },
  });
  const reopened = await readRampWorkspaceOpening(readSpeedRamps, copyId);
  expect(reopened).toEqual(copy);
  const edited = await saveRampWorkspaceSnapshot(reopened, {
    workspace: {
      ...copy.workspace,
      history: [{ id: 'later', target: 'annotation', at: 4, before: null, after: annotation }],
      cursor: 1,
    },
    draft: { ...candidate.draft, aggregateId: copyId },
  });
  const later = structuredClone(rows);
  expect(await command.commit()).toEqual(edited);
  expect(rows).toEqual(later);
  expect(await readRampWorkspaceOpening(readSpeedRamps, id)).toEqual(saved);
  const undone = await saveRampWorkspaceSnapshot(original, {
    workspace: { ...saved.workspace, cursor: 0 },
    draft: saved.draft,
  });
  const redo = await readRampWorkspaceOpening(readSpeedRamps, id);
  const other = await prepareRampWorkspaceCopy(redo, { newProjectId: copyId + '-redo' }).commit();
  expect(other.workspace).toMatchObject({ formatVersion: 6, baseline: { edits: [] }, history: [] });
  expect(rows.get('video_workspaces')!.get(other.workspace.aggregateId)).toMatchObject({
    formatVersion: 9,
  });
  expect(await readRampWorkspaceOpening(readSpeedRamps, id)).toEqual(undone);
});

it('duplicates the current Sequence carrier with its speed window and source clocks', async () => {
  const { opening, candidate, project, group, camera, setCamera } = await sequenceProject();
  candidate.workspace.cursor = 3;
  const saved = await saveRampWorkspaceSnapshot(opening, candidate);
  const original = await readRampWorkspaceOpening(readSpeedRamps, project);
  const attempt = prepareRampWorkspaceCopy(original, { newProjectId: copyId });
  setCamera({ ...camera, recordingGroup: { ...group, startedAt: group.startedAt + 1 } });
  await refused(attempt.commit, 'changed-source');
  setCamera(camera);
  const copy = await attempt.commit();
  expect(copy.workspace).toMatchObject({
    formatVersion: 7,
    sourceMediaId: 'recording:camera',
    sourceAssetId: camera.assetId,
    history: [],
    cursor: 0,
    baseline: {
      sequence: {
        sources: [{ id: 'B', recording: { startedAt: group.startedAt } }],
        tracks: [{ clips: [{ rate: 4, ramp }] }],
      },
    },
  });
  expect(rows.get('video_workspaces')!.get(copyId)).toMatchObject({
    formatVersion: 10,
    usageReferenceKeys: [
      USAGE_INDEX_MARKER,
      usageReferenceKey('library-asset', 'recording:camera'),
    ],
  });
  expect(await readRampWorkspaceOpening(readSpeedRamps, project)).toEqual(saved);
  expect(await readRampWorkspaceOpening(readSpeedRamps, copyId)).toEqual(copy);
});

it('rejects competing destinations and source changes without reviving an old lifetime', async () => {
  const opening = await readRampWorkspaceOpening(readSpeedRamps, {
    aggregateId: 'recording:quick-project:before-session',
    sourceMediaId: id,
    expectedSourceAssetId: recording.assetId,
    source,
  });
  const options = { newProjectId: copyId };
  expect(() => prepareRampWorkspaceCopy(opening, options)).toThrow();
  expect(rows.get('video_workspaces')!.size).toBe(0);
  const original = await savedReview();
  expect(() => prepareRampWorkspaceCopy(structuredClone(original), options)).toThrow();
  const first = prepareRampWorkspaceCopy(original, options);
  const second = prepareRampWorkspaceCopy(original, options);
  const results = await Promise.allSettled([first.commit(), second.commit()]);
  expect(results.map((entry) => entry.status).sort()).toEqual(['fulfilled', 'rejected']);
  expect(results).toContainEqual({
    status: 'rejected',
    reason: expect.objectContaining({ code: 'conflict' }),
  });
  const winner = results[0]!.status === 'fulfilled' ? first : second;
  const head = rows.get('video_workspaces')!.get(copyId);
  if (!isRecord(head)) throw new Error('Missing copy');
  rows.get('video_workspaces')!.set(copyId, { ...head, generation: 'recreated' });
  await refused(winner.commit, 'conflict');
  rows.get('video_workspaces')!.set(copyId, head);
  const restored = JSON.stringify(['restored-project', copyId]);
  rows.get('video_review_identities')!.set(restored, { key: restored, generation: 'restored' });
  await refused(winner.commit, 'conflict');
  rows.get('video_review_identities')!.delete(restored);
  removeProject(copyId);
  const retired = JSON.stringify(['retired-project', copyId]);
  rows
    .get('video_review_identities')!
    .set(retired, { key: retired, generation: 'deleted', retiredRevision: 1 });
  await refused(winner.commit, 'conflict');
  const pending = prepareRampWorkspaceCopy(original, { newProjectId: copyId + '-later' });
  const key = JSON.stringify(['restored-project', id]);
  rows.get('video_review_identities')!.set(key, { key, generation: 'restored' });
  await refused(pending.commit, 'conflict');
  rows.get('video_review_identities')!.delete(key);
  const revised = edit(original);
  revised.workspace.cursor = 0;
  await saveRampWorkspaceSnapshot(original, revised);
  await refused(pending.commit, 'conflict');
  removeProject(id);
  await refused(pending.commit, 'conflict');
});

function removeProject(aggregateId: string) {
  rows.get('video_workspaces')!.delete(aggregateId);
  for (const [key, row] of rows.get('video_workspace_history')!)
    if (isRecord(row) && row['aggregateId'] === aggregateId)
      rows.get('video_workspace_history')!.delete(key);
}

it('rolls back failed duplicate publication and retries under the same identity', async () => {
  const original = await savedReview();
  const attempt = prepareRampWorkspaceCopy(original, {
    newProjectId: copyId,
    initialCover: new Blob(['cover'], { type: 'image/png' }),
  });
  const orphanKey = JSON.stringify([copyId, 0]);
  for (const [table, key, value] of [
    ['video_workspace_history', orphanKey, { aggregateId: copyId, ordinal: 0 }],
    ['video_workspace_drafts', copyId, { aggregateId: copyId }],
    ['thumbnails', copyId, { assetId: copyId }],
    ['media_library', copyId, { id: copyId }],
    [
      'sync_capture',
      'profile',
      {
        version: 1,
        kind: 'profile',
        key: 'profile',
        enabled: true,
        createdAt: 1,
        spaceId: 'copy-test',
        connectionGeneration: 1,
      },
    ],
  ] as const) {
    rows.get(table)!.set(key, value);
    await refused(attempt.commit, 'conflict');
    rows.get(table)!.delete(key);
  }
  for (const store of ['video_workspace_history', 'thumbnails']) {
    harness.failing = store;
    const before = structuredClone(rows);
    await expect(attempt.commit()).rejects.toMatchObject({ name: 'QuotaExceededError' });
    expect(rows).toEqual(before);
  }
  harness.failing = '';
  const saved = await attempt.commit();
  expect(await attempt.commit()).toEqual(saved);
  expect(await readRampWorkspaceOpening(readSpeedRamps, id)).toEqual(original);
  expect(rows.get('video_workspaces')!.size).toBe(2);
  expect(rows.get('thumbnails')!.get(copyId)).toMatchObject({ assetId: copyId });
});

it('refuses a stale ramp editor and card after actual restoration', async () => {
  const opening = await savedReview();
  const previous = opening.workspace;
  const guard = { reader: readSpeedRamps, expectedGeneration: previous.generation } as const;
  const move = {
    kind: 'quick-edit-project',
    id,
    expectedRevision: previous.revision,
    ramp: guard,
  } as const;
  const attempt = prepareRampWorkspaceCopy(opening, { newProjectId: copyId });
  await refused(() =>
    moveStoredItemsToTrash(
      [{ kind: 'quick-edit-project', id, expectedRevision: previous.revision }],
      10
    )
  );
  await moveStoredItemsToTrash([move], 10);
  const restore = { ...move, expectedRevision: previous.revision + 1 };
  await refused(attempt.commit, 'conflict');
  harness.failing = 'video_workspace_history';
  await refused(() => restoreStoredItemsFromTrash([restore], 20));
  harness.failing = '';
  await restoreStoredItemsFromTrash([restore], 20);
  expect(rows.get('video_review_identities')!.has(JSON.stringify(['restored-project', id]))).toBe(
    true
  );
  await refused(() => saveRampWorkspaceSnapshot(opening, edit(opening)), 'conflict');
  await refused(attempt.commit, 'conflict');
  await refused(() => moveStoredItemsToTrash([move], 30), 'conflict');
  const restored = await readRampWorkspaceOpening(readSpeedRamps, id);
  expect(restored.workspace.history).toEqual(previous.history);
  const revision = restored.workspace.revision;
  await refused(() => renameVideoWorkspaceProject(id, revision, 'Stale', guard), 'conflict');
  await refused(() => deleteVideoWorkspaceProject(id, revision, guard), 'conflict');
  const fresh = { ...guard, expectedGeneration: restored.workspace.generation };
  await renameVideoWorkspaceProject(id, revision, 'Current', fresh);
  const current = await readRampWorkspaceOpening(readSpeedRamps, id);
  expect(current.workspace.project?.name).toBe('Current');
  expect(current.workspace.history).toEqual(previous.history);
});

it('rolls back a mixed trash transaction on missing ramp history', async () => {
  const review = await savedReview();
  const { opening, candidate, project } = await sequenceProject();
  const sequence = await saveRampWorkspaceSnapshot(opening, candidate);
  const targets = [review, sequence].map(
    ({ workspace }) =>
      ({
        kind: 'quick-edit-project',
        id: workspace.aggregateId,
        expectedRevision: workspace.revision,
        ramp: { reader: readSpeedRamps, expectedGeneration: workspace.generation },
      }) as const
  );
  harness.failing = 'video_workspaces';
  await refused(() =>
    setVideoWorkspaceCover(
      project,
      sequence.workspace.revision,
      new Blob(['new'], { type: 'image/png' }),
      targets[1]!.ramp
    )
  );
  harness.failing = '';
  const key = JSON.stringify([project, 3]);
  const history = rows.get('video_workspace_history')!;
  const row = history.get(key);
  expect(history.delete(key)).toBe(true);
  await refused(() => moveStoredItemsToTrash(targets, 30), 'invalid');
  history.set(key, row);
  await moveStoredItemsToTrash(targets, 30);
  await restoreStoredItemsFromTrash(
    targets.map((target) => ({ ...target, expectedRevision: target.expectedRevision + 1 })),
    40
  );
  expect((await readRampWorkspaceOpening(readSpeedRamps, project)).workspace.history).toEqual(
    sequence.workspace.history
  );
  expect((await readRampWorkspaceOpening(readSpeedRamps, id)).workspace.history).toEqual(
    review.workspace.history
  );
});

it('saves a ramp through the editor, reopens Redo and duplicates the live sequence once', async () => {
  const { opening, candidate, project } = await sequenceProject();
  const save = (
    workspace: RampWorkspaceOpening['workspace'],
    expectedRevision = workspace.revision
  ) =>
    saveVideoWorkspaceSnapshot({
      aggregateId: project,
      expectedRevision,
      expectedSourceAssetId: workspace.sourceAssetId,
      expectedDraftRevision: null,
      draft: null,
      workspace,
    });
  const first = await save(candidate.workspace);
  expect(first.storageFormatVersion).toBe(10);
  const reopened = await readVideoWorkspace(project);
  expect(reopened).toEqual(first);
  expect(reopened?.workspace.cursor).toBe(0);
  await refused(() => save(candidate.workspace), 'conflict');
  await refused(() => save(opening.workspace, first.workspace.revision), 'invalid');
  const latest = await save({ ...first.workspace, cursor: 3 });
  expect((await readVideoWorkspace(project))?.workspace.history[2]).toEqual(
    candidate.workspace.history[2]
  );
  const copy = () =>
    duplicateVideoWorkspaceProject({
      aggregateId: project,
      expectedGeneration: latest.workspace.generation,
      expectedRevision: latest.workspace.revision,
      newProjectId: 'recording:quick-project:repeated',
    });
  const created = await copy();
  expect(created.workspace.baseline?.sequence?.tracks[0]?.clips[0]?.ramp).toEqual(ramp);
  expect(created.workspace.history).toEqual([]);
  expect(created.storageFormatVersion).toBe(10);
  expect(await copy()).toEqual(created);
  expect((await readVideoWorkspace(project))?.workspace).toEqual(latest.workspace);
});
