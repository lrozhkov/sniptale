import { expect, it } from 'vitest';
import { createQuickEditAdvancedContent } from './advanced/defaults';
import { createQuickEditZoomRegion } from './advanced/zoom';
import { applyReviewOperation, CANONICAL_REVIEW_EDIT_FLAGS, replayReviewHistory } from './document';
import { projectReviewFocus } from './focus-edits';
import {
  projectReviewAnnotationEffect,
  sampleReviewAnnotationEffect,
} from './annotation-effects/timing';
import { projectAnchoredReviewText } from './text-timing';
import { anchorIndependentAudioClip, projectReviewVoiceover } from './voiceover-edits';
import {
  buildReviewAudioTimeMap,
  buildReviewCameraTimeMap,
  buildReviewTimeMap,
  createReviewDisplayMap,
  mapReviewAnchor,
  projectReviewFreezeLaneMap,
  reviewSegmentSourceTime,
} from './timeline';
import { parseReviewOperation } from './validation';
import type { ReviewDocument, ReviewOperation } from './types';

const detachedAudioSource = {
  duration: 12,
  width: 640,
  height: 360,
  size: 100,
  mimeType: 'video/mp4',
};
const detachedAudioHold = {
  id: 'early-hold',
  kind: 'freeze' as const,
  start: 4,
  end: 4,
  requestedStart: 4,
  requestedEnd: 4,
  duration: 2,
  frameTime: 3.98,
  frameDuration: 0.04,
  shiftAudio: false,
};
const externalAudio = {
  id: 'external',
  assetId: 'external-asset',
  timeDomain: 'result' as const,
  timelineStart: 10.25,
  sourceOffset: 2,
  duration: 1,
  volume: 1,
  muted: false,
  fadeIn: 0,
  fadeOut: 0,
};

it.each(['music', 'voiceover'] as const)(
  'retains the independent %s tail while Cut removes samples in its physical prefix',
  (lane) => {
    const clip = { ...externalAudio, timelineStart: 11.5 };
    const advancedContent = createQuickEditAdvancedContent();
    advancedContent.audio[lane] = [clip];
    const baseline: ReviewDocument = {
      advancedContent,
      annotations: [],
      canvasComments: [],
      edits: [detachedAudioHold],
    };
    const history: ReviewOperation[] = [
      {
        id: 'cut-tail-prefix',
        at: 1,
        target: 'edit',
        before: null,
        ...CANONICAL_REVIEW_EDIT_FLAGS,
        after: {
          id: 'cut',
          kind: 'cut',
          start: 11.625,
          end: 11.75,
          requestedStart: 11.625,
          requestedEnd: 11.75,
        },
      },
    ];
    for (const cursor of [0, 1, 0, 1]) {
      const snapshot = replayReviewHistory(history, cursor, detachedAudioSource, baseline);
      const map = buildReviewAudioTimeMap(detachedAudioSource.duration, snapshot.edits);
      const clips = snapshot.advancedContent.audio[lane];
      expect(clips).toMatchObject([{ duration: 1, sourceOffset: 2 }]);
      const actual = projectReviewVoiceover(clips, map, lane === 'music' ? 'fill' : 'continue');
      expect(
        actual.map(({ timelineStart, sourceOffset, duration }) => [
          timelineStart,
          sourceOffset,
          duration,
        ])
      ).toEqual(
        cursor
          ? [
              [11.5, 2, 0.125],
              [11.625, 2.25, 0.75],
            ]
          : [[11.5, 2, 1]]
      );
    }
  }
);

it('retains the sample order across a shorter later hold on the independent audio clock', () => {
  const later = {
    ...detachedAudioHold,
    id: 'later-hold',
    start: 8,
    end: 8,
    requestedStart: 8,
    requestedEnd: 8,
    frameTime: 7.98,
    duration: 1,
    shiftAudio: true,
  };
  const edits = [detachedAudioHold, later];
  const audioTimeline = buildReviewAudioTimeMap(detachedAudioSource.duration, edits)!;
  const advancedContent = createQuickEditAdvancedContent();
  advancedContent.audio.music = [anchorIndependentAudioClip(externalAudio, audioTimeline)];
  const document: ReviewDocument = { edits, advancedContent, annotations: [], canvasComments: [] };
  const history: ReviewOperation[] = [
    {
      id: 'shorten-later',
      at: 1,
      target: 'edit',
      before: later,
      after: { ...later, duration: 0.5 },
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    },
  ];
  for (const cursor of [0, 1, 0, 1]) {
    const snapshot = replayReviewHistory(history, cursor, detachedAudioSource, document);
    const timeline = buildReviewAudioTimeMap(detachedAudioSource.duration, snapshot.edits)!;
    expect(
      projectReviewVoiceover(snapshot.advancedContent.audio.music, timeline, 'fill')
    ).toMatchObject([{ timelineStart: 10.25, sourceOffset: 2, duration: 1 }]);
  }
});

it('retains the Cut audio tail when a hold inside its original placement stops pausing audio', () => {
  const later = {
    ...detachedAudioHold,
    id: 'later-hold-in-tail',
    start: 9,
    end: 9,
    requestedStart: 9,
    requestedEnd: 9,
    frameTime: 8.98,
    duration: 0.5,
    shiftAudio: true,
  };
  const advancedContent = createQuickEditAdvancedContent();
  advancedContent.audio.voiceover = [{ ...externalAudio, timelineStart: 11.25, duration: 1.5 }];
  const baseline: ReviewDocument = {
    advancedContent,
    annotations: [],
    canvasComments: [],
    edits: [detachedAudioHold, later],
  };
  const history: ReviewOperation[] = [
    {
      id: 'cut-tail',
      at: 1,
      target: 'edit',
      before: null,
      ...CANONICAL_REVIEW_EDIT_FLAGS,
      after: {
        id: 'cut',
        kind: 'cut',
        start: 11.75,
        end: 11.875,
        requestedStart: 11.75,
        requestedEnd: 11.875,
      },
    },
    {
      id: 'detach-later-audio',
      at: 2,
      target: 'edit',
      before: later,
      after: { ...later, shiftAudio: false },
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    },
  ];
  for (const cursor of [1, 2, 1, 2]) {
    const snapshot = replayReviewHistory(history, cursor, detachedAudioSource, baseline);
    const map = buildReviewAudioTimeMap(detachedAudioSource.duration, snapshot.edits);
    const projected = projectReviewVoiceover(snapshot.advancedContent.audio.voiceover, map);
    expect(
      projected.map(({ timelineStart, sourceOffset, duration }) => [
        timelineStart,
        sourceOffset,
        duration,
      ])
    ).toEqual(
      cursor === 1
        ? [
            [11.25, 2, 1],
            [12.25, 3.125, 0.375],
          ]
        : [
            [11.25, 2, 0.5],
            [11.75, 2.625, 0.875],
          ]
    );
  }
  const shortened = replayReviewHistory(
    [
      history[0]!,
      {
        id: 'shorten-later-in-tail',
        at: 2,
        target: 'edit',
        before: later,
        after: { ...later, duration: 0.25 },
        ...CANONICAL_REVIEW_EDIT_FLAGS,
      },
    ],
    2,
    detachedAudioSource,
    baseline
  );
  const shortMap = buildReviewAudioTimeMap(detachedAudioSource.duration, shortened.edits);
  expect(
    projectReviewVoiceover(shortened.advancedContent.audio.voiceover, shortMap).map(
      ({ timelineStart, sourceOffset, duration }) => [timelineStart, sourceOffset, duration]
    )
  ).toEqual([
    [11.25, 2, 0.75],
    [12, 2.875, 0.625],
  ]);
});

it.each([11.5, 12.25])(
  'retains result audio starting at %s across camera and sound settings',
  (timelineStart) => {
    const clip = { ...externalAudio, timelineStart };
    const advancedContent = createQuickEditAdvancedContent();
    advancedContent.audio.music = [clip];
    advancedContent.audio.voiceover = [clip];
    const document: ReviewDocument = {
      edits: [detachedAudioHold],
      advancedContent,
      annotations: [],
      canvasComments: [],
    };
    const cameraOff = { ...detachedAudioHold, shiftCamera: false };
    const later = {
      ...detachedAudioHold,
      id: 'later-shifting-hold',
      start: 8,
      end: 8,
      requestedStart: 8,
      requestedEnd: 8,
      frameTime: 7.98,
      duration: 1,
      shiftAudio: true,
    };
    const history: ReviewOperation[] = [
      {
        id: 'change-camera',
        at: 1,
        target: 'edit',
        before: detachedAudioHold,
        after: cameraOff,
        ...CANONICAL_REVIEW_EDIT_FLAGS,
      },
      {
        id: 'add-later-hold',
        at: 2,
        target: 'edit',
        before: null,
        after: later,
        ...CANONICAL_REVIEW_EDIT_FLAGS,
      },
      {
        id: 'enable-audio-shift',
        at: 3,
        target: 'edit',
        before: cameraOff,
        after: { ...cameraOff, shiftAudio: true },
        ...CANONICAL_REVIEW_EDIT_FLAGS,
      },
    ];
    for (const [cursor, shift] of [
      [1, 0],
      [2, 1],
      [3, 3],
      [2, 1],
      [1, 0],
    ] as const) {
      const snapshot = replayReviewHistory(history, cursor, detachedAudioSource, document);
      const timeline =
        buildReviewAudioTimeMap(detachedAudioSource.duration, snapshot.edits) ??
        buildReviewTimeMap(detachedAudioSource.duration, snapshot.edits);
      expect(
        projectReviewVoiceover(snapshot.advancedContent.audio.music, timeline, 'fill')
      ).toEqual([{ ...clip, timelineStart: timelineStart + shift }]);
      expect(
        projectReviewVoiceover(snapshot.advancedContent.audio.voiceover, timeline, 'continue')
      ).toEqual([{ ...clip, timelineStart: timelineStart + shift }]);
    }
  }
);

it('inserts and removes one shared interval without changing authored events or losing crossing lane data', () => {
  const source = { duration: 12, width: 640, height: 360, size: 100, mimeType: 'video/mp4' };
  const content = createQuickEditAdvancedContent();
  content.audio.voiceover = [
    {
      id: 'voice',
      assetId: 'asset',
      timelineStart: 3,
      duration: 4,
      sourceOffset: 1,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
    },
  ];
  content.audio.music = [
    { ...content.audio.voiceover[0]!, id: 'music', timelineStart: 6, duration: 3 },
  ];
  content.zoom.regions = [
    {
      ...createQuickEditZoomRegion({ id: 'camera', at: 2, duration: 6 }),
      sourceAnchor: { start: 2, end: 8 },
    },
  ];
  content.text = {
    version: 1,
    fragments: [
      {
        id: 'text',
        start: 3,
        end: 7,
        text: 'Held text',
        originalText: 'Held text',
        revision: 0,
        timingRevision: 0,
        timeDomain: 'source',
        alignment: 'range',
        showInVideo: true,
      },
    ],
  };
  const baseline: ReviewDocument = {
    annotations: [{ id: 'note', text: 'Later', anchor: { kind: 'point', time: 8 } }],
    canvasComments: [],
    edits: [],
    advancedContent: content,
  };
  const original = structuredClone(baseline);
  const freeze = {
    id: 'freeze',
    kind: 'freeze' as const,
    start: 4,
    end: 4,
    requestedStart: 4,
    requestedEnd: 4,
    duration: 2,
    frameTime: 3.98,
    frameDuration: 0.04,
  };
  const policy = {
    target: 'edit' as const,
    preserveUnderCuts: true as const,
    preserveFocusAnchors: true as const,
    preserveVoiceoverAnchors: true as const,
    preserveTextAnchors: true as const,
  };
  const insert: ReviewOperation = { ...policy, id: 'insert', at: 1, before: null, after: freeze };
  const remove: ReviewOperation = { ...policy, id: 'remove', at: 2, before: freeze, after: null };
  const after = applyReviewOperation(baseline, insert, source);
  const map = buildReviewTimeMap(12, after.edits);
  expect(
    projectReviewVoiceover(after.advancedContent.audio.voiceover, map, 'source')
  ).toMatchObject([
    { timelineStart: 3, duration: 1, sourceOffset: 1 },
    { timelineStart: 6, duration: 3, sourceOffset: 2 },
  ]);
  expect(projectReviewVoiceover(after.advancedContent.audio.music, map)).toMatchObject([
    { timelineStart: 8, duration: 3 },
  ]);
  expect(
    projectReviewFocus(after.advancedContent.zoom.regions, map).some(
      (region) => region.start <= 5 && region.end > 5
    )
  ).toBe(true);
  expect(
    projectAnchoredReviewText(after.advancedContent.text!.fragments[0]!, map).some(
      (slice) => slice.start <= 5 && slice.end > 5
    )
  ).toBe(true);
  const annotation = { start: 3, end: 7 };
  expect(
    sampleReviewAnnotationEffect(projectReviewAnnotationEffect(annotation, map), 4, 5)
  ).not.toBeNull();
  expect(mapReviewAnchor({ kind: 'point', time: 8 }, map).ranges).toEqual([{ start: 10, end: 10 }]);
  const display = createReviewDisplayMap(12, after.edits);
  for (const time of [6, 7, 8]) expect(display.sourceToDisplay(time)).toBe(time + 2);
  for (const cursor of [0, 1, 2, 1, 2]) {
    const restored = replayReviewHistory(
      JSON.parse(JSON.stringify([insert, remove])),
      cursor,
      source,
      baseline
    );
    const segments = buildReviewTimeMap(12, restored.edits);
    const inserted = cursor === 1 ? 2 : 0;
    expect(segments.at(-1)!.resultEnd).toBe(12 + inserted);
    expect(
      projectReviewVoiceover(restored.advancedContent.audio.music, segments)[0]!.timelineStart
    ).toBe(6 + inserted);
    expect(restored.annotations).toEqual(original.annotations);
    expect(projectReviewAnnotationEffect(annotation, segments).duration).toBe(4 + inserted);
  }
  expect(baseline).toEqual(original);
});

it.each([
  [4, 6],
  [2, 4],
])('preserves inserted time when a cut touches its source anchor (%s–%s)', (start, end) => {
  const freeze = {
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
  const cut = {
    id: 'cut',
    kind: 'cut' as const,
    start,
    end,
    requestedStart: start,
    requestedEnd: end,
  };
  const map = buildReviewTimeMap(12, [freeze, cut]);
  const hold = map.find((part) => part.freezeId === freeze.id);
  expect(hold).toBeDefined();
  expect(hold!.resultEnd - hold!.resultStart).toBe(2);
  expect(map.at(-1)!.resultEnd).toBe(12);
  const annotation = {
    start: hold!.resultStart,
    end: hold!.resultEnd,
    timeDomain: 'result' as const,
  };
  const projected = projectReviewAnnotationEffect(annotation, map);
  expect(projected.duration).toBe(2);
  expect(sampleReviewAnnotationEffect(projected, 3.98, hold!.resultStart + 1)).not.toBeNull();
  expect(createReviewDisplayMap(12, [freeze, cut]).duration).toBe(14);
});

it('retains independent Freeze settings in both history values and rejects invalid flags', () => {
  const freeze = {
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
  const operation = {
    id: 'change-shift',
    at: 1,
    target: 'edit' as const,
    before: { ...freeze, shiftCamera: false },
    after: { ...freeze, shiftAudio: false },
  };
  expect(parseReviewOperation(JSON.parse(JSON.stringify(operation)), 12)).toEqual(operation);
  expect(parseReviewOperation({ ...operation, before: freeze, after: freeze }, 12)).toEqual({
    ...operation,
    before: freeze,
    after: freeze,
  });
  expect(
    parseReviewOperation({ ...operation, after: { ...freeze, shiftAudio: 'false' } }, 12)
  ).toBeNull();
  expect(
    parseReviewOperation({ ...operation, after: { ...freeze, shiftCamera: true } }, 12)
  ).toMatchObject({ after: { shiftCamera: true } });
});

it('pauses each lane at the scene position of its enabled Freeze after an opted-out earlier Freeze', () => {
  const first = {
    id: 'first',
    kind: 'freeze' as const,
    start: 4,
    end: 4,
    requestedStart: 4,
    requestedEnd: 4,
    duration: 2,
    frameTime: 3.98,
    frameDuration: 0.04,
    shiftCamera: false as const,
  };
  const second = {
    ...first,
    id: 'second',
    start: 8,
    end: 8,
    requestedStart: 8,
    requestedEnd: 8,
    duration: 1,
    frameTime: 7.98,
    shiftCamera: true as const,
    shiftAudio: false as const,
  };
  const edits = [first, second];
  const sceneMap = buildReviewTimeMap(12, edits);
  const camera = projectReviewFreezeLaneMap(sceneMap, edits, 'camera');
  const audio = projectReviewFreezeLaneMap(sceneMap, edits, 'audio');
  const sample = (map: typeof camera, result: number) => {
    const part = map.find((segment) => result >= segment.resultStart && result < segment.resultEnd);
    return part ? reviewSegmentSourceTime(part, result) : null;
  };
  expect(sample(camera, 4.5)).toBeCloseTo(4.5);
  expect(sample(audio, 4.5)).toBeCloseTo(3.98);
  expect(sample(camera, 9.5)).toBeCloseTo(9.5);
  expect(sample(camera, 10.5)).toBeCloseTo(10);
  expect(sample(audio, 10.5)).toBeCloseTo(8.5);
  expect(sample(camera, 11.5)).toBeCloseTo(10.5);
  expect(sample(camera, 13.5)).toBeNull();
  expect(sample(audio, 13.5)).toBeCloseTo(11.5);
  expect(sample(sceneMap, 10.5)).toBeCloseTo(7.98);
  expect(projectReviewFreezeLaneMap(sceneMap, [], 'camera')).toBe(sceneMap);

  const cut = {
    id: 'cut',
    kind: 'cut' as const,
    start: 2,
    end: 3,
    requestedStart: 2,
    requestedEnd: 3,
  };
  const speed = {
    ...cut,
    id: 'speed',
    kind: 'speed' as const,
    start: 6,
    end: 8,
    requestedStart: 6,
    requestedEnd: 8,
    rate: 2 as const,
    audio: 'speed' as const,
  };
  const hidden = {
    ...first,
    id: 'hidden',
    start: 2.5,
    end: 2.5,
    requestedStart: 2.5,
    requestedEnd: 2.5,
    frameTime: 2.48,
  };
  const withOtherEdits = [first, second, cut, speed, hidden];
  const cameraSceneMap = buildReviewCameraTimeMap(12, withOtherEdits);
  const cameraLaneMap = projectReviewFreezeLaneMap(cameraSceneMap, withOtherEdits, 'camera');
  expect(sample(cameraLaneMap, 5.5)).toBeCloseTo(7);
  expect(sample(cameraLaneMap, 8.5)).toBeCloseTo(10);
  expect(sample(cameraLaneMap, 9.5)).toBeCloseTo(10.5);
  expect(cameraLaneMap.find((part) => part.sourceStart === 2.5)?.coveredFreezes).toEqual([
    { id: 'hidden', duration: 2 },
  ]);
  expect(cameraLaneMap.at(-1)?.resultEnd).toBeCloseTo(11);
});
