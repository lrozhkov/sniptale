import { QUICK_EDIT_ADVANCED_SCHEMA_VERSION } from '../../../features/video/review/advanced/types';
import { createReviewAnnotationTextClip } from '../../../features/video/review/annotation-effects/text-animation';
import { createQuickEditWebcam } from '../../../features/video/review/advanced/webcam';
import {
  createQuickEditBorder,
  createQuickEditSpotlight,
} from '../../../features/video/project/scene/focus-appearance';
import { createLibraryLifecycle } from '../library-lifecycle/contracts';
import {
  replayReviewHistory,
  reviewAdvancedContentBaseline,
  reviewDocumentBaseline,
} from '../../../features/video/review/document';

import { createQuickEditZoomRegion } from '../../../features/video/review/advanced/zoom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { betaV1Fixture } from '../infrastructure/indexed-db/fixtures/beta-v1';
import {
  createReviewWorkspaceStoreFixture,
  replaceLegacyWorkspaceFixture,
} from './store.test-support';
import type { ReviewAnnotation, ReviewOperation } from '../../../features/video/review/types';
import {
  cloneAdmittedVideoWorkspace,
  getAdmittedVideoWorkspaceDocument,
  getAdmittedVideoWorkspaceSnapshot,
  inspectVideoWorkspace,
  parseVideoWorkspace,
} from './parser';
import { moveStoredItemsToTrash, restoreStoredItemsFromTrash } from '../library-lifecycle/trash';

const harness = vi.hoisted(() => ({
  database: vi.fn(),
  failure: false,
  writes: Promise.resolve<unknown>(undefined),
}));
// These fixtures replace the native database; cached video bytes have their own IDB owner.
vi.mock('../video-preview-cache', async (original) => ({
  ...(await original<typeof import('../video-preview-cache')>()),
  deleteVideoPreviewCacheProjectRecords: vi.fn(async () => ({ removedCount: 0 })),
}));
vi.mock('../infrastructure/indexed-db/core', async (original) => ({
  ...(await original<typeof import('../infrastructure/indexed-db/core')>()),
  initDB: harness.database,
}));
vi.mock('../assets/opfs-store', async (original) => ({
  ...(await original<typeof import('../assets/opfs-store')>()),
  listReadyJournals: vi.fn(async () => []),
}));
vi.mock('../infrastructure/indexed-db/mutation', () => ({
  runWithIndexedDbMutation: (operation: (db: unknown) => Promise<unknown>) => {
    // Model IndexedDB's serialization of overlapping readwrite transactions.
    const result = harness.writes.then(async () => operation(await harness.database()));
    harness.writes = result.catch(() => undefined);
    return result;
  },
}));

import {
  assertRecordingSetWorkspace,
  commitVideoWorkspace,
  createVideoWorkspaceProject,
  duplicateVideoWorkspaceProject,
  moveVideoWorkspaceHistory,
  openVideoWorkspace,
  readVideoWorkspace,
  readVideoWorkspaceOpening,
  saveVideoWorkspaceAdvanced,
  saveVideoWorkspaceDraft,
  saveVideoWorkspaceSnapshot,
} from './store';
import { createQuickEditAdvancedState } from '../../../features/video/review/advanced/defaults';
import {
  deleteVideoWorkspaceProject,
  setVideoWorkspaceCover,
  renameVideoWorkspaceProject,
} from './project-commands';

const id = 'recording:beta-v1-recording';
const source = { duration: 12, width: 640, height: 360, mimeType: 'video/webm', size: 15 };
const annotation: ReviewAnnotation = {
  id: 'a',
  text: 'Before',
  anchor: { kind: 'point', time: 2 },
};
const operation: ReviewOperation = {
  id: 'op1',
  at: 1,
  target: 'annotation',
  before: null,
  after: annotation,
};
let rows: Map<string, Map<string, unknown>>;

beforeEach(() => {
  const locks = navigator.locks;
  const namespace = crypto.randomUUID();
  // Every fixture owns a separate database and must also own a separate lock namespace.
  vi.stubGlobal('navigator', {
    locks: {
      request: <T>(name: string, options: LockOptions, action: LockGrantedCallback<T>) =>
        locks.request(`${namespace}:${name}`, options, action),
    },
  });
  harness.failure = false;
  harness.writes = Promise.resolve();
  const fixture = createReviewWorkspaceStoreFixture(() => harness.failure);
  rows = fixture.rows;
  harness.database.mockResolvedValue(fixture.database);
});

afterEach(() => vi.unstubAllGlobals());

it('refuses to confirm a recording set against a missing or unrelated workspace', async () => {
  const db = await harness.database();
  await expect(assertRecordingSetWorkspace(db.transaction(), id, 'other')).rejects.toThrow();
  await openVideoWorkspace(id, source);
  await expect(assertRecordingSetWorkspace(db.transaction(), id, 'other')).rejects.toThrow();
});

it('preserves lane membership and locks through durable history and retry', async () => {
  const opened = await openVideoWorkspace(id, source);
  const before = reviewAdvancedContentBaseline(opened.workspace.advanced);
  const disabled = { ...before, actionsEnabled: false };
  const saved = await saveVideoWorkspaceSnapshot({
    aggregateId: id,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    expectedRevision: opened.workspace.revision,
    expectedDraftRevision: null,
    workspace: {
      ...opened.workspace,
      advanced: {
        ...opened.workspace.advanced,
        ui: { ...opened.workspace.advanced.ui, lockedTracks: { actions: true } },
      },
      history: [
        { id: 'off', at: 1, target: 'advancedContent', before, after: disabled },
        { id: 'on', at: 2, target: 'advancedContent', before: disabled, after: before },
      ],
      cursor: 2,
    },
    draft: null,
  });
  const request = {
    aggregateId: id,
    expectedSourceAssetId: saved.workspace.sourceAssetId,
    expectedRevision: saved.workspace.revision,
    direction: 'undo' as const,
  };
  harness.failure = true;
  await expect(moveVideoWorkspaceHistory(request)).rejects.toThrow();
  expect(await readVideoWorkspace(id)).toEqual(saved);
  harness.failure = false;
  const undone = await moveVideoWorkspaceHistory(request);
  expect(undone.workspace.advanced.ui.tracks.actions).toBe(true);
  const redone = await moveVideoWorkspaceHistory({
    ...request,
    expectedRevision: undone.workspace.revision,
    direction: 'redo',
  });
  expect(redone.workspace.advanced.ui.tracks.actions).toBe(true);
  const start = await moveVideoWorkspaceHistory({
    ...request,
    expectedRevision: redone.workspace.revision,
    direction: 'start',
  });
  expect(start.workspace.cursor).toBe(0);
  expect(start.workspace.advanced.ui.tracks.actions).toBe(true);
  expect(start.workspace.advanced.ui.lockedTracks?.actions).toBe(true);
  expect((await openVideoWorkspace(id, source)).workspace).toEqual(start.workspace);
});

it('reopens exactly one durable history and rejects missing, malformed or changed media', async () => {
  const opened = await openVideoWorkspace(id, source);
  expect(opened).not.toHaveProperty('checkpointReceipt');
  expect(await readVideoWorkspace(id)).not.toHaveProperty('checkpointReceipt');
  expect(opened.workspace.revision).toBe(1);
  expect(opened.workspace.advanced.background.zoomBehavior).toBe('window');
  expect(await openVideoWorkspace(id, source)).toEqual(opened);
  await expect(openVideoWorkspace(id, { ...source, duration: 14 })).rejects.toMatchObject({
    code: 'changed-source',
  });
  await expect(openVideoWorkspace('missing', source)).rejects.toMatchObject({
    code: 'missing-media',
  });
  await expect(openVideoWorkspace(id, { ...source, duration: Infinity })).rejects.toMatchObject({
    code: 'invalid',
  });
  replaceLegacyWorkspaceFixture(rows, id, { broken: true });
  await expect(readVideoWorkspace(id)).rejects.toMatchObject({ code: 'invalid' });
  await expect(openVideoWorkspace(id, source)).rejects.toMatchObject({ code: 'invalid' });
  expect(rows.get('video_workspaces')!.get(id)).toEqual({ broken: true });
});

it('recovers text separately and commits/consumes it in a single revisioned transaction', async () => {
  await openVideoWorkspace(id, source);
  const draft = await saveVideoWorkspaceDraft({
    aggregateId: id,
    expectedSourceAssetId: 'beta-v1-recording-asset',
    expectedRevision: 1,
    expectedDraftRevision: null,
    annotation,
    before: null,
  });
  expect(draft.workspace.history).toEqual([]);
  expect(draft.workspace.revision).toBe(1);
  expect((await readVideoWorkspace(id))?.draft?.annotation.text).toBe('Before');
  const committed = await commitVideoWorkspace({
    aggregateId: id,
    expectedSourceAssetId: 'beta-v1-recording-asset',
    expectedRevision: 1,
    operation,
    consumeDraftRevision: 1,
  });
  expect(committed.workspace.history).toEqual([operation]);
  expect(committed.draft).toBeNull();
  const undone = await moveVideoWorkspaceHistory({
    aggregateId: id,
    expectedSourceAssetId: 'beta-v1-recording-asset',
    expectedRevision: 2,
    direction: 'undo',
  });
  expect(undone.workspace.cursor).toBe(0);
  expect(undone.workspace.history).toEqual([operation]);
  const reopened = await openVideoWorkspace(id, source);
  expect(reopened.workspace).toEqual(undone.workspace);
  const redone = await moveVideoWorkspaceHistory({
    aggregateId: id,
    expectedSourceAssetId: 'beta-v1-recording-asset',
    expectedRevision: 3,
    direction: 'redo',
  });
  expect(redone.workspace.cursor).toBe(1);
});

it('rejects stale saves and preserves the old field and history after quota failure', async () => {
  await openVideoWorkspace(id, source);
  await saveVideoWorkspaceDraft({
    aggregateId: id,
    expectedSourceAssetId: 'beta-v1-recording-asset',
    expectedRevision: 1,
    expectedDraftRevision: null,
    annotation,
    before: null,
  });
  await expect(
    saveVideoWorkspaceDraft({
      aggregateId: id,
      expectedSourceAssetId: 'beta-v1-recording-asset',
      expectedRevision: 1,
      expectedDraftRevision: null,
      annotation: { ...annotation, text: 'Stale' },
      before: null,
    })
  ).rejects.toMatchObject({ code: 'conflict' });
  await expect(
    commitVideoWorkspace({
      aggregateId: id,
      expectedSourceAssetId: 'beta-v1-recording-asset',
      expectedRevision: 1,
      operation: { ...operation, after: { ...annotation, text: 'Different' } },
      consumeDraftRevision: 1,
    })
  ).rejects.toMatchObject({ code: 'conflict' });
  harness.failure = true;
  await expect(
    commitVideoWorkspace({
      aggregateId: id,
      expectedSourceAssetId: 'beta-v1-recording-asset',
      expectedRevision: 1,
      operation,
      consumeDraftRevision: 1,
    })
  ).rejects.toMatchObject({ name: 'QuotaExceededError' });
  const restored = await readVideoWorkspace(id);
  expect(restored?.workspace.history).toEqual([]);
  expect(restored?.draft?.annotation.text).toBe('Before');
  harness.failure = false;
  await commitVideoWorkspace({
    aggregateId: id,
    expectedSourceAssetId: 'beta-v1-recording-asset',
    expectedRevision: 1,
    operation,
    consumeDraftRevision: 1,
  });
  await expect(
    commitVideoWorkspace({
      aggregateId: id,
      expectedSourceAssetId: 'beta-v1-recording-asset',
      expectedRevision: 1,
      operation,
    })
  ).rejects.toMatchObject({ code: 'conflict' });
});

it('does not let an old field writer overwrite a new draft after discard', async () => {
  await openVideoWorkspace(id, source);
  await saveVideoWorkspaceDraft({
    aggregateId: id,
    expectedSourceAssetId: 'beta-v1-recording-asset',
    expectedRevision: 1,
    expectedDraftRevision: null,
    annotation,
    before: null,
  });
  const discarded = await saveVideoWorkspaceDraft({
    aggregateId: id,
    expectedSourceAssetId: 'beta-v1-recording-asset',
    expectedRevision: 1,
    expectedDraftRevision: 1,
    annotation: null,
    before: null,
  });
  expect(discarded.workspace.history).toEqual([]);
  await saveVideoWorkspaceDraft({
    aggregateId: id,
    expectedSourceAssetId: 'beta-v1-recording-asset',
    expectedRevision: 2,
    expectedDraftRevision: null,
    annotation: { ...annotation, text: 'New field' },
    before: null,
  });
  await expect(
    saveVideoWorkspaceDraft({
      aggregateId: id,
      expectedSourceAssetId: 'beta-v1-recording-asset',
      expectedRevision: 1,
      expectedDraftRevision: 1,
      annotation,
      before: null,
    })
  ).rejects.toMatchObject({ code: 'conflict' });
});

it('retains 50 transitions with full current content and strict redo branching', async () => {
  let snapshot = await openVideoWorkspace(id, source);
  for (let index = 0; index < 110; index++) {
    snapshot = await commitVideoWorkspace({
      aggregateId: id,
      expectedSourceAssetId: 'beta-v1-recording-asset',
      expectedRevision: snapshot.workspace.revision,
      operation: { ...operation, id: `op${index}`, after: { ...annotation, id: `a${index}` } },
    });
  }
  expect((await readVideoWorkspace(id))?.workspace.history).toHaveLength(50);
  expect(snapshot.workspace.baseline?.annotations).toHaveLength(60);
  expect(inspectVideoWorkspace(snapshot.workspace).document?.annotations).toHaveLength(110);
  snapshot = await moveVideoWorkspaceHistory({
    aggregateId: id,
    expectedSourceAssetId: 'beta-v1-recording-asset',
    expectedRevision: snapshot.workspace.revision,
    direction: 'undo',
  });
  snapshot = await commitVideoWorkspace({
    aggregateId: id,
    expectedSourceAssetId: 'beta-v1-recording-asset',
    expectedRevision: snapshot.workspace.revision,
    operation: { ...operation, id: 'branch', after: { ...annotation, id: 'branch' } },
  });
  expect(snapshot.workspace.history.at(-1)?.id).toBe('branch');
  expect(snapshot.workspace.history).toHaveLength(50);
  expect(inspectVideoWorkspace(snapshot.workspace).document?.annotations).toHaveLength(110);
  expect(
    inspectVideoWorkspace(snapshot.workspace).document?.annotations.some(
      (item) => item.id === 'a109'
    )
  ).toBe(false);
  expect(
    await moveVideoWorkspaceHistory({
      aggregateId: id,
      expectedSourceAssetId: 'beta-v1-recording-asset',
      expectedRevision: snapshot.workspace.revision,
      direction: 'redo',
    })
  ).toEqual(snapshot);
});

it('validates duplicate operations and the entire redo suffix before accepting stored history', async () => {
  const { workspace } = await openVideoWorkspace(id, source);
  expect(
    parseVideoWorkspace({ ...workspace, history: [operation, operation], cursor: 0 })
  ).toBeNull();
  expect(
    parseVideoWorkspace({
      ...workspace,
      history: [{ ...operation, before: annotation, after: null }],
      cursor: 0,
    })
  ).toBeNull();
  expect(parseVideoWorkspace({ ...workspace, revision: Infinity })).toBeNull();
  expect(parseVideoWorkspace({ ...workspace, cursor: 1 })).toBeNull();
  rows.get('video_workspace_drafts')!.set(id, { aggregateId: 'wrong' });
  await expect(readVideoWorkspace(id)).rejects.toMatchObject({ code: 'invalid' });
});

it('refuses edits against replaced original bytes without deleting the old session', async () => {
  await openVideoWorkspace(id, source);
  const retained = structuredClone(rows.get('video_workspaces')!.get(id));
  rows
    .get('recordings')!
    .set('beta-v1-recording', { ...betaV1Fixture.records.recordings[0], assetId: 'replacement' });
  await expect(openVideoWorkspace(id, source)).rejects.toMatchObject({ code: 'changed-source' });
  await expect(
    commitVideoWorkspace({
      aggregateId: id,
      expectedSourceAssetId: 'beta-v1-recording-asset',
      expectedRevision: 1,
      operation,
    })
  ).rejects.toMatchObject({ code: 'changed-source' });
  expect(rows.get('video_workspaces')!.get(id)).toEqual(retained);
});

function graphicPair(name: string) {
  const title = createReviewAnnotationTextClip('restored-title', 'Restored', 5, 7, 0);
  title.loop.preset = 'pulse';
  return {
    enabled: true,
    instances: [],
    textClips: [title, createReviewAnnotationTextClip('second', 'Second', 5, 9, 1)],
    graphicGroups: [
      {
        id: 'pair',
        name,
        members: [title.id, 'second'],
        x: 0.5,
        y: 0.5,
        width: 0.5,
        height: 0.25,
        rotation: -30,
        scale: 1.5,
      },
    ],
  };
}

it('persists one graphic group across competing writers and refuses corrupt groups before reopening', async () => {
  const { workspace } = await openVideoWorkspace(id, source);
  const before = reviewAdvancedContentBaseline(workspace.advanced);
  const entry = {
    aggregateId: id,
    expectedSourceAssetId: workspace.sourceAssetId,
    source,
    requireExisting: true,
  };
  const write = (name: string) =>
    commitVideoWorkspace({
      aggregateId: id,
      expectedSourceAssetId: workspace.sourceAssetId,
      expectedRevision: workspace.revision,
      operation: {
        id: name,
        target: 'advancedContent',
        at: 1,
        before,
        after: { ...before, annotationEffects: graphicPair(name) },
      },
    });
  const [winner, late] = await Promise.allSettled([write('accepted'), write('stale')]);
  if (winner.status !== 'fulfilled') throw winner.reason;
  expect(late).toMatchObject({ status: 'rejected', reason: { code: 'conflict' } });
  const { snapshot } = await readVideoWorkspaceOpening(entry);
  expect(snapshot.workspace.history).toHaveLength(1);
  const doc = replayReviewHistory(
    snapshot.workspace.history,
    snapshot.workspace.cursor,
    source,
    snapshot.workspace.baseline
  );
  expect(doc.advancedContent.annotationEffects).toEqual(graphicPair('accepted'));
  expect((await openVideoWorkspace(id, source)).workspace).toEqual(snapshot.workspace);

  const history = rows.get('video_workspace_history')!;
  const key = JSON.stringify([id, 1]);
  const stored = history.get(key);
  expect(stored).toBeDefined();
  history.set(
    key,
    JSON.parse(
      JSON.stringify(stored, (field, value: unknown) =>
        field === 'members' ? ['restored-title', 'missing'] : value
      )
    )
  );
  const evidence = structuredClone(rows);
  await expect(readVideoWorkspaceOpening(entry)).rejects.toMatchObject({ code: 'invalid' });
  await expect(openVideoWorkspace(id, source)).rejects.toMatchObject({ code: 'invalid' });
  expect(rows).toEqual(evidence);
});

it('rejects a stale tab after restore even when imported history has the same numeric revision', async () => {
  const opened = await openVideoWorkspace(id, source);
  const before = reviewAdvancedContentBaseline(opened.workspace.advanced);
  const restoredLane = graphicPair('Restored');
  const restoredCanvas = {
    width: 360,
    height: 360,
    crop: { x: 0.1, y: 0, width: 0.5625, height: 1 },
  };
  rows.get('recordings')!.set('beta-v1-recording', {
    ...betaV1Fixture.records.recordings[0],
    assetId: 'restored-local',
  });
  const { baseline: _baseline, ...legacyOpened } = opened.workspace;
  replaceLegacyWorkspaceFixture(rows, id, {
    ...legacyOpened,
    formatVersion: 3,
    sourceAssetId: 'restored-local',
    advanced: {
      ...opened.workspace.advanced,
      canvas: restoredCanvas,
      annotationEffects: restoredLane,
      ui: {
        ...opened.workspace.advanced.ui,
        workspaceColors: { dark: '#123456ff' },
        lockedTracks: { source: true },
        tracks: { ...opened.workspace.advanced.ui.tracks, originalAudio: false },
      },
    },
  });
  await expect(
    commitVideoWorkspace({
      aggregateId: id,
      expectedRevision: 1,
      expectedSourceAssetId: 'beta-v1-recording-asset',
      operation: {
        id: 'stale-crop',
        at: 1,
        target: 'advancedContent',
        before,
        after: {
          ...before,
          canvas: { ...restoredCanvas, crop: { ...restoredCanvas.crop, x: 0.3 } },
          annotationEffects: graphicPair('Stale'),
        },
      },
    })
  ).rejects.toMatchObject({ code: 'conflict' });
  await expect(
    saveVideoWorkspaceAdvanced({
      aggregateId: id,
      expectedRevision: 1,
      expectedSourceAssetId: 'beta-v1-recording-asset',
      advanced: opened.workspace.advanced,
    })
  ).rejects.toMatchObject({ code: 'conflict' });
  expect((await readVideoWorkspace(id))?.workspace.advanced.ui.workspaceColors).toEqual({
    dark: '#123456ff',
  });
  expect((await readVideoWorkspace(id))?.workspace.history).toEqual([]);
  expect((await readVideoWorkspace(id))?.workspace.advanced.canvas).toEqual(restoredCanvas);
  expect((await readVideoWorkspace(id))?.workspace.advanced.annotationEffects).toEqual(
    restoredLane
  );
});

it('refuses to create a session for a replaced file loaded before opening the editor', async () => {
  await expect(openVideoWorkspace(id, source, 'previous-file')).rejects.toMatchObject({
    code: 'changed-source',
  });
  expect(await readVideoWorkspace(id)).toBeNull();
});

it('commits cut focus preservation atomically and restores source geometry through undo and reload', async () => {
  const opened = await openVideoWorkspace(id, source);
  const advanced = createQuickEditAdvancedState();
  const first = {
    ...createQuickEditZoomRegion({ id: 'first', at: 0, duration: 1 }),
    linkTo: 'removed',
  };
  const removed = { ...createQuickEditZoomRegion({ id: 'removed', at: 3 }), linkTo: 'last' };
  const last = createQuickEditZoomRegion({ id: 'last', at: 9 });
  advanced.zoom.regions = [first, removed, last];
  const saved = await saveVideoWorkspaceAdvanced({
    aggregateId: id,
    expectedRevision: opened.workspace.revision,
    expectedSourceAssetId: 'beta-v1-recording-asset',
    advanced,
  });
  const args = {
    aggregateId: id,
    expectedRevision: saved.workspace.revision,
    expectedSourceAssetId: 'beta-v1-recording-asset',
    operation: {
      id: 'cut-focus',
      at: 10,
      target: 'edit',
      before: null,
      after: { id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 },
    },
  };
  harness.failure = true;
  await expect(commitVideoWorkspace(args)).rejects.toBeDefined();
  expect((await readVideoWorkspace(id))?.workspace).toEqual(saved.workspace);
  harness.failure = false;
  const committed = await commitVideoWorkspace(args);
  const { replayReviewHistory } = await import('../../../features/video/review/document');
  const derive = (workspace: typeof saved.workspace) =>
    replayReviewHistory(
      workspace.history,
      workspace.cursor,
      workspace.source,
      reviewAdvancedContentBaseline(workspace.advanced)
    ).advancedContent.zoom.regions;
  expect(derive(committed.workspace)).toMatchObject([
    { ...first, sourceAnchor: { start: 0, end: 1 } },
    { ...removed, start: 2, end: 3, sourceAnchor: { start: 3, end: 5 } },
    { ...last, start: 7, end: 9, sourceAnchor: { start: 9, end: 11 } },
  ]);
  expect((await openVideoWorkspace(id, source)).workspace).toEqual(committed.workspace);
  const undone = await moveVideoWorkspaceHistory({
    ...args,
    expectedRevision: committed.workspace.revision,
    direction: 'undo',
  });
  expect(derive(undone.workspace)).toMatchObject([first, removed, last]);
  const redone = await moveVideoWorkspaceHistory({
    ...args,
    expectedRevision: undone.workspace.revision,
    direction: 'redo',
  });
  expect(derive(redone.workspace)).toEqual(derive(committed.workspace));
});

it('atomically resumes a buffer and rejects a second tab at the old workspace revision', async () => {
  const { saveVideoWorkspaceSnapshot } = await import('./store');
  const opened = await openVideoWorkspace(id, source);
  const args = {
    aggregateId: id,
    expectedRevision: 1,
    expectedDraftRevision: null,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    workspace: { ...opened.workspace, history: [operation], cursor: 1 },
    draft: null,
  };
  const saved = await saveVideoWorkspaceSnapshot(args);
  expect(saved.workspace.history).toEqual([operation]);
  expect(saved.workspace.revision).toBe(2);
  await expect(saveVideoWorkspaceSnapshot(args)).rejects.toMatchObject({ code: 'conflict' });
  expect(await readVideoWorkspace(id)).toEqual(saved);
});

it('rejects a competing draft-only writer without replacing its text', async () => {
  const { saveVideoWorkspaceSnapshot } = await import('./store');
  const opened = await openVideoWorkspace(id, source);
  const draft = await saveVideoWorkspaceDraft({
    aggregateId: id,
    expectedRevision: 1,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    expectedDraftRevision: null,
    annotation,
    before: null,
  });
  await expect(
    saveVideoWorkspaceSnapshot({
      aggregateId: id,
      expectedRevision: 1,
      expectedSourceAssetId: opened.workspace.sourceAssetId,
      expectedDraftRevision: null,
      workspace: opened.workspace,
      draft: null,
    })
  ).rejects.toMatchObject({ code: 'conflict' });
  expect(await readVideoWorkspace(id)).toEqual(draft);
});

it('rejects malformed buffered snapshots and rolls back storage failures', async () => {
  const { saveVideoWorkspaceSnapshot } = await import('./store');
  const opened = await openVideoWorkspace(id, source);
  const args = {
    aggregateId: id,
    expectedRevision: 1,
    expectedDraftRevision: null,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    workspace: opened.workspace,
    draft: null,
  };
  await expect(saveVideoWorkspaceSnapshot({ ...args, workspace: {} })).rejects.toMatchObject({
    code: 'invalid',
  });
  await expect(saveVideoWorkspaceSnapshot({ ...args, draft: {} })).rejects.toMatchObject({
    code: 'invalid',
  });
  harness.failure = true;
  await expect(saveVideoWorkspaceSnapshot(args)).rejects.toThrow('No space');
  expect(await readVideoWorkspace(id)).toEqual(opened);
});

it('preserves a focus drag under Cut through undo, redo and reopen', async () => {
  const opened = await openVideoWorkspace(id, source);
  const before = reviewAdvancedContentBaseline(opened.workspace.advanced);
  const authored = {
    ...createQuickEditZoomRegion({ id: 'focus', at: 0, duration: 2 }),
    sourceAnchor: { start: 0, end: 2 },
    spotlight: createQuickEditSpotlight(),
  };
  before.zoom = { enabled: true, regions: [authored] };
  const saved = await saveVideoWorkspaceAdvanced({
    aggregateId: id,
    expectedRevision: opened.workspace.revision,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    advanced: { ...opened.workspace.advanced, zoom: before.zoom },
  });
  const cut = await commitVideoWorkspace({
    aggregateId: id,
    expectedRevision: saved.workspace.revision,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    operation: {
      id: 'cut',
      at: 1,
      target: 'edit',
      before: null,
      after: { id: 'cut', kind: 'cut', start: 3, end: 7, requestedStart: 3, requestedEnd: 7 },
    },
  });
  const { replayReviewHistory } = await import('../../../features/video/review/document');
  const current = replayReviewHistory(
    cut.workspace.history,
    cut.workspace.cursor,
    cut.workspace.source,
    reviewAdvancedContentBaseline(cut.workspace.advanced)
  ).advancedContent;
  const moved = {
    ...current,
    zoom: { enabled: true, regions: [{ ...authored, sourceAnchor: { start: 4, end: 6 } }] },
  };
  const committed = await commitVideoWorkspace({
    aggregateId: id,
    expectedRevision: cut.workspace.revision,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    operation: { id: 'drag', at: 2, target: 'advancedContent', before: current, after: moved },
  });
  const derive = (workspace: typeof opened.workspace) =>
    replayReviewHistory(
      workspace.history,
      workspace.cursor,
      workspace.source,
      reviewAdvancedContentBaseline(workspace.advanced)
    ).advancedContent.zoom.regions[0];
  expect(derive(committed.workspace)).toMatchObject({
    start: 0,
    end: 2,
    sourceAnchor: { start: 4, end: 6 },
  });
  const historyArgs = { aggregateId: id, expectedSourceAssetId: opened.workspace.sourceAssetId };
  const undone = await moveVideoWorkspaceHistory({
    ...historyArgs,
    expectedRevision: committed.workspace.revision,
    direction: 'undo',
  });
  expect(derive(undone.workspace)?.sourceAnchor).toEqual({ start: 0, end: 2 });
  const redone = await moveVideoWorkspaceHistory({
    ...historyArgs,
    expectedRevision: undone.workspace.revision,
    direction: 'redo',
  });
  expect(derive(redone.workspace)).toEqual(derive(committed.workspace));
  expect(derive((await openVideoWorkspace(id, source)).workspace)).toEqual(
    derive(committed.workspace)
  );
});

it('recovers legacy header history read-only, then commits and reopens normalized undo/redo', async () => {
  const opened = await openVideoWorkspace(id, source);
  const content = reviewAdvancedContentBaseline(opened.workspace.advanced);
  const legacyHeader = { kind: 'browser', title: 'Old browser', url: 'https://example.test' };
  const { baseline: _baseline, ...legacyBase } = opened.workspace;
  const legacy = {
    ...legacyBase,
    formatVersion: 3,
    advanced: { ...opened.workspace.advanced, windowHeader: legacyHeader },
    cursor: 1,
    history: [
      {
        id: 'old-header',
        at: 1,
        target: 'advancedContent',
        before: content,
        after: { ...content, windowHeader: legacyHeader },
      },
    ],
  };
  replaceLegacyWorkspaceFixture(rows, id, structuredClone(legacy));
  const recovered = await readVideoWorkspace(id);
  expect(recovered?.workspace.history).toEqual([]);
  expect(recovered?.workspace.cursor).toBe(0);
  expect(recovered?.workspace.advanced.windowHeader).toBeUndefined();
  expect(rows.get('video_workspaces')!.get(id)).toEqual(legacy);
  expect(await openVideoWorkspace(id, source)).toEqual(recovered);
  expect(rows.get('video_workspaces')!.get(id)).toEqual(legacy);
  const committed = await commitVideoWorkspace({
    aggregateId: id,
    expectedRevision: opened.workspace.revision,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    operation,
  });
  expect(committed.workspace.history).toEqual([operation]);
  const undone = await moveVideoWorkspaceHistory({
    aggregateId: id,
    expectedRevision: committed.workspace.revision,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    direction: 'undo',
  });
  expect(undone.workspace.cursor).toBe(0);
  expect((await readVideoWorkspace(id))?.workspace.history).toEqual([operation]);
});

it('authors new presentation defaults once and never installs them on legacy reopen', async () => {
  const opened = await openVideoWorkspace(id, source);
  expect(opened.workspace.advanced.presentation).toMatchObject({
    fadeIn: { enabled: true, duration: 0.4 },
    fadeOut: { enabled: true, duration: 0.4 },
    audioFade: false,
    intro: { mode: 'none' },
    outro: { mode: 'none' },
  });
  expect(await openVideoWorkspace(id, source)).toEqual(opened);
  const { presentation: _presentation, ...legacyAdvanced } = opened.workspace.advanced;
  const { baseline: _baseline, ...legacyWorkspace } = opened.workspace;
  replaceLegacyWorkspaceFixture(rows, id, {
    ...legacyWorkspace,
    formatVersion: 3,
    advanced: { ...legacyAdvanced, schemaVersion: 5 },
  });
  expect((await openVideoWorkspace(id, source)).workspace.advanced.presentation).toBeUndefined();
});

it.each(['create', 'reopen'] as const)(
  'retains the primary quick-edit source and recording atomically on %s',
  async (mode) => {
    if (mode === 'reopen') await openVideoWorkspace(id, source);
    const media = betaV1Fixture.records.media_library[0]!;
    const recording = betaV1Fixture.records.recordings[0]!;
    rows
      .get('media_library')!
      .set(id, { ...media, lifecycle: createLibraryLifecycle('temporary', 1) });
    rows
      .get('recordings')!
      .set(recording.id, { ...recording, lifecycle: createLibraryLifecycle('temporary', 1) });
    const snapshot = await openVideoWorkspace(id, source);
    expect(snapshot.workspace.history).toEqual([]);
    expect(rows.get('media_library')!.get(id)).toMatchObject({
      lifecycle: { storageClass: 'library' },
    });
    expect(rows.get('recordings')!.get(recording.id)).toMatchObject({
      assetId: recording.assetId,
      lifecycle: { storageClass: 'library' },
    });
  }
);

it('rolls back primary promotion when initial workspace publication fails', async () => {
  const media = betaV1Fixture.records.media_library[0]!;
  const recording = betaV1Fixture.records.recordings[0]!;
  rows
    .get('media_library')!
    .set(id, { ...media, lifecycle: createLibraryLifecycle('temporary', 1) });
  rows
    .get('recordings')!
    .set(recording.id, { ...recording, lifecycle: createLibraryLifecycle('temporary', 1) });
  const before = structuredClone(rows);
  harness.failure = true;
  await expect(openVideoWorkspace(id, source)).rejects.toThrow();
  expect(rows).toEqual(before);
});

it('opens a new Quick Edit session without promoting a capture or publishing an empty head', async () => {
  const media = betaV1Fixture.records.media_library[0]!;
  const recording = betaV1Fixture.records.recordings[0]!;
  rows
    .get('media_library')!
    .set(id, { ...media, lifecycle: createLibraryLifecycle('temporary', 1) });
  rows
    .get('recordings')!
    .set(recording.id, { ...recording, lifecycle: createLibraryLifecycle('temporary', 1) });
  const before = structuredClone(rows);
  const projectId = 'recording:quick-project:first';
  const opened = await readVideoWorkspaceOpening({
    aggregateId: projectId,
    sourceMediaId: id,
    source,
    expectedSourceAssetId: recording.assetId,
  });
  expect(opened).toMatchObject({
    original: { mediaId: id, createdAt: media.createdAt },
    snapshot: {
      workspace: { aggregateId: projectId, sourceMediaId: id, history: [] },
      draft: null,
    },
  });
  expect(rows).toEqual(before);
  expect(await readVideoWorkspace(projectId)).toBeNull();
});

it('publishes two first edits on one Quick Edit source without a partial write on failure', async () => {
  const media = betaV1Fixture.records.media_library[0]!;
  const recording = betaV1Fixture.records.recordings[0]!;
  rows
    .get('media_library')!
    .set(id, { ...media, lifecycle: createLibraryLifecycle('temporary', 1) });
  rows
    .get('recordings')!
    .set(recording.id, { ...recording, lifecycle: createLibraryLifecycle('temporary', 1) });
  const createSave = async (aggregateId: string, text: string) => {
    const opened = await readVideoWorkspaceOpening({
      aggregateId,
      sourceMediaId: id,
      source,
      expectedSourceAssetId: recording.assetId,
    });
    return {
      aggregateId,
      original: opened.original!,
      expectedRevision: opened.snapshot.workspace.revision,
      expectedDraftRevision: null,
      expectedSourceAssetId: recording.assetId,
      workspace: {
        ...opened.snapshot.workspace,
        history: [{ ...operation, after: { ...annotation, text } }],
        cursor: 1,
      },
      draft: null,
    };
  };
  const first = await createSave('recording:quick-project:first', 'First');
  const second = await createSave('recording:quick-project:second', 'Second');
  const before = structuredClone(rows);
  harness.failure = true;
  await expect(saveVideoWorkspaceSnapshot(first)).rejects.toThrow();
  expect(rows).toEqual(before);
  harness.failure = false;
  await Promise.all([saveVideoWorkspaceSnapshot(first), saveVideoWorkspaceSnapshot(second)]);
  for (const request of [first, second]) {
    expect((await readVideoWorkspace(request.aggregateId))?.workspace).toMatchObject({
      sourceMediaId: id,
      sourceAssetId: recording.assetId,
      generation: request.workspace.generation,
      revision: 2,
      history: request.workspace.history,
    });
  }
  expect([...rows.get('media_library')!.keys()]).toEqual([id]);
  expect(rows.get('media_library')!.get(id)).toMatchObject({
    lifecycle: { storageClass: 'library' },
    savedIndependently: false,
  });
  await expect(saveVideoWorkspaceSnapshot(first)).rejects.toMatchObject({ code: 'conflict' });
  expect(rows.get('video_workspaces')?.size).toBe(2);
});

it('rejects first-save commands from before a source restore or project purge', async () => {
  const recording = betaV1Fixture.records.recordings[0]!;
  const aggregateId = 'recording:quick-project:original-lifetime';
  const capture = async () => {
    const opening = await readVideoWorkspaceOpening({
      aggregateId,
      sourceMediaId: id,
      source,
      expectedSourceAssetId: recording.assetId,
    });
    return {
      aggregateId,
      original: opening.original!,
      expectedRevision: opening.snapshot.workspace.revision,
      expectedDraftRevision: null,
      expectedSourceAssetId: recording.assetId,
      workspace: { ...opening.snapshot.workspace, history: [operation], cursor: 1 },
      draft: null,
    };
  };
  const beforeRestore = await capture();
  const targets = [{ kind: 'media', id }] as const;
  await moveStoredItemsToTrash(targets, 10);
  await restoreStoredItemsFromTrash(targets, 20);
  await expect(saveVideoWorkspaceSnapshot(beforeRestore)).rejects.toMatchObject({
    code: 'conflict',
  });
  expect(await readVideoWorkspace(aggregateId)).toBeNull();

  const current = await capture();
  const accepted = await saveVideoWorkspaceSnapshot(current);
  await deleteVideoWorkspaceProject(aggregateId, accepted.workspace.revision);
  await expect(saveVideoWorkspaceSnapshot(current)).rejects.toMatchObject({ code: 'conflict' });
  expect(await readVideoWorkspace(aggregateId)).toBeNull();
  expect(rows.get('media_library')?.has(id)).toBe(true);
});

it.each([1, 2] as const)(
  'keeps read-only legacy format %s and materializes one permanent project on explicit reopen',
  async (formatVersion) => {
    const opened = await openVideoWorkspace(id, source);
    const { project: _project, baseline: _baseline, ...legacy } = opened.workspace;
    replaceLegacyWorkspaceFixture(rows, id, {
      ...legacy,
      formatVersion,
      ...(formatVersion === 2
        ? {
            baseline: {
              annotations: [],
              edits: [],
              canvasComments: [],
              advancedContent: reviewAdvancedContentBaseline(legacy.advanced),
            },
          }
        : {}),
    });
    const before = structuredClone(rows);
    expect((await readVideoWorkspace(id))?.workspace.project).toBeUndefined();
    expect(rows).toEqual(before);
    const reopened = await openVideoWorkspace(id, source);
    expect(reopened.workspace).toMatchObject({
      formatVersion: 4,
      revision: legacy.revision + 1,
      history: legacy.history,
      sourceAssetId: legacy.sourceAssetId,
      project: { name: 'beta-v1.webm', lifecycle: { storageClass: 'library' } },
    });
    expect(reopened.storageFormatVersion).toBe(7);
    expect(await openVideoWorkspace(id, source)).toEqual(reopened);
  }
);

it('refuses a new quick-edit project on a trashed source without implicit restore or promotion', async () => {
  const media = betaV1Fixture.records.media_library[0]!;
  rows
    .get('media_library')!
    .set(id, { ...media, lifecycle: { ...createLibraryLifecycle('temporary', 1), trashedAt: 3 } });
  const before = structuredClone(rows);
  await expect(openVideoWorkspace(id, source)).rejects.toMatchObject({ code: 'missing-media' });
  expect(rows).toEqual(before);
});

it('materializes legacy metadata and consumes recovery in one workspace revision', async () => {
  const opened = await openVideoWorkspace(id, source);
  await saveVideoWorkspaceDraft({
    aggregateId: id,
    expectedRevision: 1,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    expectedDraftRevision: null,
    annotation,
    before: null,
  });
  const { project: _project, baseline: _baseline, ...legacy } = opened.workspace;
  replaceLegacyWorkspaceFixture(rows, id, { ...legacy, formatVersion: 1 });
  const result = await saveVideoWorkspaceDraft({
    aggregateId: id,
    expectedRevision: 1,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    expectedDraftRevision: 1,
    annotation: null,
    before: null,
  });
  expect(result.draft).toBeNull();
  expect(result.workspace).toMatchObject({
    revision: 2,
    formatVersion: 4,
    project: { lifecycle: { storageClass: 'library' } },
  });
  expect(result.storageFormatVersion).toBe(7);
});

it('preserves authoritative project name and Trash when a buffered content snapshot contains different metadata', async () => {
  const opened = await openVideoWorkspace(id, source);
  const project = {
    name: 'Retained name',
    lifecycle: { storageClass: 'library' as const, savedAt: 1, updatedAt: 2, trashedAt: 3 },
  };
  replaceLegacyWorkspaceFixture(rows, id, { ...opened.workspace, project });
  const snapshot = await saveVideoWorkspaceSnapshot({
    aggregateId: id,
    expectedRevision: 1,
    expectedDraftRevision: null,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    workspace: {
      ...opened.workspace,
      project: {
        name: 'Buffer name',
        lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 2 },
      },
    },
    draft: null,
  });
  expect(snapshot.workspace.project).toEqual(project);
  expect((await readVideoWorkspace(id))?.workspace.project).toEqual(project);
});

it.each(['legacy', 'metadata', 'rollback'] as const)(
  'retains external Library origins on explicit reopen (%s)',
  async (mode) => {
    let failPublication = false;
    const fixture = createReviewWorkspaceStoreFixture(
      (storeName) => failPublication && storeName === 'video_workspaces'
    );
    rows = fixture.rows;
    harness.database.mockResolvedValue(fixture.database);
    const opened = await openVideoWorkspace(id, source);
    const { project, baseline: _baseline, ...legacy } = opened.workspace;
    const workspace = {
      ...legacy,
      ...(mode === 'metadata' ? { formatVersion: 3, project } : { formatVersion: 1 }),
      advanced: {
        ...legacy.advanced,
        audio: {
          ...legacy.advanced.audio,
          music: [
            {
              id: 'music',
              assetId: 'project-asset:music',
              timelineStart: 0,
              sourceOffset: 0,
              duration: 1,
              volume: 1,
              muted: false,
              fadeIn: 0,
              fadeOut: 0,
            },
          ],
        },
      },
    };
    replaceLegacyWorkspaceFixture(rows, id, workspace);
    rows.get('project_assets')!.set('music', {
      id: 'music',
      assetId: 'music-bytes',
      originMediaId: 'origin',
      mimeType: 'audio/mpeg',
      size: 4,
      createdAt: 1,
    });
    rows.get('media_library')!.set('origin', {
      ...betaV1Fixture.records.media_library[0]!,
      id: 'origin',
      kind: 'audio',
      mimeType: 'audio/mpeg',
      source: { kind: 'stored-asset', assetId: 'origin-bytes' },
      size: 4,
      duration: 1,
      width: null,
      height: null,
      lifecycle: { ...createLibraryLifecycle('temporary', 1), trashedAt: 3 },
    });
    expect((await readVideoWorkspace(id))?.workspace.advanced.audio.music).toHaveLength(1);
    const before = structuredClone(rows);
    failPublication = mode === 'rollback';
    if (failPublication) {
      await expect(openVideoWorkspace(id, source)).rejects.toThrow();
      expect(rows).toEqual(before);
    } else {
      const reopened = await openVideoWorkspace(id, source);
      expect(reopened.workspace.advanced.audio.music).toEqual(workspace.advanced.audio.music);
      expect(rows.get('media_library')!.get('origin')).toMatchObject({
        lifecycle: { storageClass: 'library', trashedAt: 3 },
      });
      expect(await openVideoWorkspace(id, source)).toEqual(reopened);
    }
  }
);

it('retains one project normalization decision through quota retry, stale publication, undo and reopen', async () => {
  const { workspace } = await openVideoWorkspace(id, source);
  const before = reviewAdvancedContentBaseline(workspace.advanced);
  const peakReduction = {
    signal: '9'.repeat(64),
    count: 1,
    dips: [{ start: 4800, end: 5280, db: 6 }],
  };
  const after = {
    ...before,
    audio: { ...before.audio, normalization: 'tutorial-v1' as const, peakReduction },
  };
  const identity = { aggregateId: id, expectedSourceAssetId: workspace.sourceAssetId };
  const request = {
    ...identity,
    expectedRevision: workspace.revision,
    operation: { id: 'master', at: 1, target: 'advancedContent' as const, before, after },
  };
  harness.failure = true;
  await expect(commitVideoWorkspace(request)).rejects.toMatchObject({ name: 'QuotaExceededError' });
  harness.failure = false;
  expect((await readVideoWorkspace(id))?.workspace).toEqual(workspace);
  const saved = await commitVideoWorkspace(request);
  await expect(commitVideoWorkspace(request)).rejects.toMatchObject({ code: 'conflict' });
  const read = async () => {
    const { workspace: reopened } = await openVideoWorkspace(id, source);
    expect(reopened.history).toHaveLength(1);
    return replayReviewHistory(
      reopened.history,
      reopened.cursor,
      source,
      reviewDocumentBaseline(reopened)
    ).advancedContent.audio;
  };
  expect(await read()).toEqual(after.audio);
  const undone = await moveVideoWorkspaceHistory({
    ...identity,
    expectedRevision: saved.workspace.revision,
    direction: 'undo',
  });
  expect(await read()).toEqual(before.audio);
  await moveVideoWorkspaceHistory({
    ...identity,
    expectedRevision: undone.workspace.revision,
    direction: 'redo',
  });
  expect(await read()).toEqual(after.audio);
});

it('retains scene history through stale writes, quota failure, retry, undo and reopen', async () => {
  const opened = await openVideoWorkspace(id, source);
  const before = reviewAdvancedContentBaseline(opened.workspace.advanced);
  const canvas = { width: 360, height: 360, crop: { x: 0.2, y: 0, width: 0.5625, height: 1 } };
  const webcam = {
    ...createQuickEditWebcam('project-asset:camera', source, canvas),
    timeDomain: 'result' as const,
    split: 'left' as const,
    screenBehavior: 'shift' as const,
    shadowDirection: { mode: 'angle' as const, angle: 225 },
    positions: [
      {
        id: 'camera-point',
        time: 3,
        placement: { x: 0.5, y: 0.5, width: 0.3, height: 0.3 },
        transition: { type: 'ease-in-out' as const, duration: 0.5 },
      },
    ],
    hiddenRanges: [{ id: 'camera-hide', start: 2.5, end: 4.5 }],
  };
  const zoom = {
    enabled: true,
    regions: [
      {
        ...createQuickEditZoomRegion({ id: 'border', at: 1, duration: 2, endMax: source.duration }),
        border: {
          ...createQuickEditBorder(),
          origin: 'bottom-left' as const,
          reveal: 'draw-both' as const,
          exitReveal: 'erase-both' as const,
        },
      },
    ],
  };
  rows.get('project_assets')!.set('camera', {
    id: 'camera',
    assetId: 'camera-bytes',
    mimeType: 'video/webm',
    size: 4,
    createdAt: 1,
  });
  const args = {
    aggregateId: id,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    expectedRevision: opened.workspace.revision,
    operation: {
      id: 'crop',
      at: 1,
      target: 'advancedContent' as const,
      before,
      after: { ...before, canvas, webcam, zoom },
    },
  };
  harness.failure = true;
  await expect(commitVideoWorkspace(args)).rejects.toMatchObject({ name: 'QuotaExceededError' });
  expect(await readVideoWorkspace(id)).toEqual(opened);
  harness.failure = false;
  const saved = await commitVideoWorkspace(args);
  await expect(commitVideoWorkspace(args)).rejects.toMatchObject({ code: 'conflict' });
  const reopened = await openVideoWorkspace(id, source);
  expect(reopened.workspace.history).toHaveLength(1);
  expect(reopened.workspace.history[0]).toMatchObject({ after: { canvas, webcam, zoom } });
  const undone = await moveVideoWorkspaceHistory({
    aggregateId: id,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    expectedRevision: saved.workspace.revision,
    direction: 'undo',
  });
  expect(undone.workspace.cursor).toBe(0);
  const redone = await moveVideoWorkspaceHistory({
    aggregateId: id,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    expectedRevision: undone.workspace.revision,
    direction: 'redo',
  });
  expect(redone.workspace.history).toEqual(saved.workspace.history);
  const cut = {
    id: 'cut-camera',
    kind: 'cut' as const,
    start: 2,
    end: 5,
    requestedStart: 2,
    requestedEnd: 5,
  };
  const cutArgs = {
    aggregateId: id,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    expectedRevision: redone.workspace.revision,
    operation: { id: 'add-camera-cut', at: 2, target: 'edit', before: null, after: cut },
  };
  harness.failure = true;
  await expect(commitVideoWorkspace(cutArgs)).rejects.toMatchObject({ name: 'QuotaExceededError' });
  expect(await readVideoWorkspace(id)).toEqual(redone);
  harness.failure = false;
  await commitVideoWorkspace(cutArgs);
  await expect(commitVideoWorkspace(cutArgs)).rejects.toMatchObject({ code: 'conflict' });
  const afterCut = await openVideoWorkspace(id, source);
  expect(afterCut.workspace.history.at(-1)).toMatchObject({ preserveWebcamAnchors: true });
  expect(inspectVideoWorkspace(afterCut.workspace).document?.advancedContent.webcam).toMatchObject({
    positions: [{ ...webcam.positions[0], pointAnchor: { sourceTime: 3 } }],
    hiddenRanges: webcam.hiddenRanges,
  });
});

it('preserves workspace colors against a parallel stale UI writer and through reopen', async () => {
  const opened = await openVideoWorkspace(id, source);
  const advanced = {
    ...opened.workspace.advanced,
    ui: {
      ...opened.workspace.advanced.ui,
      workspaceColors: { light: '#abcdefff', dark: '#123456ff' },
      lockedTracks: { source: true, music: true },
      tracks: { ...opened.workspace.advanced.ui.tracks, originalAudio: false, music: true },
    },
  };
  const request = {
    aggregateId: id,
    expectedRevision: opened.workspace.revision,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    advanced,
  };
  await saveVideoWorkspaceAdvanced(request);
  await expect(
    saveVideoWorkspaceAdvanced({ ...request, advanced: opened.workspace.advanced })
  ).rejects.toMatchObject({ code: 'conflict' });
  const reopened = await openVideoWorkspace(id, source);
  expect(reopened.workspace.advanced.ui).toEqual(advanced.ui);
  expect(reopened.workspace.history).toEqual([]);
});

it('creates an independent project and preserves the previous identity, history and recovery', async () => {
  let previous = await openVideoWorkspace(id, source);
  previous = await commitVideoWorkspace({
    aggregateId: id,
    expectedRevision: previous.workspace.revision,
    expectedSourceAssetId: previous.workspace.sourceAssetId,
    operation,
  });
  previous = await moveVideoWorkspaceHistory({
    aggregateId: id,
    expectedRevision: previous.workspace.revision,
    expectedSourceAssetId: previous.workspace.sourceAssetId,
    direction: 'undo',
  });
  previous = await saveVideoWorkspaceDraft({
    aggregateId: id,
    expectedRevision: previous.workspace.revision,
    expectedSourceAssetId: previous.workspace.sourceAssetId,
    annotation,
    before: null,
    expectedDraftRevision: null,
  });
  const newProjectId = 'recording:quick-project:archive';
  const next = await createVideoWorkspaceProject({
    aggregateId: id,
    expectedRevision: previous.workspace.revision,
    expectedSourceAssetId: previous.workspace.sourceAssetId,
    expectedGeneration: previous.workspace.generation,
    newProjectId,
  });
  expect(next.workspace).toMatchObject({
    aggregateId: newProjectId,
    sourceMediaId: id,
    revision: 1,
    history: [],
    cursor: 0,
  });
  expect(next.workspace.createdAt).toBeGreaterThan(previous.workspace.createdAt);
  expect(next.draft).toBeNull();
  expect(await openVideoWorkspace(id, source)).toEqual({
    workspace: { ...previous.workspace, revision: previous.workspace.revision + 1 },
    draft: previous.draft,
  });
  expect(await openVideoWorkspace(newProjectId, source)).toEqual(next);
  await expect(
    commitVideoWorkspace({
      aggregateId: id,
      expectedRevision: previous.workspace.revision,
      expectedSourceAssetId: previous.workspace.sourceAssetId,
      operation,
    })
  ).rejects.toMatchObject({ code: 'conflict' });
});

it('acknowledges New retry without resetting subsequent edits or changing another source', async () => {
  const otherId = 'recording:other-video';
  rows
    .get('media_library')!
    .set(otherId, { ...betaV1Fixture.records.media_library[0], id: otherId });
  const other = await openVideoWorkspace(otherId, source);
  const previous = await openVideoWorkspace(id, source);
  const args = {
    aggregateId: id,
    expectedRevision: previous.workspace.revision,
    expectedSourceAssetId: previous.workspace.sourceAssetId,
    expectedGeneration: previous.workspace.generation,
    newProjectId: 'recording:quick-project:retry',
  };
  const next = await createVideoWorkspaceProject(args);
  const edited = await commitVideoWorkspace({
    aggregateId: next.workspace.aggregateId,
    expectedRevision: next.workspace.revision,
    expectedSourceAssetId: next.workspace.sourceAssetId,
    operation,
  });
  expect(await createVideoWorkspaceProject(args)).toEqual(edited);
  expect(await readVideoWorkspace(otherId)).toEqual(other);
  await expect(
    createVideoWorkspaceProject({ ...args, newProjectId: 'recording:quick-project:competing' })
  ).rejects.toMatchObject({ code: 'conflict' });
  expect(await readVideoWorkspace('recording:quick-project:competing')).toBeNull();
});

it('rolls back New failure and allows the same command to retry', async () => {
  const previous = await openVideoWorkspace(id, source);
  const before = structuredClone(rows);
  const args = {
    aggregateId: id,
    expectedRevision: previous.workspace.revision,
    expectedSourceAssetId: previous.workspace.sourceAssetId,
    expectedGeneration: previous.workspace.generation,
    newProjectId: 'recording:quick-project:failed',
  };
  harness.failure = true;
  await expect(createVideoWorkspaceProject(args)).rejects.toThrow();
  expect(rows).toEqual(before);
  harness.failure = false;
  const next = await createVideoWorkspaceProject(args);
  expect(next.workspace.aggregateId).toBe(args.newProjectId);
  expect((await readVideoWorkspace(id))?.workspace.history).toEqual(previous.workspace.history);
});

it('creates another sibling without replacing its originating project', async () => {
  const initial = await openVideoWorkspace(id, source);
  await createVideoWorkspaceProject({
    aggregateId: id,
    expectedRevision: initial.workspace.revision,
    expectedSourceAssetId: initial.workspace.sourceAssetId,
    expectedGeneration: initial.workspace.generation,
    newProjectId: 'recording:quick-project:first',
  });
  const first = await readVideoWorkspace('recording:quick-project:first');
  if (!first) throw new Error('Missing independent project');
  const next = await createVideoWorkspaceProject({
    aggregateId: first.workspace.aggregateId,
    expectedRevision: first.workspace.revision,
    expectedSourceAssetId: first.workspace.sourceAssetId,
    expectedGeneration: first.workspace.generation,
    newProjectId: 'recording:quick-project:second',
  });
  expect(next.workspace.aggregateId).toBe('recording:quick-project:second');
  expect(await readVideoWorkspace('recording:quick-project:first')).toEqual({
    ...first,
    workspace: { ...first.workspace, revision: first.workspace.revision + 1 },
  });
  expect(
    (await readVideoWorkspace('recording:quick-project:second'))?.workspace.sourceMediaId
  ).toBe(id);
});

it('admits only one of two parallel New commands from the same project revision', async () => {
  const opened = await openVideoWorkspace(id, source);
  const args = {
    aggregateId: id,
    expectedRevision: opened.workspace.revision,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    expectedGeneration: opened.workspace.generation,
  };
  const results = await Promise.allSettled([
    createVideoWorkspaceProject({ ...args, newProjectId: 'recording:quick-project:parallel-a' }),
    createVideoWorkspaceProject({ ...args, newProjectId: 'recording:quick-project:parallel-b' }),
  ]);
  expect(results.map((result) => result.status)).toEqual(['fulfilled', 'rejected']);
  expect(results[1]).toMatchObject({ reason: { code: 'conflict' } });
  expect(await readVideoWorkspace('recording:quick-project:parallel-a')).not.toBeNull();
  expect(await readVideoWorkspace('recording:quick-project:parallel-b')).toBeNull();
  expect((await readVideoWorkspace(id))?.workspace.revision).toBe(opened.workspace.revision + 1);
});

it('rolls back the new project when updating the previous workspace fails', async () => {
  let armed = false;
  let heads = 0;
  const fixture = createReviewWorkspaceStoreFixture(
    (store) => armed && store === 'video_workspaces' && ++heads === 2
  );
  harness.database.mockResolvedValue(fixture.database);
  const opened = await openVideoWorkspace(id, source);
  const before = structuredClone(fixture.rows);
  armed = true;
  await expect(
    createVideoWorkspaceProject({
      aggregateId: id,
      expectedRevision: opened.workspace.revision,
      expectedSourceAssetId: opened.workspace.sourceAssetId,
      expectedGeneration: opened.workspace.generation,
      newProjectId: 'recording:quick-project:partial',
    })
  ).rejects.toThrow();
  expect(fixture.rows).toEqual(before);
});

it('retains the original and refuses replay after the new project is purged', async () => {
  const opened = await openVideoWorkspace(id, source);
  const command = {
    aggregateId: id,
    expectedRevision: opened.workspace.revision,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    expectedGeneration: opened.workspace.generation,
    newProjectId: 'recording:quick-project:retained',
  };
  const next = await createVideoWorkspaceProject(command);
  await deleteVideoWorkspaceProject(next.workspace.aggregateId, next.workspace.revision);
  expect(await readVideoWorkspace(next.workspace.aggregateId)).toBeNull();
  expect((await readVideoWorkspace(id))?.workspace.sourceAssetId).toBe(
    opened.workspace.sourceAssetId
  );
  await expect(createVideoWorkspaceProject(command)).rejects.toMatchObject({ code: 'conflict' });
});

it('rejects an old New command after recreating its parent at the same revision', async () => {
  const opened = await openVideoWorkspace(id, source);
  const command = {
    aggregateId: id,
    expectedRevision: opened.workspace.revision,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    expectedGeneration: opened.workspace.generation,
    newProjectId: 'recording:quick-project:delayed',
  };
  await deleteVideoWorkspaceProject(id, opened.workspace.revision);
  const reopened = await openVideoWorkspace(id, source);
  expect(reopened.workspace.revision).toBe(command.expectedRevision);
  expect(reopened.workspace.sourceAssetId).toBe(command.expectedSourceAssetId);
  const before = structuredClone(rows);
  await expect(createVideoWorkspaceProject(command)).rejects.toMatchObject({ code: 'conflict' });
  expect(rows).toEqual(before);
  expect(await readVideoWorkspace(command.newProjectId)).toBeNull();
});

it('refuses a delayed Cut after deleting and recreating a workspace for the same file', async () => {
  const opened = await openVideoWorkspace(id, source);
  const old = opened.workspace;
  const command = {
    aggregateId: id,
    expectedRevision: old.revision,
    expectedSourceAssetId: old.sourceAssetId,
    expectedGeneration: old.generation,
    operation: {
      id: 'old-cut',
      at: 1,
      target: 'edit',
      before: null,
      after: { id: 'removed', kind: 'cut', start: 2, end: 5, requestedStart: 2, requestedEnd: 5 },
    },
  };
  await deleteVideoWorkspaceProject(id, old.revision);
  const { workspace: current } = await openVideoWorkspace(id, source);
  expect(current.sourceAssetId).toBe(old.sourceAssetId);
  expect(current.revision).toBe(old.revision);
  expect(current.generation).not.toBe(old.generation);
  const before = structuredClone(rows);
  await expect(commitVideoWorkspace(command)).rejects.toMatchObject({ code: 'conflict' });
  expect(rows).toEqual(before);
  const fresh = {
    ...command,
    expectedGeneration: current.generation,
  };
  const contenders = await Promise.allSettled([
    commitVideoWorkspace(fresh),
    commitVideoWorkspace({ ...fresh, operation: { ...fresh.operation, id: 'other-cut' } }),
  ]);
  expect(contenders.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
  expect(contenders.find(({ status }) => status === 'rejected')).toMatchObject({
    reason: { code: 'conflict' },
  });
  const saved = await readVideoWorkspace(id);
  expect(saved?.workspace.history).toHaveLength(1);
  expect(saved?.workspace.history[0]).toMatchObject({
    preserveWebcamAnchors: true,
  });
});

it('publishes text anchors atomically and retains them through conflict, retry, history and reopen', async () => {
  const opened = await openVideoWorkspace(id, source);
  const advanced = createQuickEditAdvancedState();
  const title = createReviewAnnotationTextClip('title', 'On result time', 5, 11, 0);
  title.entrance.preset = 'typewriter';
  const lane = { enabled: true, instances: [], textClips: [title] };
  advanced.annotationEffects = lane;
  advanced.text = {
    version: 1,
    fragments: [
      {
        id: 'text',
        start: 8,
        end: 10,
        text: 'Later',
        originalText: '',
        revision: 0,
        timingRevision: 0,
        timeDomain: 'source',
        showInVideo: true,
        alignment: 'manual',
      },
    ],
  };
  const saved = await saveVideoWorkspaceAdvanced({
    aggregateId: id,
    expectedRevision: opened.workspace.revision,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    advanced,
  });
  const args = {
    aggregateId: id,
    expectedRevision: saved.workspace.revision,
    expectedSourceAssetId: saved.workspace.sourceAssetId,
    operation: {
      id: 'text-cut',
      at: 1,
      target: 'edit',
      before: null,
      after: { id: 'cut', kind: 'cut', start: 1, end: 3, requestedStart: 1, requestedEnd: 3 },
    },
  };
  harness.failure = true;
  await expect(commitVideoWorkspace(args)).rejects.toMatchObject({ name: 'QuotaExceededError' });
  expect((await readVideoWorkspace(id))?.workspace).toEqual(saved.workspace);
  harness.failure = false;
  const [first, stale] = await Promise.allSettled([
    commitVideoWorkspace(args),
    commitVideoWorkspace({ ...args, operation: { ...args.operation, id: 'stale-cut' } }),
  ]);
  expect(first.status).toBe('fulfilled');
  expect(stale).toMatchObject({ status: 'rejected', reason: { code: 'conflict' } });
  if (first.status !== 'fulfilled') throw first.reason;
  const committed = first.value;
  const { replayReviewHistory } = await import('../../../features/video/review/document');
  const content = (workspace: typeof saved.workspace) =>
    replayReviewHistory(
      workspace.history,
      workspace.cursor,
      workspace.source,
      reviewAdvancedContentBaseline(workspace.advanced)
    ).advancedContent;
  const anchoredLane = {
    ...lane,
    textClips: [{ ...title, visualAnchor: [{ start: 5, end: 11, offset: 0, rate: 1 }] }],
  };
  const text = (workspace: typeof saved.workspace) => content(workspace).text;
  expect(content(committed.workspace).annotationEffects).toEqual(anchoredLane);
  expect(text(committed.workspace)?.fragments[0]).toMatchObject({
    start: 6,
    end: 8,
    sourceAnchor: { duration: 2, spans: [{ start: 8, end: 10, offset: 0, duration: 2 }] },
  });
  expect(committed.workspace.history.at(-1)).toMatchObject({
    preserveTextAnchors: true,
    preserveAnnotationTextAnchors: true,
  });
  const reopened = await openVideoWorkspace(id, source);
  expect(text(reopened.workspace)).toEqual(text(committed.workspace));
  expect(content(reopened.workspace).annotationEffects).toEqual(anchoredLane);
  const undone = await moveVideoWorkspaceHistory({
    ...args,
    expectedRevision: committed.workspace.revision,
    direction: 'undo',
  });
  expect(text(undone.workspace)).toEqual(advanced.text);
  expect(content(undone.workspace).annotationEffects).toEqual(lane);
  const redone = await moveVideoWorkspaceHistory({
    ...args,
    expectedRevision: undone.workspace.revision,
    direction: 'redo',
  });
  expect(text(redone.workspace)).toEqual(text(committed.workspace));
  expect(content(redone.workspace).annotationEffects).toEqual(anchoredLane);
});

it('publishes native text atomically through conflict, retry, history and reopen', async () => {
  const { workspace } = await openVideoWorkspace(id, source);
  const before = reviewAdvancedContentBaseline(workspace.advanced);
  const title = createReviewAnnotationTextClip('title', 'Результат 👩🏽‍💻', 5, 8, 0);
  title.attachment = 'content';
  title.entrance.preset = 'cascade';
  title.loop.preset = 'shine';
  title.exit.preset = 'fade';
  title.transform.x = 0.25;
  const lane = { enabled: true, instances: [], textClips: [title] };
  const args = {
    aggregateId: id,
    expectedRevision: workspace.revision,
    expectedSourceAssetId: workspace.sourceAssetId,
    operation: {
      id: 'title-add',
      at: 1,
      target: 'advancedContent',
      before,
      after: { ...before, annotationEffects: lane },
    },
  };
  await expect(
    commitVideoWorkspace({
      ...args,
      operation: { ...args.operation, after: { ...args.operation.after, schemaVersion: 35 } },
    })
  ).rejects.toMatchObject({ code: 'invalid' });
  expect((await readVideoWorkspace(id))?.workspace).toEqual(workspace);
  harness.failure = true;
  await expect(commitVideoWorkspace(args)).rejects.toMatchObject({ name: 'QuotaExceededError' });
  expect((await readVideoWorkspace(id))?.workspace).toEqual(workspace);
  harness.failure = false;
  const [accepted, stale] = await Promise.allSettled([
    commitVideoWorkspace(args),
    commitVideoWorkspace({
      ...args,
      operation: { ...args.operation, id: 'parallel-title' },
    }),
  ]);
  if (accepted.status !== 'fulfilled') throw accepted.reason;
  expect(stale).toMatchObject({ status: 'rejected', reason: { code: 'conflict' } });
  const { replayReviewHistory } = await import('../../../features/video/review/document');
  const authored = (value: typeof workspace) =>
    replayReviewHistory(
      value.history,
      value.cursor,
      value.source,
      reviewAdvancedContentBaseline(value.advanced)
    ).advancedContent.annotationEffects;
  expect(authored(accepted.value.workspace)).toEqual(lane);
  const undone = await moveVideoWorkspaceHistory({
    ...args,
    expectedRevision: accepted.value.workspace.revision,
    direction: 'undo',
  });
  expect(authored(undone.workspace)).toBeUndefined();
  const redone = await moveVideoWorkspaceHistory({
    ...args,
    expectedRevision: undone.workspace.revision,
    direction: 'redo',
  });
  expect(authored(redone.workspace)).toEqual(lane);
  expect(authored((await openVideoWorkspace(id, source)).workspace)).toEqual(lane);
});

it('publishes cursorAppearance and motion inherit atomically on conflict, retry, undo/redo, reopen', async () => {
  const { workspace } = await openVideoWorkspace(id, source);
  const before = reviewAdvancedContentBaseline(workspace.advanced);
  expect(before).not.toHaveProperty('cursorAppearance');

  const cursorAppearance = {
    mode: 'fixed' as const,
    set: 'apple' as const,
    shape: 'crosshair' as const,
    size: 60,
    color: '#224466',
    outline: '#ffffff',
    shadow: false,
  };
  const cursorMotions = [
    {
      id: 'cursor-clip',
      start: 2,
      end: 5,
      timeDomain: 'result' as const,
      enabled: true,
      shape: 'grab' as const,
      size: 48,
      color: '#000000',
      outline: '#ffffff',
      shadow: true,
      easing: 'smooth' as const,
      points: [
        { id: 'pt-0', at: 0, x: 0.15, y: 0.25, easing: 'linear' as const },
        { id: 'pt-1', at: 1, x: 0.85, y: 0.75 },
      ],
      inherit: { appearance: true as const, path: true as const },
    },
  ];
  const args = {
    aggregateId: id,
    expectedRevision: workspace.revision,
    expectedSourceAssetId: workspace.sourceAssetId,
    operation: {
      id: 'cursor-appearance-add',
      at: 1,
      target: 'advancedContent' as const,
      before,
      after: { ...before, cursorAppearance, cursorMotions },
    },
  };

  await expect(
    commitVideoWorkspace({
      ...args,
      operation: {
        ...args.operation,
        after: { ...args.operation.after, schemaVersion: 41 as typeof before.schemaVersion },
      },
    })
  ).rejects.toMatchObject({ code: 'invalid' });
  expect((await readVideoWorkspace(id))?.workspace).toEqual(workspace);

  harness.failure = true;
  await expect(commitVideoWorkspace(args)).rejects.toMatchObject({ name: 'QuotaExceededError' });
  expect((await readVideoWorkspace(id))?.workspace).toEqual(workspace);
  harness.failure = false;

  const [accepted, stale] = await Promise.allSettled([
    commitVideoWorkspace(args),
    commitVideoWorkspace({
      ...args,
      operation: { ...args.operation, id: 'parallel-cursor-appearance' },
    }),
  ]);
  if (accepted.status !== 'fulfilled') throw accepted.reason;
  expect(stale).toMatchObject({ status: 'rejected', reason: { code: 'conflict' } });

  const { replayReviewHistory } = await import('../../../features/video/review/document');
  const authored = (value: typeof workspace) =>
    replayReviewHistory(
      value.history,
      value.cursor,
      value.source,
      reviewAdvancedContentBaseline(value.advanced)
    ).advancedContent;

  expect(authored(accepted.value.workspace).cursorAppearance).toEqual(cursorAppearance);
  expect(authored(accepted.value.workspace).cursorMotions).toEqual(cursorMotions);

  const undone = await moveVideoWorkspaceHistory({
    ...args,
    expectedRevision: accepted.value.workspace.revision,
    direction: 'undo',
  });
  expect(authored(undone.workspace)).not.toHaveProperty('cursorAppearance');
  expect(authored(undone.workspace).cursorMotions).toBeUndefined();

  const redone = await moveVideoWorkspaceHistory({
    ...args,
    expectedRevision: undone.workspace.revision,
    direction: 'redo',
  });
  expect(authored(redone.workspace).cursorAppearance).toEqual(cursorAppearance);
  expect(authored(redone.workspace).cursorMotions).toEqual(cursorMotions);

  const reopened = await openVideoWorkspace(id, source);
  expect(authored(reopened.workspace).cursorAppearance).toEqual(cursorAppearance);
  expect(authored(reopened.workspace).cursorMotions).toEqual(cursorMotions);
});

it('reopens v41 workspace and history with mixed anchored and overlapping unanchored cursor motions', async () => {
  const opened = await openVideoWorkspace(id, source);
  const mkMotion = (motionId: string, start: number, end: number) => ({
    id: motionId,
    start,
    end,
    timeDomain: 'result' as const,
    enabled: true,
    shape: 'arrow' as const,
    size: 48,
    color: '#000000',
    outline: '#ffffff',
    shadow: true,
    easing: 'smooth' as const,
    points: [
      { id: `${motionId}-p0`, at: 0, x: 0.2, y: 0.2 },
      { id: `${motionId}-p1`, at: 1, x: 0.8, y: 0.8 },
    ],
  });
  const mixed = [
    mkMotion('cursor-a', 1, 3),
    mkMotion('cursor-b', 2, 4),
    {
      ...mkMotion('cursor-c', 5, 6),
      visualAnchor: [{ start: 5, end: 6, offset: 0, rate: 1 }],
    },
  ];
  const v41Advanced = {
    ...opened.workspace.advanced,
    schemaVersion: 41,
    cursorMotionEnabled: true,
    cursorMotions: mixed,
  };
  const before = {
    ...reviewAdvancedContentBaseline(opened.workspace.advanced),
    schemaVersion: 41,
    cursorMotionEnabled: true,
    cursorMotions: mixed,
  };
  const after = {
    ...before,
    cursorMotions: [mixed[0], mixed[1], { ...mixed[2], shape: 'pointer' as const }],
  };
  const { baseline: _baseline, ...legacyOpened } = opened.workspace;
  replaceLegacyWorkspaceFixture(rows, id, {
    ...legacyOpened,
    formatVersion: 3,
    advanced: v41Advanced,
    cursor: 0,
    history: [{ id: 'v41-mixed-op', at: 2, target: 'advancedContent', before, after }],
  });

  const reopened = await openVideoWorkspace(id, source);
  expect(reopened.workspace.advanced.cursorMotions).toEqual(mixed);
  expect((await readVideoWorkspace(id))?.workspace.advanced.cursorMotions).toEqual(mixed);

  const redone = await moveVideoWorkspaceHistory({
    aggregateId: id,
    expectedRevision: reopened.workspace.revision,
    expectedSourceAssetId: reopened.workspace.sourceAssetId,
    direction: 'redo',
  });
  const { replayReviewHistory } = await import('../../../features/video/review/document');
  const replayed = replayReviewHistory(
    redone.workspace.history,
    redone.workspace.cursor,
    redone.workspace.source,
    reviewAdvancedContentBaseline(redone.workspace.advanced)
  ).advancedContent;
  expect(replayed.cursorMotions).toEqual(after.cursorMotions);
});

it('reopens legacy Cut title history, anchors new Cuts, supports undo/redo, and rejects conflicts', async () => {
  const { buildReviewTimeMap } = await import('../../../features/video/review/timeline');
  const { replayReviewHistory } = await import('../../../features/video/review/document');
  const opened = await openVideoWorkspace(id, source);
  const base = reviewAdvancedContentBaseline(opened.workspace.advanced);
  const clip = createReviewAnnotationTextClip('t1', 'Old', 4, 7, 0);
  const withClip = {
    ...base,
    annotationEffects: { enabled: true, instances: [], textClips: [clip] },
  };
  const legacyCut = {
    id: 'legacy-cut',
    kind: 'cut' as const,
    start: 1,
    end: 2,
    requestedStart: 1,
    requestedEnd: 2,
  };
  const afterLegacyCut = {
    ...withClip,
    audio: {
      ...withClip.audio,
      voiceoverSegments: buildReviewTimeMap(source.duration, [legacyCut]),
    },
  };
  const edited = {
    ...afterLegacyCut,
    annotationEffects: {
      ...afterLegacyCut.annotationEffects,
      textClips: [{ ...clip, text: 'Edited' }],
    },
  };
  replaceLegacyWorkspaceFixture(rows, id, {
    ...opened.workspace,
    cursor: 3,
    history: [
      { id: 'op0', at: 1, target: 'advancedContent', before: base, after: withClip },
      {
        id: 'op1',
        at: 2,
        target: 'edit',
        before: null,
        after: legacyCut,
        preserveFocusAnchors: true,
        preserveUnderCuts: true,
        preserveVisualAnchors: true,
        preserveVoiceoverAnchors: true,
        preserveTextAnchors: true,
        preserveResultText: true,
        normalizeVoiceoverTempo: true,
      },
      { id: 'op2', at: 3, target: 'advancedContent', before: afterLegacyCut, after: edited },
    ],
  });

  const clipAt = (workspace: typeof opened.workspace) =>
    replayReviewHistory(
      workspace.history,
      workspace.cursor,
      workspace.source,
      reviewAdvancedContentBaseline(workspace.advanced)
    ).advancedContent.annotationEffects?.textClips?.[0];

  const reopened = await openVideoWorkspace(id, source);
  expect(reopened.workspace.revision).toBe(opened.workspace.revision);
  expect(reopened.workspace.history.map((op) => op.id)).toEqual(['op0', 'op1', 'op2']);
  const reopenedOp1 = reopened.workspace.history[1];
  expect(reopenedOp1?.target).toBe('edit');
  if (reopenedOp1?.target === 'edit')
    expect(reopenedOp1.preserveAnnotationTextAnchors).toBeUndefined();
  const reopenedClip = clipAt(reopened.workspace);
  expect(reopenedClip).toMatchObject({ id: 't1', text: 'Edited', start: 4, end: 7 });
  expect(reopenedClip?.visualAnchor).toBeUndefined();
  expect(reopenedClip && 'visualAnchor' in reopenedClip).toBe(false);

  const newCut = {
    id: 'new-cut',
    kind: 'cut' as const,
    start: 2,
    end: 3,
    requestedStart: 2,
    requestedEnd: 3,
  };
  const committed = await commitVideoWorkspace({
    aggregateId: id,
    expectedRevision: reopened.workspace.revision,
    expectedSourceAssetId: reopened.workspace.sourceAssetId,
    operation: { id: 'op3', at: 4, target: 'edit', before: null, after: newCut },
  });
  expect(committed.workspace.history.map((op) => op.id)).toEqual(['op0', 'op1', 'op2', 'op3']);
  const op3 = committed.workspace.history[3];
  expect(op3?.target).toBe('edit');
  if (op3?.target === 'edit') expect(op3.preserveAnnotationTextAnchors).toBe(true);

  const committedClip = clipAt(committed.workspace);
  expect(committedClip).toMatchObject({ id: 't1', text: 'Edited', start: 4, end: 7 });
  expect(committedClip?.visualAnchor).toEqual([{ start: 5, end: 8, offset: 0, rate: 1 }]);

  // Stale base revision conflict must refuse without mutating persisted state.
  await expect(
    commitVideoWorkspace({
      aggregateId: id,
      expectedRevision: reopened.workspace.revision,
      expectedSourceAssetId: reopened.workspace.sourceAssetId,
      operation: {
        id: 'stale-cut',
        at: 5,
        target: 'edit',
        before: null,
        after: { id: 'stale', kind: 'cut', start: 9, end: 10, requestedStart: 9, requestedEnd: 10 },
      },
    })
  ).rejects.toMatchObject({ code: 'conflict' });
  const persistedAfterConflict = await readVideoWorkspace(id);
  expect(persistedAfterConflict?.workspace.revision).toBe(committed.workspace.revision);
  expect(persistedAfterConflict?.workspace.history.map((op) => op.id)).toEqual([
    'op0',
    'op1',
    'op2',
    'op3',
  ]);
  const storedHistoryRows = [...(rows.get('video_workspace_history')?.values() ?? [])].filter(
    (row): row is { aggregateId: string; ordinal: number; operation?: { id: string } } =>
      typeof row === 'object' && row !== null && 'aggregateId' in row && row.aggregateId === id
  );
  expect(
    storedHistoryRows
      .filter((row) => row.ordinal > 0)
      .sort((a, b) => a.ordinal - b.ordinal)
      .map((row) => row.operation?.id)
  ).toEqual(['op0', 'op1', 'op2', 'op3']);

  // Undo new Cut -> t1 returns to 'Edited' without visualAnchor; undo edit -> 'Old'; redo back to cursor 4.
  const undoneCut = await moveVideoWorkspaceHistory({
    aggregateId: id,
    expectedRevision: committed.workspace.revision,
    expectedSourceAssetId: committed.workspace.sourceAssetId,
    direction: 'undo',
  });
  expect(undoneCut.workspace.cursor).toBe(3);
  const undoneCutClip = clipAt(undoneCut.workspace);
  expect(undoneCutClip).toMatchObject({ id: 't1', text: 'Edited', start: 4, end: 7 });
  expect(undoneCutClip?.visualAnchor).toBeUndefined();
  expect(undoneCutClip && 'visualAnchor' in undoneCutClip).toBe(false);

  const undoneEdit = await moveVideoWorkspaceHistory({
    aggregateId: id,
    expectedRevision: undoneCut.workspace.revision,
    expectedSourceAssetId: undoneCut.workspace.sourceAssetId,
    direction: 'undo',
  });
  expect(undoneEdit.workspace.cursor).toBe(2);
  expect((await readVideoWorkspace(id))?.workspace.cursor).toBe(2);
  const undoneEditClip = clipAt(undoneEdit.workspace);
  expect(undoneEditClip).toMatchObject({ id: 't1', text: 'Old', start: 4, end: 7 });
  expect(undoneEditClip?.visualAnchor).toBeUndefined();
  expect(undoneEditClip && 'visualAnchor' in undoneEditClip).toBe(false);

  const redoneEdit = await moveVideoWorkspaceHistory({
    aggregateId: id,
    expectedRevision: undoneEdit.workspace.revision,
    expectedSourceAssetId: undoneEdit.workspace.sourceAssetId,
    direction: 'redo',
  });
  expect(redoneEdit.workspace.cursor).toBe(3);
  const redoneEditClip = clipAt(redoneEdit.workspace);
  expect(redoneEditClip).toMatchObject({ id: 't1', text: 'Edited', start: 4, end: 7 });
  expect(redoneEditClip?.visualAnchor).toBeUndefined();
  expect(redoneEditClip && 'visualAnchor' in redoneEditClip).toBe(false);

  const redoneCut = await moveVideoWorkspaceHistory({
    aggregateId: id,
    expectedRevision: redoneEdit.workspace.revision,
    expectedSourceAssetId: redoneEdit.workspace.sourceAssetId,
    direction: 'redo',
  });
  expect(redoneCut.workspace.cursor).toBe(4);
  expect(redoneCut.workspace.history.map((op) => op.id)).toEqual(['op0', 'op1', 'op2', 'op3']);
  const redoneCutClip = clipAt(redoneCut.workspace);
  expect(redoneCutClip).toMatchObject({ id: 't1', text: 'Edited', start: 4, end: 7 });
  expect(redoneCutClip?.visualAnchor).toEqual([{ start: 5, end: 8, offset: 0, rate: 1 }]);
});

it('rejects over-cap projected text commits and baselines without durable mutation', async () => {
  const opened = await openVideoWorkspace(id, source);
  const base = reviewAdvancedContentBaseline(opened.workspace.advanced);
  const full = 'Д'.repeat(4096);
  const anchoredA = {
    ...createReviewAnnotationTextClip('a', full, 4, 8, 0),
    visualAnchor: [{ start: 4, end: 8, offset: 0, rate: 1 }],
  };
  const b = createReviewAnnotationTextClip('b', full, 0, 4, 1);
  const c = createReviewAnnotationTextClip('c', full, 0, 4, 2);
  const withClips = {
    ...base,
    annotationEffects: { enabled: true, instances: [], textClips: [anchoredA, b, c] },
  };
  const committed = await commitVideoWorkspace({
    aggregateId: id,
    expectedRevision: opened.workspace.revision,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    operation: { id: 'op0', at: 1, target: 'advancedContent', before: base, after: withClips },
  });

  // Speed 2x shifts anchored [4,8] onto unanchored [0,4) -> must refuse without mutating storage.
  await expect(
    commitVideoWorkspace({
      aggregateId: id,
      expectedRevision: committed.workspace.revision,
      expectedSourceAssetId: committed.workspace.sourceAssetId,
      operation: {
        id: 'op-speed-over',
        at: 2,
        target: 'edit',
        before: null,
        after: {
          id: 'speed-1',
          kind: 'speed',
          start: 0,
          end: 8,
          requestedStart: 0,
          requestedEnd: 8,
          rate: 2,
          audio: 'mute',
        },
      },
    })
  ).rejects.toMatchObject({ reason: 'text-invalid' });

  const afterRefusal = await readVideoWorkspace(id);
  expect(afterRefusal?.workspace.revision).toBe(committed.workspace.revision);
  expect(afterRefusal?.workspace.history.map((op) => op.id)).toEqual(['op0']);

  // Portable snapshot with an over-budget raw complete baseline must also refuse without mutating.
  const cut = {
    id: 'cut-1',
    kind: 'cut' as const,
    start: 0,
    end: 4,
    requestedStart: 0,
    requestedEnd: 4,
  };
  await expect(
    saveVideoWorkspaceSnapshot({
      aggregateId: id,
      expectedRevision: committed.workspace.revision,
      expectedDraftRevision: null,
      expectedSourceAssetId: committed.workspace.sourceAssetId,
      draft: null,
      workspace: {
        ...committed.workspace,
        formatVersion: 4,
        advanced: { ...committed.workspace.advanced, ...withClips },
        baseline: {
          annotations: [],
          edits: [cut],
          canvasComments: [],
          advancedContent: withClips,
        },
        history: [],
        cursor: 0,
      },
    })
  ).rejects.toMatchObject({ code: 'invalid' });

  const afterSnapshotRefusal = await readVideoWorkspace(id);
  expect(afterSnapshotRefusal?.workspace.revision).toBe(committed.workspace.revision);
  expect(afterSnapshotRefusal?.workspace.history.map((op) => op.id)).toEqual(['op0']);
});

// Physical 5 has no current-document digest or independent baseline schema in its head.
async function usePhysicalFive(seeded: Awaited<ReturnType<typeof saveVideoWorkspaceSnapshot>>) {
  const { WORKSPACE_CURRENT_DOCUMENT_ORDINAL, workspaceStorageHead, workspaceStorageRows } =
    await import('./storage-format');
  const {
    ui: _ui,
    hasEffectSnapshotsRow: _hasEffectSnapshotsRow,
    historyBytes: _historyBytes,
    historyOperationIds: _historyOperationIds,
    effectSchemas: _effectSchemas,
    baselineSchemaVersion: _baselineSchemaVersion,
    currentDocumentDigest: _currentDocumentDigest,
    referenceCounts: _referenceCounts,
    lastDelta: _lastDelta,
    ...legacyHeadBase
  } = workspaceStorageHead(seeded.workspace, [], 0);
  const legacyHead = { ...legacyHeadBase, formatVersion: 5 };
  const legacyRows = structuredClone(workspaceStorageRows(seeded.workspace, 0))
    .filter((row) => row.ordinal !== WORKSPACE_CURRENT_DOCUMENT_ORDINAL)
    .map((row) => (row.ordinal === 0 ? { ...row, ui: seeded.workspace.advanced.ui } : row));
  replaceLegacyWorkspaceFixture(rows, id, legacyHead);
  for (const row of legacyRows) {
    rows.get('video_workspace_history')!.set(JSON.stringify([id, row.ordinal]), row);
  }
}

it('upgrades raw v42 complete baseline to v43 on first durable Cut commit and refuses stale revision', async () => {
  const opened = await openVideoWorkspace(id, source);
  const base = reviewAdvancedContentBaseline(opened.workspace.advanced);
  const clip = createReviewAnnotationTextClip('t1', 'Title', 4, 7, 0);
  const withClip = {
    ...base,
    annotationEffects: { enabled: true, instances: [], textClips: [clip] },
  };
  const seeded = await saveVideoWorkspaceSnapshot({
    aggregateId: id,
    expectedRevision: opened.workspace.revision,
    expectedDraftRevision: null,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    draft: null,
    workspace: {
      ...opened.workspace,
      formatVersion: 4,
      advanced: { ...opened.workspace.advanced, ...withClip },
      baseline: { annotations: [], edits: [], canvasComments: [], advancedContent: withClip },
      history: [],
      cursor: 0,
    },
  });
  await usePhysicalFive(seeded);
  const ordinal0Key = JSON.stringify([id, 0]);
  const readOrdinal0SchemaVersion = () =>
    (
      rows.get('video_workspace_history')!.get(ordinal0Key) as {
        baseline: { advancedContent: { schemaVersion: number } };
      }
    ).baseline.advancedContent.schemaVersion;
  const rawOrdinal0 = rows.get('video_workspace_history')!.get(ordinal0Key) as {
    baseline: { advancedContent: { schemaVersion: number } };
  };
  rawOrdinal0.baseline.advancedContent.schemaVersion = 42;

  const reopened = await openVideoWorkspace(id, source);
  expect(reopened.workspace.revision).toBe(seeded.workspace.revision);
  expect(readOrdinal0SchemaVersion()).toBe(42);

  const cut = {
    id: 'cut-1',
    kind: 'cut' as const,
    start: 1,
    end: 2,
    requestedStart: 1,
    requestedEnd: 2,
  };
  const committed = await commitVideoWorkspace({
    aggregateId: id,
    expectedRevision: reopened.workspace.revision,
    expectedSourceAssetId: reopened.workspace.sourceAssetId,
    operation: { id: 'op-cut', at: 2, target: 'edit', before: null, after: cut },
  });
  expect(readOrdinal0SchemaVersion()).toBe(QUICK_EDIT_ADVANCED_SCHEMA_VERSION);
  expect(committed.workspace.history[0]).toMatchObject({
    id: 'op-cut',
    preserveVisualAnchors: true,
    preserveAnnotationTextAnchors: true,
    preserveAudioAnchors: true,
  });
  expect((await readVideoWorkspace(id))?.workspace.revision).toBe(committed.workspace.revision);
  expect((await openVideoWorkspace(id, source)).workspace.revision).toBe(
    committed.workspace.revision
  );

  await expect(
    commitVideoWorkspace({
      aggregateId: id,
      expectedRevision: reopened.workspace.revision,
      expectedSourceAssetId: reopened.workspace.sourceAssetId,
      operation: {
        id: 'op-stale',
        at: 3,
        target: 'edit',
        before: null,
        after: { id: 'cut-2', kind: 'cut', start: 8, end: 9, requestedStart: 8, requestedEnd: 9 },
      },
    })
  ).rejects.toMatchObject({ code: 'conflict' });
  expect((await readVideoWorkspace(id))?.workspace.history.map((op) => op.id)).toEqual(['op-cut']);
});

it('publishes v43 baseline on first buffered snapshot update and refuses raw v42 or stale revision', async () => {
  const opened = await openVideoWorkspace(id, source);
  const base = reviewAdvancedContentBaseline(opened.workspace.advanced);
  const clip = createReviewAnnotationTextClip('t1', 'Buffered', 4, 7, 0);
  const withClip = {
    ...base,
    annotationEffects: { enabled: true, instances: [], textClips: [clip] },
  };
  const seeded = await saveVideoWorkspaceSnapshot({
    aggregateId: id,
    expectedRevision: opened.workspace.revision,
    expectedDraftRevision: null,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    draft: null,
    workspace: {
      ...opened.workspace,
      formatVersion: 4,
      advanced: { ...opened.workspace.advanced, ...withClip },
      baseline: { annotations: [], edits: [], canvasComments: [], advancedContent: withClip },
      history: [],
      cursor: 0,
    },
  });
  await usePhysicalFive(seeded);
  const ordinal0Key = JSON.stringify([id, 0]);
  const readOrdinal0SchemaVersion = () =>
    (
      rows.get('video_workspace_history')!.get(ordinal0Key) as {
        baseline: { advancedContent: { schemaVersion: number } };
      }
    ).baseline.advancedContent.schemaVersion;
  const rawOrdinal0 = rows.get('video_workspace_history')!.get(ordinal0Key) as {
    baseline: { advancedContent: { schemaVersion: number } };
  };
  rawOrdinal0.baseline.advancedContent.schemaVersion = 42;

  const opening = await readVideoWorkspaceOpening({
    aggregateId: id,
    source,
    expectedSourceAssetId: seeded.workspace.sourceAssetId,
  });
  expect(opening.snapshot.workspace.advanced.schemaVersion).toBe(
    QUICK_EDIT_ADVANCED_SCHEMA_VERSION
  );
  expect(opening.snapshot.workspace.baseline?.advancedContent.schemaVersion).toBe(
    QUICK_EDIT_ADVANCED_SCHEMA_VERSION
  );
  expect(readOrdinal0SchemaVersion()).toBe(42);

  const cutOp = {
    id: 'buffered-cut',
    at: 2,
    target: 'edit' as const,
    before: null,
    after: {
      id: 'cut-1',
      kind: 'cut' as const,
      start: 1,
      end: 2,
      requestedStart: 1,
      requestedEnd: 2,
    },
    preserveVisualAnchors: true as const,
    preserveAnnotationTextAnchors: true as const,
  };

  // Raw v42 buffered payload carrying preserveAnnotationTextAnchors is rejected before mutation.
  await expect(
    saveVideoWorkspaceSnapshot({
      aggregateId: id,
      expectedRevision: opening.snapshot.workspace.revision,
      expectedDraftRevision: null,
      expectedSourceAssetId: seeded.workspace.sourceAssetId,
      draft: null,
      workspace: {
        ...opening.snapshot.workspace,
        advanced: { ...opening.snapshot.workspace.advanced, schemaVersion: 42 },
        baseline: {
          ...opening.snapshot.workspace.baseline!,
          advancedContent: {
            ...opening.snapshot.workspace.baseline!.advancedContent,
            schemaVersion: 42,
          },
        },
        history: [cutOp],
        cursor: 1,
      },
    })
  ).rejects.toMatchObject({ code: 'invalid' });
  expect(readOrdinal0SchemaVersion()).toBe(42);

  // Valid v44 buffered save upgrades raw ordinal 0 to 44 and survives reopen.
  const saved = await saveVideoWorkspaceSnapshot({
    aggregateId: id,
    expectedRevision: opening.snapshot.workspace.revision,
    expectedDraftRevision: null,
    expectedSourceAssetId: seeded.workspace.sourceAssetId,
    draft: null,
    workspace: {
      ...opening.snapshot.workspace,
      history: [cutOp],
      cursor: 1,
    },
  });
  expect(readOrdinal0SchemaVersion()).toBe(QUICK_EDIT_ADVANCED_SCHEMA_VERSION);
  expect((await readVideoWorkspace(id))?.workspace.history[0]).toMatchObject({
    id: 'buffered-cut',
    preserveVisualAnchors: true,
    preserveAnnotationTextAnchors: true,
  });
  expect((await openVideoWorkspace(id, source)).workspace.revision).toBe(saved.workspace.revision);

  // Stale revision buffered save is refused without mutating persisted state.
  await expect(
    saveVideoWorkspaceSnapshot({
      aggregateId: id,
      expectedRevision: opening.snapshot.workspace.revision,
      expectedDraftRevision: null,
      expectedSourceAssetId: seeded.workspace.sourceAssetId,
      draft: null,
      workspace: {
        ...saved.workspace,
        cursor: 0,
      },
    })
  ).rejects.toMatchObject({ code: 'conflict' });
  expect((await readVideoWorkspace(id))?.workspace.cursor).toBe(1);
});

it('upgrades raw v43 baseline to v44 on durable and buffered audio Cut and refuses stale or raw v43', async () => {
  const { replayReviewHistory } = await import('../../../features/video/review/document');
  const opened = await openVideoWorkspace(id, source);
  const base = reviewAdvancedContentBaseline(opened.workspace.advanced);
  const makeClip = (clipId: string, timelineStart: number, duration: number) => ({
    id: clipId,
    assetId: `asset:${clipId}`,
    timelineStart,
    sourceOffset: 0,
    duration,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
    timeDomain: 'result' as const,
  });
  const withAudio = {
    ...base,
    audio: {
      ...base.audio,
      music: [
        makeClip('m-in', 2.5, 1.2),
        makeClip('m-across', 4.2, 2),
        makeClip('m-after', 8, 1.5),
      ],
      voiceover: [
        makeClip('v-in', 2.5, 1.2),
        makeClip('v-across', 4.2, 2),
        makeClip('v-after', 8, 1.5),
      ],
    },
  };
  const seeded = await saveVideoWorkspaceSnapshot({
    aggregateId: id,
    expectedRevision: opened.workspace.revision,
    expectedDraftRevision: null,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    draft: null,
    workspace: {
      ...opened.workspace,
      formatVersion: 4,
      advanced: { ...opened.workspace.advanced, ...withAudio },
      baseline: { annotations: [], edits: [], canvasComments: [], advancedContent: withAudio },
      history: [],
      cursor: 0,
    },
  });
  await usePhysicalFive(seeded);
  const ordinal0Key = JSON.stringify([id, 0]);
  const rawOrdinal0 = () =>
    rows.get('video_workspace_history')!.get(ordinal0Key) as {
      baseline: { advancedContent: { schemaVersion: number } };
    };
  rawOrdinal0().baseline.advancedContent.schemaVersion = 43;

  const opening = await readVideoWorkspaceOpening({
    aggregateId: id,
    source,
    expectedSourceAssetId: seeded.workspace.sourceAssetId,
  });
  expect(opening.snapshot.workspace.advanced.schemaVersion).toBe(
    QUICK_EDIT_ADVANCED_SCHEMA_VERSION
  );
  expect(rawOrdinal0().baseline.advancedContent.schemaVersion).toBe(43);

  const cut = {
    id: 'cut-audio',
    kind: 'cut' as const,
    start: 2,
    end: 5,
    requestedStart: 2,
    requestedEnd: 5,
  };
  const bufferedCutOp = {
    id: 'buf-audio-cut',
    at: 2,
    target: 'edit' as const,
    before: null,
    after: cut,
    preserveVoiceoverAnchors: true as const,
    preserveAudioAnchors: true as const,
  };
  // Raw v43 buffered envelope carrying preserveAudioAnchors is refused before mutation.
  await expect(
    saveVideoWorkspaceSnapshot({
      aggregateId: id,
      expectedRevision: opening.snapshot.workspace.revision,
      expectedDraftRevision: null,
      expectedSourceAssetId: seeded.workspace.sourceAssetId,
      draft: null,
      workspace: {
        ...opening.snapshot.workspace,
        advanced: { ...opening.snapshot.workspace.advanced, schemaVersion: 43 },
        baseline: {
          ...opening.snapshot.workspace.baseline!,
          advancedContent: {
            ...opening.snapshot.workspace.baseline!.advancedContent,
            schemaVersion: 43,
          },
        },
        history: [bufferedCutOp],
        cursor: 1,
      },
    })
  ).rejects.toMatchObject({ code: 'invalid' });
  expect(rawOrdinal0().baseline.advancedContent.schemaVersion).toBe(43);

  // First durable Cut upgrades raw ordinal 0 to 44 and preserves all inside/across/after clips.
  const committed = await commitVideoWorkspace({
    aggregateId: id,
    expectedRevision: opening.snapshot.workspace.revision,
    expectedSourceAssetId: seeded.workspace.sourceAssetId,
    operation: { id: 'durable-audio-cut', at: 3, target: 'edit', before: null, after: cut },
  });
  expect(rawOrdinal0().baseline.advancedContent.schemaVersion).toBe(
    QUICK_EDIT_ADVANCED_SCHEMA_VERSION
  );
  expect(committed.workspace.history[0]).toMatchObject({
    id: 'durable-audio-cut',
    preserveVoiceoverAnchors: true,
    preserveAudioAnchors: true,
  });
  const doc = replayReviewHistory(
    committed.workspace.history,
    committed.workspace.cursor,
    committed.workspace.source,
    committed.workspace.baseline
  );
  expect(doc.advancedContent.audio.music.map((c) => c.id)).toEqual(['m-in', 'm-across', 'm-after']);
  expect(doc.advancedContent.audio.voiceover.map((c) => c.id)).toEqual([
    'v-in',
    'v-across',
    'v-after',
  ]);
  expect((await openVideoWorkspace(id, source)).workspace.revision).toBe(
    committed.workspace.revision
  );

  // Stale revision conflict is refused without mutating persisted state.
  await expect(
    commitVideoWorkspace({
      aggregateId: id,
      expectedRevision: opening.snapshot.workspace.revision,
      expectedSourceAssetId: seeded.workspace.sourceAssetId,
      operation: {
        id: 'stale-audio-cut',
        at: 4,
        target: 'edit',
        before: null,
        after: { id: 'cut-2', kind: 'cut', start: 6, end: 7, requestedStart: 6, requestedEnd: 7 },
      },
    })
  ).rejects.toMatchObject({ code: 'conflict' });
  expect((await readVideoWorkspace(id))?.workspace.history.map((op) => op.id)).toEqual([
    'durable-audio-cut',
  ]);
});

it('publishes v44 audio Cut on first buffered snapshot update from raw v43 and refuses wrong metadata or stale retry', async () => {
  const { replayReviewHistory } = await import('../../../features/video/review/document');
  const opened = await openVideoWorkspace(id, source);
  const base = reviewAdvancedContentBaseline(opened.workspace.advanced);
  const makeClip = (
    clipId: string,
    timelineStart: number,
    duration: number,
    sourceOffset: number
  ) => ({
    id: clipId,
    assetId: `asset:${clipId}`,
    timelineStart,
    sourceOffset,
    duration,
    volume: 0.9,
    muted: false,
    fadeIn: 0.1,
    fadeOut: 0.2,
    timeDomain: 'result' as const,
  });
  const withAudio = {
    ...base,
    audio: {
      ...base.audio,
      music: [
        makeClip('m-in', 2.5, 1.2, 0.25),
        makeClip('m-across', 4.2, 2, 0.5),
        makeClip('m-after', 8, 1.5, 0.75),
      ],
      voiceover: [
        makeClip('v-in', 2.5, 1.2, 0.15),
        makeClip('v-across', 4.2, 2, 0.35),
        makeClip('v-after', 8, 1.5, 0.55),
      ],
    },
  };
  const seeded = await saveVideoWorkspaceSnapshot({
    aggregateId: id,
    expectedRevision: opened.workspace.revision,
    expectedDraftRevision: null,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    draft: null,
    workspace: {
      ...opened.workspace,
      formatVersion: 4,
      advanced: { ...opened.workspace.advanced, ...withAudio },
      baseline: { annotations: [], edits: [], canvasComments: [], advancedContent: withAudio },
      history: [],
      cursor: 0,
    },
  });
  await usePhysicalFive(seeded);
  const ordinal0Key = JSON.stringify([id, 0]);
  const readRawOrdinal0 = () =>
    rows.get('video_workspace_history')!.get(ordinal0Key) as {
      baseline: { advancedContent: { schemaVersion: number } };
    };
  const readRawWorkspace = () =>
    rows.get('video_workspaces')!.get(id) as {
      revision: number;
    };
  readRawOrdinal0().baseline.advancedContent.schemaVersion = 43;
  const rawOrdinal0Before = JSON.stringify(readRawOrdinal0());
  const rawWorkspaceBefore = JSON.stringify(readRawWorkspace());

  const opening = await readVideoWorkspaceOpening({
    aggregateId: id,
    source,
    expectedSourceAssetId: seeded.workspace.sourceAssetId,
  });
  expect(opening.snapshot.workspace.advanced.schemaVersion).toBe(
    QUICK_EDIT_ADVANCED_SCHEMA_VERSION
  );
  expect(opening.snapshot.workspace.baseline?.advancedContent.schemaVersion).toBe(
    QUICK_EDIT_ADVANCED_SCHEMA_VERSION
  );
  expect(readRawOrdinal0().baseline.advancedContent.schemaVersion).toBe(43);

  const bufferedCutOp = {
    id: 'buf-audio-cut',
    at: 2,
    target: 'edit' as const,
    before: null,
    after: {
      id: 'cut-audio',
      kind: 'cut' as const,
      start: 2,
      end: 5,
      requestedStart: 2,
      requestedEnd: 5,
    },
    preserveVoiceoverAnchors: true as const,
    preserveAudioAnchors: true as const,
  };

  // Wrong metadata (raw v43 advanced and/or baseline) is refused and leaves raw IndexedDB rows unmutated.
  for (const wrongWorkspace of [
    {
      ...opening.snapshot.workspace,
      advanced: { ...opening.snapshot.workspace.advanced, schemaVersion: 43 },
      baseline: {
        ...opening.snapshot.workspace.baseline!,
        advancedContent: {
          ...opening.snapshot.workspace.baseline!.advancedContent,
          schemaVersion: 43,
        },
      },
    },
    {
      ...opening.snapshot.workspace,
      advanced: { ...opening.snapshot.workspace.advanced, schemaVersion: 43 },
    },
    {
      ...opening.snapshot.workspace,
      baseline: {
        ...opening.snapshot.workspace.baseline!,
        advancedContent: {
          ...opening.snapshot.workspace.baseline!.advancedContent,
          schemaVersion: 43,
        },
      },
    },
  ]) {
    await expect(
      saveVideoWorkspaceSnapshot({
        aggregateId: id,
        expectedRevision: opening.snapshot.workspace.revision,
        expectedDraftRevision: null,
        expectedSourceAssetId: seeded.workspace.sourceAssetId,
        draft: null,
        workspace: {
          ...wrongWorkspace,
          history: [bufferedCutOp],
          cursor: 1,
        },
      })
    ).rejects.toMatchObject({ code: 'invalid' });
    expect(JSON.stringify(readRawOrdinal0())).toBe(rawOrdinal0Before);
    expect(JSON.stringify(readRawWorkspace())).toBe(rawWorkspaceBefore);
  }

  // Positive first buffered publication with valid v44 metadata upgrades raw IndexedDB rows to 44.
  const saved = await saveVideoWorkspaceSnapshot({
    aggregateId: id,
    expectedRevision: opening.snapshot.workspace.revision,
    expectedDraftRevision: null,
    expectedSourceAssetId: seeded.workspace.sourceAssetId,
    draft: null,
    workspace: {
      ...opening.snapshot.workspace,
      history: [bufferedCutOp],
      cursor: 1,
    },
  });
  expect(saved.workspace.revision).toBe(opening.snapshot.workspace.revision + 1);
  expect(readRawOrdinal0().baseline.advancedContent.schemaVersion).toBe(
    QUICK_EDIT_ADVANCED_SCHEMA_VERSION
  );
  expect(readRawWorkspace().revision).toBe(saved.workspace.revision);

  // Reopen confirms exact revision, once-only operation, and preserved clip identities/assets/sample metadata.
  const persisted = await readVideoWorkspace(id);
  expect(persisted?.workspace.revision).toBe(saved.workspace.revision);
  expect(persisted?.workspace.cursor).toBe(1);
  expect(persisted?.workspace.history).toHaveLength(1);
  expect(persisted?.workspace.history[0]).toMatchObject({
    id: 'buf-audio-cut',
    preserveVoiceoverAnchors: true,
    preserveAudioAnchors: true,
  });
  const reopened = await openVideoWorkspace(id, source);
  expect(reopened.workspace.revision).toBe(saved.workspace.revision);
  expect(reopened.workspace.history).toHaveLength(1);
  const replayed = replayReviewHistory(
    reopened.workspace.history,
    reopened.workspace.cursor,
    reopened.workspace.source,
    reopened.workspace.baseline
  );
  expect(replayed.advancedContent.audio.music).toEqual([
    expect.objectContaining({
      id: 'm-in',
      assetId: 'asset:m-in',
      timelineStart: 2.5,
      sourceOffset: 0.25,
      duration: 1.2,
      fadeIn: 0.1,
      fadeOut: 0.2,
      sourceAnchor: [{ start: 2.5, end: 3.7, offset: 0, duration: 1.2 }],
    }),
    expect.objectContaining({
      id: 'm-across',
      assetId: 'asset:m-across',
      timelineStart: 4.2,
      sourceOffset: 0.5,
      duration: 2,
      fadeIn: 0.1,
      fadeOut: 0.2,
      sourceAnchor: [{ start: 4.2, end: 6.2, offset: 0, duration: 2 }],
    }),
    expect.objectContaining({
      id: 'm-after',
      assetId: 'asset:m-after',
      timelineStart: 8,
      sourceOffset: 0.75,
      duration: 1.5,
      fadeIn: 0.1,
      fadeOut: 0.2,
      sourceAnchor: [{ start: 8, end: 9.5, offset: 0, duration: 1.5 }],
    }),
  ]);
  expect(replayed.advancedContent.audio.voiceover).toEqual([
    expect.objectContaining({
      id: 'v-in',
      assetId: 'asset:v-in',
      timelineStart: 2.5,
      sourceOffset: 0.15,
      duration: 1.2,
      fadeIn: 0.1,
      fadeOut: 0.2,
      sourceAnchor: [{ start: 2.5, end: 3.7, offset: 0, duration: 1.2 }],
    }),
    expect.objectContaining({
      id: 'v-across',
      assetId: 'asset:v-across',
      timelineStart: 4.2,
      sourceOffset: 0.35,
      duration: 2,
      fadeIn: 0.1,
      fadeOut: 0.2,
      sourceAnchor: [{ start: 4.2, end: 6.2, offset: 0, duration: 2 }],
    }),
    expect.objectContaining({
      id: 'v-after',
      assetId: 'asset:v-after',
      timelineStart: 8,
      sourceOffset: 0.55,
      duration: 1.5,
      fadeIn: 0.1,
      fadeOut: 0.2,
      sourceAnchor: [{ start: 8, end: 9.5, offset: 0, duration: 1.5 }],
    }),
  ]);

  // Stale retry against opening revision is refused with conflict without mutating persisted state.
  await expect(
    saveVideoWorkspaceSnapshot({
      aggregateId: id,
      expectedRevision: opening.snapshot.workspace.revision,
      expectedDraftRevision: null,
      expectedSourceAssetId: seeded.workspace.sourceAssetId,
      draft: null,
      workspace: {
        ...saved.workspace,
        cursor: 0,
      },
    })
  ).rejects.toMatchObject({ code: 'conflict' });
  const afterStale = await readVideoWorkspace(id);
  expect(afterStale?.workspace.revision).toBe(saved.workspace.revision);
  expect(afterStale?.workspace.cursor).toBe(1);
  expect(afterStale?.workspace.history.map((op) => op.id)).toEqual(['buf-audio-cut']);
});

it('publishes first v45 interaction Cut from raw v44 via durable commit and rejects stale retry', async () => {
  const seeded = await openVideoWorkspace(id, source);
  const baseV45 = {
    ...seeded.workspace.advanced,
    interactionTimeline: {
      presses: [
        {
          timeDomain: 'result' as const,
          id: 'k-in',
          family: 'keyboard' as const,
          start: 2.4,
          end: 2.6,
          label: 'K',
          keys: ['K'],
          button: 0,
          x: 0.5,
          y: 0.5,
        },
      ],
      overrides: [],
    },
  };
  const opened = await saveVideoWorkspaceSnapshot({
    aggregateId: id,
    expectedRevision: seeded.workspace.revision,
    expectedDraftRevision: null,
    expectedSourceAssetId: seeded.workspace.sourceAssetId,
    draft: null,
    workspace: {
      ...seeded.workspace,
      formatVersion: 4,
      advanced: baseV45,
      baseline: {
        annotations: [],
        edits: [],
        canvasComments: [],
        advancedContent: reviewAdvancedContentBaseline(baseV45),
      },
      history: [],
      cursor: 0,
    },
  });
  await usePhysicalFive(opened);
  const ordinal0Key = JSON.stringify([id, 0]);
  const readRawOrdinal0 = () =>
    rows.get('video_workspace_history')!.get(ordinal0Key) as {
      baseline: { advancedContent: { schemaVersion: number } };
    };
  readRawOrdinal0().baseline.advancedContent.schemaVersion = 44;
  const cut = {
    id: 'cut-v45',
    kind: 'cut' as const,
    start: 2,
    end: 5,
    requestedStart: 2,
    requestedEnd: 5,
  };
  const committed = await commitVideoWorkspace({
    aggregateId: id,
    expectedRevision: opened.workspace.revision,
    expectedSourceAssetId: seeded.workspace.sourceAssetId,
    operation: {
      id: 'op-v45-cut',
      at: Date.now(),
      target: 'edit',
      before: null,
      after: cut,
    },
  });
  expect(committed.workspace.advanced.schemaVersion).toBe(QUICK_EDIT_ADVANCED_SCHEMA_VERSION);
  expect(readRawOrdinal0().baseline.advancedContent.schemaVersion).toBe(
    QUICK_EDIT_ADVANCED_SCHEMA_VERSION
  );
  expect(committed.workspace.history[0]).toMatchObject({
    id: 'op-v45-cut',
    preserveInteractionAnchors: true,
  });
  const reopened = await readVideoWorkspace(id);
  expect(reopened?.workspace.revision).toBe(committed.workspace.revision);
  expect(reopened?.workspace.cursor).toBe(1);
  // Stale retry against opening revision fails with conflict and leaves head unchanged.
  await expect(
    commitVideoWorkspace({
      aggregateId: id,
      expectedRevision: opened.workspace.revision,
      expectedSourceAssetId: seeded.workspace.sourceAssetId,
      operation: {
        id: 'op-stale-cut',
        at: Date.now(),
        target: 'edit',
        before: null,
        after: { ...cut, id: 'cut-stale' },
      },
    })
  ).rejects.toMatchObject({ code: 'conflict' });
  const afterStale = await readVideoWorkspace(id);
  expect(afterStale?.workspace.revision).toBe(committed.workspace.revision);
  expect(afterStale?.workspace.history.map((op) => op.id)).toEqual(['op-v45-cut']);
});

it('publishes v45 input Cut on first buffered save from raw v44 and refuses bad meta or stale retry', async () => {
  const { replayReviewHistory } = await import('../../../features/video/review/document');
  const opened = await openVideoWorkspace(id, source);
  const base = reviewAdvancedContentBaseline(opened.workspace.advanced);
  const withInput = {
    ...base,
    interactionTimeline: {
      presses: [
        {
          timeDomain: 'result' as const,
          id: 'k-in',
          family: 'keyboard' as const,
          start: 2.4,
          end: 2.6,
          label: 'K',
          keys: ['K'],
          button: 0,
          x: 0.5,
          y: 0.5,
        },
        {
          timeDomain: 'result' as const,
          id: 'm-after',
          family: 'mouse' as const,
          start: 6.5,
          end: 6.8,
          label: 'Left Click',
          button: 0,
          x: 0.25,
          y: 0.75,
        },
      ],
      overrides: [
        {
          timeDomain: 'result' as const,
          ref: { kind: 'action' as const, id: 'rec-click-1' },
          start: 7.2,
          end: 7.6,
          enabled: true,
        },
      ],
    },
  };
  const seeded = await saveVideoWorkspaceSnapshot({
    aggregateId: id,
    expectedRevision: opened.workspace.revision,
    expectedDraftRevision: null,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    draft: null,
    workspace: {
      ...opened.workspace,
      formatVersion: 4,
      advanced: { ...opened.workspace.advanced, ...withInput },
      baseline: { annotations: [], edits: [], canvasComments: [], advancedContent: withInput },
      history: [],
      cursor: 0,
    },
  });
  await usePhysicalFive(seeded);
  const ordinal0Key = JSON.stringify([id, 0]);
  const readRawOrdinal0 = () =>
    rows.get('video_workspace_history')!.get(ordinal0Key) as {
      baseline: { advancedContent: { schemaVersion: number } };
    };
  const readRawWorkspace = () =>
    rows.get('video_workspaces')!.get(id) as {
      revision: number;
    };
  readRawOrdinal0().baseline.advancedContent.schemaVersion = 44;
  const rawOrdinal0Before = JSON.stringify(readRawOrdinal0());
  const rawWorkspaceBefore = JSON.stringify(readRawWorkspace());

  const opening = await readVideoWorkspaceOpening({
    aggregateId: id,
    source,
    expectedSourceAssetId: seeded.workspace.sourceAssetId,
  });
  expect(opening.snapshot.workspace.advanced.schemaVersion).toBe(
    QUICK_EDIT_ADVANCED_SCHEMA_VERSION
  );
  expect(opening.snapshot.workspace.baseline?.advancedContent.schemaVersion).toBe(
    QUICK_EDIT_ADVANCED_SCHEMA_VERSION
  );
  expect(readRawOrdinal0().baseline.advancedContent.schemaVersion).toBe(44);

  const bufferedCutOp = {
    id: 'buf-input-cut',
    at: 2,
    target: 'edit' as const,
    before: null,
    after: {
      id: 'cut-input',
      kind: 'cut' as const,
      start: 2,
      end: 5,
      requestedStart: 2,
      requestedEnd: 5,
    },
    preserveVisualAnchors: true as const,
    preserveInteractionAnchors: true as const,
  };

  // Wrong raw v44 metadata (advanced and/or baseline) is refused without mutating raw IndexedDB rows.
  for (const wrongWorkspace of [
    {
      ...opening.snapshot.workspace,
      advanced: { ...opening.snapshot.workspace.advanced, schemaVersion: 44 },
      baseline: {
        ...opening.snapshot.workspace.baseline!,
        advancedContent: {
          ...opening.snapshot.workspace.baseline!.advancedContent,
          schemaVersion: 44,
        },
      },
    },
    {
      ...opening.snapshot.workspace,
      advanced: { ...opening.snapshot.workspace.advanced, schemaVersion: 44 },
    },
    {
      ...opening.snapshot.workspace,
      baseline: {
        ...opening.snapshot.workspace.baseline!,
        advancedContent: {
          ...opening.snapshot.workspace.baseline!.advancedContent,
          schemaVersion: 44,
        },
      },
    },
  ]) {
    await expect(
      saveVideoWorkspaceSnapshot({
        aggregateId: id,
        expectedRevision: opening.snapshot.workspace.revision,
        expectedDraftRevision: null,
        expectedSourceAssetId: seeded.workspace.sourceAssetId,
        draft: null,
        workspace: {
          ...wrongWorkspace,
          history: [bufferedCutOp],
          cursor: 1,
        },
      })
    ).rejects.toMatchObject({ code: 'invalid' });
    expect(JSON.stringify(readRawOrdinal0())).toBe(rawOrdinal0Before);
    expect(JSON.stringify(readRawWorkspace())).toBe(rawWorkspaceBefore);
  }

  // Positive first buffered publication with valid v45 metadata upgrades raw IndexedDB rows to the current schema.
  const saved = await saveVideoWorkspaceSnapshot({
    aggregateId: id,
    expectedRevision: opening.snapshot.workspace.revision,
    expectedDraftRevision: null,
    expectedSourceAssetId: seeded.workspace.sourceAssetId,
    draft: null,
    workspace: {
      ...opening.snapshot.workspace,
      history: [bufferedCutOp],
      cursor: 1,
    },
  });
  expect(saved.workspace.revision).toBe(opening.snapshot.workspace.revision + 1);
  expect(readRawOrdinal0().baseline.advancedContent.schemaVersion).toBe(
    QUICK_EDIT_ADVANCED_SCHEMA_VERSION
  );
  expect(readRawWorkspace().revision).toBe(saved.workspace.revision);

  // Close, read, and reopen confirm one Cut once-only and anchored Keyboard/Mouse/override identities.
  const persisted = await readVideoWorkspace(id);
  expect(persisted?.workspace.revision).toBe(saved.workspace.revision);
  expect(persisted?.workspace.cursor).toBe(1);
  expect(persisted?.workspace.history).toHaveLength(1);
  expect(persisted?.workspace.history[0]).toMatchObject({
    id: 'buf-input-cut',
    preserveVisualAnchors: true,
    preserveInteractionAnchors: true,
  });
  const reopened = await openVideoWorkspace(id, source);
  expect(reopened.workspace.revision).toBe(saved.workspace.revision);
  expect(reopened.workspace.history).toHaveLength(1);
  const replayed = replayReviewHistory(
    reopened.workspace.history,
    reopened.workspace.cursor,
    reopened.workspace.source,
    reopened.workspace.baseline
  );
  expect(replayed.edits.map((edit) => edit.id)).toEqual(['cut-input']);
  expect(replayed.advancedContent.interactionTimeline?.presses).toEqual([
    expect.objectContaining({
      id: 'k-in',
      family: 'keyboard',
      start: 2.4,
      end: 2.6,
      label: 'K',
      keys: ['K'],
      visualAnchor: [{ start: 2.4, end: 2.6, offset: 0, rate: 1 }],
    }),
    expect.objectContaining({
      id: 'm-after',
      family: 'mouse',
      start: 6.5,
      end: 6.8,
      label: 'Left Click',
      button: 0,
      x: 0.25,
      y: 0.75,
      visualAnchor: [{ start: 6.5, end: 6.8, offset: 0, rate: 1 }],
    }),
  ]);
  expect(replayed.advancedContent.interactionTimeline?.overrides).toEqual([
    expect.objectContaining({
      ref: { kind: 'action', id: 'rec-click-1' },
      start: 7.2,
      end: 7.6,
      enabled: true,
      visualAnchor: [{ start: 7.2, end: 7.6, offset: 0, rate: 1 }],
    }),
  ]);

  // Stale retry against opening revision is refused with conflict without mutating persisted state.
  const rawOrdinal0Accepted = JSON.stringify(readRawOrdinal0());
  const rawWorkspaceAccepted = JSON.stringify(readRawWorkspace());
  await expect(
    saveVideoWorkspaceSnapshot({
      aggregateId: id,
      expectedRevision: opening.snapshot.workspace.revision,
      expectedDraftRevision: null,
      expectedSourceAssetId: seeded.workspace.sourceAssetId,
      draft: null,
      workspace: {
        ...saved.workspace,
        cursor: 0,
      },
    })
  ).rejects.toMatchObject({ code: 'conflict' });
  expect(JSON.stringify(readRawOrdinal0())).toBe(rawOrdinal0Accepted);
  expect(JSON.stringify(readRawWorkspace())).toBe(rawWorkspaceAccepted);
  const afterStale = await readVideoWorkspace(id);
  expect(afterStale?.workspace.revision).toBe(saved.workspace.revision);
  expect(afterStale?.workspace.cursor).toBe(1);
  expect(afterStale?.workspace.history.map((op) => op.id)).toEqual(['buf-input-cut']);
});

it('commits, reopens, compacts, and restores editBatch history with canonical flags', async () => {
  const { replayReviewHistory, reviewDocumentBaseline } =
    await import('../../../features/video/review/document');
  const opened = await openVideoWorkspace(id, source);
  const cut = {
    id: 'cut-s1',
    kind: 'cut' as const,
    start: 1,
    end: 2,
    requestedStart: 1,
    requestedEnd: 2,
  };
  const speed = {
    id: 'speed-s1',
    kind: 'speed' as const,
    start: 4,
    end: 6,
    requestedStart: 4,
    requestedEnd: 6,
    rate: 2 as const,
    audio: 'speed' as const,
  };
  const afterCut = await commitVideoWorkspace({
    aggregateId: id,
    expectedRevision: opened.workspace.revision,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    expectedGeneration: opened.workspace.generation,
    operation: { id: 'seed-cut', at: 1, target: 'edit', before: null, after: cut },
  });
  const afterSpeed = await commitVideoWorkspace({
    aggregateId: id,
    expectedRevision: afterCut.workspace.revision,
    expectedSourceAssetId: afterCut.workspace.sourceAssetId,
    expectedGeneration: afterCut.workspace.generation,
    operation: { id: 'seed-speed', at: 2, target: 'edit', before: null, after: speed },
  });
  const batched = await commitVideoWorkspace({
    aggregateId: id,
    expectedRevision: afterSpeed.workspace.revision,
    expectedSourceAssetId: afterSpeed.workspace.sourceAssetId,
    expectedGeneration: afterSpeed.workspace.generation,
    operation: {
      id: 'batch-del-1',
      at: 3,
      target: 'editBatch',
      operations: [
        { before: cut, after: null },
        { before: speed, after: null },
      ],
    },
  });
  expect(batched.workspace.cursor).toBe(3);
  const lastOp = batched.workspace.history[2];
  expect(lastOp).toMatchObject({
    id: 'batch-del-1',
    target: 'editBatch',
    preserveFocusAnchors: true,
    preserveResultText: true,
    preserveWebcamAnchors: true,
  });

  // Reopen confirms persisted editBatch and single Undo / single Redo.
  const reopened = await readVideoWorkspace(id);
  expect(reopened?.workspace.cursor).toBe(3);
  const replayed = replayReviewHistory(
    reopened!.workspace.history,
    reopened!.workspace.cursor,
    reopened!.workspace.source,
    reviewDocumentBaseline(reopened!.workspace)
  );
  expect(replayed.edits).toEqual([]);

  const undone = await moveVideoWorkspaceHistory({
    aggregateId: id,
    expectedRevision: reopened!.workspace.revision,
    expectedSourceAssetId: reopened!.workspace.sourceAssetId,
    direction: 'undo',
  });
  expect(undone.workspace.cursor).toBe(2);
  expect(
    replayReviewHistory(
      undone.workspace.history,
      undone.workspace.cursor,
      undone.workspace.source,
      reviewDocumentBaseline(undone.workspace)
    ).edits.map((edit) => edit.id)
  ).toEqual(['cut-s1', 'speed-s1']);

  const redone = await moveVideoWorkspaceHistory({
    aggregateId: id,
    expectedRevision: undone.workspace.revision,
    expectedSourceAssetId: undone.workspace.sourceAssetId,
    direction: 'redo',
  });
  expect(redone.workspace.cursor).toBe(3);

  let retained = redone;
  for (let index = 0; index < 50; index++) {
    retained = await commitVideoWorkspace({
      aggregateId: id,
      expectedSourceAssetId: retained.workspace.sourceAssetId,
      expectedRevision: retained.workspace.revision,
      operation: {
        ...operation,
        id: `after-batch-${index}`,
        after: { ...annotation, id: `note-${index}` },
      },
    });
  }
  const rolledOver = (await readVideoWorkspace(id))!;
  expect(rolledOver.workspace.baseline?.edits).toEqual([]);
  expect(rolledOver.workspace.history.map(({ id }) => id)).toEqual(
    Array.from({ length: 50 }, (_, index) => `after-batch-${index}`)
  );
  expect(rolledOver.workspace.cursor).toBe(50);
  const rawHead = rows.get('video_workspaces')!.get(id);
  expect(rawHead).toMatchObject({ historyStart: expect.any(Number) });
  expect((rawHead as { historyStart: number }).historyStart).toBeGreaterThan(0);
  expect(inspectVideoWorkspace(rolledOver.workspace).document).toMatchObject({
    edits: [],
    annotations: expect.arrayContaining([expect.objectContaining({ id: 'note-49' })]),
  });
  const afterUndo = await moveVideoWorkspaceHistory({
    aggregateId: id,
    expectedRevision: rolledOver.workspace.revision,
    expectedSourceAssetId: rolledOver.workspace.sourceAssetId,
    direction: 'undo',
  });
  expect(afterUndo.workspace.cursor).toBe(49);
  const undoneDocument = inspectVideoWorkspace(afterUndo.workspace).document;
  expect(undoneDocument?.edits).toEqual([]);
  expect(undoneDocument?.annotations).toHaveLength(49);
  const afterRedo = await moveVideoWorkspaceHistory({
    aggregateId: id,
    expectedRevision: afterUndo.workspace.revision,
    expectedSourceAssetId: afterUndo.workspace.sourceAssetId,
    direction: 'redo',
  });
  expect(afterRedo.workspace.cursor).toBe(50);
  expect(inspectVideoWorkspace(afterRedo.workspace).document).toEqual(
    inspectVideoWorkspace(rolledOver.workspace).document
  );
});

it('rejects stale concurrent editBatch write without partial deletion', async () => {
  const opened = await openVideoWorkspace(id, source);
  const cut = {
    id: 'cut-c1',
    kind: 'cut' as const,
    start: 1,
    end: 2,
    requestedStart: 1,
    requestedEnd: 2,
  };
  const speed = {
    id: 'speed-c1',
    kind: 'speed' as const,
    start: 4,
    end: 6,
    requestedStart: 4,
    requestedEnd: 6,
    rate: 2 as const,
    audio: 'speed' as const,
  };
  const s1 = await commitVideoWorkspace({
    aggregateId: id,
    expectedRevision: opened.workspace.revision,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    expectedGeneration: opened.workspace.generation,
    operation: { id: 'c-cut', at: 1, target: 'edit', before: null, after: cut },
  });
  const s2 = await commitVideoWorkspace({
    aggregateId: id,
    expectedRevision: s1.workspace.revision,
    expectedSourceAssetId: s1.workspace.sourceAssetId,
    expectedGeneration: s1.workspace.generation,
    operation: { id: 'c-speed', at: 2, target: 'edit', before: null, after: speed },
  });

  // Two parallel writers share the same expectedRevision; CAS admits only the first.
  const firstWrite = commitVideoWorkspace({
    aggregateId: id,
    expectedRevision: s2.workspace.revision,
    expectedSourceAssetId: s2.workspace.sourceAssetId,
    expectedGeneration: s2.workspace.generation,
    operation: {
      id: 'winner-note',
      at: 3,
      target: 'annotation',
      before: null,
      after: annotation,
    },
  });
  const staleBatch = commitVideoWorkspace({
    aggregateId: id,
    expectedRevision: s2.workspace.revision,
    expectedSourceAssetId: s2.workspace.sourceAssetId,
    expectedGeneration: s2.workspace.generation,
    operation: {
      id: 'loser-batch',
      at: 4,
      target: 'editBatch',
      operations: [
        { before: cut, after: null },
        { before: speed, after: null },
      ],
    },
  });
  const [r1, r2] = await Promise.allSettled([firstWrite, staleBatch]);
  expect(r1.status).toBe('fulfilled');
  expect(r2.status).toBe('rejected');
  if (r2.status === 'rejected') expect(r2.reason).toMatchObject({ code: 'conflict' });

  const stored = await readVideoWorkspace(id);
  expect(stored?.workspace.history.map((op) => op.id)).toEqual(['c-cut', 'c-speed', 'winner-note']);
});

it('rejects delayed editBatch commit after workspace delete or backup restore', async () => {
  const opened = await openVideoWorkspace(id, source);
  const cut = {
    id: 'cut-d1',
    kind: 'cut' as const,
    start: 1,
    end: 2,
    requestedStart: 1,
    requestedEnd: 2,
  };
  const speed = {
    id: 'speed-d1',
    kind: 'speed' as const,
    start: 4,
    end: 6,
    requestedStart: 4,
    requestedEnd: 6,
    rate: 2 as const,
    audio: 'speed' as const,
  };
  const s1 = await commitVideoWorkspace({
    aggregateId: id,
    expectedRevision: opened.workspace.revision,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    expectedGeneration: opened.workspace.generation,
    operation: { id: 'd-cut', at: 1, target: 'edit', before: null, after: cut },
  });
  const s2 = await commitVideoWorkspace({
    aggregateId: id,
    expectedRevision: s1.workspace.revision,
    expectedSourceAssetId: s1.workspace.sourceAssetId,
    expectedGeneration: s1.workspace.generation,
    operation: { id: 'd-speed', at: 2, target: 'edit', before: null, after: speed },
  });

  // Simulated backup restore with new generation at the same numeric revision rejects stale editBatch.
  replaceLegacyWorkspaceFixture(rows, id, {
    ...s2.workspace,
    generation: 'restored-gen-2',
  });
  await expect(
    commitVideoWorkspace({
      aggregateId: id,
      expectedRevision: s2.workspace.revision,
      expectedSourceAssetId: s2.workspace.sourceAssetId,
      expectedGeneration: s2.workspace.generation,
      operation: {
        id: 'delayed-batch-after-restore',
        at: 3,
        target: 'editBatch',
        operations: [
          { before: cut, after: null },
          { before: speed, after: null },
        ],
      },
    })
  ).rejects.toMatchObject({ code: 'conflict' });
  expect((await readVideoWorkspace(id))?.workspace.history.map((op) => op.id)).toEqual([
    'd-cut',
    'd-speed',
  ]);

  // Deleting the workspace rejects a delayed editBatch with conflict without resurrecting it.
  await deleteVideoWorkspaceProject(id, s2.workspace.revision);
  await expect(
    commitVideoWorkspace({
      aggregateId: id,
      expectedRevision: s2.workspace.revision,
      expectedSourceAssetId: s2.workspace.sourceAssetId,
      expectedGeneration: 'restored-gen-2',
      operation: {
        id: 'delayed-batch-after-delete',
        at: 4,
        target: 'editBatch',
        operations: [
          { before: cut, after: null },
          { before: speed, after: null },
        ],
      },
    })
  ).rejects.toMatchObject({ code: 'conflict' });
  expect(await readVideoWorkspace(id)).toBeNull();
});

it('rejects stale editBatch against recreated workspace with same aggregateId', async () => {
  const opened = await openVideoWorkspace(id, source);
  const cut = {
    id: 'cut-r1',
    kind: 'cut' as const,
    start: 1,
    end: 2,
    requestedStart: 1,
    requestedEnd: 2,
  };
  const speed = {
    id: 'speed-r1',
    kind: 'speed' as const,
    start: 4,
    end: 6,
    requestedStart: 4,
    requestedEnd: 6,
    rate: 2 as const,
    audio: 'speed' as const,
  };
  await deleteVideoWorkspaceProject(id, opened.workspace.revision);
  const recreated = await openVideoWorkspace(id, source);
  expect(recreated.workspace.revision).toBe(1);
  expect(recreated.workspace.generation).not.toBe(opened.workspace.generation);

  await expect(
    commitVideoWorkspace({
      aggregateId: id,
      expectedRevision: opened.workspace.revision,
      expectedSourceAssetId: opened.workspace.sourceAssetId,
      expectedGeneration: opened.workspace.generation,
      operation: {
        id: 'stale-recreated-batch',
        at: 2,
        target: 'editBatch',
        operations: [
          { before: cut, after: null },
          { before: speed, after: null },
        ],
      },
    })
  ).rejects.toMatchObject({ code: 'conflict' });
  expect((await readVideoWorkspace(id))?.workspace.history).toEqual([]);
});

it('allows clean editBatch retry after conflict and blocks duplicate operation id', async () => {
  const opened = await openVideoWorkspace(id, source);
  const cut = {
    id: 'cut-t1',
    kind: 'cut' as const,
    start: 1,
    end: 2,
    requestedStart: 1,
    requestedEnd: 2,
  };
  const speed = {
    id: 'speed-t1',
    kind: 'speed' as const,
    start: 4,
    end: 6,
    requestedStart: 4,
    requestedEnd: 6,
    rate: 2 as const,
    audio: 'speed' as const,
  };
  const s1 = await commitVideoWorkspace({
    aggregateId: id,
    expectedRevision: opened.workspace.revision,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    expectedGeneration: opened.workspace.generation,
    operation: { id: 't-cut', at: 1, target: 'edit', before: null, after: cut },
  });
  const s2 = await commitVideoWorkspace({
    aggregateId: id,
    expectedRevision: s1.workspace.revision,
    expectedSourceAssetId: s1.workspace.sourceAssetId,
    expectedGeneration: s1.workspace.generation,
    operation: { id: 't-speed', at: 2, target: 'edit', before: null, after: speed },
  });
  const batchOperation = {
    id: 'retry-batch-op',
    at: 3,
    target: 'editBatch',
    operations: [
      { before: cut, after: null },
      { before: speed, after: null },
    ],
  };

  // First attempt fails with conflict (stale revision); retry on current revision succeeds cleanly.
  await expect(
    commitVideoWorkspace({
      aggregateId: id,
      expectedRevision: s1.workspace.revision,
      expectedSourceAssetId: s2.workspace.sourceAssetId,
      expectedGeneration: s2.workspace.generation,
      operation: batchOperation,
    })
  ).rejects.toMatchObject({ code: 'conflict' });

  const committed = await commitVideoWorkspace({
    aggregateId: id,
    expectedRevision: s2.workspace.revision,
    expectedSourceAssetId: s2.workspace.sourceAssetId,
    expectedGeneration: s2.workspace.generation,
    operation: batchOperation,
  });
  expect(committed.workspace.history.map((op) => op.id)).toEqual([
    't-cut',
    't-speed',
    'retry-batch-op',
  ]);

  // Re-submitting the same operation id on the new revision is refused without duplication.
  await expect(
    commitVideoWorkspace({
      aggregateId: id,
      expectedRevision: committed.workspace.revision,
      expectedSourceAssetId: committed.workspace.sourceAssetId,
      expectedGeneration: committed.workspace.generation,
      operation: batchOperation,
    })
  ).rejects.toThrow();
  expect((await readVideoWorkspace(id))?.workspace.history.map((op) => op.id)).toEqual([
    't-cut',
    't-speed',
    'retry-batch-op',
  ]);
});

it('commits and rolls over mixed deletion with atomic undo/redo and stale writer refusal', async () => {
  const {
    applyReviewOperation,
    CANONICAL_REVIEW_EDIT_FLAGS,
    createReviewTimelineDeleteOperation,
    replayReviewHistory,
  } = await import('../../../features/video/review/document');
  const opened = await openVideoWorkspace(id, source);
  const base = reviewAdvancedContentBaseline(opened.workspace.advanced);
  const clip = createReviewAnnotationTextClip('t-mixed', 'Remove', 4, 6, 0);
  const withClip = {
    ...base,
    annotationEffects: { enabled: true, instances: [], textClips: [clip] },
  };
  const s1 = await commitVideoWorkspace({
    aggregateId: id,
    expectedRevision: opened.workspace.revision,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    expectedGeneration: opened.workspace.generation,
    operation: { id: 'm-clip', at: 1, target: 'advancedContent', before: base, after: withClip },
  });
  const cut = {
    id: 'cut-m-store',
    kind: 'cut' as const,
    start: 1,
    end: 2,
    requestedStart: 1,
    requestedEnd: 2,
  };
  const s2 = await commitVideoWorkspace({
    aggregateId: id,
    expectedRevision: s1.workspace.revision,
    expectedSourceAssetId: s1.workspace.sourceAssetId,
    expectedGeneration: s1.workspace.generation,
    operation: { id: 'm-cut', at: 2, target: 'edit', before: null, after: cut },
  });
  const currentDoc = replayReviewHistory(
    s2.workspace.history,
    s2.workspace.cursor,
    s2.workspace.source,
    reviewAdvancedContentBaseline(s2.workspace.advanced)
  );
  const admittedCut = currentDoc.edits[0]!;
  const projected = applyReviewOperation(
    currentDoc,
    {
      id: 'proj-cut',
      at: 3,
      target: 'edit',
      before: admittedCut,
      after: null,
      ...CANONICAL_REVIEW_EDIT_FLAGS,
      preserveResultText: true as const,
    },
    s2.workspace.source
  );
  const mixedOp = createReviewTimelineDeleteOperation({
    id: 'm-delete',
    at: 3,
    edits: [admittedCut],
    before: projected.advancedContent,
    after: {
      ...projected.advancedContent,
      annotationEffects: { ...projected.advancedContent.annotationEffects!, textClips: [] },
    },
  })!;

  // 1. Concurrent writer wins -> stale timelineDeleteBatch fails with conflict.
  const [winner, loser] = await Promise.allSettled([
    commitVideoWorkspace({
      aggregateId: id,
      expectedRevision: s2.workspace.revision,
      expectedSourceAssetId: s2.workspace.sourceAssetId,
      expectedGeneration: s2.workspace.generation,
      operation: mixedOp,
    }),
    commitVideoWorkspace({
      aggregateId: id,
      expectedRevision: s2.workspace.revision,
      expectedSourceAssetId: s2.workspace.sourceAssetId,
      expectedGeneration: s2.workspace.generation,
      operation: { ...mixedOp, id: 'm-delete-race' },
    }),
  ]);
  expect(winner.status).toBe('fulfilled');
  expect(loser.status).toBe('rejected');
  if (loser.status === 'rejected') expect(loser.reason).toMatchObject({ code: 'conflict' });
  if (winner.status !== 'fulfilled') throw winner.reason;

  const committed = winner.value;
  expect(committed.workspace.history.at(-1)).toMatchObject({
    id: 'm-delete',
    target: 'timelineDeleteBatch',
    preserveResultText: true,
  });

  // 2. Single Undo restores both Cut and text clip; single Redo removes both; survives reopen.
  const undone = await moveVideoWorkspaceHistory({
    aggregateId: id,
    expectedRevision: committed.workspace.revision,
    expectedSourceAssetId: committed.workspace.sourceAssetId,
    direction: 'undo',
  });
  const docUndone = replayReviewHistory(
    undone.workspace.history,
    undone.workspace.cursor,
    undone.workspace.source,
    reviewAdvancedContentBaseline(undone.workspace.advanced)
  );
  expect(docUndone.edits.map((e) => e.id)).toEqual(['cut-m-store']);
  expect(docUndone.advancedContent.annotationEffects?.textClips?.map((c) => c.id)).toEqual([
    't-mixed',
  ]);
  const redone = await moveVideoWorkspaceHistory({
    aggregateId: id,
    expectedRevision: undone.workspace.revision,
    expectedSourceAssetId: undone.workspace.sourceAssetId,
    direction: 'redo',
  });
  const reopened = await openVideoWorkspace(id, source);
  const docReopened = replayReviewHistory(
    reopened.workspace.history,
    reopened.workspace.cursor,
    reopened.workspace.source,
    reviewAdvancedContentBaseline(reopened.workspace.advanced)
  );
  expect(docReopened.edits).toEqual([]);
  expect(docReopened.advancedContent.annotationEffects?.textClips ?? []).toEqual([]);

  let retained = redone;
  for (let index = 0; index < 50; index++) {
    retained = await commitVideoWorkspace({
      aggregateId: id,
      expectedRevision: retained.workspace.revision,
      expectedSourceAssetId: retained.workspace.sourceAssetId,
      operation: {
        ...operation,
        id: `after-mixed-${index}`,
        after: { ...annotation, id: `mixed-note-${index}` },
      },
    });
  }
  const rolledOver = (await readVideoWorkspace(id))!;
  expect(rolledOver.workspace.history.map(({ id }) => id)).toEqual(
    Array.from({ length: 50 }, (_, index) => `after-mixed-${index}`)
  );
  expect(rolledOver.workspace.baseline?.edits).toEqual([]);
  expect(rolledOver.workspace.baseline?.advancedContent.annotationEffects?.textClips ?? []).toEqual(
    []
  );
  expect(inspectVideoWorkspace(rolledOver.workspace).document?.annotations).toHaveLength(50);

  // 3. Stale writer against recreated workspace with same aggregateId is rejected by generation CAS.
  await deleteVideoWorkspaceProject(id, rolledOver.workspace.revision);
  const recreated = await openVideoWorkspace(id, source);
  expect(recreated.workspace.generation).not.toBe(opened.workspace.generation);
  await expect(
    commitVideoWorkspace({
      aggregateId: id,
      expectedRevision: recreated.workspace.revision,
      expectedSourceAssetId: opened.workspace.sourceAssetId,
      expectedGeneration: opened.workspace.generation,
      operation: { ...mixedOp, id: 'm-stale-recreated' },
    })
  ).rejects.toMatchObject({ code: 'conflict' });
  expect((await readVideoWorkspace(id))?.workspace.history).toEqual([]);
});

it(
  'promotes new open, sibling creation, and first full save from logical 1/3 to format 4/physical 6 ' +
    'with transient marker',
  async () => {
    const { WORKSPACE_CURRENT_DOCUMENT_ORDINAL, workspaceStorageHead, workspaceStorageRows } =
      await import('./storage-format');
    const opened = await openVideoWorkspace(id, source);
    expect(opened.workspace.formatVersion).toBe(4);
    expect(opened.workspace.baseline).toBeDefined();
    expect(opened.storageFormatVersion).toBe(7);
    expect(Object.keys(opened).sort()).toEqual(['draft', 'workspace']);
    expect(JSON.stringify(opened)).not.toContain('storageFormatVersion');
    expect(rows.get('video_workspaces')!.get(id)).toMatchObject({ formatVersion: 7 });
    expect(
      rows
        .get('video_workspace_history')!
        .has(JSON.stringify([id, WORKSPACE_CURRENT_DOCUMENT_ORDINAL]))
    ).toBe(true);

    const siblingId = 'recording:quick-project:new-f6';
    const sibling = await createVideoWorkspaceProject({
      aggregateId: id,
      expectedRevision: opened.workspace.revision,
      expectedSourceAssetId: opened.workspace.sourceAssetId,
      expectedGeneration: opened.workspace.generation,
      newProjectId: siblingId,
    });
    expect(sibling.workspace.formatVersion).toBe(4);
    expect(sibling.workspace.baseline).toBeDefined();
    expect(sibling.storageFormatVersion).toBe(7);
    expect(rows.get('video_workspaces')!.get(siblingId)).toMatchObject({ formatVersion: 7 });

    const deferredId = 'recording:quick-project:deferred-f6';
    const opening = await readVideoWorkspaceOpening({
      aggregateId: deferredId,
      sourceMediaId: id,
      source,
      expectedSourceAssetId: opened.workspace.sourceAssetId,
    });
    expect(opening.snapshot.workspace.formatVersion).toBe(4);
    expect(opening.snapshot.workspace.baseline).toBeDefined();
    expect(opening.snapshot.storageFormatVersion).toBeUndefined();
    const firstSaved = await saveVideoWorkspaceSnapshot({
      aggregateId: deferredId,
      expectedRevision: 1,
      expectedDraftRevision: null,
      expectedSourceAssetId: opened.workspace.sourceAssetId,
      original: opening.original,
      workspace: {
        ...opening.snapshot.workspace,
        history: [operation],
        cursor: 1,
      },
      draft: null,
    });
    expect(firstSaved.workspace.formatVersion).toBe(4);
    expect(firstSaved.storageFormatVersion).toBe(7);
    expect(rows.get('video_workspaces')!.get(deferredId)).toMatchObject({ formatVersion: 7 });

    // Project-bearing logical 3 / physical 4 with redo tail, draft, and resource promotes cleanly.
    const cam = createQuickEditWebcam('project-asset:cam-keep', source, source);
    rows.get('project_assets')!.set('cam-keep', {
      id: 'cam-keep',
      assetId: 'cam-bytes',
      mimeType: 'video/webm',
      size: 4,
      createdAt: 1,
    });
    const baseAdvanced = { ...opened.workspace.advanced, webcam: { ...cam, enabled: false } };
    const { baseline: _drop, ...logical3Base } = opened.workspace;
    const op2: ReviewOperation = {
      id: 'op2-redo',
      at: 2,
      target: 'annotation',
      before: null,
      after: { id: 'b', text: 'Redo', anchor: { kind: 'point', time: 4 } },
    };
    const logical3 = {
      ...logical3Base,
      formatVersion: 3 as const,
      revision: 10,
      advanced: baseAdvanced,
      history: [operation, op2],
      cursor: 1,
    };
    replaceLegacyWorkspaceFixture(rows, id, workspaceStorageHead(logical3, []));
    for (const row of workspaceStorageRows(logical3)) {
      rows.get('video_workspace_history')!.set(JSON.stringify([id, row.ordinal]), row);
    }
    const read4 = await readVideoWorkspace(id);
    expect(read4?.workspace.formatVersion).toBe(3);
    expect(read4?.storageFormatVersion).toBe(4);
    const drafted = await saveVideoWorkspaceDraft({
      aggregateId: id,
      expectedRevision: 10,
      expectedSourceAssetId: logical3.sourceAssetId,
      expectedDraftRevision: null,
      annotation: { ...annotation, id: 'draft-keep', text: 'Keep draft' },
      before: null,
    });
    expect(drafted.storageFormatVersion).toBe(4);
    const promoted = await saveVideoWorkspaceSnapshot({
      aggregateId: id,
      expectedRevision: drafted.workspace.revision,
      expectedDraftRevision: drafted.draft!.revision,
      expectedSourceAssetId: logical3.sourceAssetId,
      workspace: drafted.workspace,
      draft: drafted.draft,
    });
    expect(promoted.workspace.formatVersion).toBe(4);
    expect(promoted.workspace.baseline).toEqual({
      annotations: [],
      edits: [],
      canvasComments: [],
      advancedContent: reviewAdvancedContentBaseline(baseAdvanced),
    });
    expect(promoted.workspace.history).toEqual([operation, op2]);
    expect(promoted.workspace.cursor).toBe(1);
    expect(promoted.draft?.annotation.text).toBe('Keep draft');
    expect(promoted.storageFormatVersion).toBe(7);
    expect(rows.get('video_workspaces')!.get(id)).toMatchObject({ formatVersion: 7 });
    expect((await readVideoWorkspace(id))?.storageFormatVersion).toBe(7);
  }
);

it(
  'reports legacy physical 5 read marker without writes, upgrades on first full save, ' +
    'and refuses corruption',
  async () => {
    const { WORKSPACE_CURRENT_DOCUMENT_ORDINAL } = await import('./storage-format');
    const opened = await openVideoWorkspace(id, source);
    const seeded = await commitVideoWorkspace({
      aggregateId: id,
      expectedRevision: opened.workspace.revision,
      expectedSourceAssetId: opened.workspace.sourceAssetId,
      operation,
    });
    await usePhysicalFive(seeded);
    const beforeRead = structuredClone(rows);
    const read5 = await readVideoWorkspace(id);
    expect(read5?.workspace).toEqual(seeded.workspace);
    expect(read5?.storageFormatVersion).toBe(5);
    expect(Object.keys(read5 ?? {}).sort()).toEqual(['draft', 'workspace']);
    const opening5 = await readVideoWorkspaceOpening({
      aggregateId: id,
      source,
      expectedSourceAssetId: seeded.workspace.sourceAssetId,
    });
    expect(opening5.snapshot.storageFormatVersion).toBe(5);
    expect(rows).toEqual(beforeRead);

    const upgraded = await saveVideoWorkspaceSnapshot({
      aggregateId: id,
      expectedRevision: seeded.workspace.revision,
      expectedDraftRevision: null,
      expectedSourceAssetId: seeded.workspace.sourceAssetId,
      workspace: read5!.workspace,
      draft: null,
    });
    expect(upgraded.workspace.formatVersion).toBe(4);
    expect(upgraded.storageFormatVersion).toBe(7);
    expect(rows.get('video_workspaces')!.get(id)).toMatchObject({ formatVersion: 7 });
    expect(
      rows
        .get('video_workspace_history')!
        .has(JSON.stringify([id, WORKSPACE_CURRENT_DOCUMENT_ORDINAL]))
    ).toBe(true);

    // Corrupt physical 6 missing ordinal -1 must refuse read and save without swallowing.
    rows
      .get('video_workspace_history')!
      .delete(JSON.stringify([id, WORKSPACE_CURRENT_DOCUMENT_ORDINAL]));
    const corruptBefore = structuredClone(rows);
    await expect(readVideoWorkspace(id)).rejects.toMatchObject({ code: 'invalid' });
    await expect(
      saveVideoWorkspaceSnapshot({
        aggregateId: id,
        expectedRevision: upgraded.workspace.revision,
        expectedDraftRevision: null,
        expectedSourceAssetId: upgraded.workspace.sourceAssetId,
        workspace: upgraded.workspace,
        draft: null,
      })
    ).rejects.toMatchObject({ code: 'invalid' });
    expect(rows).toEqual(corruptBefore);
  }
);

it('preserves admitted provenance across cold Format 6 read, open, and opening reads', async () => {
  const { WORKSPACE_CURRENT_DOCUMENT_ORDINAL, workspaceStorageHead, workspaceStorageRows } =
    await import('./storage-format');
  const { replayReviewHistory } = await import('../../../features/video/review/document');
  const base = await openVideoWorkspace(id, source);
  let currentContent = base.workspace.baseline!.advancedContent;
  const history: ReviewOperation[] = [];
  for (let index = 0; index < 520; index++) {
    const nextContent = {
      ...currentContent,
      zoom: { ...currentContent.zoom, enabled: index % 2 === 0 },
    };
    history.push({
      id: `store-f6-op-${index}`,
      at: index + 1,
      target: 'advancedContent',
      before: currentContent,
      after: nextContent,
    });
    currentContent = nextContent;
  }
  const format4 = {
    ...base.workspace,
    formatVersion: 4 as const,
    history,
    cursor: history.length,
    updatedAt: Math.max(base.workspace.updatedAt, history.length + 1),
  };
  const head = structuredClone(workspaceStorageHead(format4, ['indexed:v1'], 0));
  const physicalRows = structuredClone(workspaceStorageRows(format4, 0));
  replaceLegacyWorkspaceFixture(rows, id, head);
  for (const row of physicalRows) {
    rows.get('video_workspace_history')!.set(JSON.stringify([id, row.ordinal]), row);
  }
  const expectedDoc = replayReviewHistory(
    format4.history,
    format4.cursor,
    format4.source,
    format4.baseline!
  );

  const read = await readVideoWorkspace(id);
  expect(read?.storageFormatVersion).toBe(7);
  expect(read?.workspace.history).toHaveLength(520);
  expect(getAdmittedVideoWorkspaceSnapshot(read?.workspace)).not.toBeNull();
  expect(getAdmittedVideoWorkspaceDocument(read?.workspace)).toEqual(expectedDoc);
  expect(cloneAdmittedVideoWorkspace(read!.workspace)).not.toBeNull();

  const opened = await openVideoWorkspace(id, source);
  expect(opened.storageFormatVersion).toBe(7);
  expect(opened.workspace.history).toHaveLength(520);
  expect(getAdmittedVideoWorkspaceSnapshot(opened.workspace)).not.toBeNull();
  expect(getAdmittedVideoWorkspaceDocument(opened.workspace)).toEqual(expectedDoc);
  expect(cloneAdmittedVideoWorkspace(opened.workspace)).not.toBeNull();

  const opening = await readVideoWorkspaceOpening({
    aggregateId: id,
    source,
    expectedSourceAssetId: base.workspace.sourceAssetId,
  });
  expect(opening.snapshot.storageFormatVersion).toBe(7);
  expect(opening.snapshot.workspace.history).toHaveLength(520);
  expect(getAdmittedVideoWorkspaceSnapshot(opening.snapshot.workspace)).not.toBeNull();
  expect(getAdmittedVideoWorkspaceDocument(opening.snapshot.workspace)).toEqual(expectedDoc);
  expect(cloneAdmittedVideoWorkspace(opening.snapshot.workspace)).not.toBeNull();

  // Safety: missing ordinal -1 refuses cold read and opening.
  rows
    .get('video_workspace_history')!
    .delete(JSON.stringify([id, WORKSPACE_CURRENT_DOCUMENT_ORDINAL]));
  await expect(readVideoWorkspace(id)).rejects.toMatchObject({ code: 'invalid' });
  await expect(
    readVideoWorkspaceOpening({
      aggregateId: id,
      source,
      expectedSourceAssetId: base.workspace.sourceAssetId,
    })
  ).rejects.toMatchObject({ code: 'invalid' });
});

// Exercise rollover and refusal with a small budget; actual defaults have browser capacity proof.
vi.mock('../../../features/editor-history/policy', async (load) => ({
  ...(await load<typeof import('../../../features/editor-history/policy')>()),
  EDITOR_HISTORY_LIMITS: Object.freeze({ maxActions: 50, maxBytes: 8 * 1024 * 1024 }),
}));

it('commits and replays one timeline insertion and rejects competing or delayed changes', async () => {
  const { replayReviewHistory, reviewDocumentBaseline } =
    await import('../../../features/video/review/document');
  const { workspace } = await openVideoWorkspace(id, source);
  const base = replayReviewHistory(
    workspace.history,
    workspace.cursor,
    workspace.source,
    reviewDocumentBaseline(workspace)
  );
  const { applyReviewOperation, CANONICAL_REVIEW_EDIT_FLAGS } =
    await import('../../../features/video/review/document');
  const cut = {
    id: 'cut',
    kind: 'cut' as const,
    start: 1,
    end: 2,
    requestedStart: 1,
    requestedEnd: 2,
  };
  const before = applyReviewOperation(
    base,
    {
      target: 'edit',
      before: null,
      after: cut,
      ...CANONICAL_REVIEW_EDIT_FLAGS,
      at: 1,
      id: 'project',
    },
    source
  ).advancedContent;
  const command = {
    aggregateId: id,
    expectedRevision: workspace.revision,
    expectedGeneration: workspace.generation,
    expectedSourceAssetId: workspace.sourceAssetId,
    operation: {
      target: 'timelineInsertBatch',
      id: 'first',
      at: 1,
      edits: [cut],
      before,
      after: { ...before, zoom: { ...before.zoom, enabled: !before.zoom.enabled } },
    },
  };
  const losers = () =>
    expect(commitVideoWorkspace(command)).rejects.toMatchObject({ code: 'conflict' });
  await deleteVideoWorkspaceProject(id, workspace.revision);
  await losers();
  const recreated = await openVideoWorkspace(id, source);
  await losers();
  replaceLegacyWorkspaceFixture(rows, id, { ...recreated.workspace, generation: 'restored' });
  await expect(
    commitVideoWorkspace({ ...command, expectedGeneration: recreated.workspace.generation })
  ).rejects.toMatchObject({ code: 'conflict' });
  const fresh = { ...command, expectedGeneration: 'restored' };
  const writes = await Promise.allSettled([
    commitVideoWorkspace(fresh),
    commitVideoWorkspace({ ...fresh, operation: { ...fresh.operation, id: 'other' } }),
  ]);
  expect(writes.filter((w) => w.status === 'fulfilled')).toHaveLength(1);
  await expect(commitVideoWorkspace(fresh)).rejects.toMatchObject({ code: 'conflict' });
  expect(writes.find((w) => w.status === 'rejected')).toMatchObject({
    reason: { code: 'conflict' },
  });
  const saved = (await readVideoWorkspace(id))!.workspace;
  expect(saved.history).toHaveLength(1);
  expect(
    replayReviewHistory(saved.history, saved.cursor, saved.source, reviewDocumentBaseline(saved))
  ).toMatchObject({
    edits: [{ id: 'cut' }],
    advancedContent: { zoom: { enabled: !before.zoom.enabled } },
  });
  const undone = await moveVideoWorkspaceHistory({
    aggregateId: id,
    expectedRevision: saved.revision,
    expectedSourceAssetId: saved.sourceAssetId,
    direction: 'undo',
  });
  expect(undone.workspace.cursor).toBe(0);
  expect(undone.workspace.advanced.zoom.enabled).toBe(before.zoom.enabled);
});

it('keeps a project cover independent of its source and rejects stale replacements', async () => {
  const aggregateId = 'recording:quick-project:cover';
  const expectedSourceAssetId = betaV1Fixture.records.recordings[0]!.assetId;
  const image = (data: string) => new Blob([data], { type: 'image/webp' });
  const read = (key: string) =>
    (rows.get('thumbnails')!.get(key) as { blob: Blob } | undefined)?.blob.text();
  rows.get('thumbnails')!.set(id, {
    assetId: id,
    blob: image('source'),
    createdAt: 1,
    updatedAt: 1,
    width: 320,
    height: 180,
  });
  const opening = await readVideoWorkspaceOpening({
    aggregateId,
    sourceMediaId: id,
    source,
    expectedSourceAssetId,
  });
  const saved = await saveVideoWorkspaceSnapshot({
    aggregateId,
    expectedSourceAssetId,
    original: opening.original!,
    expectedRevision: opening.snapshot.workspace.revision,
    expectedDraftRevision: null,
    draft: null,
    workspace: { ...opening.snapshot.workspace, history: [operation], cursor: 1 },
  });
  expect(await read(aggregateId)).toBe('source');
  const revision = saved.workspace.revision;
  harness.failure = true;
  await expect(setVideoWorkspaceCover(aggregateId, revision, image('failed'))).rejects.toThrow();
  harness.failure = false;
  expect(await read(aggregateId)).toBe('source');
  const writers = await Promise.allSettled(
    ['chosen', 'competitor'].map((value) =>
      setVideoWorkspaceCover(aggregateId, revision, image(value))
    )
  );
  expect(writers.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
  const chosen = writers[0]!.status === 'fulfilled' ? 'chosen' : 'competitor';
  expect(await read(aggregateId)).toBe(chosen);
  const updated = (await readVideoWorkspace(aggregateId))!;
  await renameVideoWorkspaceProject(aggregateId, updated.workspace.revision, 'Renamed');
  expect(await read(aggregateId)).toBe(chosen);
  const renamed = (await readVideoWorkspace(aggregateId))!;
  await deleteVideoWorkspaceProject(aggregateId, renamed.workspace.revision);
  await expect(
    setVideoWorkspaceCover(aggregateId, renamed.workspace.revision, image('late'))
  ).rejects.toThrow();
  expect(await read(aggregateId)).toBeUndefined();
  expect(await read(id)).toBe('source');
});

it('Копирование проверяет ревизию исходника при записи', async () => {
  const opened = await openVideoWorkspace(id, source);
  // Simulate a concurrent edit advancing the source project revision before duplication writes.
  await commitVideoWorkspace({
    aggregateId: id,
    expectedRevision: opened.workspace.revision,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    operation,
  });
  const copyId = 'recording:quick-project:stale-revision-copy';
  const before = structuredClone(rows);
  await expect(
    duplicateVideoWorkspaceProject({
      aggregateId: id,
      expectedRevision: opened.workspace.revision,
      expectedSourceAssetId: opened.workspace.sourceAssetId,
      expectedGeneration: opened.workspace.generation,
      newProjectId: copyId,
    })
  ).rejects.toMatchObject({ code: 'conflict' });
  expect(rows).toEqual(before);
  expect(await readVideoWorkspace(copyId)).toBeNull();
});

it('Копия отклоняется после удаления источника', async () => {
  const opened = await openVideoWorkspace(id, source);
  await deleteVideoWorkspaceProject(id, opened.workspace.revision);
  const copyId = 'recording:quick-project:after-source-delete';
  const before = structuredClone(rows);
  await expect(
    duplicateVideoWorkspaceProject({
      aggregateId: id,
      expectedRevision: opened.workspace.revision,
      expectedSourceAssetId: opened.workspace.sourceAssetId,
      expectedGeneration: opened.workspace.generation,
      newProjectId: copyId,
    })
  ).rejects.toMatchObject({ code: 'conflict' });
  expect(rows).toEqual(before);
  expect(await readVideoWorkspace(copyId)).toBeNull();
});

it('Старое поколение не создаёт копию', async () => {
  const opened = await openVideoWorkspace(id, source);
  await deleteVideoWorkspaceProject(id, opened.workspace.revision);
  const recreated = await openVideoWorkspace(id, source);
  expect(recreated.workspace.revision).toBe(opened.workspace.revision);
  expect(recreated.workspace.generation).not.toBe(opened.workspace.generation);
  const copyId = 'recording:quick-project:stale-generation-copy';
  const before = structuredClone(rows);
  await expect(
    duplicateVideoWorkspaceProject({
      aggregateId: id,
      expectedRevision: opened.workspace.revision,
      expectedSourceAssetId: opened.workspace.sourceAssetId,
      expectedGeneration: opened.workspace.generation,
      newProjectId: copyId,
    })
  ).rejects.toMatchObject({ code: 'conflict' });
  expect(rows).toEqual(before);
  expect(await readVideoWorkspace(copyId)).toBeNull();
});
