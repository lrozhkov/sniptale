import { editProjectSourceInteraction } from '../project/source-interaction-authoring';
import { createVideoProjectFromRecording } from '../project/factories/creation';
import { projectSourceInteractionActions } from '../project/source-interaction-documents';
import { resolveReviewInteractions } from './interaction-timeline';
import { patchReviewClicks } from './advanced/click-animation';
import { patchReviewKeys } from '../project/action-feedback/key-animation';
import { resolveVideoCompositionActions } from '../composition/timeline/frame/actions';
import eventsFixture from '../project/recording-events/fixtures.json';
import { isRecordingEventsDescriptor } from '../project/recording-events/records';
import { applyVideoProjectMutationPatch } from '../project/mutation';
import { expect, it } from 'vitest';
import { buildReviewTimeMap } from './timeline';
import { parseHydratableVideoProject } from '../project/validation/root';
import {
  getVideoProjectClickStyle,
  getVideoProjectKeyStyle,
} from '../project/action-feedback/projection';
import { resolveVideoProjectActionOccurrences } from '../project/action-occurrences';
import { resolveVideoProjectActionPresentations } from '../project/action-presentation';
import { evaluateReviewClicks, scheduleReviewClicks } from './click-animation';
import { scheduleReviewKeys } from './key-animation';
import { applyReviewOperation } from './document';
import { REVIEW_CLICK_DEFAULT } from '../project/action-feedback/validation';
import {
  REVIEW_KEY_DEFAULT,
  REVIEW_KEY_VIEWPORT_WIDTH,
} from '../project/action-feedback/key-animation';
import { drawActionCompositionState } from '../composition/draw/effects/actions';
import { drawReviewKeys } from '../../../workflows/video-review/render-key-animation';
import {
  buildProjectActionAudioPlan,
  evaluateProjectGestureFeedback,
} from './project-action-audio';
import { buildReviewActionAudioPlan, iterateReviewActionAudioCues } from './action-audio';
import { projectReviewTelemetry } from './telemetry';
import { planReviewProjectConversion } from './project-conversion';

import { fixture, actionFixture } from './project-conversion.test-support';

it.each(['recording', 'project-asset'] as const)(
  'preserves captured actions, dormant styles and sound on the %s source through cut, speed and Native reopen',
  (kind) => {
    const { input, events, signals } = actionFixture();
    if (kind === 'project-asset')
      input.seed.assets[0]!.source = {
        kind,
        projectAssetId: 'retained',
        originRecordingId: 'recording',
      };
    const before = structuredClone(input);
    const result = planReviewProjectConversion(input);
    if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
    const project = parseHydratableVideoProject(JSON.parse(JSON.stringify(result.project)));
    if (!project) throw new Error('Expected Native reopen');
    expect(project.actionFeedback![0]).toEqual({
      recordingId: 'recording',
      sourceInstanceId: result.timeline.sourceInstanceId,
      signals,
      settings: input.document.advancedContent.actionAudio,
      gestureStyles: input.document.advancedContent.clickAnimations,
      keyStyles: input.document.advancedContent.keyAnimations,
    });
    expect(project.actionEvents).toEqual(
      before.seed.actionEvents.map((event) => ({
        ...event,
        anchor: { ...event.anchor, sourceInstanceId: result.timeline.sourceInstanceId },
      }))
    );
    expect(project.cameraFollowDefaults).toEqual(
      input.document.advancedContent.cameraFollowDefaults
    );
    expect(getVideoProjectClickStyle(project, project.actionEvents[0]!)).toEqual(
      input.document.advancedContent.clickAnimations![0]
    );
    expect(getVideoProjectKeyStyle(project, project.actionEvents[1]!)).toEqual(
      input.document.advancedContent.keyAnimations!.find((style) => style.id === 'key')
    );
    expect(
      project.actionEvents.some(
        (event) =>
          event.anchor.kind === 'recording-source' && event.anchor.sourceEventId === 'hidden'
      )
    ).toBe(true);
    expect(
      resolveVideoProjectActionOccurrences(project).map((row) => [
        row.event.anchor.kind === 'recording-source' ? row.event.anchor.sourceEventId : '',
        row.time,
      ])
    ).toEqual([
      ['click', 1],
      ['key', 3.5],
    ]);
    const markers = projectReviewTelemetry(
      {
        actionEvents: events.map((event) => ({
          ...event,
          recordingPoint: event.point,
          point: event.point
            ? { x: event.point.x * input.source.width, y: event.point.y * input.source.height }
            : null,
        })),
        signals,
        cursorTrack: null,
      },
      input.source.duration
    ).markers;
    const segments = buildReviewTimeMap(input.source.duration, input.document.edits);
    const clickCues = scheduleReviewClicks(
      markers,
      input.document.advancedContent.clickAnimations!,
      segments
    );
    for (const time of [0, 1, 1.1, 1.3, 2, 3, 3.5, 5]) {
      expect(evaluateProjectGestureFeedback(project, time).map((row) => row.frame)).toEqual(
        evaluateReviewClicks(clickCues, time)
      );
    }
    const gallery = buildReviewActionAudioPlan({
      markers,
      settings: input.document.advancedContent.actionAudio!,
      segments: buildReviewTimeMap(input.source.duration, input.document.edits),
      applied: true,
    });
    const cues = (plan: ReturnType<typeof buildReviewActionAudioPlan>) =>
      [...iterateReviewActionAudioCues(plan, { start: 0, end: plan.duration })]
        .flat()
        .map(({ id: _id, ...cue }) => cue);
    const nativeCues = cues(buildProjectActionAudioPlan(project));
    expect(nativeCues.length).toBeGreaterThan(0);
    expect(nativeCues).toEqual(cues(gallery));
    expect(planReviewProjectConversion(input)).toEqual(result);
    expect(input).toEqual(before);
  }
);

it('refuses foreign, manual and previously authored seed actions instead of rebinding them to this source', () => {
  const { input } = actionFixture();
  const invalid = [
    (seed: typeof input.seed) => {
      seed.actionEvents[0]!.anchor = { kind: 'project', time: 1 };
    },
    (seed: typeof input.seed) => {
      const anchor = seed.actionEvents[0]!.anchor;
      if (anchor.kind === 'recording-source') anchor.recordingId = 'other';
    },
    (seed: typeof input.seed) => {
      const anchor = seed.actionEvents[0]!.anchor;
      if (anchor.kind === 'recording-source') anchor.sourceInstanceId = 'other';
    },
    (seed: typeof input.seed) => {
      seed.actionFeedback![0]!.sourceInstanceId = 'other';
    },
    (seed: typeof input.seed) => {
      seed.actionFeedback![0]!.settings = input.document.advancedContent.actionAudio!;
    },
    (seed: typeof input.seed) => {
      seed.actionFeedback!.push(structuredClone(seed.actionFeedback![0]!));
    },
  ];
  for (const change of invalid) {
    const candidate = structuredClone(input);
    change(candidate.seed);
    const before = structuredClone(candidate);
    expect(planReviewProjectConversion(candidate)).toEqual({
      status: 'blocked',
      issues: [{ kind: 'invalid-seed' }],
    });
    expect(candidate).toEqual(before);
  }
  const noSource = fixture();
  noSource.seed.assets[0]!.source = { kind: 'library-asset', mediaId: 'media' };
  noSource.document.advancedContent.actionAudio = input.document.advancedContent.actionAudio!;
  expect(planReviewProjectConversion(noSource)).toEqual({
    status: 'blocked',
    issues: [{ kind: 'interaction-source' }],
  });
});

it('retains explicit empty action settings and suppresses sound through the common master switch', () => {
  const { input } = actionFixture();
  input.document.advancedContent.actionsEnabled = false;
  const result = planReviewProjectConversion(input);
  if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
  expect(buildProjectActionAudioPlan(result.project).descriptors).toEqual([]);
  expect(result.project.actionFeedback![0]!.settings).toEqual(
    input.document.advancedContent.actionAudio
  );
  input.document.advancedContent.actionAudio = [];
  input.document.advancedContent.clickAnimations = [];
  input.document.advancedContent.keyAnimations = [];
  const empty = planReviewProjectConversion(input);
  if (empty.status !== 'prepared') throw new Error(JSON.stringify(empty));
  expect(empty.project.actionFeedback![0]).toMatchObject({
    settings: [],
    gestureStyles: [],
    keyStyles: [],
  });
});

it('keeps feedback on the converted insertion when the same source is added as another ordinary clip', () => {
  const { input } = actionFixture();
  const result = planReviewProjectConversion(input);
  if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
  const project = structuredClone(result.project);
  const clip = project.clips.find((clip) => clip.type === 'VIDEO')!;
  project.clips.push({
    ...structuredClone(clip),
    id: 'second-insertion',
    sourceInstanceId: 'second-instance',
    startTime: project.duration,
    groupId: null,
    linkMode: 'DETACHED',
  });
  project.duration += clip.duration;
  const restored = parseHydratableVideoProject(JSON.parse(JSON.stringify(project)));
  if (!restored) throw new Error('Expected ordinary montage reopen');
  expect(
    resolveVideoProjectActionOccurrences(restored).every((row) => row.clipId !== 'second-insertion')
  ).toBe(true);
  expect(evaluateProjectGestureFeedback(restored, result.project.duration + 1.1)).toEqual([]);
  expect(
    [
      ...iterateReviewActionAudioCues(buildProjectActionAudioPlan(restored), {
        start: result.project.duration,
        end: project.duration,
      }),
    ].flat()
  ).toEqual([]);
});

it('creates an ordinary feedback group for captured events even when the seed has no explicit group', () => {
  const { input } = actionFixture();
  delete input.seed.actionFeedback;
  delete input.document.advancedContent.actionAudio;
  delete input.document.advancedContent.clickAnimations;
  delete input.document.advancedContent.keyAnimations;
  const result = planReviewProjectConversion(input);
  if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
  expect(result.project.actionFeedback).toEqual([
    {
      recordingId: 'recording',
      sourceInstanceId: result.timeline.sourceInstanceId,
      settings: [],
      signals: [],
    },
  ]);
  expect(getVideoProjectClickStyle(result.project, result.project.actionEvents[0]!)?.effect).toBe(
    'off'
  );
});

it('preserves the original event stream descriptor without materializing its facts during promotion', () => {
  if (!isRecordingEventsDescriptor(eventsFixture.descriptor)) throw new Error('Invalid fixture.');
  const input = fixture();
  const clip = input.seed.clips.find((clip) => clip.type === 'VIDEO');
  if (!clip || clip.type !== 'VIDEO' || !clip.sourceInstanceId) throw new Error('Missing source.');
  input.seed = applyVideoProjectMutationPatch(input.seed, {
    actionFeedback: [
      {
        recordingId: 'recording',
        sourceInstanceId: clip.sourceInstanceId,
        settings: [],
        signals: [],
        events: eventsFixture.descriptor,
      },
    ],
  });
  const plan = planReviewProjectConversion(input);
  expect(plan.status).toBe('prepared');
  if (plan.status !== 'prepared') throw new Error('Compact event transfer was refused.');
  const reopened = parseHydratableVideoProject(JSON.parse(JSON.stringify(plan.project)));
  expect(reopened?.actionFeedback?.[0]?.events).toEqual(eventsFixture.descriptor);
  expect(reopened?.actionFeedback?.[0]?.sourceInstanceId).toBe(plan.timeline.sourceInstanceId);
  expect(reopened?.actionEvents).toEqual([]);
  expect(reopened?.actionFeedback?.[0]?.signals).toEqual([]);
});

it('maps authored interaction source data without silently dropping it', () => {
  const input = fixture();
  input.document.advancedContent.interactionTimeline = {
    presses: [
      {
        id: 'authored',
        family: 'keyboard',
        start: 1,
        end: 2,
        label: 'Cmd+K',
        keys: ['Cmd', 'K'],
        button: 0,
        x: 0.5,
        y: 0.5,
      },
    ],
    overrides: [],
  };
  const before = structuredClone(input.document);
  const result = planReviewProjectConversion(input);
  expect(result.status).toBe('prepared');
  if (result.status !== 'prepared') throw new Error('Expected complete authoring mapping');
  expect(result.project.sourceInteractionDocuments?.[0]?.timeline).toEqual(
    input.document.advancedContent.interactionTimeline
  );
  expect(input.document).toEqual(before);
});

function authoredInteractionTimeline() {
  return {
    presses: [
      {
        id: 'authored-key',
        family: 'keyboard' as const,
        start: 1,
        end: 2,
        label: 'Cmd+K',
        keys: ['Cmd', 'K'],
        button: 0,
        x: 0.4,
        y: 0.5,
      },
      {
        id: 'authored-click',
        family: 'mouse' as const,
        start: 4,
        end: 4.2,
        label: 'Click',
        button: 0,
        x: 0.3,
        y: 0.2,
      },
    ],
    overrides: [
      { ref: { kind: 'action' as const, id: 'click' }, start: 2, end: 2.1, enabled: false },
    ],
  };
}

it('retains authored keyboard and mouse source intervals independently from captured facts', () => {
  const { input } = actionFixture();
  const timeline = authoredInteractionTimeline();
  input.document.advancedContent.interactionTimeline = timeline;
  const before = structuredClone(input);
  const result = planReviewProjectConversion(input);
  expect(result.status).toBe('prepared');
  if (result.status !== 'prepared') throw new Error('Authored interactions were not mapped');
  const reopened = parseHydratableVideoProject(JSON.parse(JSON.stringify(result.project)));
  expect(reopened).not.toBeNull();
  expect(reopened).toMatchObject({ sourceInteractionDocuments: [{ timeline }] });
  expect(reopened?.actionEvents).toEqual(
    before.seed.actionEvents.map((event) => ({
      ...event,
      anchor: { ...event.anchor, sourceInstanceId: result.timeline.sourceInstanceId },
    }))
  );
  expect(input).toEqual(before);
});

function convertedSourceInteractions() {
  const { input } = actionFixture();
  input.ui.tracks = { ...input.ui.tracks, mouse: true, keyboard: true };
  input.document.advancedContent.interactionTimeline = authoredInteractionTimeline();
  const result = planReviewProjectConversion(input);
  if (result.status !== 'prepared') throw new Error('Expected converted source interactions');
  const project = result.project;
  const occurrences = resolveVideoProjectActionOccurrences(project);
  const click = occurrences.find((row) => row.event.label === 'Click');
  const key = occurrences.find((row) => row.event.label === 'Cmd+K');
  if (!click || !key) throw new Error('Expected both authored inputs');
  return { project, click, key };
}

it('keeps the edited click position when clearing its presentation after reopen', () => {
  const { project, click, key } = convertedSourceInteractions();
  const before = structuredClone(project);
  const point = { x: 0.75, y: 0.25 };
  const edited = editProjectSourceInteraction(project, click.eventId, {
    clipId: click.clipId,
    presentation: { point, duration: 0.5 },
  });
  const reopened = parseHydratableVideoProject(JSON.parse(JSON.stringify(edited)));
  if (!reopened) throw new Error('Expected the edited project to reopen');
  const actions = resolveVideoProjectActionOccurrences(reopened);
  expect(actions.find((row) => row.eventId === click.eventId)?.event).toMatchObject({ point });
  expect(actions.find((row) => row.eventId === click.eventId)?.event.presentation).toEqual({
    duration: 0.5,
  });
  expect(actions.find((row) => row.eventId === key.eventId)?.event).toEqual(key.event);
  const reset = editProjectSourceInteraction(reopened, click.eventId, { presentation: null })!;
  const restored = resolveVideoProjectActionOccurrences(reset).find(
    (row) => row.eventId === click.eventId
  );
  expect(restored?.event.point).toEqual(point);
  expect(restored?.event.presentation).toBeUndefined();
  expect(reset.actionEvents).toEqual(before.actionEvents);
  expect(project).toEqual(before);
});

it('refuses stale placements and invalid point edits without partially moving an input', () => {
  const { project, click, key } = convertedSourceInteractions();
  const before = structuredClone(project);
  const point = { x: 0.5, y: 0.5 };
  expect(editProjectSourceInteraction(project, project.actionEvents[0]!.id, { point })).toBeNull();
  expect(editProjectSourceInteraction(project, key.eventId, { clipId: key.clipId, point })).toBe(
    project
  );
  expect(editProjectSourceInteraction(project, click.eventId, { clipId: key.clipId, point })).toBe(
    project
  );
  const edit = (patch: Parameters<typeof editProjectSourceInteraction>[2]) =>
    editProjectSourceInteraction(project, click.eventId, { clipId: click.clipId, ...patch });
  expect(edit({})).toBe(project);
  expect(edit({ presentation: { duration: -1 } })).toBe(project);
  expect(edit({ time: Number.NaN })).toBe(project);
  expect(edit({ time: click.time + 0.25, point: { x: 0.5, y: 1.1 } })).toBe(project);
  expect(edit({ point: null })).toBe(project);
  expect(project).toEqual(before);
});

it.each(['recording', 'imported'] as const)(
  'preserves %s authored key/click pixels and sound through cut, rate, reopen and clip movement',
  (kind) => {
    const input = fixture();
    if (kind === 'imported') {
      input.seed.assets[0]!.source = { kind: 'project-asset', projectAssetId: 'imported-video' };
      input.seed.source = { kind: 'manual' };
      input.seed.baseRecordingId = null;
    }
    input.document.edits.push({
      id: 'rate',
      kind: 'speed',
      start: 4,
      end: 6,
      requestedStart: 4,
      requestedEnd: 6,
      rate: 2,
      audio: 'speed',
    });
    const timeline = {
      presses: [
        {
          id: 'key',
          family: 'keyboard' as const,
          start: 1.2,
          end: 1.3,
          label: 'Cmd+K',
          keys: ['Cmd', 'K'],
          button: 0,
          x: 0.4,
          y: 0.5,
        },
        {
          id: 'click',
          family: 'mouse' as const,
          start: 5,
          end: 5.1,
          label: 'Click',
          button: 0,
          x: 0.3,
          y: 0.2,
        },
      ],
      overrides: [],
    };
    input.document.advancedContent.interactionTimeline = timeline;
    input.document.advancedContent.clickAnimations = patchReviewClicks([], ['click'], {
      effect: 'ripple',
    });
    input.document.advancedContent.keyAnimations = patchReviewKeys([], ['key'], { enabled: true });
    const settings = [
      {
        ref: { kind: 'action' as const, id: 'click' },
        enabled: true,
        presetId: 'mouse-soft-v1' as const,
        volume: 0.5,
        offset: 0,
      },
    ];
    input.document.advancedContent.actionAudio = settings;
    const result = planReviewProjectConversion(input);
    expect(result.status).toBe('prepared');
    if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
    const reopened = parseHydratableVideoProject(JSON.parse(JSON.stringify(result.project)))!;
    expect(reopened).not.toBeNull();
    expect(reopened.actionEvents).toEqual([]);
    expect(
      resolveVideoProjectActionOccurrences(reopened).map((o) => [o.event.label, o.time])
    ).toEqual([
      ['Cmd+K', 1.2],
      ['Click', 3.5],
    ]);
    expect(
      resolveVideoCompositionActions(reopened, 1.25).some(
        (state) => state.renderKind === 'keystroke' && state.event.label === 'Cmd+K'
      )
    ).toBe(true);
    expect(
      resolveVideoCompositionActions(reopened, 3.6).some(
        (state) => state.gestureFeedback?.effect === 'ripple'
      )
    ).toBe(true);
    const cues = (plan: ReturnType<typeof buildReviewActionAudioPlan>) =>
      [...iterateReviewActionAudioCues(plan, { start: 0, end: plan.duration })]
        .flat()
        .map(({ id: _id, ...cue }) => cue);
    const gallery = buildReviewActionAudioPlan({
      markers: resolveReviewInteractions([], timeline),
      settings,
      segments: buildReviewTimeMap(input.source.duration, input.document.edits),
      applied: true,
    });
    expect(cues(gallery).length).toBeGreaterThan(0);
    expect(cues(buildProjectActionAudioPlan(reopened))).toEqual(cues(gallery));
    const clip = reopened.clips.find((clip) => clip.type === 'VIDEO' && clip.sourceStart === 4)!;
    const moved = applyVideoProjectMutationPatch(reopened, {
      duration: reopened.duration + 10,
      clips: reopened.clips.map((item) =>
        item.id === clip.id ? { ...item, startTime: item.startTime + 10 } : item
      ),
    });
    expect(
      resolveVideoProjectActionOccurrences(moved).find((o) => o.event.label === 'Click')?.time
    ).toBe(13.5);
    expect(
      resolveVideoCompositionActions(moved, 13.6).some(
        (state) => state.gestureFeedback?.effect === 'ripple'
      )
    ).toBe(true);
    expect(moved.sourceInteractionDocuments).toEqual(reopened.sourceInteractionDocuments);
    if (kind === 'imported') expect(reopened.actionFeedback).toBeUndefined();
  }
);

it('retains result keys, clicks and overrides inside a freeze after conversion and reopen', () => {
  const input = fixture();
  input.document.advancedContent.actionsEnabled = true;
  input.ui.tracks = { ...input.ui.tracks, keyboard: true, mouse: true };
  input.document.advancedContent.clickAnimations = patchReviewClicks([], ['held-mouse'], {
    effect: 'ripple',
    before: 0,
    after: 1,
  });
  input.document.advancedContent.keyAnimations = patchReviewKeys([], ['held-keyboard'], {
    enabled: true,
  });
  input.document.edits = [
    {
      id: 'hold',
      kind: 'freeze',
      start: 2,
      end: 2,
      requestedStart: 2,
      requestedEnd: 2,
      duration: 2,
      frameTime: 1.98,
      frameDuration: 0.04,
    },
  ];
  input.document.advancedContent.interactionTimeline = {
    presses: ['keyboard', 'mouse'].map((family, index) => ({
      id: `held-${family}`,
      family: family as 'keyboard' | 'mouse',
      start: 2.25 + index * 0.5,
      end: 2.5 + index * 0.5,
      timeDomain: 'result' as const,
      label: family === 'keyboard' ? 'K' : 'Click',
      button: 0,
      x: 0.3,
      y: 0.4,
    })),
    overrides: [
      {
        ref: { kind: 'action', id: 'held-mouse' },
        start: 3,
        end: 3.5,
        timeDomain: 'result',
        enabled: true,
      },
    ],
  };
  const result = planReviewProjectConversion(input);
  if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
  const project = parseHydratableVideoProject(JSON.parse(JSON.stringify(result.project)))!;
  const occurrences = resolveVideoProjectActionOccurrences(project);
  expect(occurrences.map((row) => [row.event.label, row.time, row.event.capturedDuration])).toEqual(
    [
      ['K', 2.25, 0.25],
      ['Click', 3, 0.5],
    ]
  );
  expect(
    occurrences.every(
      (row) => row.clipId === result.timeline.videoClips.find((clip) => clip.startTime === 2)?.id
    )
  ).toBe(true);
  const click = occurrences.find((row) => row.event.kind === 'CLICK')!;
  const before = resolveVideoCompositionActions(project, 3.1).find(
    (row) => row.event.id === click.eventId
  )!;
  const after = resolveVideoCompositionActions(project, 3.3).find(
    (row) => row.event.id === click.eventId
  )!;
  expect(before).toBeDefined();
  expect(after.gestureFeedback!.radius).toBeGreaterThan(before.gestureFeedback!.radius);
  const edited = editProjectSourceInteraction(project, click.eventId, {
    clipId: click.clipId,
    time: 3.25,
  })!;
  expect(
    resolveVideoProjectActionOccurrences(edited).find((row) => row.eventId === click.eventId)?.time
  ).toBeCloseTo(3.25);
  expect(
    projectSourceInteractionActions(project, project.actionEvents).find(
      (event) => event.id === click.eventId
    )?.capturedDuration
  ).toBe(0.5);
});

it('projects a captured action override into held result time without changing its source fact', () => {
  const { input } = actionFixture();
  input.document.edits = [
    {
      id: 'hold',
      kind: 'freeze',
      start: 2,
      end: 2,
      requestedStart: 2,
      requestedEnd: 2,
      duration: 2,
      frameTime: 1.98,
      frameDuration: 0.04,
    },
  ];
  input.document.advancedContent.interactionTimeline = {
    presses: [],
    overrides: [
      {
        ref: { kind: 'action', id: 'key' },
        start: 2.25,
        end: 2.75,
        enabled: true,
        timeDomain: 'result',
        sourceRange: { start: 5, end: 5.2 },
      },
    ],
  };
  const facts = structuredClone(input.seed.actionEvents);
  const result = planReviewProjectConversion(input);
  if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
  const project = parseHydratableVideoProject(JSON.parse(JSON.stringify(result.project)))!;
  const occurrence = resolveVideoProjectActionOccurrences(project).find(
    (row) => row.event.anchor.kind !== 'project' && row.event.anchor.sourceEventId === 'key'
  )!;
  expect(occurrence.time).toBe(2.25);
  expect(occurrence.event.capturedDuration).toBe(0.5);
  expect(project.clips.find((clip) => clip.id === occurrence.clipId)?.startTime).toBe(2);
  expect(input.seed.actionEvents).toEqual(facts);
  expect(
    project.actionEvents.find(
      (event) => event.anchor.kind !== 'project' && event.anchor.sourceEventId === 'key'
    )?.anchor
  ).toMatchObject({ sourceTime: 5 });
});

it('retains a detached result press through conversion without a redundant parent clock flag', () => {
  const input = fixture();
  input.document.edits = [
    {
      id: 'hold',
      kind: 'freeze',
      start: 2,
      end: 2,
      requestedStart: 2,
      requestedEnd: 2,
      duration: 2,
      frameTime: 1.98,
      frameDuration: 0.04,
    },
  ];
  input.document.advancedContent.interactionTimeline = {
    presses: [],
    overrides: [
      {
        ref: { kind: 'action', id: 'detached' },
        start: 2.25,
        end: 2.75,
        enabled: true,
        source: {
          id: 'detached',
          family: 'keyboard',
          start: 2.25,
          end: 2.75,
          timeDomain: 'result',
          label: 'K',
          button: 0,
          x: 0.5,
          y: 0.5,
        },
      },
    ],
  };
  const result = planReviewProjectConversion(input);
  if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
  const project = parseHydratableVideoProject(JSON.parse(JSON.stringify(result.project)))!;
  expect(project.version).toBe(56);
  expect(resolveVideoProjectActionOccurrences(project).map((row) => row.time)).toEqual([2.25]);
});

it('preserves cut-covered press identity, keeps cut onset silent, and blocks over-budget Montage conversion', () => {
  const input = fixture();
  input.document.edits = [
    { id: 'c1', kind: 'cut', start: 2, end: 5, requestedStart: 2, requestedEnd: 5 },
  ];
  input.document.advancedContent.actionsEnabled = true;
  input.ui.tracks = { ...input.ui.tracks, keyboard: true, mouse: true };
  input.document.advancedContent.actionAudio = [
    {
      ref: { kind: 'action', id: 'cut-mouse' },
      enabled: true,
      presetId: 'mouse-classic-v1',
      volume: 0.5,
      offset: 0,
    },
  ];
  input.document.advancedContent.interactionTimeline = {
    presses: [
      {
        id: 'moved-key',
        family: 'keyboard',
        timeDomain: 'result',
        start: 2.4,
        end: 2.6,
        visualAnchor: [{ start: 2.4, end: 2.6, offset: 0, rate: 1 }],
        label: 'Cmd+K',
        keys: ['Meta', 'K'],
        button: 0,
        x: 0.5,
        y: 0.5,
      },
      {
        id: 'cut-mouse',
        family: 'mouse',
        timeDomain: 'result',
        start: 4.7,
        end: 5.6,
        visualAnchor: [{ start: 4.7, end: 5.6, offset: 0, rate: 1 }],
        label: 'Click',
        button: 0,
        x: 0.4,
        y: 0.4,
      },
    ],
    overrides: [
      {
        ref: { kind: 'action', id: 'moved-key' },
        timeDomain: 'result',
        start: 6.2,
        end: 6.4,
        enabled: true,
        visualAnchor: [{ start: 6.2, end: 6.4, offset: 0, rate: 1 }],
      },
    ],
  };
  const result = planReviewProjectConversion(input);
  if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
  const project = parseHydratableVideoProject(JSON.parse(JSON.stringify(result.project)))!;
  const occurrences = resolveVideoProjectActionOccurrences(project);
  // moved-key survives at result 6.2 - 3 = 3.2 with its authored identity.
  expect(occurrences.map((row) => [row.event.label, Number(row.time.toFixed(3))])).toEqual([
    ['Cmd+K', 3.2],
  ]);
  // cut-mouse onset 4.7 is inside Cut [2, 5]: Montage audio plan must stay silent (no fresh attack at 2.0).
  const audioPlan = buildProjectActionAudioPlan(project);
  const cues = [
    ...iterateReviewActionAudioCues(audioPlan, { start: 0, end: audioPlan.duration }),
  ].flat();
  expect(cues).toEqual([]);

  // Paired click with unrelated Freeze where down is cut and up retained: plays only up.
  const pairedFixture = actionFixture();
  pairedFixture.input.seed = createVideoProjectFromRecording({
    ...pairedFixture.input.source,
    recordingId: 'recording',
    filename: 'Original.webm',
    hasAudio: true,
    sourceNormalizedActionEvents: [
      {
        id: 'click',
        kind: 'CLICK',
        time: 1,
        duration: 1.0,
        point: { x: 0.4, y: 0.6 },
        label: '',
        preset: 'NONE',
        data: {
          gestureId: 'click',
          gestureType: 'drag',
          button: 0,
          downTime: 1,
          downX: 0.4,
          downY: 0.6,
          maxExcursionCssPx: 12,
          upTime: 2,
          pressDuration: 1,
          upX: 0.5,
          upY: 0.6,
          completion: 'released',
        },
      },
    ],
    recordingSignals: [],
  });
  pairedFixture.input.seed.id = 'conversion-paired';
  pairedFixture.input.document.edits = [
    { id: 'c1', kind: 'cut', start: 0.5, end: 1.5, requestedStart: 0.5, requestedEnd: 1.5 },
    {
      id: 'f1',
      kind: 'freeze',
      start: 6,
      end: 6,
      requestedStart: 6,
      requestedEnd: 6,
      duration: 2,
      frameTime: 5.98,
      frameDuration: 0.04,
    },
  ];
  pairedFixture.input.document.advancedContent.actionAudio = [
    {
      ref: { kind: 'action', id: 'click' },
      enabled: true,
      presetId: 'mouse-classic-paired-v2',
      volume: 0.5,
      offset: 0,
    },
  ];
  pairedFixture.input.document.advancedContent.interactionTimeline = {
    presses: [],
    overrides: [
      {
        ref: { kind: 'action', id: 'click' },
        timeDomain: 'result',
        start: 1,
        end: 2,
        enabled: true,
        sourceRange: { start: 1, end: 2 },
        visualAnchor: [{ start: 1, end: 2, offset: 0, rate: 1 }],
      },
    ],
  };
  const pairedResult = planReviewProjectConversion(pairedFixture.input);
  if (pairedResult.status !== 'prepared') throw new Error(JSON.stringify(pairedResult));
  const pairedProject = parseHydratableVideoProject(
    JSON.parse(JSON.stringify(pairedResult.project))
  )!;
  const pairedCues = [
    ...iterateReviewActionAudioCues(buildProjectActionAudioPlan(pairedProject), {
      start: 0,
      end: pairedProject.duration,
    }),
  ].flat();
  expect(pairedCues.map((cue) => [cue.sampleId, Number(cue.start.toFixed(3))])).toEqual([
    ['mouse-click-03-v1', 1],
  ]);

  // Over-budget anchored timeline is blocked before slice allocation.
  const heavyInput = fixture();
  heavyInput.source = { ...heavyInput.source, duration: 200 };
  heavyInput.seed = {
    ...heavyInput.seed,
    duration: 200,
    assets: heavyInput.seed.assets.map((asset) => ({
      ...asset,
      metadata: { ...asset.metadata, duration: 200 },
    })),
    clips: heavyInput.seed.clips.map((clip) => ({
      ...clip,
      duration: 200,
      sourceDuration: 200,
    })),
  };
  heavyInput.document.edits = Array.from({ length: 100 }, (_, i) => ({
    id: `spd-${i}`,
    kind: 'speed' as const,
    start: i * 2,
    end: i * 2 + 1,
    requestedStart: i * 2,
    requestedEnd: i * 2 + 1,
    rate: 2 as const,
    audio: 'speed' as const,
  }));
  heavyInput.document.advancedContent.interactionTimeline = {
    presses: Array.from({ length: 400 }, (_, i) => ({
      id: `heavy-${i}`,
      family: 'mouse' as const,
      timeDomain: 'result' as const,
      start: 0,
      end: 200,
      visualAnchor: [{ start: 0, end: 200, offset: 0, rate: 1 }],
      label: 'Click',
      button: 0,
      x: 0.5,
      y: 0.5,
    })),
    overrides: [],
  };
  expect(planReviewProjectConversion(heavyInput)).toEqual({
    status: 'blocked',
    issues: [{ kind: 'unmapped-content', field: 'interactionTimeline' }],
  });
});

it(
  'transfers all five formerly accepted anchored workflows as editable Montage v57 projects ' +
    'without Freeze refs',
  async () => {
    // Scenario A: Head-cut [1.5, 2.0] on Freeze-straddling press [1.8, 2.6] across Freeze f1 at 2.0s (dur 2.0s).
    // Surviving slice: result [1.5, 2.1] with offset 0.2 -> cut-off onset must stay silent, visual starts mid-phase.
    const scenarioA = fixture();
    scenarioA.document.edits = [
      { id: 'c1', kind: 'cut', start: 1.5, end: 2.0, requestedStart: 1.5, requestedEnd: 2.0 },
      {
        id: 'f1',
        kind: 'freeze',
        start: 2.0,
        end: 2.0,
        requestedStart: 2.0,
        requestedEnd: 2.0,
        duration: 2.0,
        frameTime: 1.98,
        frameDuration: 0.04,
      },
    ];
    scenarioA.document.advancedContent.actionsEnabled = true;
    scenarioA.ui.tracks = { ...scenarioA.ui.tracks, keyboard: true, mouse: true };
    scenarioA.document.advancedContent.actionAudio = [
      {
        ref: { kind: 'action', id: 'head-cut-press' },
        enabled: true,
        presetId: 'mouse-classic-v1',
        volume: 0.5,
        offset: 0,
      },
    ];
    scenarioA.document.advancedContent.interactionTimeline = {
      presses: [
        {
          id: 'head-cut-press',
          family: 'mouse',
          timeDomain: 'result',
          start: 1.8,
          end: 2.6,
          visualAnchor: [
            { start: 1.8, end: 2.0, offset: 0, rate: 1 },
            { start: 0, end: 0.6, offset: 0.2, rate: 1, freezeId: 'f1', sourceTime: 2.0 },
          ],
          label: 'Click',
          button: 0,
          x: 0.4,
          y: 0.5,
        },
      ],
      overrides: [],
    };
    const resA = planReviewProjectConversion(scenarioA);
    expect(resA.status).toBe('prepared');
    if (resA.status !== 'prepared') throw new Error(JSON.stringify(resA));
    expect(resA.project.version).toBe(57);
    const reopenedA = parseHydratableVideoProject(JSON.parse(JSON.stringify(resA.project)));
    expect(reopenedA).not.toBeNull();
    const pressA = reopenedA!.sourceInteractionDocuments![0]!.timeline.presses[0]!;
    expect(pressA.visualAnchor).toEqual([{ start: 1.5, end: 2.1, offset: 0.2, rate: 1 }]);
    // No Gallery Freeze references cross into Montage.
    expect(pressA.visualAnchor!.every((span) => span.freezeId === undefined)).toBe(true);
    // Cut-off onset (offset 0.2) must NOT restart audio at 1.5s.
    const cuesA = [
      ...iterateReviewActionAudioCues(buildProjectActionAudioPlan(reopenedA!), {
        start: 0,
        end: reopenedA!.duration,
      }),
    ].flat();
    expect(cuesA).toEqual([]);

    // Scenario B: Interior cut [1.8, 2.0] on Freeze-straddling press [1.6, 2.6] across Freeze f1 at 2.0s.
    const scenarioB = fixture();
    scenarioB.document.edits = [
      { id: 'c1', kind: 'cut', start: 1.8, end: 2.0, requestedStart: 1.8, requestedEnd: 2.0 },
      {
        id: 'f1',
        kind: 'freeze',
        start: 2.0,
        end: 2.0,
        requestedStart: 2.0,
        requestedEnd: 2.0,
        duration: 2.0,
        frameTime: 1.98,
        frameDuration: 0.04,
      },
    ];
    scenarioB.document.advancedContent.interactionTimeline = {
      presses: [
        {
          id: 'interior-cut-press',
          family: 'keyboard',
          timeDomain: 'result',
          start: 1.6,
          end: 2.6,
          visualAnchor: [
            { start: 1.6, end: 2.0, offset: 0, rate: 1 },
            { start: 0, end: 0.6, offset: 0.4, rate: 1, freezeId: 'f1', sourceTime: 2.0 },
          ],
          label: 'Cmd+S',
          keys: ['Meta', 'S'],
          button: 0,
          x: 0.5,
          y: 0.5,
        },
      ],
      overrides: [],
    };
    const resB = planReviewProjectConversion(scenarioB);
    expect(resB.status).toBe('prepared');
    if (resB.status !== 'prepared') throw new Error(JSON.stringify(resB));
    expect(resB.project.version).toBe(57);
    const reopenedB = parseHydratableVideoProject(JSON.parse(JSON.stringify(resB.project)));
    expect(reopenedB).not.toBeNull();
    expect(reopenedB!.sourceInteractionDocuments![0]!.timeline.presses[0]!.visualAnchor).toEqual([
      { start: 1.6, end: 1.8, offset: 0, rate: 1 },
      { start: 1.8, end: 2.4, offset: 0.4, rate: 1 },
    ]);

    // Scenario C: Delete or shorten Freeze under/inside an anchored press or captured override.
    // C1: Freeze f1 deleted after anchoring straddling press [1.5, 4.5] -> phase jump 0.5 -> 2.5 at result 2.0.
    const scenarioC1 = fixture();
    scenarioC1.document.edits = [];
    scenarioC1.document.advancedContent.interactionTimeline = {
      presses: [
        {
          id: 'deleted-freeze-press',
          family: 'mouse',
          timeDomain: 'result',
          start: 1.5,
          end: 4.5,
          visualAnchor: [
            { start: 1.5, end: 2.0, offset: 0, rate: 1 },
            { start: 0, end: 2.0, offset: 0.5, rate: 1, freezeId: 'f1', sourceTime: 2.0 },
            { start: 2.0, end: 2.5, offset: 2.5, rate: 1 },
          ],
          label: 'Click',
          button: 0,
          x: 0.4,
          y: 0.5,
        },
      ],
      overrides: [],
    };
    const resC1 = planReviewProjectConversion(scenarioC1);
    expect(resC1.status).toBe('prepared');
    if (resC1.status !== 'prepared') throw new Error(JSON.stringify(resC1));
    expect(resC1.project.version).toBe(57);
    expect(parseHydratableVideoProject(JSON.parse(JSON.stringify(resC1.project)))).not.toBeNull();

    // C2: Captured override wholly inside shortened Freeze f1 (dur 1.0s instead of 2.0s).
    const scenarioC2 = actionFixture().input;
    scenarioC2.document.edits = [
      {
        id: 'f1',
        kind: 'freeze',
        start: 2.0,
        end: 2.0,
        requestedStart: 2.0,
        requestedEnd: 2.0,
        duration: 1.0,
        frameTime: 1.98,
        frameDuration: 0.04,
      },
    ];
    scenarioC2.document.advancedContent.interactionTimeline = {
      presses: [],
      overrides: [
        {
          ref: { kind: 'signal', id: 'typing' },
          timeDomain: 'result',
          start: 2.2,
          end: 3.8,
          enabled: true,
          sourceRange: { start: 1.0, end: 2.6 },
          visualAnchor: [
            { start: 0.2, end: 1.8, offset: 0, rate: 1, freezeId: 'f1', sourceTime: 2.0 },
          ],
        },
      ],
    };
    const resC2 = planReviewProjectConversion(scenarioC2);
    expect(resC2.status).toBe('prepared');
    if (resC2.status !== 'prepared') throw new Error(JSON.stringify(resC2));
    expect(resC2.project.version).toBe(57);
    const reopenedC2 = parseHydratableVideoProject(JSON.parse(JSON.stringify(resC2.project)));
    expect(reopenedC2).not.toBeNull();
    expect(reopenedC2!.sourceInteractionDocuments![0]!.timeline.overrides[0]!.visualAnchor).toEqual(
      [{ start: 2.2, end: 3.0, offset: 0, rate: 1 }]
    );

    // Scenario D: No Freeze — cut-straddling press anchored by second Cut, then first Cut [2, 4] deleted.
    // Actual gap [2.0, 4.0] must be preserved, NOT bridged, and unrelated continuous press must stay intact.
    const scenarioD = fixture();
    scenarioD.document.edits = [
      { id: 'c2', kind: 'cut', start: 6.0, end: 7.0, requestedStart: 6.0, requestedEnd: 7.0 },
    ];
    scenarioD.document.advancedContent.interactionTimeline = {
      presses: [
        {
          id: 'gap-press',
          family: 'mouse',
          timeDomain: 'result',
          start: 1.8,
          end: 2.2,
          visualAnchor: [
            { start: 1.8, end: 2.0, offset: 0, rate: 1 },
            { start: 4.0, end: 4.2, offset: 0.2, rate: 1 },
          ],
          label: 'Click',
          button: 0,
          x: 0.3,
          y: 0.4,
        },
        {
          id: 'continuous-press',
          family: 'keyboard',
          start: 2.5,
          end: 3.5,
          label: 'Space',
          keys: ['Space'],
          button: 0,
          x: 0.5,
          y: 0.5,
        },
      ],
      overrides: [],
    };
    const resD = planReviewProjectConversion(scenarioD);
    expect(resD.status).toBe('prepared');
    if (resD.status !== 'prepared') throw new Error(JSON.stringify(resD));
    expect(resD.project.version).toBe(57);
    const reopenedD = parseHydratableVideoProject(JSON.parse(JSON.stringify(resD.project)));
    expect(reopenedD).not.toBeNull();
    const gapPress = reopenedD!.sourceInteractionDocuments![0]!.timeline.presses.find(
      (p) => p.id === 'gap-press'
    )!;
    const contPress = reopenedD!.sourceInteractionDocuments![0]!.timeline.presses.find(
      (p) => p.id === 'continuous-press'
    )!;
    expect(gapPress.visualAnchor).toEqual([
      { start: 1.8, end: 2.0, offset: 0, rate: 1 },
      { start: 4.0, end: 4.2, offset: 0.2, rate: 1 },
    ]);
    expect(contPress.visualAnchor).toBeUndefined();
    expect(contPress.start).toBe(2.5);
    expect(contPress.end).toBe(3.5);

    // Scenario E: No Freeze — captured override spanning Speed 2x boundary [2, 4], then Speed deleted.
    const scenarioE = actionFixture().input;
    scenarioE.document.edits = [];
    scenarioE.document.advancedContent.interactionTimeline = {
      presses: [],
      overrides: [
        {
          ref: { kind: 'signal', id: 'typing' },
          timeDomain: 'result',
          start: 1.0,
          end: 3.0,
          enabled: true,
          sourceRange: { start: 1.0, end: 3.0 },
          visualAnchor: [
            { start: 1.0, end: 2.0, offset: 0, rate: 1 },
            { start: 2.0, end: 4.0, offset: 1.0, rate: 2 },
          ],
        },
      ],
    };
    const resE = planReviewProjectConversion(scenarioE);
    expect(resE.status).toBe('prepared');
    if (resE.status !== 'prepared') throw new Error(JSON.stringify(resE));
    expect(resE.project.version).toBe(57);
    const reopenedE = parseHydratableVideoProject(JSON.parse(JSON.stringify(resE.project)));
    expect(reopenedE).not.toBeNull();
    expect(reopenedE!.sourceInteractionDocuments![0]!.timeline.overrides[0]!.visualAnchor).toEqual([
      { start: 1.0, end: 2.0, offset: 0, rate: 1 },
      { start: 2.0, end: 4.0, offset: 1.0, rate: 2 },
    ]);

    // Editable route & visual phase/gap consumers on Montage v57:
    // 1) Scenario A head-cut press starts mid-phase at 1.5s (progress > 0, not restarted at 0) and stays editable.
    const occA = resolveVideoProjectActionOccurrences(reopenedA!)[0]!;
    expect(occA.time).toBeCloseTo(1.3, 6);
    const editedA = editProjectSourceInteraction(reopenedA!, occA.eventId, {
      clipId: occA.clipId,
      time: 2.5,
    });
    expect(editedA).not.toBeNull();
    expect(parseHydratableVideoProject(JSON.parse(JSON.stringify(editedA)))).not.toBeNull();
    const movedAnchor = editedA!.sourceInteractionDocuments![0]!.timeline.presses[0]!.visualAnchor!;
    expect(movedAnchor[0]!.start).toBeGreaterThan(1.5);
    expect(movedAnchor[0]!.offset).toBeCloseTo(0.2, 6);
    // Negative shift is rejected cleanly, returning the original project.
    const negA = editProjectSourceInteraction(reopenedA!, occA.eventId, {
      clipId: occA.clipId,
      time: 0,
    });
    expect(negA!.sourceInteractionDocuments![0]!.timeline.presses[0]!.visualAnchor).toEqual(
      reopenedA!.sourceInteractionDocuments![0]!.timeline.presses[0]!.visualAnchor
    );

    // 2) Scenario D actual gap [2.0, 4.0) is NOT bridged by visual composition actions.
    const compGap = resolveVideoCompositionActions(
      {
        ...reopenedD!,
        actionPresentation: {
          enabled: true,
          clickPreset: 'CLICK_RIPPLE',
          duration: 0.7,
          offset: 0,
          clickSuppressionInterval: 0,
          showKeystrokes: false,
        },
      },
      3.0
    );
    expect(
      compGap.filter(
        (state) =>
          state.event.anchor.kind !== 'project' && state.event.anchor.sourceEventId === 'gap-press'
      )
    ).toEqual([]);

    // 3) Duplicating source interaction documents preserves v57 visualAnchor cleanly.
    const { duplicateProjectSourceInteractionDocuments } =
      await import('../project/source-interaction-documents');
    const dup = duplicateProjectSourceInteractionDocuments(
      reopenedD!.sourceInteractionDocuments!,
      new Map([
        [reopenedD!.sourceInteractionDocuments![0]!.binding.sourceInstanceId, 'dup-instance'],
      ]),
      (() => {
        let n = 0;
        return () => `dup-${++n}`;
      })()
    );
    expect(dup).not.toBeNull();
    expect(dup!.documents).toHaveLength(2);
    expect(dup!.documents[1]!.timeline.presses[0]!.visualAnchor).toEqual(gapPress.visualAnchor);
  }
);

it('shifts retained visualAnchor on a matching override when editing an authored press in v57', () => {
  const seedInput = fixture();
  seedInput.document.edits = [];
  seedInput.document.advancedContent.actionsEnabled = true;
  seedInput.ui.tracks = { ...seedInput.ui.tracks, keyboard: true, mouse: true };
  // Non-zero anchor offset ensures conversion emits a standard origin-bearing v57 project.
  seedInput.document.advancedContent.interactionTimeline = {
    presses: [
      {
        id: 'v57-seed',
        family: 'keyboard',
        timeDomain: 'result',
        start: 1,
        end: 1.5,
        visualAnchor: [{ start: 1.2, end: 1.5, offset: 0.2, rate: 1 }],
        label: 'K',
        keys: ['K'],
        button: 0,
        x: 0.5,
        y: 0.5,
      },
    ],
    overrides: [],
  };
  const converted = planReviewProjectConversion(seedInput);
  if (converted.status !== 'prepared') throw new Error(JSON.stringify(converted));
  expect(converted.project.version).toBe(57);

  // Gallery conversion folds matching anchored overrides into presses; admit the narrow native v57
  // shape directly through the canonical parser.
  const rawProject = JSON.parse(JSON.stringify(converted.project));
  rawProject.sourceInteractionDocuments[0].timeline = {
    presses: [
      {
        id: 'anchored-press',
        family: 'keyboard',
        timeDomain: 'result',
        start: 1.0,
        end: 1.6,
        visualAnchor: [{ start: 1.0, end: 1.6, offset: 0, rate: 1 }],
        label: 'Cmd+K',
        keys: ['Meta', 'K'],
        button: 0,
        x: 0.5,
        y: 0.5,
      },
      {
        id: 'plain-press',
        family: 'mouse',
        timeDomain: 'result',
        start: 3.0,
        end: 3.3,
        label: 'Click',
        button: 0,
        x: 0.3,
        y: 0.4,
      },
    ],
    overrides: [
      {
        ref: { kind: 'action', id: 'anchored-press' },
        timeDomain: 'result',
        start: 1.5,
        end: 2.3,
        enabled: true,
        visualAnchor: [
          { start: 1.7, end: 1.9, offset: 0.2, rate: 1 },
          { start: 2.5, end: 2.8, offset: 0.5, rate: 1 },
        ],
      },
      {
        ref: { kind: 'action', id: 'plain-press' },
        timeDomain: 'result',
        start: 4.0,
        end: 4.4,
        enabled: true,
      },
      {
        ref: { kind: 'action', id: 'unrelated-action' },
        timeDomain: 'result',
        start: 5.0,
        end: 5.5,
        enabled: true,
        visualAnchor: [{ start: 5.0, end: 5.5, offset: 0, rate: 1 }],
      },
    ],
  };

  const baseProject = parseHydratableVideoProject(rawProject);
  expect(baseProject).not.toBeNull();
  const initialDoc = baseProject!.sourceInteractionDocuments![0]!;
  const findPress = (doc: typeof initialDoc, id: string) =>
    doc.timeline.presses.find((p) => p.id === id);
  const findOverride = (doc: typeof initialDoc, id: string) =>
    doc.timeline.overrides.find((o) => o.ref.kind === 'action' && o.ref.id === id);
  const expectSpan = (
    span: { start: number; end: number; offset: number; rate: number } | undefined,
    expected: { start: number; end: number; offset: number; rate: number }
  ) => {
    expect(span).toBeDefined();
    expect(span!.start).toBeCloseTo(expected.start, 6);
    expect(span!.end).toBeCloseTo(expected.end, 6);
    expect(span!.offset).toBe(expected.offset);
    expect(span!.rate).toBe(expected.rate);
  };

  expect(findOverride(initialDoc, 'anchored-press')?.visualAnchor).toEqual([
    { start: 1.7, end: 1.9, offset: 0.2, rate: 1 },
    { start: 2.5, end: 2.8, offset: 0.5, rate: 1 },
  ]);
  expect(findOverride(initialDoc, 'plain-press')?.visualAnchor).toBeUndefined();

  const initialOccurrences = resolveVideoProjectActionOccurrences(baseProject!);
  const anchoredOcc = initialOccurrences.find((row) => row.event.label === 'Cmd+K')!;
  const plainOcc = initialOccurrences.find((row) => row.event.label === 'Click')!;
  expect(anchoredOcc.time).toBeCloseTo(1.5, 6);
  expect(plainOcc.time).toBeCloseTo(4.0, 6);

  // Move the anchored press by +1.0s (effective time 1.5 -> 2.5).
  const editedAnchored = editProjectSourceInteraction(baseProject!, anchoredOcc.eventId, {
    clipId: anchoredOcc.clipId,
    time: 2.5,
  });
  expect(editedAnchored).not.toBeNull();
  const reopenedAnchored = parseHydratableVideoProject(JSON.parse(JSON.stringify(editedAnchored)));
  expect(reopenedAnchored).not.toBeNull();

  const anchoredDoc = reopenedAnchored!.sourceInteractionDocuments![0]!;
  const shiftedPress = findPress(anchoredDoc, 'anchored-press')!;
  const shiftedOverride = findOverride(anchoredDoc, 'anchored-press')!;
  expect(shiftedPress.start).toBeCloseTo(2.0, 6);
  expect(shiftedPress.end).toBeCloseTo(2.6, 6);
  expect(shiftedPress.visualAnchor).toHaveLength(1);
  expectSpan(shiftedPress.visualAnchor![0], { start: 2.0, end: 2.6, offset: 0, rate: 1 });

  // Matching override and its multi-span visualAnchor shift by +1.0s while preserving relative
  // offset (0.2s), span durations (0.2s, 0.3s), interior gap (0.6s), phase offsets, and rates.
  expect(shiftedOverride.start).toBeCloseTo(2.5, 6);
  expect(shiftedOverride.end).toBeCloseTo(3.3, 6);
  expect(shiftedOverride.start - shiftedPress.start).toBeCloseTo(0.5, 6);
  const shiftedSpans = shiftedOverride.visualAnchor!;
  expect(shiftedSpans).toHaveLength(2);
  expectSpan(shiftedSpans[0], { start: 2.7, end: 2.9, offset: 0.2, rate: 1 });
  expectSpan(shiftedSpans[1], { start: 3.5, end: 3.8, offset: 0.5, rate: 1 });
  expect(shiftedSpans[0]!.start - shiftedOverride.start).toBeCloseTo(0.2, 6);
  expect(shiftedSpans[0]!.end - shiftedSpans[0]!.start).toBeCloseTo(0.2, 6);
  expect(shiftedSpans[1]!.start - shiftedSpans[0]!.end).toBeCloseTo(0.6, 6);
  expect(shiftedSpans[1]!.end - shiftedSpans[1]!.start).toBeCloseTo(0.3, 6);

  const afterAnchoredOccs = resolveVideoProjectActionOccurrences(reopenedAnchored!);
  expect(afterAnchoredOccs.find((row) => row.eventId === anchoredOcc.eventId)?.time).toBeCloseTo(
    2.5,
    6
  );
  expect(afterAnchoredOccs.find((row) => row.eventId === plainOcc.eventId)?.time).toBeCloseTo(
    4.0,
    6
  );
  expect(findPress(anchoredDoc, 'plain-press')).toEqual(findPress(initialDoc, 'plain-press'));
  expect(findOverride(anchoredDoc, 'plain-press')).toEqual(findOverride(initialDoc, 'plain-press'));
  expect(findOverride(anchoredDoc, 'unrelated-action')).toEqual(
    findOverride(initialDoc, 'unrelated-action')
  );

  // Move the no-anchor peer by +0.5s (4.0 -> 4.5); verify no anchor is synthesized and others stay intact.
  const editedPlain = editProjectSourceInteraction(reopenedAnchored!, plainOcc.eventId, {
    clipId: plainOcc.clipId,
    time: 4.5,
  });
  expect(editedPlain).not.toBeNull();
  const reopenedPlain = parseHydratableVideoProject(JSON.parse(JSON.stringify(editedPlain)));
  expect(reopenedPlain).not.toBeNull();

  const plainDoc = reopenedPlain!.sourceInteractionDocuments![0]!;
  const shiftedPlainPress = findPress(plainDoc, 'plain-press')!;
  const shiftedPlainOverride = findOverride(plainDoc, 'plain-press')!;
  expect(shiftedPlainPress.start).toBeCloseTo(3.5, 6);
  expect(shiftedPlainPress.end).toBeCloseTo(3.8, 6);
  expect(shiftedPlainPress.visualAnchor).toBeUndefined();
  expect(shiftedPlainOverride.start).toBeCloseTo(4.5, 6);
  expect(shiftedPlainOverride.end).toBeCloseTo(4.9, 6);
  expect(shiftedPlainOverride.start - shiftedPlainPress.start).toBeCloseTo(1.0, 6);
  expect(shiftedPlainOverride.visualAnchor).toBeUndefined();
  expect(
    resolveVideoProjectActionOccurrences(reopenedPlain!).find(
      (row) => row.eventId === plainOcc.eventId
    )?.time
  ).toBeCloseTo(4.5, 6);
  expect(findOverride(plainDoc, 'anchored-press')).toEqual(shiftedOverride);
  expect(findOverride(plainDoc, 'unrelated-action')).toEqual(
    findOverride(initialDoc, 'unrelated-action')
  );
});

it(
  'matches Gallery visual output across head-cut Freeze seams for clicks, keystrokes, ' +
    'drags, and valid lead-ins',
  () => {
    const headCutEdits = [
      {
        id: 'c1',
        kind: 'cut' as const,
        start: 1.5,
        end: 2.0,
        requestedStart: 1.5,
        requestedEnd: 2.0,
      },
      {
        id: 'f1',
        kind: 'freeze' as const,
        start: 2.0,
        end: 2.0,
        requestedStart: 2.0,
        requestedEnd: 2.0,
        duration: 2.0,
        frameTime: 1.98,
        frameDuration: 0.04,
      },
    ];
    const anchor = [
      { start: 1.8, end: 2.0, offset: 0, rate: 1 },
      { start: 0, end: 0.6, offset: 0.2, rate: 1, freezeId: 'f1', sourceTime: 2.0 },
    ];

    // 1. Head-cut Freeze click ripple: Gallery & Montage both omit at 1.4s and render at 1.5s.
    const clickInput = fixture();
    clickInput.document.edits = headCutEdits;
    clickInput.document.advancedContent.actionsEnabled = true;
    clickInput.ui.tracks = { ...clickInput.ui.tracks, keyboard: true, mouse: true };
    clickInput.document.advancedContent.clickAnimations = [
      {
        ...REVIEW_CLICK_DEFAULT,
        id: 'head-cut-click',
        effect: 'ripple',
        before: 0,
        after: 0.5,
        offset: 0,
      },
    ];
    clickInput.document.advancedContent.interactionTimeline = {
      presses: [
        {
          id: 'head-cut-click',
          family: 'mouse',
          timeDomain: 'result',
          start: 1.8,
          end: 2.6,
          visualAnchor: anchor,
          label: 'Click',
          button: 0,
          x: 0.4,
          y: 0.5,
        },
      ],
      overrides: [],
    };
    const clickSegments = buildReviewTimeMap(clickInput.source.duration, clickInput.document.edits);
    const galleryClickCues = scheduleReviewClicks(
      resolveReviewInteractions([], clickInput.document.advancedContent.interactionTimeline, {
        keyboard: true,
        mouse: true,
      }),
      clickInput.document.advancedContent.clickAnimations,
      clickSegments
    );
    expect(evaluateReviewClicks(galleryClickCues, 1.4)).toEqual([]);
    expect(evaluateReviewClicks(galleryClickCues, 1.5)).toHaveLength(1);
    const clickPlanned = planReviewProjectConversion(clickInput);
    expect(clickPlanned.status).toBe('prepared');
    if (clickPlanned.status !== 'prepared') return;
    expect(resolveVideoCompositionActions(clickPlanned.project, 1.4)).toEqual([]);
    expect(resolveVideoCompositionActions(clickPlanned.project, 1.5)).toHaveLength(1);
    expect(evaluateProjectGestureFeedback(clickPlanned.project, 1.4)).toEqual([]);
    expect(evaluateProjectGestureFeedback(clickPlanned.project, 1.5)).toHaveLength(1);

    // 2. Head-cut Freeze keystroke caption: Gallery & Montage both omit at 1.4s and render at 1.5s.
    const keyInput = fixture();
    keyInput.document.edits = headCutEdits;
    keyInput.document.advancedContent.actionsEnabled = true;
    keyInput.ui.tracks = { ...keyInput.ui.tracks, keyboard: true, mouse: true };
    keyInput.document.advancedContent.keyAnimations = [
      {
        ...REVIEW_KEY_DEFAULT,
        id: 'head-cut-key',
        enabled: true,
        before: 0,
        after: 1.0,
        offset: 0,
      },
    ];
    keyInput.document.advancedContent.interactionTimeline = {
      presses: [
        {
          id: 'head-cut-key',
          family: 'keyboard',
          timeDomain: 'result',
          start: 1.8,
          end: 2.6,
          visualAnchor: anchor,
          label: 'Ctrl+K',
          keys: ['Ctrl', 'K'],
          button: 0,
          x: 0.5,
          y: 0.5,
        },
      ],
      overrides: [],
    };
    const galleryKeyCues = scheduleReviewKeys(
      resolveReviewInteractions([], keyInput.document.advancedContent.interactionTimeline, {
        keyboard: true,
        mouse: true,
      }),
      keyInput.document.advancedContent.keyAnimations,
      clickSegments
    );
    expect(galleryKeyCues).toHaveLength(1);
    expect(galleryKeyCues[0]!.start).toBeCloseTo(1.5, 6);
    const keyPlanned = planReviewProjectConversion(keyInput);
    expect(keyPlanned.status).toBe('prepared');
    if (keyPlanned.status !== 'prepared') return;
    expect(resolveVideoCompositionActions(keyPlanned.project, 1.4)).toEqual([]);
    expect(resolveVideoCompositionActions(keyPlanned.project, 1.5)).toHaveLength(1);

    // 3. Control: non-cut Freeze preserves valid before=0.2 lead-in in both Gallery and Montage.
    const leadInInput = fixture();
    leadInInput.document.edits = [headCutEdits[1]!];
    leadInInput.document.advancedContent.actionsEnabled = true;
    leadInInput.ui.tracks = { ...leadInInput.ui.tracks, keyboard: true, mouse: true };
    leadInInput.document.advancedContent.clickAnimations = [
      {
        ...REVIEW_CLICK_DEFAULT,
        id: 'leadin-click',
        effect: 'ripple',
        before: 0.2,
        after: 0.5,
        offset: 0,
      },
    ];
    leadInInput.document.advancedContent.interactionTimeline = {
      presses: [
        {
          id: 'leadin-click',
          family: 'mouse',
          timeDomain: 'result',
          start: 2.0,
          end: 2.6,
          visualAnchor: [
            { start: 0, end: 0.6, offset: 0, rate: 1, freezeId: 'f1', sourceTime: 2.0 },
          ],
          label: 'Click',
          button: 0,
          x: 0.4,
          y: 0.5,
        },
      ],
      overrides: [],
    };
    const leadInPlanned = planReviewProjectConversion(leadInInput);
    expect(leadInPlanned.status).toBe('prepared');
    if (leadInPlanned.status !== 'prepared') return;
    expect(evaluateProjectGestureFeedback(leadInPlanned.project, 1.9)).toHaveLength(1);
    expect(evaluateProjectGestureFeedback(leadInPlanned.project, 2.1)).toHaveLength(1);
  }
);

it(
  'transfers and hydrates both extreme composed speed ratios (256 and 1/256) ' +
    'through supported Gallery operations',
  () => {
    const runSpeedReversal = (fromRate: 16 | 0.0625, toRate: 16 | 0.0625, end: number) => {
      const input = fixture();
      input.source = { ...input.source, duration: 20 };
      input.seed = createVideoProjectFromRecording({
        ...input.source,
        recordingId: 'recording',
        filename: 'Original.webm',
        hasAudio: true,
      });
      input.seed.id = 'conversion-speed-extreme';
      input.document.annotations = [];
      delete input.document.advancedContent.text;
      const speedEdit = {
        id: 'spd-1',
        kind: 'speed' as const,
        start: 2,
        end: fromRate === 16 ? 18 : 3,
        requestedStart: 2,
        requestedEnd: fromRate === 16 ? 18 : 3,
        rate: fromRate,
        audio: 'speed' as const,
      };
      input.document.edits = [speedEdit];
      input.document.advancedContent.interactionTimeline = {
        presses: [],
        overrides: [
          {
            timeDomain: 'result',
            ref: { kind: 'action', id: `rec-click-${fromRate}` },
            start: 1.5,
            end,
            enabled: true,
            sourceRange: { start: 1.5, end: 2.5 },
          },
        ],
      };
      const afterCut = applyReviewOperation(
        input.document,
        {
          id: 'op-cut',
          at: 1,
          target: 'edit',
          before: null,
          after: {
            id: 'c-unrel',
            kind: 'cut',
            start: 18,
            end: 19,
            requestedStart: 18,
            requestedEnd: 19,
          },
          preserveVisualAnchors: true,
          preserveInteractionAnchors: true,
        },
        input.source
      );
      input.document = applyReviewOperation(
        afterCut,
        {
          id: 'op-retime',
          at: 2,
          target: 'edit',
          before: speedEdit,
          after: { ...speedEdit, rate: toRate },
          preserveVisualAnchors: true,
          preserveInteractionAnchors: true,
        },
        input.source
      );
      const planned = planReviewProjectConversion(input);
      expect(planned.status).toBe('prepared');
      if (planned.status !== 'prepared') throw new Error(JSON.stringify(planned));
      expect(planned.project.version).toBe(57);
      const reopened = parseHydratableVideoProject(JSON.parse(JSON.stringify(planned.project)));
      expect(reopened).not.toBeNull();
      return reopened!;
    };

    const fastToSlow = runSpeedReversal(16, 0.0625, 2.5);
    expect(
      fastToSlow.sourceInteractionDocuments![0]!.timeline.overrides[0]!.visualAnchor!.some(
        (span) => span.rate === 256
      )
    ).toBe(true);

    const slowToFast = runSpeedReversal(0.0625, 16, 10.0);
    expect(
      slowToFast.sourceInteractionDocuments![0]!.timeline.overrides[0]!.visualAnchor!.some(
        (span) => span.rate === 0.0625 / 16
      )
    ).toBe(true);
  }
);

it(
  'renders both retained physical subruns across an interior Cut + Freeze for keystrokes and ' +
    'clicks while keeping one editable occurrence identity',
  () => {
    const interiorCutEdits = [
      {
        id: 'c1',
        kind: 'cut' as const,
        start: 1.8,
        end: 2.0,
        requestedStart: 1.8,
        requestedEnd: 2.0,
      },
      {
        id: 'f1',
        kind: 'freeze' as const,
        start: 2.0,
        end: 2.0,
        requestedStart: 2.0,
        requestedEnd: 2.0,
        duration: 2.0,
        frameTime: 1.98,
        frameDuration: 0.04,
      },
    ];
    const anchor = [
      { start: 1.6, end: 2.0, offset: 0, rate: 1 },
      { start: 0, end: 0.6, offset: 0.4, rate: 1, freezeId: 'f1', sourceTime: 2.0 },
    ];

    const keyInput = fixture();
    keyInput.document.edits = interiorCutEdits;
    keyInput.document.advancedContent.actionsEnabled = true;
    keyInput.ui.tracks = { ...keyInput.ui.tracks, keyboard: true, mouse: true };
    keyInput.document.advancedContent.keyAnimations = [
      { ...REVIEW_KEY_DEFAULT, id: 'interior-cut-press', enabled: true },
    ];
    keyInput.document.advancedContent.interactionTimeline = {
      presses: [
        {
          id: 'interior-cut-press',
          family: 'keyboard',
          timeDomain: 'result',
          start: 1.6,
          end: 2.6,
          visualAnchor: anchor,
          label: 'Cmd+S',
          keys: ['Meta', 'S'],
          button: 0,
          x: 0.5,
          y: 0.5,
        },
      ],
      overrides: [],
    };
    const segments = buildReviewTimeMap(keyInput.source.duration, keyInput.document.edits);
    const galleryKeys = scheduleReviewKeys(
      resolveReviewInteractions([], keyInput.document.advancedContent.interactionTimeline, {
        keyboard: true,
        mouse: true,
      }),
      keyInput.document.advancedContent.keyAnimations,
      segments
    );
    expect(galleryKeys.some((cue) => 1.7 >= cue.start && 1.7 < cue.end)).toBe(true);
    expect(galleryKeys.some((cue) => 1.85 >= cue.start && 1.85 < cue.end)).toBe(true);

    const plannedKey = planReviewProjectConversion(keyInput);
    expect(plannedKey.status).toBe('prepared');
    if (plannedKey.status !== 'prepared') return;
    const keyOccurrences = resolveVideoProjectActionOccurrences(plannedKey.project);
    expect(keyOccurrences).toHaveLength(1);
    const firstKeyClipId = plannedKey.project.clips.find((c) => c.type === 'VIDEO')!.id;
    expect(keyOccurrences[0]!.clipId).toBe(firstKeyClipId);
    const keyPresentations = resolveVideoProjectActionPresentations(plannedKey.project);
    expect(keyPresentations).toHaveLength(1);
    expect(keyPresentations[0]!.occurrence.clipId).toBe(firstKeyClipId);
    expect(keyPresentations[0]!.renderIntervals.some((iv) => 1.7 >= iv.start && 1.7 < iv.end)).toBe(
      true
    );
    expect(
      keyPresentations[0]!.renderIntervals.some((iv) => 1.85 >= iv.start && 1.85 < iv.end)
    ).toBe(true);
    const keyAt170 = resolveVideoCompositionActions(plannedKey.project, 1.7);
    const keyAt185 = resolveVideoCompositionActions(plannedKey.project, 1.85);
    expect(keyAt170.some((state) => state.renderKind === 'keystroke')).toBe(true);
    expect(keyAt185.some((state) => state.renderKind === 'keystroke')).toBe(true);
    expect(keyAt185.find((state) => state.renderKind === 'keystroke')!.progress).toBeGreaterThan(0);

    const clickInput = fixture();
    clickInput.document.edits = interiorCutEdits;
    clickInput.document.advancedContent.actionsEnabled = true;
    clickInput.ui.tracks = { ...clickInput.ui.tracks, keyboard: true, mouse: true };
    clickInput.document.advancedContent.clickAnimations = [
      {
        ...REVIEW_CLICK_DEFAULT,
        id: 'interior-cut-click',
        effect: 'ripple',
        before: 0,
        after: 0.5,
        offset: 0,
      },
    ];
    clickInput.document.advancedContent.interactionTimeline = {
      presses: [
        {
          id: 'interior-cut-click',
          family: 'mouse',
          timeDomain: 'result',
          start: 1.6,
          end: 2.6,
          visualAnchor: anchor,
          label: 'Click',
          button: 0,
          x: 0.4,
          y: 0.5,
        },
      ],
      overrides: [],
    };
    const plannedClick = planReviewProjectConversion(clickInput);
    expect(plannedClick.status).toBe('prepared');
    if (plannedClick.status !== 'prepared') return;
    expect(resolveVideoCompositionActions(plannedClick.project, 1.7)).toHaveLength(1);
    expect(resolveVideoCompositionActions(plannedClick.project, 1.85)).toHaveLength(1);
    const clickPresentations = resolveVideoProjectActionPresentations(plannedClick.project);
    expect(clickPresentations).toHaveLength(1);
    expect(
      clickPresentations[0]!.renderIntervals.some((iv) => 1.7 >= iv.start && 1.7 < iv.end)
    ).toBe(true);
    expect(
      clickPresentations[0]!.renderIntervals.some((iv) => 1.85 >= iv.start && 1.85 < iv.end)
    ).toBe(true);
  }
);

function createCaptionPaintSpy(width = 1280, height = 720) {
  const painted: { label: string; alpha: number }[] = [];
  const stack: number[] = [];
  let alpha = 1;
  const context = {
    canvas: { width, height },
    font: '',
    textBaseline: 'alphabetic',
    textAlign: 'start',
    fillStyle: '#000',
    get globalAlpha() {
      return alpha;
    },
    set globalAlpha(value: number) {
      alpha = value;
    },
    save() {
      stack.push(alpha);
    },
    restore() {
      alpha = stack.pop() ?? 1;
    },
    measureText(text: string) {
      return { width: text.length * 14 };
    },
    beginPath() {},
    roundRect() {},
    fill() {},
    fillText(text: string) {
      painted.push({ label: text, alpha });
    },
  } as unknown as CanvasRenderingContext2D;
  return { context, painted };
}

it(
  'matches Gallery painter fade alpha and latest-started caption precedence on interior Cut + Freeze ' +
    'with and without a same-position peer',
  () => {
    const edits = [
      {
        id: 'c1',
        kind: 'cut' as const,
        start: 1.8,
        end: 2.0,
        requestedStart: 1.8,
        requestedEnd: 2.0,
      },
      {
        id: 'f1',
        kind: 'freeze' as const,
        start: 2.0,
        end: 2.0,
        requestedStart: 2.0,
        requestedEnd: 2.0,
        duration: 2.0,
        frameTime: 1.98,
        frameDuration: 0.04,
      },
    ];
    const mainPress = {
      id: 'interior-cut-press',
      family: 'keyboard' as const,
      timeDomain: 'result' as const,
      start: 1.6,
      end: 2.6,
      visualAnchor: [
        { start: 1.6, end: 2.0, offset: 0, rate: 1 },
        { start: 0, end: 0.6, offset: 0.4, rate: 1, freezeId: 'f1', sourceTime: 2.0 },
      ],
      label: 'Cmd+S',
      keys: ['Meta', 'S'],
      button: 0,
      x: 0.5,
      y: 0.5,
    };
    const peerPress = {
      id: 'peer-before-cut',
      family: 'keyboard' as const,
      timeDomain: 'result' as const,
      start: 1.7,
      end: 1.8,
      visualAnchor: [{ start: 1.7, end: 1.8, offset: 0, rate: 1 }],
      label: 'Ctrl+P',
      keys: ['Ctrl', 'P'],
      button: 0,
      x: 0.5,
      y: 0.5,
    };

    const runScenario = (withPeer: boolean) => {
      const input = fixture();
      input.document.edits = edits;
      input.document.advancedContent.actionsEnabled = true;
      input.ui.tracks = { ...input.ui.tracks, keyboard: true, mouse: true };
      input.document.advancedContent.keyAnimations = withPeer
        ? [
            { ...REVIEW_KEY_DEFAULT, id: mainPress.id, enabled: true },
            { ...REVIEW_KEY_DEFAULT, id: peerPress.id, enabled: true },
          ]
        : [{ ...REVIEW_KEY_DEFAULT, id: mainPress.id, enabled: true }];
      input.document.advancedContent.interactionTimeline = {
        presses: withPeer ? [mainPress, peerPress] : [mainPress],
        overrides: [],
      };
      const segments = buildReviewTimeMap(input.source.duration, input.document.edits);
      const galleryCues = scheduleReviewKeys(
        resolveReviewInteractions([], input.document.advancedContent.interactionTimeline, {
          keyboard: true,
          mouse: true,
        }),
        input.document.advancedContent.keyAnimations,
        segments
      );
      const planned = planReviewProjectConversion(input);
      expect(planned.status).toBe('prepared');
      if (planned.status !== 'prepared') return;
      expect(resolveVideoProjectActionOccurrences(planned.project)).toHaveLength(withPeer ? 2 : 1);

      const paintAt = (time: number) => {
        const gallerySpy = createCaptionPaintSpy(1280, 720);
        drawReviewKeys(gallerySpy.context, galleryCues, time, { width: 1280, height: 720 });
        const montageSpy = createCaptionPaintSpy(1280, 720);
        for (const state of resolveVideoCompositionActions(planned.project, time)) {
          drawActionCompositionState(
            montageSpy.context,
            state,
            null,
            1280 / REVIEW_KEY_VIEWPORT_WIDTH,
            { x: 0, y: 0, width: 1280, height: 720 }
          );
        }
        return { gallery: gallerySpy.painted, montage: montageSpy.painted };
      };

      const at175 = paintAt(1.75);
      expect(at175.montage).toHaveLength(1);
      expect(at175.montage[0]!.label).toBe(withPeer ? 'Ctrl+P' : 'Cmd+S');
      expect(at175.montage[0]!.alpha).toBeCloseTo(at175.gallery[0]!.alpha, 6);

      const at185 = paintAt(1.85);
      expect(at185.gallery).toHaveLength(1);
      expect(at185.montage).toHaveLength(1);
      expect(at185.montage[0]!.label).toBe('Cmd+S');
      expect(at185.montage[0]!.alpha).toBeGreaterThan(0);
      expect(at185.montage[0]!.alpha).toBeCloseTo(at185.gallery[0]!.alpha, 6);
    };

    runScenario(false);
    runScenario(true);
  }
);

it(
  'gates converted keyboard/mouse interaction visibility and action presentation' +
    ' on ui.outputVisibility without mutating authored items',
  () => {
    const { input } = actionFixture();
    input.document.advancedContent.interactionTimeline = {
      presses: [
        {
          id: 'authored-key',
          family: 'keyboard',
          start: 1,
          end: 1.5,
          label: 'Cmd+K',
          keys: ['Cmd', 'K'],
          button: 0,
          x: 0.4,
          y: 0.5,
        },
      ],
      overrides: [],
    };
    input.ui = {
      ...input.ui,
      mode: 'advanced',
      tracks: { ...input.ui.tracks, actions: true, keyboard: true, mouse: true },
      outputVisibility: { keyboard: false },
    };
    const keyboardHidden = planReviewProjectConversion(input);
    expect(keyboardHidden.status).toBe('prepared');
    if (keyboardHidden.status !== 'prepared') return;
    expect(keyboardHidden.project.sourceInteractionDocuments?.[0]).toMatchObject({
      keyboardEnabled: false,
      mouseEnabled: true,
    });
    expect(keyboardHidden.project.actionPresentation?.enabled).toBe(true);
    expect(keyboardHidden.project.sourceInteractionDocuments?.[0]?.timeline.presses).toHaveLength(
      1
    );

    const bothHidden = planReviewProjectConversion({
      ...input,
      ui: { ...input.ui, outputVisibility: { keyboard: false, mouse: false } },
    });
    expect(bothHidden.status).toBe('prepared');
    if (bothHidden.status !== 'prepared') return;
    expect(bothHidden.project.sourceInteractionDocuments?.[0]).toMatchObject({
      keyboardEnabled: false,
      mouseEnabled: false,
    });
    expect(bothHidden.project.actionPresentation?.enabled).toBe(false);
  }
);

it(
  'applies independent keyboard/mouse output visibility to ordinary recordings without ' +
    'authored interactionTimeline or cursor fields while preserving raw recorded facts',
  () => {
    const audioCues = (project: Parameters<typeof buildProjectActionAudioPlan>[0]) => {
      const plan = buildProjectActionAudioPlan(project);
      return [...iterateReviewActionAudioCues(plan, { start: 0, end: plan.duration })].flat();
    };
    const paintedLabels = (
      project: Parameters<typeof resolveVideoCompositionActions>[0],
      t: number
    ) => {
      const spy = createCaptionPaintSpy(1280, 720);
      for (const state of resolveVideoCompositionActions(project, t)) {
        drawActionCompositionState(spy.context, state, null, 1280 / REVIEW_KEY_VIEWPORT_WIDTH, {
          x: 0,
          y: 0,
          width: 1280,
          height: 720,
        });
      }
      return spy.painted.map((entry) => entry.label);
    };

    const audibleActionFixture = () => {
      const result = actionFixture();
      result.input.document.advancedContent.actionAudio =
        result.input.document.advancedContent.actionAudio!.map((setting) =>
          setting.ref.kind !== 'action'
            ? setting
            : {
                ref: setting.ref,
                enabled: true,
                presetId:
                  setting.presetId === 'mouse-classic-paired-v2'
                    ? ('mouse-classic-v1' as const)
                    : ('keyboard-v1' as const),
                volume: setting.volume,
                offset: setting.offset,
              }
        );
      return result;
    };

    // Baseline: both families enabled keeps ordinary conversion without sourceInteractionDocuments.
    const baseline = audibleActionFixture().input;
    expect(baseline.document.advancedContent.interactionTimeline).toBeUndefined();
    expect(baseline.document.advancedContent.cursorAppearance).toBeUndefined();
    expect(baseline.document.advancedContent.cursorMotions).toBeUndefined();
    const baselinePlan = planReviewProjectConversion(baseline);
    expect(baselinePlan.status).toBe('prepared');
    if (baselinePlan.status !== 'prepared') return;
    expect(baselinePlan.project.sourceInteractionDocuments).toBeUndefined();
    const baselineAudio = audioCues(baselinePlan.project);
    expect(baselineAudio.some((cue) => cue.ref.kind === 'action' && cue.ref.id === 'click')).toBe(
      true
    );
    expect(baselineAudio.some((cue) => cue.ref.kind === 'action' && cue.ref.id === 'key')).toBe(
      true
    );
    expect(baselineAudio.some((cue) => cue.ref.kind === 'signal' && cue.ref.id === 'typing')).toBe(
      true
    );

    // Case 1: keyboard off, mouse on.
    const { input: kbOffInput, signals } = audibleActionFixture();
    kbOffInput.ui = {
      ...kbOffInput.ui,
      mode: 'advanced',
      tracks: { ...kbOffInput.ui.tracks, actions: true, keyboard: true, mouse: true },
      outputVisibility: { keyboard: false },
    };
    const kbOffPlan = planReviewProjectConversion(kbOffInput);
    expect(kbOffPlan.status).toBe('prepared');
    if (kbOffPlan.status !== 'prepared') return;
    const kbOff = parseHydratableVideoProject(JSON.parse(JSON.stringify(kbOffPlan.project)));
    if (!kbOff) throw new Error('Expected Native reopen for keyboard-off conversion');

    expect(kbOff.actionPresentation?.enabled).toBe(true);
    expect(kbOff.sourceInteractionDocuments).toHaveLength(1);
    expect(kbOff.sourceInteractionDocuments![0]).toMatchObject({
      keyboardEnabled: false,
      mouseEnabled: true,
      cursorEnabled: true,
      timeline: { presses: [], overrides: [] },
    });
    expect(kbOff.sourceInteractionDocuments![0]!.feedback).toBeUndefined();
    // Raw recorded facts, styles, signals, and audio settings remain preserved.
    expect(kbOff.actionEvents).toHaveLength(3);
    expect(kbOff.actionFeedback?.[0]).toMatchObject({
      signals,
      settings: kbOffInput.document.advancedContent.actionAudio,
      gestureStyles: kbOffInput.document.advancedContent.clickAnimations,
      keyStyles: kbOffInput.document.advancedContent.keyAnimations,
    });
    // Native projection suppresses keyboard visuals and audio while retaining mouse click.
    expect(
      projectSourceInteractionActions(kbOff, kbOff.actionEvents).map((event) => event.kind)
    ).toEqual(['CLICK']);
    expect(
      resolveVideoProjectActionOccurrences(kbOff).map((row) =>
        row.event.anchor.kind === 'recording-source' ? row.event.anchor.sourceEventId : ''
      )
    ).toEqual(['click']);
    expect(paintedLabels(kbOff, 3.6)).toEqual([]);
    expect(evaluateProjectGestureFeedback(kbOff, 1.1).length).toBeGreaterThan(0);
    const kbOffAudio = audioCues(kbOff);
    expect(kbOffAudio.length).toBeGreaterThan(0);
    expect(kbOffAudio.every((cue) => cue.ref.kind === 'action' && cue.ref.id === 'click')).toBe(
      true
    );

    // Case 2 (mirror): mouse off, keyboard on.
    const { input: mouseOffInput } = audibleActionFixture();
    mouseOffInput.ui = {
      ...mouseOffInput.ui,
      mode: 'advanced',
      tracks: { ...mouseOffInput.ui.tracks, actions: true, keyboard: true, mouse: true },
      outputVisibility: { mouse: false },
    };
    const mouseOffPlan = planReviewProjectConversion(mouseOffInput);
    expect(mouseOffPlan.status).toBe('prepared');
    if (mouseOffPlan.status !== 'prepared') return;
    const mouseOff = parseHydratableVideoProject(JSON.parse(JSON.stringify(mouseOffPlan.project)));
    if (!mouseOff) throw new Error('Expected Native reopen for mouse-off conversion');

    expect(mouseOff.actionPresentation?.enabled).toBe(true);
    expect(mouseOff.sourceInteractionDocuments).toHaveLength(1);
    expect(mouseOff.sourceInteractionDocuments![0]).toMatchObject({
      keyboardEnabled: true,
      mouseEnabled: false,
      cursorEnabled: true,
      timeline: { presses: [], overrides: [] },
    });
    expect(mouseOff.sourceInteractionDocuments![0]!.feedback).toBeUndefined();
    expect(mouseOff.actionEvents).toHaveLength(3);
    expect(mouseOff.actionFeedback?.[0]).toMatchObject({
      signals,
      settings: mouseOffInput.document.advancedContent.actionAudio,
      gestureStyles: mouseOffInput.document.advancedContent.clickAnimations,
      keyStyles: mouseOffInput.document.advancedContent.keyAnimations,
    });
    // Native projection suppresses mouse visuals and audio while retaining keyboard/typing.
    expect(
      projectSourceInteractionActions(mouseOff, mouseOff.actionEvents).map((event) => event.kind)
    ).toEqual(['KEY', 'KEY']);
    expect(
      resolveVideoProjectActionOccurrences(mouseOff).map((row) =>
        row.event.anchor.kind === 'recording-source' ? row.event.anchor.sourceEventId : ''
      )
    ).toEqual(['key']);
    expect(paintedLabels(mouseOff, 3.6)).toEqual(['Ctrl+K']);
    expect(evaluateProjectGestureFeedback(mouseOff, 1.1)).toEqual([]);
    const mouseOffAudio = audioCues(mouseOff);
    expect(mouseOffAudio.length).toBeGreaterThan(0);
    expect(mouseOffAudio.some((cue) => cue.ref.kind === 'action' && cue.ref.id === 'click')).toBe(
      false
    );
    expect(mouseOffAudio.some((cue) => cue.ref.kind === 'action' && cue.ref.id === 'key')).toBe(
      true
    );
    expect(mouseOffAudio.some((cue) => cue.ref.kind === 'signal' && cue.ref.id === 'typing')).toBe(
      true
    );
  }
);
