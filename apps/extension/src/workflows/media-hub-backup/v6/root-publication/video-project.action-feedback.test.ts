import { expect, it } from 'vitest';

it('keeps authored source path and audible feedback attached to duplicated recording identities', async () => {
  const { createVideoProjectFromRecording } =
    await import('../../../../features/video/project/factories/creation');
  const { buildProjectActionAudioPlan, evaluateProjectGestureFeedback } =
    await import('../../../../features/video/review/project-action-audio');
  const { patchReviewKeys } =
    await import('../../../../features/video/project/action-feedback/key-animation');
  const { resolveVideoCompositionActions } =
    await import('../../../../features/video/composition/timeline/frame/actions');
  const { parseHydratableVideoProject } =
    await import('../../../../features/video/project/validation/root');
  const { transformPortableVideoProjectReferences } = await import('./video-project-references');
  const { resolveProjectCursorFocusSamples } =
    await import('../../../../features/video/project/cursor-focus-path/projection');
  const project = createVideoProjectFromRecording({
    recordingId: 'old',
    filename: 'old.webm',
    width: 1280,
    height: 720,
    duration: 4,
    mimeType: 'video/webm',
    size: 1024,
    recordingSignals: [],
    sourceNormalizedActionEvents: [
      {
        id: 'command',
        kind: 'KEY',
        time: 1,
        duration: 0.3,
        point: null,
        label: 'Ctrl+K',
        preset: 'NONE',
        data: {},
      },
      {
        id: 'click',
        kind: 'CLICK',
        time: 1,
        duration: 0.45,
        point: { x: 0.2, y: 0.3 },
        label: 'Click',
        preset: 'CLICK_RIPPLE',
        data: {},
      },
    ],
  });
  const group = project.actionFeedback![0]!;
  group.settings = [
    {
      ref: { kind: 'action', id: 'click' },
      enabled: true,
      presetId: 'mouse-classic-v1',
      volume: 0.35,
      offset: 0,
    },
  ];
  project.cursorFocusPath = {
    version: 1,
    mode: 'follow',
    smoothing: 0.5,
    sensitivity: 0.5,
    gapPolicy: 'hold',
    segments: [
      {
        id: 'segment',
        binding: {
          kind: 'recording-source',
          recordingId: 'old',
          sourceInstanceId: group.sourceInstanceId,
        },
        start: 0,
        end: 4,
        keys: [{ id: 'key', time: 1, x: 0.2, y: 0.3, anchor: 'manual', interpolation: 'smooth' }],
      },
    ],
  };
  group.gestureStyles = [
    {
      id: 'click',
      effect: 'magnify',
      color: '#123456cc',
      radius: 40,
      stroke: 4,
      opacity: 0.75,
      before: 0.3,
      after: 0.9,
      offset: -0.15,
      x: 0.2,
      y: -0.1,
      pulses: 3,
      easing: 'ease-in-out',
      magnification: 2.4,
      lensShape: 'rounded',
      lensShadow: 36,
    },
  ];
  group.keyStyles = patchReviewKeys([], ['command'], {
    enabled: true,
    before: 0.2,
    after: 2,
    offset: -0.1,
    style: {
      fontFamily: 'monospace',
      fontSize: 36,
      color: '#12345680',
      background: '#abcdef90',
      opacity: 0.7,
      cornerRadius: 12,
      margin: 42,
      entrance: 'slide',
      position: 'top-right',
    },
  });
  const original = structuredClone(project);
  const restored = transformPortableVideoProjectReferences(
    project,
    new Map(),
    { 'media:library-item:recording:old': 'recording:new' },
    {}
  );
  expect(buildProjectActionAudioPlan(original).descriptors).toHaveLength(1);
  expect(buildProjectActionAudioPlan(restored).descriptors).toHaveLength(1);
  expect(restored.actionFeedback?.[0]?.recordingId).toBe('new');
  expect(parseHydratableVideoProject(restored)).not.toBeNull();
  expect(restored.actionFeedback?.[0]?.keyStyles).toEqual(original.actionFeedback![0]!.keyStyles);
  const originalCaption = resolveVideoCompositionActions(original, 1.1).find(
    (action) => action.renderKind === 'keystroke'
  );
  const restoredCaption = resolveVideoCompositionActions(restored, 1.1).find(
    (action) => action.renderKind === 'keystroke'
  );
  expect(originalCaption).toBeDefined();
  expect(restoredCaption).toMatchObject({
    keyStyle: originalCaption!.keyStyle,
    duration: originalCaption!.duration,
    progress: originalCaption!.progress,
    clipId: null,
    event: { label: 'Ctrl+K', anchor: { recordingId: 'new', sourceEventId: 'command' } },
  });
  expect(restored.actionFeedback?.[0]?.gestureStyles).toEqual(
    original.actionFeedback![0]!.gestureStyles
  );
  expect(evaluateProjectGestureFeedback(restored, 1.1)).toEqual(
    evaluateProjectGestureFeedback(original, 1.1)
  );
  expect(resolveProjectCursorFocusSamples(restored)[0]?.sourceAnchor?.recordingId).toBe('new');
  expect(project).toEqual(original);
  expect(() => transformPortableVideoProjectReferences(project, new Map(), {}, {})).toThrow(
    'unresolved'
  );
});

it('round-trips Montage v57 anchored source-interaction projects through portable backup/restore', async () => {
  const { createVideoProjectFromRecording } =
    await import('../../../../features/video/project/factories/creation');
  const { applyVideoProjectMutationPatch } =
    await import('../../../../features/video/project/mutation');
  const { buildProjectActionAudioPlan } =
    await import('../../../../features/video/review/project-action-audio');
  const { parseHydratableVideoProject } =
    await import('../../../../features/video/project/validation/root');
  const { transformPortableVideoProjectReferences } = await import('./video-project-references');
  const base = createVideoProjectFromRecording({
    recordingId: 'old-v57',
    filename: 'old.webm',
    width: 1280,
    height: 720,
    duration: 6,
    mimeType: 'video/webm',
    size: 1024,
    recordingSignals: [],
    sourceNormalizedActionEvents: [],
  });
  const clip = base.clips.find((item) => item.type === 'VIDEO')!;
  if (clip.type !== 'VIDEO' || !clip.sourceInstanceId) throw new Error('Missing video clip');
  const v57 = applyVideoProjectMutationPatch(base, {
    clips: [{ ...clip, sourceInteractionTiming: { time: 0, sourceTime: 0, rate: 1 } }],
    sourceInteractionDocuments: [
      {
        id: 'source-input-v57',
        binding: { assetId: clip.assetId, sourceInstanceId: clip.sourceInstanceId },
        cursorMotions: [],
        cursorEnabled: true,
        keyboardEnabled: true,
        mouseEnabled: true,
        timeline: {
          presses: [
            {
              id: 'head-cut-click',
              family: 'mouse',
              timeDomain: 'result',
              start: 1.5,
              end: 2.3,
              visualAnchor: [{ start: 1.5, end: 2.1, offset: 0.2, rate: 1 }],
              label: 'Click',
              button: 0,
              x: 0.5,
              y: 0.5,
            },
          ],
          overrides: [],
        },
      },
    ],
  });
  expect(v57.version).toBe(57);
  const restored = transformPortableVideoProjectReferences(
    JSON.parse(JSON.stringify(v57)),
    new Map(),
    { 'media:library-item:recording:old-v57': 'recording:new-v57' },
    {}
  );
  const admitted = parseHydratableVideoProject(restored);
  expect(admitted).not.toBeNull();
  expect(admitted!.version).toBe(57);
  expect(admitted!.sourceInteractionDocuments![0]!.timeline.presses[0]!.visualAnchor).toEqual([
    { start: 1.5, end: 2.1, offset: 0.2, rate: 1 },
  ]);
  expect(buildProjectActionAudioPlan(admitted!).descriptors).toEqual([]);
  expect(parseHydratableVideoProject({ ...restored, version: 56 })).toBeNull();

  // Portable admission (parseVideoProjectEntry) rejects standalone sourceTime and freezeId,
  // and admits valid composed rate extremes [1/256, 256] in v57.
  const { parseVideoProjectEntry } =
    await import('../../../../composition/persistence/projects/read-guards');
  const wrapEntry = (project: unknown) => ({
    id: v57.id,
    name: v57.name,
    createdAt: v57.createdAt,
    updatedAt: v57.updatedAt,
    project,
  });
  expect(parseVideoProjectEntry(wrapEntry(restored))).not.toBeNull();
  const withStandaloneSourceTime = JSON.parse(JSON.stringify(restored));
  withStandaloneSourceTime.sourceInteractionDocuments[0].timeline.presses[0].visualAnchor[0].sourceTime = 2.0;
  expect(parseVideoProjectEntry(wrapEntry(withStandaloneSourceTime))).toBeNull();
  const withFreezeId = JSON.parse(JSON.stringify(restored));
  withFreezeId.sourceInteractionDocuments[0].timeline.presses[0].visualAnchor[0].freezeId = 'f1';
  withFreezeId.sourceInteractionDocuments[0].timeline.presses[0].visualAnchor[0].sourceTime = 2.0;
  expect(parseVideoProjectEntry(wrapEntry(withFreezeId))).toBeNull();

  for (const rate of [0.0625 / 16, 16 / 0.0625]) {
    const withComposedRate = JSON.parse(JSON.stringify(restored));
    withComposedRate.sourceInteractionDocuments[0].timeline.presses[0].start = 0;
    withComposedRate.sourceInteractionDocuments[0].timeline.presses[0].end = 300;
    withComposedRate.sourceInteractionDocuments[0].timeline.presses[0].visualAnchor = [
      { start: 0, end: 1, offset: 0, rate },
    ];
    expect(parseVideoProjectEntry(wrapEntry(withComposedRate))).not.toBeNull();
  }

  // Portable admission accepts distinct valid own instances and ordinary valid dormant anchored docs,
  // and defensively refuses inconsistent single-asset or missing retained-clock records.
  const dormant = JSON.parse(JSON.stringify(restored));
  dormant.clips = [];
  expect(parseVideoProjectEntry(wrapEntry(dormant))).not.toBeNull();

  const distinctOwn = JSON.parse(JSON.stringify(restored));
  distinctOwn.clips.push({
    ...distinctOwn.clips[0],
    id: 'clip-own-2',
    sourceInstanceId: 'own-inst-2',
    startTime: 6,
  });
  distinctOwn.sourceInteractionDocuments.push({
    ...distinctOwn.sourceInteractionDocuments[0],
    id: 'doc-own-2',
    binding: { assetId: clip.assetId, sourceInstanceId: 'own-inst-2' },
  });
  expect(parseVideoProjectEntry(wrapEntry(distinctOwn))).not.toBeNull();

  const mismatchedAsset = JSON.parse(JSON.stringify(restored));
  mismatchedAsset.assets.push({ ...mismatchedAsset.assets[0], id: 'asset-other' });
  mismatchedAsset.clips[0].assetId = 'asset-other';
  expect(parseVideoProjectEntry(wrapEntry(mismatchedAsset))).toBeNull();

  const missingClock = JSON.parse(JSON.stringify(restored));
  delete missingClock.clips[0].sourceInteractionTiming;
  expect(parseVideoProjectEntry(wrapEntry(missingClock))).toBeNull();
});

it(
  'keeps a disabled v57 override inert across portable admission and native receiving ' +
    'lookups regardless of ref key order',
  async () => {
    const { createVideoProjectFromRecording } =
      await import('../../../../features/video/project/factories/creation');
    const { parseVideoProjectEntry } =
      await import('../../../../composition/persistence/projects/read-guards');
    const { parseHydratableVideoProject } =
      await import('../../../../features/video/project/validation/root');
    const { createSourceInteractionActionLookup, projectSourceInteractionActions } =
      await import('../../../../features/video/project/source-interaction-documents');
    const { resolveVideoCompositionActions } =
      await import('../../../../features/video/composition/timeline/frame/actions');
    const { buildProjectActionAudioPlan } =
      await import('../../../../features/video/review/project-action-audio');

    const base = createVideoProjectFromRecording({
      recordingId: 'rec-disabled-v57',
      filename: 'disabled.webm',
      width: 1280,
      height: 720,
      duration: 6,
      mimeType: 'video/webm',
      size: 1024,
      recordingSignals: [],
      sourceNormalizedActionEvents: [],
    });
    const clip = base.clips.find((item) => item.type === 'VIDEO')!;
    if (clip.type !== 'VIDEO' || !clip.sourceInstanceId) throw new Error('Missing video clip');

    const reversedRef = JSON.parse('{"id":"disabled-press","kind":"action"}') as {
      kind: 'action';
      id: string;
    };
    const project = {
      ...base,
      version: 57 as const,
      clips: [{ ...clip, sourceInteractionTiming: { time: 0, sourceTime: 0, rate: 1 } }],
      sourceInteractionDocuments: [
        {
          id: 'doc-disabled-v57',
          binding: { assetId: clip.assetId, sourceInstanceId: clip.sourceInstanceId },
          cursorMotions: [],
          cursorEnabled: true,
          keyboardEnabled: true,
          mouseEnabled: true,
          timeline: {
            presses: [
              {
                id: 'disabled-press',
                family: 'mouse' as const,
                timeDomain: 'result' as const,
                start: 1.5,
                end: 2.1,
                visualAnchor: [{ start: 1.5, end: 2.1, offset: 0, rate: 1 }],
                label: 'Click',
                button: 0 as const,
                x: 0.5,
                y: 0.5,
              },
            ],
            overrides: [
              {
                ref: reversedRef,
                timeDomain: 'result' as const,
                start: 1.5,
                end: 2.1,
                enabled: false,
                visualAnchor: [{ start: 1.5, end: 2.1, offset: 0, rate: 1 }],
              },
            ],
          },
        },
      ],
    };

    const entry = parseVideoProjectEntry({
      id: project.id,
      name: project.name,
      createdAt: project.createdAt,
      updatedAt: project.updatedAt,
      project,
    });
    expect(entry).not.toBeNull();
    const admitted = parseHydratableVideoProject(project);
    expect(admitted).not.toBeNull();
    expect(admitted!.version).toBe(57);

    // Receiving lookups treat the explicitly disabled override as inert even before normalization.
    const event = {
      id: JSON.stringify(['authored-source-input', 'doc-disabled-v57', 'disabled-press']),
      kind: 'CLICK' as const,
      label: 'Click',
      point: { x: 0.5, y: 0.5 },
      data: {},
      anchor: {
        kind: 'recording-source' as const,
        recordingId: 'rec-disabled-v57',
        sourceInstanceId: clip.sourceInstanceId,
        sourceEventId: 'disabled-press',
        sourceTime: 1.5,
      },
    };
    expect(createSourceInteractionActionLookup(project).visualAnchor(event)).toBeUndefined();
    expect(createSourceInteractionActionLookup(admitted!).visualAnchor(event)).toBeUndefined();
    expect(projectSourceInteractionActions(project, [])).toEqual([]);
    expect(projectSourceInteractionActions(admitted!, [])).toEqual([]);
    expect(resolveVideoCompositionActions(admitted!, 1.6)).toEqual([]);
    expect(buildProjectActionAudioPlan(admitted!).descriptors).toEqual([]);
  }
);
