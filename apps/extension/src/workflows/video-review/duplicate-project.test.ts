import { expect, it, vi } from 'vitest';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { reviewAdvancedContentBaseline } from '../../features/video/review/document';
import { planSequenceEdit } from '../../features/video/review/montage/history';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import {
  VideoWorkspaceError,
  type VideoWorkspaceSnapshot,
} from '../../composition/persistence/review-workspaces/contracts';
import {
  createDuplicateProjectAttemptTracker,
  createDuplicateProjectId,
  duplicateProjectFailure,
  duplicateReviewProject,
} from './duplicate-project';

function makeSnapshot(
  overrides: Partial<VideoWorkspaceSnapshot['workspace']> = {}
): VideoWorkspaceSnapshot {
  return {
    workspace: {
      aggregateId: 'recording:quick-project:orig',
      generation: 'gen-1',
      sourceMediaId: 'recording:source-1',
      formatVersion: 4,
      project: {
        name: 'Project A',
        lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
      },
      source: { duration: 10, width: 640, height: 360, mimeType: 'video/webm', size: 100 },
      sourceAssetId: 'asset-1',
      revision: 3,
      history: [],
      cursor: 0,
      advanced: createQuickEditAdvancedState(),
      createdAt: 1,
      updatedAt: 1,
      ...overrides,
    },
    draft: null,
  };
}

it.each([
  ['conflict', 'gallery.videoReview.projectDuplicateConflict', true],
  ['missing-media', 'gallery.videoReview.projectDuplicateSourceUnavailable', true],
  ['changed-source', 'gallery.videoReview.projectDuplicateSourceUnavailable', true],
  ['storage', 'gallery.videoReview.projectDuplicateFailed', false],
  ['invalid', 'gallery.videoReview.projectDuplicateFailed', false],
] as const)('maps %s to a message and retry policy', (code, messageKey, clearAttempt) => {
  expect(duplicateProjectFailure(code)).toEqual({ messageKey, clearAttempt });
});

it('Повтор возвращает созданную копию', async () => {
  const tracker = createDuplicateProjectAttemptTracker();
  const publish = vi.fn();
  const createdById = new Map<string, VideoWorkspaceSnapshot>();

  let failBeforeWrite = true;
  let dropAckOnce = true;

  const duplicate = vi.fn(async (req: { aggregateId: string; newProjectId: string }) => {
    if (failBeforeWrite) {
      failBeforeWrite = false;
      throw new Error('QuotaExceededError');
    }
    const existing = createdById.get(req.newProjectId);
    if (existing) return existing;
    const snap = makeSnapshot({
      aggregateId: req.newProjectId,
      generation: 'gen-copy-' + (createdById.size + 1),
      revision: 1,
      project: {
        name: createdById.size === 0 ? 'Project A — копия' : 'Project A — копия 2',
        lifecycle: { storageClass: 'library', savedAt: 2, updatedAt: 2 },
      },
    });
    createdById.set(req.newProjectId, snap);
    if (dropAckOnce) {
      dropAckOnce = false;
      throw new Error('Lost acknowledgement');
    }
    return snap;
  });

  // 1. Failure before write: retry reuses the same newProjectId.
  const firstId = tracker.acquire('recording:quick-project:orig', 3, 'recording:source-1');
  await expect(
    duplicateReviewProject(
      {
        aggregateId: 'recording:quick-project:orig',
        expectedRevision: 3,
        newProjectId: firstId,
        sourceMediaId: 'recording:source-1',
      },
      { duplicateVideoWorkspaceProject: duplicate, publishLibraryChanged: publish }
    )
  ).rejects.toThrow('QuotaExceededError');
  expect(createdById.size).toBe(0);

  // 2. Write succeeds but ACK is lost: retry reuses the same newProjectId and returns the single copy.
  const retryId1 = tracker.acquire('recording:quick-project:orig', 3, 'recording:source-1');
  expect(retryId1).toBe(firstId);
  await expect(
    duplicateReviewProject(
      {
        aggregateId: 'recording:quick-project:orig',
        expectedRevision: 3,
        newProjectId: retryId1,
        sourceMediaId: 'recording:source-1',
      },
      { duplicateVideoWorkspaceProject: duplicate, publishLibraryChanged: publish }
    )
  ).rejects.toThrow('Lost acknowledgement');
  expect(createdById.size).toBe(1);

  const retryId2 = tracker.acquire('recording:quick-project:orig', 3, 'recording:source-1');
  expect(retryId2).toBe(firstId);
  const firstResult = await duplicateReviewProject(
    {
      aggregateId: 'recording:quick-project:orig',
      expectedRevision: 3,
      newProjectId: retryId2,
      sourceMediaId: 'recording:source-1',
    },
    { duplicateVideoWorkspaceProject: duplicate, publishLibraryChanged: publish }
  );
  tracker.clear();
  expect(firstResult.aggregateId).toBe(firstId);
  expect(firstResult.name).toBe('Project A — копия');
  expect(createdById.size).toBe(1);
  expect(publish).toHaveBeenCalledWith([
    'recording:quick-project:orig',
    firstId,
    'recording:source-1',
  ]);

  // 3. A new deliberate command creates a second copy with a distinct ID.
  const secondId = tracker.acquire('recording:quick-project:orig', 3, 'recording:source-1');
  expect(secondId).not.toBe(firstId);
  const secondResult = await duplicateReviewProject(
    {
      aggregateId: 'recording:quick-project:orig',
      expectedRevision: 3,
      newProjectId: secondId,
      sourceMediaId: 'recording:source-1',
    },
    { duplicateVideoWorkspaceProject: duplicate, publishLibraryChanged: publish }
  );
  expect(secondResult.aggregateId).toBe(secondId);
  expect(secondResult.name).toBe('Project A — копия 2');
  expect(createdById.size).toBe(2);
});

it('reads source metadata when newProjectId and sourceMediaId are omitted and rejects invalid prefixes', async () => {
  const sourceSnap = makeSnapshot();
  const read = vi.fn(async () => sourceSnap);
  const duplicate = vi.fn(async (req: { newProjectId: string }) =>
    makeSnapshot({
      aggregateId: req.newProjectId,
      project: {
        name: 'Project A — copy',
        lifecycle: { storageClass: 'library', savedAt: 2, updatedAt: 2 },
      },
    })
  );
  const publish = vi.fn();

  const result = await duplicateReviewProject(
    { aggregateId: sourceSnap.workspace.aggregateId, copyLabel: 'copy' },
    {
      readVideoWorkspace: read,
      duplicateVideoWorkspaceProject: duplicate,
      publishLibraryChanged: publish,
    }
  );

  expect(read).toHaveBeenCalledWith(sourceSnap.workspace.aggregateId);
  expect(duplicate).toHaveBeenCalledWith(
    expect.objectContaining({
      aggregateId: sourceSnap.workspace.aggregateId,
      expectedRevision: 3,
      expectedSourceAssetId: 'asset-1',
      expectedGeneration: 'gen-1',
      newProjectId: expect.stringMatching(/^recording:quick-project:/),
    })
  );
  expect(result.name).toBe('Project A — copy');
  expect(() => createDuplicateProjectId('unsupported:123')).toThrow(VideoWorkspaceError);
});

it('derives newProjectId from sourceMediaId without reading workspace and forwards optional fields', async () => {
  const read = vi.fn();
  const publish = vi.fn();
  const cover = new Blob(['png'], { type: 'image/png' });
  const duplicate = vi.fn(async (req: { newProjectId: string }) =>
    makeSnapshot({
      aggregateId: req.newProjectId,
      sourceMediaId: 'project-asset:clip-1',
      project: {
        name: 'Named Copy',
        lifecycle: { storageClass: 'library', savedAt: 2, updatedAt: 2 },
      },
    })
  );

  const result = await duplicateReviewProject(
    {
      aggregateId: 'project-asset:quick-project:orig',
      sourceMediaId: 'project-asset:clip-1',
      name: 'Named Copy',
      initialCover: cover,
    },
    {
      readVideoWorkspace: read,
      duplicateVideoWorkspaceProject: duplicate,
      publishLibraryChanged: publish,
    }
  );

  expect(read).not.toHaveBeenCalled();
  expect(duplicate).toHaveBeenCalledWith(
    expect.objectContaining({
      aggregateId: 'project-asset:quick-project:orig',
      newProjectId: expect.stringMatching(/^project-asset:quick-project:/),
      name: 'Named Copy',
      initialCover: cover,
    })
  );
  expect(result.sourceMediaId).toBe('project-asset:clip-1');
  expect(createDuplicateProjectId('export:exp-1')).toMatch(/^export:quick-project:/);

  const tracker = createDuplicateProjectAttemptTracker();
  const idA = tracker.acquire('recording:quick-project:a', 1, 'recording:source-1');
  const idB = tracker.acquire('recording:quick-project:a', 2, 'recording:source-1');
  const idC = tracker.acquire('recording:quick-project:b', 2, 'recording:source-1');
  expect(idB).not.toBe(idA);
  expect(idC).not.toBe(idB);
});

it('resolves format 5 sequence carrier mediaId and publishes all active sequence media IDs', async () => {
  const fixture = sequenceFixture();
  const sourceA = {
    ...fixture.sources[0]!,
    id: 'src-a',
    mediaId: 'recording:source-a',
    assetId: 'asset-a',
  };
  const sourceB = {
    ...sourceA,
    id: 'src-b',
    mediaId: 'project-asset:source-b',
    assetId: 'asset-b',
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
    () => 'inserted-clip'
  )!;
  const advanced = createQuickEditAdvancedState();
  const baseline = {
    sequence: added.after,
    annotations: [],
    edits: [],
    canvasComments: [],
    advancedContent: reviewAdvancedContentBaseline(advanced),
  };
  const sourceSnap = makeSnapshot({
    aggregateId: 'recording:quick-project:montage',
    formatVersion: 5,
    baseline,
    advanced,
  });

  const read = vi.fn(async () => sourceSnap);
  const publish = vi.fn();
  const duplicate = vi.fn(async (req: { newProjectId: string }) =>
    makeSnapshot({
      aggregateId: req.newProjectId,
      formatVersion: 5,
      baseline,
      advanced,
      project: {
        name: 'Montage — copy',
        lifecycle: { storageClass: 'library', savedAt: 2, updatedAt: 2 },
      },
    })
  );

  const result = await duplicateReviewProject(
    { aggregateId: sourceSnap.workspace.aggregateId },
    {
      readVideoWorkspace: read,
      duplicateVideoWorkspaceProject: duplicate,
      publishLibraryChanged: publish,
    }
  );

  expect(result.aggregateId).toMatch(/^recording:quick-project:/);
  expect(publish).toHaveBeenCalledWith(
    expect.arrayContaining([
      'recording:quick-project:montage',
      result.aggregateId,
      'recording:source-a',
      'project-asset:source-b',
    ])
  );

  // Format 5 sequence with only a non-video source falls back to sources[0].
  const audioOnlySequence = {
    ...baseSequence,
    sources: [{ ...sourceA, mediaId: 'export:audio-carrier', mimeType: 'audio/webm' }],
  };
  const audioOnlySnap = makeSnapshot({
    aggregateId: 'export:quick-project:audio-only',
    formatVersion: 5,
    baseline: { ...baseline, sequence: audioOnlySequence },
    advanced,
  });
  const readAudioOnly = vi.fn(async () => audioOnlySnap);
  const dupAudioOnly = vi.fn(async (req: { newProjectId: string }) =>
    makeSnapshot({
      aggregateId: req.newProjectId,
      formatVersion: 5,
      baseline: { ...baseline, sequence: audioOnlySequence },
      advanced,
    })
  );
  const audioResult = await duplicateReviewProject(
    { aggregateId: audioOnlySnap.workspace.aggregateId },
    {
      readVideoWorkspace: readAudioOnly,
      duplicateVideoWorkspaceProject: dupAudioOnly,
      publishLibraryChanged: publish,
    }
  );
  expect(audioResult.aggregateId).toMatch(/^export:quick-project:/);
});

it('rejects missing workspace with conflict and preserves explicit CAS fields and fallbacks', async () => {
  await expect(
    duplicateReviewProject(
      { aggregateId: 'recording:missing' },
      { readVideoWorkspace: vi.fn(async () => null), publishLibraryChanged: vi.fn() }
    )
  ).rejects.toMatchObject({ code: 'conflict' });

  const sourceSnap = makeSnapshot({ revision: 3, sourceAssetId: 'asset-1', generation: 'gen-1' });
  const duplicate = vi.fn(async (req: { newProjectId: string }) => {
    const snap = makeSnapshot({ aggregateId: req.newProjectId });
    delete snap.workspace.project;
    delete snap.workspace.sourceMediaId;
    return snap;
  });
  const publish = vi.fn();

  const result = await duplicateReviewProject(
    {
      aggregateId: sourceSnap.workspace.aggregateId,
      expectedRevision: 9,
      expectedSourceAssetId: 'explicit-asset',
      expectedGeneration: 'explicit-gen',
    },
    {
      readVideoWorkspace: vi.fn(async () => sourceSnap),
      duplicateVideoWorkspaceProject: duplicate,
      publishLibraryChanged: publish,
    }
  );

  expect(duplicate).toHaveBeenCalledWith(
    expect.objectContaining({
      expectedRevision: 9,
      expectedSourceAssetId: 'explicit-asset',
      expectedGeneration: 'explicit-gen',
    })
  );
  expect(result.name).toBe('');
  expect(result.sourceMediaId).toBe(result.aggregateId);
  expect(publish).toHaveBeenCalledWith([sourceSnap.workspace.aggregateId, result.aggregateId]);
});
