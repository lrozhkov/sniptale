import { QUICK_EDIT_ADVANCED_SCHEMA_VERSION } from '../../../features/video/review/advanced/types';
import { expect, it } from 'vitest';
import {
  parsePortableVideoReview,
  prepareVideoReviewRestore,
  readVideoReviewForBackup,
} from './backup-restore';
import type { VideoWorkspace } from './contracts';
import { collectReviewAssetReferences, encodePortableReviewAssetRefs } from './asset-refs';
import { createQuickEditAdvancedState } from '../../../features/video/review/advanced/defaults';
import { createQuickEditWebcam } from '../../../features/video/review/advanced/webcam';
import {
  replayReviewHistory,
  reviewAdvancedContentBaseline,
} from '../../../features/video/review/document';
import {
  buildReviewCameraTimeMap,
  buildReviewTimeMap,
} from '../../../features/video/review/timeline';
import { resolveQuickEditEffectiveState } from '../../../features/video/review/advanced/effective';
import type { ReviewActionAudioSetting } from '../../../features/video/review/advanced/action-audio';
import { inspectVideoWorkspace } from './parser';
import { editReviewTextFragment } from '../../../features/video/review/text-document';
import { parseVideoWorkspaceTypingChange, prepareVideoWorkspaceTyping } from './typing';
import { workspace, snapshotDatabase } from './backup-restore.test-support';

it('restores a webcam Cut with anchored camera state in a retained redo operation', () => {
  const {
    sourceAssetId: _sourceAssetId,
    typing: _typing,
    sourceMediaId: _sourceMediaId,
    generation: _generation,
    ...portableWorkspace
  } = workspace;
  const source = { ...workspace.source, duration: 12 };
  const camera = createQuickEditWebcam('project-asset:camera', source, source);
  const advanced = {
    ...createQuickEditAdvancedState(),
    webcam: {
      ...camera,
      timeDomain: 'result' as const,
      positions: [
        {
          id: 'inside',
          time: 3,
          placement: camera.placement,
          transition: { type: 'ease-in-out' as const, duration: 1 },
        },
      ],
      hiddenRanges: [{ id: 'covered', start: 2.5, end: 4 }],
    },
  };
  const baseline = {
    annotations: [],
    edits: [],
    canvasComments: [],
    advancedContent: reviewAdvancedContentBaseline(advanced),
  };
  const cut = {
    id: 'cut-camera',
    at: 1,
    target: 'edit' as const,
    before: null,
    after: {
      id: 'cut',
      kind: 'cut' as const,
      start: 2,
      end: 5,
      requestedStart: 2,
      requestedEnd: 5,
    },
    preserveVisualAnchors: true as const,
    preserveWebcamAnchors: true as const,
  };
  const before = replayReviewHistory([cut], 1, source, baseline).advancedContent;
  expect(before.webcam?.positions[0]?.pointAnchor).toEqual({ sourceTime: 3 });
  const after = { ...before, webcam: { ...before.webcam!, mirrored: true } };
  const archive = encodePortableReviewAssetRefs({
    workspace: {
      ...portableWorkspace,
      formatVersion: 4,
      source,
      project: {
        name: 'Camera Cut',
        lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 2 },
      },
      advanced,
      baseline,
      history: [cut, { id: 'mirror-camera', at: 2, target: 'advancedContent', before, after }],
      cursor: 1,
    },
    draft: null,
  });
  const review = parsePortableVideoReview(structuredClone(archive), workspace.aggregateId);
  const restored = prepareVideoReviewRestore({
    review,
    sourceAggregateId: workspace.aggregateId,
    targetAggregateId: 'recording:restored-camera',
    sourceAssetId: 'restored-source',
    assetIdMap: new Map([['camera', 'restored-camera']]),
  });
  const admitted = inspectVideoWorkspace(restored.workspace);
  expect(admitted.document?.advancedContent.webcam).toEqual({
    ...before.webcam,
    assetId: 'project-asset:restored-camera',
  });
  expect(
    replayReviewHistory(restored.workspace.history, 2, source, restored.workspace.baseline)
      .advancedContent.webcam
  ).toEqual({ ...after.webcam, assetId: 'project-asset:restored-camera' });
});

it('refuses a portable camera whose anchors expand beyond the Gallery projection budget', () => {
  const {
    sourceAssetId: _sourceAssetId,
    typing: _typing,
    sourceMediaId: _sourceMediaId,
    generation: _generation,
    ...portableWorkspace
  } = workspace;
  const source = { ...workspace.source, duration: 600 };
  const camera = createQuickEditWebcam('project-asset:camera', source, source);
  const speedEdits = Array.from({ length: 540 }, (_, index) => ({
    id: `speed-${index}`,
    kind: 'speed' as const,
    start: (index + 0.25) / 16,
    end: (index + 0.75) / 16,
    requestedStart: (index + 0.25) / 16,
    requestedEnd: (index + 0.75) / 16,
    rate: 2 as const,
    audio: 'speed' as const,
  }));
  const positions = Array.from({ length: 500 }, (_, index) => ({
    id: `camera-${index}`,
    time: (index + 2) / 1024,
    pointAnchor: { sourceTime: (index + 2) / 1024 },
    placement: camera.placement,
    transition: { type: 'ease-in-out' as const, duration: 34 },
    transitionAnchor: [{ start: 0.25, end: 34.25, offset: 0, rate: 1 }],
    transitionPhaseDuration: 34,
  }));
  const makeArchive = (
    count: number,
    voiceoverSegments?: ReturnType<typeof buildReviewTimeMap>,
    clock: 'source' | 'anchored' = 'anchored'
  ) => {
    const defaults = createQuickEditAdvancedState();
    const advanced = {
      ...defaults,
      audio: voiceoverSegments ? { ...defaults.audio, voiceoverSegments } : defaults.audio,
      webcam:
        clock === 'source'
          ? {
              ...camera,
              positions: positions.slice(0, count).map(({ id, placement }, index) => ({
                id,
                placement,
                time: index + 1,
                transition: { type: 'ease-in-out' as const, duration: 0.25 },
              })),
            }
          : { ...camera, timeDomain: 'result' as const, positions: positions.slice(0, count) },
    };
    return encodePortableReviewAssetRefs({
      workspace: {
        ...portableWorkspace,
        source,
        formatVersion: 4,
        project: {
          name: 'Camera proof',
          lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 2 },
        },
        advanced,
        baseline: {
          annotations: [],
          edits:
            clock === 'source'
              ? [
                  ...speedEdits,
                  {
                    id: 'legacy-hold',
                    kind: 'freeze' as const,
                    start: 550,
                    end: 550,
                    requestedStart: 550,
                    requestedEnd: 550,
                    duration: 1,
                    frameTime: 549.96,
                    frameDuration: 0.04,
                  },
                ]
              : speedEdits,
          canvasComments: [],
          advancedContent: reviewAdvancedContentBaseline(advanced),
        },
        history: [],
        cursor: 0,
      },
      draft: null,
    });
  };
  expect(
    parsePortableVideoReview(makeArchive(1), workspace.aggregateId).workspace.baseline
      ?.advancedContent.webcam?.positions
  ).toHaveLength(1);
  expect(() => parsePortableVideoReview(makeArchive(500), workspace.aggregateId)).toThrow(
    'invalid'
  );
  const staleClock = buildReviewTimeMap(source.duration, []);
  const stale = parsePortableVideoReview(makeArchive(1, staleClock), workspace.aggregateId);
  expect(stale.workspace.baseline?.edits).toHaveLength(speedEdits.length);
  expect(stale.workspace.baseline?.advancedContent.audio.voiceoverSegments).toEqual(staleClock);
  const ordinary = parsePortableVideoReview(
    makeArchive(500, undefined, 'source'),
    workspace.aggregateId
  );
  const document = ordinary.workspace.baseline!;
  const state = {
    ...ordinary.workspace.advanced,
    ...document.advancedContent,
    ui: { ...ordinary.workspace.advanced.ui, mode: 'advanced' as const },
    cameraTimeline: buildReviewCameraTimeMap(source.duration, document.edits),
  };
  state.ui.tracks = { ...state.ui.tracks, webcam: true };
  expect(resolveQuickEditEffectiveState(state).webcam?.positions).toHaveLength(500);
});

it('exports authored typing history without receipts and refuses portable markers', async () => {
  const advanced = createQuickEditAdvancedState();
  advanced.text = {
    version: 1,
    fragments: [
      {
        id: 'field',
        start: 0,
        end: 1,
        text: 'Before',
        originalText: 'Before',
        revision: 0,
        timingRevision: 0,
        timeDomain: 'result',
        alignment: 'manual',
        showInVideo: false,
      },
    ],
  };
  const admitted = inspectVideoWorkspace({ ...workspace, advanced });
  if (!admitted.workspace || !admitted.document?.advancedContent.text)
    throw new Error('Invalid typed backup fixture');
  const changed = editReviewTextFragment(admitted.document.advancedContent.text, 'field', {
    text: 'After',
  });
  if (!changed.ok) throw new Error('Invalid fixture field');
  const change = parseVideoWorkspaceTypingChange({
    actionId: crypto.randomUUID(),
    writeId: crypto.randomUUID(),
    target: { kind: 'text', fragmentId: 'field', field: 'text' },
    continuation: false,
    at: 4,
    before: admitted.document.advancedContent,
    after: { ...admitted.document.advancedContent, text: changed.document },
  });
  if (!change) throw new Error('Invalid typed capture');
  const typed = prepareVideoWorkspaceTyping(admitted.workspace, admitted.document, change);
  const exported = await readVideoReviewForBackup({
    db: snapshotDatabase(typed, undefined),
    aggregateId: typed.aggregateId,
    sourceAssetId: typed.sourceAssetId,
  });
  expect(exported?.workspace).not.toHaveProperty('typing');
  expect(exported?.workspace.history).toEqual(typed.history);
  const parsed = parsePortableVideoReview(
    encodePortableReviewAssetRefs(exported!),
    typed.aggregateId
  );
  const restored = prepareVideoReviewRestore({
    review: parsed,
    sourceAggregateId: typed.aggregateId,
    targetAggregateId: 'recording:restored',
    sourceAssetId: 'new-object',
  });
  expect(restored.workspace).not.toHaveProperty('typing');
  expect(
    inspectVideoWorkspace(restored.workspace).document?.advancedContent.text?.fragments[0]?.text
  ).toBe('After');
  expect(() =>
    parsePortableVideoReview(
      { ...parsed, workspace: { ...parsed.workspace, typing: typed.typing } },
      typed.aggregateId
    )
  ).toThrow('invalid');
});

it('preserves typed action sound identities in baseline, Undo and dormant Redo without asset remapping', async () => {
  const advanced = createQuickEditAdvancedState();
  const baseline: ReviewActionAudioSetting[] = [
    {
      ref: { kind: 'action', id: 'same' },
      presetId: 'mouse-classic-v1',
      enabled: true,
      volume: 0.35,
      offset: -0.2,
    },
    {
      ref: { kind: 'signal', id: 'same' },
      presetId: 'typing-natural-v1',
      enabled: false,
      volume: 0.7,
      offset: 0.3,
    },
  ];
  advanced.actionAudio = baseline;
  const before = reviewAdvancedContentBaseline(advanced);
  const after = {
    ...before,
    actionAudio: [
      baseline[0]!,
      {
        ref: { kind: 'action' as const, id: 'unresolved' },
        presetId: 'keyboard-v1' as const,
        enabled: false,
        volume: 0.5,
        offset: 0,
      },
      baseline[1]!,
    ],
  };
  const stored: VideoWorkspace = {
    ...workspace,
    advanced,
    cursor: 0,
    history: [{ id: 'sound-op', at: 2, target: 'advancedContent', before, after }],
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
    targetAggregateId: 'recording:cloned',
    sourceAssetId: 'cloned-object',
    assetIdMap: new Map([['same', 'replaced']]),
  });
  expect(restored.workspace.advanced.actionAudio).toEqual(baseline);
  expect(restored.workspace.history).toMatchObject(stored.history);
  expect(collectReviewAssetReferences(restored.workspace)).toEqual(new Set());
  for (const cursor of [0, 1]) {
    expect(
      replayReviewHistory(
        restored.workspace.history,
        cursor,
        restored.workspace.source,
        reviewAdvancedContentBaseline(restored.workspace.advanced)
      ).advancedContent.actionAudio
    ).toEqual(cursor === 0 ? baseline : after.actionAudio);
  }
});

it('restores mixed text provenance and source mutes while remapping only immutable assets', async () => {
  const advanced = createQuickEditAdvancedState();
  advanced.text = {
    version: 1,
    fragments: [
      {
        id: 'rewritten',
        text: 'New script',
        originalText: 'Old phrases',
        start: 0,
        end: 1,
        timeDomain: 'result',
        revision: 0,
        timingRevision: 0,
        alignment: 'manual',
        showInVideo: false,
        derivedFrom: ['first', 'second'],
        origins: [
          { kind: 'original', start: 0, end: 1, words: [{ text: 'Old', start: 0, end: 1 }] },
          { kind: 'voiceover', clipId: 'take', start: 0, end: 1 },
        ],
      },
    ],
  };
  advanced.audio.voiceoverSegments = buildReviewTimeMap(workspace.source.duration, []);
  advanced.audio.voiceover = [
    {
      id: 'take',
      assetId: 'project-asset:voice',
      timelineStart: 0,
      duration: 1,
      sourceOffset: 0,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
    },
  ];
  advanced.audio.original.mutes = [
    { id: 'binding', kind: 'take', clipId: 'take' },
    { id: 'detached', kind: 'range', start: 0.5, end: 1.5, volume: 0.25 },
  ];
  const stored = { ...workspace, advanced, history: [], cursor: 0 };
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
    assetIdMap: new Map([['voice', 'new-voice']]),
  });
  expect(restored.workspace.advanced.audio.original.mutes).toEqual(advanced.audio.original.mutes);
  expect(restored.workspace.advanced.text).toEqual(advanced.text);
  expect(restored.workspace.advanced.audio.voiceover[0]).toMatchObject({
    id: 'take',
    assetId: 'project-asset:new-voice',
  });
  expect(collectReviewAssetReferences(restored.workspace)).toEqual(
    new Set(['project-asset:new-voice'])
  );
});

it('preserves cursorAppearance and motion inherit in baseline, Undo, dormant Redo on backup/restore', async () => {
  const advanced = createQuickEditAdvancedState();
  const baselineAppearance = {
    mode: 'fixed' as const,
    set: 'apple' as const,
    shape: 'pointer' as const,
    size: 54,
    color: '#112233',
    outline: '#ffffff',
    shadow: true,
  };
  const baselineMotions = [
    {
      id: 'cursor-1',
      start: 1,
      end: 4,
      timeDomain: 'result' as const,
      enabled: true,
      shape: 'arrow' as const,
      size: 48,
      color: '#000000',
      outline: '#ffffff',
      shadow: true,
      easing: 'smooth' as const,
      points: [
        { id: 'p0', at: 0, x: 0.2, y: 0.3, easing: 'linear' as const },
        { id: 'p1', at: 1, x: 0.8, y: 0.7 },
      ],
      inherit: { appearance: true as const },
    },
  ];
  advanced.cursorAppearance = baselineAppearance;
  advanced.cursorMotions = baselineMotions;
  const before = reviewAdvancedContentBaseline(advanced);
  const after = {
    ...before,
    cursorAppearance: { ...baselineAppearance, mode: 'dynamic' as const, shadow: false },
    cursorMotions: [
      {
        ...baselineMotions[0]!,
        inherit: { appearance: true as const, path: true as const },
      },
    ],
  };
  const stored: VideoWorkspace = {
    ...workspace,
    advanced,
    cursor: 0,
    history: [{ id: 'cursor-op', at: 2, target: 'advancedContent', before, after }],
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
    targetAggregateId: 'recording:cloned-cursor',
    sourceAssetId: 'cloned-cursor-object',
  });
  expect(restored.workspace.advanced.cursorAppearance).toEqual(baselineAppearance);
  expect(restored.workspace.advanced.cursorMotions).toEqual(baselineMotions);
  expect(collectReviewAssetReferences(restored.workspace)).toEqual(new Set());
  for (const cursor of [0, 1]) {
    const replayed = replayReviewHistory(
      restored.workspace.history,
      cursor,
      restored.workspace.source,
      reviewAdvancedContentBaseline(restored.workspace.advanced)
    ).advancedContent;
    expect(replayed.cursorAppearance).toEqual(
      cursor === 0 ? baselineAppearance : after.cursorAppearance
    );
    expect(replayed.cursorMotions).toEqual(cursor === 0 ? baselineMotions : after.cursorMotions);
  }
  expect(() =>
    parsePortableVideoReview(
      {
        ...parsed,
        workspace: {
          ...parsed.workspace,
          advanced: { ...parsed.workspace.advanced, schemaVersion: 41 },
        },
      },
      stored.aggregateId
    )
  ).toThrow('invalid');
});

it('restores portable v41 workspace with mixed anchored and overlapping unanchored cursor motions', () => {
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
  const baseAdvanced = createQuickEditAdvancedState();
  const v41Before = {
    ...reviewAdvancedContentBaseline(baseAdvanced),
    schemaVersion: 41,
    cursorMotionEnabled: true,
    cursorMotions: mixed,
  };
  const v41After = {
    ...v41Before,
    cursorMotions: [mixed[0], mixed[1], { ...mixed[2], shape: 'grab' as const }],
  };
  const {
    sourceAssetId: _sourceAssetId,
    typing: _typing,
    sourceMediaId: _sourceMediaId,
    generation: _generation,
    ...portableWorkspace
  } = workspace;
  const portablePayload = {
    workspace: {
      ...portableWorkspace,
      advanced: {
        ...baseAdvanced,
        schemaVersion: 41,
        cursorMotionEnabled: true,
        cursorMotions: mixed,
      },
      cursor: 0,
      history: [
        {
          id: 'v41-mixed-op',
          at: 2,
          target: 'advancedContent',
          before: v41Before,
          after: v41After,
        },
      ],
    },
    draft: null,
  };
  const parsed = parsePortableVideoReview(
    JSON.parse(JSON.stringify(portablePayload)),
    workspace.aggregateId
  );
  const restored = prepareVideoReviewRestore({
    review: parsed,
    sourceAggregateId: workspace.aggregateId,
    targetAggregateId: 'recording:cloned-v41-mixed',
    sourceAssetId: 'cloned-v41-mixed-object',
  });
  expect(restored.workspace.advanced.cursorMotions).toEqual(mixed);
  for (const cursor of [0, 1]) {
    const replayed = replayReviewHistory(
      restored.workspace.history,
      cursor,
      restored.workspace.source,
      reviewAdvancedContentBaseline(restored.workspace.advanced)
    ).advancedContent;
    expect(replayed.cursorMotions).toEqual(cursor === 0 ? mixed : v41After.cursorMotions);
  }
});

it('round-trips v43 annotation text anchors, admits v42 workspaces, and rejects bad versions', async () => {
  const { createReviewAnnotationTextClip } =
    await import('../../../features/video/review/annotation-effects/text-animation');
  const advanced = createQuickEditAdvancedState();
  const baseContent = reviewAdvancedContentBaseline(advanced);
  const unanchoredClip = createReviewAnnotationTextClip('t1', 'Title', 4, 7, 0);
  const anchoredClip = {
    ...unanchoredClip,
    visualAnchor: [{ start: 4, end: 7, offset: 0, rate: 1 }],
  };
  const cut = {
    id: 'cut-1',
    kind: 'cut' as const,
    start: 1,
    end: 2,
    requestedStart: 1,
    requestedEnd: 2,
  };
  const withAnchored = {
    ...baseContent,
    annotationEffects: { enabled: true, instances: [], textClips: [anchoredClip] },
  };
  const stored: VideoWorkspace = {
    ...workspace,
    advanced,
    cursor: 1,
    history: [
      { id: 'op0', at: 1, target: 'advancedContent', before: baseContent, after: withAnchored },
      {
        id: 'op1',
        at: 2,
        target: 'edit',
        before: null,
        after: cut,
        preserveFocusAnchors: true,
        preserveUnderCuts: true,
        preserveVisualAnchors: true,
        preserveAnnotationTextAnchors: true,
        preserveVoiceoverAnchors: true,
        preserveTextAnchors: true,
        preserveResultText: true,
        normalizeVoiceoverTempo: true,
      },
    ],
  };

  const exported = await readVideoReviewForBackup({
    db: snapshotDatabase(stored, undefined),
    aggregateId: stored.aggregateId,
    sourceAssetId: stored.sourceAssetId,
  });
  expect(exported?.workspace.advanced.schemaVersion).toBe(QUICK_EDIT_ADVANCED_SCHEMA_VERSION);
  const portable = encodePortableReviewAssetRefs(exported!);
  const parsed = parsePortableVideoReview(JSON.parse(JSON.stringify(portable)), stored.aggregateId);
  const restored = prepareVideoReviewRestore({
    review: parsed,
    sourceAggregateId: stored.aggregateId,
    targetAggregateId: 'recording:cloned-text-anchor',
    sourceAssetId: 'cloned-text-anchor-object',
  });
  expect(restored.workspace.advanced.schemaVersion).toBe(QUICK_EDIT_ADVANCED_SCHEMA_VERSION);
  expect(restored.workspace.cursor).toBe(1);
  expect(collectReviewAssetReferences(restored.workspace)).toEqual(new Set());
  for (const cursor of [0, 1, 2]) {
    const replayed = replayReviewHistory(
      restored.workspace.history,
      cursor,
      restored.workspace.source,
      reviewAdvancedContentBaseline(restored.workspace.advanced)
    );
    const clip = replayed.advancedContent.annotationEffects?.textClips?.[0];
    if (cursor === 0) expect(clip).toBeUndefined();
    else if (cursor === 1) expect(clip).toEqual(anchoredClip);
    else {
      expect(replayed.edits).toEqual([cut]);
      expect(clip).toMatchObject({ id: 't1', visualAnchor: anchoredClip.visualAnchor });
    }
  }

  // Reject downgraded v42 payloads carrying visualAnchor or preserveAnnotationTextAnchors (even without textClips).
  expect(() =>
    parsePortableVideoReview(
      {
        ...parsed,
        workspace: {
          ...parsed.workspace,
          advanced: { ...parsed.workspace.advanced, schemaVersion: 42 },
        },
      },
      stored.aggregateId
    )
  ).toThrow('invalid');
  const cutOnlyFlagWorkspace = {
    ...parsed.workspace,
    cursor: 1,
    history: [
      {
        id: 'cut-only-flag',
        at: 2,
        target: 'edit' as const,
        before: null,
        after: cut,
        preserveVisualAnchors: true as const,
        preserveAnnotationTextAnchors: true as const,
      },
    ],
  };
  expect(
    parsePortableVideoReview({ ...parsed, workspace: cutOnlyFlagWorkspace }, stored.aggregateId)
      .workspace.history[0]
  ).toMatchObject({
    id: 'cut-only-flag',
    preserveVisualAnchors: true,
    preserveAnnotationTextAnchors: true,
  });
  expect(() =>
    parsePortableVideoReview(
      {
        ...parsed,
        workspace: {
          ...cutOnlyFlagWorkspace,
          advanced: { ...cutOnlyFlagWorkspace.advanced, schemaVersion: 42 },
        },
      },
      stored.aggregateId
    )
  ).toThrow('invalid');
  // A future schema is rejected before staging or mutation.
  expect(() =>
    parsePortableVideoReview(
      {
        ...parsed,
        workspace: {
          ...parsed.workspace,
          advanced: {
            ...parsed.workspace.advanced,
            schemaVersion: QUICK_EDIT_ADVANCED_SCHEMA_VERSION + 1,
          },
        },
      },
      stored.aggregateId
    )
  ).toThrow('invalid');

  // Admit valid pre-flag portable v42 workspace with unanchored textClip and legacy Cut (including redo).
  const {
    sourceAssetId: _sourceAssetId,
    typing: _typing,
    sourceMediaId: _sourceMediaId,
    generation: _generation,
    ...portableWorkspace
  } = workspace;
  const v42Base = { ...baseContent, schemaVersion: 42 };
  const v42WithClip = {
    ...v42Base,
    annotationEffects: { enabled: true, instances: [], textClips: [unanchoredClip] },
  };
  const parsedV42 = parsePortableVideoReview(
    JSON.parse(
      JSON.stringify({
        workspace: {
          ...portableWorkspace,
          advanced: { ...advanced, schemaVersion: 42 },
          cursor: 1,
          history: [
            {
              id: 'v42-op0',
              at: 1,
              target: 'advancedContent',
              before: v42Base,
              after: v42WithClip,
            },
            { id: 'v42-op1', at: 2, target: 'edit', before: null, after: cut },
          ],
        },
        draft: null,
      })
    ),
    workspace.aggregateId
  );
  const restoredV42 = prepareVideoReviewRestore({
    review: parsedV42,
    sourceAggregateId: workspace.aggregateId,
    targetAggregateId: 'recording:cloned-v42-text',
    sourceAssetId: 'cloned-v42-text-object',
  });
  expect(restoredV42.workspace.advanced.schemaVersion).toBe(QUICK_EDIT_ADVANCED_SCHEMA_VERSION);
  const replayedV42 = replayReviewHistory(
    restoredV42.workspace.history,
    2,
    restoredV42.workspace.source,
    reviewAdvancedContentBaseline(restoredV42.workspace.advanced)
  ).advancedContent.annotationEffects?.textClips?.[0];
  expect(replayedV42).toEqual(unanchoredClip);
  expect(replayedV42 && 'visualAnchor' in replayedV42).toBe(false);
});

it('rejects crafted v43 portable backups with non-canonical text anchors or excess spans', async () => {
  const { createReviewAnnotationTextClip } =
    await import('../../../features/video/review/annotation-effects/text-animation');
  const advanced = createQuickEditAdvancedState();
  const baseContent = reviewAdvancedContentBaseline(advanced);
  const {
    sourceAssetId: _sourceAssetId,
    typing: _typing,
    sourceMediaId: _sourceMediaId,
    generation: _generation,
    ...portableWorkspace
  } = workspace;

  const overlappingClip = {
    ...createReviewAnnotationTextClip('dup', '', 0, 4, 0),
    enabled: false,
    visualAnchor: [
      { start: 0, end: 2, offset: 0, rate: 1 },
      { start: 0, end: 2, offset: 2, rate: 1 },
    ],
  };
  expect(() =>
    parsePortableVideoReview(
      JSON.parse(
        JSON.stringify({
          workspace: {
            ...portableWorkspace,
            advanced: {
              ...advanced,
              annotationEffects: { enabled: true, instances: [], textClips: [overlappingClip] },
            },
            cursor: 0,
            history: [],
          },
          draft: null,
        })
      ),
      workspace.aggregateId
    )
  ).toThrow('invalid');

  // Redo operation carrying excess aggregate text anchor spans (5 * 4096 > 16,384) is refused at import.
  const chunk = Array.from({ length: 4096 }, (_, i) => ({
    start: i * 0.001,
    end: (i + 1) * 0.001,
    offset: i * 0.001,
    rate: 1,
  }));
  const fiveDisabled = Array.from({ length: 5 }, (_, i) => ({
    ...createReviewAnnotationTextClip(`d-${i}`, '', 0, 5, i),
    enabled: false,
    visualAnchor: chunk,
  }));
  expect(() =>
    parsePortableVideoReview(
      JSON.parse(
        JSON.stringify({
          workspace: {
            ...portableWorkspace,
            advanced,
            cursor: 0,
            history: [
              {
                id: 'redo-over-spans',
                at: 1,
                target: 'advancedContent',
                before: baseContent,
                after: {
                  ...baseContent,
                  annotationEffects: { enabled: true, instances: [], textClips: fiveDisabled },
                },
              },
            ],
          },
          draft: null,
        })
      ),
      workspace.aggregateId
    )
  ).toThrow('invalid');
});

it('rejects portable v43 cut replay generating zero-width text anchors and admits valid common path', async () => {
  const { createReviewAnnotationTextClip } =
    await import('../../../features/video/review/annotation-effects/text-animation');
  const {
    sourceAssetId: _sourceAssetId,
    typing: _typing,
    sourceMediaId: _sourceMediaId,
    generation: _generation,
    ...portableWorkspace
  } = workspace;
  const project = {
    name: 'Portable anchor guard',
    lifecycle: { storageClass: 'library' as const, savedAt: 1, updatedAt: 2 },
  };
  const priorCut = {
    id: 'cut-prior',
    kind: 'cut' as const,
    start: 0,
    end: 9,
    requestedStart: 0,
    requestedEnd: 9,
  };
  const nextCut = {
    id: 'cut-next',
    kind: 'cut' as const,
    start: 9,
    end: 9.25,
    requestedStart: 9,
    requestedEnd: 9.25,
  };
  const makePortable = (start: number, end: number) => {
    const clip = createReviewAnnotationTextClip('title', 'Title', start, end, 0);
    const advanced = {
      ...createQuickEditAdvancedState(),
      annotationEffects: { enabled: true, instances: [], textClips: [clip] },
    };
    return JSON.parse(
      JSON.stringify({
        workspace: {
          ...portableWorkspace,
          formatVersion: 4,
          project,
          source: { ...workspace.source, duration: 10 },
          advanced,
          baseline: {
            annotations: [],
            edits: [priorCut],
            canvasComments: [],
            advancedContent: reviewAdvancedContentBaseline(advanced),
          },
          cursor: 1,
          history: [
            {
              id: 'op-cut-anchor',
              at: 2,
              target: 'edit',
              before: null,
              after: nextCut,
              preserveVisualAnchors: true,
              preserveAnnotationTextAnchors: true,
            },
          ],
        },
        draft: null,
      })
    );
  };

  expect(() =>
    parsePortableVideoReview(makePortable(0.5, 0.5000000000000001), workspace.aggregateId)
  ).toThrow('invalid');

  const parsed = parsePortableVideoReview(makePortable(0.25, 0.75), workspace.aggregateId);
  const replayed = replayReviewHistory(
    parsed.workspace.history,
    parsed.workspace.cursor,
    parsed.workspace.source,
    parsed.workspace.baseline
  );
  expect(replayed.advancedContent.annotationEffects?.textClips?.[0]?.visualAnchor).toEqual([
    { start: 9.25, end: 9.75, offset: 0, rate: 1 },
  ]);
});

it('round-trips portable v44 preserveAudioAnchors history and refuses raw v43 flagged input', () => {
  const {
    sourceAssetId: _sourceAssetId,
    typing: _typing,
    sourceMediaId: _sourceMediaId,
    generation: _generation,
    ...portableWorkspace
  } = workspace;
  const project = {
    name: 'Portable audio anchor guard',
    lifecycle: { storageClass: 'library' as const, savedAt: 1, updatedAt: 2 },
  };
  const clip = {
    id: 'music-in',
    assetId: 'project-asset:music-in',
    timelineStart: 2.5,
    sourceOffset: 0,
    duration: 1.2,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
    timeDomain: 'result' as const,
  };
  const advanced = createQuickEditAdvancedState();
  advanced.audio.music = [clip];
  const cutOp = {
    id: 'op-v44-audio-cut',
    at: 2,
    target: 'edit' as const,
    before: null,
    after: {
      id: 'cut-1',
      kind: 'cut' as const,
      start: 2,
      end: 5,
      requestedStart: 2,
      requestedEnd: 5,
    },
    preserveVoiceoverAnchors: true as const,
    preserveAudioAnchors: true as const,
  };
  const payload = (schemaVersion: 43 | 44) =>
    JSON.parse(
      JSON.stringify(
        encodePortableReviewAssetRefs({
          workspace: {
            ...portableWorkspace,
            formatVersion: 4,
            project,
            source: { ...workspace.source, duration: 10 },
            advanced: { ...advanced, schemaVersion },
            baseline: {
              annotations: [],
              edits: [],
              canvasComments: [],
              advancedContent: { ...reviewAdvancedContentBaseline(advanced), schemaVersion },
            },
            cursor: 1,
            history: [cutOp],
          },
          draft: null,
        })
      )
    );

  const parsed = parsePortableVideoReview(payload(44), workspace.aggregateId);
  const restored = prepareVideoReviewRestore({
    review: parsed,
    sourceAggregateId: workspace.aggregateId,
    targetAggregateId: 'recording:cloned-v44-audio',
    sourceAssetId: 'cloned-v44-audio-object',
    assetIdMap: new Map([['music-in', 'new-music-in']]),
  });
  expect(restored.workspace.advanced.schemaVersion).toBe(QUICK_EDIT_ADVANCED_SCHEMA_VERSION);
  expect(collectReviewAssetReferences(restored.workspace)).toEqual(
    new Set(['project-asset:new-music-in'])
  );
  const replayed = replayReviewHistory(
    restored.workspace.history,
    1,
    restored.workspace.source,
    restored.workspace.baseline
  );
  expect(replayed.advancedContent.audio.music).toEqual([
    expect.objectContaining({
      id: 'music-in',
      assetId: 'project-asset:new-music-in',
      timelineStart: 2.5,
      duration: 1.2,
      sourceAnchor: [{ start: 2.5, end: 3.7, offset: 0, duration: 1.2 }],
    }),
  ]);

  // Old v43 portable payload carrying preserveAudioAnchors is refused before mutation.
  expect(() => parsePortableVideoReview(payload(43), workspace.aggregateId)).toThrow('invalid');
});

it('rejects portable redo Cut over audio anchor budget and gates portable sourceAnchor rate on v44', async () => {
  const { buildReviewTimeMap } = await import('../../../features/video/review/timeline');
  const {
    sourceAssetId: _sourceAssetId,
    typing: _typing,
    sourceMediaId: _sourceMediaId,
    generation: _generation,
    ...portableWorkspace
  } = workspace;
  const project = {
    name: 'Portable audio budget & rate gate',
    lifecycle: { storageClass: 'library' as const, savedAt: 1, updatedAt: 2 },
  };
  // 1. Over-budget redo Cut in portable payload is refused before restore.
  const speeds = Array.from({ length: 85 }, (_, index) => ({
    id: `spd-${index}`,
    kind: 'speed' as const,
    start: index * 2 + 1,
    end: index * 2 + 2,
    requestedStart: index * 2 + 1,
    requestedEnd: index * 2 + 2,
    rate: 2 as const,
    audio: 'speed' as const,
  }));
  const manyClips = Array.from({ length: 100 }, (_, index) => ({
    id: `m-${index}`,
    assetId: `project-asset:m-${index}`,
    timelineStart: 0,
    sourceOffset: 0,
    duration: 150,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
    timeDomain: 'result' as const,
  }));
  const overAdvanced = createQuickEditAdvancedState();
  overAdvanced.audio.music = manyClips;
  const overPayload = JSON.parse(
    JSON.stringify(
      encodePortableReviewAssetRefs({
        workspace: {
          ...portableWorkspace,
          formatVersion: 4,
          project,
          source: { ...workspace.source, duration: 200 },
          advanced: overAdvanced,
          baseline: {
            annotations: [],
            edits: speeds,
            canvasComments: [],
            advancedContent: reviewAdvancedContentBaseline(overAdvanced),
          },
          cursor: 0,
          history: [
            {
              id: 'redo-over-budget',
              at: 2,
              target: 'edit' as const,
              before: null,
              after: {
                id: 'cut-tail',
                kind: 'cut' as const,
                start: 198,
                end: 199,
                requestedStart: 198,
                requestedEnd: 199,
              },
              preserveVoiceoverAnchors: true as const,
              preserveAudioAnchors: true as const,
            },
          ],
        },
        draft: null,
      })
    )
  );
  expect(() => parsePortableVideoReview(overPayload, workspace.aggregateId)).toThrow('invalid');

  // 2. sourceAnchor[].rate is rejected under raw v43 portable payload and round-trips under v44.
  const segments = buildReviewTimeMap(10, [
    {
      id: 'spd-2x',
      kind: 'speed',
      start: 2,
      end: 6,
      requestedStart: 2,
      requestedEnd: 6,
      rate: 2,
      audio: 'speed',
    },
    { id: 'cut-1', kind: 'cut', start: 2, end: 3, requestedStart: 2, requestedEnd: 3 },
  ]);
  const ratedClip = {
    id: 'm-rated',
    assetId: 'project-asset:m-rated',
    timelineStart: 2,
    sourceOffset: 0,
    duration: 2,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
    sourceAnchor: [
      { start: 2, end: 3, offset: 0, duration: 0.5, rate: 2 },
      { start: 3, end: 6, offset: 0.5, duration: 1.5 },
    ],
  };
  const ratedAdvanced = {
    ...createQuickEditAdvancedState(),
    audio: {
      original: { muted: false, volume: 1 },
      voiceover: [],
      music: [ratedClip],
      voiceoverSegments: segments,
    },
  };
  const ratedPayload = (schemaVersion: 43 | 44) =>
    JSON.parse(
      JSON.stringify(
        encodePortableReviewAssetRefs({
          workspace: {
            ...portableWorkspace,
            formatVersion: 4,
            project,
            source: { ...workspace.source, duration: 10 },
            advanced: { ...ratedAdvanced, schemaVersion },
            baseline: {
              annotations: [],
              edits: [],
              canvasComments: [],
              advancedContent: { ...reviewAdvancedContentBaseline(ratedAdvanced), schemaVersion },
            },
            cursor: 0,
            history: [],
          },
          draft: null,
        })
      )
    );
  expect(() => parsePortableVideoReview(ratedPayload(43), workspace.aggregateId)).toThrow(
    'invalid'
  );
  const parsedV44 = parsePortableVideoReview(ratedPayload(44), workspace.aggregateId);
  expect(parsedV44.workspace.advanced.audio.music[0]?.sourceAnchor?.[0]?.rate).toBe(2);
});

it('round-trips v45 interaction anchors through portable backup/restore and refuses downgraded v44 payloads', () => {
  const {
    sourceAssetId: _sourceAssetId,
    typing: _typing,
    sourceMediaId: _sourceMediaId,
    generation: _generation,
    ...baseWorkspace
  } = workspace;
  const project = {
    name: 'Portable V45',
    lifecycle: { storageClass: 'library' as const, savedAt: 1, updatedAt: 2 },
  };
  const anchoredPress = {
    timeDomain: 'result' as const,
    visualAnchor: [{ start: 2.4, end: 2.6, offset: 0, rate: 1 }],
    id: 'k-in',
    family: 'keyboard' as const,
    start: 2.4,
    end: 2.6,
    label: 'K',
    keys: ['K'],
    button: 0,
    x: 0.5,
    y: 0.5,
  };
  const advancedV45 = {
    ...createQuickEditAdvancedState(),
    interactionTimeline: { presses: [anchoredPress], overrides: [] },
  };
  const payload = (schemaVersion: 44 | 45) =>
    JSON.parse(
      JSON.stringify(
        encodePortableReviewAssetRefs({
          workspace: {
            ...baseWorkspace,
            formatVersion: 4,
            project,
            source: { ...baseWorkspace.source, duration: 12 },
            advanced: { ...advancedV45, schemaVersion },
            baseline: {
              annotations: [],
              edits: [],
              canvasComments: [],
              advancedContent: {
                ...reviewAdvancedContentBaseline(advancedV45),
                schemaVersion,
              },
            },
            cursor: 0,
            history: [],
          },
          draft: null,
        })
      )
    );
  expect(() => parsePortableVideoReview(payload(44), baseWorkspace.aggregateId)).toThrow('invalid');
  const parsedV45 = parsePortableVideoReview(payload(45), baseWorkspace.aggregateId);
  expect(parsedV45.workspace.advanced.interactionTimeline?.presses[0]?.visualAnchor).toEqual([
    { start: 2.4, end: 2.6, offset: 0, rate: 1 },
  ]);

  // Over-budget v45 interaction projection in portable baseline is refused atomically.
  const speedEdits = Array.from({ length: 100 }, (_, i) => ({
    id: `spd-${i}`,
    kind: 'speed' as const,
    start: i * 2,
    end: i * 2 + 1,
    requestedStart: i * 2,
    requestedEnd: i * 2 + 1,
    rate: 2 as const,
    audio: 'speed' as const,
  }));
  const heavyPresses = Array.from({ length: 170 }, (_, i) => ({
    ...anchoredPress,
    id: `p-${i}`,
    start: 0,
    end: 200,
    visualAnchor: [{ start: 0, end: 200, offset: 0, rate: 1 }],
  }));
  const heavyAdvanced = {
    ...createQuickEditAdvancedState(),
    interactionTimeline: { presses: heavyPresses, overrides: [] },
  };
  const heavyPortable = JSON.parse(
    JSON.stringify(
      encodePortableReviewAssetRefs({
        workspace: {
          ...baseWorkspace,
          formatVersion: 4,
          project,
          source: { ...baseWorkspace.source, duration: 200 },
          advanced: heavyAdvanced,
          baseline: {
            annotations: [],
            edits: speedEdits,
            canvasComments: [],
            advancedContent: reviewAdvancedContentBaseline(heavyAdvanced),
          },
          cursor: 0,
          history: [],
        },
        draft: null,
      })
    )
  );
  expect(() => parsePortableVideoReview(heavyPortable, baseWorkspace.aggregateId)).toThrow(
    'invalid'
  );
});
