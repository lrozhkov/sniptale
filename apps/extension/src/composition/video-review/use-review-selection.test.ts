import { describe, expect, it } from 'vitest';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { createQuickEditAdvancedContent } from '../../features/video/review/advanced/defaults';
import { loadQuickEditAdvancedContentState } from '../../features/video/review/advanced/validation';
import { createCanvasComment } from '../../features/video/review/comments';
import type { ReviewDocument, ReviewSelection } from '../../features/video/review/types';
import {
  reviewSelectionExists,
  reviewSelectionSeekTarget,
  reviewSelectionInterval,
  reviewSelectionSourceTime,
  selectedHistoryRemoval,
} from './use-review-selection';
import { createQuickEditWebcam } from '../../features/video/review/advanced/webcam';
import { anchorReviewWebcam } from '../../features/video/review/webcam-anchors';
import { createQuickEditSourceStyle } from '../../features/video/review/advanced/source-style';
import { buildReviewTimeMap, createReviewDisplayMap } from '../../features/video/review/timeline';
import {
  anchorReviewVisualDisplay,
  anchorReviewVisualSource,
} from '../../features/video/review/visual-anchor';
import { anchorReviewVoiceover } from '../../features/video/review/voiceover-edits';
import { cloneReviewTimelineSelection } from './timeline-clone';
import { createQuickEditAudioClip } from '../../features/video/review/advanced/audio';

const document: ReviewDocument = {
  edits: [{ id: 'e', kind: 'cut', start: 1, end: 2, requestedStart: 1, requestedEnd: 2 }],
  annotations: [
    { id: 'a', text: 'note', anchor: { kind: 'point', time: 1 } },
    { id: 'range', text: 'range note', anchor: { kind: 'range', start: 2, end: 6 } },
  ],
  canvasComments: [createCanvasComment({ id: 'c', at: 1 })],
  advancedContent: createQuickEditAdvancedContent(),
};

it('anchors timeline zoom at the authored middle of selected held audio', () => {
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  advanced.ui.tracks.audio = true;
  advanced.audio.music = [
    {
      ...createQuickEditAudioClip({
        id: 'held',
        assetId: 'asset',
        timelineStart: 1.5,
        duration: 4,
        endMax: 10,
      }),
      timeDomain: 'result',
      freezePlacement: [{ start: 1.5, end: 5.5, offset: 0, rate: 1 }],
    },
  ];
  expect(
    reviewSelectionSourceTime({ kind: 'audio', id: 'held', lane: 'music' }, document, advanced, 10)
  ).toBe(3.5);
});

it('preserves playhead from inspector list and seeks held audio to clicked display time before and after Cut', () => {
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  advanced.ui.tracks.audio = true;
  const freeze = {
    id: 'held-frame',
    kind: 'freeze' as const,
    start: 4,
    end: 4,
    requestedStart: 4,
    requestedEnd: 4,
    duration: 2,
    frameTime: 4,
    frameDuration: 0.1,
  };
  advanced.audio.music = [
    {
      ...createQuickEditAudioClip({
        id: 'held',
        assetId: 'asset',
        timelineStart: 4.25,
        duration: 0.5,
        endMax: 10,
      }),
      timeDomain: 'result',
      freezePlacement: [
        { start: 0.25, end: 0.75, offset: 0, rate: 1, freezeId: freeze.id, sourceTime: 4 },
      ],
    },
  ];
  const selection = { kind: 'audio' as const, lane: 'music' as const, id: 'held' };
  const context = {
    document: { ...document, edits: [freeze] },
    advanced,
    duration: 10,
    resultTime: 0,
    sourceTime: 0,
    markers: [],
  };
  expect(reviewSelectionSeekTarget(selection, context, { kind: 'inspector-list' })).toBeNull();
  expect(
    reviewSelectionSeekTarget(selection, context, { kind: 'timeline-pointer', displayTime: 4.35 })
  ).toEqual({
    domain: 'result',
    time: 4.35,
  });
  // Repeated click inside the same held audio item seeks to the new display time.
  expect(
    reviewSelectionSeekTarget(
      selection,
      { ...context, resultTime: 4.35, sourceTime: 4 },
      { kind: 'timeline-pointer', displayTime: 4.65 }
    )
  ).toEqual({
    domain: 'result',
    time: 4.65,
  });
  const cut = {
    id: 'cut',
    kind: 'cut' as const,
    start: 3,
    end: 5,
    requestedStart: 3,
    requestedEnd: 5,
  };
  const covered = { ...context, document: { ...document, edits: [freeze, cut] } };
  expect(reviewSelectionSeekTarget(selection, covered, { kind: 'inspector-list' })).toBeNull();
  expect(
    reviewSelectionSeekTarget(selection, covered, { kind: 'timeline-pointer', displayTime: 4.6 })
  ).toEqual({
    domain: 'source',
    time: 4,
    displayTime: 4.6,
  });
  expect(reviewSelectionInterval([selection], covered)).toEqual({
    start: 4,
    end: 4,
    displayRange: { start: 4.25, end: 4.75 },
  });
});

it('preserves playhead from inspector list and seeks camera geometry on timeline pointer clicks inside Cut', () => {
  const size = { width: 160, height: 90 };
  const camera = createQuickEditWebcam('project-asset:camera', size, size);
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  advanced.webcam = anchorReviewWebcam(
    {
      ...camera,
      timeDomain: 'result',
      positions: [3, 4].map((time) => ({
        id: `p${time}`,
        time,
        placement: camera.placement,
        transition: { type: 'none', duration: 0 },
      })),
      hiddenRanges: [{ id: 'covered', start: 2.5, end: 4.5 }],
    },
    buildReviewTimeMap(12, [])
  )!;
  const context = {
    document: {
      ...document,
      edits: [
        { id: 'cut', kind: 'cut' as const, start: 2, end: 5, requestedStart: 2, requestedEnd: 5 },
      ],
    },
    advanced,
    duration: 12,
    sourceTime: 0,
    resultTime: 0,
    markers: [],
  };
  const position = { kind: 'webcam-position' as const, id: 'p3' };
  const interval = { kind: 'webcam-hidden' as const, id: 'covered' };
  expect(reviewSelectionSeekTarget(position, context, { kind: 'inspector-list' })).toBeNull();
  expect(reviewSelectionSeekTarget(interval, context, { kind: 'inspector-list' })).toBeNull();
  expect(
    reviewSelectionSeekTarget(position, context, { kind: 'timeline-pointer', displayTime: 3.15 })
  ).toEqual({
    domain: 'source',
    time: 3,
  });
  expect(
    reviewSelectionSeekTarget(interval, context, { kind: 'timeline-pointer', displayTime: 4 })
  ).toEqual({ domain: 'source', time: 4 });
  expect(
    reviewSelectionSeekTarget(
      interval,
      { ...context, sourceTime: 4, resultTime: 2 },
      { kind: 'timeline-pointer', displayTime: 3.2 }
    )
  ).toEqual({ domain: 'source', time: 3.2 });
  expect(reviewSelectionInterval([interval], context)).toEqual({ start: 2.5, end: 4.5 });
});

it('uses one inside/outside rule for interval selections on every lane', () => {
  const advanced = createQuickEditAdvancedState();
  const region = {
    id: 'zoom',
    start: 1,
    end: 3,
    transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
    enter: { type: 'none' as const, duration: 0 },
    exit: { type: 'none' as const, duration: 0 },
  };
  advanced.zoom.regions = [
    { ...region, linkTo: 'next' },
    { ...region, id: 'next', start: 7, end: 9 },
  ];
  advanced.cursorMotions = [
    {
      id: 'cursor',
      start: 3,
      end: 7,
      enabled: true,
      shape: 'arrow',
      size: 24,
      color: '#000000',
      outline: '#ffffff',
      shadow: false,
      easing: 'linear',
      points: [],
    },
  ];
  const clip = {
    id: 'audio',
    assetId: 'bytes',
    timelineStart: 3,
    duration: 4,
    sourceOffset: 0,
    muted: false,
    volume: 1,
    fadeIn: 0,
    fadeOut: 0,
  };
  advanced.audio.voiceover = [clip];
  advanced.audio.music = [clip];
  advanced.audio.original.ranges = [{ id: 'original', start: 3, end: 7, volume: 0.5 }];
  advanced.annotationEffects = {
    enabled: true,
    instances: [
      {
        id: 'effect',
        snapshotId: 'effect:source',
        start: 3,
        end: 7,
        enabled: true,
        order: 0,
        controls: {},
        attachment: 'content',
        transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
      },
    ],
  };
  advanced.text = {
    version: 1,
    fragments: [
      {
        id: 'text',
        start: 3,
        end: 7,
        text: 'text',
        originalText: '',
        revision: 0,
        timingRevision: 0,
        alignment: 'manual',
        showInVideo: true,
        timeDomain: 'result',
      },
    ],
  };
  advanced.webcam = createQuickEditWebcam(
    'camera',
    { width: 640, height: 480 },
    { width: 1280, height: 720 }
  );
  advanced.webcam.hiddenRanges = [{ id: 'hidden', start: 3, end: 7 }];
  advanced.webcam.positions = [3, 7].map((time) => ({
    id: `position:${time}`,
    time,
    placement: advanced.webcam!.placement,
    transition: { type: 'none', duration: 0 },
  }));
  const markers = [
    { ref: { kind: 'action' as const, id: 'marker' }, start: 3, end: 7, eventType: 'CLICK' },
  ];
  const plain = {
    ...document,
    edits: [],
    canvasComments: [{ ...document.canvasComments[0]!, start: 3, end: 7 }],
  };
  const cases: [ReviewSelection, number, number, 'source' | 'result'][] = [
    [{ kind: 'annotation', id: 'range' }, 2, 6, 'source'],
    [{ kind: 'zoom', id: 'zoom' }, 1, 3, 'result'],
    [{ kind: 'zoom-link', id: 'zoom' }, 3, 7, 'result'],
    [{ kind: 'cursor-motion', id: 'cursor' }, 3, 7, 'result'],
    [{ kind: 'annotation-effect', id: 'effect' }, 3, 7, 'source'],
    [{ kind: 'text', id: 'text' }, 3, 7, 'result'],
    [{ kind: 'audio', lane: 'voiceover', id: 'audio' }, 3, 7, 'result'],
    [{ kind: 'audio', lane: 'music', id: 'audio' }, 3, 7, 'result'],
    [{ kind: 'original-audio', id: 'original' }, 3, 7, 'source'],
    [{ kind: 'telemetry', ref: markers[0]!.ref }, 3, 7, 'source'],
    [{ kind: 'webcam' }, 0, 12, 'source'],
    [{ kind: 'webcam-hidden', id: 'hidden' }, 3, 7, 'source'],
    [{ kind: 'webcam-position', id: 'position:3' }, 3, 7, 'source'],
  ];
  for (const [selection, start, end, domain] of cases) {
    for (const time of [start, (start + end) / 2, start - 1, end, end + 1]) {
      const target = reviewSelectionSeekTarget(selection, {
        document: plain,
        advanced,
        duration: 12,
        markers,
        sourceTime: time,
        resultTime: time,
      });
      expect(target, `${selection.kind} at ${time}`).toEqual(
        time >= start && time < end ? null : { domain, time: start }
      );
    }
  }
});

it('keeps freeze/result selection inside inserted time and projects the full music interval', () => {
  const edit = {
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
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const clip = anchorReviewVoiceover(
    {
      id: 'music',
      assetId: 'bytes',
      timelineStart: 3,
      duration: 4,
      sourceOffset: 0,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
    },
    buildReviewTimeMap(12, [])
  );
  advanced.audio.music = [clip];
  const context = {
    document: { ...document, edits: [edit] },
    advanced,
    duration: 12,
    markers: [],
    sourceTime: 4,
    resultTime: 5,
  };
  expect(reviewSelectionSeekTarget({ kind: 'edit', id: 'hold' }, context)).toBeNull();
  expect(
    reviewSelectionSeekTarget({ kind: 'edit', id: 'hold' }, { ...context, resultTime: 6 })
  ).toEqual({ domain: 'result', time: 4 });
  expect(
    reviewSelectionSeekTarget(
      { kind: 'audio', lane: 'music', id: 'music' },
      { ...context, resultTime: 8.5 }
    )
  ).toBeNull();
  expect(
    reviewSelectionSeekTarget(
      { kind: 'audio', lane: 'music', id: 'music' },
      { ...context, resultTime: 9 }
    )
  ).toEqual({ domain: 'result', time: 3 });
  expect(
    reviewSelectionSeekTarget({ kind: 'cursor-focus', id: 'key', time: 4 }, context)
  ).toBeNull();
  expect(reviewSelectionSeekTarget({ kind: 'cursor-focus', id: 'key', time: 7 }, context)).toEqual({
    domain: 'source',
    time: 7,
  });
  expect(reviewSelectionSeekTarget({ kind: 'text', id: 'missing' }, context)).toBeNull();
});

describe('review selection owner', () => {
  it('resolves authored text in its declared clock and clears a deleted text selection', () => {
    const advanced = createQuickEditAdvancedState();
    const fragment = {
      id: 'text',
      text: 'Hello',
      originalText: '',
      start: 1,
      end: 3,
      timeDomain: 'result' as const,
      revision: 0,
      timingRevision: 0,
      alignment: 'manual' as const,
      showInVideo: true,
    };
    advanced.text = { version: 1, fragments: [fragment] };
    const selection: ReviewSelection = { kind: 'text', id: fragment.id };
    expect(reviewSelectionExists(selection, document, advanced)).toBe(true);
    expect(selectedHistoryRemoval(selection, document)).toBeNull();
    expect(reviewSelectionSourceTime(selection, document, advanced, 10, [])).toBe(3);
    advanced.text = { version: 1, fragments: [{ ...fragment, timeDomain: 'source' }] };
    expect(reviewSelectionSourceTime(selection, document, advanced, 10, [])).toBe(2);
    advanced.text = { version: 1, fragments: [] };
    expect(reviewSelectionExists(selection, document, advanced)).toBe(false);
    expect(reviewSelectionSourceTime(selection, document, advanced, 10, [])).toBeNull();
  });

  it('creates deletion operations only for history-owned selections', () => {
    expect(selectedHistoryRemoval({ kind: 'edit', id: 'e' }, document)).toMatchObject({
      target: 'edit',
      before: { id: 'e' },
      after: null,
    });
    expect(selectedHistoryRemoval({ kind: 'annotation', id: 'a' }, document)).toMatchObject({
      target: 'annotation',
      before: { id: 'a' },
      after: null,
    });
    expect(selectedHistoryRemoval({ kind: 'edit', id: 'missing' }, document)).toBeNull();
    expect(selectedHistoryRemoval({ kind: 'audio', lane: 'music', id: 'm' }, document)).toBeNull();
  });

  it('recognizes every live selection kind and rejects stale or unsupported ids', () => {
    const advanced = createQuickEditAdvancedState();
    advanced.zoom.regions = [
      {
        id: 'z',
        start: 0,
        end: 1,
        transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
        enter: { type: 'none', duration: 0 },
        exit: { type: 'none', duration: 0 },
        linkTo: 'z2',
      },
      {
        id: 'z2',
        start: 2,
        end: 3,
        transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
        enter: { type: 'none', duration: 0 },
        exit: { type: 'none', duration: 0 },
      },
    ];
    advanced.audio.music = [
      {
        id: 'm',
        assetId: 'project-asset:m',
        timelineStart: 0,
        sourceOffset: 0,
        duration: 1,
        volume: 1,
        muted: false,
        fadeIn: 0,
        fadeOut: 0,
      },
    ];
    const live: ReviewSelection[] = [
      { kind: 'edit', id: 'e' },
      { kind: 'annotation', id: 'a' },
      { kind: 'zoom', id: 'z' },
      { kind: 'zoom-link', id: 'z' },
      { kind: 'audio', lane: 'music', id: 'm' },
    ];
    for (const selection of live)
      expect(reviewSelectionExists(selection, document, advanced)).toBe(true);
    expect(reviewSelectionExists({ kind: 'none' }, document, advanced)).toBe(false);
    // A stale or non-adjacent link selection is not live.
    expect(reviewSelectionExists({ kind: 'zoom-link', id: 'z2' }, document, advanced)).toBe(false);
    expect(
      reviewSelectionExists({ kind: 'zoom-link', id: 'unsupported' }, document, advanced)
    ).toBe(false);
    expect(
      reviewSelectionExists({ kind: 'audio', lane: 'voiceover', id: 'm' }, document, advanced)
    ).toBe(false);
  });
});

it('resolves active source objects and falls back for stale selections', () => {
  const advanced = createQuickEditAdvancedState();
  advanced.zoom.enabled = true;
  advanced.ui = {
    mode: 'advanced',
    tracks: { actions: true, zoom: true, audio: true },
    overlaysVisible: true,
  };
  const region = {
    id: 'z',
    start: 4,
    end: 6,
    transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
    enter: { type: 'none' as const, duration: 0 },
    exit: { type: 'none' as const, duration: 0 },
    linkTo: 'next',
  };
  advanced.zoom.regions = [region, { ...region, id: 'next', start: 8, end: 10 }];
  advanced.audio.original.ranges = [{ id: 'volume', start: 2, end: 4, volume: 0.5 }];
  const fixture = {
    ...document,
    canvasComments: [{ ...document.canvasComments[0]!, start: 3, end: 5 }],
  };
  const markers = [
    { ref: { kind: 'action' as const, id: 'marker' }, start: 8, end: 10, eventType: 'CLICK' },
  ];
  const cases: Array<[ReviewSelection, number | null]> = [
    [{ kind: 'none' }, null],
    [{ kind: 'edit', id: 'e' }, 1.5],
    [{ kind: 'annotation', id: 'a' }, 1],
    [{ kind: 'annotation', id: 'range' }, 4],
    [{ kind: 'zoom', id: 'z' }, 6],
    [{ kind: 'zoom-link', id: 'z' }, 8],
    [{ kind: 'original-audio', id: 'volume' }, 3],
    [{ kind: 'telemetry', ref: markers[0]!.ref }, 9],
    [{ kind: 'zoom', id: 'missing' }, null],
  ];
  const before = structuredClone({ fixture, advanced });
  for (const [selection, expected] of cases)
    expect(reviewSelectionSourceTime(selection, fixture, advanced, 10, markers)).toBe(expected);
  advanced.zoom.regions[0]!.dormant = true;
  expect(reviewSelectionSourceTime({ kind: 'zoom', id: 'z' }, fixture, advanced, 10)).toBeNull();
  delete advanced.zoom.regions[0]!.dormant;
  expect({ fixture, advanced }).toEqual(before);
});

it('projects music from result time and keeps source-anchored voiceover on its rendered clock', () => {
  const advanced = createQuickEditAdvancedState();
  advanced.zoom.enabled = true;
  advanced.ui = {
    mode: 'advanced',
    tracks: { actions: true, zoom: true, audio: true },
    overlaysVisible: true,
  };
  const clip = {
    id: 'audio',
    assetId: 'bytes',
    timelineStart: 2,
    sourceOffset: 0,
    duration: 2,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
  };
  advanced.audio.music = [clip];
  expect(
    reviewSelectionSourceTime({ kind: 'audio', lane: 'music', id: clip.id }, document, advanced, 10)
  ).toBe(4);
  advanced.audio.voiceoverSegments = [
    { kind: 'keep', sourceStart: 0, sourceEnd: 10, resultStart: 0, resultEnd: 10, rate: 1 },
  ];
  advanced.audio.voiceover = [
    { ...clip, sourceAnchor: [{ start: 6, end: 8, offset: 0, duration: 2 }] },
  ];
  expect(
    reviewSelectionSourceTime(
      { kind: 'audio', lane: 'voiceover', id: clip.id },
      document,
      advanced,
      10
    )
  ).toBe(7);
});

it('uses rendered source anchors for focus and links after cuts', () => {
  const advanced = createQuickEditAdvancedState();
  advanced.zoom.enabled = true;
  advanced.ui = {
    mode: 'advanced',
    tracks: { actions: true, zoom: true, audio: true },
    overlaysVisible: true,
  };
  const region = {
    id: 'focus',
    start: 5,
    end: 7,
    sourceAnchor: { start: 6, end: 8 },
    transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
    enter: { type: 'none' as const, duration: 0 },
    exit: { type: 'none' as const, duration: 0 },
    linkTo: 'next',
  };
  advanced.zoom.regions = [
    region,
    {
      ...region,
      id: 'next',
      start: 8,
      end: 9,
      sourceAnchor: { start: 9, end: 10 },
    },
  ];
  expect(reviewSelectionSourceTime({ kind: 'zoom', id: 'focus' }, document, advanced, 10)).toBe(7);
  expect(
    reviewSelectionSourceTime({ kind: 'zoom-link', id: 'focus' }, document, advanced, 10)
  ).toBe(8.5);
});

it('falls back to the playhead for hidden focus and added audio without clearing selection', () => {
  const advanced = createQuickEditAdvancedState();
  advanced.zoom.enabled = true;
  advanced.ui.mode = 'advanced';
  const region = {
    id: 'z',
    start: 2,
    end: 4,
    transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
    enter: { type: 'none' as const, duration: 0 },
    exit: { type: 'none' as const, duration: 0 },
    linkTo: 'next',
  };
  advanced.zoom.regions = [region, { ...region, id: 'next', start: 6, end: 8 }];
  const clip = {
    id: 'audio',
    assetId: 'bytes',
    timelineStart: 2,
    sourceOffset: 0,
    duration: 2,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
  };
  advanced.audio.music = [clip];
  advanced.audio.voiceover = [clip];
  const selections: ReviewSelection[] = [
    { kind: 'zoom', id: 'z' },
    { kind: 'zoom-link', id: 'z' },
    { kind: 'audio', lane: 'music', id: 'audio' },
    { kind: 'audio', lane: 'voiceover', id: 'audio' },
  ];
  for (const selection of selections) {
    advanced.ui.tracks.zoom = true;
    advanced.ui.tracks.audio = true;
    expect(reviewSelectionSourceTime(selection, document, advanced, 10)).not.toBeNull();
    advanced.ui.tracks.zoom = false;
    advanced.ui.tracks.audio = false;
    const before = structuredClone({ selection, advanced });
    expect(reviewSelectionSourceTime(selection, document, advanced, 10)).toBeNull();
    expect({ selection, advanced }).toEqual(before);
    advanced.ui.mode = 'basic';
    advanced.ui.tracks.zoom = true;
    advanced.ui.tracks.audio = true;
    expect(reviewSelectionSourceTime(selection, document, advanced, 10)).toBeNull();
    advanced.ui.mode = 'advanced';
  }
});

it('ignores links suppressed by disabled effects or a cut while retaining visible region anchors', () => {
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  advanced.ui.tracks.zoom = true;
  const region = {
    id: 'z',
    start: 0,
    end: 2,
    sourceAnchor: { start: 0, end: 2 },
    transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
    enter: { type: 'none' as const, duration: 0 },
    exit: { type: 'none' as const, duration: 0 },
    linkTo: 'next',
  };
  advanced.zoom.regions = [
    region,
    {
      ...region,
      id: 'next',
      start: 4,
      end: 6,
      sourceAnchor: { start: 5, end: 7 },
    },
  ];
  const link: ReviewSelection = { kind: 'zoom-link', id: 'z' };
  const plain = { ...document, edits: [] };
  advanced.zoom.enabled = true;
  expect(reviewSelectionSourceTime(link, plain, advanced, 10)).not.toBeNull();
  advanced.zoom.enabled = false;
  expect(reviewSelectionSourceTime(link, plain, advanced, 10)).toBeNull();
  expect(reviewSelectionSourceTime({ kind: 'zoom', id: 'z' }, plain, advanced, 10)).toBe(1);
  advanced.zoom.enabled = true;
  const cut = { ...document, edits: [{ ...document.edits[0]!, start: 3, end: 4 }] };
  expect(reviewSelectionSourceTime(link, cut, advanced, 10)).toBeNull();
});

it('ignores hidden actions and overlays while preserving their selections', () => {
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const marker = {
    ref: { kind: 'action' as const, id: 'marker' },
    start: 6,
    end: 8,
    eventType: 'CLICK',
  };
  const action: ReviewSelection = { kind: 'telemetry', ref: marker.ref };
  expect(reviewSelectionSourceTime(action, document, advanced, 10, [marker])).toBe(7);
  advanced.ui.tracks.actions = false;
  advanced.ui.overlaysVisible = false;
  const before = structuredClone({ action, advanced });
  expect(reviewSelectionSourceTime(action, document, advanced, 10, [marker])).toBeNull();
  expect({ action, advanced }).toEqual(before);
});

it('falls back when media indexing removes an unavailable original-audio lane', () => {
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  advanced.audio.original.ranges = [{ id: 'volume', start: 2, end: 4, volume: 0.5 }];
  const selection: ReviewSelection = { kind: 'original-audio', id: 'volume' };
  expect(reviewSelectionSourceTime(selection, document, advanced, 10, [], true)).toBe(3);
  expect(reviewSelectionSourceTime(selection, document, advanced, 10, [], false)).toBeNull();
  expect(advanced.audio.original.ranges).toHaveLength(1);
});

it('retains disabled effect selection and source timing, but stops navigation in basic mode', () => {
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  advanced.annotationEffects = {
    enabled: false,
    instances: [
      {
        id: 'visual',
        snapshotId: 'effect:source',
        enabled: false,
        start: 2,
        end: 6,
        attachment: 'content',
        controls: {},
        order: 0,
        transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
      },
    ],
  };
  const selected: ReviewSelection = { kind: 'annotation-effect', id: 'visual' };
  expect(reviewSelectionExists(selected, document, advanced)).toBe(true);
  expect(reviewSelectionSourceTime(selected, document, advanced, 10)).toBe(4);
  expect(selectedHistoryRemoval(selected, document)).toBeNull();
  advanced.ui.mode = 'basic';
  expect(reviewSelectionSourceTime(selected, document, advanced, 10)).toBeNull();
  expect(reviewSelectionExists(selected, document, advanced)).toBe(true);
  advanced.annotationEffects.instances = [];
  expect(reviewSelectionExists(selected, document, advanced)).toBe(false);
});

it('retains a selected raw cursor sample even when the simplified path omits it', () => {
  const advanced = createQuickEditAdvancedState();
  const selection: ReviewSelection = { kind: 'cursor-focus', id: 'raw', time: 1 };
  expect(reviewSelectionExists(selection, document, advanced, [], undefined, [{ id: 'raw' }])).toBe(
    true
  );
  expect(reviewSelectionExists(selection, document, advanced, [], undefined, [])).toBe(false);
});

it('selects the full bounding interval across lanes and gaps without changing authored data', () => {
  const advanced = createQuickEditAdvancedState();
  const source = {
    ...document,
    edits: [],
    annotations: [
      ...document.annotations,
      { id: 'other', text: 'Note', anchor: { kind: 'range' as const, start: 7, end: 9 } },
    ],
  };
  const context = { advanced, document: source, duration: 12, markers: [] };
  expect(reviewSelectionInterval([{ kind: 'annotation', id: 'range' }], context)).toEqual({
    start: 2,
    end: 6,
    result: { start: 2, end: 6 },
  });
  expect(
    reviewSelectionInterval(
      [
        { kind: 'annotation', id: 'range' },
        { kind: 'annotation', id: 'other' },
      ],
      context
    )
  ).toEqual({ start: 2, end: 9, result: { start: 2, end: 9 } });
  expect(reviewSelectionInterval([], context)).toBeNull();
  expect(reviewSelectionInterval([{ kind: 'annotation', id: 'a' }], context)).toBeNull();
  expect(
    reviewSelectionInterval(
      [
        { kind: 'annotation', id: 'range' },
        { kind: 'text', id: 'missing' },
      ],
      context
    )
  ).toBeNull();
  expect(
    reviewSelectionInterval(
      [
        { kind: 'cursor-focus', id: 'first', time: 1 },
        { kind: 'cursor-focus', id: 'second', time: 8 },
      ],
      context
    )
  ).toEqual({ start: 1, end: 8, result: { start: 1, end: 8 } });
});

it('retains freeze extents, speed mapping and cut-only editing intervals', () => {
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const freeze = {
    id: 'freeze',
    kind: 'freeze' as const,
    start: 4,
    end: 4,
    duration: 2,
    frameTime: 4,
    frameDuration: 0.04,
    requestedStart: 4,
    requestedEnd: 4,
  };
  const context = {
    advanced,
    document: { ...document, edits: [freeze] },
    duration: 12,
    markers: [],
  };
  expect(reviewSelectionInterval([{ kind: 'edit', id: 'freeze' }], context)).toEqual({
    start: 4,
    end: 4,
    result: { start: 4, end: 6 },
  });
  expect(
    reviewSelectionInterval(
      [
        { kind: 'edit', id: 'freeze' },
        { kind: 'annotation', id: 'range' },
      ],
      context
    )
  ).toEqual({ start: 2, end: 6, result: { start: 2, end: 8 } });
  const speed = {
    id: 'speed',
    kind: 'speed' as const,
    start: 2,
    end: 6,
    requestedStart: 2,
    requestedEnd: 6,
    rate: 2 as const,
    audio: 'speed' as const,
  };
  expect(
    reviewSelectionInterval([{ kind: 'edit', id: 'speed' }], {
      ...context,
      document: { ...document, edits: [speed] },
    })
  ).toEqual({ start: 2, end: 6, result: { start: 2, end: 4 } });
  expect(
    reviewSelectionInterval([{ kind: 'edit', id: 'e' }], {
      ...context,
      document,
    })
  ).toEqual({ start: 1, end: 2 });
});

it('selects and seeks the exact transition interval inside a freeze', () => {
  const edits: ReviewDocument['edits'] = [
    {
      id: 'hold',
      kind: 'freeze',
      start: 4,
      end: 4,
      requestedStart: 4,
      requestedEnd: 4,
      duration: 3,
      frameTime: 3.98,
      frameDuration: 0.04,
    },
    {
      id: 'join',
      kind: 'transition',
      start: 4,
      end: 6,
      split: 5,
      requestedStart: 4,
      requestedEnd: 6,
      effect: { type: 'dissolve' },
      freezeStart: { freezeId: 'hold', offset: 0.25 },
    },
  ];
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const context = {
    document: { ...document, edits },
    advanced,
    duration: 12,
    markers: [],
    sourceTime: 4,
    resultTime: 4.1,
  };
  const selected = { kind: 'edit' as const, id: 'join' };
  expect(reviewSelectionInterval([selected], context)).toEqual({
    start: 4,
    end: 4,
    result: { start: 4.25, end: 6.25 },
  });
  expect(reviewSelectionSeekTarget(selected, context)).toEqual({ domain: 'result', time: 4.25 });
  expect(reviewSelectionSeekTarget(selected, { ...context, resultTime: 5 })).toBeNull();
});

it('keeps playhead inside a source style and seeks visible time including freeze offsets and cuts', () => {
  const edits: ReviewDocument['edits'] = [
    {
      id: 'hold',
      kind: 'freeze',
      start: 4,
      end: 4,
      requestedStart: 4,
      requestedEnd: 4,
      duration: 3,
      frameTime: 3.98,
      frameDuration: 0.04,
    },
    {
      id: 'cut-mid',
      kind: 'cut',
      start: 1,
      end: 2,
      requestedStart: 1,
      requestedEnd: 2,
    },
  ];
  const display = createReviewDisplayMap(12, edits);
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const freezeStyle = createQuickEditSourceStyle({
    id: 'style-freeze',
    placement: anchorReviewVisualDisplay({ start: 4.5, end: 6.5 }, display),
    appearance: advanced,
  })!;
  const hiddenStyle = createQuickEditSourceStyle({
    id: 'style-hidden',
    placement: anchorReviewVisualDisplay({ start: 1.1, end: 1.9 }, display),
    appearance: advanced,
  })!;
  advanced.sourceStyles = [freezeStyle, hiddenStyle];
  const doc = { ...document, edits };
  const selection: ReviewSelection = { kind: 'source-style', id: 'style-freeze' };
  const context = {
    document: doc,
    advanced,
    duration: 12,
    markers: [],
    sourceTime: 4,
    resultTime: 3.1,
  };
  expect(reviewSelectionExists(selection, doc, advanced)).toBe(true);
  expect(reviewSelectionExists({ kind: 'source-style', id: 'missing' }, doc, advanced)).toBe(false);
  expect(reviewSelectionSeekTarget(selection, context)).toEqual({ domain: 'result', time: 3.5 });
  expect(reviewSelectionSeekTarget(selection, { ...context, resultTime: 4.2 })).toBeNull();
  expect(reviewSelectionSeekTarget(selection, { ...context, resultTime: 5.5 })).toEqual({
    domain: 'result',
    time: 3.5,
  });
  expect(reviewSelectionInterval([selection], context)).toEqual({
    start: 4,
    end: 4,
    result: { start: 3.5, end: 5.5 },
  });
  expect(reviewSelectionSeekTarget({ kind: 'source-style', id: 'style-hidden' }, context)).toEqual({
    domain: 'source',
    time: 1.1,
  });
  expect(reviewSelectionSourceTime(selection, doc, advanced, 12, [])).toBe(4);
  advanced.ui.mode = 'basic';
  expect(reviewSelectionSourceTime(selection, doc, advanced, 12, [])).toBeNull();
});

it('seeks the selected outer Style from inside a peer with its own freeze span', () => {
  const edits: ReviewDocument['edits'] = [
    {
      id: 'hold',
      kind: 'freeze',
      start: 4,
      end: 4,
      requestedStart: 4,
      requestedEnd: 4,
      duration: 2,
      frameTime: 3.98,
      frameDuration: 0.04,
    },
  ];
  const display = createReviewDisplayMap(10, edits);
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const outer = createQuickEditSourceStyle({
    id: 'outer',
    placement: { start: 2, end: 6, visualAnchor: anchorReviewVisualSource({ start: 2, end: 6 }) },
    appearance: advanced,
  })!;
  const inner = createQuickEditSourceStyle({
    id: 'inner',
    placement: anchorReviewVisualDisplay({ start: 4.5, end: 5.5 }, display),
    appearance: advanced,
  })!;
  advanced.sourceStyles = [outer, inner];
  const doc = { ...document, edits };
  const baseContext = {
    document: doc,
    advanced,
    duration: 10,
    markers: [],
  };

  // Playhead inside inner frozen style [4.5, 5.5): selecting outer must seek to an actual outer-effective time.
  expect(
    reviewSelectionSeekTarget(
      { kind: 'source-style', id: 'outer' },
      { ...baseContext, sourceTime: 4, resultTime: 5 }
    )
  ).toEqual({ domain: 'result', time: 2 });

  // Playhead inside outer's active result slices (before inner, after inner, and in source footage) stays put.
  expect(
    reviewSelectionSeekTarget(
      { kind: 'source-style', id: 'outer' },
      { ...baseContext, sourceTime: 4, resultTime: 4.2 }
    )
  ).toBeNull();
  expect(
    reviewSelectionSeekTarget(
      { kind: 'source-style', id: 'outer' },
      { ...baseContext, sourceTime: 4, resultTime: 5.7 }
    )
  ).toBeNull();
  expect(
    reviewSelectionSeekTarget(
      { kind: 'source-style', id: 'outer' },
      { ...baseContext, sourceTime: 3, resultTime: 3 }
    )
  ).toBeNull();

  // Playhead inside inner keeps existing playhead when selecting inner.
  expect(
    reviewSelectionSeekTarget(
      { kind: 'source-style', id: 'inner' },
      { ...baseContext, sourceTime: 4, resultTime: 5 }
    )
  ).toBeNull();
});

it('seeks exact presented frame for Focus keys and CursorMotion points and does not seek cut-hidden keys', () => {
  const edits: ReviewDocument['edits'] = [
    {
      id: 'speed-2x',
      kind: 'speed',
      start: 0,
      end: 2,
      requestedStart: 0,
      requestedEnd: 2,
      rate: 2,
      audio: 'speed',
    },
    { id: 'cut-mid', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 },
  ];
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  advanced.zoom.regions = [
    {
      id: 'z-keyed',
      start: 0,
      end: 7,
      sourceAnchor: { start: 0, end: 10 },
      visualAnchor: anchorReviewVisualSource({ start: 0, end: 10 }),
      transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
      enter: { type: 'none', duration: 0 },
      exit: { type: 'none', duration: 0 },
      keys: [
        {
          id: 'k0',
          at: 0.1,
          family: 'zoom',
          transition: 'linear',
          transform: { scale: 1.5, centerX: 0.25, centerY: 0.25 },
        },
        {
          id: 'k-cut',
          at: 0.3,
          family: 'zoom',
          transition: 'ease-in-out',
          transform: { scale: 2.5, centerX: 0.5, centerY: 0.5 },
        },
        {
          id: 'k2',
          at: 0.7,
          family: 'zoom',
          transform: { scale: 3, centerX: 0.75, centerY: 0.75 },
        },
      ],
    },
  ];
  advanced.cursorMotions = [
    {
      id: 'cm-1',
      start: 0,
      end: 10,
      visualAnchor: anchorReviewVisualSource({ start: 0, end: 10 }),
      enabled: true,
      shape: 'arrow',
      size: 48,
      color: '#000000',
      outline: '#ffffff',
      shadow: true,
      easing: 'smooth',
      points: [
        { id: 'p0', at: 0, x: 0.1, y: 0.1, easing: 'linear' },
        { id: 'p1', at: 0.3, x: 0.5, y: 0.5, easing: 'hold' },
        { id: 'p2', at: 0.7, x: 0.8, y: 0.8, easing: 'smooth' },
        { id: 'p3', at: 1, x: 0.9, y: 0.9 },
      ],
    },
  ];
  const doc = { ...document, edits };
  const baseContext = {
    document: doc,
    advanced,
    duration: 20,
    markers: [],
    sourceTime: 1,
    resultTime: 0.5,
  };

  // Focus key k0 is at resultTime 0.5 (already there -> no seek);
  // k2 is at resultTime 4 (inside same pill -> seeks to 4).
  expect(
    reviewSelectionSeekTarget({ kind: 'zoom', id: 'z-keyed', keyId: 'k0' }, baseContext)
  ).toBeNull();
  expect(
    reviewSelectionSeekTarget({ kind: 'zoom', id: 'z-keyed', keyId: 'k2' }, baseContext)
  ).toEqual({
    domain: 'result',
    time: 4,
  });

  // Cut-hidden Focus key k-cut remains valid in selection without seeking to a neighbor frame.
  expect(
    reviewSelectionExists({ kind: 'zoom', id: 'z-keyed', keyId: 'k-cut' }, doc, advanced)
  ).toBe(true);
  expect(
    reviewSelectionSeekTarget({ kind: 'zoom', id: 'z-keyed', keyId: 'k-cut' }, baseContext)
  ).toBeNull();

  // CursorMotion point p2 seeks to exact resultTime 4; cut-hidden point p1 does not seek.
  expect(
    reviewSelectionSeekTarget({ kind: 'cursor-motion', id: 'cm-1', pointId: 'p2' }, baseContext)
  ).toEqual({ domain: 'result', time: 4 });
  expect(
    reviewSelectionSeekTarget({ kind: 'cursor-motion', id: 'cm-1', pointId: 'p1' }, baseContext)
  ).toBeNull();

  // Cloning Focus and CursorMotion remaps all key/point IDs uniquely and preserves time and easing.
  const cloneContent = {
    ...createQuickEditAdvancedContent(),
    zoom: advanced.zoom,
    cursorMotions: advanced.cursorMotions,
  };
  expect(loadQuickEditAdvancedContentState(cloneContent)).not.toBeNull();
  let seq = 0;
  const cloned = cloneReviewTimelineSelection({
    content: cloneContent,
    edits,
    selections: [
      { kind: 'zoom', id: 'z-keyed' },
      { kind: 'cursor-motion', id: 'cm-1' },
    ],
    duration: 20,
    id: () => `clone-${++seq}`,
  });
  expect(cloned).not.toBeNull();
  const clonedZoom = cloned!.content.zoom.regions.find((r) => r.id !== 'z-keyed')!;
  expect(clonedZoom.keys).toHaveLength(3);
  expect(clonedZoom.keys!.map((k) => k.id)).not.toEqual(['k0', 'k-cut', 'k2']);
  expect(new Set(clonedZoom.keys!.map((k) => k.id)).size).toBe(3);
  expect(clonedZoom.keys!.map((k) => k.at)).toEqual([0.1, 0.3, 0.7]);
  expect(clonedZoom.keys![0]!.transition).toBe('linear');
  expect(clonedZoom.keys![1]!.transition).toBe('ease-in-out');
  const clonedMotion = cloned!.content.cursorMotions!.find((m) => m.id !== 'cm-1')!;
  expect(clonedMotion.points).toHaveLength(4);
  expect(clonedMotion.points.map((p) => p.id)).not.toEqual(['p0', 'p1', 'p2', 'p3']);
  expect(new Set(clonedMotion.points.map((p) => p.id)).size).toBe(4);
  expect(clonedMotion.points.map((p) => p.at)).toEqual([0, 0.3, 0.7, 1]);
  expect(clonedMotion.points.map((p) => p.easing)).toEqual(['linear', 'hold', 'smooth', undefined]);
});

it('resolves anchored annotation text selection seek, source midpoint and clone across a Cut', async () => {
  const { createReviewAnnotationTextClip } =
    await import('../../features/video/review/annotation-effects/text-animation');
  const cut = {
    id: 'cut',
    kind: 'cut' as const,
    start: 2,
    end: 4,
    requestedStart: 2,
    requestedEnd: 4,
  };
  const textAfter = {
    ...createReviewAnnotationTextClip('text-after', 'After Cut', 6, 8, 0),
    visualAnchor: anchorReviewVisualSource({ start: 6, end: 8 }),
  };
  const textCovered = {
    ...createReviewAnnotationTextClip('text-covered', 'Covered', 2.5, 3.5, 1),
    visualAnchor: anchorReviewVisualSource({ start: 2.5, end: 3.5 }),
  };
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  advanced.annotationEffects = {
    enabled: true,
    instances: [],
    textClips: [textAfter, textCovered],
  };
  const doc: ReviewDocument = {
    edits: [cut],
    annotations: [],
    canvasComments: [],
    advancedContent: advanced,
  };
  // Visible slice of textAfter is result [4, 6] (source [6, 8]).
  expect(
    reviewSelectionSeekTarget(
      { kind: 'annotation-effect', id: 'text-after' },
      { document: doc, advanced, duration: 10, markers: [], sourceTime: 6.5, resultTime: 4.5 }
    )
  ).toBeNull();
  expect(
    reviewSelectionSeekTarget(
      { kind: 'annotation-effect', id: 'text-after' },
      { document: doc, advanced, duration: 10, markers: [], sourceTime: 1, resultTime: 1 }
    )
  ).toEqual({ domain: 'result', time: 4 });
  expect(
    reviewSelectionSourceTime({ kind: 'annotation-effect', id: 'text-after' }, doc, advanced, 10)
  ).toBe(7);

  // Wholly covered clip keeps its source midpoint and seeks to its source start.
  expect(
    reviewSelectionSourceTime({ kind: 'annotation-effect', id: 'text-covered' }, doc, advanced, 10)
  ).toBe(3);
  expect(
    reviewSelectionSeekTarget(
      { kind: 'annotation-effect', id: 'text-covered' },
      { document: doc, advanced, duration: 10, markers: [], sourceTime: 1, resultTime: 1 }
    )
  ).toEqual({ domain: 'source', time: 2.5 });

  // Cloning preserves visualAnchor and passes full advanced-content validation.
  const cloned = cloneReviewTimelineSelection({
    content: {
      ...createQuickEditAdvancedContent(),
      annotationEffects: advanced.annotationEffects,
    },
    edits: [cut],
    selections: [{ kind: 'annotation-effect', id: 'text-after' }],
    duration: 10,
    id: () => 'text-after-copy',
  });
  expect(cloned).not.toBeNull();
  const copy = cloned!.content.annotationEffects!.textClips!.find(
    (c) => c.id === 'text-after-copy'
  );
  expect(copy?.visualAnchor).toEqual(textAfter.visualAnchor);
  expect(loadQuickEditAdvancedContentState(cloned!.content)).not.toBeNull();
});

it('resolves unanchored legacy title selection seek and source midpoint across Cut and Speed', async () => {
  const { createReviewAnnotationTextClip } =
    await import('../../features/video/review/annotation-effects/text-animation');
  const edits: ReviewDocument['edits'] = [
    { id: 'cut', kind: 'cut', start: 1, end: 3, requestedStart: 1, requestedEnd: 3 },
    {
      id: 'speed-2x',
      kind: 'speed',
      start: 3,
      end: 7,
      requestedStart: 3,
      requestedEnd: 7,
      rate: 2,
      audio: 'speed',
    },
  ];
  // Result timeline: [0,1] keep, [1,3] from source [3,7] at 2x, [3,8] from source [7,12].
  const legacyVisible = createReviewAnnotationTextClip('legacy-title', 'Legacy', 2, 6, 0);
  const legacyPastEnd = createReviewAnnotationTextClip('legacy-past', 'Past End', 8, 10, 1);
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  advanced.annotationEffects = {
    enabled: true,
    instances: [],
    textClips: [legacyVisible, legacyPastEnd],
  };
  const doc: ReviewDocument = { ...document, edits, advancedContent: advanced };

  // Legacy title uses result-time [2, 6): sourceTime=5 is outside when resultTime=1.
  expect(
    reviewSelectionSeekTarget(
      { kind: 'annotation-effect', id: 'legacy-title' },
      { document: doc, advanced, duration: 12, markers: [], sourceTime: 5, resultTime: 1 }
    )
  ).toEqual({ domain: 'result', time: 2 });
  expect(
    reviewSelectionSeekTarget(
      { kind: 'annotation-effect', id: 'legacy-title' },
      { document: doc, advanced, duration: 12, markers: [], sourceTime: 9, resultTime: 4 }
    )
  ).toBeNull();
  // Result midpoint 4 projects to source 8 after the 2s cut and 2x speed segment.
  expect(
    reviewSelectionSourceTime({ kind: 'annotation-effect', id: 'legacy-title' }, doc, advanced, 12)
  ).toBe(8);
  expect(
    reviewSelectionSourceTime({ kind: 'annotation-effect', id: 'legacy-past' }, doc, advanced, 12)
  ).toBeNull();
});

it(
  'prioritizes shapeClips over textClips and instances for annotation-effect ' +
    'selection intervals and source clock',
  async () => {
    const { createReviewRectangle } =
      await import('../../features/video/review/annotation-effects/shape');
    const { createReviewAnnotationTextClip } =
      await import('../../features/video/review/annotation-effects/text-animation');
    const cut = {
      id: 'cut',
      kind: 'cut' as const,
      start: 1,
      end: 3,
      requestedStart: 1,
      requestedEnd: 3,
    };
    const sharedId = 'shared-effect';
    const shapeClip = {
      ...createReviewRectangle(4, 6, 0),
      id: sharedId,
      visualAnchor: anchorReviewVisualSource({ start: 4, end: 6 }),
    };
    const textClip = {
      ...createReviewAnnotationTextClip(sharedId, 'Lower Priority Text', 7, 9, 1),
      visualAnchor: anchorReviewVisualSource({ start: 7, end: 9 }),
    };
    const instance = {
      id: sharedId,
      snapshotId: 'effect:source',
      enabled: true,
      order: 2,
      start: 8,
      end: 10,
      attachment: 'content' as const,
      controls: {},
      transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
    };
    const unanchoredShape = {
      ...createReviewRectangle(2, 4, 3),
      id: 'shape-result',
    };
    const advanced = createQuickEditAdvancedState();
    advanced.ui.mode = 'advanced';
    advanced.annotationEffects = {
      enabled: true,
      shapeClips: [shapeClip, unanchoredShape],
      textClips: [textClip],
      instances: [instance],
    };
    const doc: ReviewDocument = { ...document, edits: [cut], advancedContent: advanced };
    const context = { document: doc, advanced, duration: 12, markers: [] };

    // Shape clip wins over textClip and instance with the same id: source [4, 6] -> result [2, 4].
    const sharedSelection: ReviewSelection = { kind: 'annotation-effect', id: sharedId };
    expect(reviewSelectionExists(sharedSelection, doc, advanced)).toBe(true);
    expect(reviewSelectionInterval([sharedSelection], context)).toEqual({
      start: 4,
      end: 6,
      result: { start: 2, end: 4 },
    });
    expect(
      reviewSelectionSeekTarget(sharedSelection, { ...context, sourceTime: 0, resultTime: 0 })
    ).toEqual({ domain: 'result', time: 2 });
    expect(reviewSelectionSourceTime(sharedSelection, doc, advanced, 12)).toBe(5);

    // Unanchored shape clip uses result clock [2, 4] -> source [4, 6], midpoint 5.
    const resultSelection: ReviewSelection = { kind: 'annotation-effect', id: 'shape-result' };
    expect(reviewSelectionExists(resultSelection, doc, advanced)).toBe(true);
    expect(reviewSelectionInterval([resultSelection], context)).toEqual({
      start: 4,
      end: 6,
      result: { start: 2, end: 4 },
    });
    expect(reviewSelectionSourceTime(resultSelection, doc, advanced, 12)).toBe(5);

    // Missing annotation-effect id returns false / null everywhere.
    const missingSelection: ReviewSelection = { kind: 'annotation-effect', id: 'no-such-effect' };
    expect(reviewSelectionExists(missingSelection, doc, advanced)).toBe(false);
    expect(reviewSelectionInterval([missingSelection], context)).toBeNull();
    expect(
      reviewSelectionSeekTarget(missingSelection, { ...context, sourceTime: 0, resultTime: 0 })
    ).toBeNull();
    expect(reviewSelectionSourceTime(missingSelection, doc, advanced, 12)).toBeNull();
  }
);

it('resolves missing, anchored, result-time and source-time graphic annotation selection across a Cut', () => {
  const edits: ReviewDocument['edits'] = [
    { id: 'cut', kind: 'cut', start: 2, end: 5, requestedStart: 2, requestedEnd: 5 },
  ];
  const baseInstance = {
    snapshotId: 'effect:source',
    enabled: true,
    order: 0,
    controls: {},
    attachment: 'content' as const,
    transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
  };
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  advanced.annotationEffects = {
    enabled: true,
    instances: [
      {
        ...baseInstance,
        id: 'graphic-anchored',
        start: 6,
        end: 8,
        visualAnchor: anchorReviewVisualSource({ start: 6, end: 8 }),
      },
      {
        ...baseInstance,
        id: 'graphic-result',
        order: 1,
        start: 3,
        end: 5,
        timeDomain: 'result',
      },
      {
        ...baseInstance,
        id: 'graphic-source',
        order: 2,
        start: 6,
        end: 8,
      },
    ],
  };
  // Cut [2, 5] shifts source [6, 8] to result [3, 5].
  const doc: ReviewDocument = { ...document, edits, advancedContent: advanced };
  const baseContext = { document: doc, advanced, duration: 12, markers: [] };

  // Missing instance returns null for both seek and source-time lookup.
  expect(
    reviewSelectionSeekTarget(
      { kind: 'annotation-effect', id: 'graphic-missing' },
      { ...baseContext, sourceTime: 1, resultTime: 1 }
    )
  ).toBeNull();
  expect(
    reviewSelectionSourceTime(
      { kind: 'annotation-effect', id: 'graphic-missing' },
      doc,
      advanced,
      12
    )
  ).toBeNull();

  // Anchored graphic seeks projected result [3, 5) and reports source anchor midpoint 7.
  expect(
    reviewSelectionSeekTarget(
      { kind: 'annotation-effect', id: 'graphic-anchored' },
      { ...baseContext, sourceTime: 6.5, resultTime: 1 }
    )
  ).toEqual({ domain: 'result', time: 3 });
  expect(
    reviewSelectionSeekTarget(
      { kind: 'annotation-effect', id: 'graphic-anchored' },
      { ...baseContext, sourceTime: 1, resultTime: 4 }
    )
  ).toBeNull();
  expect(
    reviewSelectionSourceTime(
      { kind: 'annotation-effect', id: 'graphic-anchored' },
      doc,
      advanced,
      12
    )
  ).toBe(7);

  // Explicit result-time graphic [3, 5) seeks in result time and projects endpoints to source 7.
  expect(
    reviewSelectionSeekTarget(
      { kind: 'annotation-effect', id: 'graphic-result' },
      { ...baseContext, sourceTime: 4, resultTime: 1 }
    )
  ).toEqual({ domain: 'result', time: 3 });
  expect(
    reviewSelectionSeekTarget(
      { kind: 'annotation-effect', id: 'graphic-result' },
      { ...baseContext, sourceTime: 7, resultTime: 4 }
    )
  ).toBeNull();
  expect(
    reviewSelectionSourceTime(
      { kind: 'annotation-effect', id: 'graphic-result' },
      doc,
      advanced,
      12
    )
  ).toBe(7);

  // Source-time graphic [6, 8) seeks in source time and reports raw source midpoint 7.
  expect(
    reviewSelectionSeekTarget(
      { kind: 'annotation-effect', id: 'graphic-source' },
      { ...baseContext, sourceTime: 4, resultTime: 7 }
    )
  ).toEqual({ domain: 'source', time: 6 });
  expect(
    reviewSelectionSeekTarget(
      { kind: 'annotation-effect', id: 'graphic-source' },
      { ...baseContext, sourceTime: 7, resultTime: 4 }
    )
  ).toBeNull();
  expect(
    reviewSelectionSourceTime(
      { kind: 'annotation-effect', id: 'graphic-source' },
      doc,
      advanced,
      12
    )
  ).toBe(7);
});

it('resolves anchored music source midpoint and projected seek target across a Cut', () => {
  const cut = {
    id: 'cut',
    kind: 'cut' as const,
    start: 2,
    end: 5,
    requestedStart: 2,
    requestedEnd: 5,
  };
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  advanced.ui.tracks.audio = true;
  advanced.audio.voiceoverSegments = buildReviewTimeMap(12, [cut]);
  advanced.audio.music = [
    {
      id: 'music-across',
      assetId: 'asset-across',
      timelineStart: 4.2,
      sourceOffset: 0,
      duration: 2,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
      sourceAnchor: [{ start: 4.2, end: 6.2, offset: 0, duration: 2 }],
    },
    {
      id: 'music-inside',
      assetId: 'asset-inside',
      timelineStart: 2.5,
      sourceOffset: 0,
      duration: 1.2,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
      sourceAnchor: [{ start: 2.5, end: 3.7, offset: 0, duration: 1.2 }],
    },
  ];
  const doc: ReviewDocument = { ...document, edits: [cut], advancedContent: advanced };
  expect(
    reviewSelectionSourceTime(
      { kind: 'audio', lane: 'music', id: 'music-across' },
      doc,
      advanced,
      12
    )
  ).toBeCloseTo(5.2, 5);
  expect(
    reviewSelectionSourceTime(
      { kind: 'audio', lane: 'music', id: 'music-inside' },
      doc,
      advanced,
      12
    )
  ).toBeCloseTo(3.1, 5);
  expect(
    reviewSelectionSeekTarget(
      { kind: 'audio', lane: 'music', id: 'music-across' },
      { document: doc, advanced, duration: 12, markers: [], sourceTime: 0, resultTime: 0 }
    )
  ).toEqual({ domain: 'result', time: 2 });
});

it('projects a result-clock voiceover clip through the timeline map even when voiceoverSegments exists', () => {
  const cut = {
    id: 'cut',
    kind: 'cut' as const,
    start: 2,
    end: 5,
    requestedStart: 2,
    requestedEnd: 5,
  };
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  advanced.ui.tracks.audio = true;
  advanced.audio.voiceoverSegments = buildReviewTimeMap(12, [cut]);
  advanced.audio.voiceover = [
    {
      id: 'voice-result',
      assetId: 'asset-r',
      timelineStart: 3,
      sourceOffset: 0,
      duration: 2,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
      timeDomain: 'result',
    },
  ];
  const doc: ReviewDocument = { ...document, edits: [cut], advancedContent: advanced };
  // Result [3, 5] after Cut [2, 5] maps to source [6, 8], midpoint 7 (not raw result midpoint 4).
  expect(
    reviewSelectionSourceTime(
      { kind: 'audio', lane: 'voiceover', id: 'voice-result' },
      doc,
      advanced,
      12
    )
  ).toBeCloseTo(7, 5);
});

it('resolves anchored telemetry selection intervals and source times for retained and cut presses', async () => {
  const { resolveReviewInteractions } =
    await import('../../features/video/review/interaction-timeline');
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  advanced.ui.tracks.actions = true;
  advanced.ui.tracks.keyboard = true;
  const cut = {
    id: 'cut',
    kind: 'cut' as const,
    start: 2,
    end: 5,
    requestedStart: 2,
    requestedEnd: 5,
  };
  advanced.interactionTimeline = {
    presses: [
      {
        timeDomain: 'result',
        visualAnchor: [{ start: 2.4, end: 2.6, offset: 0, rate: 1 }],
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
      {
        timeDomain: 'result',
        visualAnchor: [{ start: 8.2, end: 9.0, offset: 0, rate: 1 }],
        id: 'k-after',
        family: 'keyboard',
        start: 8.2,
        end: 9.0,
        label: 'Cmd+P',
        keys: ['Meta', 'P'],
        button: 0,
        x: 0.5,
        y: 0.5,
      },
    ],
    overrides: [],
  };
  const markers = resolveReviewInteractions([], advanced.interactionTimeline);
  const doc: ReviewDocument = { ...document, edits: [cut], advancedContent: advanced };
  const segments = buildReviewTimeMap(12, [cut]);
  // Cut-covered item resolves to its source position.
  expect(
    reviewSelectionSeekTarget(
      { kind: 'telemetry', ref: { kind: 'action', id: 'k-inside' } },
      { document: doc, advanced, duration: 12, markers, sourceTime: 0, resultTime: 0, segments }
    )
  ).toEqual({ domain: 'source', time: 2.4 });
  expect(
    reviewSelectionSourceTime(
      { kind: 'telemetry', ref: { kind: 'action', id: 'k-inside' } },
      doc,
      advanced,
      12,
      markers
    )
  ).toBeCloseTo(2.5, 5);
  // Retained item after Cut resolves to projected result time 5.2 and source midpoint 8.6.
  const afterSeek = reviewSelectionSeekTarget(
    { kind: 'telemetry', ref: { kind: 'action', id: 'k-after' } },
    { document: doc, advanced, duration: 12, markers, sourceTime: 0, resultTime: 0, segments }
  );
  expect(afterSeek?.domain).toBe('result');
  expect(afterSeek?.time).toBeCloseTo(5.2, 5);
  expect(
    reviewSelectionSourceTime(
      { kind: 'telemetry', ref: { kind: 'action', id: 'k-after' } },
      doc,
      advanced,
      12,
      markers
    )
  ).toBeCloseTo(8.6, 5);

  // Removing the last Speed/Freeze edit (edits = []) still resolves source coordinates from visualAnchor.
  const speedRemovedTimeline = {
    presses: [
      {
        timeDomain: 'result' as const,
        visualAnchor: [{ start: 8, end: 8.4, offset: 0, rate: 2 }],
        id: 'k-speed-removed',
        family: 'keyboard' as const,
        start: 4,
        end: 4.2,
        label: 'Cmd+S',
        keys: ['Meta', 'S'],
        button: 0,
        x: 0.5,
        y: 0.5,
      },
    ],
    overrides: [],
  };
  const speedRemovedAdvanced = { ...advanced, interactionTimeline: speedRemovedTimeline };
  const speedRemovedMarkers = resolveReviewInteractions([], speedRemovedTimeline);
  const identityDoc: ReviewDocument = {
    ...document,
    edits: [],
    advancedContent: speedRemovedAdvanced,
  };
  const identitySegments = buildReviewTimeMap(12, []);
  expect(
    reviewSelectionSourceTime(
      { kind: 'telemetry', ref: { kind: 'action', id: 'k-speed-removed' } },
      identityDoc,
      speedRemovedAdvanced,
      12,
      speedRemovedMarkers
    )
  ).toBeCloseTo(8.2, 5);
  expect(
    reviewSelectionSeekTarget(
      { kind: 'telemetry', ref: { kind: 'action', id: 'k-speed-removed' } },
      {
        document: identityDoc,
        advanced: speedRemovedAdvanced,
        duration: 12,
        markers: speedRemovedMarkers,
        sourceTime: 0,
        resultTime: 0,
        segments: identitySegments,
      }
    )
  ).toEqual({ domain: 'result', time: 8 });
});

describe('F4 selection seek intent (timeline pointer vs inspector list vs default)', () => {
  it('seeks to exact timeline pointer before/inside/after Freeze, Speed, and Cut without mutating state', () => {
    const edits: ReviewDocument['edits'] = [
      {
        id: 'cut-mid',
        kind: 'cut',
        start: 2,
        end: 3,
        requestedStart: 2,
        requestedEnd: 3,
      },
      {
        id: 'hold',
        kind: 'freeze',
        start: 5,
        end: 5,
        requestedStart: 5,
        requestedEnd: 5,
        duration: 3,
        frameTime: 4.98,
        frameDuration: 0.04,
      },
      {
        id: 'speed-after',
        kind: 'speed',
        start: 7,
        end: 11,
        requestedStart: 7,
        requestedEnd: 11,
        rate: 2,
        audio: 'speed',
      },
    ];
    const display = createReviewDisplayMap(12, edits);
    const segments = buildReviewTimeMap(12, edits);
    const advanced = createQuickEditAdvancedState();
    advanced.ui.mode = 'advanced';
    const freezeStyle = createQuickEditSourceStyle({
      id: 'style-span',
      placement: anchorReviewVisualDisplay(
        { start: display.sourceToDisplay(1), end: display.sourceToDisplay(9) },
        display
      ),
      appearance: advanced,
    })!;
    advanced.sourceStyles = [freezeStyle];
    advanced.webcam = createQuickEditWebcam(
      'camera',
      { width: 640, height: 480 },
      { width: 1280, height: 720 }
    );
    advanced.webcam.positions = [
      {
        id: 'cam-pos-1',
        time: 1.5,
        placement: advanced.webcam.placement,
        transition: { type: 'none', duration: 0 },
      },
      {
        id: 'cam-pos-2',
        time: 8,
        placement: advanced.webcam.placement,
        transition: { type: 'none', duration: 0 },
      },
    ];
    const doc: ReviewDocument = { ...document, edits };
    const before = structuredClone({ doc, advanced });

    // Freeze hold occupies display [5, 8) and result [4, 7).
    const freezeHold = display.parts.find((part) => part.segment.freezeId === 'hold')!;
    const insideFreezeDisplay = freezeHold.start + 1.5;
    expect(
      reviewSelectionSeekTarget(
        { kind: 'edit', id: 'hold' },
        {
          document: doc,
          advanced,
          duration: 12,
          markers: [],
          sourceTime: 0,
          resultTime: 0,
          segments,
        },
        { kind: 'timeline-pointer', displayTime: insideFreezeDisplay }
      )
    ).toEqual({ domain: 'result', time: display.displayToResult(insideFreezeDisplay) });

    // Inside freeze hold already: repeated timeline-pointer clicks still seek to the clicked display time.
    const secondFreezeDisplay = freezeHold.start + 0.3;
    expect(
      reviewSelectionSeekTarget(
        { kind: 'edit', id: 'hold' },
        {
          document: doc,
          advanced,
          duration: 12,
          markers: [],
          sourceTime: 5,
          resultTime: freezeHold.segment.resultStart + 1,
          segments,
        },
        { kind: 'timeline-pointer', displayTime: insideFreezeDisplay }
      )
    ).toEqual({ domain: 'result', time: display.displayToResult(insideFreezeDisplay) });
    expect(
      reviewSelectionSeekTarget(
        { kind: 'edit', id: 'hold' },
        {
          document: doc,
          advanced,
          duration: 12,
          markers: [],
          sourceTime: 5,
          resultTime: display.displayToResult(insideFreezeDisplay),
          segments,
        },
        { kind: 'timeline-pointer', displayTime: secondFreezeDisplay }
      )
    ).toEqual({ domain: 'result', time: display.displayToResult(secondFreezeDisplay) });

    // After Freeze (Speed edit [7, 11] in source): timeline-pointer projects display -> source.
    const afterFreezeDisplay = display.sourceToDisplay(9);
    expect(
      reviewSelectionSeekTarget(
        { kind: 'edit', id: 'speed-after' },
        {
          document: doc,
          advanced,
          duration: 12,
          markers: [],
          sourceTime: 0,
          resultTime: 0,
          segments,
        },
        { kind: 'timeline-pointer', displayTime: afterFreezeDisplay }
      )
    ).toEqual({ domain: 'source', time: 9 });

    // Before Freeze (style spanning across cut + freeze): timeline-pointer hits exact before-freeze result time.
    const beforeFreezeDisplay = display.sourceToDisplay(1.5);
    expect(
      reviewSelectionSeekTarget(
        { kind: 'source-style', id: 'style-span' },
        {
          document: doc,
          advanced,
          duration: 12,
          markers: [],
          sourceTime: 0,
          resultTime: 0,
          segments,
        },
        { kind: 'timeline-pointer', displayTime: beforeFreezeDisplay }
      )
    ).toEqual({ domain: 'result', time: display.displayToResult(beforeFreezeDisplay) });

    // Clicking on cut-covered sub-span clamps to nearest retained slice boundary.
    const cutDisplay = display.sourceToDisplay(2.5);
    const clamped = reviewSelectionSeekTarget(
      { kind: 'source-style', id: 'style-span' },
      {
        document: doc,
        advanced,
        duration: 12,
        markers: [],
        sourceTime: 0,
        resultTime: 0,
        segments,
      },
      { kind: 'timeline-pointer', displayTime: cutDisplay }
    );
    expect(clamped?.domain).toBe('result');
    expect(clamped?.time).toBeCloseTo(2, 5);

    // Webcam position marker always seeks to exact item.time even inside its hold span.
    expect(
      reviewSelectionSeekTarget(
        { kind: 'webcam-position', id: 'cam-pos-1' },
        {
          document: doc,
          advanced,
          duration: 12,
          markers: [],
          sourceTime: 4,
          resultTime: 4,
          segments,
        },
        { kind: 'timeline-pointer', displayTime: display.sourceToDisplay(1.5) }
      )
    ).toEqual({ domain: 'result', time: 1.5 });

    expect({ doc, advanced }).toEqual(before);
  });

  it('preserves playhead on inspector-list and seeks clicked position on repeated timeline clicks', () => {
    const edits: ReviewDocument['edits'] = [
      { id: 'cut-mid', kind: 'cut', start: 3, end: 5, requestedStart: 3, requestedEnd: 5 },
    ];
    const segments = buildReviewTimeMap(12, edits);
    const advanced = createQuickEditAdvancedState();
    advanced.ui.mode = 'advanced';
    // Cut [3, 5] collapses contiguous source ranges; use visualAnchor for disjoint slices.
    advanced.annotationEffects = {
      enabled: true,
      instances: [
        {
          id: 'hidden-effect',
          snapshotId: 'snap',
          enabled: true,
          order: 0,
          start: 3.2,
          end: 4.8,
          visualAnchor: anchorReviewVisualSource({ start: 3.2, end: 4.8 }),
          attachment: 'content',
          controls: {},
          transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
        },
      ],
    };
    advanced.zoom.regions = [
      {
        id: 'hidden-zoom',
        start: 3.2,
        end: 4.8,
        sourceAnchor: { start: 3.2, end: 4.8 },
        transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
        enter: { type: 'none', duration: 0 },
        exit: { type: 'none', duration: 0 },
        keys: [
          {
            id: 'hidden-key',
            family: 'zoom',
            at: 0.5,
            transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
          },
        ],
      },
    ];
    advanced.cursorMotions = [
      {
        id: 'hidden-motion',
        start: 3.2,
        end: 4.8,
        visualAnchor: anchorReviewVisualSource({ start: 3.2, end: 4.8 }),
        enabled: true,
        shape: 'arrow',
        size: 24,
        color: '#000000',
        outline: '#ffffff',
        shadow: false,
        easing: 'linear',
        points: [{ id: 'hidden-pt', at: 0.5, x: 0.5, y: 0.5 }],
      },
    ];
    const doc: ReviewDocument = {
      ...document,
      edits,
      annotations: [
        { id: 'range-note', text: 'Range', anchor: { kind: 'range', start: 6, end: 10 } },
        { id: 'point-note', text: 'Point', anchor: { kind: 'point', time: 7 } },
      ],
    };
    const ctx = {
      document: doc,
      advanced,
      duration: 12,
      markers: [],
      sourceTime: 6.5,
      resultTime: 4.5,
      segments,
    };

    // Inspector list preserves playhead for both intervals and point items.
    expect(
      reviewSelectionSeekTarget({ kind: 'annotation', id: 'range-note' }, ctx, {
        kind: 'inspector-list',
      })
    ).toBeNull();
    expect(
      reviewSelectionSeekTarget({ kind: 'annotation', id: 'point-note' }, ctx, {
        kind: 'inspector-list',
      })
    ).toBeNull();
    // Default intent keeps its existing inside-range preservation behavior.
    expect(reviewSelectionSeekTarget({ kind: 'annotation', id: 'range-note' }, ctx)).toBeNull();

    // Repeated timeline-pointer clicks inside the same interval seek to each clicked position.
    expect(
      reviewSelectionSeekTarget({ kind: 'annotation', id: 'range-note' }, ctx, {
        kind: 'timeline-pointer',
        displayTime: 7.2,
      })
    ).toEqual({ domain: 'source', time: 7.2 });
    expect(
      reviewSelectionSeekTarget(
        { kind: 'annotation', id: 'range-note' },
        { ...ctx, sourceTime: 7.2, resultTime: 5.2 },
        { kind: 'timeline-pointer', displayTime: 8.8 }
      )
    ).toEqual({ domain: 'source', time: 8.8 });

    // Timeline-pointer click on a point marker seeks to its own authored time.
    expect(
      reviewSelectionSeekTarget({ kind: 'annotation', id: 'point-note' }, ctx, {
        kind: 'timeline-pointer',
        displayTime: 7.3,
      })
    ).toEqual({ domain: 'source', time: 7 });

    // Cut-covered items also preserve playhead on inspector-list.
    expect(
      reviewSelectionSeekTarget({ kind: 'annotation-effect', id: 'hidden-effect' }, ctx, {
        kind: 'inspector-list',
      })
    ).toBeNull();
    expect(
      reviewSelectionSeekTarget({ kind: 'zoom', id: 'hidden-zoom' }, ctx, {
        kind: 'inspector-list',
      })
    ).toBeNull();
    expect(
      reviewSelectionSeekTarget({ kind: 'cursor-motion', id: 'hidden-motion' }, ctx, {
        kind: 'inspector-list',
      })
    ).toBeNull();

    // Cut-hidden zoom.keyId and cursor-motion.pointId still return null.
    expect(
      reviewSelectionSeekTarget({ kind: 'zoom', id: 'hidden-zoom', keyId: 'hidden-key' }, ctx, {
        kind: 'inspector-list',
      })
    ).toBeNull();
    expect(
      reviewSelectionSeekTarget(
        { kind: 'cursor-motion', id: 'hidden-motion', pointId: 'hidden-pt' },
        ctx,
        { kind: 'inspector-list' }
      )
    ).toBeNull();
  });
});
