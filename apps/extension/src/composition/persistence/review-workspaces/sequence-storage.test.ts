import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { listVideoProjectsForEditing, listVideoWorkspaceSummaries } from './summaries';
import { reviewWorkspaceUsesMedia } from '../media-library/dependencies';
import '../infrastructure/indexed-db/fake-indexed-db.test-support';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { replayReviewHistory } from '../../../features/video/review/document';
import { planSequenceEdit } from '../../../features/video/review/montage/history';
import { createSequenceProjection } from '../../../features/video/review/montage/projection';
import type { SequenceCommand } from '../../../features/video/review/montage/commands';
import type { SequenceSource } from '../../../features/video/review/montage/model';
import type { VideoWorkspace } from './contracts';
import { betaV1Fixture } from '../infrastructure/indexed-db/fixtures/beta-v1';
import { rowReferenceKey } from '../infrastructure/indexed-db/row-index-contract';
import { usageReferenceKey, withReviewWorkspaceUsage } from '../media-library/usage-index-keys';
import { moveStoredItemsToTrash, restoreStoredItemsFromTrash } from '../library-lifecycle/trash';
import { projectWorkspaceReferenceKeys } from './index-projection';
import { createReviewWorkspaceStoreFixture } from './store.test-support';
import {
  createVideoWorkspaceProject,
  commitVideoWorkspace,
  moveVideoWorkspaceHistory,
  readVideoWorkspace,
  readVideoWorkspaceOpening,
  saveVideoWorkspaceSnapshot,
} from './store';

const harness = vi.hoisted(() => ({
  database: vi.fn(),
  writes: Promise.resolve<unknown>(undefined),
}));
vi.mock('../infrastructure/indexed-db/core', async (load) => ({
  ...(await load<typeof import('../infrastructure/indexed-db/core')>()),
  initDB: harness.database,
}));
vi.mock('../infrastructure/indexed-db/mutation', () => ({
  runWithIndexedDbMutation: (fn: (db: unknown) => Promise<unknown>) => {
    const result = harness.writes.then(async () => fn(await harness.database()));
    harness.writes = result.catch(() => undefined);
    return result;
  },
}));
vi.mock('../assets/opfs-store', async (load) => ({
  ...(await load<typeof import('../assets/opfs-store')>()),
  listReadyJournals: vi.fn(async () => []),
}));

const aggregateId = 'recording:quick-project:montage';
const trackId = 'initial-track';
const id = 'recording:beta-v1-recording';
const source: SequenceSource = {
  id: 'A',
  mediaId: id,
  assetId: 'beta-v1-recording-asset',
  duration: 12,
  width: 1280,
  height: 720,
  mimeType: 'video/webm',
  size: 15,
  hasAudio: true,
};
const other: SequenceSource = {
  ...source,
  id: 'B',
  mediaId: 'recording:second',
  assetId: 'second-asset',
  duration: 4,
};
const append = {
  kind: 'insert',
  trackId,
  source: other,
  time: 12,
  newTrack: false,
  ripple: true,
} as const;
const remove = { kind: 'remove', trackId, clipId: 'initial-clip', ripple: true } as const;
let rows: Map<string, Map<string, unknown>>;
let fail = false;

function register(item: SequenceSource, recordingId: string) {
  rows.get('media_library')!.set(item.mediaId!, {
    ...betaV1Fixture.records.media_library[0],
    id: item.mediaId,
    duration: item.duration,
    source: { kind: 'recording', recordingId },
  });
  rows.get('recordings')!.set(recordingId, {
    ...betaV1Fixture.records.recordings[0],
    id: recordingId,
    assetId: item.assetId,
  });
}
beforeEach(() => {
  harness.writes = Promise.resolve();
  fail = false;
  const fixture = createReviewWorkspaceStoreFixture(
    (store) => fail && store === 'video_workspaces'
  );
  rows = fixture.rows;
  harness.database.mockResolvedValue(fixture.database);
  register(source, 'beta-v1-recording');
  register(other, 'second');
  const locks = navigator.locks;
  const namespace = crypto.randomUUID();
  vi.stubGlobal('navigator', {
    locks: {
      request: <T>(name: string, opts: LockOptions, action: LockGrantedCallback<T>) =>
        locks.request(namespace + name, opts, action),
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

function current(workspace: VideoWorkspace) {
  return replayReviewHistory(
    workspace.history,
    workspace.cursor,
    workspace.source,
    workspace.baseline
  );
}
function command(workspace: VideoWorkspace, value: SequenceCommand) {
  const planned = planSequenceEdit(current(workspace).sequence!, value, () => crypto.randomUUID())!;
  return {
    id: crypto.randomUUID(),
    at: 1,
    target: 'sequence' as const,
    action: value.kind,
    change: planned.change,
  };
}
function basis(workspace: VideoWorkspace) {
  return {
    aggregateId,
    expectedRevision: workspace.revision,
    expectedSourceAssetId: workspace.sourceAssetId,
  };
}
async function capture(value: SequenceCommand = append) {
  const opened = await readVideoWorkspaceOpening({
    aggregateId,
    sourceMediaId: id,
    expectedSourceAssetId: source.assetId,
    source,
    sequenceSource: source,
  });
  const base = opened.snapshot.workspace;
  expect(base.formatVersion).toBe(5);
  expect(await readVideoWorkspace(aggregateId)).toBeNull();
  return {
    ...basis(base),
    expectedDraftRevision: null,
    draft: null,
    original: opened.original!,
    workspace: { ...base, history: [command(base, value)], cursor: 1 },
  };
}
function commit(workspace: VideoWorkspace, value: SequenceCommand) {
  return commitVideoWorkspace({
    ...basis(workspace),
    expectedGeneration: workspace.generation,
    operation: command(workspace, value),
  });
}
function retention() {
  const head = rows.get('video_workspaces')!.get(aggregateId);
  return projectWorkspaceReferenceKeys(head, [...rows.get('video_workspace_history')!.values()]);
}
async function reopen() {
  const saved = await readVideoWorkspace(aggregateId);
  expect(saved?.storageFormatVersion).toBe(8);
  return saved!.workspace;
}
it('persists sequence and content as a single step and restores both through undo and redo', async () => {
  const initial = await capture();
  const before = initial.workspace.baseline!.advancedContent;
  const after = {
    ...before,
    audio: {
      ...before.audio,
      original: {
        ...before.audio.original,
        volume: 0.37,
      },
    },
  };
  const command = { ...initial.workspace.history[0]!, content: { before, after } };
  await saveVideoWorkspaceSnapshot({
    ...initial,
    workspace: { ...initial.workspace, history: [command] },
  });
  const saved = await reopen();
  expect(saved.history).toHaveLength(1);
  expect(current(saved).advancedContent).toEqual(after);
  expect(current(saved).sequence!.sources).toHaveLength(2);
  await moveVideoWorkspaceHistory({ ...basis(saved), direction: 'undo' });
  const undone = await reopen();
  expect(current(undone).advancedContent).toEqual(before);
  expect(current(undone).sequence!.sources).toHaveLength(1);
  await moveVideoWorkspaceHistory({ ...basis(undone), direction: 'redo' });
  expect(current(await reopen())).toEqual(current(saved));
});

it('saves A B A, branches after undo and reopens the exact segments and cursor', async () => {
  const initial = await capture({ ...append, time: 6 });
  const saved = await saveVideoWorkspaceSnapshot(initial);
  const loaded = await reopen();
  expect(loaded).toEqual(saved.workspace);
  const { workspace: added } = await commit(loaded, { ...append, source, time: 16 });
  const projection = createSequenceProjection(current(await reopen()).sequence!);
  expect(projection.duration).toBe(28);
  expect([0, 6, 10, 16].map((t) => projection.frameAt(t).layers[0]?.source.id)).toEqual([
    'A',
    'B',
    'A',
    'A',
  ]);
  await moveVideoWorkspaceHistory({ ...basis(added), direction: 'undo' });
  const undone = await reopen();
  expect(undone.cursor).toBe(1);
  expect(current(undone)).toEqual(current(loaded));
  await commit(undone, { kind: 'split', trackId, clipId: 'initial-clip', time: 2 });
  const branched = await reopen();
  expect(branched.history).toHaveLength(2);
  expect(branched.history[1]).toMatchObject({ action: 'split' });
  expect(createSequenceProjection(current(branched).sequence!).duration).toBe(16);
});

it('separates active B from retained A, restores A and releases it only on clear', async () => {
  const saved = await saveVideoWorkspaceSnapshot(await capture());
  await commit(saved.workspace, remove);
  const bOnly = await reopen();
  expect(current(bOnly).sequence!.sources).toEqual([other]);
  const head = rows.get('video_workspaces')!.get(aggregateId);
  expect(head).toMatchObject({
    usageReferenceKeys: expect.arrayContaining([
      usageReferenceKey('library-asset', other.mediaId!),
    ]),
  });
  expect(head).not.toMatchObject({
    usageReferenceKeys: expect.arrayContaining([usageReferenceKey('library-asset', id)]),
  });
  expect(retention()).toEqual(
    expect.arrayContaining([rowReferenceKey('media', id), rowReferenceKey('media', other.mediaId!)])
  );
  await moveVideoWorkspaceHistory({ ...basis(bOnly), direction: 'undo' });
  const pair = await reopen();
  expect(createSequenceProjection(current(pair).sequence!).duration).toBe(16);
  await moveVideoWorkspaceHistory({ ...basis(pair), direction: 'redo' });
  const redone = await reopen();
  expect(createSequenceProjection(current(redone).sequence!).duration).toBe(4);
  await saveVideoWorkspaceSnapshot({
    ...basis(redone),
    expectedDraftRevision: null,
    draft: null,
    workspace: {
      ...redone,
      baseline: current(redone),
      history: [],
      cursor: 0,
    },
  });
  expect(retention()).not.toContain(rowReferenceKey('media', id));
  expect(rows.get('media_library')!.has(id)).toBe(true);
  rows.get('media_library')!.delete(id);
  rows.get('recordings')!.delete('beta-v1-recording');
  const alone = await reopen();
  expect(current(alone).sequence!.sources).toEqual([other]);
  const resaved = await saveVideoWorkspaceSnapshot({
    ...basis(alone),
    workspace: alone,
    expectedDraftRevision: null,
    draft: null,
  });
  expect(resaved.workspace.project).toEqual(alone.project);
  await commit(resaved.workspace, {
    kind: 'split',
    trackId,
    clipId: current(alone).sequence!.tracks[0]!.clips[0]!.id,
    time: 2,
  });
  expect(current(await reopen()).sequence!.tracks[0]!.clips).toHaveLength(2);
});

it('rolls back a warm sequence append and retries without duplicating the new source', async () => {
  const { workspace: base } = await saveVideoWorkspaceSnapshot(
    await capture({ kind: 'split', trackId, clipId: 'initial-clip', time: 4 })
  );
  const request = {
    ...basis(base),
    expectedDraftRevision: null,
    draft: null,
    workspace: { ...base, history: [...base.history, command(base, append)], cursor: 2 },
  };
  fail = true;
  await expect(saveVideoWorkspaceSnapshot(request)).rejects.toMatchObject({
    name: 'QuotaExceededError',
  });
  fail = false;
  expect(await reopen()).toEqual(base);
  expect(retention()).not.toContain(rowReferenceKey('media', other.mediaId!));
  const saved = await saveVideoWorkspaceSnapshot(request);
  expect(await reopen()).toEqual(saved.workspace);
  expect(saved.workspace.history).toHaveLength(2);
  expect(current(saved.workspace).sequence!.sources).toEqual([source, other]);
  expect(retention()).toContain(rowReferenceKey('media', other.mediaId!));
});

it('rejects stale sequence snapshots without publishing losing references', async () => {
  const { workspace: base } = await saveVideoWorkspaceSnapshot(
    await capture({ kind: 'split', trackId, clipId: 'initial-clip', time: 4 })
  );
  const losing = {
    ...basis(base),
    expectedDraftRevision: null,
    draft: null,
    workspace: { ...base, history: [...base.history, command(base, append)], cursor: 2 },
  };
  const winner = await commit(base, { kind: 'visibility', trackId, visible: false });
  await expect(saveVideoWorkspaceSnapshot(losing)).rejects.toMatchObject({ code: 'conflict' });
  expect(await reopen()).toEqual(winner.workspace);
  expect(retention()).not.toContain(rowReferenceKey('media', other.mediaId!));
});

it('refuses a first sequence save after retirement', async () => {
  const opening = await capture();
  const targets = [{ kind: 'media', id }] as const;
  await moveStoredItemsToTrash(targets, 10);
  await restoreStoredItemsFromTrash(targets, 20);
  await expect(saveVideoWorkspaceSnapshot(opening)).rejects.toMatchObject({ code: 'conflict' });
  expect(await readVideoWorkspace(aggregateId)).toBeNull();
});

it.each([
  remove,
  {
    kind: 'clip-framing',
    changes: [{ clipId: 'initial-clip', value: { crop: { x: 0, y: 0, width: 1, height: 0.2 } } }],
  },
] as const)(
  'protects a recreated sequence identity from the previous generation ($kind)',
  async (edit) => {
    const { workspace: base } = await saveVideoWorkspaceSnapshot(await capture());
    const request = {
      ...basis(base),
      expectedGeneration: base.generation,
      operation: command(base, edit),
    };
    const table = rows.get('video_workspaces')!;
    const head = table.get(aggregateId);
    if (!isRecord(head)) throw new Error('Missing head');
    table.set(aggregateId, { ...head, generation: crypto.randomUUID() });
    const replacement = await reopen();
    expect(replacement.revision).toBe(base.revision);
    await expect(commitVideoWorkspace(request)).rejects.toMatchObject({ code: 'conflict' });
    expect(await reopen()).toEqual(replacement);
    if (edit.kind === 'clip-framing') {
      await commit(replacement, edit);
      expect(current(await reopen()).sequence!.tracks[0]!.clips[0]!.framing).toEqual(
        edit.changes[0].value
      );
    }
  }
);

it('retries insertion once after missing material is restored', async () => {
  const opening = await capture();
  rows.get('recordings')!.delete('second');
  await expect(saveVideoWorkspaceSnapshot(opening)).rejects.toMatchObject({
    code: 'missing-media',
  });
  expect(await readVideoWorkspace(aggregateId)).toBeNull();
  register(other, 'second');
  fail = true;
  await expect(saveVideoWorkspaceSnapshot(opening)).rejects.toMatchObject({
    name: 'QuotaExceededError',
  });
  expect(await readVideoWorkspace(aggregateId)).toBeNull();
  fail = false;
  await saveVideoWorkspaceSnapshot(opening);
  const saved = await reopen();
  expect(saved.history).toHaveLength(1);
  expect(current(saved).sequence!.sources).toEqual([source, other]);
});

it('finds the project by either video, counts repeats and follows the cursor without old A', async () => {
  const { workspace: pair } = await saveVideoWorkspaceSnapshot(await capture());
  const { workspace: triple } = await commit(pair, { ...append, source, time: 16 });
  const byA = await listVideoProjectsForEditing(id);
  expect(byA).toMatchObject([
    {
      aggregateId,
      source: { duration: 28 },
      placements: [
        { mediaId: id, clips: 2, sounds: 0 },
        { mediaId: other.mediaId, clips: 1, sounds: 0 },
      ],
    },
  ]);
  expect(await listVideoProjectsForEditing(other.mediaId!)).toEqual(byA);
  const { workspace: undone } = await moveVideoWorkspaceHistory({
    ...basis(triple),
    direction: 'undo',
  });
  const { workspace: b } = await commit(undone, remove);
  const target = { id, source: { kind: 'recording', recordingId: 'beta-v1-recording' } } as const;
  expect(reviewWorkspaceUsesMedia(b, target, false)).toBe(false);
  expect(reviewWorkspaceUsesMedia(b, target, true)).toBe(true);
  expect(withReviewWorkspaceUsage(b).usageReferenceKeys).not.toContain(
    usageReferenceKey('library-asset', id)
  );
  expect(await listVideoProjectsForEditing(id)).toEqual([]);
  expect(await listVideoProjectsForEditing(other.mediaId!)).toMatchObject([
    { aggregateId, sourceMediaId: other.mediaId, source: { duration: 4 } },
  ]);
  rows.get('recordings')!.delete('second');
  expect(await listVideoWorkspaceSummaries()).toMatchObject([
    { aggregateId, unavailableReason: 'missing-source' },
  ]);
});

it('creates an independent project from an explicitly chosen full original and recognises a retry', async () => {
  const { workspace: pair } = await saveVideoWorkspaceSnapshot(await capture());
  const args = {
    ...basis(pair),
    newProjectId: 'recording:quick-project:from-b',
    expectedGeneration: pair.generation,
  };
  await expect(createVideoWorkspaceProject(args)).rejects.toMatchObject({ code: 'invalid' });
  const selected = { ...args, sequenceSourceId: other.id };
  const created = await createVideoWorkspaceProject(selected);
  expect(created.workspace.formatVersion).toBe(5);
  expect(current(created.workspace).sequence!.sources).toEqual([other]);
  expect(created.workspace.history).toEqual([]);
  expect((await createVideoWorkspaceProject(selected)).workspace).toEqual(created.workspace);
  expect(current(await reopen())).toEqual(current(pair));
});
