import { createReviewAnnotationTextClip } from '../review/annotation-effects/text-animation';
import { planReviewProjectAnnotations } from '../review/project-annotations';
import { createHash } from 'node:crypto';
import { createGlTransitionSelection } from './transition/gl-catalog';
import { createVideoProjectTrack } from './factories/creation';
import { reviewSpeechTextSignature } from '../review/speech-transcript';
import { createSceneGradientBackground } from './scene/background-gradient';
import { expect, it } from 'vitest';
import { createVideoProjectCursorTrack } from './defaults';
import { createEmptyVideoProject, createVideoProjectAsset } from './factories/creation';
import { createVideoClipFromAsset } from './factories/clip';
import { createShapeClip } from './factories/overlay-clip';
import { createVideoProjectMotionRegion } from './motion';
import { removeVideoProjectLibrarySources } from './library-source-removal';
import type { VideoProjectAssetSource } from './types';
import { VideoProjectAssetType, VideoTransitionEasing } from './types';
import { isExportReadyVideoProject } from './validation/root';

function fixture(source: VideoProjectAssetSource) {
  const project = createEmptyVideoProject('Montage');
  const metadata = {
    width: 100,
    height: 100,
    duration: 5,
    mimeType: 'video/webm',
    size: 100,
    hasAudio: false,
    audioPeaks: null,
  };
  const removed = createVideoProjectAsset('Removed', VideoProjectAssetType.VIDEO, source, metadata);
  const kept = createVideoProjectAsset(
    'Kept',
    VideoProjectAssetType.VIDEO,
    { kind: 'recording', recordingId: 'unrelated' },
    metadata
  );
  const removedClip = createVideoClipFromAsset(project.tracks[0]!.id, removed, 100, 100);
  const keptClip = createVideoClipFromAsset(project.tracks[0]!.id, kept, 100, 100);
  keptClip.startTime = 8;
  project.assets = [removed, kept];
  project.clips = [removedClip, keptClip];
  return { project, removed, kept, removedClip, keptClip };
}

it.each<VideoProjectAssetSource>([
  { kind: 'recording', recordingId: 'source' },
  { kind: 'project-asset', projectAssetId: 'source' },
  { kind: 'scenario-asset', scenarioAssetId: 'source' },
  { kind: 'library-asset', mediaId: 'source' },
])('removes all uses of $kind while preserving unrelated timing and input', (source) => {
  const { project, removed, kept, removedClip, keptClip } = fixture(source);
  project.assets.push({ ...removed, id: 'material-duplicate' });
  project.clips.push({ ...removedClip, id: 'clip-duplicate', assetId: 'material-duplicate' });
  const original = structuredClone(project);
  const result = removeVideoProjectLibrarySources(project, [source]);
  expect(result.assets).toEqual([kept]);
  expect(result.clips).toEqual([keptClip]);
  expect(result.tracks).toEqual(project.tracks);
  expect(result.duration).toBe(project.duration);
  expect(project).toEqual(original);
  expect(isExportReadyVideoProject(result)).toBe(true);
  expect(removeVideoProjectLibrarySources(result, [source])).toBe(result);
});

it('removes embedded references, background, transitions and object-track source references', () => {
  const source = { kind: 'project-asset' as const, projectAssetId: 'source' };
  const { project, removed, removedClip, keptClip } = fixture(source);
  const shape = createShapeClip(project.tracks[0]!.id, 100, 100, 0, 'RECTANGLE');
  shape.embeddedAsset = { assetId: removed.id, placement: { x: 0, y: 0, width: 10, height: 10 } };
  project.clips.push(shape);
  project.sceneBackground = { kind: 'image', assetId: removed.id };
  project.transitions = [
    {
      id: 'transition',
      leadingClipId: removedClip.id,
      trailingClipId: keptClip.id,
      duration: 1,
      kind: 'gl' as const,
      selection: createGlTransitionSelection('Fade')!,
      easing: VideoTransitionEasing.LINEAR,
    },
  ];
  project.version = 61;
  project.inactiveTransitions = [
    {
      ...project.transitions[0]!,
      id: 'paused',
      leadingClipId: keptClip.id,
      trailingClipId: removedClip.id,
    },
  ];
  const sample = { time: 1, x: 1, y: 1, visible: true, confidence: 1 };
  project.objectTracks = [
    {
      id: 'removed',
      kind: 'object',
      source: 'visualDetection',
      samples: [sample],
      analysis: {
        sourceAssetId: removed.id,
        sourceClipId: removedClip.id,
        projectStartTime: 0,
        projectEndTime: 5,
        sampleFps: 1,
      },
    },
    {
      id: 'mixed',
      kind: 'object',
      source: 'manual',
      samples: [
        { ...sample, sourceClipId: removedClip.id },
        { ...sample, sourceClipId: keptClip.id },
      ],
      correctionAnchors: [
        { id: 'gone', time: 1, x: 1, y: 1, sourceClipId: removedClip.id },
        { id: 'keep', time: 1, x: 1, y: 1 },
      ],
    },
  ];
  const result = removeVideoProjectLibrarySources(project, [source]);
  expect(result.sceneBackground).toEqual({ kind: 'solid', color: project.backgroundColor });
  expect(result.clips.find(({ id }) => id === shape.id)).toEqual(
    expect.not.objectContaining({ embeddedAsset: expect.anything() })
  );
  expect(result.transitions).toEqual([]);
  expect(result.inactiveTransitions).toEqual([]);
  expect(result.objectTracks).toEqual([
    {
      ...project.objectTracks[1],
      samples: [{ ...sample, sourceClipId: keptClip.id }],
      correctionAnchors: [{ id: 'keep', time: 1, x: 1, y: 1 }],
    },
  ]);
  expect(isExportReadyVideoProject(result)).toBe(true);
});

it('clears motion references to removed clips and connections to removed regions', () => {
  const source = { kind: 'recording' as const, recordingId: 'source' };
  const { project, removedClip } = fixture(source);
  const region = createVideoProjectMotionRegion(project, 0);
  region.sourceBinding = {
    clipId: removedClip.id,
    sourceStart: 0,
    sourceEnd: 1,
    animation: { start: 0, end: 1, duration: 1 },
  };
  const retained = {
    ...createVideoProjectMotionRegion(project, 2),
    incomingConnection: { fromRegionId: region.id, easing: region.easing },
  };
  project.motionRegions = [region, retained];
  const result = removeVideoProjectLibrarySources(project, [source]);
  expect(result.motionRegions).toEqual([{ ...retained, incomingConnection: null }]);
  expect(isExportReadyVideoProject(result)).toBe(true);
});

it('does not mistake copied provenance for the deleted backing source', () => {
  const { project } = fixture({
    kind: 'project-asset',
    projectAssetId: 'copy',
    originRecordingId: 'source',
    originMediaId: 'recording:source',
  });
  expect(
    removeVideoProjectLibrarySources(project, [{ kind: 'recording', recordingId: 'source' }])
  ).toBe(project);
});

it('rejects an invalid changed project rather than returning an invalid deletion candidate', () => {
  const source = { kind: 'recording' as const, recordingId: 'source' };
  const { project } = fixture(source);
  project.clips[1]!.trackId = 'missing';
  expect(() => removeVideoProjectLibrarySources(project, [source])).toThrow(
    'Invalid video project payload'
  );
});

it('removes source interaction anchors while preserving authored project actions and cursor points', () => {
  const source = { kind: 'recording' as const, recordingId: 'source' };
  const { project, removedClip } = fixture(source);
  if (removedClip.type !== 'VIDEO') throw new Error('Expected a video fixture');
  removedClip.sourceInstanceId = 'source-instance';
  const authored = {
    id: 'authored',
    kind: 'CLICK' as const,
    anchor: { kind: 'project' as const, time: 9 },
    label: 'Authored',
    point: null,
    data: {},
  };
  project.actionEvents = [
    authored,
    {
      ...authored,
      id: 'captured',
      anchor: {
        kind: 'recording-source',
        recordingId: 'source',
        sourceInstanceId: 'source-instance',
        sourceEventId: 'captured',
        sourceTime: 1,
      },
    },
  ];
  const point = { id: 'point', time: 1, x: 0.5, y: 0.5, visible: true };
  project.cursorTrack = {
    ...createVideoProjectCursorTrack(),
    samples: [
      point,
      {
        ...point,
        id: 'anchored',
        sourceAnchor: {
          kind: 'recording-source',
          recordingId: 'source',
          sourceClipId: removedClip.id,
          sourceTime: 1,
        },
      },
    ],
  };
  const result = removeVideoProjectLibrarySources(project, [source]);
  expect(result.actionEvents).toEqual([authored]);
  expect(result.cursorTrack?.samples).toEqual([point]);
  expect(isExportReadyVideoProject(result)).toBe(true);
});

it.each<VideoProjectAssetSource>([
  { kind: 'recording', recordingId: 'source' },
  { kind: 'project-asset', projectAssetId: 'copy', originRecordingId: 'source' },
])('prunes deleted $kind feedback and focus bindings while preserving project keys', (source) => {
  const { project, removedClip, keptClip } = fixture(source);
  if (removedClip.type !== 'VIDEO' || keptClip.type !== 'VIDEO')
    throw new Error('Expected video fixture');
  removedClip.sourceInstanceId = 'removed';
  keptClip.sourceInstanceId = 'kept';
  project.version = 3;
  project.actionFeedback = ['source', 'unrelated'].map((recordingId, index) => ({
    recordingId,
    sourceInstanceId: index === 0 ? 'removed' : 'kept',
    signals: [],
    settings: [],
  }));
  project.actionFeedback.push({
    recordingId: 'unrelated',
    sourceInstanceId: 'dormant',
    signals: [],
    settings: [],
  });
  const key = {
    id: 'key',
    time: 1,
    x: 0.2,
    y: 0.3,
    anchor: 'manual' as const,
    interpolation: 'smooth' as const,
  };
  project.cursorFocusPath = {
    version: 1,
    mode: 'follow',
    gapPolicy: 'hold',
    smoothing: 0.5,
    sensitivity: 0.5,
    segments: [
      {
        id: 'removed',
        binding: { kind: 'recording-source', recordingId: 'source', sourceInstanceId: 'removed' },
        start: 0,
        end: 5,
        keys: [key],
      },
      {
        id: 'kept',
        binding: { kind: 'recording-source', recordingId: 'unrelated', sourceInstanceId: 'kept' },
        start: 0,
        end: 5,
        keys: [{ ...key, id: 'kept-key' }],
      },
      {
        id: 'project',
        binding: { kind: 'project' },
        start: 0,
        end: 5,
        keys: [{ ...key, id: 'project-key' }],
      },
    ],
  };
  const original = structuredClone(project);
  const result = removeVideoProjectLibrarySources(project, [source]);
  expect(result.actionFeedback?.map((group) => group.sourceInstanceId)).toEqual([
    'kept',
    'dormant',
  ]);
  expect(result.cursorFocusPath?.segments.map((segment) => segment.id)).toEqual([
    'kept',
    'project',
  ]);
  expect(project).toEqual(original);
  expect(isExportReadyVideoProject(result)).toBe(true);
});

it('removes text bound to explicitly deleted sources while retaining independent and unrelated text', () => {
  const source = { kind: 'library-asset' as const, mediaId: 'removed-source' };
  const { project, removed, kept } = fixture(source);
  project.version = 5;
  project.textDocuments = [
    {
      id: 'removed',
      binding: { kind: 'source', assetId: removed.id, sourceInstanceId: 'removed' },
      document: { version: 1, fragments: [] },
    },
    {
      id: 'kept',
      binding: { kind: 'source', assetId: kept.id, sourceInstanceId: 'kept' },
      document: { version: 1, fragments: [] },
    },
    { id: 'project', binding: { kind: 'project' }, document: { version: 1, fragments: [] } },
  ];
  const before = structuredClone(project);
  const result = removeVideoProjectLibrarySources(project, [source]);
  expect(result.textDocuments?.map(({ id }) => id)).toEqual(['kept', 'project']);
  expect(isExportReadyVideoProject(result)).toBe(true);
  expect(project).toEqual(before);
});

it.each(
  ([undefined, 18] as const).flatMap((blur) =>
    (['dormant', 'active', 'other-image'] as const).map((mode) => ({ mode, blur }))
  )
)('removes only deleted background refs and keeps %s variants', ({ mode, blur }) => {
  const source = { kind: 'project-asset' as const, projectAssetId: 'source' };
  const { project, removed, kept } = fixture(source);
  project.version = blur === undefined ? 14 : 16;
  project.clips = [];
  const image = {
    ...removed,
    type: 'IMAGE' as const,
    metadata: { ...removed.metadata, duration: null, hasAudio: false, mimeType: 'image/png' },
  };
  const otherImage = {
    ...image,
    id: 'other-image',
    source: { kind: 'project-asset' as const, projectAssetId: 'other-source' },
  };
  project.assets = [image, kept, otherImage];
  const gradient = {
    ...createSceneGradientBackground('#123456ff'),
    animation: { mode: 'breathe' as const, speed: 42, intensity: 61 },
  };
  const solid = { kind: 'solid' as const, color: '#abcdef' };
  const remembered = {
    solid,
    gradient,
    image: {
      kind: 'image' as const,
      assetId: mode === 'other-image' ? otherImage.id : image.id,
      imageFit: 'contain' as const,
    },
  };
  project.sceneBackground =
    mode === 'dormant'
      ? { ...gradient, remembered }
      : { kind: 'image', assetId: image.id, imageFit: 'cover', remembered };
  if (blur !== undefined) project.sceneBackground.blur = blur;
  expect(isExportReadyVideoProject(project)).toBe(true);
  const before = structuredClone(project);
  const result = removeVideoProjectLibrarySources(project, [source]);
  expect(result.version).toBe(blur === undefined ? 14 : 16);
  expect(result.sceneBackground?.blur).toBe(blur);
  expect(result.sceneBackground).toMatchObject({ remembered: { solid, gradient } });
  expect(result.sceneBackground?.remembered?.image).toEqual(
    mode === 'other-image' ? remembered.image : undefined
  );
  if (mode === 'dormant') expect(result.sceneBackground).toMatchObject(gradient);
  else expect(result.sceneBackground).toMatchObject(solid);
  expect(result.assets).toEqual([kept, otherImage]);
  expect(result.tracks).toEqual(project.tracks);
  expect(project).toEqual(before);
  expect(isExportReadyVideoProject(result)).toBe(true);
  expect(removeVideoProjectLibrarySources(result, [source])).toBe(result);
});

it.each(['none', 'text', 'image'] as const)(
  'clears only the deleted %s watermark logo and retains authored presentation',
  async (mode) => {
    const { createQuickEditWatermark } = await import('./scene/watermark');
    const project = createEmptyVideoProject('Watermark source removal');
    const source = { kind: 'project-asset' as const, projectAssetId: 'physical-logo' };
    const logo = createVideoProjectAsset('Logo', 'IMAGE', source, {
      width: 400,
      height: 200,
      duration: null,
      mimeType: 'image/png',
      size: 10,
      hasAudio: false,
      audioPeaks: null,
    });
    project.version = 20;
    project.assets = [logo];
    project.watermark = {
      ...createQuickEditWatermark('Retained text'),
      mode,
      layout: 'tiled',
      image: {
        assetId: `project-asset:${logo.id}`,
        width: 400,
        height: 200,
        size: 0.3,
        opacity: 0.5,
      },
    };
    const before = structuredClone(project);
    expect(
      removeVideoProjectLibrarySources(project, [
        { kind: 'project-asset', projectAssetId: logo.id },
      ])
    ).toBe(project);
    const next = removeVideoProjectLibrarySources(project, [source]);
    expect(next.watermark).not.toHaveProperty('image');
    expect(next.watermark).toEqual({
      ...project.watermark,
      image: undefined,
      mode: mode === 'image' ? 'none' : mode,
    });
    expect(next.assets).toEqual([]);
    expect(next.version).toBe(20);
    expect(isExportReadyVideoProject(next)).toBe(true);
    expect(project).toEqual(before);
  }
);

it('removes only comment documents bound to explicitly deleted source assets', () => {
  const source = { kind: 'library-asset' as const, mediaId: 'removed-source' };
  const { project, removed, kept } = fixture(source);
  project.version = 23;
  project.commentDocuments = [
    {
      id: 'removed',
      binding: { kind: 'source', assetId: removed.id, sourceInstanceId: 'removed' },
      annotations: [],
      canvasComments: [],
    },
    {
      id: 'kept',
      binding: { kind: 'source', assetId: kept.id, sourceInstanceId: 'kept' },
      annotations: [],
      canvasComments: [],
    },
    { id: 'independent', binding: { kind: 'project' }, annotations: [], canvasComments: [] },
  ];
  const before = structuredClone(project);
  const result = removeVideoProjectLibrarySources(project, [source]);
  expect(result.commentDocuments?.map(({ id }) => id)).toEqual(['kept', 'independent']);
  expect(project).toEqual(before);
  expect(isExportReadyVideoProject(result)).toBe(true);
  expect(removeVideoProjectLibrarySources(result, [source])).toBe(result);
});

it('removes only source audio documents owned by the retired source, including dormant documents', () => {
  const source = { kind: 'project-asset' as const, projectAssetId: 'source' };
  const { project, removed, kept, removedClip, keptClip } = fixture(source);
  project.version = 28;
  project.sourceAudioDocuments = [removedClip, keptClip].map((clip, index) => ({
    id: String(index),
    binding: {
      kind: 'source',
      assetId: clip.assetId,
      sourceInstanceId: ('sourceInstanceId' in clip ? clip.sourceInstanceId : undefined) ?? clip.id,
    },
    ranges: [{ id: 'range', start: 0, end: 1, volume: 2 }],
    mutes: [],
  }));
  project.clips = [];
  const before = structuredClone(project);
  const result = removeVideoProjectLibrarySources(project, [source]);
  expect(result.assets).toEqual([kept]);
  expect(result.sourceAudioDocuments).toEqual([project.sourceAudioDocuments[1]]);
  expect(
    result.sourceAudioDocuments?.some((document) => document.binding.assetId === removed.id)
  ).toBe(false);
  expect(isExportReadyVideoProject(result)).toBe(true);
  expect(project).toEqual(before);
});

it.each(['source', 'take', 'replacement'] as const)(
  'removes the exact source voice %s dependency and preserves the remaining accepted data',
  (role) => {
    const removedSource = { kind: 'project-asset' as const, projectAssetId: 'removed' };
    const { project, removed, kept, removedClip, keptClip } = fixture(removedSource);
    const track = createVideoProjectTrack('Voice', 1, 'AUDIO');
    project.tracks.push(track);
    const audio = {
      ...kept,
      id: 'native-take',
      type: 'AUDIO' as const,
      source:
        role === 'take'
          ? removedSource
          : { kind: 'project-asset' as const, projectAssetId: 'take-bytes' },
      metadata: { ...kept.metadata, mimeType: 'audio/wav', hasAudio: true },
    };
    const replacement = {
      ...audio,
      id: 'project-asset:replacement',
      source:
        role === 'replacement'
          ? removedSource
          : { kind: 'project-asset' as const, projectAssetId: 'replacement-bytes' },
    };
    project.assets.push(audio, replacement);
    const profile = { modelId: 'speech', voiceId: 'voice', responseFormat: 'wav' as const };
    project.version = 31;
    project.sourceVoiceoverDocuments = [
      {
        id: 'voice',
        trackId: track.id,
        enabled: false,
        binding: {
          kind: 'source',
          assetId: role === 'source' ? removed.id : kept.id,
          sourceInstanceId: role === 'source' ? removedClip.id : keptClip.id,
        },
        reference: [
          { kind: 'keep', rate: 1, sourceStart: 0, sourceEnd: 5, resultStart: 0, resultEnd: 5 },
        ],
        take: {
          id: 'take',
          assetId: audio.id,
          timelineStart: 0,
          sourceOffset: 0,
          duration: 4,
          volume: 1,
          muted: true,
          dormant: true,
          fadeIn: 0,
          fadeOut: 0,
          transcript: {
            version: 1,
            phrases: [],
            replacements: [
              {
                id: 'replacement',
                assetId: replacement.id,
                start: 0,
                end: 1,
                duration: 1,
                phraseId: 'phrase',
                revision: 1,
                text: 'Accepted',
                textSignature: reviewSpeechTextSignature('Accepted', profile),
                profile,
              },
            ],
          },
        },
      },
    ];
    expect(isExportReadyVideoProject(project)).toBe(true);
    const before = structuredClone(project);
    const result = removeVideoProjectLibrarySources(project, [removedSource]);
    expect(result.version).toBe(31);
    expect(isExportReadyVideoProject(result)).toBe(true);
    if (role === 'replacement') {
      const expected = structuredClone(before.sourceVoiceoverDocuments!);
      expected[0]!.take.transcript!.replacements = [];
      expect(result.sourceVoiceoverDocuments).toEqual(expected);
    } else expect(result.sourceVoiceoverDocuments).toEqual([]);
    expect(project).toEqual(before);
    expect(
      removeVideoProjectLibrarySources(project, [{ kind: 'recording', recordingId: 'absent' }])
    ).toBe(project);
  }
);

it.each(['source', 'replacement'] as const)(
  'retires passive speech %s without deleting unrelated metadata or envelopes',
  (role) => {
    const source = { kind: 'project-asset' as const, projectAssetId: 'retired-speech-resource' };
    const { project, removed, kept } = fixture(source);
    project.version = 31;
    project.clips = [];
    const first = {
      ...structuredClone(kept),
      id: 'project-asset:first-history',
      type: 'AUDIO' as const,
      metadata: { ...kept.metadata, duration: 1, mimeType: 'audio/wav', hasAudio: true },
      source:
        role === 'replacement'
          ? source
          : { kind: 'project-asset' as const, projectAssetId: 'first-history' },
    };
    const second = {
      ...structuredClone(first),
      id: 'project-asset:second-history',
      source: { kind: 'project-asset' as const, projectAssetId: 'second-history' },
    };
    project.assets.push(first, second);
    const profile = { modelId: 'speech', voiceId: 'voice', responseFormat: 'wav' as const };
    project.sourceAudioDocuments = [
      {
        id: 'speech',
        binding: {
          kind: 'source',
          assetId: role === 'source' ? removed.id : kept.id,
          sourceInstanceId: 'missing-placement',
        },
        ranges: [{ id: 'gain', start: 0, end: 1, volume: 2 }],
        mutes: [{ id: 'mute', start: 1, end: 2, volume: 0.5 }],
        speech: {
          enabled: false,
          transcript: {
            version: 1,
            phrases: [
              {
                id: 'phrase',
                start: 0,
                end: 1,
                originalText: 'Original',
                text: 'Draft',
                revision: 1,
                alignment: 'segment',
              },
            ],
            replacements: [first, second].map((asset, index) => ({
              id: `history-${index}`,
              start: index,
              end: index + 1,
              duration: 1,
              assetId: asset.id,
              enabled: false,
              originalVolume: 0.25,
              phraseId: 'removed-phrase',
              revision: 1,
              text: 'Accepted',
              profile,
              textSignature: reviewSpeechTextSignature('Accepted', profile),
            })),
          },
        },
      },
    ];
    expect(isExportReadyVideoProject(project)).toBe(true);
    const before = structuredClone(project);
    const result = removeVideoProjectLibrarySources(project, [source]);
    if (role === 'source') expect(result.sourceAudioDocuments).toEqual([]);
    else {
      const original = before.sourceAudioDocuments![0]!;
      expect(result.sourceAudioDocuments).toEqual([
        {
          ...original,
          speech: {
            ...original.speech!,
            transcript: {
              ...original.speech!.transcript,
              replacements: [original.speech!.transcript.replacements[1]!],
            },
          },
        },
      ]);
      expect(result.assets.some((asset) => asset.id === second.id)).toBe(true);
    }
    expect(isExportReadyVideoProject(result)).toBe(true);
    expect(removeVideoProjectLibrarySources(result, [source])).toBe(result);
    expect(project).toEqual(before);
  }
);

it.each(
  [true, false].flatMap((hasSolid) =>
    ([undefined, 'content'] as const).map((zoomBehavior) => ({ hasSolid, zoomBehavior }))
  )
)(
  'keeps purged paint inactive with solid=$hasSolid mode=$zoomBehavior',
  ({ hasSolid, zoomBehavior }) => {
    const source = { kind: 'project-asset' as const, projectAssetId: 'source' };
    const { project, removed, kept } = fixture(source);
    project.version = zoomBehavior ? 37 : 36;
    project.clips = [];
    project.backgroundColor = '#00000000';
    const image = {
      ...removed,
      type: 'IMAGE' as const,
      metadata: { ...removed.metadata, duration: null, hasAudio: false, mimeType: 'image/png' },
    };
    const solid = { kind: 'solid' as const, color: '#abcdef' };
    project.assets = [image, kept];
    project.sceneBackground = {
      kind: 'image',
      assetId: image.id,
      enabled: false,
      blur: 2,
      rememberedBlur: 9,
      ...(zoomBehavior ? { zoomBehavior } : {}),
      ...(hasSolid ? { remembered: { solid } } : {}),
    };
    const before = structuredClone(project);
    expect(isExportReadyVideoProject(project)).toBe(true);
    const result = removeVideoProjectLibrarySources(project, [source]);
    expect(result.sceneBackground).toMatchObject({
      kind: 'solid',
      color: hasSolid ? solid.color : '#00000000',
      enabled: false,
      blur: 2,
      rememberedBlur: 9,
    });
    expect(result.sceneBackground?.zoomBehavior).toBe(zoomBehavior);
    expect(result.backgroundColor).toBe('#00000000');
    expect(result.assets).toEqual([kept]);
    expect(isExportReadyVideoProject(result)).toBe(true);
    expect(project).toEqual(before);
    expect(removeVideoProjectLibrarySources(result, [source])).toBe(result);
  }
);

it('purges confirmed source-attached effect hosts but retains viewport hosts and shared snapshots', async () => {
  const { readFileSync } = await import('node:fs');
  const { createEffectHostClip } = await import('./factories/overlay-clip');
  const source = { kind: 'project-asset' as const, projectAssetId: 'attached-source' };
  const { project, removed, removedClip, keptClip } = fixture(source);
  if (removedClip.type !== 'VIDEO') throw new Error('Expected video');
  removedClip.sourceInstanceId = 'attached-placement';
  const text = readFileSync(
    'apps/extension/src/features/video/project/effect-bundle/fixtures/retained/callout.sniptale-animation.json',
    'utf8'
  );
  const { parseAnimationTemplateSource } =
    await import('@sniptale/runtime-contracts/animation-template');
  const document = parseAnimationTemplateSource(text).template!;
  const sha256 = await createHash('sha256').update(new TextEncoder().encode(text)).digest('hex');
  const attached = createEffectHostClip({
    duration: 3,
    effectInstanceId: 'attached',
    name: 'Attached',
    startTime: 0,
    trackId: removedClip.trackId,
    projectWidth: 100,
    projectHeight: 100,
  });
  attached.attachment = {
    kind: 'source',
    assetId: removed.id,
    sourceInstanceId: 'attached-placement',
  };
  const viewport = {
    ...attached,
    id: 'viewport',
    effectInstanceId: 'viewport',
    attachment: { kind: 'viewport' as const },
  };
  project.version = 38;
  project.clips.push(attached, viewport);
  project.effectSnapshots = [
    {
      id: `effect:${sha256}`,
      sha256,
      documentId: document.id,
      source: text,
      schemaVersion: 'sniptale.animation.v1',
      kind: 'standalone',
      assets: [],
      retainedByteLength: new TextEncoder().encode(text).byteLength,
    },
  ];
  project.effectInstances = ['attached', 'viewport'].map((id) => ({
    id,
    snapshotId: `effect:${sha256}`,
    kind: 'standalone',
    controls: {},
    enabled: true,
    startTime: 0,
    duration: 3,
    playbackRate: 1,
    target: { kind: 'scene' },
    sceneAnchors: { tip: { x: 50, y: 50 } },
  }));
  expect(isExportReadyVideoProject(project)).toBe(true);
  const original = structuredClone(project);
  const result = removeVideoProjectLibrarySources(project, [source]);
  expect(result.clips).toEqual([keptClip, viewport]);
  expect(result.effectInstances?.map(({ id }) => id)).toEqual(['viewport']);
  expect(result.effectSnapshots).toEqual(project.effectSnapshots);
  expect(isExportReadyVideoProject(result)).toBe(true);
  expect(project).toEqual(original);
  const sourceRange = {
    assetId: removed.id,
    sourceInstanceId: 'attached-placement',
    start: 0,
    end: 3,
  };
  const dormantViewport = {
    ...viewport,
    id: 'dormant-viewport',
    effectInstanceId: 'dormant-viewport',
    sourceRange: { ...sourceRange, dormant: true as const },
  };
  const retained = {
    ...project,
    clips: [
      ...project.clips.map((clip) =>
        clip.id === viewport.id ? { ...viewport, sourceRange } : clip
      ),
      dormantViewport,
    ],
    effectInstances: [
      ...project.effectInstances,
      { ...project.effectInstances[1]!, id: 'dormant-viewport' },
    ],
  };
  expect(isExportReadyVideoProject(retained)).toBe(true);
  const retainedBefore = structuredClone(retained);
  const purged = removeVideoProjectLibrarySources(retained, [source]);
  expect(purged.clips).toEqual([keptClip, viewport]);
  expect(purged.effectInstances!.map((instance) => instance.id)).toEqual(['viewport']);
  expect(purged.effectSnapshots).toEqual(retained.effectSnapshots);
  expect(retained).toEqual(retainedBefore);
  const onlyAttached = {
    ...project,
    clips: [removedClip, keptClip, attached],
    effectInstances: [project.effectInstances[0]!],
  };
  const unique = removeVideoProjectLibrarySources(onlyAttached, [source]);
  expect(unique.effectInstances).toEqual([]);
  expect(unique.effectSnapshots).toEqual([]);
});

it('removes style image references while preserving the clip and local fallback paint', () => {
  const source = { kind: 'project-asset' as const, projectAssetId: 'source' };
  const { project, keptClip, removed } = fixture(source);
  if (keptClip.type !== 'VIDEO') throw new Error('Expected video');
  project.version = 61;
  keptClip.sourceStyles = [
    {
      id: 'local',
      start: 1,
      end: 3,
      background: {
        layout: { padding: 0, windowCornerRadius: 4 },
        fill: {
          kind: 'image',
          assetId: removed.id,
          remembered: {
            solid: { kind: 'solid', color: '#abcdef' },
            image: { kind: 'image', assetId: removed.id },
          },
        },
      },
    },
  ];
  const result = removeVideoProjectLibrarySources(project, [source]);
  const clip = result.clips.find((candidate) => candidate.type === 'VIDEO')!;
  expect(clip.sourceStyles?.[0]?.background?.fill).toMatchObject({
    kind: 'solid',
    color: '#abcdef',
  });
  expect(clip.sourceStyles?.[0]?.background?.fill.remembered?.image).toBeUndefined();
  expect(keptClip.sourceStyles[0]!.background!.fill.kind).toBe('image');
});

it('purges only titles attached to the removed Library insertion', () => {
  const source = { kind: 'library-asset' as const, mediaId: 'source' };
  const { project, removed, kept, removedClip, keptClip } = fixture(source);
  project.version = 61;
  for (const [clip, asset] of [
    [removedClip, removed],
    [keptClip, kept],
  ] as const) {
    if (clip.type !== 'VIDEO') throw new Error('Expected video');
    clip.sourceInstanceId = clip.id;
    const content = {
      ...createReviewAnnotationTextClip(clip.id, asset.name, 0, 1, 0),
      attachment: 'content' as const,
    };
    const viewport = createReviewAnnotationTextClip('screen', 'Overlay', 0, 1, 1);
    const titles = planReviewProjectAnnotations({
      operationId: clip.id,
      annotations: {
        enabled: true,
        instances: [],
        textClips: asset === kept ? [content] : [content, viewport],
      },
      source: { assetId: asset.id, sourceInstanceId: clip.id, width: 100, height: 100 },
      scene: project,
      visible: true,
      tracks: project.tracks,
      snapshots: [],
      segments: [],
    })!;
    project.clips.push(...titles.clips);
    project.tracks.push(...titles.tracks);
  }
  expect(isExportReadyVideoProject(project)).toBe(true);
  const cleaned = removeVideoProjectLibrarySources(project, [source]);
  expect(cleaned.clips.filter((c) => c.type === 'TEXT').map((c) => c.text)).toEqual([
    'Overlay',
    kept.name,
  ]);
  expect(cleaned.assets).toEqual([kept]);
  expect(isExportReadyVideoProject(cleaned)).toBe(true);
});

it('restores a surviving pair when a removed source no longer separates the two clips', () => {
  const source = { kind: 'recording' as const, recordingId: 'source' };
  const { project, keptClip, removedClip } = fixture(source);
  const a = { ...keptClip, startTime: 0, duration: 4, sourceDuration: 4 };
  const b = { ...removedClip, startTime: 1, duration: 1, sourceDuration: 1 };
  const c = { ...keptClip, id: 'c', startTime: 3, duration: 3, sourceDuration: 3 };
  const d = { ...keptClip, id: 'd', startTime: 5, duration: 3, sourceDuration: 3 };
  project.version = 61;
  project.duration = 8;
  project.clips = [a, b, c, d];
  const saved = {
    id: 'restored',
    leadingClipId: a.id,
    trailingClipId: c.id,
    duration: 0.5,
    kind: 'gl' as const,
    selection: createGlTransitionSelection('CrossZoom')!,
    easing: VideoTransitionEasing.LINEAR,
  };
  project.inactiveTransitions = [saved];
  expect(isExportReadyVideoProject(project)).toBe(true);
  const next = removeVideoProjectLibrarySources(project, [source]);
  expect(next.clips.map((clip) => clip.id)).toEqual([a.id, c.id, d.id]);
  expect(next.transitions).toEqual([{ ...saved, duration: 1 }]);
  expect(next.inactiveTransitions).toEqual([]);
  expect(isExportReadyVideoProject(next)).toBe(true);
  expect(project.inactiveTransitions).toEqual([saved]);
});
