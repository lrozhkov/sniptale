import { createAudioClipFromAsset } from '../project/factories/clip';
import { prepareCursorTrajectoryProject } from '../project/cursor-trajectory/project-window';
import type {
  CursorTrajectoryDescriptor,
  CursorTrajectoryRecord,
} from '../project/cursor-trajectory/types';
import { prepareRecordingEventsProject } from '../project/recording-events/project-window';
import { encodeRecordingEventCadence } from '../project/recording-events/records';
import type { RecordingEventWindowRecord } from '../project/recording-events/project-facts';
import { REVIEW_KEY_DEFAULT } from '../project/action-feedback/key-animation';
import { materializeVideoProjectCursorSourceObservations } from '../project/cursor-source-observations';
import { normalizeVideoProjectCursorSkin } from '../project/cursor';
import { getVideoProjectActionPresentation } from '../project/action-presentation';
import { expect, it } from 'vitest';
import {
  createVideoProjectTrack,
  createVideoProjectFromRecording,
} from '../project/factories/creation';
import { encodeRecordingKeyboardRhythm } from '../project/keyboard-rhythm';
import {
  buildProjectActionAudioPlan,
  buildProjectActionAudioAuditionPlan,
  projectActionFeedbackMarkers,
  evaluateProjectGestureFeedback,
  getProjectGestureFeedbackDefaults,
} from './project-action-audio';
import { iterateReviewActionAudioCues } from './action-audio';
import { patchReviewClicks } from './advanced/click-animation';
import { parseVideoProjectActionFeedback } from '../project/action-feedback/validation';
import { projectReviewTelemetry } from './telemetry';
import { scheduleReviewClicks, evaluateReviewClicks } from './click-animation';
import { resolveVideoCompositionActions } from '../composition/timeline/frame/actions';
const cues = (
  plan: ReturnType<typeof buildProjectActionAudioPlan>,
  start = 0,
  end = plan.duration
) => [...iterateReviewActionAudioCues(plan, { start, end })].flat();
function fixture() {
  const project = createVideoProjectFromRecording({
    recordingId: 'rec',
    filename: 'rec.webm',
    width: 1280,
    height: 720,
    duration: 8,
    mimeType: 'video/webm',
    size: 1024,
    hasAudio: false,
    recordingSignals: [
      {
        id: 'rhythm',
        kind: 'typing',
        startTime: 1,
        endTime: 5,
        point: null,
        data: { activity: 'keyboard', captureSegment: 0 },
        keyboardRhythm: [encodeRecordingKeyboardRhythm('block', [1, 1.01, 1.02, 3, 3.1])],
      },
    ],
    sourceNormalizedActionEvents: [
      {
        id: 'drag',
        kind: 'CLICK',
        time: 1,
        duration: 0.6,
        point: { x: 0.1, y: 0.2 },
        label: '',
        data: {
          gestureId: 'drag',
          gestureType: 'drag',
          button: 0,
          downTime: 1,
          upTime: 5,
          pressDuration: 4,
          completion: 'released',
          captureSegment: 0,
        },
        preset: 'NONE',
      },
    ],
  });
  const group = project.actionFeedback![0]!;
  group.settings = [
    {
      ref: { kind: 'signal', id: 'rhythm' },
      enabled: true,
      presetId: 'typing-recorded-v2',
      volume: 0.5,
      offset: 0,
    },
    {
      ref: { kind: 'action', id: 'drag' },
      enabled: true,
      presetId: 'mouse-classic-paired-v2',
      volume: 0.5,
      offset: 0,
    },
  ];
  return project;
}

it('silences automatic sounds in solo without changing presentation', () => {
  const project = fixture();
  const track = createVideoProjectTrack('Music', 4, 'AUDIO');
  const active = buildProjectActionAudioPlan(project);
  expect(active.descriptors.length).toBeGreaterThan(0);
  const isolated = {
    ...project,
    tracks: [...project.tracks, { ...track, audioMode: 'solo' as const }],
    clips: [...project.clips, createAudioClipFromAsset(track.id, project.assets[0]!)],
  };
  expect(buildProjectActionAudioPlan(isolated).descriptors).toEqual([]);
  expect(getVideoProjectActionPresentation(isolated)).toEqual(
    getVideoProjectActionPresentation(project)
  );
});

it('keeps the real down attack but emits no release or click ripple from an incomplete short press prefix', () => {
  const project = fixture();
  const event = project.actionEvents[0]!;
  const data = {
    gestureId: 'drag',
    gestureType: 'click',
    completion: 'lost',
    button: 0,
    downTime: 1,
    lastObservedTime: 1,
    captureSegment: 0,
  };
  event.data = data;
  event.capturedDuration = 0;
  const group = project.actionFeedback![0]!;
  group.signals = [];
  group.settings = group.settings.filter((setting) => setting.ref.kind === 'action');
  group.gestureStyles = patchReviewClicks([], ['drag'], { effect: 'ripple' });
  const marker = projectReviewTelemetry(
    {
      actionEvents: [
        {
          id: 'drag',
          kind: 'CLICK',
          time: 1,
          duration: 0,
          point: { x: 0.1, y: 0.2 },
          recordingPoint: { x: 0.1, y: 0.2 },
          label: '',
          data,
          preset: 'CLICK_PRESS',
        },
      ],
      signals: [],
      cursorTrack: null,
    },
    8
  ).markers;
  const segments = [
    { sourceStart: 0, sourceEnd: 8, resultStart: 0, resultEnd: 8, kind: 'keep' as const, rate: 1 },
  ];
  expect(
    evaluateReviewClicks(scheduleReviewClicks(marker, group.gestureStyles, segments), 1.01)
  ).toEqual([]);
  expect(evaluateProjectGestureFeedback(project, 1.01)).toEqual([]);
  expect(resolveVideoCompositionActions(project, 1.01)).toEqual([]);
  expect(
    cues(buildProjectActionAudioPlan(project)).map((cue) => [cue.sampleId, cue.start])
  ).toEqual([['mouse-click-v1', 1]]);
});
it('projects every surviving source attack independently across cut, Speed and window partitions', () => {
  const project = fixture(),
    video = project.clips.find((clip) => clip.type === 'VIDEO')!;
  project.clips = [
    {
      ...video,
      id: video.id,
      sourceStart: 2,
      sourceDuration: 4,
      startTime: 0,
      duration: 2,
      playbackRate: 2,
    },
  ];
  project.duration = 2;
  const plan = buildProjectActionAudioPlan(project),
    whole = cues(plan);
  expect(whole.map((cue) => [cue.sampleId, cue.start])).toEqual([
    [expect.stringMatching(/^key-/), 0.5],
    [expect.stringMatching(/^key-/), 0.55],
    ['mouse-click-03-v1', 1.5],
  ]);
  expect(whole.every((cue) => cue.rate === 1)).toBe(true);
  const partitioned = [...cues(plan, 0, 0.53), ...cues(plan, 0.53, 2)];
  expect([...new Map(partitioned.map((cue) => [cue.id, cue])).values()]).toEqual(whole);
});
it('keeps sample choices across split and duplicate with independent instance identity', () => {
  const project = fixture(),
    base = project.clips.find((clip) => clip.type === 'VIDEO')!;
  const original = cues(buildProjectActionAudioPlan(project));
  project.clips = [
    { ...base, sourceDuration: 4, duration: 4 },
    { ...base, id: 'trailing', sourceStart: 4, sourceDuration: 4, startTime: 4, duration: 4 },
  ];
  expect(
    cues(buildProjectActionAudioPlan(project)).map((cue) => [cue.sampleId, cue.start])
  ).toEqual(original.map((cue) => [cue.sampleId, cue.start]));
  const group = project.actionFeedback![0]!;
  project.actionFeedback!.push({ ...structuredClone(group), sourceInstanceId: 'duplicate' });
  project.actionEvents.push(
    ...project.actionEvents.flatMap((event) =>
      event.anchor.kind === 'recording-source'
        ? [
            {
              ...event,
              id: `${event.id}-copy`,
              anchor: { ...event.anchor, sourceInstanceId: 'duplicate' },
            },
          ]
        : []
    )
  );
  project.clips.push({ ...base, id: 'duplicate', sourceInstanceId: 'duplicate', startTime: 8 });
  project.duration = 16;
  const duplicated = cues(buildProjectActionAudioPlan(project));
  expect(new Set(duplicated.map((cue) => cue.id)).size).toBe(duplicated.length);
  const copies = duplicated.slice(original.length);
  expect(copies.map((cue) => cue.sampleId)).toEqual(original.map((cue) => cue.sampleId));
  copies.forEach((cue, index) => expect(cue.start - 8).toBeCloseTo(original[index]!.start, 12));
});
it('keeps halo on verified actual coordinates and ends at observed release without a drag ripple', () => {
  const project = fixture(),
    base = project.clips.find((clip) => clip.type === 'VIDEO')!;
  project.cursorTrack = {
    captureMode: 'embedded-fallback',
    skin: {
      animationPreset: 'NONE',
      color: '#fff',
      hidden: false,
      preset: 'ARROW',
      scale: 1,
      shadow: false,
    },
    samples: [1, 3, 5].map((time, index) => ({
      id: `p${index}`,
      time,
      x: 100,
      y: 100,
      visible: true,
      captureSegment: 0,
      recordingPoint: { x: 0.1 + index * 0.2, y: 0.2 },
      sourceAnchor: {
        kind: 'recording-source',
        recordingId: 'rec',
        sourceClipId: base.id,
        sourceTime: time,
      },
    })),
  };
  const group = project.actionFeedback![0]!;
  group.gestureStyles = patchReviewClicks([], ['drag'], {
    effect: 'ripple',
    gestureAppearance: 'path',
  });
  const frames = evaluateProjectGestureFeedback(project, 2);
  expect(frames).toHaveLength(1);
  expect(frames[0]!.frame).toMatchObject({ effect: 'press', point: { x: 0.2, y: 0.2 } });
  expect(frames[0]!.frame.path!.length).toBeGreaterThan(0);
  expect(evaluateProjectGestureFeedback(project, 5)).toEqual([]);
  group.gestureStyles = patchReviewClicks(
    group.gestureStyles,
    ['drag'],
    { gestureAppearance: 'area' },
    projectActionFeedbackMarkers(project, group)
  );
  expect(evaluateProjectGestureFeedback({ ...project }, 2)[0]!.frame.area).toEqual({
    x: 0.1,
    y: 0.2,
    width: 0.4,
    height: 0.01,
  });
});
it('roundtrips settings and rejects malformed rhythm or precise protected input rather than playing it', () => {
  const project = fixture();
  const parsed = parseVideoProjectActionFeedback(
    JSON.parse(JSON.stringify(project.actionFeedback))
  );
  expect(parsed).toEqual(parseVideoProjectActionFeedback(project.actionFeedback));
  expect(parsed![0]!.signals).not.toBe(project.actionFeedback![0]!.signals);
  const group = project.actionFeedback![0]!;
  group.settings[1]!.downEnabled = false;
  group.settings[1]!.upGain = 0.25;
  expect(
    cues(buildProjectActionAudioPlan(project)).filter((cue) => cue.sampleId.startsWith('mouse'))
  ).toMatchObject([{ sampleId: 'mouse-click-03-v1', volume: 0.125 }]);
  group.signals[0]!.keyboardRhythm![0]!.count = 4097;
  expect(parseVideoProjectActionFeedback(project.actionFeedback)).toBeNull();
});

it('honours explicit action presentation disable while preserving saved factual sound settings', () => {
  const project = fixture();
  const settings = structuredClone(project.actionFeedback);
  project.actionPresentation = { ...getVideoProjectActionPresentation(project), enabled: false };
  expect(cues(buildProjectActionAudioPlan(project))).toEqual([]);
  expect(evaluateProjectGestureFeedback(project, 2)).toEqual([]);
  expect(project.actionFeedback).toEqual(settings);
  project.actionPresentation.enabled = true;
  expect(cues(buildProjectActionAudioPlan(project)).length).toBeGreaterThan(0);
});

it('projects held-command observed repeats only after explicit author enable', () => {
  const project = fixture(),
    event = project.actionEvents[0]!;
  event.kind = 'KEY';
  event.data = {
    keyboardOnsetTime: 1,
    keyboardAttackId: 'command-down',
    downTime: 1,
    upTime: 2,
    completion: 'released',
  };
  event.keyboardRepeats = [encodeRecordingKeyboardRhythm('command-repeats', [1.1, 1.2])];
  const setting = project.actionFeedback![0]!.settings.find(
    (setting) => setting.ref.kind === 'action'
  )!;
  setting.presetId = 'keyboard-recorded-v2';
  expect(
    cues(buildProjectActionAudioPlan(project)).filter((cue) => cue.ref.kind === 'action')
  ).toHaveLength(1);
  setting.includeRepeats = true;
  const attacks = cues(buildProjectActionAudioPlan(project)).filter(
    (cue) => cue.ref.kind === 'action'
  );
  expect(attacks).toHaveLength(3);
  attacks.forEach((cue, index) => expect(cue.start).toBeCloseTo(1 + index * 0.1, 12));
});

it('hides actual pointer feedback during observation gaps and resumes without a cross-surface path bridge', () => {
  const project = fixture(),
    base = project.clips.find((clip) => clip.type === 'VIDEO')!;
  const observations = [
    { time: 1, x: 0.1, segment: 0, visible: true },
    { time: 2, x: 0.2, segment: 0, visible: true },
    { time: 2.1, x: 0.2, segment: 1, visible: false },
    { time: 3, x: 0.8, segment: 1, visible: true },
    { time: 5, x: 0.9, segment: 1, visible: true },
  ];
  project.cursorTrack = {
    captureMode: 'embedded-fallback',
    skin: {
      animationPreset: 'NONE',
      color: '#fff',
      hidden: false,
      preset: 'ARROW',
      scale: 1,
      shadow: false,
    },
    samples: observations.map((sample, index) => ({
      id: `gap:${index}`,
      time: sample.time,
      x: sample.x * 1280,
      y: 144,
      visible: sample.visible,
      captureSegment: sample.segment,
      recordingPoint: sample.visible ? { x: sample.x, y: 0.2 } : null,
      observation: sample.visible ? 'observed' : 'outside',
      sourceAnchor: {
        kind: 'recording-source',
        recordingId: 'rec',
        sourceClipId: base.id,
        sourceTime: sample.time,
      },
    })),
  };
  project.actionFeedback![0]!.gestureStyles = patchReviewClicks([], ['drag'], {
    effect: 'press',
    gestureAppearance: 'path',
  });
  expect(evaluateProjectGestureFeedback(project, 2.5)).toEqual([]);
  const resumed = evaluateProjectGestureFeedback(project, 3.5)[0]!.frame;
  expect(resumed.point.x).toBeCloseTo(0.825, 12);
  expect(resumed.path?.every((point) => point.x >= 0.8)).toBe(true);
});

it('bounds source traversal to preparation and replans gesture appearance on a new project revision', () => {
  const project = fixture();
  const clip = project.clips.find((item) => item.type === 'VIDEO')!;
  const samples = Array.from({ length: 10000 }, (_, index) => ({
    id: `long:${index}`,
    time: 1 + index / 2500,
    x: 128,
    y: 144,
    visible: true,
    captureSegment: 0,
    observation: 'observed' as const,
    recordingPoint: { x: 0.1, y: 0.2 },
    sourceAnchor: {
      kind: 'recording-source' as const,
      recordingId: 'rec',
      sourceClipId: clip.id,
      sourceTime: 1 + index / 2500,
    },
  }));
  const facts = structuredClone(samples);
  let sourceReads = 0;
  for (const sample of samples) {
    const point = sample.recordingPoint;
    Object.defineProperty(sample, 'recordingPoint', {
      enumerable: true,
      get() {
        sourceReads++;
        return point;
      },
    });
  }
  project.cursorTrack = {
    captureMode: 'embedded-fallback',
    skin: {
      animationPreset: 'NONE',
      color: '#fff',
      hidden: false,
      preset: 'ARROW',
      scale: 1,
      shadow: false,
    },
    samples,
  };
  let reads = 0;
  Object.defineProperty(project.cursorTrack, 'samples', {
    get() {
      reads++;
      return samples;
    },
  });
  const first = evaluateProjectGestureFeedback(project, 2);
  expect(first).toHaveLength(1);
  const preparationReads = reads;
  const preparedSourceReads = sourceReads;
  expect(preparationReads).toBeGreaterThan(0);
  expect(evaluateProjectGestureFeedback(project, 4)).toHaveLength(1);
  expect(evaluateProjectGestureFeedback(project, 2)).toEqual(first);
  expect(reads).toBe(preparationReads);
  expect(evaluateProjectGestureFeedback({ ...project }, 2)).toEqual(first);
  expect(sourceReads).toBe(preparedSourceReads);
  const updated = {
    ...project,
    actionFeedback: project.actionFeedback!.map((group) => ({
      ...group,
      gestureStyles: patchReviewClicks([], ['drag'], { effect: 'press', color: '#22cc88' }),
    })),
  };
  expect(evaluateProjectGestureFeedback(updated, 2)[0]!.frame.color).toBe('#22cc88ff');
  expect(reads).toBeGreaterThan(preparationReads);
  expect(sourceReads).toBe(preparedSourceReads);
  expect(evaluateProjectGestureFeedback(project, 2)).toEqual(first);
  const replacedSource = {
    ...project,
    cursorTrack: { ...project.cursorTrack, samples: [...samples] },
  };
  expect(evaluateProjectGestureFeedback(replacedSource, 2)).toEqual(first);
  expect(sourceReads).toBeGreaterThan(preparedSourceReads);
  expect(samples).toEqual(facts);
});

it('honours per-event Off for saved authored gesture styles and restores them on a new On revision', () => {
  const project = fixture();
  const clip = project.clips.find((item) => item.type === 'VIDEO')!;
  project.cursorTrack = {
    captureMode: 'embedded-fallback',
    skin: {
      animationPreset: 'NONE',
      color: '#fff',
      hidden: false,
      preset: 'ARROW',
      scale: 1,
      shadow: false,
    },
    samples: [1, 5].map((time) => ({
      id: `observed:${time}`,
      time,
      x: 128,
      y: 144,
      visible: true,
      observation: 'observed',
      captureSegment: 0,
      recordingPoint: { x: 0.1, y: 0.2 },
      sourceAnchor: {
        kind: 'recording-source',
        recordingId: 'rec',
        sourceClipId: clip.id,
        sourceTime: time,
      },
    })),
  };
  project.actionFeedback![0]!.gestureStyles = patchReviewClicks([], ['drag'], {
    effect: 'press',
    gestureAppearance: 'area',
    gestureArea: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
  });
  const styles = structuredClone(project.actionFeedback![0]!.gestureStyles);
  expect(evaluateProjectGestureFeedback(project, 2)).toHaveLength(1);
  const off = {
    ...project,
    actionEvents: project.actionEvents.map((event) => ({
      ...event,
      presentation: { ...event.presentation, enabled: false },
    })),
  };
  expect(evaluateProjectGestureFeedback(off, 2)).toEqual([]);
  expect(resolveVideoCompositionActions(off, 2)).toEqual([]);
  expect(off.actionFeedback![0]!.gestureStyles).toEqual(styles);
  const on = {
    ...off,
    actionEvents: off.actionEvents.map((event) => ({
      ...event,
      presentation: { ...event.presentation, enabled: true },
    })),
  };
  expect(evaluateProjectGestureFeedback(on, 2)).toEqual(evaluateProjectGestureFeedback(project, 2));
  expect(resolveVideoCompositionActions(on, 2)).toHaveLength(1);
  expect(on.actionFeedback![0]!.gestureStyles).toEqual(styles);
});

it('auditions only the selected instance and typed identity through cut and Speed without authoring', () => {
  const project = fixture();
  const base = project.clips.find((clip) => clip.type === 'VIDEO')!;
  const group = project.actionFeedback![0]!;
  const copy = { ...structuredClone(group), sourceInstanceId: 'copy' };
  project.actionFeedback!.push(copy);
  project.actionEvents.push(
    ...project.actionEvents.flatMap((event) =>
      event.anchor.kind === 'recording-source'
        ? [
            {
              ...event,
              id: `${event.id}:copy`,
              anchor: { ...event.anchor, sourceInstanceId: 'copy' },
            },
          ]
        : []
    )
  );
  project.clips.push({
    ...base,
    id: 'copy-clip',
    sourceInstanceId: 'copy',
    sourceStart: 2,
    sourceDuration: 4,
    startTime: 10,
    duration: 2,
    playbackRate: 2,
  });
  project.duration = 12;
  project.actionPresentation = { ...getVideoProjectActionPresentation(project), enabled: false };
  const before = structuredClone(project);
  const target = { ref: { kind: 'action' as const, id: 'drag' }, family: 'mouse' as const };
  const style = { ...group.settings[1]!, offset: 0.2 };
  const audition = cues(buildProjectActionAudioAuditionPlan(project, copy, target, style));
  expect(audition).toHaveLength(1);
  expect(audition[0]!.start).toBeCloseTo(11.7, 12);
  expect(audition[0]!.rate).toBe(1);
  expect(audition[0]!.volume).toBeCloseTo(style.volume, 12);
  expect(
    buildProjectActionAudioAuditionPlan(
      project,
      { ...copy, sourceInstanceId: 'removed' },
      target,
      style
    ).descriptors
  ).toEqual([]);
  const protectedProject = structuredClone(project);
  protectedProject.actionFeedback![1]!.signals[0]!.data['privacy'] = 'protected';
  expect(
    buildProjectActionAudioAuditionPlan(
      protectedProject,
      copy,
      { ref: { kind: 'signal', id: 'rhythm' }, family: 'typing' },
      group.settings[0]!
    ).descriptors
  ).toEqual([]);
  expect(project).toEqual(before);
});

it('shares inherited gesture appearance without changing project defaults or captured facts', () => {
  const project = fixture();
  project.actionPresentation = {
    ...getVideoProjectActionPresentation(project),
    clickStyle: { color: '#cc2200ff', size: 90, strokeWidth: 5, opacity: 0.8 },
  };
  const before = structuredClone(project);
  expect(getProjectGestureFeedbackDefaults(project)).toMatchObject({
    effect: 'press',
    color: '#cc2200ff',
    radius: 90,
    stroke: 5,
    opacity: 0.8,
  });
  expect(project).toEqual(before);
  const disabled = {
    ...project,
    actionPresentation: { ...project.actionPresentation, enabled: false },
  };
  expect(getProjectGestureFeedbackDefaults(disabled)).toMatchObject({
    effect: 'off',
    color: '#cc2200ff',
    radius: 90,
    stroke: 5,
    opacity: 0.8,
  });
});

it('retains the full captured gesture path when only a held source frame remains visible', () => {
  const project = fixture();
  const clip = project.clips.find((item) => item.type === 'VIDEO')!;
  if (!clip.sourceInstanceId) throw new Error('Missing captured source instance');
  project.cursorTrack = {
    captureMode: 'separate',
    skin: normalizeVideoProjectCursorSkin(undefined),
    samples: [],
    sourceObservations: [
      {
        recordingId: 'rec',
        sourceInstanceId: clip.sourceInstanceId,
        samples: [1, 3, 5].map((time, index) => ({
          id: `captured:${time}`,
          time,
          x: (0.1 + index * 0.2) * 1280,
          y: 144,
          visible: true,
          captureSegment: 0,
          recordingPoint: { x: 0.1 + index * 0.2, y: 0.2 },
        })),
      },
    ],
  };
  project.cursorTrack = materializeVideoProjectCursorSourceObservations(project);
  project.actionFeedback![0]!.gestureStyles = patchReviewClicks([], ['drag'], {
    effect: 'press',
    gestureAppearance: 'path',
  });
  const expected = evaluateProjectGestureFeedback(project, 4).map((item) => item.frame);
  expect(expected).toHaveLength(1);
  expect(expected[0]!.path!.length).toBeGreaterThan(1);
  const candidate = {
    ...project,
    version: 43 as const,
    duration: 11,
    clips: [
      { ...clip, startTime: 10, duration: 1, playbackWindow: { offset: 6, extent: 7, holdAt: 4 } },
    ],
  };
  candidate.cursorTrack = materializeVideoProjectCursorSourceObservations(candidate);
  const before = structuredClone(candidate);
  expect(evaluateProjectGestureFeedback(candidate, 10.5).map((item) => item.frame)).toEqual(
    expected
  );
  expect(candidate).toEqual(before);
});

it('renders and sounds prepared source facts while the persisted project keeps empty history', async () => {
  const project = fixture();
  project.actionEvents = [];
  const group = project.actionFeedback![0]!;
  group.signals = [];
  group.events = {
    format: 'recording-events-v1',
    formatVersion: 1,
    algorithm: 'lossless-v1',
    encoding: 'json-utf8-v1',
    eventStreamId: 'a'.repeat(32),
    state: 'complete',
    finalized: true,
    totalBlocks: 1,
    totalRecords: 6,
    totalBytes: 2000,
    streamSha256: 'b'.repeat(64),
  };
  group.keyStyles = [{ id: 'key', ...REVIEW_KEY_DEFAULT, enabled: true }];
  group.settings = [
    {
      ref: { kind: 'action', id: 'key' },
      enabled: true,
      presetId: 'keyboard-recorded-v2',
      includeRepeats: true,
      volume: 0.5,
      offset: 0,
    },
    {
      ref: { kind: 'signal', id: 'typing' },
      enabled: true,
      presetId: 'typing-recorded-v2',
      volume: 0.5,
      offset: 0,
    },
  ];
  const records: RecordingEventWindowRecord[] = [
    {
      kind: 'action',
      recordSeq: 1,
      segmentId: 0,
      activeTimeUs: 1000001,
      action: {
        id: 'key',
        kind: 'KEY',
        timeUs: 1000001,
        durationUs: 100000,
        point: null,
        label: 'Ctrl+S',
        preset: 'NONE',
        data: {
          downTimeUs: 1000001,
          upTimeUs: 1100001,
          pressDurationUs: 100000,
          lastObservedTimeUs: 1100001,
          repeatCount: 1,
          completion: 'released',
          keyboardAttackId: 'attack',
          keyboardOnsetTimeUs: 1000001,
          groupId: null,
          continuationOf: null,
          ctrlKey: true,
          altKey: false,
          shiftKey: false,
          metaKey: false,
        },
      },
    },
    {
      kind: 'signal',
      recordSeq: 2,
      segmentId: 0,
      activeTimeUs: 1100001,
      signal: {
        id: 'typing',
        kind: 'typing',
        startTimeUs: 1000001,
        endTimeUs: 1000101,
        point: null,
        data: {
          eventCount: 2,
          activity: 'keyboard',
          privacy: 'normal',
          groupId: 'typing',
          continuationOf: null,
        },
      },
    },
    {
      kind: 'keyboard-repeat-block',
      recordSeq: 3,
      segmentId: 0,
      activeTimeUs: 1100001,
      ownerKind: 'signal',
      ownerId: 'typing',
      phase: 'onset',
      cadence: encodeRecordingEventCadence('typed', [1000001, 1000101]),
    },
    {
      kind: 'keyboard-repeat-block',
      recordSeq: 4,
      segmentId: 0,
      activeTimeUs: 1100001,
      ownerKind: 'action',
      ownerId: 'key',
      phase: 'repeat',
      cadence: encodeRecordingEventCadence('repeated', [1000051]),
    },
  ];
  const before = JSON.stringify(project);
  const rendered = await prepareRecordingEventsProject(project, { start: 1, end: 2 }, async () => ({
    writerGeneration: 'generation',
    records,
  }));
  const markers = projectActionFeedbackMarkers(rendered, group);
  expect(markers.find((marker) => marker.ref.id === 'key')?.keyboardAttack?.time).toBe(1.000001);
  expect(cues(buildProjectActionAudioPlan(rendered)).map((cue) => cue.start)).toEqual([
    1.000001, 1.000001, 1.000051, 1.000101,
  ]);
  expect(resolveVideoCompositionActions(rendered, 1.05)).toHaveLength(1);
  expect(JSON.stringify(rendered)).toBe(before);
  expect(project.actionEvents).toEqual([]);
  expect(group.signals).toEqual([]);
});

it('uses prepared archived cursor points for the recorded drag path instead of a straight down-up guess', async () => {
  const descriptor: CursorTrajectoryDescriptor = {
    format: 'cursor-trajectory-v1',
    formatVersion: 1,
    algorithm: 'sed-window-v1',
    encoding: 'json-ascii-int-v1',
    trajectoryId: 'a'.repeat(32),
    state: 'complete',
    finalized: true,
    totalBlocks: 1,
    totalRecords: 5,
    totalSamples: 3,
    totalBytes: 2000,
    streamSha256: 'b'.repeat(64),
  };
  const project = createVideoProjectFromRecording({
    recordingId: 'recording',
    filename: 'drag.webm',
    width: 100,
    height: 100,
    duration: 2,
    mimeType: 'video/webm',
    size: 100,
    cursorTrajectory: descriptor,
    sourceNormalizedActionEvents: [
      {
        id: 'drag',
        kind: 'CLICK',
        time: 0,
        duration: 1,
        point: { x: 0.1, y: 0.2 },
        label: 'Click',
        preset: 'NONE',
        data: {
          gestureId: 'gesture',
          gestureType: 'drag',
          button: 0,
          downTime: 0,
          upTime: 1,
          pressDuration: 1,
          completion: 'released',
          upX: 0.1,
          upY: 0.2,
        },
      },
    ],
  });
  const records: CursorTrajectoryRecord[] = [
    {
      kind: 'segment',
      segmentId: 0,
      activeTimeUs: 0,
      width: 100,
      height: 100,
      reason: 'start',
      clock: {
        source: 'dom-event-time',
        timestampQuantumUs: null,
        resolutionBoundUs: null,
        mappingUncertaintyUs: null,
      },
    },
  ];
  for (const [index, x] of [10, 90, 10].entries())
    records.push({
      kind: 'sample',
      segmentId: 0,
      observationSeq: index,
      activeTimeUs: index * 500000,
      xQ8: x * 256,
      yQ8: 20 * 256,
      observed: true,
      visible: true,
      event: 'move',
      button: 'none',
      relatedObservationSeq: null,
      anchors: [],
    });
  records.push({ kind: 'boundary', segmentId: 0, activeTimeUs: 1100000, reason: 'stop' });
  const prepared = await prepareCursorTrajectoryProject(project, 0.5, async () => ({
    fromTimeUs: 0,
    toTimeUs: null,
    initialSegment: null,
    records,
  }));
  const marker = projectActionFeedbackMarkers(prepared, prepared.actionFeedback![0]!)[0];
  expect(marker?.gesture?.path).toEqual(
    expect.arrayContaining([expect.objectContaining({ time: 0.5, x: 0.9, y: 0.2 })])
  );
});

it('preserves visualAnchor phase, gaps and recorded cadence in Montage v57 audio and gesture feedback', async () => {
  const { applyVideoProjectMutationPatch } = await import('../project/mutation');
  const { iterateReviewActionAudioCues } = await import('./action-audio');
  const { encodeRecordingEventCadence } = await import('../project/recording-events/records');
  const { attachRecordingEventGroups } = await import('../project/recording-events/project-facts');
  const base = createVideoProjectFromRecording({
    recordingId: 'rec-v57',
    filename: 'rec.webm',
    width: 1280,
    height: 720,
    duration: 10,
    mimeType: 'video/webm',
    size: 1024,
    recordingSignals: [
      {
        id: 'typing-1',
        kind: 'typing',
        startTime: 1,
        endTime: 3,
        point: null,
        data: {},
      },
    ],
    sourceNormalizedActionEvents: [],
  });
  const clip = base.clips.find((item) => item.type === 'VIDEO')!;
  if (clip.type !== 'VIDEO' || !clip.sourceInstanceId) throw new Error('Missing video clip');
  const { default: eventsFixture } = await import('../project/recording-events/fixtures.json');
  const { isRecordingEventsDescriptor } = await import('../project/recording-events/records');
  if (!isRecordingEventsDescriptor(eventsFixture.descriptor))
    throw new Error('Invalid recording events fixture.');
  const descriptor = eventsFixture.descriptor;
  const v57 = applyVideoProjectMutationPatch(base, {
    clips: [{ ...clip, sourceInteractionTiming: { time: 0, sourceTime: 0, rate: 1 } }],
    actionFeedback: [
      {
        ...base.actionFeedback![0]!,
        events: descriptor,
        settings: [
          {
            ref: { kind: 'signal', id: 'typing-1' },
            enabled: true,
            presetId: 'typing-recorded-v2',
            volume: 0.5,
            offset: 0,
          },
        ],
      },
    ],
    sourceInteractionDocuments: [
      {
        id: 'doc-v57',
        binding: { assetId: clip.assetId, sourceInstanceId: clip.sourceInstanceId },
        cursorMotions: [],
        cursorEnabled: true,
        keyboardEnabled: true,
        mouseEnabled: true,
        timeline: {
          presses: [],
          overrides: [
            {
              ref: { kind: 'signal', id: 'typing-1' },
              timeDomain: 'result',
              start: 1.0,
              end: 3.0,
              enabled: true,
              sourceRange: { start: 1.0, end: 3.0 },
              // Scenario E: rate 1 on [1, 2] (phase 0..1), rate 2 -> 0.5x phase on [2, 4] (phase 1..2).
              visualAnchor: [
                { start: 1.0, end: 2.0, offset: 0, rate: 1 },
                { start: 2.0, end: 4.0, offset: 1.0, rate: 2 },
              ],
            },
          ],
        },
      },
    ],
  });
  const prepared = attachRecordingEventGroups(v57, { start: 0, end: 10 }, [
    {
      recordingId: 'rec-v57',
      sourceInstanceId: clip.sourceInstanceId,
      eventStreamId: descriptor.eventStreamId,
      descriptor,
      writerGeneration: 'gen-1',
      actions: [],
      signals: [
        {
          id: 'typing-1',
          kind: 'typing',
          startTime: 1,
          endTime: 3,
          point: null,
          data: {},
        },
      ],
      cadence: new Map([
        [
          JSON.stringify(['signal', 'typing-1']),
          {
            onsets: [encodeRecordingEventCadence('typing-1', [1_200_000, 2_500_000])],
            repeats: [],
          },
        ],
      ]),
    },
  ]);
  const plan = buildProjectActionAudioPlan(prepared);
  const cues = [...iterateReviewActionAudioCues(plan, { start: 0, end: 10 })].flat();
  // Attack at 1.2s (phase 0.2) -> result 1.2s; attack at 2.5s (phase 1.5) -> 2.0 + (1.5 - 1.0) * 2 = 3.0s.
  expect(cues.map((cue) => Number(cue.start.toFixed(3)))).toEqual([1.2, 3.0]);
});

it('uses binary search over sorted run clips in evaluateProjectGestureFeedback and skips inactive styles', () => {
  const project = fixture();
  const baseClip = project.clips.find((clip) => clip.type === 'VIDEO')!;
  if (baseClip.type !== 'VIDEO') throw new Error('Missing video clip');
  const clipCount = 24;
  const rawClips = Array.from({ length: clipCount }, (_, i) => ({
    ...baseClip,
    id: `g-clip-${i}`,
    startTime: i,
    duration: 1,
    sourceStart: i,
    sourceDuration: 1,
    sourceInteractionTiming: { time: i, sourceTime: i, rate: 1 },
  }));
  project.duration = clipCount;
  project.sourceInteractionDocuments = [
    {
      id: 'doc-gesture',
      binding: { assetId: baseClip.assetId, sourceInstanceId: baseClip.sourceInstanceId! },
      cursorMotions: [],
      cursorEnabled: false,
      keyboardEnabled: true,
      mouseEnabled: true,
      feedback: {
        settings: [],
        gestureStyles: [
          { ...patchReviewClicks([], ['c-late'], { effect: 'ripple', before: 0, after: 0.5 })[0]! },
        ],
      },
      timeline: {
        presses: [
          {
            id: 'c-late',
            family: 'mouse',
            timeDomain: 'result',
            start: 22.1,
            end: 22.5,
            visualAnchor: [{ start: 22.1, end: 22.5, offset: 0, rate: 1 }],
            label: 'Click',
            button: 0,
            x: 0.5,
            y: 0.5,
          },
        ],
        overrides: [],
      },
    },
  ];
  project.actionFeedback = [];
  let clipStartReads = 0;
  project.clips = rawClips.map(
    (clip) =>
      new Proxy(clip, {
        get(target, prop, receiver) {
          if (prop === 'startTime') clipStartReads += 1;
          return Reflect.get(target, prop, receiver);
        },
      })
  );
  // Prime cached plan, then verify per-frame lookup is O(log clips), not O(clips).
  expect(evaluateProjectGestureFeedback(project, 22.2)).toHaveLength(1);
  clipStartReads = 0;
  expect(evaluateProjectGestureFeedback(project, 22.2)).toHaveLength(1);
  expect(clipStartReads).toBeLessThan(15);

  // When all gesture styles are off, preparation skips feedback run scans.
  const inactiveProject = {
    ...project,
    sourceInteractionDocuments: [
      {
        ...project.sourceInteractionDocuments[0]!,
        feedback: {
          settings: [],
          gestureStyles: [{ ...patchReviewClicks([], ['c-late'], { effect: 'off' })[0]! }],
        },
      },
    ],
  };
  clipStartReads = 0;
  expect(evaluateProjectGestureFeedback(inactiveProject, 22.2)).toEqual([]);
  expect(clipStartReads).toBe(0);
});
