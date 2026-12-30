import { planSequenceEdit } from '../../../features/video/review/montage/history';
import {
  applyReviewTextTemplate,
  reviewBuiltinTextTemplates,
} from '../../../features/video/review/annotation-effects/text-templates';
import { createReviewAnnotationTextClip } from '../../../features/video/review/annotation-effects/text-animation';
import type { CursorFocusPath } from '../../../features/video/project/cursor-focus-path/types';
import { createQuickEditSpotlight } from '../../../features/video/project/scene/focus-appearance';
import {
  annotation,
  workspace,
  snapshotDatabase,
  sequenceBackupWorkspace,
} from './backup-restore.test-support';
import { retainedSequenceSources, sequenceCarrier } from './sequence-sources';
import { workspaceStorageHead, workspaceStorageRows } from './storage-format';
import { withReviewWorkspaceUsage } from '../media-library/usage-index-keys';

import { createQuickEditWebcam } from '../../../features/video/review/advanced/webcam';
import { createQuickEditZoomRegion } from '../../../features/video/review/advanced/zoom';
import { expect, it, vi } from 'vitest';
import {
  parsePortableVideoReview,
  prepareVideoReviewRestore,
  putVideoReviewRestore,
  readVideoReviewForBackup,
  remapVideoReviewRecordingSource,
} from './backup-restore';
import type { VideoWorkspace } from './contracts';
import {
  assertPortableReviewAssetRefs,
  decodePortableReviewAssetRefs,
  collectReviewAssetReferences,
  encodePortableReviewAssetRefs,
} from './asset-refs';
import {
  createQuickEditAdvancedState,
  createQuickEditAdvancedContent,
} from '../../../features/video/review/advanced/defaults';
import {
  replayReviewHistory,
  reviewDocumentBaseline,
  reviewAdvancedContentBaseline,
} from '../../../features/video/review/document';
import { createReviewPrivacy } from '../../../features/video/review/annotation-effects/shape';
import type { ReviewEdit } from '../../../features/video/review/types';

it.each([0, 1, 2] as const)(
  'restores sequence identities through undo and redo at cursor %i',
  async (cursor) => {
    const native = sequenceBackupWorkspace(cursor);
    const draft = {
      aggregateId: native.aggregateId,
      revision: 1,
      annotation: { id: 'tail', text: 'on B', anchor: { kind: 'point' as const, time: 3 } },
      before: null,
      updatedAt: 3,
    };
    const carrier = sequenceCarrier(native)!;
    expect(carrier.id).toBe(cursor === 2 ? 'B' : 'A');
    const portable = await readVideoReviewForBackup({
      aggregateId: native.aggregateId,
      sourceAssetId: carrier.assetId,
      db: snapshotDatabase(workspaceStorageHead(native, []), draft, workspaceStorageRows(native)),
      expectedSnapshot: { workspace: native, draft },
    });
    const encoded = encodePortableReviewAssetRefs(portable);
    expect(JSON.stringify(encoded)).not.toMatch(/original-local|local-second|first-generation/);
    const review = parsePortableVideoReview(encoded, native.aggregateId);
    expect(review.primaryMediaId).toBe(carrier.mediaId);
    const a = {
      mediaId: 'recording:copied',
      assetId: 'new-a',
      recordingId: 'copied',
      groupId: 'new-group',
    };
    const b = { mediaId: 'project-asset:new', assetId: 'new-b' };
    const input = {
      review,
      sourceAggregateId: native.aggregateId,
      targetAggregateId: 'recording:quick-project:copy',
      sourceAssetId: cursor === 2 ? b.assetId : a.assetId,
    };
    expect(() =>
      prepareVideoReviewRestore({
        ...input,
        sequenceSources: new Map([['recording:one', a]]),
      })
    ).toThrow('inventory');
    const { workspace: restored, draft: copied } = prepareVideoReviewRestore({
      ...input,
      sequenceSources: new Map([
        ['project-asset:two', b],
        ['recording:one', a],
      ]),
    });
    expect(copied).toEqual({ ...draft, aggregateId: input.targetAggregateId });
    expect(restored).toMatchObject({
      aggregateId: input.targetAggregateId,
      sourceMediaId: cursor === 2 ? b.mediaId : a.mediaId,
      cursor,
    });
    expect(retainedSequenceSources(restored)).toMatchObject([
      {
        id: 'A',
        assetId: a.assetId,
        mediaId: a.mediaId,
        recording: { id: 'copied', groupId: 'new-group' },
      },
      { id: 'B', ...b },
    ]);
    const states = [2, 1, 0, 1, 2].map((at) =>
      replayReviewHistory(
        restored.history,
        at,
        restored.source,
        restored.baseline
      ).sequence?.sources.map((item) => item.mediaId)
    );
    expect(states).toEqual([
      [b.mediaId],
      [a.mediaId, b.mediaId],
      [a.mediaId],
      [a.mediaId, b.mediaId],
      [b.mediaId],
    ]);
    expect(() =>
      parsePortableVideoReview({ ...encoded, primaryMediaId: 'unrelated' }, native.aggregateId)
    ).toThrow();
  }
);

const draft = {
  aggregateId: workspace.aggregateId,
  revision: 3,
  annotation: { ...annotation, text: 'Unsaved' },
  before: null,
  updatedAt: 3,
};

it.each(['legacy', 'physical'] as const)(
  'exports full %s undo/redo and field recovery, excluding the local source object identity',
  async (format) => {
    const native = { ...workspace, generation: crypto.randomUUID() };
    const review = await readVideoReviewForBackup({
      aggregateId: workspace.aggregateId,
      sourceAssetId: 'original-local',
      db: snapshotDatabase(
        format === 'physical' ? workspaceStorageHead(native, []) : native,
        draft,
        format === 'physical' ? workspaceStorageRows(native) : []
      ),
    });
    expect(review?.workspace.history).toEqual(workspace.history);
    expect(review?.workspace.cursor).toBe(0);
    expect(review?.workspace).not.toHaveProperty('sourceAssetId');
    expect(review?.workspace).not.toHaveProperty('generation');
    expect(review?.workspace).toHaveProperty('formatVersion', 1);
    expect(review?.workspace).not.toHaveProperty('historyLength');
    expect(review?.draft).toEqual(draft);
    const restored = prepareVideoReviewRestore({
      review: review!,
      sourceAggregateId: workspace.aggregateId,
      targetAggregateId: 'recording:duplicate',
      sourceAssetId: 'new-local',
    });
    expect(restored.workspace.aggregateId).toBe('recording:duplicate');
    expect(restored.workspace.sourceAssetId).toBe('new-local');
    expect(restored.draft?.aggregateId).toBe('recording:duplicate');
    expect(restored.workspace.history).toEqual(workspace.history);
    const workspaces = { put: vi.fn() };
    const drafts = { put: vi.fn(), delete: vi.fn() };
    await putVideoReviewRestore({ review: restored, workspaces, drafts });
    expect(workspaces.put).toHaveBeenCalledWith({
      ...withReviewWorkspaceUsage(restored.workspace),
      generation: expect.any(String),
    });
    expect(workspaces.put.mock.calls[0]?.[0].generation).not.toBe(native.generation);
    expect(drafts.put).toHaveBeenCalledWith(restored.draft);
    expect(drafts.delete).not.toHaveBeenCalled();
  }
);

it('round trips a Source deletion batch and its redo tail through portable backup', async () => {
  const first = {
    id: 'first-cut',
    kind: 'cut' as const,
    start: 0.1,
    end: 0.4,
    requestedStart: 0.1,
    requestedEnd: 0.4,
  };
  const second = {
    ...first,
    id: 'second-cut',
    start: 0.8,
    end: 1.1,
    requestedStart: 0.8,
    requestedEnd: 1.1,
  };
  const native: VideoWorkspace = {
    ...workspace,
    cursor: 2,
    history: [
      { id: 'add-first', at: 1, target: 'edit', before: null, after: first },
      { id: 'add-second', at: 2, target: 'edit', before: null, after: second },
      {
        id: 'delete-cuts',
        at: 3,
        target: 'editBatch',
        operations: [
          { before: first, after: null },
          { before: second, after: null },
        ],
      },
    ],
  };
  const portable = await readVideoReviewForBackup({
    aggregateId: native.aggregateId,
    sourceAssetId: native.sourceAssetId,
    db: snapshotDatabase(workspaceStorageHead(native, []), undefined, workspaceStorageRows(native)),
  });
  const review = parsePortableVideoReview(portable, native.aggregateId);
  const { workspace: restored } = prepareVideoReviewRestore({
    review,
    sourceAggregateId: native.aggregateId,
    targetAggregateId: 'recording:restored-batch',
    sourceAssetId: 'restored-local',
  });
  expect(restored.history).toEqual(native.history);
  expect(restored.cursor).toBe(native.cursor);
  const baseline = reviewDocumentBaseline(restored);
  expect(
    replayReviewHistory(restored.history, restored.cursor, restored.source, baseline).edits
  ).toEqual([first, second]);
  expect(
    replayReviewHistory(restored.history, restored.cursor + 1, restored.source, baseline).edits
  ).toEqual([]);
});

it('refuses corrupt or stale source state instead of silently dropping it from backup', async () => {
  const db = snapshotDatabase(workspace, undefined);
  await expect(
    readVideoReviewForBackup({
      db,
      aggregateId: workspace.aggregateId,
      sourceAssetId: 'replacement',
    })
  ).rejects.toThrow('source');
  const { sourceAssetId: _local, ...portable } = workspace;
  expect(() => parsePortableVideoReview({ workspace: portable, draft }, 'recording:wrong')).toThrow(
    'association'
  );
  expect(() => parsePortableVideoReview({ workspace, draft }, workspace.aggregateId)).toThrow(
    'invalid'
  );
  expect(() =>
    parsePortableVideoReview(
      { workspace: { ...portable, generation: 'local-generation' }, draft },
      workspace.aggregateId
    )
  ).toThrow('invalid');
  expect(() =>
    parsePortableVideoReview(
      { workspace: { ...portable, history: [...portable.history, ...portable.history] }, draft },
      workspace.aggregateId
    )
  ).toThrow();
  expect(() =>
    parsePortableVideoReview(
      { workspace: portable, draft: { ...draft, aggregateId: 'wrong' } },
      workspace.aggregateId
    )
  ).toThrow();
  await expect(
    readVideoReviewForBackup({
      db: snapshotDatabase(undefined, undefined),
      aggregateId: workspace.aggregateId,
      sourceAssetId: 'original-local',
    })
  ).resolves.toBeUndefined();
});

it.each([
  'duplicate Freeze',
  'excessive projection',
  'noncanonical Speed',
  'expanded timeline',
] as const)('refuses a portable held audio map with %s before restore', (fault) => {
  const { sourceAssetId: _local, ...portable } = workspace;
  const advanced = createQuickEditAdvancedState();
  const hold = {
    kind: 'freeze' as const,
    sourceStart: 0,
    sourceEnd: 0,
    resultStart: 0,
    resultEnd: 1,
    rate: 0,
    freezeId: 'hold',
    frameTime: 0,
    frameDuration: 0.1,
  };
  const tail = {
    kind: 'keep' as const,
    sourceStart: 0,
    sourceEnd: 2,
    resultStart: 1,
    resultEnd: 3,
    rate: 1,
  };
  advanced.audio.voiceoverSegments = [hold, tail];
  advanced.audio.music = [
    {
      id: 'take',
      assetId: 'project-asset:music',
      timeDomain: 'result',
      timelineStart: 0,
      sourceOffset: 0,
      duration: 1,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
      freezePlacement: [{ start: 0, end: 1, offset: 0, rate: 1, freezeId: 'hold', sourceTime: 0 }],
    },
  ];
  let edits: ReviewEdit[] | undefined;
  const shape = () =>
    encodePortableReviewAssetRefs({
      workspace: edits
        ? {
            ...portable,
            formatVersion: 2,
            advanced,
            cursor: 0,
            history: [],
            baseline: {
              edits,
              annotations: [],
              canvasComments: [],
              advancedContent: reviewAdvancedContentBaseline(advanced),
            },
          }
        : { ...portable, advanced },
      draft: null,
    });
  expect(
    parsePortableVideoReview(shape(), workspace.aggregateId).workspace.advanced.audio.music
  ).toHaveLength(1);
  if (fault === 'duplicate Freeze') {
    advanced.audio.voiceoverSegments = [
      hold,
      { ...hold, resultStart: 1, resultEnd: 2 },
      { ...tail, resultStart: 2, resultEnd: 4 },
    ];
  } else if (fault === 'noncanonical Speed') {
    advanced.audio.voiceoverSegments = [
      hold,
      { ...tail, kind: 'speed', rate: 4.1, resultEnd: 1 + 2 / 4.1 },
    ];
  } else if (fault === 'excessive projection') {
    advanced.audio.music = Array.from({ length: 10 }, (_, index) => ({
      ...advanced.audio.music[0]!,
      id: `take:${index}`,
    }));
    advanced.audio.voiceoverSegments = Array.from({ length: 7000 }, (_, index) => ({
      ...hold,
      freezeId: index ? `hold:${index}` : 'hold',
      resultStart: index,
      resultEnd: index + 1,
    }));
  } else {
    const take = advanced.audio.music[0]!;
    advanced.audio.music = Array.from({ length: 200 }, (_, index) => ({
      ...take,
      id: `take:${index}`,
      duration: 2,
      freezePlacement: [{ start: 0, end: 2, offset: 0, rate: 1 }],
    }));
    edits = [];
    expect(
      parsePortableVideoReview(shape(), workspace.aggregateId).workspace.baseline?.edits
    ).toEqual([]);
    edits = Array.from({ length: 200 }, (_, index) => {
      const start = index / 100;
      const end = start + 0.005;
      return {
        id: `cut:${index}`,
        kind: 'cut',
        start,
        end,
        requestedStart: start,
        requestedEnd: end,
      };
    });
  }
  expect(() => parsePortableVideoReview(shape(), workspace.aggregateId)).toThrow('association');
});

it.each(['legacy', 'physical'] as const)(
  'keeps %s recovery text when a draft-consuming Save interleaves with backup reads',
  async (format) => {
    const pendingWorkspace: VideoWorkspace = { ...workspace, history: [], cursor: 0 };
    let currentWorkspace = pendingWorkspace;
    let currentDraft: typeof draft | undefined = draft;
    const save = () => {
      currentWorkspace = {
        ...workspace,
        cursor: 1,
        history: [
          { id: 'save', at: 4, target: 'annotation', before: null, after: draft.annotation },
        ],
      };
      currentDraft = undefined;
    };
    const db = {
      get: async (store: string) => {
        if (store !== 'video_workspaces') return currentDraft;
        const value = currentWorkspace;
        save();
        return value;
      },
      transaction: () => {
        const capturedWorkspace =
          format === 'physical' ? workspaceStorageHead(currentWorkspace, []) : currentWorkspace;
        const capturedHistory = format === 'physical' ? workspaceStorageRows(currentWorkspace) : [];
        const capturedDraft = currentDraft;
        return {
          objectStore: (store: string) => ({
            index: () => ({ getAll: async () => capturedHistory }),
            get: async () => {
              save();
              return store === 'video_workspaces' ? capturedWorkspace : capturedDraft;
            },
          }),
          done: Promise.resolve(),
        };
      },
    };
    const review = await readVideoReviewForBackup({
      db,
      aggregateId: workspace.aggregateId,
      sourceAssetId: workspace.sourceAssetId,
    });
    expect(review?.draft?.annotation.text).toBe('Unsaved');
    expect(review?.workspace.history).toEqual([]);
  }
);

it('roundtrips disabled webcam settings, redo history and recovery through portable asset remapping', async () => {
  const webcam = {
    ...createQuickEditWebcam('project-asset:camera', workspace.source, workspace.source),
    enabled: false,
    offsetSeconds: -0.25,
    hiddenRanges: [{ id: 'hidden', start: 0.5, end: 1.5 }],
  };
  const before = createQuickEditAdvancedContent();
  const stored: VideoWorkspace = {
    ...workspace,
    advanced: { ...workspace.advanced, webcam, recoveryV1: JSON.stringify({ webcam }) },
    cursor: 0,
    history: [
      {
        id: 'camera-position',
        at: 1,
        target: 'advancedContent',
        before: { ...before, webcam },
        after: { ...before, webcam: { ...webcam, mirrored: true } },
      },
    ],
  };
  const exported = await readVideoReviewForBackup({
    db: snapshotDatabase(stored, undefined),
    aggregateId: stored.aggregateId,
    sourceAssetId: stored.sourceAssetId,
  });
  const portable = encodePortableReviewAssetRefs(exported!);
  expect(JSON.stringify(portable)).not.toContain('assetId');
  const parsed = parsePortableVideoReview(JSON.parse(JSON.stringify(portable)), stored.aggregateId);
  const restored = prepareVideoReviewRestore({
    review: parsed,
    sourceAggregateId: stored.aggregateId,
    targetAggregateId: 'recording:restored',
    sourceAssetId: 'new-source',
    assetIdMap: new Map([['camera', 'new-camera']]),
  });
  expect(collectReviewAssetReferences(restored.workspace)).toEqual(
    new Set(['project-asset:new-camera'])
  );
  expect(restored.workspace.advanced.webcam).toEqual({
    ...webcam,
    assetId: 'project-asset:new-camera',
  });
  expect(restored.workspace.history[0]?.after).toHaveProperty('webcam.mirrored', true);
  expect(restored.workspace.cursor).toBe(0);
  expect(JSON.parse(restored.workspace.advanced.recoveryV1!)).toHaveProperty(
    'webcam.assetId',
    'project-asset:new-camera'
  );
  const workspaces = { put: vi.fn() },
    drafts = { put: vi.fn(), delete: vi.fn() };
  await putVideoReviewRestore({ review: restored, workspaces, drafts });
  expect(workspaces.put).toHaveBeenCalledWith({
    ...withReviewWorkspaceUsage(restored.workspace),
    generation: expect.any(String),
  });
});

it('backs up disabled image history and restores it with newly allocated asset references', async () => {
  const initial = createQuickEditAdvancedState();
  const baseline = createQuickEditAdvancedContent();
  const image = {
    ...baseline,
    zoom: {
      enabled: true,
      regions: [
        {
          ...createQuickEditZoomRegion({ id: 'focus', at: 0 }),
          spotlight: createQuickEditSpotlight(),
        },
      ],
    },
    canvas: { width: 1080, height: 1920 },
    audio: { ...baseline.audio, laneVolumes: { voiceover: 0.5, music: 0.3 } },
    background: {
      enabled: true as const,
      type: 'image' as const,
      imageFit: 'cover' as const,
      assetId: 'project-asset:background',
      layout: { padding: 8, cornerRadius: 12 },
    },
  };
  const stored: VideoWorkspace = {
    ...workspace,
    advanced: initial,
    cursor: 0,
    history: [{ id: 'image', at: 2, target: 'advancedContent', before: baseline, after: image }],
  };
  const review = await readVideoReviewForBackup({
    db: snapshotDatabase(stored, undefined),
    aggregateId: stored.aggregateId,
    sourceAssetId: stored.sourceAssetId,
  });
  const portable = encodePortableReviewAssetRefs(review!);
  expect(JSON.stringify(portable)).not.toContain('assetId');
  const parsed = parsePortableVideoReview(JSON.parse(JSON.stringify(portable)), stored.aggregateId);
  const restored = prepareVideoReviewRestore({
    review: parsed,
    sourceAggregateId: stored.aggregateId,
    targetAggregateId: 'recording:restored',
    sourceAssetId: 'new-source',
    assetIdMap: new Map([['background', 'new-background']]),
  });
  expect(collectReviewAssetReferences(restored.workspace)).toEqual(
    new Set(['project-asset:new-background'])
  );
  expect(restored.workspace.cursor).toBe(0);
  expect(restored.workspace.history[0]?.after).toMatchObject({
    zoom: { regions: [{ spotlight: createQuickEditSpotlight() }] },
    canvas: { width: 1080, height: 1920 },
    audio: { laneVolumes: { voiceover: 0.5, music: 0.3 } },
  });
  expect(restored.workspace.advanced.background).toEqual({ enabled: false });
  const workspaces = { put: vi.fn() },
    drafts = { put: vi.fn(), delete: vi.fn() };
  await putVideoReviewRestore({ review: restored, workspaces, drafts });
  expect(workspaces.put).toHaveBeenCalledWith({
    ...withReviewWorkspaceUsage(restored.workspace),
    generation: expect.any(String),
  });
});

it.each([false, true])(
  'rejects local asset ids hidden in portable current, history, and recovery state (remembered=%s)',
  (remembered) => {
    const content = createQuickEditAdvancedContent();
    const rawImage = remembered
      ? {
          enabled: false,
          rememberedImage: { assetId: 'project-asset:local-secret', imageFit: 'cover' },
        }
      : {
          enabled: true as const,
          type: 'image' as const,
          imageFit: 'cover' as const,
          assetId: 'project-asset:local-secret',
          layout: { padding: 0, cornerRadius: 0 },
        };
    const cases = [
      { advanced: { ...workspace.advanced, background: rawImage } },
      {
        history: [
          {
            id: 'raw-history',
            at: 1,
            target: 'advancedContent' as const,
            before: content,
            after: { ...content, background: rawImage },
          },
        ],
      },
      {
        advanced: {
          ...workspace.advanced,
          recoveryV1: JSON.stringify({ ...content, background: rawImage }),
        },
      },
    ];
    const { sourceAssetId: _local, ...portableWorkspace } = workspace;
    for (const patch of cases) {
      expect(() =>
        parsePortableVideoReview(
          { workspace: { ...portableWorkspace, ...patch }, draft: null },
          workspace.aggregateId
        )
      ).toThrow('Portable video review contains a local asset id.');
    }
  }
);

it('rejects every portable asset reference that was not restored', () => {
  const advanced = createQuickEditAdvancedState();
  advanced.audio.music = [
    {
      id: 'music',
      assetId: 'project-asset:known-local-id',
      timelineStart: 0,
      sourceOffset: 0,
      duration: 1,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
    },
  ];
  const stored = { ...workspace, advanced };
  const { sourceAssetId: _local, ...portableWorkspace } = stored;
  const portable = encodePortableReviewAssetRefs({ workspace: portableWorkspace, draft: null });
  const parsed = parsePortableVideoReview(portable, stored.aggregateId);
  expect(() =>
    prepareVideoReviewRestore({
      review: parsed,
      sourceAggregateId: stored.aggregateId,
      targetAggregateId: 'recording:restored',
      sourceAssetId: 'new-source',
      assetIdMap: new Map([['unrelated', 'restored-unrelated']]),
    })
  ).toThrow('Portable video review asset reference is unresolved.');
});

it('transfers an inactive image choice even without history', async () => {
  const initial = createQuickEditAdvancedState();
  const baseline = createQuickEditAdvancedContent();
  const image = {
    ...baseline,
    zoom: {
      enabled: true,
      regions: [
        {
          ...createQuickEditZoomRegion({ id: 'focus', at: 0 }),
          spotlight: createQuickEditSpotlight(),
        },
      ],
    },
    canvas: { width: 1080, height: 1920 },
    audio: { ...baseline.audio, laneVolumes: { voiceover: 0.5, music: 0.3 } },
    background: {
      enabled: true as const,
      type: 'image' as const,
      imageFit: 'cover' as const,
      assetId: 'project-asset:background',
      layout: { padding: 8, cornerRadius: 12 },
    },
  };
  const stored: VideoWorkspace = {
    ...workspace,
    advanced: {
      ...initial,
      background: {
        enabled: false,
        rememberedImage: { assetId: image.background.assetId, imageFit: image.background.imageFit },
      },
    },
    cursor: 0,
    history: [],
  };
  const review = await readVideoReviewForBackup({
    db: snapshotDatabase(stored, undefined),
    aggregateId: stored.aggregateId,
    sourceAssetId: stored.sourceAssetId,
  });
  const portable = encodePortableReviewAssetRefs(review!);
  expect(JSON.stringify(portable)).not.toContain('assetId');
  const parsed = parsePortableVideoReview(JSON.parse(JSON.stringify(portable)), stored.aggregateId);
  const restored = prepareVideoReviewRestore({
    review: parsed,
    sourceAggregateId: stored.aggregateId,
    targetAggregateId: 'recording:restored',
    sourceAssetId: 'new-source',
    assetIdMap: new Map([['background', 'new-background']]),
  });
  expect(collectReviewAssetReferences(restored.workspace)).toEqual(
    new Set(['project-asset:new-background'])
  );
  expect(restored.workspace.cursor).toBe(0);
  expect(restored.workspace.advanced.background).toEqual({
    enabled: false,
    rememberedImage: { assetId: 'project-asset:new-background', imageFit: 'cover' },
  });
  const workspaces = { put: vi.fn() },
    drafts = { put: vi.fn(), delete: vi.fn() };
  await putVideoReviewRestore({ review: restored, workspaces, drafts });
  expect(workspaces.put).toHaveBeenCalledWith({
    ...withReviewWorkspaceUsage(restored.workspace),
    generation: expect.any(String),
  });
});

it('backs up remembered watermark bytes and remaps the exact slot across a restored aggregate', async () => {
  const { createQuickEditWatermark } =
    await import('../../../features/video/project/scene/watermark');
  const watermark = {
    ...createQuickEditWatermark('Saved brand'),
    mode: 'none' as const,
    image: { assetId: 'project-asset:logo', width: 80, height: 40, size: 0.2, opacity: 0.8 },
  };
  const before = { ...createQuickEditAdvancedContent(), watermark };
  const stored: VideoWorkspace = {
    ...workspace,
    advanced: { ...workspace.advanced, watermark, recoveryV1: JSON.stringify({ watermark }) },
    cursor: 0,
    history: [
      {
        id: 'logo',
        at: 1,
        target: 'advancedContent',
        before,
        after: { ...before, watermark: { ...watermark, mode: 'text' } },
      },
    ],
  };
  const exported = await readVideoReviewForBackup({
    db: snapshotDatabase(stored, undefined),
    aggregateId: stored.aggregateId,
    sourceAssetId: stored.sourceAssetId,
  });
  const portable = encodePortableReviewAssetRefs(exported!);
  expect(JSON.stringify(portable)).not.toContain('assetId');
  const parsed = parsePortableVideoReview(JSON.parse(JSON.stringify(portable)), stored.aggregateId);
  const restored = prepareVideoReviewRestore({
    review: parsed,
    sourceAggregateId: stored.aggregateId,
    targetAggregateId: 'recording:copy',
    sourceAssetId: 'new-source',
    assetIdMap: new Map([['logo', 'new-logo']]),
  });
  expect(collectReviewAssetReferences(restored.workspace)).toEqual(
    new Set(['project-asset:new-logo'])
  );
  expect(restored.workspace.advanced.watermark).toEqual({
    ...watermark,
    image: { ...watermark.image, assetId: 'project-asset:new-logo' },
  });
  expect(restored.workspace.history[0]?.after).toHaveProperty(
    'watermark.image.assetId',
    'project-asset:new-logo'
  );
  expect(JSON.parse(restored.workspace.advanced.recoveryV1!)).toHaveProperty(
    'watermark.image.assetId',
    'project-asset:new-logo'
  );
  expect(restored.workspace.cursor).toBe(0);
  const workspaces = { put: vi.fn() },
    drafts = { put: vi.fn(), delete: vi.fn() };
  await putVideoReviewRestore({ review: restored, workspaces, drafts });
  expect(workspaces.put).toHaveBeenCalledWith({
    ...withReviewWorkspaceUsage(restored.workspace),
    generation: expect.any(String),
  });
});

it('backs up and restores scene variants under none including history and recovery with new identities', async () => {
  const { createNeutralPresentationSettings } =
    await import('../../../features/video/review/advanced/presentation');
  const presentation = createNeutralPresentationSettings();
  const framing = { fit: 'contain' as const, fillColor: '#000000ff', crop: { panX: 0, panY: 0 } };
  presentation.intro = {
    mode: 'none',
    image: { ...framing, assetId: 'project-asset:still', width: 20, height: 10, duration: 3 },
    video: {
      ...framing,
      assetId: 'project-asset:clip',
      source: { width: 20, height: 10, duration: 5, size: 10, mimeType: 'video/webm' },
      trim: { start: 1, end: 4 },
      audio: { muted: true, gain: 0.5 },
    },
  };
  presentation.outro = { mode: 'none', image: presentation.intro.image! };
  const before = { ...createQuickEditAdvancedContent(), presentation };
  const stored: VideoWorkspace = {
    ...workspace,
    advanced: { ...workspace.advanced, presentation, recoveryV1: JSON.stringify({ presentation }) },
    history: [
      {
        id: 'scene',
        at: 1,
        target: 'advancedContent',
        before,
        after: { ...before, presentation: { ...presentation, color: '#ffffffff' } },
      },
    ],
    cursor: 0,
  };
  const exported = await readVideoReviewForBackup({
    db: snapshotDatabase(stored, undefined),
    aggregateId: stored.aggregateId,
    sourceAssetId: stored.sourceAssetId,
  });
  const portable = encodePortableReviewAssetRefs(exported!);
  expect(JSON.stringify(portable)).not.toContain('assetId');
  const parsed = parsePortableVideoReview(JSON.parse(JSON.stringify(portable)), stored.aggregateId);
  const restored = prepareVideoReviewRestore({
    review: parsed,
    sourceAggregateId: stored.aggregateId,
    targetAggregateId: 'recording:copy',
    sourceAssetId: 'new-source',
    assetIdMap: new Map([
      ['still', 'new-still'],
      ['clip', 'new-clip'],
    ]),
  });
  expect(collectReviewAssetReferences(restored.workspace)).toEqual(
    new Set(['project-asset:new-still', 'project-asset:new-clip'])
  );
  expect(restored.workspace.advanced.presentation?.intro.video).toMatchObject({
    assetId: 'project-asset:new-clip',
    trim: { start: 1, end: 4 },
    audio: { muted: true, gain: 0.5 },
  });
  expect(restored.workspace.history[0]?.after).toHaveProperty(
    'presentation.intro.image.assetId',
    'project-asset:new-still'
  );
  expect(JSON.parse(restored.workspace.advanced.recoveryV1!)).toHaveProperty(
    'presentation.intro.video.assetId',
    'project-asset:new-clip'
  );
});

it('roundtrips compact source gain and retained resources through portable backup and restore', async () => {
  const advanced = createQuickEditAdvancedState();
  advanced.audio.original.ranges = [{ id: 'manual', start: 0, end: 1, volume: 0.25 }];
  advanced.audio.music = [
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
  ];
  const stored: VideoWorkspace = {
    ...workspace,
    advanced,
    cursor: 1,
    history: [
      {
        id: 'gain',
        at: 2,
        target: 'sourceAudio',
        before: { muted: false, volume: 1 },
        after: { muted: true, volume: 0.5 },
      },
    ],
  };
  const exported = await readVideoReviewForBackup({
    db: snapshotDatabase(stored, undefined),
    aggregateId: stored.aggregateId,
    sourceAssetId: stored.sourceAssetId,
  });
  const portable = encodePortableReviewAssetRefs(exported!);
  const parsed = parsePortableVideoReview(JSON.parse(JSON.stringify(portable)), stored.aggregateId);
  const restored = prepareVideoReviewRestore({
    review: parsed,
    sourceAggregateId: stored.aggregateId,
    targetAggregateId: 'recording:copy',
    sourceAssetId: 'new-source',
    assetIdMap: new Map([['music', 'restored-music']]),
  });
  expect(restored.workspace.history).toEqual(stored.history);
  expect(restored.workspace.cursor).toBe(1);
  expect(collectReviewAssetReferences(restored.workspace)).toEqual(
    new Set(['project-asset:restored-music'])
  );
  const { history, cursor, source, advanced: baseline } = restored.workspace;
  const document = replayReviewHistory(
    history,
    cursor,
    source,
    reviewAdvancedContentBaseline(baseline)
  );
  expect(document.advancedContent.audio.original).toEqual({
    muted: true,
    volume: 0.5,
    ranges: advanced.audio.original.ranges,
  });
  expect(document.advancedContent.audio.music[0]?.assetId).toBe('project-asset:restored-music');
  expect(
    replayReviewHistory(history, 0, source, reviewAdvancedContentBaseline(baseline)).advancedContent
      .audio.original.muted
  ).toBe(false);
});

it.each([3, 4] as const)(
  'preserves format %s project name and independent Trash during physical backup and remapped publication',
  async (formatVersion) => {
    const input: VideoWorkspace = {
      ...workspace,
      formatVersion,
      ...(formatVersion === 4
        ? {
            baseline: {
              annotations: [],
              edits: [],
              canvasComments: [],
              advancedContent: reviewAdvancedContentBaseline(workspace.advanced),
            },
          }
        : {}),
      project: {
        name: 'Named retained edit',
        lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 2, trashedAt: 3 },
      },
    };
    const review = await readVideoReviewForBackup({
      aggregateId: input.aggregateId,
      sourceAssetId: input.sourceAssetId,
      db: snapshotDatabase(workspaceStorageHead(input, []), draft, workspaceStorageRows(input)),
    });
    expect(review?.workspace.project).toEqual(input.project);
    const restored = prepareVideoReviewRestore({
      review: review!,
      sourceAggregateId: input.aggregateId,
      targetAggregateId: 'recording:remapped',
      sourceAssetId: 'remapped-source',
    });
    const rows = { put: vi.fn() };
    await putVideoReviewRestore({
      review: restored,
      workspaces: rows,
      drafts: { put: vi.fn(), delete: vi.fn() },
    });
    expect(restored.workspace.project).toEqual(input.project);
    expect(restored.workspace.history).toEqual(input.history);
    expect(rows.put).toHaveBeenCalledWith(
      expect.objectContaining({ project: input.project, aggregateId: 'recording:remapped' })
    );
  }
);

it('admits the agreed backup snapshot and refuses a later writer, deletion or recreated identity', async () => {
  const expectedSnapshot = { workspace, draft };
  const read = (next: typeof workspace | undefined, nextDraft: typeof draft | undefined = draft) =>
    readVideoReviewForBackup({
      db: snapshotDatabase(next, nextDraft),
      aggregateId: workspace.aggregateId,
      sourceAssetId: workspace.sourceAssetId,
      expectedSnapshot,
    });
  await expect(read(workspace)).resolves.toMatchObject({ draft });
  await expect(read({ ...workspace, revision: workspace.revision + 1 })).rejects.toThrow('changed');
  await expect(read(workspace, { ...draft, revision: draft.revision + 1 })).rejects.toThrow(
    'changed'
  );
  await expect(read(undefined)).rejects.toThrow();
  await expect(read({ ...workspace, createdAt: workspace.createdAt + 1 })).rejects.toThrow(
    'changed'
  );
  await expect(read(workspace)).resolves.toMatchObject({ draft });
});

it('preserves recording-bound focus history across archived-source aliases and restored copies', async () => {
  const path: CursorFocusPath = {
    version: 1,
    smoothing: 0.5,
    sensitivity: 0.5,
    mode: 'follow',
    gapPolicy: 'hold',
    segments: [
      {
        id: 'focus',
        binding: { kind: 'recording-source', recordingId: 'original', sourceInstanceId: 'source' },
        start: 0,
        end: 2,
        keys: [{ id: 'manual', time: 0, x: 0.2, y: 0.4, anchor: 'manual', interpolation: 'hold' }],
      },
    ],
  };
  const advanced = { ...workspace.advanced, cursorFocusPath: path };
  const input: VideoWorkspace = { ...workspace, advanced };
  const portable = await readVideoReviewForBackup({
    aggregateId: input.aggregateId,
    sourceAssetId: input.sourceAssetId,
    db: snapshotDatabase(input, undefined),
  });
  if (!portable) throw new Error('Missing focus fixture');
  const archived = remapVideoReviewRecordingSource(portable, 'original', 'quick-project:archived');
  const restored = prepareVideoReviewRestore({
    review: archived,
    sourceAggregateId: input.aggregateId,
    targetAggregateId: 'recording:restored',
    sourceAssetId: 'restored-source',
    recordingIdMap: new Map([['quick-project:archived', 'restored']]),
  });
  expect(restored.workspace.advanced.cursorFocusPath?.segments[0]?.binding).toEqual({
    kind: 'recording-source',
    recordingId: 'restored',
    sourceInstanceId: 'source',
  });
  expect(restored.workspace.history).toEqual(input.history);
  expect(input.advanced.cursorFocusPath?.segments[0]?.binding).toMatchObject({
    recordingId: 'original',
  });
});

it('restores privacy, attached native text and phases through portable redo history', async () => {
  const title = applyReviewTextTemplate(
    createReviewAnnotationTextClip('title', 'Восстановлено', 2, 5, 0),
    reviewBuiltinTextTemplates.marker
  );
  title.entrance.preset = 'words';
  title.loop = { preset: 'sway', amount: 0.5, period: 2.2 };
  title.exit.preset = 'blur';
  title.attachment = 'content';
  title.transform.y = 0.63;
  const annotationEffects = {
    enabled: true,
    instances: [],
    textClips: [title],
    shapeClips: [createReviewPrivacy(1, 2, 1, 'cover'), createReviewPrivacy(2, 4, 2, 'blur')],
  };
  const before = reviewAdvancedContentBaseline(workspace.advanced);
  const input: VideoWorkspace = {
    ...workspace,
    history: [
      {
        id: 'add-title',
        at: 1,
        target: 'advancedContent',
        before,
        after: { ...before, annotationEffects },
      },
    ],
    cursor: 0,
  };
  const portable = await readVideoReviewForBackup({
    aggregateId: input.aggregateId,
    sourceAssetId: input.sourceAssetId,
    db: snapshotDatabase(workspaceStorageHead(input, []), undefined, workspaceStorageRows(input)),
  });
  if (!portable) throw new Error('Missing portable workspace');
  const restored = prepareVideoReviewRestore({
    review: portable,
    sourceAggregateId: input.aggregateId,
    targetAggregateId: 'recording:restored',
    sourceAssetId: 'restored-source',
  });
  const retained = restored.workspace;
  expect(retained.cursor).toBe(0);
  expect(
    replayReviewHistory(
      retained.history,
      1,
      retained.source,
      reviewAdvancedContentBaseline(retained.advanced)
    ).advancedContent.annotationEffects
  ).toEqual(annotationEffects);
});

it('retains, remaps, and strips asset references inside timelineDeleteBatch including redo suffix', async () => {
  const { stripReviewAssetReference } = await import('./strip-asset');
  const {
    assertPortableReviewAssetRefs,
    collectReviewAssetReferences,
    encodePortableReviewAssetRefs,
  } = await import('./asset-refs');
  const { applyReviewOperation, CANONICAL_REVIEW_EDIT_FLAGS, createReviewTimelineDeleteOperation } =
    await import('../../../features/video/review/document');
  const cut = {
    id: 'cut-br',
    kind: 'cut' as const,
    start: 1,
    end: 2,
    requestedStart: 1,
    requestedEnd: 2,
  };
  const musicClip = {
    id: 'music-br',
    assetId: 'project-asset:music-old',
    timelineStart: 3,
    sourceOffset: 0,
    duration: 1,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
  };
  const base = reviewAdvancedContentBaseline(workspace.advanced);
  const withMusic = {
    ...base,
    audio: { ...base.audio, music: [musicClip] },
  };
  const addMusic = {
    id: 'op-music',
    at: 1,
    target: 'advancedContent' as const,
    before: base,
    after: withMusic,
  };
  const addCut = {
    id: 'op-cut',
    at: 2,
    target: 'edit' as const,
    before: null,
    after: cut,
    ...CANONICAL_REVIEW_EDIT_FLAGS,
  };
  const docBefore = replayReviewHistory([addMusic, addCut], 2, workspace.source, base);
  const projected = applyReviewOperation(
    docBefore,
    { ...addCut, id: 'proj', before: cut, after: null },
    workspace.source
  );
  const mixedOp = {
    ...createReviewTimelineDeleteOperation({
      id: 'op-mixed',
      at: 3,
      edits: [cut],
      before: projected.advancedContent,
      after: {
        ...projected.advancedContent,
        audio: { ...projected.advancedContent.audio, music: [] },
      },
    })!,
    ...CANONICAL_REVIEW_EDIT_FLAGS,
  };
  const input: VideoWorkspace = {
    ...workspace,
    history: [addMusic, addCut, mixedOp],
    cursor: 2,
  };

  expect(collectReviewAssetReferences(input)).toContain('project-asset:music-old');
  const portable = await readVideoReviewForBackup({
    aggregateId: input.aggregateId,
    sourceAssetId: input.sourceAssetId,
    db: snapshotDatabase(workspaceStorageHead(input, []), undefined, workspaceStorageRows(input)),
  });
  expect(portable).toBeDefined();
  const encoded = encodePortableReviewAssetRefs(portable!);
  expect(() => assertPortableReviewAssetRefs(encoded.workspace)).not.toThrow();

  const restored = prepareVideoReviewRestore({
    review: portable!,
    sourceAggregateId: input.aggregateId,
    targetAggregateId: 'recording:restored',
    sourceAssetId: 'restored-source',
    assetIdMap: new Map([['music-old', 'music-new']]),
  });
  expect(collectReviewAssetReferences(restored.workspace)).toEqual(
    new Set(['project-asset:music-new'])
  );
  expect(restored.workspace.cursor).toBe(2);
  const redone = replayReviewHistory(
    restored.workspace.history,
    3,
    restored.workspace.source,
    reviewAdvancedContentBaseline(restored.workspace.advanced)
  );
  expect(redone.edits).toEqual([]);
  expect(redone.advancedContent.audio.music).toEqual([]);

  // Stripping the only removed asset downgrades timelineDeleteBatch to edit so replay stays valid.
  const stripped = stripReviewAssetReference(restored.workspace, 'project-asset:music-new', 10);
  expect(collectReviewAssetReferences(stripped).size).toBe(0);
  expect(stripped.history.map((op) => op.target)).toEqual(['edit', 'edit']);
  const strippedRedone = replayReviewHistory(
    stripped.history,
    stripped.history.length,
    stripped.source,
    reviewAdvancedContentBaseline(stripped.advanced)
  );
  expect(strippedRedone.edits).toEqual([]);
});

it('exports physical format 6 with ordinal -1 and draft as logical format 4 portable backup', async () => {
  const baseAdvanced = createQuickEditAdvancedState();
  const advanced = {
    ...baseAdvanced,
    ui: {
      ...baseAdvanced.ui,
      mode: 'advanced' as const,
      liveSeekEnabled: false,
      tracks: { actions: true, zoom: true, audio: true },
    },
    recoveryV1: JSON.stringify({ note: 'portable-ui' }),
  };
  const input: VideoWorkspace = {
    ...workspace,
    generation: 'local-f6-gen',
    sourceMediaId: 'media:original',
    formatVersion: 4,
    project: {
      name: 'Format 6 portable',
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 2, trashedAt: 3 },
    },
    baseline: {
      annotations: [{ id: 'base', text: 'Base note', anchor: { kind: 'point', time: 0.5 } }],
      edits: [],
      canvasComments: [],
      advancedContent: reviewAdvancedContentBaseline(advanced),
    },
    advanced,
    cursor: 1,
    history: [
      {
        id: 'op-applied',
        at: 1,
        target: 'annotation',
        before: null,
        after: { id: 'applied', text: 'Applied note', anchor: { kind: 'point', time: 1 } },
      },
      {
        id: 'op-redo',
        at: 2,
        target: 'annotation',
        before: null,
        after: { id: 'redo', text: 'Redo note', anchor: { kind: 'point', time: 1.5 } },
      },
    ],
  };
  const head = workspaceStorageHead(input, ['indexed:v1'], 0);
  const rows = workspaceStorageRows(input, 0);
  expect(head.formatVersion).toBe(7);
  expect(head.hasEffectSnapshotsRow).toBe(false);

  const exported = await readVideoReviewForBackup({
    aggregateId: input.aggregateId,
    sourceAssetId: input.sourceAssetId,
    db: snapshotDatabase(head, draft, rows),
  });
  expect(exported?.workspace.formatVersion).toBe(4);
  expect(exported?.workspace).not.toHaveProperty('sourceAssetId');
  expect(exported?.workspace).not.toHaveProperty('generation');
  expect(exported?.workspace).not.toHaveProperty('sourceMediaId');
  expect(exported?.workspace).not.toHaveProperty('historyLength');
  expect(exported?.workspace).not.toHaveProperty('historyStart');
  expect(exported?.workspace).not.toHaveProperty('hasEffectSnapshotsRow');
  expect(exported?.workspace).not.toHaveProperty('document');
  expect(exported?.workspace.project).toEqual(input.project);
  expect(exported?.workspace.baseline).toEqual(input.baseline);
  expect(exported?.workspace.advanced.ui).toEqual(advanced.ui);
  expect(exported?.workspace.cursor).toBe(1);
  expect(exported?.workspace.history).toEqual(input.history);
  expect(exported?.draft).toEqual(draft);

  const encoded = encodePortableReviewAssetRefs(exported!);
  const parsed = parsePortableVideoReview(JSON.parse(JSON.stringify(encoded)), input.aggregateId);
  const restored = prepareVideoReviewRestore({
    review: parsed,
    sourceAggregateId: input.aggregateId,
    targetAggregateId: 'recording:restored-f6',
    sourceAssetId: 'restored-local-f6',
  });
  expect(restored.workspace.formatVersion).toBe(4);
  expect(restored.workspace.project).toEqual(input.project);
  expect(restored.workspace.baseline).toEqual(input.baseline);
  expect(restored.workspace.advanced.ui).toEqual(advanced.ui);
  expect(restored.workspace.history).toEqual(input.history);
  expect(restored.workspace.cursor).toBe(1);
  expect(restored.draft).toEqual({ ...draft, aggregateId: 'recording:restored-f6' });

  const workspaces = { put: vi.fn() };
  const drafts = { put: vi.fn(), delete: vi.fn() };
  await putVideoReviewRestore({ review: restored, workspaces, drafts });
  expect(workspaces.put).toHaveBeenCalledWith(
    expect.objectContaining({
      aggregateId: 'recording:restored-f6',
      formatVersion: 4,
      project: input.project,
    })
  );
  expect(drafts.put).toHaveBeenCalledWith(restored.draft);

  // Corrupted physical format 6 missing ordinal -1 must refuse backup instead of dropping review.
  await expect(
    readVideoReviewForBackup({
      aggregateId: input.aggregateId,
      sourceAssetId: input.sourceAssetId,
      db: snapshotDatabase(
        head,
        draft,
        rows.filter((row) => row.ordinal !== -1)
      ),
    })
  ).rejects.toThrow('source');
});

it('imports format 4 portable review into physical format 6 without storageFormatVersion leakage', async () => {
  const { createReviewWorkspaceStoreFixture } = await import('./store.test-support');
  const { createVideoWorkspaceStore } = await import('./storage');
  const { WORKSPACE_CURRENT_DOCUMENT_ORDINAL, WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL } =
    await import('./storage-format');
  const advanced = createQuickEditAdvancedState();
  const input: VideoWorkspace = {
    ...workspace,
    formatVersion: 4,
    project: {
      name: 'Imported Format 7',
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 2 },
    },
    baseline: {
      annotations: [],
      edits: [],
      canvasComments: [],
      advancedContent: reviewAdvancedContentBaseline(advanced),
    },
    effectSnapshots: [],
    advanced,
    cursor: 0,
    history: [
      {
        id: 'redo-step',
        at: 2,
        target: 'annotation',
        before: null,
        after: { id: 'note-1', text: 'Retained redo', anchor: { kind: 'point', time: 1 } },
      },
    ],
  };
  const inputHead = workspaceStorageHead(input, []);
  const inputRows = workspaceStorageRows(input);
  const exported = await readVideoReviewForBackup({
    aggregateId: input.aggregateId,
    sourceAssetId: input.sourceAssetId,
    db: snapshotDatabase(inputHead, draft, inputRows),
  });
  expect(exported).not.toHaveProperty('storageFormatVersion');
  expect(exported?.workspace).not.toHaveProperty('storageFormatVersion');
  expect(exported?.workspace).not.toHaveProperty('hasEffectSnapshotsRow');
  expect(exported?.workspace.effectSnapshots).toEqual([]);
  expect(JSON.stringify(exported)).not.toContain('storageFormatVersion');

  // Missing ordinal -2 when hasEffectSnapshotsRow is true must block backup export.
  await expect(
    readVideoReviewForBackup({
      aggregateId: input.aggregateId,
      sourceAssetId: input.sourceAssetId,
      db: snapshotDatabase(
        inputHead,
        draft,
        inputRows.filter((row) => row.ordinal !== WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL)
      ),
    })
  ).rejects.toThrow('source');

  const parsed = parsePortableVideoReview(
    JSON.parse(JSON.stringify(encodePortableReviewAssetRefs(exported!))),
    input.aggregateId
  );
  const restored = prepareVideoReviewRestore({
    review: parsed,
    sourceAggregateId: input.aggregateId,
    targetAggregateId: 'recording:imported-f6',
    sourceAssetId: 'imported-local',
  });
  const fixture = createReviewWorkspaceStoreFixture(() => false);
  const tx = fixture.database.transaction(
    ['video_workspaces', 'video_workspace_history', 'video_workspace_drafts'],
    'readwrite'
  );
  await putVideoReviewRestore({
    review: restored,
    workspaces: createVideoWorkspaceStore(tx),
    drafts: tx.objectStore('video_workspace_drafts'),
  });
  await tx.done;
  const storedHead = fixture.rows.get('video_workspaces')!.get('recording:imported-f6');
  expect(storedHead).toMatchObject({
    formatVersion: 7,
    hasEffectSnapshotsRow: true,
    historyStart: 0,
    historyLength: 1,
  });
  expect(storedHead).not.toHaveProperty('storageFormatVersion');
  expect(
    fixture.rows
      .get('video_workspace_history')!
      .has(JSON.stringify(['recording:imported-f6', WORKSPACE_CURRENT_DOCUMENT_ORDINAL]))
  ).toBe(true);
  expect(
    fixture.rows
      .get('video_workspace_history')!
      .get(JSON.stringify(['recording:imported-f6', WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL]))
  ).toEqual({
    aggregateId: 'recording:imported-f6',
    ordinal: WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL,
    effectSnapshots: [],
  });
  expect(
    fixture.rows.get('video_workspace_history')!.get(JSON.stringify(['recording:imported-f6', 0]))
  ).not.toHaveProperty('effectSnapshots');
});

it('translates and rejects local composition image keys in the baseline and both history directions', () => {
  const initial = { background: { assetId: 'image' } };
  const points = [{ background: { rememberedImage: { assetId: 'previous' } } }];
  const composition = { initial, points };
  const change = { composition: { before: composition, after: composition } };
  const workspace = {
    advanced: {},
    baseline: { advancedContent: {}, sequence: { composition } },
    history: [{ target: 'sequence', change }],
  };
  const portable = encodePortableReviewAssetRefs({ workspace }).workspace;
  expect(JSON.stringify(portable)).not.toContain('"assetId"');
  expect(JSON.stringify(portable).match(/"assetRef"/g)).toHaveLength(6);
  assertPortableReviewAssetRefs(portable);
  expect(decodePortableReviewAssetRefs(portable)).toEqual(workspace);
  for (const part of [{ baseline: workspace.baseline }, { history: workspace.history }])
    expect(() => assertPortableReviewAssetRefs(part)).toThrow('local asset id');
});

it('restores a clip mask in the redo tail without rescaling its source coordinates', async () => {
  const native = sequenceBackupWorkspace(0);
  const original = native.baseline!.sequence!;
  const crop = { x: 0, y: 0, width: 1, height: 0.125 };
  const framing = { crop, scale: 0.75, offsetX: 0.125 };
  const { change } = planSequenceEdit(
    original,
    { kind: 'clip-framing', changes: [{ clipId: 'first', value: framing }] },
    () => crypto.randomUUID()
  )!;
  native.history = [{ target: 'sequence', action: 'clip-framing', change, id: 'header', at: 2 }];
  const portable = await readVideoReviewForBackup({
    aggregateId: native.aggregateId,
    sourceAssetId: native.sourceAssetId,
    db: snapshotDatabase(workspaceStorageHead(native, []), null, workspaceStorageRows(native)),
    expectedSnapshot: { workspace: native, draft: null },
  });
  const review = parsePortableVideoReview(
    encodePortableReviewAssetRefs(portable),
    native.aggregateId
  );
  const { workspace: restored } = prepareVideoReviewRestore({
    review,
    sourceAggregateId: native.aggregateId,
    targetAggregateId: 'recording:quick-project:copy',
    sourceAssetId: 'new-a',
    sequenceSources: new Map([
      [
        'recording:one',
        {
          mediaId: 'recording:copied',
          assetId: 'new-a',
          recordingId: 'copied',
          groupId: 'new-group',
        },
      ],
    ]),
  });
  expect(restored.cursor).toBe(0);
  const replay = (cursor: number) =>
    replayReviewHistory(restored.history, cursor, restored.source, restored.baseline).sequence!
      .tracks[0]!.clips[0]!.framing;
  expect(replay(0)).toBeUndefined();
  expect(replay(1)).toEqual(framing);
});
