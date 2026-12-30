import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createQuickEditAdvancedState } from '../../../features/video/review/advanced/defaults';
import type { ReviewAnnotationEffectSnapshot } from '../../../features/video/review/annotation-effects/types';
import { readReviewAnnotationEffectDocument } from '../../../features/video/review/annotation-effects/validation';
import { reviewAdvancedContentBaseline } from '../../../features/video/review/document';
import { planSequenceEdit } from '../../../features/video/review/montage/history';
import { readSpeedRamps } from '../../../features/video/review/speed-ramp-storage';
import { createReviewPrivacy } from '../../../features/video/review/annotation-effects/shape';
import { sequenceFixture } from '../../../features/video/review/montage/test-support';
import type { ReviewOperation } from '../../../features/video/review/types';
import { betaV1Fixture } from '../infrastructure/indexed-db/fixtures/beta-v1';
import { buildRecordingMediaEntry } from '../media-library/entry-mapping';
import {
  USAGE_REFERENCE_INDEX,
  usageReferenceKey,
  withReviewWorkspaceUsage,
} from '../media-library/usage-index-keys';
import { deleteVideoWorkspaceProject, renameVideoWorkspaceProject } from './project-commands';
import {
  commitVideoWorkspace,
  duplicateVideoWorkspaceProject,
  formatDuplicateProjectName,
  moveVideoWorkspaceHistory,
  openVideoWorkspace,
  prepareRampWorkspaceCopy,
  readRampWorkspaceOpening,
  readVideoWorkspace,
  saveRampWorkspaceSnapshot,
  saveVideoWorkspaceDraft,
} from './store';
import {
  createReviewWorkspaceStoreFixture,
  fixtureWorkspaceValue,
  replaceLegacyWorkspaceFixture,
} from './store.test-support';
import { inspectVideoWorkspace, parseVideoWorkspace } from './parser';
import { workspaceStorageHead, workspaceStorageRows } from './storage-format';

const harness = vi.hoisted(() => ({
  database: vi.fn(),
  failure: false,
  writes: Promise.resolve<unknown>(undefined),
}));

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
vi.mock('../assets', async (original) => ({
  ...(await original<typeof import('../assets')>()),
  completePhysicalDeleteOperation: vi.fn(async () => undefined),
}));
vi.mock('../infrastructure/indexed-db/mutation', () => ({
  runWithIndexedDbMutation: (operation: (db: unknown) => Promise<unknown>) => {
    const result = harness.writes.then(async () => operation(await harness.database()));
    harness.writes = result.catch(() => undefined);
    return result;
  },
}));

const id = 'recording:beta-v1-recording';
const source = { duration: 12, width: 640, height: 360, mimeType: 'video/webm', size: 15 };
let rows: Map<string, Map<string, unknown>>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('chrome', undefined);
  vi.stubGlobal('navigator', {});
  harness.failure = false;
  harness.writes = Promise.resolve();
  const fixture = createReviewWorkspaceStoreFixture(() => harness.failure);
  rows = fixture.rows;
  harness.database.mockResolvedValue(fixture.database);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('formats unique duplicate project names with bounded length and numbering', () => {
  const existing = new Set<string>();
  const first = formatDuplicateProjectName('Demo', existing, 'копия');
  expect(first).toBe('Demo — копия');
  existing.add(first);
  const second = formatDuplicateProjectName('Demo', existing, 'копия');
  expect(second).toBe('Demo — копия 2');
  existing.add(second);
  expect(formatDuplicateProjectName('Demo', existing, 'копия')).toBe('Demo — копия 3');

  const longName = 'A'.repeat(256);
  const bounded = formatDuplicateProjectName(longName, new Set(), 'copy');
  expect(bounded.length).toBeLessThanOrEqual(256);
  expect(bounded.endsWith(' — copy')).toBe(true);
});

it('copies the undo state to a fresh project without history or transient data', async () => {
  const opened = await openVideoWorkspace(id, source);
  const firstOp: ReviewOperation = {
    id: 'op-1',
    at: 10,
    target: 'annotation',
    before: null,
    after: { id: 'a1', text: 'Kept', anchor: { kind: 'point', time: 1 } },
  };
  const secondOp: ReviewOperation = {
    id: 'op-2',
    at: 20,
    target: 'annotation',
    before: null,
    after: { id: 'a2', text: 'Undone', anchor: { kind: 'point', time: 2 } },
  };
  const afterFirst = await commitVideoWorkspace({
    aggregateId: id,
    expectedRevision: opened.workspace.revision,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    operation: firstOp,
  });
  const afterSecond = await commitVideoWorkspace({
    aggregateId: id,
    expectedRevision: afterFirst.workspace.revision,
    expectedSourceAssetId: afterFirst.workspace.sourceAssetId,
    operation: secondOp,
  });
  const afterUndo = await moveVideoWorkspaceHistory({
    aggregateId: id,
    expectedRevision: afterSecond.workspace.revision,
    expectedSourceAssetId: afterSecond.workspace.sourceAssetId,
    direction: 'undo',
  });
  await saveVideoWorkspaceDraft({
    aggregateId: id,
    expectedRevision: afterUndo.workspace.revision,
    expectedSourceAssetId: afterUndo.workspace.sourceAssetId,
    expectedDraftRevision: null,
    annotation: { id: 'draft', text: 'Transient draft', anchor: { kind: 'point', time: 3 } },
    before: null,
  });
  rows.get('sync_capture')!.set('existing-sync', { key: 'existing-sync', kind: 'profile' });

  const copyId = 'recording:quick-project:copy-after-undo';
  const copy = await duplicateVideoWorkspaceProject({
    aggregateId: id,
    expectedRevision: afterUndo.workspace.revision,
    expectedSourceAssetId: afterUndo.workspace.sourceAssetId,
    expectedGeneration: afterUndo.workspace.generation,
    newProjectId: copyId,
    copyLabel: 'копия',
  });

  expect(copy.draft).toBeNull();
  expect(copy.checkpointReceipt).toBeUndefined();
  expect(copy.workspace.aggregateId).toBe(copyId);
  expect(copy.workspace.generation).toBeTruthy();
  expect(copy.workspace.generation).not.toBe(afterUndo.workspace.generation);
  expect(copy.workspace.revision).toBe(1);
  expect(copy.workspace.history).toEqual([]);
  expect(copy.workspace.cursor).toBe(0);
  expect(copy.workspace.typing).toBeUndefined();
  expect(copy.workspace.baseline?.annotations).toEqual([firstOp.after]);
  expect(copy.workspace.project?.name).toContain(' — копия');

  // Original remains unchanged, including its undo/redo history and draft.
  const originalAfter = await readVideoWorkspace(id);
  expect(originalAfter?.workspace.revision).toBe(afterUndo.workspace.revision);
  expect(originalAfter?.workspace.history).toHaveLength(2);
  expect(originalAfter?.workspace.cursor).toBe(1);
  expect(originalAfter?.draft?.annotation.text).toBe('Transient draft');

  // Head of copy does not carry lastDelta or sync records.
  const rawCopyHead = rows.get('video_workspaces')!.get(copyId) as Record<string, unknown>;
  expect(rawCopyHead['lastDelta']).toBeUndefined();
  expect(rows.get('sync_capture')!.size).toBe(1);

  // Editing and renaming the copy does not affect the original.
  await renameVideoWorkspaceProject(copyId, copy.workspace.revision, 'Independent copy');
  expect((await readVideoWorkspace(copyId))?.workspace.project?.name).toBe('Independent copy');
  expect((await readVideoWorkspace(id))?.workspace.project?.name).not.toBe('Independent copy');
});

function richSequenceProject() {
  const fixture = sequenceFixture();
  const sourceA = {
    ...fixture.sources[0]!,
    id: 'beta-v1-recording',
    mediaId: id,
    assetId: 'beta-v1-recording-asset',
    size: 15,
    mimeType: 'video/webm',
    duration: 12,
  };
  const sourceB = {
    ...sourceA,
    id: 'second-recording',
    mediaId: 'recording:second-recording',
    assetId: 'second-asset',
  };
  const secondRec = {
    ...betaV1Fixture.records.recordings[0],
    id: 'second-recording',
    assetId: 'second-asset',
    size: 15,
    mimeType: 'video/webm',
  };
  rows.get('recordings')!.set('second-recording', secondRec);
  rows.get('media_library')!.set('recording:second-recording', buildRecordingMediaEntry(secondRec));

  const voiceAsset = {
    id: 'voice-1',
    assetId: 'voice-bytes',
    createdAt: 1,
    size: 100,
    mimeType: 'audio/webm',
  };
  const bgAsset = {
    id: 'bg-1',
    assetId: 'bg-bytes',
    createdAt: 1,
    size: 200,
    mimeType: 'image/png',
  };
  rows.get('project_assets')!.set(voiceAsset.id, voiceAsset);
  rows.get('project_assets')!.set(bgAsset.id, bgAsset);

  const effectSource = readFileSync(
    'apps/extension/public/video-effects/animations/frame.sniptale-animation.json',
    'utf8'
  );
  const effectSha256 = createHash('sha256').update(effectSource).digest('hex');
  const effectDoc = readReviewAnnotationEffectDocument(effectSource)!;
  const effectSnapshot: ReviewAnnotationEffectSnapshot = {
    id: `effect:${effectSha256}`,
    sha256: effectSha256,
    source: effectSource,
    schemaVersion: 'sniptale.animation.v1',
    kind: 'standalone',
    documentId: effectDoc.id,
    retainedByteLength: new TextEncoder().encode(effectSource).byteLength,
    assets: [],
  };
  const baseSequence = {
    ...fixture,
    sources: [sourceA],
    tracks: fixture.tracks.map((track) => ({
      ...track,
      clips: track.clips.map((clip) => ({ ...clip, sourceId: sourceA.id })),
    })),
  };
  const added = planSequenceEdit(
    baseSequence,
    { kind: 'insert', trackId: 'camera', source: sourceB, time: 0, newTrack: true, ripple: false },
    () => 'inserted-id'
  )!;

  const baseAdvanced = createQuickEditAdvancedState();
  const richAdvanced = {
    ...baseAdvanced,
    background: {
      enabled: true as const,
      type: 'image' as const,
      assetId: 'project-asset:bg-1',
      imageFit: 'cover' as const,
      layout: { padding: 8, cornerRadius: 8 },
    },
    audio: {
      ...baseAdvanced.audio,
      voiceover: [
        {
          id: 'vo-1',
          assetId: 'project-asset:voice-1',
          timelineStart: 0,
          sourceOffset: 0,
          duration: 3,
          volume: 1,
          muted: false,
          fadeIn: 0,
          fadeOut: 0,
        },
      ],
    },
    annotationEffects: {
      enabled: true,
      instances: [
        {
          id: 'fx-inst-1',
          snapshotId: effectSnapshot.id,
          start: 0,
          end: 2,
          enabled: true,
          attachment: 'content' as const,
          controls: { radius: 18 },
          order: 0,
          transform: { x: 0.1, y: 0.1, width: 0.5, height: 0.3, rotation: 0 },
        },
      ],
    },
  };

  const originalId = 'recording:quick-project:montage-orig';
  const originalWorkspace = parseVideoWorkspace({
    aggregateId: originalId,
    generation: 'gen-orig',
    sourceMediaId: sourceA.mediaId,
    formatVersion: 5,
    project: {
      name: 'Montage',
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
    },
    baseline: {
      sequence: added.after,
      annotations: [],
      edits: [],
      canvasComments: [],
      advancedContent: reviewAdvancedContentBaseline(richAdvanced),
    },
    source: { duration: 12, width: 640, height: 360, mimeType: 'video/webm', size: 15 },
    sourceAssetId: sourceA.assetId,
    effectSnapshots: [effectSnapshot],
    revision: 3,
    history: [],
    cursor: 0,
    advanced: richAdvanced,
    createdAt: 1,
    updatedAt: 2,
  });
  expect(originalWorkspace).not.toBeNull();
  rows
    .get('video_workspaces')!
    .set(
      originalId,
      workspaceStorageHead(
        originalWorkspace!,
        withReviewWorkspaceUsage(originalWorkspace!).usageReferenceKeys
      )
    );
  for (const row of workspaceStorageRows(originalWorkspace!)) {
    rows.get('video_workspace_history')!.set(JSON.stringify([originalId, row.ordinal]), row);
  }

  return { originalId, sourceA, sourceB, bgAsset, voiceAsset, effectSnapshot };
}

it('retains sequence media, voiceover, images and effects after deleting the original', async () => {
  const { originalId, sourceA, sourceB, bgAsset, effectSnapshot } = richSequenceProject();
  const copyId = 'recording:quick-project:montage-copy';
  rows
    .get('project_assets')!
    .set(bgAsset.id, { ...bgAsset, originMediaId: 'recording:missing-origin' });
  const beforeMissingOrigin = structuredClone(rows);
  await expect(
    duplicateVideoWorkspaceProject({ aggregateId: originalId, newProjectId: copyId })
  ).rejects.toMatchObject({ code: 'missing-media' });
  expect(rows).toEqual(beforeMissingOrigin);
  rows.get('project_assets')!.set(bgAsset.id, { ...bgAsset, originMediaId: id });
  const copy = await duplicateVideoWorkspaceProject({
    aggregateId: originalId,
    expectedRevision: 3,
    expectedGeneration: 'gen-orig',
    newProjectId: copyId,
    copyLabel: 'копия',
  });

  expect(copy.workspace.formatVersion).toBe(5);
  expect(copy.workspace.project?.name).toBe('Montage — копия');
  expect(copy.workspace.effectSnapshots).toEqual([effectSnapshot]);
  expect(copy.workspace.baseline?.sequence?.sources).toHaveLength(2);

  // Verify usageReferenceKeys on the copy head retain ALL media & project-asset references.
  const copyHead = rows.get('video_workspaces')!.get(copyId) as Record<string, unknown>;
  const keys = copyHead[USAGE_REFERENCE_INDEX] as string[];
  expect(keys).toContain(usageReferenceKey('library-asset', sourceA.mediaId));
  expect(keys).toContain(usageReferenceKey('library-asset', sourceB.mediaId));
  expect(keys).toContain(usageReferenceKey('project-asset', 'voice-1'));
  expect(keys).toContain(usageReferenceKey('project-asset', 'bg-1'));

  // Permanently delete the original project and verify the copy still opens with all references intact.
  await deleteVideoWorkspaceProject(originalId, 3);
  expect(await readVideoWorkspace(originalId)).toBeNull();
  const reopenedCopy = await readVideoWorkspace(copyId);
  expect(reopenedCopy?.workspace.aggregateId).toBe(copyId);
  expect(reopenedCopy?.workspace.effectSnapshots).toEqual([effectSnapshot]);
  expect(reopenedCopy?.workspace.baseline?.sequence?.sources).toHaveLength(2);
  expect(reopenedCopy?.workspace.baseline?.advancedContent.audio.voiceover).toHaveLength(1);
  expect(rows.get('project_assets')!.has('voice-1')).toBe(true);
  expect(rows.get('project_assets')!.has('bg-1')).toBe(true);
});

it('rolls back on storage failure, supports idempotent retry, and refuses replay after copy deletion', async () => {
  const opened = await openVideoWorkspace(id, source);
  const before = structuredClone(rows);
  const request = {
    aggregateId: id,
    expectedRevision: opened.workspace.revision,
    expectedSourceAssetId: opened.workspace.sourceAssetId,
    expectedGeneration: opened.workspace.generation,
    newProjectId: 'recording:quick-project:retry-copy',
    copyLabel: 'copy',
  };

  harness.failure = true;
  await expect(duplicateVideoWorkspaceProject(request)).rejects.toThrow();
  expect(rows).toEqual(before);

  harness.failure = false;
  const created = await duplicateVideoWorkspaceProject(request);
  expect(created.workspace.aggregateId).toBe(request.newProjectId);

  // Edit the copy, then replay the same command (e.g. lost ACK) -> returns edited copy, no reset.
  const edited = await commitVideoWorkspace({
    aggregateId: created.workspace.aggregateId,
    expectedRevision: created.workspace.revision,
    expectedSourceAssetId: created.workspace.sourceAssetId,
    operation: {
      id: 'copy-op',
      at: 30,
      target: 'annotation',
      before: null,
      after: { id: 'c1', text: 'Copy edit', anchor: { kind: 'point', time: 1 } },
    },
  });
  const replayed = await duplicateVideoWorkspaceProject(request);
  expect(replayed).toEqual(edited);

  // Permanently delete the copy, then replay -> refused with conflict.
  await deleteVideoWorkspaceProject(edited.workspace.aggregateId, edited.workspace.revision);
  expect(fixtureWorkspaceValue(rows, edited.workspace.aggregateId)).toBeUndefined();
  await expect(duplicateVideoWorkspaceProject(request)).rejects.toMatchObject({ code: 'conflict' });
});

it('rejects invalid identifiers, names, and prefixes atomically and supports initialCover', async () => {
  expect(formatDuplicateProjectName('   ', new Set(), '   ')).toBe('Video project — copy');

  const opened = await openVideoWorkspace(id, source);
  const before = structuredClone(rows);

  const invalidRequests = [
    { aggregateId: '', newProjectId: 'recording:quick-project:a' },
    { aggregateId: id, newProjectId: '' },
    { aggregateId: id, newProjectId: id },
    { aggregateId: id, newProjectId: `recording:quick-project:${'a'.repeat(240)}` },
    { aggregateId: id, newProjectId: 'recording:quick-project:blank-name', name: '   ' },
    {
      aggregateId: id,
      newProjectId: 'recording:quick-project:long-name',
      name: 'x'.repeat(257),
    },
    { aggregateId: id, newProjectId: 'export:quick-project:wrong-prefix' },
    { aggregateId: id, newProjectId: 'recording:quick-project:' },
  ];

  for (const req of invalidRequests) {
    await expect(duplicateVideoWorkspaceProject(req)).rejects.toMatchObject({ code: 'invalid' });
  }
  expect(rows).toEqual(before);

  const cover = new Blob(['png-bytes'], { type: 'image/png' });
  const copyId = 'recording:quick-project:custom-cover';
  const copy = await duplicateVideoWorkspaceProject({
    aggregateId: id,
    expectedRevision: opened.workspace.revision,
    newProjectId: copyId,
    name: '  Custom Cut  ',
    initialCover: cover,
  });

  expect(copy.workspace.project?.name).toBe('Custom Cut');
  const storedCover = rows.get('thumbnails')!.get(copyId) as Record<string, unknown> | undefined;
  expect(storedCover?.['assetId']).toBe(copyId);
  expect((storedCover?.['blob'] as Blob | undefined)?.type).toBe('image/png');
});

it('copies an existing cover thumbnail when initialCover is omitted', async () => {
  const opened = await openVideoWorkspace(id, source);
  rows.get('thumbnails')!.set(id, {
    assetId: id,
    blob: new Blob(['webp-bytes'], { type: 'image/webp' }),
    createdAt: 10,
    updatedAt: 10,
    width: 320,
    height: 180,
  });

  const copyId = 'recording:quick-project:copied-thumb';
  await duplicateVideoWorkspaceProject({
    aggregateId: id,
    expectedRevision: opened.workspace.revision,
    newProjectId: copyId,
  });

  const copiedThumb = rows.get('thumbnails')!.get(copyId) as Record<string, unknown> | undefined;
  expect(copiedThumb).toMatchObject({ assetId: copyId, width: 320, height: 180 });
  expect((copiedThumb?.['blob'] as Blob | undefined)?.type).toBe('image/webp');
});

it('refuses missing, corrupt, mismatched, trashed, stale CAS, and changed-source workspaces', async () => {
  await expect(
    duplicateVideoWorkspaceProject({
      aggregateId: 'recording:missing-workspace',
      newProjectId: 'recording:quick-project:from-missing',
    })
  ).rejects.toMatchObject({ code: 'conflict' });

  const opened = await openVideoWorkspace(id, source);
  const copyId = 'recording:quick-project:refused-copy';

  await expect(
    duplicateVideoWorkspaceProject({
      aggregateId: id,
      expectedSourceAssetId: 'other-source-asset',
      newProjectId: copyId,
    })
  ).rejects.toMatchObject({ code: 'conflict' });

  await expect(
    duplicateVideoWorkspaceProject({
      aggregateId: id,
      expectedGeneration: 'wrong-generation',
      newProjectId: copyId,
    })
  ).rejects.toMatchObject({ code: 'conflict' });

  await expect(
    duplicateVideoWorkspaceProject({
      aggregateId: id,
      expectedRevision: opened.workspace.revision + 10,
      newProjectId: copyId,
    })
  ).rejects.toMatchObject({ code: 'conflict' });

  // Corrupt stored head.
  const corruptId = 'recording:corrupt-workspace';
  replaceLegacyWorkspaceFixture(rows, corruptId, { aggregateId: corruptId, formatVersion: 99 });
  await expect(
    duplicateVideoWorkspaceProject({ aggregateId: corruptId, newProjectId: copyId })
  ).rejects.toMatchObject({ code: 'invalid' });

  // Stored head whose internal aggregateId does not match the lookup key.
  const wrongKey = 'recording:mismatched-key';
  replaceLegacyWorkspaceFixture(rows, wrongKey, opened.workspace);
  await expect(
    duplicateVideoWorkspaceProject({ aggregateId: wrongKey, newProjectId: copyId })
  ).rejects.toMatchObject({
    code: 'invalid',
    diagnostic: { check: 'workspace-identity', reason: 'invalid' },
  });

  // Trashed source project.
  const trashedId = 'recording:quick-project:trashed-source';
  const trashedWorkspace = parseVideoWorkspace({
    ...opened.workspace,
    aggregateId: trashedId,
    sourceMediaId: id,
    project: {
      name: 'Trashed',
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 2, trashedAt: 500 },
    },
  })!;
  rows
    .get('video_workspaces')!
    .set(
      trashedId,
      workspaceStorageHead(
        trashedWorkspace,
        withReviewWorkspaceUsage(trashedWorkspace).usageReferenceKeys
      )
    );
  for (const row of workspaceStorageRows(trashedWorkspace)) {
    rows.get('video_workspace_history')!.set(JSON.stringify([trashedId, row.ordinal]), row);
  }
  await expect(
    duplicateVideoWorkspaceProject({ aggregateId: trashedId, newProjectId: copyId })
  ).rejects.toMatchObject({ code: 'conflict' });

  // Changed underlying recording assetId.
  const originalRec = structuredClone(rows.get('recordings')!.get('beta-v1-recording')) as Record<
    string,
    unknown
  >;
  rows.get('recordings')!.set('beta-v1-recording', { ...originalRec, assetId: 'replaced-asset' });
  await expect(
    duplicateVideoWorkspaceProject({ aggregateId: id, newProjectId: copyId })
  ).rejects.toMatchObject({ code: 'changed-source' });
  rows.get('recordings')!.set('beta-v1-recording', originalRec);

  // Trashed source media entry.
  const originalMedia = structuredClone(rows.get('media_library')!.get(id)) as Record<
    string,
    unknown
  >;
  rows.get('media_library')!.set(id, {
    ...originalMedia,
    lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 2, trashedAt: 500 },
  });
  await expect(
    duplicateVideoWorkspaceProject({ aggregateId: id, newProjectId: copyId })
  ).rejects.toMatchObject({ code: 'missing-media' });

  expect(fixtureWorkspaceValue(rows, copyId)).toBeUndefined();
});

it('refuses replay on conflicting target, corrupt draft, or occupied sync identity', async () => {
  const opened = await openVideoWorkspace(id, source);
  const copyId = 'recording:quick-project:replay-edge';
  const created = await duplicateVideoWorkspaceProject({
    aggregateId: id,
    expectedRevision: opened.workspace.revision,
    newProjectId: copyId,
  });

  // Corrupt draft on an existing copy refuses replay with invalid draft diagnostic.
  rows.get('video_workspace_drafts')!.set(copyId, { aggregateId: 'wrong-id', invalid: true });
  await expect(
    duplicateVideoWorkspaceProject({
      aggregateId: id,
      expectedRevision: opened.workspace.revision,
      newProjectId: copyId,
    })
  ).rejects.toMatchObject({ code: 'invalid', diagnostic: { check: 'draft', reason: 'invalid' } });
  rows.get('video_workspace_drafts')!.delete(copyId);

  // Trashed target workspace refuses replay with conflict.
  const trashedCopy = parseVideoWorkspace({
    ...created.workspace,
    project: {
      name: 'Trashed copy',
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 2, trashedAt: 999 },
    },
  })!;
  rows
    .get('video_workspaces')!
    .set(
      copyId,
      workspaceStorageHead(trashedCopy, withReviewWorkspaceUsage(trashedCopy).usageReferenceKeys)
    );
  await expect(
    duplicateVideoWorkspaceProject({
      aggregateId: id,
      expectedRevision: opened.workspace.revision,
      newProjectId: copyId,
    })
  ).rejects.toMatchObject({ code: 'conflict' });

  // Sync capture identity check failure maps to conflict and leaves storage untouched.
  rows.get('sync_capture')!.set('profile', { key: 'profile', kind: 'corrupt' });
  const freshCopyId = 'recording:quick-project:sync-conflict';
  const beforeSyncFail = structuredClone(rows);
  await expect(
    duplicateVideoWorkspaceProject({
      aggregateId: id,
      expectedRevision: opened.workspace.revision,
      newProjectId: freshCopyId,
    })
  ).rejects.toMatchObject({ code: 'conflict' });
  expect(rows).toEqual(beforeSyncFail);
});

it('refuses to duplicate ramp storage without an observed generation', async () => {
  const { originalId } = richSequenceProject();
  const opening = await readRampWorkspaceOpening(readSpeedRamps, originalId);
  await saveRampWorkspaceSnapshot(opening, {
    workspace: { ...opening.workspace, formatVersion: 7 },
    draft: null,
  });
  const newProjectId = 'recording:quick-project:private-copy';
  const before = structuredClone(rows);
  await expect(
    duplicateVideoWorkspaceProject({
      aggregateId: originalId,
      newProjectId,
    })
  ).rejects.toMatchObject({ code: 'conflict' });
  expect(rows).toEqual(before);
});

it('retains a mask clock and every current resource in the independent copy', async () => {
  const { originalId, bgAsset, voiceAsset, sourceA, sourceB, effectSnapshot } =
    richSequenceProject();
  const opening = await readRampWorkspaceOpening(readSpeedRamps, originalId);
  const old = opening.workspace;
  const shape = createReviewPrivacy(2, 2.4, 1, 'cover');
  const speed = {
    version: 1,
    mode: 'speed',
    curve: 'smooth',
    sourceStart: 2,
    sourceEnd: 10,
    seconds: 2.45,
    inSeconds: 0.4,
    outSeconds: 0.8,
    windowStart: 0,
    windowEnd: 0.4,
  } as const;
  const visualAnchor = [{ start: 2, end: 3, offset: 0, rate: 4, ramp: speed }];
  const advanced = {
    ...old.advanced,
    annotationEffects: {
      ...old.advanced.annotationEffects!,
      shapeClips: [{ ...shape, visualAnchor }],
    },
  };
  const binding = {
    id: 'retain-mask',
    itemId: shape.id,
    kind: 'shape',
    position: 'layer',
    time: 'material',
  } as const;
  const sequence = old.baseline!.sequence!;
  const tracks = sequence.tracks.map((track) => ({
    ...track,
    clips: track.clips.map((clip) =>
      clip.sourceId === sourceA.id ? { ...clip, bindings: [binding] } : clip
    ),
  }));
  const baseline = {
    ...old.baseline!,
    advancedContent: reviewAdvancedContentBaseline(advanced),
    sequence: { ...sequence, tracks },
  };
  const workspace = { ...old, formatVersion: 7 as const, advanced, baseline };
  expect(inspectVideoWorkspace(workspace, readSpeedRamps).failure).toBeNull();
  await saveRampWorkspaceSnapshot(opening, { workspace, draft: null });
  const original = await readRampWorkspaceOpening(readSpeedRamps, originalId);
  const newProjectId = 'recording:quick-project:with-mask';
  const attempt = prepareRampWorkspaceCopy(original, { newProjectId });
  for (const asset of [bgAsset, voiceAsset]) {
    rows.get('project_assets')!.delete(asset.id);
    const before = structuredClone(rows);
    await expect(attempt.commit()).rejects.toMatchObject({ code: 'missing-media' });
    expect(rows).toEqual(before);
    rows.get('project_assets')!.set(asset.id, asset);
  }
  const copy = await attempt.commit();
  expect(copy.workspace.effectSnapshots).toEqual([effectSnapshot]);
  expect(copy.workspace.baseline).toEqual(original.workspace.baseline);
  expect(copy.workspace.advanced.annotationEffects?.shapeClips?.[0]?.visualAnchor).toEqual(
    visualAnchor
  );
  const expected = [
    usageReferenceKey('library-asset', sourceA.mediaId),
    usageReferenceKey('library-asset', sourceB.mediaId),
    usageReferenceKey('project-asset', bgAsset.id),
    usageReferenceKey('project-asset', voiceAsset.id),
  ];
  expect(rows.get('video_workspaces')!.get(newProjectId)).toMatchObject({
    formatVersion: 10,
    [USAGE_REFERENCE_INDEX]: expect.arrayContaining(expected),
  });
  expect(await readRampWorkspaceOpening(readSpeedRamps, originalId)).toEqual(original);
  replaceLegacyWorkspaceFixture(rows, originalId, undefined);
  expect(await readRampWorkspaceOpening(readSpeedRamps, newProjectId)).toEqual(copy);
});
