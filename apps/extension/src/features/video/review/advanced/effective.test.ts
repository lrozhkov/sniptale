import { SpeedRamp } from '../speed-ramp';
import { createReviewPrivacy } from '../annotation-effects/shape';
import { createAudioEffectInstance, expandAudioProcessing } from '../../audio/effects/catalog';
import { joinedPrivacySequence, sequenceFixture } from '../montage/test-support';
import { speechLevelsInRange, type ReviewSpeechProcessing } from '../speech-enhancement';
import { createSequenceAudioPlan, detachSequenceSound } from '../montage/audio';
import { createSourceImageFilter } from '../../../image-filters/contract';
import { createQuickEditWatermark } from '../../project/scene/watermark';
import { loadQuickEditAdvancedState, loadQuickEditAdvancedContentState } from './validation';
import {
  applyReviewOperation,
  CANONICAL_REVIEW_EDIT_FLAGS,
  reviewAdvancedContentBaseline,
} from '../document';
import { expect, it } from 'vitest';
import { createQuickEditAdvancedContent, createQuickEditAdvancedState } from './defaults';
import {
  hasSuppressedAdvancedEdits,
  hasSuppressedAdvancedFeatures,
  musicGainPoints,
  resolveQuickEditEffectiveEdits,
  resolveQuickEditEffectiveFeatures,
  resolveQuickEditEffectiveState,
  resolveQuickEditExportPlan,
  resolveQuickEditSimpleEditConflict,
  resolveQuickEditSimpleEditPlanConflict,
} from './effective';
import { createCanvasComment } from '../comments';
import type { QuickEditAdvancedState } from './types';
import { createQuickEditWebcam, quickEditWebcamFrameAt, snapshotQuickEditWebcam } from './webcam';
import { buildReviewAudioTimeMap, buildReviewCameraTimeMap, buildReviewTimeMap } from '../timeline';
import { anchorReviewVoiceover } from '../voiceover-edits';
import { buildQuickEditAudioPlan, planQuickEditClipPlayback } from './audio-plan';
import { createQuickEditSourceStyle } from './source-style';
import { createQuickEditZoomRegion } from './zoom';
import { createQuickEditBorder } from '../../project/scene/focus-appearance';
import {
  anchorReviewVisual,
  anchorReviewVisualSource,
  type ReviewVisualPlacement,
} from '../visual-anchor';

it.each(['basic', 'advanced'] as const)(
  'normalizes source audio without forcing video rendering or adding a silent track in %s mode',
  (mode) => {
    const advanced = createQuickEditAdvancedState();
    advanced.ui.mode = mode;
    advanced.audio.normalization = 'tutorial-v1';
    const plan = (originalAudioPresent: boolean, audioProcessingAvailable: boolean) =>
      resolveQuickEditExportPlan({
        document: { edits: [], canvasComments: [] },
        advanced,
        originalAudioPresent,
        audioProcessingAvailable,
        videoRenderAvailable: false,
      });
    expect(plan(true, true)).toMatchObject({ kind: 'ready', video: 'copy', audio: 'process' });
    expect(plan(true, false)).toEqual({ kind: 'unavailable', reasons: ['audio-encoder'] });
    expect(plan(false, false)).toMatchObject({ kind: 'ready', video: 'copy', audio: 'copy' });
    delete advanced.audio.normalization;
    expect(plan(true, false)).toMatchObject({ kind: 'ready', video: 'copy', audio: 'copy' });
  }
);

it('shares speech data across separated anchors, preserving attack and release under EQ', () => {
  const state = createQuickEditAdvancedState();
  state.ui.mode = 'advanced';
  state.ui.tracks.audio = true;
  state.audio.voiceoverSegments = buildReviewTimeMap(6, []);
  state.audio.voiceover = [
    {
      id: 'take',
      assetId: 'voice',
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
      duration: 3,
      timelineStart: 0,
      sourceOffset: 4,
      sourceAnchor: [0, 2, 4].map((start, offset) => ({
        start,
        end: start + 1,
        offset,
        duration: 1,
      })),
      audioProcessing: {
        version: 1,
        bypassed: false,
        effects: [createAudioEffectInstance('eq', 'ba954931-898c-4707-be69-f67ac9995fa4')],
      },
    },
  ];
  const phrases = [
    [3, 4],
    [4, 4.5],
    [4.8, 5.2],
    [6, 7],
    [7, 8],
  ].map(([start, end]) => ({
    start: start!,
    end: end!,
    gain: 1.1,
    clarity: true,
  }));
  state.audio.speechEnhancement = [{ kind: 'voiceover', id: 'take', denoise: false, phrases }];
  const effective = resolveQuickEditEffectiveState(state);
  const levels = phrases.map((phrase) => ({ ...phrase, clarity: false }));
  for (const clips of [effective.voiceover, buildQuickEditAudioPlan(effective)]) {
    expect(clips.map((clip) => clip.sourceOffset)).toEqual([4, 5, 6]);
    const sources = clips.map(
      (clip) => (clip.audioProcessing as ReviewSpeechProcessing).speechLevels!
    );
    expect(new Set(sources).size).toBe(1);
    expect(
      clips.map(({ sourceOffset, duration, playbackRate }, index) =>
        speechLevelsInRange(
          sources[index]!,
          sourceOffset,
          sourceOffset + duration * (playbackRate ?? 1)
        )
      )
    ).toEqual([[levels[1], levels[2]], [levels[2]], [levels[3]]]);
  }
  expect(phrases.every((phrase) => phrase.clarity)).toBe(true);
});

it('mixes an independent voice using its own master and applies a linked take only on the result clock', () => {
  const state = createQuickEditAdvancedState();
  state.ui.mode = 'advanced';
  state.ui.tracks.audio = true;
  const base = sequenceFixture(4);
  const voice = detachSequenceSound(base, 'screen', 'a1', 'voiceover', () => 'voice');
  const sequence = { ...base, sounds: voice.sounds };
  state.audio.laneVolumes = { voiceover: 0.3, music: 1 };
  state.audio.original.mutes = [{ id: 'm', kind: 'range', start: 2, end: 3, volume: 0 }];
  const mix = () =>
    createSequenceAudioPlan(
      sequence,
      resolveQuickEditEffectiveState(state, undefined, sequence).sequenceMix
    );
  expect(mix()(1).map((part) => part.volume)).toEqual([1, 0.3]);
  expect(mix()(2).map((part) => part.volume)).toEqual([0.3]);
  state.audio.roleModes = { voiceover: 'solo' };
  expect(mix()(1).map((part) => part.volume)).toEqual([0.3]);
  state.audio.roleModes = { voiceover: 'mute' };
  expect(mix()(1).map((part) => part.volume)).toEqual([1]);
});

it.each([false, true])(
  'projects keyed focus across the current cut with a saved audio map %s',
  (saveAudioMap) => {
    const state = createQuickEditAdvancedState();
    state.ui.mode = 'advanced';
    state.ui.tracks.zoom = true;
    const border = createQuickEditBorder();
    const { area, color, width, roundness, style } = border;
    const pose = { area, color, width, roundness, style };
    state.zoom = {
      enabled: true,
      regions: [
        {
          ...createQuickEditZoomRegion({ id: 'framing', at: 0, duration: 12 }),
          sourceAnchor: { start: 0, end: 12 },
          border,
          keys: [
            { id: 'before', at: 0, family: 'border', border: pose },
            { id: 'after', at: 0.75, family: 'border', border: pose },
          ],
        },
      ],
    };
    if (saveAudioMap) state.audio.voiceoverSegments = buildReviewTimeMap(12, []);
    const savedAudioMap = state.audio.voiceoverSegments;
    const focusTimeline = buildReviewTimeMap(12, [
      { id: 'cut', kind: 'cut', start: 4, end: 5, requestedStart: 4, requestedEnd: 5 },
    ]);
    const current = { ...state, focusTimeline };
    expect(resolveQuickEditEffectiveState(current).zoomRegions).toMatchObject([
      { id: 'framing', start: 0, end: 4, phaseClock: { offset: 0, rate: 1, duration: 12 } },
      {
        id: 'framing:slice:1',
        start: 4,
        end: 11,
        phaseClock: { offset: 5, rate: 1, duration: 12 },
      },
    ]);
    expect(current.audio.voiceoverSegments).toBe(savedAudioMap);
    const loaded = loadQuickEditAdvancedState(current);
    expect(loaded).not.toBeNull();
    expect(loaded?.focusTimeline).toBeUndefined();
  }
);

it.each(['music', 'voiceover'] as const)(
  'retains native %s phase across an independently running Freeze',
  (lane) => {
    const state = createQuickEditAdvancedState();
    state.ui.mode = 'advanced';
    state.ui.tracks.audio = true;
    const hold = {
      id: 'hold',
      kind: 'freeze' as const,
      start: 4,
      end: 4,
      requestedStart: 4,
      requestedEnd: 4,
      duration: 2,
      frameTime: 3.98,
      frameDuration: 0.04,
    };
    const scene = buildReviewTimeMap(12, [hold]);
    state.audio.voiceoverSegments = scene;
    const clip = {
      id: 'held',
      assetId: 'asset',
      timelineStart: 3.5,
      timeDomain: 'result' as const,
      duration: 4,
      sourceOffset: 2,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
      freezePlacement: anchorReviewVisual<ReviewVisualPlacement>({ start: 3.5, end: 7.5 }, scene)
        .visualAnchor!,
    };
    const { freezePlacement: _placement, timeDomain: _clock, ...sourceClip } = clip;
    state.audio[lane] = [
      clip,
      {
        ...clip,
        id: 'inside',
        timelineStart: 4.5,
        duration: 1,
        freezePlacement: anchorReviewVisual<ReviewVisualPlacement>({ start: 4.5, end: 5.5 }, scene)
          .visualAnchor!,
      },
      anchorReviewVoiceover(
        { ...sourceClip, id: 'later', timelineStart: 7, duration: 1 },
        buildReviewTimeMap(12, [])
      ),
    ];
    if (lane === 'voiceover')
      state.audio.original.mutes = [{ id: 'linked', kind: 'take', clipId: 'inside' }];
    const before = structuredClone(state.audio[lane]);
    const together = resolveQuickEditEffectiveState(state)[lane];
    expect(together).toMatchObject([
      { id: 'held', timelineStart: 3.5, duration: 4, sourceOffset: 2 },
      { id: 'inside', timelineStart: 4.5, duration: 1, sourceOffset: 2 },
      { id: 'later', timelineStart: 9, duration: 1, sourceOffset: 2 },
    ]);
    const independent = buildReviewAudioTimeMap(12, [{ ...hold, shiftAudio: false }]);
    expect(independent).toBeDefined();
    state.audioTimeline = independent!;
    expect(resolveQuickEditEffectiveState(state)[lane]).toMatchObject([
      { id: 'held', timelineStart: 3.5, duration: 4, sourceOffset: 2 },
      { id: 'inside', timelineStart: 4.5, duration: 1, sourceOffset: 2 },
      { id: 'later', timelineStart: 7, duration: 1, sourceOffset: 2 },
    ]);
    expect(state.audio[lane]).toEqual(before);
    expect(state.audio.voiceoverSegments).toBe(scene);
    if (lane === 'voiceover')
      expect(resolveQuickEditEffectiveState(state).originalAudio.ranges).toEqual([
        { id: 'source-envelope:0', start: 4.5, end: 5.5, volume: 0 },
      ]);
    delete state.audioTimeline;
    expect(resolveQuickEditEffectiveState(state)[lane]).toEqual(together);

    const cut = {
      id: 'cut',
      kind: 'cut' as const,
      start: 5,
      end: 5.25,
      requestedStart: 5,
      requestedEnd: 5.25,
    };
    state.audioTimeline = buildReviewAudioTimeMap(12, [{ ...hold, shiftAudio: false }, cut])!;
    const crossing = resolveQuickEditEffectiveState(state)[lane].filter((item) =>
      item.id.startsWith('held:')
    );
    expect(crossing).toMatchObject([
      { timelineStart: 3.5, duration: 1.5, sourceOffset: 2 },
      { timelineStart: 5, duration: 2.25, sourceOffset: 3.75 },
    ]);

    const { freezePlacement: _insidePlacement, ...legacyInside } = state.audio[lane][1]!;
    const baseline = createQuickEditAdvancedContent();
    baseline.audio[lane] = [legacyInside];
    baseline.audio.voiceoverSegments = scene;
    const current = {
      edits: [hold],
      annotations: [],
      canvasComments: [],
      advancedContent: baseline,
    };
    const off = { ...hold, shiftAudio: false };
    const operation = { id: 'off', at: 1, target: 'edit' as const, before: hold, after: off };
    const source = { duration: 12, width: 160, height: 90, size: 12, mimeType: 'video/webm' };
    const changed = applyReviewOperation(
      current,
      { ...operation, ...CANONICAL_REVIEW_EDIT_FLAGS },
      source
    );
    const saved = changed.advancedContent.audio[lane][0]!;
    expect(saved).toMatchObject({
      timelineStart: 4.5,
      duration: 1,
      sourceOffset: 2,
      freezePlacement: [{ freezeId: hold.id, start: 0.5, end: 1.5, offset: 0 }],
    });
    const restored = applyReviewOperation(
      changed,
      { ...operation, ...CANONICAL_REVIEW_EDIT_FLAGS, id: 'on', before: off, after: hold },
      source
    );
    expect(restored.advancedContent.audio[lane][0]).toEqual(saved);
  }
);

it('plays music to its displayed right edge across inserted video without shortening the tail', () => {
  const state = createQuickEditAdvancedState();
  state.ui.mode = 'advanced';
  state.ui.tracks.audio = true;
  const clip = anchorReviewVoiceover(
    {
      id: 'music',
      assetId: 'asset',
      timelineStart: 3,
      sourceOffset: 2,
      duration: 4,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 1,
    },
    buildReviewTimeMap(12, [])
  );
  state.audio.music = [clip];
  state.audio.voiceover = [{ ...clip, id: 'voice' }];
  const before = structuredClone(state);
  for (const length of [0.5, 2, 4]) {
    state.audio.voiceoverSegments = buildReviewTimeMap(12, [
      {
        id: 'hold',
        kind: 'freeze',
        start: 4,
        end: 4,
        requestedStart: 4,
        requestedEnd: 4,
        duration: length,
        frameTime: 3.98,
        frameDuration: 0.04,
      },
    ]);
    const effective = resolveQuickEditEffectiveState(state);
    expect(effective.music).toMatchObject([
      { timelineStart: 3, duration: 4 + length, sourceOffset: 2 },
    ]);
    expect(effective.voiceover).toMatchObject([{ timelineStart: 3, duration: 4, sourceOffset: 2 }]);
    const plan = buildQuickEditAudioPlan({ music: effective.music, voiceover: [] });
    const time = 7 + length - 0.25;
    expect(
      planQuickEditClipPlayback({ entry: plan[0]!, outputTime: time, audioNow: 100 })
    ).toMatchObject({
      when: 100,
      offset: 6 + length - 0.25,
      duration: 0.25,
    });
  }
  state.audio.voiceoverSegments = buildReviewTimeMap(12, []);
  expect(resolveQuickEditEffectiveState(state).music).toMatchObject([
    { timelineStart: 3, duration: 4 },
  ]);
  expect(state.audio.music).toEqual(before.audio.music);
});

it('keeps authored annotations editable while application is disabled and forces only video rendering', () => {
  const state = createQuickEditAdvancedState();
  state.annotationEffects = {
    enabled: true,
    instances: [
      {
        id: 'frame',
        snapshotId: 'effect:frame',
        enabled: true,
        start: 0,
        end: 2,
        attachment: 'content',
        transform: { x: 0.1, y: 0.2, width: 0.4, height: 0.3, rotation: 0 },
        controls: {},
        order: 0,
      },
    ],
  };
  const document = { edits: [], canvasComments: [] };
  expect(hasSuppressedAdvancedFeatures(state)).toBe(true);
  expect(resolveQuickEditEffectiveState(state).annotationEffects).toBeUndefined();
  state.ui.mode = 'advanced';
  expect(resolveQuickEditEffectiveState(state).annotationEffects).toBe(state.annotationEffects);
  expect(
    resolveQuickEditExportPlan({ document, advanced: state, audioProcessingAvailable: false })
  ).toEqual({
    kind: 'ready',
    video: 'render',
    audio: 'copy',
    reasons: ['annotation-effects'],
  });
  state.annotationEffects.enabled = false;
  expect(resolveQuickEditEffectiveState(state)).toMatchObject({
    annotationEffectsTrackVisible: true,
    annotationEffectsApplied: false,
  });
  expect(resolveQuickEditExportPlan({ document, advanced: state })).toMatchObject({
    video: 'copy',
  });
  state.annotationEffects.enabled = true;
  state.annotationEffects.instances[0]!.enabled = false;
  expect(resolveQuickEditExportPlan({ document, advanced: state })).toMatchObject({
    video: 'copy',
  });
  state.annotationEffects.instances[0]!.enabled = true;
  state.ui.tracks.annotationEffects = false;
  expect(resolveQuickEditEffectiveState(state).annotationEffects).toBeUndefined();
  expect(state.annotationEffects.instances).toHaveLength(1);
});

it('does not move an ordinary camera point when only the stored audio clock has a Freeze', () => {
  const state = createQuickEditAdvancedState();
  state.ui.mode = 'advanced';
  state.ui.tracks.webcam = true;
  const source = { width: 160, height: 90 };
  const webcam = createQuickEditWebcam('project-asset:camera', source, source);
  webcam.positions = [
    {
      id: 'original',
      time: 3,
      placement: webcam.placement,
      transition: { type: 'none', duration: 0 },
    },
  ];
  state.webcam = webcam;
  state.audio.voiceoverSegments = buildReviewTimeMap(8, [
    {
      id: 'stale-hold',
      kind: 'freeze',
      start: 1,
      end: 1,
      requestedStart: 1,
      requestedEnd: 1,
      duration: 2,
      frameTime: 0.98,
      frameDuration: 0.04,
    },
  ]);
  state.cameraTimeline = buildReviewCameraTimeMap(8, []);
  expect(resolveQuickEditEffectiveState(state).webcam?.positions[0]?.time).toBe(3);
});

it('hides the held source frame when the ordinary camera hide ends at Freeze insertion', () => {
  const state = createQuickEditAdvancedState();
  state.ui.mode = 'advanced';
  state.ui.tracks.webcam = true;
  const source = { width: 160, height: 90 };
  const webcam = createQuickEditWebcam('project-asset:camera', source, source);
  webcam.hiddenRanges = [{ id: 'secret', start: 1.8, end: 2 }];
  state.webcam = webcam;
  state.cameraTimeline = buildReviewCameraTimeMap(8, [
    {
      id: 'legacy-hold',
      kind: 'freeze',
      start: 2,
      end: 2,
      requestedStart: 2,
      requestedEnd: 2,
      duration: 2,
      frameTime: 1.96,
      frameDuration: 0.04,
    },
  ]);
  const resolved = resolveQuickEditEffectiveState(state).webcam!;
  expect(quickEditWebcamFrameAt(resolved, 1.96, 8, 3)).toBeNull();
  expect(quickEditWebcamFrameAt(resolved, 2.1, 8, 4.1)).not.toBeNull();
  expect(state.webcam.hiddenRanges).toEqual([{ id: 'secret', start: 1.8, end: 2 }]);
});

it('samples independent camera footage and layout on the scene clock across two Freezes', () => {
  const state = createQuickEditAdvancedState();
  state.ui.mode = 'advanced';
  state.ui.tracks.webcam = true;
  const size = { width: 160, height: 90 };
  const webcam = createQuickEditWebcam('project-asset:camera', size, size);
  webcam.hiddenRanges = [{ id: 'hide', start: 6, end: 6.5 }];
  const placement = { ...webcam.placement, x: 0.1 };
  webcam.positions = [
    { id: 'move', time: 7, placement, transition: { type: 'none', duration: 0 } },
  ];
  state.webcam = webcam;
  state.cameraTimeline = buildReviewCameraTimeMap(12, [
    {
      id: 'independent',
      kind: 'freeze',
      start: 4,
      end: 4,
      requestedStart: 4,
      requestedEnd: 4,
      duration: 2,
      frameTime: 3.98,
      frameDuration: 0.04,
      shiftCamera: false,
    },
    {
      id: 'together',
      kind: 'freeze',
      start: 8,
      end: 8,
      requestedStart: 8,
      requestedEnd: 8,
      duration: 1,
      frameTime: 7.98,
      frameDuration: 0.04,
    },
  ]);
  const resolved = resolveQuickEditEffectiveState(state).webcam!;
  expect(quickEditWebcamFrameAt(resolved, 3.98, 12, 4.5)?.time).toBe(4.5);
  expect(quickEditWebcamFrameAt(resolved, 4.25, 12, 6.25)).toBeNull();
  expect(quickEditWebcamFrameAt(resolved, 5.5, 12, 7.5)).toMatchObject({
    time: 7.5,
    placement,
  });
  expect(quickEditWebcamFrameAt(resolved, 7.98, 12, 10.25)?.time).toBe(10);
  expect(quickEditWebcamFrameAt(resolved, 8.5, 12, 11.5)?.time).toBe(10.5);
  expect(quickEditWebcamFrameAt(resolved, 10.5, 12, 13.5)).toBeNull();
  const capture = snapshotQuickEditWebcam(resolved);
  expect(capture).not.toBe(resolved);
  expect(quickEditWebcamFrameAt(capture, 3.98, 12, 4.5)?.time).toBe(4.5);
  expect(quickEditWebcamFrameAt(capture, 5.5, 12, 7.5)).toMatchObject({
    time: 7.5,
    placement,
  });
  expect(quickEditWebcamFrameAt(capture, 4.25, 12, 6.25)).toBeNull();
  expect(state.webcam.positions[0]?.time).toBe(7);
});

it('keeps the camera lane visible when application is disabled and retains its asset', () => {
  const state = createQuickEditAdvancedState();
  state.webcam = createQuickEditWebcam(
    'project-asset:camera',
    { width: 640, height: 480 },
    { width: 1920, height: 1080 }
  );
  const document = { edits: [], canvasComments: [] };
  expect(resolveQuickEditEffectiveState(state).webcam).toBeUndefined();
  expect(resolveQuickEditExportPlan({ document, advanced: state })).toMatchObject({
    video: 'copy',
  });
  expect(hasSuppressedAdvancedFeatures(state)).toBe(true);
  state.ui.mode = 'advanced';
  expect(resolveQuickEditEffectiveState(state)).toMatchObject({
    webcamTrackVisible: true,
    webcam: state.webcam,
  });
  expect(resolveQuickEditExportPlan({ document, advanced: state })).toMatchObject({
    video: 'render',
    reasons: ['webcam'],
  });
  state.webcam.enabled = false;
  expect(resolveQuickEditEffectiveState(state)).toMatchObject({ webcamTrackVisible: true });
  expect(resolveQuickEditEffectiveState(state).webcam).toBeUndefined();
  expect(resolveQuickEditExportPlan({ document, advanced: state })).toMatchObject({
    video: 'copy',
  });
  expect(state.webcam.assetId).toBe('project-asset:camera');
});

const advancedWithContent = (): QuickEditAdvancedState => ({
  ...createQuickEditAdvancedState(),
  ui: {
    mode: 'advanced',
    tracks: { actions: true, zoom: true, audio: true },
    overlaysVisible: true,
  },
  zoom: { enabled: true, regions: [] },
  background: {
    enabled: true,
    type: 'solid',
    color: '#000000ff',
    layout: { padding: 0, cornerRadius: 0 },
  },
});

it('keeps track visibility independent of mode and suppresses effects in basic mode', () => {
  const advanced = resolveQuickEditEffectiveFeatures(advancedWithContent());
  expect(advanced).toMatchObject({
    mode: 'advanced',
    actionsTrackVisible: true,
    zoomTrackVisible: true,
    audioTrackVisible: true,
    overlaysVisible: true,
    zoomApplied: true,
    backgroundApplied: true,
    originalAudioApplied: true,
    voiceoverApplied: true,
    musicApplied: true,
  });
  const basic = resolveQuickEditEffectiveFeatures({
    ...advancedWithContent(),
    ui: {
      mode: 'basic',
      tracks: { actions: true, zoom: true, audio: true },
      overlaysVisible: true,
    },
  });
  expect(basic).toMatchObject({
    mode: 'basic',
    actionsTrackVisible: false,
    zoomTrackVisible: false,
    audioTrackVisible: false,
    overlaysVisible: false,
    zoomApplied: false,
    backgroundApplied: false,
    originalAudioApplied: true,
  });
});

it('reports suppressed advanced content for the basic-mode hint', () => {
  expect(hasSuppressedAdvancedFeatures(createQuickEditAdvancedState())).toBe(false);
  const state = advancedWithContent();
  state.ui.mode = 'basic';
  expect(hasSuppressedAdvancedFeatures(state)).toBe(true);
  const musicOnly = createQuickEditAdvancedState();
  musicOnly.audio.music = [musicStub()];
  expect(hasSuppressedAdvancedFeatures(musicOnly)).toBe(true);
});

it('returns the applied configuration for stage, mixer, and exporter (R04)', () => {
  const stored = advancedWithContent();
  stored.zoom = { enabled: true, regions: [regionStub()] };
  stored.audio.original = { muted: true, volume: 0.5 };
  stored.audio.voiceover = [voiceClipStub()];
  const advanced = resolveQuickEditEffectiveState(stored);
  expect(advanced.zoomRegions).toEqual(stored.zoom.regions);
  expect(advanced.background).toEqual(stored.background);
  expect(advanced.originalAudio).toEqual({ muted: true, volume: 0.5 });
  expect(advanced.voiceover).toEqual(stored.audio.voiceover);

  const basic = resolveQuickEditEffectiveState({ ...stored, ui: { ...stored.ui, mode: 'basic' } });
  expect(basic.zoomRegions).toEqual([]);
  expect(basic.background).toEqual({ enabled: false });
  expect(basic.originalAudio).toEqual(stored.audio.original);
  expect(basic.voiceover).toEqual([]);
  expect(basic.music).toEqual([]);

  // Hidden effect lanes are suppressed without changing the stored content.
  const hidden = resolveQuickEditEffectiveState({
    ...stored,
    ui: { ...stored.ui, tracks: { actions: true, zoom: false, audio: false } },
  });
  expect(hidden.zoomRegions).toEqual([]);
  expect(hidden.background).toEqual(stored.background);

  // Dormant placements stay stored but never apply.
  const dormantStored = resolveQuickEditEffectiveState({
    ...stored,
    zoom: {
      enabled: true,
      regions: [...stored.zoom.regions, { ...regionStub(), dormant: true }],
    },
    audio: {
      ...stored.audio,
      voiceover: [...stored.audio.voiceover, { ...voiceClipStub(), dormant: true }],
    },
  });
  expect(dormantStored.zoomRegions).toEqual(stored.zoom.regions);
  expect(dormantStored.voiceover).toEqual(stored.audio.voiceover);
});

function musicStub() {
  return {
    id: 'm',
    assetId: 'asset:m',
    timelineStart: 0,
    sourceOffset: 0,
    duration: 1,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
  };
}

it('plans render requirements and audio-only processing from applied changes', () => {
  const document = { edits: [], canvasComments: [] };
  const state = advancedWithContent();
  state.zoom = { enabled: true, regions: [regionStub()] };
  const visual = resolveQuickEditExportPlan({
    document,
    advanced: state,
  });
  expect(visual).toMatchObject({
    kind: 'ready',
    video: 'render',
    audio: 'copy',
    reasons: ['zoom', 'background'],
  });
  expect(
    resolveQuickEditExportPlan({
      document,
      advanced: state,
      videoRenderAvailable: false,
    })
  ).toMatchObject({ kind: 'unavailable', reasons: ['video-encoder'] });

  const visualWithAudio = advancedWithContent();
  visualWithAudio.audio.music = [musicStub()];
  expect(
    resolveQuickEditExportPlan({
      document,
      advanced: visualWithAudio,
    })
  ).toMatchObject({
    kind: 'ready',
    video: 'render',
    audio: 'process',
    reasons: ['background', 'music'],
  });
  expect(
    resolveQuickEditExportPlan({
      document,
      advanced: visualWithAudio,
      videoRenderAvailable: false,
    })
  ).toMatchObject({
    kind: 'unavailable',
    reasons: ['video-encoder', 'music'],
  });

  const voice = advancedWithContent();
  voice.background = { enabled: false };
  voice.zoom = { enabled: false, regions: [] };
  voice.audio.voiceover = [voiceClipStub()];
  expect(resolveQuickEditExportPlan({ document, advanced: voice })).toMatchObject({
    kind: 'ready',
    video: 'copy',
    audio: 'process',
    reasons: ['voiceover'],
  });
  expect(
    resolveQuickEditExportPlan({
      document,
      advanced: voice,
      audioProcessingAvailable: false,
    })
  ).toMatchObject({ kind: 'unavailable', reasons: ['audio-encoder'] });

  const original = advancedWithContent();
  original.zoom = { enabled: false, regions: [] };
  original.background = { enabled: false };
  original.audio.original = { muted: false, volume: 1.5 };
  expect(resolveQuickEditExportPlan({ document, advanced: original })).toMatchObject({
    kind: 'ready',
    audio: 'process',
    reasons: ['original-audio'],
  });

  const none = advancedWithContent();
  none.zoom = { enabled: false, regions: [] };
  none.background = { enabled: false };
  expect(resolveQuickEditExportPlan({ document, advanced: none })).toMatchObject({
    kind: 'ready',
    video: 'copy',
    audio: 'copy',
    reasons: [],
  });
});

it('ignores legacy frame comments when choosing an export path', () => {
  const document = (renderToVideo: boolean, visible = true) => ({
    edits: [],
    canvasComments: [{ ...createCanvasComment({ id: 'c', at: 0 }), renderToVideo, visible }],
  });
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  expect(
    resolveQuickEditExportPlan({
      document: document(true),
      advanced,
      videoRenderAvailable: false,
    })
  ).toMatchObject({ kind: 'ready', video: 'copy', reasons: [] });
  for (const candidate of [document(true), document(false), document(true, false)])
    expect(resolveQuickEditExportPlan({ document: candidate, advanced })).toMatchObject({
      kind: 'ready',
      video: 'copy',
      audio: 'copy',
      reasons: [],
    });
  const overlaysHidden = {
    ...advanced,
    ui: { ...advanced.ui, overlaysVisible: false },
  };
  expect(
    resolveQuickEditExportPlan({ document: document(true), advanced: overlaysHidden })
  ).toMatchObject({ kind: 'ready', video: 'copy', audio: 'copy', reasons: [] });
});

it('lets the basic path export basic changes even with stored advanced settings', () => {
  const basic = advancedWithContent();
  basic.ui.mode = 'basic';
  expect(
    resolveQuickEditExportPlan({
      document: {
        edits: [{ kind: 'cut', start: 0, end: 1 } as never],
        canvasComments: [],
      },
      advanced: basic,
    })
  ).toMatchObject({ kind: 'ready', video: 'copy', audio: 'copy', reasons: [] });
});

function regionStub() {
  return {
    id: 'z',
    start: 1,
    end: 2,
    transform: { scale: 1.5, centerX: 0.5, centerY: 0.5 },
    enter: { type: 'ease-in-out' as const, duration: 0.3 },
    exit: { type: 'ease-in-out' as const, duration: 0.3 },
  };
}

function voiceClipStub() {
  return { ...musicStub(), id: 'v' };
}

it('temporarily excludes burned overlays in basic mode without deleting them', () => {
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'basic';
  const comment = createCanvasComment({ id: 'overlay', at: 0, position: { x: 0.5, y: 0.5 } });
  expect(resolveQuickEditEffectiveFeatures(advanced).overlaysVisible).toBe(false);
  expect(
    resolveQuickEditExportPlan({ document: { edits: [], canvasComments: [comment] }, advanced })
  ).toMatchObject({ video: 'copy', reasons: [] });
  expect(comment.renderToVideo).toBe(true);
});

it('renders exact cuts between keyframes even after returning to basic mode', () => {
  const advanced = createQuickEditAdvancedState();
  const document = {
    canvasComments: [],
    edits: [
      {
        id: 'cut',
        kind: 'cut' as const,
        start: 0.3,
        end: 1.4,
        requestedStart: 0.3,
        requestedEnd: 1.4,
      },
    ],
  };
  for (const mode of ['basic', 'advanced'] as const) {
    advanced.ui.mode = mode;
    expect(
      resolveQuickEditExportPlan({
        advanced,
        document,
        videoCopyBoundaries: [0, 2, 4],
        videoRenderAvailable: true,
      })
    ).toMatchObject({ video: 'render', reasons: ['precise-edits'] });
    expect(
      resolveQuickEditExportPlan({
        advanced,
        document,
        videoCopyBoundaries: [0, 2, 4],
        videoRenderAvailable: false,
      })
    ).toEqual({ kind: 'unavailable', reasons: ['video-encoder'] });
    expect(
      resolveQuickEditExportPlan({
        advanced,
        document: { ...document, edits: [{ ...document.edits[0]!, start: 0, end: 2 }] },
        videoCopyBoundaries: [0, 2, 4],
      })
    ).toMatchObject({ video: 'copy' });
  }
});

it('suppresses disabled focus and added audio in preview/export while retaining original audio', () => {
  const state = advancedWithContent();
  state.zoom.regions = [regionStub()];
  state.background = { enabled: false };
  state.audio.voiceover = [voiceClipStub()];
  state.audio.music = [musicStub()];
  state.audio.original = { muted: true, volume: 0.4 };
  const content = structuredClone({ zoom: state.zoom, audio: state.audio });
  state.ui.tracks.zoom = false;
  state.ui.tracks.audio = false;
  const applied = resolveQuickEditEffectiveState(state);
  expect(applied).toMatchObject({
    zoomApplied: false,
    voiceoverApplied: false,
    musicApplied: false,
    zoomRegions: [],
    voiceover: [],
    music: [],
    originalAudio: state.audio.original,
  });
  expect(
    resolveQuickEditExportPlan({ advanced: state, document: { edits: [], canvasComments: [] } })
  ).toEqual({ kind: 'ready', video: 'copy', audio: 'process', reasons: ['original-audio'] });
  state.audio.original = { muted: false, volume: 1 };
  expect(
    resolveQuickEditExportPlan({
      advanced: state,
      document: { edits: [], canvasComments: [] },
      audioProcessingAvailable: false,
      videoRenderAvailable: false,
    })
  ).toEqual({ kind: 'ready', video: 'copy', audio: 'copy', reasons: [] });
  state.audio.original = content.audio.original;
  state.ui.tracks.zoom = true;
  state.ui.tracks.audio = true;
  expect(resolveQuickEditEffectiveState(state)).toMatchObject({
    zoomRegions: content.zoom.regions,
    voiceover: content.audio.voiceover,
    music: content.audio.music,
  });
  expect({ zoom: state.zoom, audio: state.audio }).toEqual(content);
});

it('renders configured cut transitions in advanced mode and suppresses them to packet copy in basic mode', () => {
  const advanced = createQuickEditAdvancedState();
  const document = {
    canvasComments: [],
    edits: [
      {
        id: 'cut',
        kind: 'cut' as const,
        start: 2,
        end: 4,
        requestedStart: 2,
        requestedEnd: 4,
        transition: { type: 'dissolve' as const, before: 0.5, after: 0.5 },
      },
    ],
  };
  const videoCopyBoundaries = [0, 2, 4, 6];

  advanced.ui.mode = 'advanced';
  expect(
    resolveQuickEditExportPlan({
      document,
      advanced,
      videoRenderAvailable: true,
      videoCopyBoundaries,
    })
  ).toMatchObject({
    kind: 'ready',
    video: 'render',
    audio: 'copy',
    reasons: ['cut-transition'],
  });
  expect(
    resolveQuickEditExportPlan({
      document,
      advanced,
      videoRenderAvailable: false,
      videoCopyBoundaries,
    })
  ).toMatchObject({
    kind: 'unavailable',
    reasons: ['video-encoder'],
  });

  advanced.ui.mode = 'basic';
  expect(
    resolveQuickEditExportPlan({
      document,
      advanced,
      videoRenderAvailable: true,
      videoCopyBoundaries,
    })
  ).toEqual({
    kind: 'ready',
    video: 'copy',
    audio: 'copy',
    reasons: [],
  });
  expect(
    resolveQuickEditExportPlan({
      document,
      advanced,
      videoRenderAvailable: false,
      videoCopyBoundaries,
    })
  ).toEqual({
    kind: 'ready',
    video: 'copy',
    audio: 'copy',
    reasons: [],
  });
});

it('applies Basic original gain independently of suppressed visuals and added audio', () => {
  const state = advancedWithContent();
  state.ui.mode = 'basic';
  state.audio.original = {
    muted: false,
    volume: 0.5,
    ranges: [{ id: 'quiet', start: 1, end: 2, volume: 0 }],
  };
  state.audio.music = [musicStub()];
  state.audio.voiceover = [voiceClipStub()];
  const document = { edits: [], canvasComments: [] };
  expect(resolveQuickEditEffectiveState(state)).toMatchObject({
    originalAudio: state.audio.original,
    voiceover: [],
    music: [],
    zoomRegions: [],
    background: { enabled: false },
  });
  expect(
    resolveQuickEditExportPlan({ document, advanced: state, videoRenderAvailable: false })
  ).toEqual({
    kind: 'ready',
    video: 'copy',
    audio: 'process',
    reasons: ['original-audio'],
  });
  expect(
    resolveQuickEditExportPlan({ document, advanced: state, audioProcessingAvailable: false })
  ).toEqual({
    kind: 'unavailable',
    reasons: ['audio-encoder'],
  });
  const originalOnly = createQuickEditAdvancedState();
  originalOnly.audio.original = state.audio.original;
  expect(hasSuppressedAdvancedFeatures(originalOnly)).toBe(false);
  originalOnly.audio.original = { muted: false, volume: 1 };
  expect(
    resolveQuickEditExportPlan({
      document,
      advanced: originalOnly,
      audioProcessingAvailable: false,
    })
  ).toEqual({
    kind: 'ready',
    video: 'copy',
    audio: 'copy',
    reasons: [],
  });
});

it('suppresses action presentations independently of their visible lane and keeps legacy defaults', () => {
  const state = advancedWithContent();
  state.background = { enabled: false };
  expect(resolveQuickEditEffectiveFeatures(state).actionsApplied).toBe(true);
  state.actionsEnabled = false;
  expect(resolveQuickEditEffectiveFeatures(state)).toMatchObject({
    actionsApplied: false,
    actionsTrackVisible: true,
  });
  state.actionsEnabled = true;
  state.ui.tracks.actions = false;
  expect(resolveQuickEditEffectiveFeatures(state)).toMatchObject({
    actionsApplied: false,
    actionsTrackVisible: true,
  });
  state.ui.tracks.actions = true;
  state.ui.mode = 'basic';
  expect(resolveQuickEditEffectiveFeatures(state).actionsApplied).toBe(false);
});

it('hidden camera is not rendered even if its authored enablement is true', () => {
  const state = advancedWithContent();
  state.webcam = createQuickEditWebcam(
    'project-asset:camera',
    { width: 640, height: 480 },
    { width: 1920, height: 1080 }
  );
  state.ui.tracks.webcam = false;
  expect(resolveQuickEditEffectiveState(state)).toMatchObject({
    webcamTrackVisible: false,
    webcamApplied: false,
  });
  expect(resolveQuickEditEffectiveState(state).webcam).toBeUndefined();
  state.ui.tracks.webcam = true;
  expect(resolveQuickEditEffectiveState(state).webcam).toEqual(state.webcam);
});

it('validates optional track flags and preserves the absent legacy history shape', () => {
  const state = createQuickEditAdvancedState();
  expect(loadQuickEditAdvancedState(state)).toEqual(state);
  expect(
    loadQuickEditAdvancedContentState(reviewAdvancedContentBaseline(state))
  ).not.toHaveProperty('actionsEnabled');
  state.actionsEnabled = false;
  state.ui.tracks.webcam = false;
  state.ui.advancedTracksInitialized = true;
  expect(loadQuickEditAdvancedState(state)).toEqual(state);
  expect(loadQuickEditAdvancedContentState(reviewAdvancedContentBaseline(state))).toHaveProperty(
    'actionsEnabled',
    false
  );
  for (const invalid of [null, 'false', 0, {}]) {
    expect(loadQuickEditAdvancedState({ ...state, actionsEnabled: invalid })).toBeNull();
    expect(
      loadQuickEditAdvancedState({
        ...state,
        ui: { ...state.ui, advancedTracksInitialized: invalid },
      })
    ).toBeNull();
    expect(
      loadQuickEditAdvancedContentState({
        ...reviewAdvancedContentBaseline(state),
        actionsEnabled: invalid,
      })
    ).toBeNull();
    expect(
      loadQuickEditAdvancedState({
        ...state,
        ui: { ...state.ui, tracks: { ...state.ui.tracks, webcam: invalid } },
      })
    ).toBeNull();
  }
});

it('applies watermark consistently in advanced preview/export and retains it while basic', () => {
  const state = createQuickEditAdvancedState();
  state.watermark = { ...createQuickEditWatermark('Text'), mode: 'text' };
  const document = { edits: [], canvasComments: [] };
  expect(resolveQuickEditEffectiveFeatures(state).watermarkApplied).toBe(false);
  expect(resolveQuickEditEffectiveState(state).watermark).toBeUndefined();
  expect(resolveQuickEditExportPlan({ advanced: state, document })).toMatchObject({
    video: 'copy',
  });
  expect(hasSuppressedAdvancedFeatures(state)).toBe(true);
  state.ui.mode = 'advanced';
  expect(resolveQuickEditEffectiveState(state).watermark).toEqual(state.watermark);
  expect(resolveQuickEditExportPlan({ advanced: state, document })).toMatchObject({
    video: 'render',
    reasons: ['watermark'],
  });
  state.watermark.mode = 'none';
  expect(resolveQuickEditEffectiveState(state).watermark).toBeUndefined();
  expect(resolveQuickEditExportPlan({ advanced: state, document })).toMatchObject({
    video: 'copy',
  });
  expect(state.watermark.text.value).toBe('Text');
});

it('keeps image acquisition neutral until a logo is selected and never hides a referenced logo failure', () => {
  const state = createQuickEditAdvancedState();
  state.ui.mode = 'advanced';
  state.watermark = { ...createQuickEditWatermark('Text'), mode: 'image' };
  const document = { edits: [], canvasComments: [] };
  expect(resolveQuickEditEffectiveFeatures(state).watermarkApplied).toBe(false);
  expect(resolveQuickEditExportPlan({ advanced: state, document })).toMatchObject({
    video: 'copy',
  });
  state.watermark.image = {
    assetId: 'project-asset:missing',
    width: 200,
    height: 100,
    size: 0.2,
    opacity: 0.5,
  };
  expect(resolveQuickEditEffectiveState(state).watermark?.image?.assetId).toBe(
    'project-asset:missing'
  );
  expect(resolveQuickEditExportPlan({ advanced: state, document })).toMatchObject({
    video: 'render',
  });
});

it('suppresses presentation processing in Basic while retaining authored defaults and dormant resources', async () => {
  const { createNewWorkspacePresentationSettings } = await import('./presentation');
  const state = createQuickEditAdvancedState();
  state.presentation = createNewWorkspacePresentationSettings();
  const saved = structuredClone(state.presentation);
  expect(resolveQuickEditEffectiveState(state).presentation).toBeUndefined();
  expect(resolveQuickEditEffectiveFeatures(state).presentationApplied).toBe(false);
  expect(hasSuppressedAdvancedFeatures(state)).toBe(true);
  state.ui.mode = 'advanced';
  expect(resolveQuickEditEffectiveState(state).presentation).toEqual(saved);
  state.ui.mode = 'basic';
  expect(state.presentation).toEqual(saved);
  expect(
    resolveQuickEditExportPlan({ document: { edits: [], canvasComments: [] }, advanced: state })
  ).toMatchObject({ video: 'copy', audio: 'copy' });
});

it('routes outer fades and sequence bookends independently from global audio processing', async () => {
  const { createNeutralPresentationSettings } = await import('./presentation');
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  advanced.presentation = createNeutralPresentationSettings();
  const args = { advanced, document: { edits: [], canvasComments: [] } };
  expect(resolveQuickEditExportPlan(args)).toMatchObject({ video: 'copy', audio: 'copy' });
  advanced.presentation.fadeIn.enabled = true;
  expect(resolveQuickEditExportPlan(args)).toMatchObject({
    video: 'render',
    audio: 'copy',
    reasons: ['presentation'],
  });
  advanced.presentation.audioFade = true;
  expect(resolveQuickEditExportPlan(args)).toMatchObject({
    video: 'render',
    audio: 'process',
    reasons: ['presentation'],
  });
  advanced.presentation.fadeIn.enabled = false;
  expect(resolveQuickEditExportPlan(args)).toMatchObject({ video: 'copy', audio: 'copy' });
  advanced.presentation.intro = {
    mode: 'image',
    image: {
      assetId: 'project-asset:still',
      width: 20,
      height: 10,
      duration: 3,
      fit: 'contain',
      fillColor: '#000000ff',
      crop: { panX: 0, panY: 0 },
    },
  };
  expect(resolveQuickEditExportPlan(args)).toMatchObject({
    video: 'render',
    audio: 'process',
    reasons: ['presentation'],
  });
  advanced.presentation.intro = { mode: 'none', image: advanced.presentation.intro.image };
  expect(resolveQuickEditExportPlan(args)).toMatchObject({ video: 'copy', audio: 'copy' });
  advanced.presentation.fadeOut = { enabled: true, duration: 0 };
  expect(resolveQuickEditExportPlan(args)).toMatchObject({ video: 'copy', audio: 'copy' });
});

it('defers unknown sequence audio capability but blocks a confirmed composed audio track', async () => {
  const { createNewWorkspacePresentationSettings } = await import('./presentation');
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  advanced.presentation = { ...createNewWorkspacePresentationSettings(), audioFade: true };
  const args = {
    advanced,
    document: { edits: [], canvasComments: [] },
    audioProcessingAvailable: false,
  };
  expect(resolveQuickEditExportPlan(args)).toMatchObject({
    kind: 'ready',
    video: 'render',
    audio: 'process',
  });
  expect(resolveQuickEditExportPlan({ ...args, presentationAudioPresent: false })).toMatchObject({
    kind: 'ready',
  });
  expect(resolveQuickEditExportPlan({ ...args, presentationAudioPresent: true })).toEqual({
    kind: 'unavailable',
    reasons: ['audio-encoder'],
  });
  expect(resolveQuickEditExportPlan({ ...args, videoRenderAvailable: false })).toMatchObject({
    kind: 'unavailable',
    reasons: expect.arrayContaining(['video-encoder']),
  });
  advanced.ui.mode = 'basic';
  expect(resolveQuickEditExportPlan({ ...args, presentationAudioPresent: true })).toEqual({
    kind: 'ready',
    video: 'copy',
    audio: 'copy',
    reasons: [],
  });
});

it('admits alpha replacement metadata without another audio lane or implicit gain', async () => {
  const { resolveQuickEditEffectiveState } = await import('./effective');
  const state = createQuickEditAdvancedState();
  state.ui.mode = 'advanced';
  state.ui.tracks.audio = false;
  state.audio.originalSpeech = {
    enabled: true,
    transcript: {
      version: 1,
      phrases: [],
      replacements: [
        {
          id: 'accepted',
          phraseId: 'p',
          start: 2,
          end: 8,
          duration: 4,
          enabled: true,
          originalVolume: 0.25,
          assetId: 'project-asset:accepted',
          revision: 0,
          text: 'accepted',
          textSignature: 'test',
          profile: { modelId: 'tts', voiceId: 'voice', responseFormat: 'wav' },
        },
      ],
    },
  };
  const before = structuredClone(state);
  for (const mode of ['advanced', 'basic'] as const) {
    state.ui.mode = mode;
    const effective = resolveQuickEditEffectiveState(state);
    expect(effective.voiceover).toEqual([]);
    expect(effective.music).toEqual([]);
    expect(effective.originalAudio).toEqual(before.audio.original);
    expect(effective).not.toHaveProperty('revoice');
    expect(effective).not.toHaveProperty('automaticOriginalRanges');
    expect(
      resolveQuickEditExportPlan({ advanced: state, document: { edits: [], canvasComments: [] } })
    ).toEqual({ kind: 'ready', video: 'copy', audio: 'copy', reasons: [] });
    expect(state.audio).toEqual(before.audio);
  }
});

it.each(['basic', 'advanced'] as const)(
  'applies source color independently of %s presentation and forces rendered export only for active filters',
  (mode) => {
    const state = createQuickEditAdvancedState();
    state.ui.mode = mode;
    const color = createSourceImageFilter('color', 'color');
    if (color.kind !== 'color') throw new Error('Expected color.');
    state.sourceFilters = { version: 1, filters: [color] };
    const document = { edits: [], canvasComments: [] };
    expect(resolveQuickEditEffectiveState(state).sourceFilters).toEqual(state.sourceFilters);
    expect(resolveQuickEditExportPlan({ advanced: state, document })).toEqual({
      kind: 'ready',
      video: 'copy',
      audio: 'copy',
      reasons: [],
    });
    color.parameters.exposure = 1;
    expect(resolveQuickEditExportPlan({ advanced: state, document })).toEqual({
      kind: 'ready',
      video: 'render',
      audio: 'copy',
      reasons: ['source-filters'],
    });
    expect(
      resolveQuickEditExportPlan({ advanced: state, document, videoRenderAvailable: false })
    ).toMatchObject({ kind: 'unavailable' });
    color.enabled = false;
    expect(resolveQuickEditExportPlan({ advanced: state, document })).toEqual({
      kind: 'ready',
      video: 'copy',
      audio: 'copy',
      reasons: [],
    });
  }
);

it('requires audio encoding for active original processing and preserves packet-copy for explicit bypass', () => {
  const advanced = createQuickEditAdvancedState();
  advanced.audio.original.audioProcessing = {
    version: 1,
    bypassed: false,
    effects: [createAudioEffectInstance('eq', 'b1b80118-71a9-4e59-89d2-a95ba0139aa1')],
  };
  const document = { edits: [], canvasComments: [] };
  expect(
    resolveQuickEditExportPlan({ document, advanced, audioProcessingAvailable: true })
  ).toMatchObject({ audio: 'process' });
  advanced.audio.original.audioProcessing.bypassed = true;
  expect(
    resolveQuickEditExportPlan({ document, advanced, audioProcessingAvailable: true })
  ).toMatchObject({ audio: 'copy' });
});

it.each([false, true])(
  'prepares authored cursor observations for 3D with facts input %s',
  async (withFacts) => {
    const { createQuickEditZoomRegion } = await import('./zoom');
    const { evaluateQuickEditCameraAtTime } = await import('./scene');
    const state = createQuickEditAdvancedState();
    state.ui.mode = 'advanced';
    state.ui.tracks.zoom = true;
    state.cursorFocusPath = {
      version: 1,
      mode: 'fixed',
      smoothing: 0,
      sensitivity: 0.5,
      gapPolicy: 'hold',
      segments: [
        {
          id: 'cursor',
          binding: { kind: 'project' },
          start: 0,
          end: 4,
          keys: [
            {
              id: 'left',
              time: 0,
              x: 0.1,
              y: 0.5,
              anchor: 'manual',
              authored: true,
              interpolation: 'linear',
            },
            {
              id: 'right',
              time: 4,
              x: 0.9,
              y: 0.5,
              anchor: 'manual',
              authored: true,
              interpolation: 'linear',
            },
          ],
        },
      ],
    };
    state.zoom = {
      enabled: true,
      regions: [
        {
          ...createQuickEditZoomRegion({ id: '3d', at: 0, duration: 4 }),
          effect: '3d',
          followCursor: false,
          cursorComposition: { mode: 'orbit', amount: 0.5, smoothness: 0 },
        },
      ],
    };
    const effective = resolveQuickEditEffectiveState(
      state,
      withFacts ? { facts: null, source: { width: 1280, height: 720, duration: 4 } } : undefined
    );
    expect(effective.zoomRegions[0]?.cursorFocus).toBeDefined();
    const left = evaluateQuickEditCameraAtTime(effective.zoomRegions, 1),
      right = evaluateQuickEditCameraAtTime(effective.zoomRegions, 3);
    expect(left.scale).toBe(1);
    expect(right.scale).toBe(1);
    expect(left.spatial?.rotation).toBeDefined();
    expect(left.spatial?.rotation).not.toEqual(right.spatial?.rotation);
    const zero = {
      ...effective.zoomRegions[0]!,
      cursorComposition: { mode: 'orbit' as const, amount: 0, smoothness: 0 },
      perspective: { enabled: true, rotateX: 20, rotateY: 30, rotateZ: 0, strength: 1 },
    };
    expect(evaluateQuickEditCameraAtTime([zero], 2).spatial).toBeUndefined();
  }
);

it('renders boundary freezes in Advanced and copies through in Simple', () => {
  const advanced = createQuickEditAdvancedState();
  const document = {
    canvasComments: [],
    edits: [
      {
        id: 'hold',
        kind: 'freeze' as const,
        start: 2,
        end: 2,
        requestedStart: 2,
        requestedEnd: 2,
        duration: 2,
        frameTime: 2,
        frameDuration: 0.04,
      },
    ],
  };
  const args = { advanced, document, videoCopyBoundaries: [0, 2, 4] };

  advanced.ui.mode = 'basic';
  expect(resolveQuickEditExportPlan(args)).toEqual({
    kind: 'ready',
    video: 'copy',
    audio: 'copy',
    reasons: [],
  });
  expect(resolveQuickEditExportPlan({ ...args, videoRenderAvailable: false })).toEqual({
    kind: 'ready',
    video: 'copy',
    audio: 'copy',
    reasons: [],
  });

  advanced.ui.mode = 'advanced';
  expect(resolveQuickEditExportPlan(args)).toMatchObject({
    kind: 'ready',
    video: 'render',
    audio: 'copy',
    reasons: ['freeze-frame'],
  });
  expect(resolveQuickEditExportPlan({ ...args, videoRenderAvailable: false })).toMatchObject({
    kind: 'unavailable',
    reasons: ['video-encoder'],
  });
});

it('applies source styles only in advanced mode and renders frames only for visible slices', () => {
  const style = createQuickEditSourceStyle({
    id: 'style-1',
    placement: { start: 2, end: 5, visualAnchor: anchorReviewVisualSource({ start: 2, end: 5 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'solid',
        color: '#223344ff',
        layout: { padding: 16, cornerRadius: 8 },
      },
    },
  })!;
  const state = createQuickEditAdvancedState();
  state.sourceStyles = [style];
  const document = { edits: [], canvasComments: [] };

  expect(hasSuppressedAdvancedFeatures(state)).toBe(true);
  expect(resolveQuickEditEffectiveState(state).sourceStyles).toBeUndefined();
  expect(resolveQuickEditExportPlan({ document, advanced: state })).toMatchObject({
    kind: 'ready',
    video: 'copy',
    audio: 'copy',
  });

  state.ui.mode = 'advanced';
  expect(resolveQuickEditEffectiveState(state).sourceStyles).toEqual([style]);
  expect(resolveQuickEditExportPlan({ document, advanced: state })).toEqual({
    kind: 'ready',
    video: 'render',
    audio: 'copy',
    reasons: ['source-style'],
  });

  // A style completely hidden by a cut does not force frame rendering on its own.
  state.audio.voiceoverSegments = buildReviewTimeMap(10, [
    {
      id: 'cut-all',
      kind: 'cut',
      start: 1,
      end: 6,
      requestedStart: 1,
      requestedEnd: 6,
    },
  ]);
  expect(resolveQuickEditExportPlan({ document, advanced: state })).toMatchObject({
    kind: 'ready',
    video: 'copy',
    audio: 'copy',
  });
});

it('projects effective edits for basic vs advanced mode without mutating persisted edits', () => {
  const plainCut = {
    id: 'cut-plain',
    kind: 'cut' as const,
    start: 0,
    end: 2,
    requestedStart: 0,
    requestedEnd: 2,
  };
  const cutWithTransition = {
    id: 'cut-join',
    kind: 'cut' as const,
    start: 2,
    end: 4,
    requestedStart: 2,
    requestedEnd: 4,
    transition: { type: 'dissolve' as const, before: 0.3, after: 0.3 },
  };
  const standaloneTransition = {
    id: 'trans-1',
    kind: 'transition' as const,
    start: 5,
    end: 6,
    split: 5.5,
    requestedStart: 5,
    requestedEnd: 6,
    effect: { type: 'dissolve' as const },
  };
  const freeze = {
    id: 'freeze-1',
    kind: 'freeze' as const,
    start: 7,
    end: 7,
    requestedStart: 7,
    requestedEnd: 7,
    duration: 2,
    frameTime: 6.96,
    frameDuration: 0.04,
  };
  const speed = {
    id: 'speed-1',
    kind: 'speed' as const,
    start: 8,
    end: 10,
    requestedStart: 8,
    requestedEnd: 10,
    rate: 2 as const,
    audio: 'speed' as const,
  };

  // Basic-only projects keep exact reference identity and report no suppressed advanced edits.
  const basicOnly = [plainCut, speed];
  expect(hasSuppressedAdvancedEdits(basicOnly)).toBe(false);
  expect(resolveQuickEditEffectiveEdits(basicOnly, 'basic')).toBe(basicOnly);

  const mixed = [plainCut, cutWithTransition, standaloneTransition, freeze, speed];
  expect(hasSuppressedAdvancedEdits(mixed)).toBe(true);
  expect(resolveQuickEditEffectiveEdits(mixed, 'advanced')).toBe(mixed);

  const projected = resolveQuickEditEffectiveEdits(mixed, 'basic');
  expect(projected).toEqual([
    plainCut,
    { id: 'cut-join', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 },
    speed,
  ]);
  expect(cutWithTransition.transition).toEqual({ type: 'dissolve', before: 0.3, after: 0.3 });

  // Export plan copies video in basic mode when only hidden freeze/transition/cut-transition exist.
  const state = createQuickEditAdvancedState();
  state.ui.mode = 'basic';
  expect(hasSuppressedAdvancedFeatures(state, basicOnly)).toBe(false);
  expect(hasSuppressedAdvancedFeatures(state, [freeze])).toBe(true);
  expect(hasSuppressedAdvancedFeatures(state, [standaloneTransition])).toBe(true);
  expect(hasSuppressedAdvancedFeatures(state, [cutWithTransition])).toBe(true);
  expect(
    resolveQuickEditExportPlan({
      document: { edits: [cutWithTransition, standaloneTransition, freeze], canvasComments: [] },
      advanced: state,
      videoCopyBoundaries: [0, 2, 4, 6, 8, 10],
    })
  ).toEqual({ kind: 'ready', video: 'copy', audio: 'copy', reasons: [] });

  state.ui.mode = 'advanced';
  expect(
    resolveQuickEditExportPlan({
      document: { edits: [cutWithTransition, standaloneTransition, freeze], canvasComments: [] },
      advanced: state,
      videoCopyBoundaries: [0, 2, 4, 6, 8, 10],
    })
  ).toMatchObject({
    kind: 'ready',
    video: 'render',
    reasons: expect.arrayContaining(['cut-transition', 'source-transition', 'freeze-frame']),
  });

  // Simple-mode conflict guard refuses only destructive conflicts.
  expect(
    resolveQuickEditSimpleEditConflict({
      mode: 'basic',
      edits: mixed,
      before: null,
      after: { id: 'new-cut', kind: 'cut', start: 6, end: 8, requestedStart: 6, requestedEnd: 8 },
    })
  ).toBe('hidden-freeze');
  expect(
    resolveQuickEditSimpleEditConflict({
      mode: 'basic',
      edits: mixed,
      before: cutWithTransition,
      after: null,
    })
  ).toBe('hidden-cut-transition');
  expect(
    resolveQuickEditSimpleEditConflict({
      mode: 'basic',
      edits: mixed,
      before: cutWithTransition,
      after: { ...cutWithTransition, end: 4.5, requestedEnd: 4.5 },
    })
  ).toBeNull();
  expect(
    resolveQuickEditSimpleEditConflict({
      mode: 'basic',
      edits: mixed,
      before: null,
      after: {
        id: 'new-speed',
        kind: 'speed',
        start: 6,
        end: 8,
        requestedStart: 6,
        requestedEnd: 8,
        rate: 2,
        audio: 'speed',
      },
    })
  ).toBeNull();
  expect(
    resolveQuickEditSimpleEditConflict({
      mode: 'advanced',
      edits: mixed,
      before: cutWithTransition,
      after: null,
    })
  ).toBeNull();
});

it('refuses Simple edits whose canonical replay drops authored result-time items', () => {
  const source = { duration: 6, width: 1280, height: 720, mimeType: 'video/webm', size: 100 };
  const musicClip = {
    id: 'music-1',
    assetId: 'asset-music-1',
    timelineStart: 2,
    sourceOffset: 0,
    duration: 1,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
    timeDomain: 'result' as const,
  };
  const document = {
    annotations: [],
    canvasComments: [],
    edits: [],
    advancedContent: {
      ...createQuickEditAdvancedContent(),
      audio: {
        ...createQuickEditAdvancedContent().audio,
        music: [musicClip],
      },
    },
  };
  const coveringCut = {
    id: 'cut-cover',
    kind: 'cut' as const,
    start: 1,
    end: 4,
    requestedStart: 1,
    requestedEnd: 4,
  };
  const compatibleCut = {
    id: 'cut-before',
    kind: 'cut' as const,
    start: 0,
    end: 1,
    requestedStart: 0,
    requestedEnd: 1,
  };

  // Non-hold covering cut in Simple mode is allowed because canonical replay anchors audio safely.
  expect(
    resolveQuickEditSimpleEditConflict({
      mode: 'basic',
      edits: document.edits,
      before: null,
      after: coveringCut,
      document,
      source,
    })
  ).toBeNull();

  // Compatible cut in Simple mode is allowed and anchors the non-hold music clip via canonical replay.
  expect(
    resolveQuickEditSimpleEditConflict({
      mode: 'basic',
      edits: document.edits,
      before: null,
      after: compatibleCut,
      document,
      source,
    })
  ).toBeNull();
  const anchored = applyReviewOperation(
    document,
    {
      id: 'op-compatible',
      at: 1,
      target: 'edit',
      before: null,
      after: compatibleCut,
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    },
    source
  );
  expect(anchored.advancedContent.audio.music).toEqual([
    expect.objectContaining({
      id: 'music-1',
      timelineStart: 2,
      duration: 1,
      sourceAnchor: [{ start: 2, end: 3, offset: 0, duration: 1 }],
    }),
  ]);

  // Removing a Freeze that holds a result-time music clip drops that clip and is refused in Simple mode.
  const hold = {
    id: 'hold-1',
    kind: 'freeze' as const,
    start: 4,
    end: 4,
    requestedStart: 4,
    requestedEnd: 4,
    duration: 2,
    frameTime: 4,
    frameDuration: 0.04,
  };
  const heldDocument = {
    ...document,
    edits: [hold],
    advancedContent: {
      ...createQuickEditAdvancedContent(),
      audio: {
        ...createQuickEditAdvancedContent().audio,
        music: [{ ...musicClip, timelineStart: 4.5, duration: 1 }],
      },
    },
  };
  expect(
    resolveQuickEditSimpleEditConflict({
      mode: 'basic',
      edits: heldDocument.edits,
      before: hold,
      after: null,
      document: heldDocument,
      source,
    })
  ).toBe('hidden-advanced-item');

  // Advanced mode retains prior behavior without conflict refusal.
  expect(
    resolveQuickEditSimpleEditConflict({
      mode: 'advanced',
      edits: heldDocument.edits,
      before: hold,
      after: null,
      document: heldDocument,
      source,
    })
  ).toBeNull();

  // Multi-step plans can anchor music, but still refuse any Cut covering the hidden hold.
  expect(
    resolveQuickEditSimpleEditPlanConflict({
      mode: 'basic',
      document: heldDocument,
      source,
      operations: [
        { before: null, after: compatibleCut },
        { before: null, after: { ...compatibleCut, id: 'cover-hold', start: 4, end: 5 } },
      ],
    })
  ).toBe('hidden-freeze');
});

it('allows Simple Cuts that retain the whole authored audio even through a hold', () => {
  const source = { duration: 6, width: 1280, height: 720, mimeType: 'video/webm', size: 100 };
  const resultMusic = {
    id: 'music-tail',
    assetId: 'asset-music-tail',
    timelineStart: 4,
    sourceOffset: 0,
    duration: 2,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
    timeDomain: 'result' as const,
  };
  const baseDoc = {
    annotations: [],
    canvasComments: [],
    edits: [],
    advancedContent: {
      ...createQuickEditAdvancedContent(),
      audio: {
        ...createQuickEditAdvancedContent().audio,
        music: [resultMusic],
      },
    },
  };
  const tailCut = {
    id: 'cut-tail',
    kind: 'cut' as const,
    start: 5,
    end: 6,
    requestedStart: 5,
    requestedEnd: 6,
  };

  // Canonical replay of trailing cut 5-6s anchors non-hold result music without clipping duration.
  const anchored = applyReviewOperation(
    baseDoc,
    {
      id: 'op-tail-cut',
      at: 1,
      target: 'edit',
      before: null,
      after: tailCut,
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    },
    source
  );
  expect(anchored.advancedContent.audio.music).toEqual([
    expect.objectContaining({
      id: 'music-tail',
      timelineStart: 4,
      duration: 2,
      sourceAnchor: [{ start: 4, end: 6, offset: 0, duration: 2 }],
    }),
  ]);
  expect(
    resolveQuickEditSimpleEditConflict({
      mode: 'basic',
      edits: baseDoc.edits,
      before: null,
      after: tailCut,
      document: baseDoc,
      source,
    })
  ).toBeNull();

  // A tail Cut can hide samples without shortening the authored music clip.
  const hold = {
    id: 'hold-mid',
    kind: 'freeze' as const,
    start: 2,
    end: 2,
    requestedStart: 2,
    requestedEnd: 2,
    duration: 2,
    frameTime: 2,
    frameDuration: 0.04,
  };
  const holdDoc = {
    ...baseDoc,
    edits: [hold],
    advancedContent: {
      ...createQuickEditAdvancedContent(),
      audio: {
        ...createQuickEditAdvancedContent().audio,
        music: [{ ...resultMusic, timelineStart: 3, duration: 5 }],
      },
    },
  };
  expect(
    resolveQuickEditSimpleEditConflict({
      mode: 'basic',
      edits: holdDoc.edits,
      before: null,
      after: tailCut,
      document: holdDoc,
      source,
    })
  ).toBeNull();
  expect(
    resolveQuickEditSimpleEditConflict({
      mode: 'advanced',
      edits: holdDoc.edits,
      before: null,
      after: tailCut,
      document: holdDoc,
      source,
    })
  ).toBeNull();

  // The same non-destructive policy applies to result-domain voiceover.
  const voiceoverDoc = {
    ...holdDoc,
    advancedContent: {
      ...createQuickEditAdvancedContent(),
      audio: {
        ...createQuickEditAdvancedContent().audio,
        voiceover: [
          {
            ...resultMusic,
            id: 'vo-tail',
            assetId: 'asset-vo-tail',
            timelineStart: 3,
            duration: 5,
          },
        ],
      },
    },
  };
  expect(
    resolveQuickEditSimpleEditConflict({
      mode: 'basic',
      edits: voiceoverDoc.edits,
      before: null,
      after: tailCut,
      document: voiceoverDoc,
      source,
    })
  ).toBeNull();

  // Non-hold shift cut 0-1s anchors cleanly and remains allowed in Simple mode.
  const shiftCut = {
    id: 'cut-shift',
    kind: 'cut' as const,
    start: 0,
    end: 1,
    requestedStart: 0,
    requestedEnd: 1,
  };
  expect(
    resolveQuickEditSimpleEditConflict({
      mode: 'basic',
      edits: baseDoc.edits,
      before: null,
      after: shiftCut,
      document: baseDoc,
      source,
    })
  ).toBeNull();
  const shifted = applyReviewOperation(
    baseDoc,
    {
      id: 'op-shift-cut',
      at: 2,
      target: 'edit',
      before: null,
      after: shiftCut,
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    },
    source
  );
  expect(shifted.advancedContent.audio.music).toEqual([
    expect.objectContaining({
      id: 'music-tail',
      timelineStart: 4,
      duration: 2,
      sourceAnchor: [{ start: 4, end: 6, offset: 0, duration: 2 }],
    }),
  ]);

  // Deleting a 0.5x speed edit on source 4-6s with result music at 6-8s retimes to 5 and clips 2->1.
  const halfSpeed = {
    id: 'speed-half',
    kind: 'speed' as const,
    start: 4,
    end: 6,
    requestedStart: 4,
    requestedEnd: 6,
    rate: 0.5 as const,
    audio: 'speed' as const,
  };
  const speedDoc = {
    annotations: [],
    canvasComments: [],
    edits: [halfSpeed],
    advancedContent: {
      ...createQuickEditAdvancedContent(),
      audio: {
        ...createQuickEditAdvancedContent().audio,
        music: [{ ...resultMusic, timelineStart: 6, duration: 2 }],
      },
    },
  };
  const afterSpeedDelete = applyReviewOperation(
    speedDoc,
    {
      id: 'op-del-speed',
      at: 3,
      target: 'edit',
      before: halfSpeed,
      after: null,
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    },
    source
  );
  expect(afterSpeedDelete.advancedContent.audio.music).toEqual([
    expect.objectContaining({ id: 'music-tail', timelineStart: 5, duration: 1 }),
  ]);
  expect(
    resolveQuickEditSimpleEditConflict({
      mode: 'basic',
      edits: speedDoc.edits,
      before: halfSpeed,
      after: null,
      document: speedDoc,
      source,
    })
  ).toBe('hidden-advanced-item');
  expect(
    resolveQuickEditSimpleEditPlanConflict({
      mode: 'basic',
      document: speedDoc,
      source,
      operations: [{ before: halfSpeed, after: null }],
    })
  ).toBe('hidden-advanced-item');
  expect(
    resolveQuickEditSimpleEditConflict({
      mode: 'advanced',
      edits: speedDoc.edits,
      before: halfSpeed,
      after: null,
      document: speedDoc,
      source,
    })
  ).toBeNull();
});

it('does not block Simple-mode Cut when authored keyboard/mouse presses are preserved via visualAnchor', () => {
  const source = { duration: 12, width: 1280, height: 720, mimeType: 'video/webm', size: 1024 };
  const advancedContent = createQuickEditAdvancedContent();
  advancedContent.interactionTimeline = {
    presses: [
      {
        timeDomain: 'result',
        id: 'k-inside',
        family: 'keyboard',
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
  };
  const doc = { annotations: [], edits: [], canvasComments: [], advancedContent };
  const cut = {
    id: 'c1',
    kind: 'cut' as const,
    start: 2,
    end: 5,
    requestedStart: 2,
    requestedEnd: 5,
  };
  expect(
    resolveQuickEditSimpleEditConflict({
      mode: 'basic',
      edits: [],
      before: null,
      after: cut,
      document: doc,
      source,
    })
  ).toBeNull();
});

it.each([
  [false, false],
  [false, true],
  [true, false],
  [true, true],
])('applies View=%s and Graphics=%s independently on the same frame', async (view, graphics) => {
  const { createReviewRectangle } = await import('../annotation-effects/shape');
  const { createQuickEditZoomRegion } = await import('./zoom');
  const { createQuickEditSpotlight, createQuickEditBorder } =
    await import('../../project/scene/focus-appearance');
  const state = createQuickEditAdvancedState();
  state.ui.mode = 'advanced';
  state.ui.tracks.zoom = view;
  state.zoom.enabled = view;
  state.ui.tracks.annotationEffects = graphics;
  const region = (id: string) => createQuickEditZoomRegion({ id, at: 0, duration: 3 });
  state.zoom.regions = [
    region('zoom'),
    { ...region('lens'), spotlight: createQuickEditSpotlight('lens') },
    { ...region('camera'), effect: '3d' },
    { ...region('border'), border: createQuickEditBorder() },
    { ...region('highlight'), spotlight: createQuickEditSpotlight() },
  ];
  const lane = {
    enabled: graphics,
    instances: [],
    shapeClips: [createReviewRectangle(0, 3, 0, true), createReviewRectangle(0, 3, 1)],
  };
  state.annotationEffects = lane;
  const applied = resolveQuickEditEffectiveState(state);
  expect(applied.zoomRegions.map((r) => r.id)).toEqual([
    ...(view ? ['zoom', 'lens', 'camera'] : []),
    ...(graphics ? ['border', 'highlight'] : []),
  ]);
  expect(applied.annotationEffects).toBe(graphics ? lane : undefined);
  state.ui.mode = 'basic';
  expect(resolveQuickEditEffectiveState(state).zoomRegions).toEqual([]);
  expect(resolveQuickEditEffectiveState(state).annotationEffects).toBeUndefined();
  expect(lane.shapeClips).toHaveLength(2);
  expect(state.zoom.regions).toHaveLength(5);
});

it('applies independent role gains once and admits only music roles in current workspaces', () => {
  const state = createQuickEditAdvancedState();
  state.ui.mode = 'advanced';
  state.ui.tracks.audio = true;
  const clip = {
    id: 'm',
    assetId: 'asset',
    sourceOffset: 0,
    timelineStart: 0,
    duration: 4,
    volume: 0.5,
    muted: false,
    fadeIn: 0,
    fadeOut: 1,
  };
  state.audio.music = [
    clip,
    { ...clip, id: 'fx', role: 'sfx' },
    { ...clip, id: 'room', role: 'ambience' },
  ];
  state.audio.voiceover = [{ ...clip, id: 'voice' }];
  state.audio.laneVolumes = { music: 0.5, voiceover: 1.5, sfx: 0, ambience: 0.25 };
  const admitted = loadQuickEditAdvancedState(structuredClone(state));
  if (!admitted) throw Error('Missing mix');
  const applied = resolveQuickEditEffectiveState(admitted);
  expect(buildQuickEditAudioPlan(applied).map((x) => [x.clipId, x.volume])).toEqual([
    ['voice', 0.75],
    ['m', 0.25],
    ['fx', 0],
    ['room', 0.125],
  ]);
  expect(admitted.audio).toEqual(state.audio);
  admitted.audio.roleModes = { music: 'solo', ambience: 'solo', voiceover: 'mute' };
  const solo = resolveQuickEditEffectiveState(admitted);
  expect(buildQuickEditAudioPlan(solo).map((x) => x.volume)).toEqual([0, 0.25, 0, 0.125]);
  expect(solo.originalAudio.muted).toBe(true);
  expect(solo.actionAudioApplied).toBe(false);
  expect(solo.actionsApplied).toBe(applied.actionsApplied);
  expect(loadQuickEditAdvancedState({ ...admitted, schemaVersion: 52 })).toBeNull();
  admitted.audio.roleModes = { music: 'mute' };
  expect(
    buildQuickEditAudioPlan(resolveQuickEditEffectiveState(admitted)).map((x) => x.volume)
  ).toEqual([0.75, 0, 0, 0.125]);
  admitted.audio.roleModes = { music: 'solo' };
  expect(loadQuickEditAdvancedState({ ...state, schemaVersion: 51 })).toBeNull();
  for (const patch of [
    { roleModes: { unknown: 'mix' } },
    { roleModes: { music: 'bad' } },
    { music: [{ ...clip, role: 'other' }] },
    { voiceover: [{ ...clip, role: 'sfx' }] },
    { laneVolumes: { ...state.audio.laneVolumes, sfx: 2.1 } },
  ])
    expect(
      loadQuickEditAdvancedState({ ...state, audio: { ...state.audio, ...patch } })
    ).toBeNull();
  admitted.ui.tracks.music = false;
  expect(resolveQuickEditEffectiveState(admitted).hasAudioSolo).toBe(false);
  admitted.ui.tracks.music = true;
  admitted.audio.music = [];
  expect(resolveQuickEditEffectiveState(admitted).hasAudioSolo).toBe(false);
  expect(resolveQuickEditEffectiveState(admitted).music).toEqual([]);
});

it.each(['music', 'voiceover'] as const)(
  'suspends %s solo on a complete cut and restores it with its placement',
  (lane) => {
    const state = createQuickEditAdvancedState();
    state.ui.mode = 'advanced';
    state.ui.tracks.audio = true;
    const map = buildReviewTimeMap(12, []);
    state.audio[lane] = [
      anchorReviewVoiceover(
        {
          id: 'take',
          assetId: 'asset',
          timelineStart: 2,
          sourceOffset: 0,
          duration: 3,
          volume: 1,
          muted: false,
          fadeIn: 0,
          fadeOut: 0,
        },
        map
      ),
    ];
    state.audio.roleModes = { [lane]: 'solo' };
    state.audio.voiceoverSegments = buildReviewTimeMap(12, [
      { kind: 'cut', id: 'cut', start: 1, end: 8, requestedStart: 1, requestedEnd: 8 },
    ]);
    const cut = resolveQuickEditEffectiveState(state);
    expect(cut[lane]).toEqual([]);
    expect(cut.hasAudioSolo).toBe(false);
    expect(cut.originalAudio.muted).toBe(false);
    state.audio.voiceoverSegments = map;
    expect(resolveQuickEditEffectiveState(state).hasAudioSolo).toBe(true);
  }
);

it('applies only the selected role after clip processing and preserves authored chains', () => {
  const state = createQuickEditAdvancedState();
  state.ui.mode = 'advanced';
  state.ui.tracks.audio = true;
  const fx = expandAudioProcessing({ effects: [{ kind: 'eq' }] });
  const role = expandAudioProcessing({ effects: [{ kind: 'highpass' }] });
  const clip = {
    id: 'take',
    assetId: 'asset',
    timelineStart: 0,
    sourceOffset: 0,
    duration: 3,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
  };
  state.audio.roleProcessing = { music: role };
  state.audio.music = [
    { ...clip, audioProcessing: fx },
    { ...clip, id: 'fx', role: 'sfx' },
  ];
  const admitted = loadQuickEditAdvancedState(state)!;
  const plan = buildQuickEditAudioPlan(resolveQuickEditEffectiveState(admitted));
  expect(plan[0]?.audioProcessing).toEqual({ ...fx, afterClip: role });
  expect(plan[1]?.audioProcessing).toBeUndefined();
  expect(admitted.audio.music[0]?.audioProcessing).toEqual(fx);
  expect(loadQuickEditAdvancedState({ ...state, schemaVersion: 53 })).toBeNull();
  for (const roleProcessing of [{ other: role }, { music: { ...role, afterClip: fx } }])
    expect(
      loadQuickEditAdvancedState({ ...state, audio: { ...state.audio, roleProcessing } })
    ).toBeNull();
  role.bypassed = true;
  expect(resolveQuickEditEffectiveState(state).music[0]?.audioProcessing).toEqual(fx);
});

it('admits only ordered gain points on current external clips', () => {
  const state = createQuickEditAdvancedState();
  state.ui.mode = 'advanced';
  state.ui.tracks.audio = true;
  const gainPoints = [
    { at: 0, gain: 1 },
    { at: 2, gain: 0.25 },
  ];
  state.audio.music = [
    {
      id: 'm',
      assetId: 'asset',
      timelineStart: 0,
      sourceOffset: 0,
      duration: 3,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
      gainPoints,
    },
  ];
  const loaded = loadQuickEditAdvancedState(state)!;
  expect(buildQuickEditAudioPlan(resolveQuickEditEffectiveState(loaded))[0]?.gainPoints).toEqual(
    gainPoints
  );
  expect(loadQuickEditAdvancedState({ ...state, schemaVersion: 54 })).toBeNull();
  gainPoints.reverse();
  expect(loadQuickEditAdvancedState(state)).toBeNull();
});

it.each([false, true])(
  'keeps moved objects on the previous output until the user switches Graphics (old View=%s)',
  async (view) => {
    const { createReviewRectangle } = await import('../annotation-effects/shape');
    const { createQuickEditZoomRegion } = await import('./zoom');
    const { createQuickEditBorder } = await import('../../project/scene/focus-appearance');
    const { withReviewTrackEnabled } = await import('./track-controls');
    const state = createQuickEditAdvancedState();
    delete state.ui.independentGraphics;
    state.ui.mode = 'advanced';
    state.ui.tracks.zoom = view;
    state.zoom.enabled = view;
    state.ui.tracks.annotationEffects = !view;
    state.zoom.regions = [
      {
        ...createQuickEditZoomRegion({ id: 'border', at: 0, duration: 3 }),
        border: createQuickEditBorder(),
      },
    ];
    const live = createReviewRectangle(0, 3, 0, true);
    const shape = createReviewRectangle(0, 3, 1);
    state.annotationEffects = { enabled: !view, instances: [], shapeClips: [live, shape] };
    const old = resolveQuickEditEffectiveState(state);
    expect(old.zoomRegions.length).toBe(view ? 1 : 0);
    expect(old.annotationEffects?.shapeClips).toEqual(view ? [live] : [shape]);
    const updated = withReviewTrackEnabled(state, 'annotationEffects', !view);
    const next = resolveQuickEditEffectiveState(updated);
    expect(next.zoomRegions.length).toBe(view ? 0 : 1);
    expect(next.annotationEffects?.shapeClips).toEqual(view ? undefined : [live, shape]);
  }
);

it(
  'gates effective mix, actions, and export plan on outputVisibility' +
    ' without mutating inclusion or clips',
  async () => {
    const { withReviewTrackOutputVisible } = await import('./track-controls');
    const { patchReviewClicks } = await import('./click-animation');
    const { patchReviewKeys } = await import('../../project/action-feedback/key-animation');
    const state = createQuickEditAdvancedState();
    state.ui.mode = 'advanced';
    state.ui.tracks = {
      ...state.ui.tracks,
      actions: true,
      keyboard: true,
      mouse: true,
      audio: true,
      voiceover: true,
      music: true,
    };
    state.clickAnimations = patchReviewClicks([], ['click-1'], { effect: 'ripple' });
    state.keyAnimations = patchReviewKeys([], ['key-1'], { enabled: true });
    state.audio.voiceover = [
      {
        id: 'v1',
        assetId: 'asset:voice',
        timelineStart: 0,
        sourceOffset: 0,
        duration: 2,
        volume: 1,
        muted: false,
        fadeIn: 0,
        fadeOut: 0,
      },
    ];
    state.audio.music = [
      {
        id: 'm1',
        assetId: 'asset:music',
        timelineStart: 0,
        sourceOffset: 0,
        duration: 3,
        volume: 1,
        muted: false,
        fadeIn: 0,
        fadeOut: 0,
      },
    ];
    const document = { edits: [], canvasComments: [] };

    const mouseHidden = withReviewTrackOutputVisible(state, 'mouse', false);
    const mouseHiddenPlan = resolveQuickEditExportPlan({ document, advanced: mouseHidden });
    expect(mouseHiddenPlan).toMatchObject({ kind: 'ready', video: 'render' });
    if (mouseHiddenPlan.kind === 'ready') {
      expect(mouseHiddenPlan.reasons).not.toContain('click-animations');
      expect(mouseHiddenPlan.reasons).toContain('key-animations');
    }

    const bothActionsHidden = withReviewTrackOutputVisible(mouseHidden, 'keyboard', false);
    expect(resolveQuickEditEffectiveFeatures(bothActionsHidden).actionsApplied).toBe(false);
    const audioHidden = withReviewTrackOutputVisible(
      withReviewTrackOutputVisible(bothActionsHidden, 'voiceover', false),
      'music',
      false
    );
    const effectiveHidden = resolveQuickEditEffectiveState(audioHidden);
    expect(effectiveHidden.voiceoverTrackVisible).toBe(true);
    expect(effectiveHidden.musicTrackVisible).toBe(true);
    expect(effectiveHidden.voiceoverApplied).toBe(false);
    expect(effectiveHidden.musicApplied).toBe(false);
    expect(effectiveHidden.voiceover).toEqual([]);
    expect(effectiveHidden.music).toEqual([]);
    expect(audioHidden.audio.voiceover[0]?.muted).toBe(false);
    expect(audioHidden.audio.music[0]?.muted).toBe(false);
    expect(resolveQuickEditExportPlan({ document, advanced: audioHidden })).toEqual({
      kind: 'ready',
      video: 'copy',
      audio: 'copy',
      reasons: [],
    });
  }
);

it('ducks music under voiceover, respects output visibility and role gates, and preserves clips', async () => {
  const { withReviewTrackOutputVisible } = await import('./track-controls');
  const state = createQuickEditAdvancedState();
  state.ui.mode = 'advanced';
  state.ui.tracks = { ...state.ui.tracks, audio: true, voiceover: true, music: true };
  state.audio.music = [
    {
      id: 'm1',
      assetId: 'asset:music',
      timelineStart: 2,
      sourceOffset: 10,
      duration: 10,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
      playbackRate: 2,
    },
    { ...musicStub(), id: 'sfx1', role: 'sfx' },
    { ...musicStub(), id: 'muted-music', muted: true },
    { ...musicStub(), id: 'dormant-music', dormant: true },
  ];
  state.audio.voiceover = [
    { ...voiceClipStub(), id: 'before', timelineStart: 0, duration: 1 },
    { ...voiceClipStub(), id: 'v1', timelineStart: 3, duration: 2 },
    { ...voiceClipStub(), id: 'v2', timelineStart: 4, duration: 2 },
    { ...voiceClipStub(), id: 'muted-voice', timelineStart: 7, duration: 1, muted: true },
    { ...voiceClipStub(), id: 'after-end', timelineStart: 10, duration: 2 },
  ];
  const before = structuredClone(state.audio);

  expect(musicGainPoints(state, 'm1', { underVoice: 0.25, resultEnd: 9 })).toEqual([
    { at: 11.85, gain: 1 },
    { at: 12, gain: 0.25 },
    { at: 18, gain: 0.25 },
    { at: 18.35, gain: 1 },
  ]);
  expect(state.audio).toEqual(before);

  const voiceHidden = withReviewTrackOutputVisible(state, 'voiceover', false);
  expect(musicGainPoints(voiceHidden, 'm1', { underVoice: 0.25, resultEnd: 9 })).toEqual([]);
  const musicHidden = withReviewTrackOutputVisible(state, 'music', false);
  expect(musicGainPoints(musicHidden, 'm1', { underVoice: 0.25, resultEnd: 9 })).toEqual([]);

  expect(
    musicGainPoints({ ...state, audio: { ...state.audio, roleModes: { music: 'mute' } } }, 'm1', {
      underVoice: 0.25,
      resultEnd: 9,
    })
  ).toEqual([]);
  expect(
    musicGainPoints(
      { ...state, audio: { ...state.audio, roleModes: { voiceover: 'solo' } } },
      'm1',
      { underVoice: 0.25, resultEnd: 9 }
    )
  ).toEqual([]);
  expect(
    musicGainPoints(
      { ...state, audio: { ...state.audio, laneVolumes: { voiceover: 0, music: 1 } } },
      'm1',
      {
        underVoice: 0.25,
        resultEnd: 9,
      }
    )
  ).toEqual([]);

  for (const skippedId of ['missing', 'sfx1', 'muted-music', 'dormant-music'])
    expect(musicGainPoints(state, skippedId, { underVoice: 0.25, resultEnd: 9 })).toEqual([]);
});

it('derives music ducking from partially muted voice gain points, merges close ramps, and enforces limits', () => {
  const state = createQuickEditAdvancedState();
  state.ui.mode = 'advanced';
  state.ui.tracks = { ...state.ui.tracks, audio: true, voiceover: true, music: true };
  state.audio.music = [
    {
      ...musicStub(),
      id: 'm1',
      timelineStart: 0,
      sourceOffset: 0,
      duration: 20,
    },
  ];
  state.audio.voiceover = [
    {
      ...voiceClipStub(),
      id: 'v1',
      timelineStart: 0,
      sourceOffset: 2,
      duration: 6,
      playbackRate: 2,
      gainPoints: [
        { at: 2, gain: 0.5 },
        { at: 4, gain: 0 },
        { at: 8, gain: 0 },
        { at: 10, gain: 1 },
        { at: 12, gain: 0 },
      ],
    },
    { ...voiceClipStub(), id: 'v2', timelineStart: 5.5, duration: 1 },
  ];

  expect(
    musicGainPoints(state, 'm1', {
      underVoice: 0.2,
      attack: 0.25,
      release: 0.5,
      resultEnd: 20,
    })
  ).toEqual([
    { at: 0, gain: 0.2 },
    { at: 1, gain: 0.2 },
    { at: 1.5, gain: 1 },
    { at: 2.75, gain: 1 },
    { at: 3, gain: 0.2 },
    { at: 6.5, gain: 0.2 },
    { at: 7, gain: 1 },
  ]);

  expect(() => musicGainPoints(state, 'm1', { underVoice: 1, resultEnd: 20 })).toThrow(
    'invalid-ducking'
  );
  expect(() => musicGainPoints(state, 'm1', { underVoice: -0.1, resultEnd: 20 })).toThrow(
    'invalid-ducking'
  );
  expect(() =>
    musicGainPoints(state, 'm1', { underVoice: 0.2, attack: 0.005, resultEnd: 20 })
  ).toThrow('invalid-ducking');
  expect(() =>
    musicGainPoints(state, 'm1', { underVoice: 0.2, release: 11, resultEnd: 20 })
  ).toThrow('invalid-ducking');

  const crowded = createQuickEditAdvancedState();
  crowded.ui.mode = 'advanced';
  crowded.ui.tracks = { ...crowded.ui.tracks, audio: true, voiceover: true, music: true };
  crowded.audio.music = [{ ...musicStub(), id: 'long', timelineStart: 0, duration: 2000 }];
  crowded.audio.voiceover = Array.from({ length: 513 }, (_, index) => ({
    ...voiceClipStub(),
    id: `v-${index}`,
    timelineStart: index * 3,
    duration: 1,
  }));
  expect(() =>
    musicGainPoints(crowded, 'long', {
      underVoice: 0.2,
      attack: 0.1,
      release: 0.1,
      resultEnd: 2000,
    })
  ).toThrow('too-many-gain-points');
});

it(
  'preserves legacy View/Graphics fallback until explicit Graphics output switch, ' +
    'then keeps Graphics independent in both directions',
  async () => {
    const { createReviewRectangle } = await import('../annotation-effects/shape');
    const { usesPreviousGraphicsSwitch, withReviewTrackOutputVisible } =
      await import('./track-controls');
    const { appliedReviewMotion } = await import('./effective');
    const state = createQuickEditAdvancedState();
    state.ui.mode = 'advanced';
    state.ui.tracks = { ...state.ui.tracks, zoom: true, annotationEffects: true };
    state.zoom.enabled = false;
    delete state.ui.independentGraphics;
    state.zoom.regions = [
      {
        ...createQuickEditZoomRegion({ id: 'moved-border', at: 0, duration: 3 }),
        transform: { scale: 1, centerX: 0.5, centerY: 0.5 },
        border: createQuickEditBorder(),
      },
    ];
    state.annotationEffects = {
      enabled: true,
      instances: [],
      shapeClips: [createReviewRectangle(0, 3, 0, true)],
    };

    // Before explicit Graphics switch, moved graphics follow View (off).
    expect(usesPreviousGraphicsSwitch(state)).toBe(true);
    expect(resolveQuickEditEffectiveFeatures(state).annotationEffectsApplied).toBe(false);
    expect(resolveQuickEditEffectiveState(state).annotationEffects).toBeUndefined();
    expect(appliedReviewMotion(state)).toEqual([]);

    // Explicit Graphics disable establishes independentGraphics; View on does not reactivate.
    const disabled = withReviewTrackOutputVisible(state, 'annotationEffects', false);
    const disabledWithViewOn = withReviewTrackOutputVisible(disabled, 'zoom', true);
    expect(disabledWithViewOn.ui.independentGraphics).toBe(true);
    expect(usesPreviousGraphicsSwitch(disabledWithViewOn)).toBe(false);
    expect(resolveQuickEditEffectiveFeatures(disabledWithViewOn).zoomApplied).toBe(true);
    expect(resolveQuickEditEffectiveFeatures(disabledWithViewOn).annotationEffectsApplied).toBe(
      false
    );
    expect(resolveQuickEditEffectiveState(disabledWithViewOn).annotationEffects).toBeUndefined();
    expect(appliedReviewMotion(disabledWithViewOn)).toEqual([]);

    // Explicit Graphics enable establishes independentGraphics; Graphics stays on while View is off.
    const enabledWithViewOff = withReviewTrackOutputVisible(state, 'annotationEffects', true);
    expect(enabledWithViewOff.ui.independentGraphics).toBe(true);
    expect(usesPreviousGraphicsSwitch(enabledWithViewOff)).toBe(false);
    expect(resolveQuickEditEffectiveFeatures(enabledWithViewOff).zoomApplied).toBe(false);
    expect(resolveQuickEditEffectiveFeatures(enabledWithViewOff).annotationEffectsApplied).toBe(
      true
    );
    expect(
      resolveQuickEditEffectiveState(enabledWithViewOff).annotationEffects?.shapeClips
    ).toHaveLength(1);
    expect(appliedReviewMotion(enabledWithViewOff).map((region) => region.id)).toEqual([
      'moved-border',
    ]);
  }
);

it.each(['basic', 'advanced'] as const)(
  'applies speech only to the original signal and selects processing for export in %s mode',
  (mode) => {
    const advanced = createQuickEditAdvancedState();
    advanced.ui.mode = mode;
    const phrases = [{ start: 0.1, end: 0.9, gain: 1.5, clarity: false }];
    advanced.audio.speechEnhancement = [
      { kind: 'original', id: 'original', denoise: false, phrases },
    ];
    const effective = resolveQuickEditEffectiveState(advanced);
    expect(effective.originalAudio.audioProcessing).toMatchObject({ speechLevels: phrases });
    expect(advanced.audio.original.audioProcessing).toBeUndefined();
    expect(
      resolveQuickEditExportPlan({
        document: { edits: [], canvasComments: [] },
        advanced,
        originalAudioPresent: true,
        audioProcessingAvailable: true,
        videoRenderAvailable: false,
      })
    ).toMatchObject({ kind: 'ready', video: 'copy', audio: 'process' });
  }
);

it('includes the borrowed material only on the matching side of a sequence join', () => {
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const area = createReviewPrivacy(2, 3, 0, 'cover');
  advanced.annotationEffects = { enabled: true, instances: [], shapeClips: [area] };
  const plan = (start: number, end: number, sequence = joinedPrivacySequence(area)) =>
    resolveQuickEditExportPlan({
      document: { sequence, edits: [], canvasComments: [] },
      advanced,
      outputRange: { start, end },
    });
  const disabled = { kind: 'unavailable', reasons: ['privacy-disabled'] };
  expect(plan(1.5, 2)).toMatchObject({ kind: 'ready', video: 'render' });
  area.enabled = false;
  expect(plan(1.5, 2)).toEqual(disabled);
  expect(plan(1, 1.5)).toMatchObject({ kind: 'ready' });
  expect(plan(1.5, 2, joinedPrivacySequence(area, 'fade-black'))).toMatchObject({ kind: 'ready' });
  area.start = 1;
  area.end = 2;
  expect(plan(2, 2.5)).toEqual(disabled);
  expect(plan(2.5, 3)).toMatchObject({ kind: 'ready' });
  const other = joinedPrivacySequence(area);
  const track = other.tracks[0]!;
  const separate = {
    ...track,
    id: 'other',
    clips: track.clips.map((clip) => ({ ...clip, id: 'other-' + clip.id })),
    joins: [],
  };
  const unbound = { ...track, clips: track.clips.map(({ bindings: _links, ...clip }) => clip) };
  expect(plan(2, 2.5, { ...other, tracks: [unbound, separate] })).toMatchObject({ kind: 'ready' });
});

it('includes borrowed split frames in fragment admission on the full result clock', () => {
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const area = createReviewPrivacy(2, 3, 0, 'blur');
  area.enabled = false;
  advanced.annotationEffects = { enabled: true, instances: [], shapeClips: [area] };
  const edits = [
    {
      id: 'split',
      kind: 'transition' as const,
      start: 1.5,
      end: 2.5,
      split: 2,
      requestedStart: 1.5,
      requestedEnd: 2.5,
      effect: { type: 'dissolve' as const },
    },
  ];
  const plan = (start: number, end: number) =>
    resolveQuickEditExportPlan({
      advanced,
      document: { edits, canvasComments: [] },
      outputRange: { start, end },
      privacyTimeline: { edits, duration: 4 },
    });
  expect(plan(1, 1.5)).toMatchObject({ kind: 'ready' });
  expect(plan(1, 2)).toMatchObject({ kind: 'unavailable', reasons: ['privacy-disabled'] });
  area.start = 1;
  area.end = 2;
  expect(plan(2, 2.5)).toMatchObject({ kind: 'unavailable', reasons: ['privacy-disabled'] });
  expect(plan(2.5, 3)).toMatchObject({ kind: 'ready' });
});

it('renders every protected interval, refuses suppressed privacy and leaves adjacent fragments copyable', () => {
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const region = createReviewPrivacy(1, 2, 0, 'cover');
  advanced.annotationEffects = { enabled: true, instances: [], shapeClips: [region] };
  const plan = (start = 1, end = 2) =>
    resolveQuickEditExportPlan({
      document: { edits: [], canvasComments: [] },
      advanced,
      outputRange: { start, end },
    });
  expect(plan()).toMatchObject({ kind: 'ready', video: 'render' });
  expect(plan(0, 1)).toMatchObject({ kind: 'ready', video: 'copy' });
  expect(plan(2, 3)).toMatchObject({ kind: 'ready', video: 'copy' });
  const disabled = { kind: 'unavailable', reasons: ['privacy-disabled'] };
  region.enabled = false;
  expect(plan()).toEqual(disabled);
  expect(plan(0, 1)).toMatchObject({ kind: 'ready', video: 'copy' });
  region.enabled = true;
  advanced.ui.tracks.annotationEffects = false;
  expect(plan()).toEqual(disabled);
  advanced.ui.tracks.annotationEffects = true;
  advanced.ui.mode = 'basic';
  expect(plan()).toEqual(disabled);
});

it('keeps constant plateau windows and zero-duration ramps eligible for packet copy', () => {
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const plan = (edge: number, start: number, end: number) => {
    const ramp = SpeedRamp.create(
      { sourceStart: 0, sourceEnd: 8, curve: 'smooth', inSeconds: edge, outSeconds: edge },
      { mode: 'speed', rate: 2 }
    ).store(start, end);
    return resolveQuickEditExportPlan({
      document: {
        edits: [
          {
            id: 'speed',
            kind: 'speed',
            start,
            end,
            requestedStart: start,
            requestedEnd: end,
            rate: 2,
            audio: 'speed',
            ramp,
          },
        ],
        canvasComments: [],
      },
      advanced,
      videoCopyBoundaries: [0, 2, 6, 8],
      originalAudioPresent: false,
      videoRenderAvailable: false,
    });
  };
  expect(plan(0, 0, 8)).toMatchObject({ video: 'copy' });
  expect(plan(1, 2, 6)).toMatchObject({ video: 'copy' });
  for (const [start, end] of [
    [0, 6],
    [2, 8],
  ] as const)
    expect(plan(1, start, end)).toEqual({ kind: 'unavailable', reasons: ['video-encoder'] });
});
