import { sequenceFixture } from './montage/test-support';
import { editSequence } from './montage/commands';
import { planSequenceEdit } from './montage/history';
import { projectReviewFocus } from './focus-edits';
import {
  projectReviewAnnotationEffect,
  sampleReviewAnnotationEffect,
} from './annotation-effects/timing';
import { projectReviewCursorMotions, projectReviewWebcam } from './timeline-placement';
import {
  createQuickEditWebcam,
  quickEditWebcamFrameAt,
  quickEditWebcamPlacementAt,
} from './advanced/webcam';
import { evaluateCursorMotion } from '../project/cursor-motion';
import { createQuickEditZoomRegion } from './advanced/zoom';
import { createQuickEditWatermark } from '../project/scene/watermark';
import { reviewAdvancedContentBaseline } from './document';
import { projectReviewVoiceover } from './voiceover-edits';
import { buildReviewTimeMap, createReviewDisplayMap, sourceToReviewResult } from './timeline';
import { anchorReviewVisualDisplay, resolveReviewVisualAnchorTime } from './visual-anchor';
import {
  createQuickEditSourceStyle,
  projectQuickEditSourceStyles,
  resolveQuickEditSourceStyleSliceAtTime,
} from './advanced/source-style';
import { describe, expect, it, vi } from 'vitest';
import {
  applyReviewOperation,
  CANONICAL_REVIEW_EDIT_FLAGS,
  createReviewAdvancedContentOperation,
  equalAdvancedContentValue,
  replayReviewHistory,
  ReviewHistoryError,
} from './document';
import { createQuickEditAdvancedContent } from './advanced/defaults';
import type { QuickEditAdvancedContent } from './advanced/types';
import { createCanvasComment } from './comments';
import { parseReviewDocumentBaseline, parseReviewOperation } from './validation';
import { SpeedRamp, speedRamp } from './speed-ramp';
import { readSpeedRamps } from './speed-ramp-storage';
import { createReviewPrivacy } from './annotation-effects/shape';
import type { ReviewAnnotation, ReviewDocument, ReviewOperation, ReviewSource } from './types';

const source: ReviewSource = {
  duration: 12,
  width: 640,
  height: 360,
  mimeType: 'video/mp4',
  size: 1000,
};

it('retimes every authored lane with freeze resize and deletion while retaining immutable source data', async () => {
  const { createQuickEditWebcam } = await import('./advanced/webcam');
  const { createQuickEditAudioClip } = await import('./advanced/audio');
  const content = createQuickEditAdvancedContent();
  const effect = {
    id: 'crossing',
    snapshotId: `effect:${'a'.repeat(64)}`,
    enabled: true,
    start: 3,
    end: 8,
    timeDomain: 'result' as const,
    attachment: 'content' as const,
    transform: { x: 0, y: 0, width: 0.5, height: 0.5, rotation: 0 },
    controls: {},
    order: 0,
  };
  const { timeDomain: _effectClock, ...sourceEffect } = effect;
  content.annotationEffects = {
    enabled: true,
    instances: [
      effect,
      { ...effect, id: 'inside', start: 4.25, end: 4.75 },
      { ...sourceEffect, id: 'source' },
    ],
  };
  const motion = {
    id: 'crossing',
    start: 3,
    end: 8,
    timeDomain: 'result' as const,
    enabled: true,
    shape: 'arrow' as const,
    size: 48,
    color: '#000000',
    outline: '#ffffff',
    shadow: false,
    easing: 'linear' as const,
    points: [
      { id: 'a', at: 0, x: 0, y: 0 },
      { id: 'b', at: 1, x: 1, y: 1 },
    ],
  };
  const { timeDomain: _clock, ...sourceMotion } = motion;
  content.cursorMotions = [
    motion,
    { ...motion, id: 'inside', start: 4.25, end: 4.75 },
    { ...sourceMotion, id: 'source' },
  ];
  const camera = createQuickEditWebcam('camera', { width: 160, height: 90 }, source);
  content.webcam = {
    ...camera,
    timeDomain: 'result',
    hiddenRanges: [
      { id: 'crossing', start: 3, end: 8 },
      { id: 'inside', start: 4.25, end: 4.75 },
    ],
    positions: [
      {
        id: 'inside',
        time: 4.5,
        placement: camera.placement,
        transition: { type: 'none', duration: 0 },
      },
      {
        id: 'after',
        time: 8,
        placement: camera.placement,
        transition: { type: 'ease-in-out', duration: 1 },
      },
    ],
  };
  const press = {
    id: 'after',
    family: 'mouse' as const,
    start: 8,
    end: 8.25,
    timeDomain: 'result' as const,
    button: 0,
    x: 0.5,
    y: 0.5,
    label: 'Click',
  };
  const { timeDomain: _pressClock, ...sourcePress } = press;
  content.interactionTimeline = {
    presses: [
      press,
      { ...press, id: 'inside', start: 4.5, end: 4.75 },
      { ...sourcePress, id: 'source' },
    ],
    overrides: [
      {
        ref: { kind: 'action', id: 'recorded' },
        start: 8,
        end: 8.5,
        enabled: true,
        timeDomain: 'result',
      },
    ],
  };
  const audio = createQuickEditAudioClip({
    id: 'audio',
    assetId: 'asset',
    timelineStart: 8,
    duration: 2,
    endMax: 14,
  });
  content.audio.music = [{ ...audio, timeDomain: 'result' }];
  content.audio.voiceover = [{ ...audio, id: 'voice', timeDomain: 'result' }];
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
  const original = {
    annotations: [],
    canvasComments: [],
    edits: [freeze],
    advancedContent: content,
  };
  const snapshot = structuredClone(original);
  const resized = applyReviewOperation(
    original,
    { id: 'resize', at: 1, target: 'edit', before: freeze, after: { ...freeze, duration: 3 } },
    source
  );
  expect(resized.advancedContent.annotationEffects?.instances[0]).toMatchObject({
    start: 3,
    end: 9,
  });
  expect(resized.advancedContent.cursorMotions?.[0]).toMatchObject({ start: 3, end: 9 });
  expect(resized.advancedContent.webcam?.positions).toMatchObject([
    { id: 'inside', time: 4.5, transition: { duration: 0 } },
    { id: 'after', time: 9, transition: { duration: 1 } },
  ]);
  expect(resized.advancedContent.interactionTimeline?.presses).toMatchObject([
    { id: 'after', start: 9, end: 9.25 },
    { id: 'inside', start: 4.5 },
    { id: 'source', start: 8 },
  ]);
  expect(resized.advancedContent.interactionTimeline?.overrides[0]).toMatchObject({
    start: 9,
    end: 9.5,
  });
  expect(resized.advancedContent.audio.music[0]).toMatchObject({ timelineStart: 9, duration: 2 });
  expect(resized.advancedContent.audio.voiceover[0]).toMatchObject({
    timelineStart: 9,
    duration: 2,
  });
  const deleted = applyReviewOperation(
    original,
    { id: 'remove', at: 1, target: 'edit', before: freeze, after: null },
    source
  );
  expect(deleted.advancedContent.annotationEffects?.instances.map((item) => item.id)).toEqual([
    'crossing',
    'source',
  ]);
  expect(deleted.advancedContent.cursorMotions?.map((item) => item.id)).toEqual([
    'crossing',
    'source',
  ]);
  expect(deleted.advancedContent.webcam?.hiddenRanges).toEqual([
    { id: 'crossing', start: 3, end: 6 },
  ]);
  expect(deleted.advancedContent.webcam?.positions).toMatchObject([{ id: 'after', time: 6 }]);
  expect(deleted.advancedContent.interactionTimeline?.presses.map((item) => item.id)).toEqual([
    'after',
    'source',
  ]);
  expect(deleted.advancedContent.audio.music[0]).toMatchObject({ timelineStart: 6, duration: 2 });
  expect(original).toEqual(snapshot);
});
const annotation: ReviewAnnotation = {
  id: 'a',
  text: 'Check this',
  anchor: { kind: 'point', time: 3 },
  region: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
};
const added: ReviewOperation = {
  id: 'op1',
  at: 1,
  target: 'annotation',
  before: null,
  after: annotation,
};

it('preserves authored cursor keys and handles in the accepted baseline and every replay cursor', () => {
  const content = createQuickEditAdvancedContent();
  content.cursorFocusPath = {
    version: 1,
    mode: 'follow',
    gapPolicy: 'hold',
    smoothing: 0.5,
    sensitivity: 0.5,
    segments: [
      {
        id: 'segment',
        binding: { kind: 'project' },
        start: 1,
        end: 8,
        keys: [
          {
            id: 'manual-key',
            time: 3,
            x: 0.2,
            y: 0.3,
            anchor: 'manual',
            interpolation: 'smooth',
            outgoing: { x: 0.4, y: 0.5 },
          },
        ],
      },
    ],
  };
  content.zoom.regions = [
    {
      ...createQuickEditZoomRegion({ id: 'local-camera', at: 1, duration: 2, endMax: 12 }),
      followCursor: true,
    },
  ];
  const frozen = structuredClone(content);
  const baseline = reviewAdvancedContentBaseline(content);
  expect(baseline.cursorFocusPath).toEqual(content.cursorFocusPath);
  const after = structuredClone(content);
  after.cursorFocusPath!.segments[0]!.keys[0]!.x = 0.8;
  after.zoom.regions[0]!.followCursor = false;
  const operation = createReviewAdvancedContentOperation({
    id: 'path-edit',
    at: 1,
    before: baseline,
    after,
  });
  expect(operation).not.toBeNull();
  expect(
    replayReviewHistory([operation!], 0, source, baseline).advancedContent.cursorFocusPath
  ).toEqual(content.cursorFocusPath);
  expect(
    replayReviewHistory([operation!], 1, source, baseline).advancedContent.cursorFocusPath
  ).toEqual(after.cursorFocusPath);
  expect(
    replayReviewHistory([operation!], 0, source, baseline).advancedContent.zoom.regions[0]
      ?.followCursor
  ).toBe(true);
  expect(
    replayReviewHistory([operation!], 1, source, baseline).advancedContent.zoom.regions[0]
      ?.followCursor
  ).toBe(false);
  expect(content).toEqual(frozen);
});

it.each(['advancedContent', 'annotation', 'canvasComment', 'edit'] as const)(
  'does not repeatedly serialize the before-value while applying a %s operation',
  (target) => {
    const document = replayReviewHistory([], 0, source);
    let operation: ReviewOperation;
    if (target === 'advancedContent') {
      const before = createQuickEditAdvancedContent();
      const after = {
        ...before,
        audio: { ...before.audio, original: { ...before.audio.original, muted: true } },
      };
      document.advancedContent = structuredClone(before);
      operation = { id: 'change', at: 1, target, before, after };
    } else if (target === 'annotation') {
      document.annotations = [structuredClone(annotation)];
      operation = { ...added, before: annotation, after: { ...annotation, text: 'Changed' } };
    } else if (target === 'canvasComment') {
      const before = createCanvasComment({ id: 'comment', at: 2 });
      document.canvasComments = [structuredClone(before)];
      operation = { id: 'change', at: 1, target, before, after: { ...before, text: 'Changed' } };
    } else {
      const before = {
        id: 'cut',
        kind: 'cut' as const,
        start: 2,
        end: 3,
        requestedStart: 2,
        requestedEnd: 3,
      };
      document.edits = [structuredClone(before)];
      operation = {
        id: 'change',
        at: 1,
        target,
        before,
        after: { ...before, end: 4, requestedEnd: 4 },
      };
    }
    const stringify = vi.spyOn(JSON, 'stringify');
    try {
      applyReviewOperation(document, operation, source);
      if (target === 'advancedContent') expect(stringify).not.toHaveBeenCalled();
      else {
        expect(stringify.mock.calls.filter(([value]) => value === operation.before)).toHaveLength(
          1
        );
        expect(stringify).toHaveBeenCalledTimes(3);
      }
    } finally {
      stringify.mockRestore();
    }
  }
);

describe('video review history', () => {
  it('replays canvas comment operations like other targets at every cursor', () => {
    const comment = createCanvasComment({ id: 'c1', at: 2 });
    const edited = { ...comment, text: 'Now with text' };
    const history: ReviewOperation[] = [
      { id: 'op1', at: 1, target: 'canvasComment', before: null, after: comment },
      { id: 'op2', at: 2, target: 'canvasComment', before: comment, after: edited },
      { id: 'op3', at: 3, target: 'canvasComment', before: edited, after: null },
    ];
    expect(replayReviewHistory(history, 0, source).canvasComments).toEqual([]);
    expect(replayReviewHistory(history, 1, source).canvasComments).toEqual([comment]);
    expect(replayReviewHistory(history, 2, source).canvasComments).toEqual([edited]);
    expect(replayReviewHistory(history, 3, source).canvasComments).toEqual([]);
    expect(comment.text).toBe('');
  });

  it('replays add, edit and delete at every undo cursor without mutating earlier values', () => {
    const edited = { ...annotation, text: 'Corrected text' };
    const history: ReviewOperation[] = [
      added,
      { id: 'op2', at: 2, target: 'annotation', before: annotation, after: edited },
      { id: 'op3', at: 3, target: 'annotation', before: edited, after: null },
    ];
    expect(replayReviewHistory(history, 0, source).annotations).toEqual([]);
    expect(replayReviewHistory(history, 1, source).annotations).toEqual([annotation]);
    expect(replayReviewHistory(history, 2, source).annotations).toEqual([edited]);
    expect(replayReviewHistory(history, 3, source).annotations).toEqual([]);
    expect(annotation.text).toBe('Check this');
  });

  it('retains independent regions at the same timestamp, including on removed video', () => {
    const history: ReviewOperation[] = [
      added,
      { ...added, id: 'op2', after: { ...annotation, id: 'b', text: 'Second region' } },
      {
        id: 'cut',
        at: 3,
        target: 'edit',
        before: null,
        after: { id: 'c', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 },
      },
    ];
    const result = replayReviewHistory(history, 3, source);
    expect(result.annotations).toHaveLength(2);
    expect(result.edits).toHaveLength(1);
  });

  it('rejects stale before-values, identity changes, no-op commits and invalid cursors', () => {
    const document = replayReviewHistory([added], 1, source);
    expect(() => applyReviewOperation(document, added, source)).toThrow('does not match');
    expect(() =>
      applyReviewOperation(document, { ...added, before: annotation, after: annotation }, source)
    ).toThrow('no change');
    expect(() =>
      applyReviewOperation(
        document,
        { ...added, before: annotation, after: { ...annotation, id: 'b' } },
        source
      )
    ).toThrow('identity');
    for (const cursor of [-1, 2, NaN, 0.5])
      expect(() => replayReviewHistory([added], cursor, source)).toThrow('cursor');
  });

  it('rejects overlapping edits and a fully removed output, but permits adjacent edits', () => {
    const cut: Extract<ReviewOperation, { target: 'edit' }> = {
      id: 'cut',
      at: 1,
      target: 'edit',
      before: null,
      after: { id: 'c', kind: 'cut', start: 0, end: 4, requestedStart: 0, requestedEnd: 4 },
    };
    const document = replayReviewHistory([cut], 1, source);
    const speed: ReviewOperation = {
      id: 'speed',
      at: 2,
      target: 'edit',
      before: null,
      after: {
        id: 's',
        kind: 'speed',
        start: 3,
        end: 6,
        requestedStart: 3,
        requestedEnd: 6,
        rate: 2,
        audio: 'mute',
      },
    };
    expect(() => applyReviewOperation(document, speed, source)).not.toThrow();
    expect(() =>
      applyReviewOperation(document, { ...speed, after: { ...speed.after!, start: 4 } }, source)
    ).not.toThrow();
    expect(() =>
      applyReviewOperation(
        document,
        {
          ...cut,
          after: {
            id: 'd',
            kind: 'cut' as const,
            start: 4,
            end: 12,
            requestedStart: 4,
            requestedEnd: 12,
          },
        },
        source
      )
    ).toThrow('entire');
  });
});

describe('advancedContent operations', () => {
  it('replays content ops on the baseline and undo returns to it', () => {
    const baseline = createQuickEditAdvancedContent();
    const zoomed: QuickEditAdvancedContent = {
      ...baseline,
      zoom: {
        enabled: true,
        regions: [
          {
            id: 'z',
            start: 1,
            end: 3,
            transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
            enter: { type: 'none', duration: 0 },
            exit: { type: 'none', duration: 0 },
          },
        ],
      },
    };
    const operation: ReviewOperation = {
      id: 'op-a',
      at: 5,
      target: 'advancedContent',
      before: baseline,
      after: zoomed,
    };
    const history = [operation];
    expect(replayReviewHistory(history, 1, source, baseline).advancedContent).toEqual(zoomed);
    expect(replayReviewHistory(history, 0, source, baseline).advancedContent).toEqual(baseline);
  });

  it('rejects stale content before-values and no-change commits', () => {
    const baseline = createQuickEditAdvancedContent();
    const changed: QuickEditAdvancedContent = {
      ...baseline,
      audio: { ...baseline.audio, original: { muted: true, volume: 1 } },
    };
    expect(() =>
      applyReviewOperation(
        replayReviewHistory([], 0, source, baseline),
        { id: 'op-b', at: 1, target: 'advancedContent', before: baseline, after: changed },
        source
      )
    ).not.toThrow();
    expect(() =>
      applyReviewOperation(
        replayReviewHistory([], 0, source, baseline),
        { id: 'op-c', at: 1, target: 'advancedContent', before: changed, after: baseline },
        source
      )
    ).toThrow('does not match');
    expect(() =>
      applyReviewOperation(
        replayReviewHistory([], 0, source, baseline),
        { id: 'op-d', at: 1, target: 'advancedContent', before: baseline, after: baseline },
        source
      )
    ).toThrow('no change');
  });
});

it('keeps historical focus snapshots replayable while new edits atomically anchor focus', () => {
  const baseline = createQuickEditAdvancedContent();
  baseline.zoom.regions = [
    {
      id: 'focus',
      start: 6,
      end: 8,
      transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
      enter: { type: 'linear', duration: 0.3 },
      exit: { type: 'linear', duration: 0.3 },
    },
  ];
  const cut: ReviewOperation = {
    id: 'old-cut',
    at: 1,
    target: 'edit',
    before: null,
    after: { id: 'cut', kind: 'cut', start: 0, end: 2, requestedStart: 0, requestedEnd: 2 },
  };
  const changed = structuredClone(baseline);
  changed.zoom.regions[0]!.transform.scale = 3;
  const history: ReviewOperation[] = [
    cut,
    { id: 'snapshot', at: 2, target: 'advancedContent', before: baseline, after: changed },
  ];
  expect(replayReviewHistory(history, 2, source, baseline).advancedContent).toEqual(changed);
  history.push({
    id: 'remove-cut',
    at: 3,
    target: 'edit',
    before: cut.after,
    after: null,
    preserveFocusAnchors: true,
  });
  const result = replayReviewHistory(history, 3, source, baseline);
  expect(result.advancedContent.zoom.regions[0]).toMatchObject({ start: 8, end: 10 });
  const next = structuredClone(result.advancedContent);
  next.zoom.regions[0]!.transform.scale = 2;
  history.push({
    id: 'new-snapshot',
    at: 4,
    target: 'advancedContent',
    before: result.advancedContent,
    after: next,
  });
  expect(replayReviewHistory(history, 4, source, baseline).advancedContent).toEqual(next);
  expect(replayReviewHistory(history, 2, source, baseline).advancedContent).toEqual(changed);
});

it('replays own audio tempo, reset and video Speed independently at every history cursor', () => {
  const baseline = createQuickEditAdvancedContent();
  baseline.audio.voiceover = [
    {
      id: 'voice',
      assetId: 'asset',
      timelineStart: 1,
      sourceOffset: 0,
      duration: 4,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
    },
  ];
  const speed: ReviewOperation = {
    id: 'speed',
    at: 1,
    target: 'edit',
    before: null,
    after: {
      id: 'speed',
      kind: 'speed',
      start: 0,
      end: 8,
      requestedStart: 0,
      requestedEnd: 8,
      rate: 4,
      audio: 'speed',
    },
    preserveVoiceoverAnchors: true,
  };
  const current = applyReviewOperation(
    { annotations: [], edits: [], canvasComments: [], advancedContent: baseline },
    speed,
    source
  ).advancedContent;
  const faster = {
    ...current,
    audio: {
      ...current.audio,
      voiceover: current.audio.voiceover.map((clip) => ({ ...clip, tempo: 2 })),
    },
  };
  const history: ReviewOperation[] = [
    speed,
    { id: 'tempo', at: 2, target: 'advancedContent', before: current, after: faster },
    { id: 'reset', at: 3, target: 'advancedContent', before: faster, after: current },
  ];
  for (const [cursor, tempo] of [
    [1, 1],
    [2, 2],
    [3, 1],
  ]) {
    const restored = replayReviewHistory(
      JSON.parse(JSON.stringify(history)),
      cursor!,
      source,
      baseline
    );
    const output = projectReviewVoiceover(
      restored.advancedContent.audio.voiceover,
      buildReviewTimeMap(source.duration, restored.edits)
    );
    expect(output.reduce((sum, clip) => sum + clip.duration, 0)).toBeCloseTo(4 / tempo!);
    expect(output.every((clip) => clip.playbackRate === tempo)).toBe(true);
  }
  expect(baseline.audio.voiceover[0]).not.toHaveProperty('tempo');
});

it('preserves watermark settings and remembered logo across baseline, undo and redo', () => {
  const before = createQuickEditAdvancedContent();
  const watermark = {
    ...createQuickEditWatermark('Автор'),
    mode: 'image' as const,
    image: { assetId: 'project-asset:logo', width: 200, height: 100, size: 0.2, opacity: 0.5 },
  };
  const after = { ...before, watermark };
  const off = { ...after, watermark: { ...watermark, mode: 'none' as const } };
  const reset = { ...before, watermark: createQuickEditWatermark('Made with Sniptale') };
  const operations: ReviewOperation[] = [
    { id: 'logo', at: 1, target: 'advancedContent', before, after },
    { id: 'off', at: 2, target: 'advancedContent', before: after, after: off },
    { id: 'reset', at: 3, target: 'advancedContent', before: off, after: reset },
  ];
  expect(reviewAdvancedContentBaseline(after)).toEqual(after);
  expect(replayReviewHistory(operations, 0, source).advancedContent.watermark).toBeUndefined();
  expect(replayReviewHistory(operations, 1, source).advancedContent).toEqual(after);
  expect(replayReviewHistory(operations, 2, source).advancedContent).toEqual(off);
  expect(replayReviewHistory(operations, 3, source).advancedContent).toEqual(reset);
  expect(replayReviewHistory(operations, 1, source).advancedContent.watermark?.image).toEqual(
    watermark.image
  );
});

it('replays presentation removal without resurrecting the baseline and retains independent slot variants', async () => {
  const { createNewWorkspacePresentationSettings } = await import('./advanced/presentation');
  const baseline = {
    ...createQuickEditAdvancedContent(),
    presentation: createNewWorkspacePresentationSettings(),
  };
  const { presentation: _removed, ...after } = baseline;
  const history: ReviewOperation[] = [
    { id: 'remove-presentation', at: 1, target: 'advancedContent', before: baseline, after },
  ];
  expect(reviewAdvancedContentBaseline(baseline)).toEqual(baseline);
  expect(replayReviewHistory(history, 0, source, baseline).advancedContent.presentation).toEqual(
    baseline.presentation
  );
  expect(
    replayReviewHistory(history, 1, source, baseline).advancedContent.presentation
  ).toBeUndefined();
  expect(replayReviewHistory(history, 0, source, baseline).advancedContent.presentation).toEqual(
    baseline.presentation
  );
});

it('encodes only admitted source master gain while retaining compound content edits', () => {
  const before = createQuickEditAdvancedContent();
  before.audio.original.ranges = [{ id: 'manual', start: 1, end: 3, volume: 0.25 }];
  const after = {
    ...before,
    audio: { ...before.audio, original: { ...before.audio.original, muted: true, volume: 0.5 } },
  };
  const args = { id: 'gain', at: 1, before, after };
  const operation = createReviewAdvancedContentOperation(args);
  expect(operation).toEqual({
    id: 'gain',
    at: 1,
    target: 'sourceAudio',
    before: { muted: false, volume: 1 },
    after: { muted: true, volume: 0.5 },
  });
  expect(
    createReviewAdvancedContentOperation({ ...args, after: structuredClone(before) })
  ).toBeNull();
  for (const compound of [
    { ...after, actionsEnabled: !before.actionsEnabled },
    { ...after, audio: { ...after.audio, original: { ...after.audio.original, ranges: [] } } },
    { ...after, audio: { ...after.audio, original: { ...after.audio.original, mutes: [] } } },
  ]) {
    expect(createReviewAdvancedContentOperation({ ...args, after: compound })).toEqual({
      ...args,
      after: compound,
      target: 'advancedContent',
    });
  }
  const original = structuredClone(before);
  const document = replayReviewHistory([], 0, source, before);
  if (!operation || operation.target !== 'sourceAudio')
    throw new Error('Missing gain fixture operation');
  const changed = applyReviewOperation(document, operation, source);
  expect(changed.advancedContent).toEqual(after);
  expect(changed.annotations).toBe(document.annotations);
  expect(changed.edits).toBe(document.edits);
  expect(changed.advancedContent.audio.original.ranges).toBe(before.audio.original.ranges);
  expect(before).toEqual(original);
  expect(replayReviewHistory([operation], 0, source, before).advancedContent).toEqual(before);
  expect(replayReviewHistory([operation], 1, source, before).advancedContent).toEqual(after);
  expect(() => applyReviewOperation(changed, operation, source)).toThrow(
    new ReviewHistoryError('before-mismatch')
  );
  expect(() =>
    applyReviewOperation(document, { ...operation, after: operation.before }, source)
  ).toThrow(new ReviewHistoryError('no-change'));
});

it('keeps unrelated text on the voiceover source positions after a video Cut', async () => {
  const { parseReviewOperation } = await import('./validation');
  const { projectReviewTextFragment } = await import('./text-projection');
  const baseline = createQuickEditAdvancedContent();
  baseline.text = {
    version: 1,
    fragments: [
      {
        id: 'text-after-cut',
        start: 8,
        end: 10,
        text: 'Later phrase',
        originalText: '',
        revision: 0,
        timingRevision: 0,
        timeDomain: 'result',
        alignment: 'manual',
        showInVideo: true,
      },
    ],
  };
  const operation = parseReviewOperation(
    {
      id: 'cut-before-text',
      at: 1,
      target: 'edit',
      before: null,
      after: { id: 'cut', kind: 'cut', start: 1, end: 3, requestedStart: 1, requestedEnd: 3 },
      preserveVoiceoverAnchors: true,
      preserveTextAnchors: true,
    },
    source.duration
  );
  expect(operation).not.toBeNull();
  const result = replayReviewHistory([operation!], 1, source, baseline);
  const fragment = result.advancedContent.text!.fragments[0]!;
  expect(
    projectReviewTextFragment(fragment, buildReviewTimeMap(source.duration, result.edits)).ranges
  ).toEqual([{ start: 6, end: 8 }]);
});

it('retains authored interaction timing in a replay baseline and through Undo and Redo', () => {
  const baseline = createQuickEditAdvancedContent();
  baseline.interactionTimeline = {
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
    overrides: [
      {
        ref: { kind: 'signal', id: 'typing' },
        start: 5,
        end: 6,
        enabled: true,
        sourceRange: { start: 1, end: 2 },
      },
    ],
  };
  const retained = reviewAdvancedContentBaseline(baseline);
  expect(retained.interactionTimeline).toEqual(baseline.interactionTimeline);
  const after = { ...retained, interactionTimeline: { presses: [], overrides: [] } };
  const history: ReviewOperation[] = [
    { id: 'clear', at: 1, target: 'advancedContent', before: retained, after },
  ];
  expect(
    replayReviewHistory(history, 0, source, retained).advancedContent.interactionTimeline
  ).toEqual(baseline.interactionTimeline);
  expect(
    replayReviewHistory(history, 1, source, retained).advancedContent.interactionTimeline
  ).toEqual(after.interactionTimeline);
});

it('replays freeze duration, deletion and Undo without rewriting cursor keys or losing audio samples', () => {
  const baseline = createQuickEditAdvancedContent();
  baseline.audio.voiceover = [
    {
      id: 'voice',
      assetId: 'asset',
      timelineStart: 3,
      sourceOffset: 2,
      duration: 4,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
    },
  ];
  baseline.cursorFocusPath = {
    version: 1,
    mode: 'follow',
    gapPolicy: 'hold',
    smoothing: 0.5,
    sensitivity: 0.5,
    segments: [
      {
        id: 'cursor',
        binding: { kind: 'project' },
        start: 1,
        end: 8,
        keys: [{ id: 'key', time: 4, x: 0.2, y: 0.3, anchor: 'manual', interpolation: 'smooth' }],
      },
    ],
  };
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
  const changed = { ...freeze, duration: 3 };
  const operation = {
    target: 'edit' as const,
    preserveVoiceoverAnchors: true as const,
    preserveFocusAnchors: true as const,
    preserveUnderCuts: true as const,
    preserveTextAnchors: true as const,
  };
  const history: ReviewOperation[] = [
    { ...operation, id: 'insert', at: 1, before: null, after: freeze },
    { ...operation, id: 'duration', at: 2, before: freeze, after: changed },
    { ...operation, id: 'remove', at: 3, before: changed, after: null },
  ];
  const before = structuredClone(baseline);
  for (const cursor of [1, 2, 3, 2, 1, 0, 3]) {
    const document = replayReviewHistory(
      JSON.parse(JSON.stringify(history)),
      cursor,
      source,
      baseline
    );
    const map = buildReviewTimeMap(source.duration, document.edits);
    expect(document.advancedContent.cursorFocusPath).toEqual(baseline.cursorFocusPath);
    const slices = projectReviewVoiceover(document.advancedContent.audio.voiceover, map);
    const inserted = cursor === 1 ? 2 : cursor === 2 ? 3 : 0;
    expect(map.at(-1)!.resultEnd).toBe(12 + inserted);
    expect(slices.reduce((total, slice) => total + slice.duration, 0)).toBe(4);
    expect(slices[0]!.sourceOffset).toBe(2);
    expect(slices.at(-1)!.timelineStart + slices.at(-1)!.duration).toBe(7);
  }
  expect(baseline).toEqual(before);
});

function immutableContentTransition() {
  const before = createQuickEditAdvancedContent();
  const after = { ...before, actionsEnabled: false };
  const operation = parseReviewOperation(
    { id: 'immutable-change', at: 1, target: 'advancedContent', before, after },
    source.duration
  );
  const twin = parseReviewOperation(
    { id: 'immutable-twin', at: 1, target: 'advancedContent', before, after },
    source.duration
  );
  if (operation?.target !== 'advancedContent' || twin?.target !== 'advancedContent')
    throw new Error('Invalid immutable proof');
  const document = { ...replayReviewHistory([], 0, source), advancedContent: twin.before };
  return { operation, document };
}

it('does not enumerate unchanged immutable content pairs again during replay', () => {
  const { operation, document } = immutableContentTransition();
  applyReviewOperation(document, operation, source);
  const keys = vi.spyOn(Object, 'keys');
  try {
    expect(applyReviewOperation(document, operation, source).advancedContent).toBe(operation.after);
    expect(keys).not.toHaveBeenCalled();
  } finally {
    keys.mockRestore();
  }
});

it.each(['mutable', 'shallow-frozen', 'accessor'] as const)(
  'rechecks %s content after a previous successful comparison',
  (kind) => {
    const { operation, document } = immutableContentTransition();
    const content = structuredClone(operation.before);
    let audio = content.audio;
    const current =
      kind === 'accessor'
        ? Object.freeze(
            Object.defineProperty({ ...content }, 'audio', { enumerable: true, get: () => audio })
          )
        : kind === 'shallow-frozen'
          ? Object.freeze(content)
          : content;
    const input = { ...document, advancedContent: current };
    applyReviewOperation(input, operation, source);
    if (kind === 'accessor') audio = { ...audio, original: { ...audio.original, volume: 0.25 } };
    else content.audio.original.volume = 0.25;
    expect(() => applyReviewOperation(input, operation, source)).toThrowError(
      'Review operation does not match the current document.'
    );
  }
);

it('preserves repeated immutable no-change and before-mismatch refusals', () => {
  const { operation, document } = immutableContentTransition();
  for (let repeat = 0; repeat < 2; repeat++) {
    expect(() =>
      applyReviewOperation(document, { ...operation, after: operation.before }, source)
    ).toThrowError('Review operation has no change.');
    expect(() =>
      applyReviewOperation({ ...document, advancedContent: operation.after }, operation, source)
    ).toThrowError('Review operation does not match the current document.');
  }
});

function nestedAdmittedContentTransition() {
  const before = createQuickEditAdvancedContent();
  before.interactionTimeline = {
    presses: Array.from({ length: 24 }, (_, index) => ({
      id: `synthetic-press-${index}`,
      family: 'mouse' as const,
      start: index * 0.4,
      end: index * 0.4 + 0.2,
      button: 0,
      x: 0.5,
      y: 0.5,
      label: 'Click',
    })),
    overrides: [],
  };
  before.annotationEffects = {
    enabled: true,
    instances: [
      {
        id: 'synthetic-frame',
        snapshotId: `effect:${'a'.repeat(64)}`,
        enabled: true,
        start: 1,
        end: 5,
        attachment: 'content',
        transform: { x: 0.1, y: 0.1, width: 0.4, height: 0.4, rotation: 0 },
        controls: { radius: 8 },
        order: 0,
      },
    ],
  };
  const after: QuickEditAdvancedContent = {
    ...before,
    annotationEffects: {
      ...before.annotationEffects,
      instances: [
        {
          ...before.annotationEffects.instances[0]!,
          controls: { radius: 9 },
        },
      ],
    },
  };
  const operation = parseReviewOperation(
    { id: 'admitted-nested-op', at: 1, target: 'advancedContent', before, after },
    source.duration
  );
  const twin = parseReviewOperation(
    { id: 'admitted-nested-twin', at: 1, target: 'advancedContent', before, after },
    source.duration
  );
  const noop = parseReviewOperation(
    {
      id: 'admitted-nested-noop',
      at: 2,
      target: 'advancedContent',
      before: structuredClone(before),
      after: structuredClone(before),
    },
    source.duration
  );
  if (
    operation?.target !== 'advancedContent' ||
    twin?.target !== 'advancedContent' ||
    noop?.target !== 'advancedContent'
  )
    throw new Error('Invalid nested admitted proof');
  const document = { ...replayReviewHistory([], 0, source), advancedContent: twin.before };
  return { operation, noop, document };
}

it('avoids descriptor recursion on first equality of parser-admitted deeply frozen advancedContent operations', () => {
  const { operation, noop, document } = nestedAdmittedContentTransition();
  expect(operation.before).not.toBe(document.advancedContent);
  expect(noop.before).not.toBe(noop.after);
  const descriptors = vi.spyOn(Object, 'getOwnPropertyDescriptor');
  try {
    expect(
      createReviewAdvancedContentOperation({
        id: 'first-op',
        at: 3,
        before: operation.before,
        after: operation.after,
      })
    ).toEqual({
      id: 'first-op',
      at: 3,
      target: 'advancedContent',
      before: operation.before,
      after: operation.after,
    });
    expect(applyReviewOperation(document, operation, source).advancedContent).toBe(operation.after);
    expect(
      createReviewAdvancedContentOperation({
        id: 'noop-op',
        at: 4,
        before: noop.before,
        after: noop.after,
      })
    ).toBeNull();
    expect(() =>
      applyReviewOperation(document, { ...operation, after: operation.before }, source)
    ).toThrowError('Review operation has no change.');
    expect(() =>
      applyReviewOperation({ ...document, advancedContent: operation.after }, operation, source)
    ).toThrowError('Review operation does not match the current document.');
    expect(descriptors).not.toHaveBeenCalled();
  } finally {
    descriptors.mockRestore();
  }
});

it.each(['mutable', 'shallow-frozen', 'accessor'] as const)(
  'rechecks %s content on repeated equalAdvancedContentValue and createReviewAdvancedContentOperation calls',
  (kind) => {
    const { operation } = nestedAdmittedContentTransition();
    const content = structuredClone(operation.before);
    let audio = content.audio;
    const candidate =
      kind === 'accessor'
        ? Object.freeze(
            Object.defineProperty({ ...content }, 'audio', { enumerable: true, get: () => audio })
          )
        : kind === 'shallow-frozen'
          ? Object.freeze(content)
          : content;
    expect(equalAdvancedContentValue(candidate, operation.before)).toBe(true);
    expect(
      createReviewAdvancedContentOperation({
        id: 'before-mutation',
        at: 1,
        before: candidate,
        after: operation.before,
      })
    ).toBeNull();
    if (kind === 'accessor') audio = { ...audio, original: { ...audio.original, volume: 0.25 } };
    else content.audio.original.volume = 0.25;
    expect(equalAdvancedContentValue(candidate, operation.before)).toBe(false);
    expect(
      createReviewAdvancedContentOperation({
        id: 'after-mutation',
        at: 2,
        before: candidate,
        after: operation.before,
      })?.target
    ).toBe('sourceAudio');
  }
);

it.each(['source', 'result'] as const)(
  'keeps %s visual elements intact when a CUT is moved or removed',
  (domain) => {
    const baseline = createQuickEditAdvancedContent();
    const interval = { start: 3, end: 5, ...(domain === 'result' ? { timeDomain: domain } : {}) };
    const focus = {
      ...createQuickEditZoomRegion({ id: 'focus', at: 3, duration: 2 }),
      ...interval,
      ...(domain === 'source' ? { sourceAnchor: { start: 3, end: 5 } } : {}),
    };
    const motion = {
      ...interval,
      id: 'cursor',
      enabled: true,
      shape: 'arrow' as const,
      size: 48,
      color: '#000000',
      outline: '#ffffff',
      shadow: true,
      easing: 'smooth' as const,
      points: [
        { id: 'a', at: 0, x: 0.2, y: 0.3 },
        { id: 'b', at: 1, x: 0.6, y: 0.7 },
      ],
    };
    const annotation = {
      ...interval,
      id: 'annotation',
      snapshotId: `effect:${'a'.repeat(64)}`,
      enabled: true,
      attachment: 'content' as const,
      transform: { x: 0, y: 0, width: 0.5, height: 0.5, rotation: 0 },
      controls: {},
      order: 0,
    };
    baseline.zoom.regions = [focus];
    baseline.cursorMotions = [motion];
    baseline.annotationEffects = { enabled: true, instances: [annotation] };
    const cut = {
      kind: 'cut' as const,
      id: 'cut',
      start: 2,
      end: 6,
      requestedStart: 2,
      requestedEnd: 6,
    };
    const moved = { ...cut, start: 4, end: 7, requestedStart: 4, requestedEnd: 7 };
    const operation = {
      target: 'edit' as const,
      at: 1,
      preserveFocusAnchors: true as const,
      preserveUnderCuts: true as const,
      preserveVisualAnchors: true as const,
      preserveVoiceoverAnchors: true as const,
    };
    const history = [
      { ...operation, id: 'add-cut', before: null, after: cut },
      { ...operation, id: 'move-cut', before: cut, after: moved },
      { ...operation, id: 'delete-cut', before: moved, after: null },
    ];
    const admitted = history.map((item) => parseReviewOperation(item, source.duration)!);
    expect(admitted).toEqual(history);
    const replay = (cursor: number) =>
      replayReviewHistory(admitted, cursor, source, baseline).advancedContent;
    const hidden = replay(1);
    expect(hidden.zoom.regions).toMatchObject([focus]);
    expect(hidden.zoom.regions[0]?.dormant).toBeUndefined();
    expect(hidden.cursorMotions).toMatchObject([motion]);
    expect(hidden.annotationEffects?.instances).toMatchObject([annotation]);
    const partial = replay(2);
    const map = partial.audio.voiceoverSegments!;
    const projected = projectReviewCursorMotions(partial.cursorMotions, map);
    expect(evaluateCursorMotion(projected, 3.5, 3.5)).toMatchObject({ motion: { id: 'cursor' } });
    expect(evaluateCursorMotion(projected, 3.5, 3.5)?.x).toBeCloseTo(
      evaluateCursorMotion([motion], 3.5, 3.5)!.x,
      9
    );
    const effect = projectReviewAnnotationEffect(partial.annotationEffects!.instances[0]!, map);
    expect(sampleReviewAnnotationEffect(effect, 1, 3.5)?.progress).toBeCloseTo(0.5, 9);
    for (const cursor of [2, 3]) {
      const state = replay(cursor);
      expect(state.zoom.regions).toEqual(hidden.zoom.regions);
      expect(state.cursorMotions).toEqual(hidden.cursorMotions);
      expect(state.annotationEffects).toEqual(hidden.annotationEffects);
    }

    if (domain === 'source') {
      const historicalCut = {
        ...cut,
        start: 3.25,
        end: 4.75,
        requestedStart: 3.25,
        requestedEnd: 4.75,
      };
      const freeze = {
        id: 'freeze',
        kind: 'freeze' as const,
        start: 7,
        end: 7,
        requestedStart: 7,
        requestedEnd: 7,
        duration: 1,
        frameTime: 6.9,
        frameDuration: 0.1,
      };
      const restored = replayReviewHistory(
        [{ ...operation, id: 'remove-historical-cut', before: historicalCut, after: null }],
        1,
        source,
        {
          annotations: [],
          canvasComments: [],
          edits: [historicalCut, freeze],
          advancedContent: baseline,
        }
      ).advancedContent;
      const restoredMap = restored.audio.voiceoverSegments!;
      expect(
        projectReviewFocus(restored.zoom.regions, restoredMap).some(
          (slice) => slice.start <= 4 && 4 < slice.end
        )
      ).toBe(true);
      const restoredMotion = projectReviewCursorMotions(restored.cursorMotions, restoredMap);
      expect(evaluateCursorMotion(restoredMotion, 4, 4)?.x).toBeCloseTo(
        evaluateCursorMotion([motion], 4, 4)!.x,
        9
      );
      const restoredEffect = projectReviewAnnotationEffect(
        restored.annotationEffects!.instances[0]!,
        restoredMap
      );
      expect(sampleReviewAnnotationEffect(restoredEffect, 1, 4)?.progress).toBeCloseTo(1, 9);
    }
  }
);

it('commits and replays disjoint transitions with the same retained fallback inside a hold', () => {
  const hold = {
    id: 'hold',
    kind: 'freeze' as const,
    start: 4,
    end: 4,
    requestedStart: 4,
    requestedEnd: 4,
    duration: 6,
    frameTime: 3.98,
    frameDuration: 0.04,
  };
  const transition = (id: string, start: number) => ({
    id,
    kind: 'transition' as const,
    start,
    end: start + 1,
    split: start + 0.5,
    requestedStart: start,
    requestedEnd: start + 1,
    effect: { type: 'dissolve' as const },
  });
  const first = transition('a', 1);
  const second = transition('b', 8);
  const operations: ReviewOperation[] = [hold, first, second].map((after, index) => ({
    id: `add-${index}`,
    at: index + 1,
    target: 'edit',
    before: null,
    after,
  }));
  const movedFirst = {
    ...transition(first.id, 4),
    freezeStart: { freezeId: hold.id, offset: 0.25 },
  };
  const movedSecond = {
    ...transition(second.id, 4),
    freezeStart: { freezeId: hold.id, offset: 2.25 },
  };
  const moveFirst: ReviewOperation = {
    id: 'move-1',
    at: 4,
    target: 'edit',
    before: first,
    after: movedFirst,
  };
  const moveSecond: ReviewOperation = {
    id: 'move-2',
    at: 5,
    target: 'edit',
    before: second,
    after: movedSecond,
  };
  const document = replayReviewHistory([...operations, moveFirst], 4, source);
  const accepted = applyReviewOperation(document, moveSecond, source);
  expect(accepted.edits).toContainEqual(movedSecond);
  expect(replayReviewHistory([...operations, moveFirst, moveSecond], 5, source)).toEqual(accepted);
  expect(() =>
    applyReviewOperation(
      document,
      {
        ...moveSecond,
        after: { ...movedSecond, freezeStart: { freezeId: hold.id, offset: 0.5 } },
      },
      source
    )
  ).toThrow(/overlap/i);
  expect(() =>
    applyReviewOperation(
      accepted,
      {
        id: 'shorten',
        at: 6,
        target: 'edit',
        before: hold,
        after: { ...hold, duration: 0.2 },
      },
      source
    )
  ).not.toThrow();
});

it('replays sourceStyles through baseline and undo/redo without mutating geometry on edits', () => {
  const display = createReviewDisplayMap(source.duration, []);
  const style = createQuickEditSourceStyle({
    id: 'style-1',
    placement: anchorReviewVisualDisplay({ start: 2, end: 6 }, display),
    appearance: {
      background: {
        enabled: true,
        type: 'solid',
        color: '#223344ff',
        layout: { padding: 16, cornerRadius: 8 },
      },
    },
  })!;
  const baseline = reviewAdvancedContentBaseline({
    ...createQuickEditAdvancedContent(),
    sourceStyles: [style],
  });
  expect(baseline.sourceStyles).toEqual([style]);

  const updatedStyle = {
    ...style,
    background: { enabled: false as const },
  };
  const styleOp = createReviewAdvancedContentOperation({
    id: 'style-edit',
    at: 1,
    before: baseline,
    after: { ...baseline, sourceStyles: [updatedStyle] },
  })!;
  expect(styleOp.target).toBe('advancedContent');

  const cutEdit = {
    id: 'cut-1',
    kind: 'cut' as const,
    start: 3,
    end: 5,
    requestedStart: 3,
    requestedEnd: 5,
  };
  const speedEdit = {
    id: 'speed-1',
    kind: 'speed' as const,
    start: 5,
    end: 7,
    requestedStart: 5,
    requestedEnd: 7,
    rate: 2 as const,
    audio: 'speed' as const,
  };
  const freezeEdit = {
    id: 'freeze-1',
    kind: 'freeze' as const,
    start: 2.5,
    end: 2.5,
    requestedStart: 2.5,
    requestedEnd: 2.5,
    duration: 1.5,
    frameTime: 2.45,
    frameDuration: 0.05,
  };

  const history: ReviewOperation[] = [
    styleOp,
    {
      id: 'op-cut',
      at: 2,
      target: 'edit',
      before: null,
      after: cutEdit,
      preserveVisualAnchors: true,
    },
    { id: 'op-speed', at: 3, target: 'edit', before: null, after: speedEdit },
    { id: 'op-freeze', at: 4, target: 'edit', before: null, after: freezeEdit },
    { id: 'op-uncut', at: 5, target: 'edit', before: cutEdit, after: null },
  ];
  const historySnapshot = structuredClone(history);
  const baselineSnapshot = structuredClone(baseline);

  const at0 = replayReviewHistory(history, 0, source, baseline);
  const at1 = replayReviewHistory(history, 1, source, baseline);
  const at4 = replayReviewHistory(history, 4, source, baseline);
  const at5 = replayReviewHistory(history, 5, source, baseline);

  expect(at0.advancedContent.sourceStyles).toEqual([style]);
  expect(at1.advancedContent.sourceStyles).toEqual([updatedStyle]);
  // Cut, speed, and freeze never mutate stored sourceStyles geometry.
  expect(at4.advancedContent.sourceStyles).toEqual([updatedStyle]);
  expect(at5.advancedContent.sourceStyles).toEqual([updatedStyle]);

  // With cut active at cursor 4: [2, 2.5) + freeze [2.5, 4) + [4, 4.5) + [4.5, 5) (sped [5,6)@2x)
  const slicesAt4 = projectQuickEditSourceStyles(
    at4.advancedContent.sourceStyles,
    buildReviewTimeMap(source.duration, at4.edits)
  );
  expect(resolveQuickEditSourceStyleSliceAtTime(slicesAt4, 3)?.continuity).toBe(true);
  expect(slicesAt4.some((slice) => slice.sourceStart === 3 && slice.sourceEnd === 5)).toBe(false);

  // Removing cut at cursor 5 restores the previously hidden [3, 5) source span.
  const slicesAt5 = projectQuickEditSourceStyles(
    at5.advancedContent.sourceStyles,
    buildReviewTimeMap(source.duration, at5.edits)
  );
  expect(slicesAt5.some((slice) => slice.sourceStart <= 3 && slice.sourceEnd >= 5)).toBe(true);

  expect(history).toEqual(historySnapshot);
  expect(baseline).toEqual(baselineSnapshot);
});

it('preserves cursorAppearance and motion inherit with dormant data across baseline, undo/redo, and retiming', () => {
  const baselineWithoutAppearance = reviewAdvancedContentBaseline(createQuickEditAdvancedContent());
  expect(baselineWithoutAppearance).not.toHaveProperty('cursorAppearance');

  const appearance = {
    mode: 'fixed' as const,
    set: 'apple' as const,
    shape: 'pointer' as const,
    size: 52,
    color: '#112233',
    outline: '#ffffff',
    shadow: true,
  };
  const motion = {
    id: 'm-inherit',
    start: 3,
    end: 8,
    timeDomain: 'result' as const,
    enabled: true,
    shape: 'grab' as const,
    size: 40,
    color: '#223344',
    outline: '#eeeeee',
    shadow: false,
    easing: 'smooth' as const,
    points: [
      { id: 'p0', at: 0, x: 0.2, y: 0.25, easing: 'linear' as const },
      { id: 'p1', at: 1, x: 0.75, y: 0.8 },
    ],
    inherit: { appearance: true as const, path: true as const },
  };
  const authored = {
    ...baselineWithoutAppearance,
    cursorAppearance: appearance,
    cursorMotions: [motion],
  };
  expect(reviewAdvancedContentBaseline(authored)).toEqual(authored);

  const setOp = createReviewAdvancedContentOperation({
    id: 'set-cursor-appearance',
    at: 1,
    before: baselineWithoutAppearance,
    after: authored,
  })!;
  const resetOp = createReviewAdvancedContentOperation({
    id: 'reset-cursor-appearance',
    at: 2,
    before: authored,
    after: baselineWithoutAppearance,
  })!;
  const history: ReviewOperation[] = [setOp, resetOp];
  expect(
    replayReviewHistory(history, 0, source, baselineWithoutAppearance).advancedContent
  ).not.toHaveProperty('cursorAppearance');
  expect(
    replayReviewHistory(history, 1, source, baselineWithoutAppearance).advancedContent
  ).toEqual(authored);
  expect(
    replayReviewHistory(history, 2, source, baselineWithoutAppearance).advancedContent
  ).not.toHaveProperty('cursorAppearance');

  const freeze = {
    id: 'freeze-cursor',
    kind: 'freeze' as const,
    start: 4,
    end: 4,
    requestedStart: 4,
    requestedEnd: 4,
    duration: 2,
    frameTime: 3.98,
    frameDuration: 0.04,
  };
  const beforeRetime = {
    annotations: [],
    canvasComments: [],
    edits: [freeze],
    advancedContent: authored,
  };
  const resized = applyReviewOperation(
    beforeRetime,
    {
      id: 'resize-freeze',
      at: 3,
      target: 'edit',
      before: freeze,
      after: { ...freeze, duration: 3 },
    },
    source
  );
  expect(resized.advancedContent.cursorAppearance).toEqual(appearance);
  expect(resized.advancedContent.cursorMotions?.[0]).toEqual({
    ...motion,
    start: 3,
    end: 9,
  });
});

it('anchors annotation text clips across cut edits and undo while keeping legacy cut replay unchanged', async () => {
  const { createReviewAnnotationTextClip } = await import('./annotation-effects/text-animation');
  const { CANONICAL_REVIEW_EDIT_FLAGS } = await import('./document');
  const { projectReviewAnnotationTextClip } = await import('./annotation-effects/timing');

  const textA = createReviewAnnotationTextClip('text-a', 'Before/Overlap', 1, 4, 0);
  const textB = createReviewAnnotationTextClip('text-b', 'Overlap/After', 2, 5, 1);
  const textC = createReviewAnnotationTextClip('text-c', 'After', 6, 8, 2);
  const covered = createReviewAnnotationTextClip('text-covered', 'Covered', 2.5, 3.5, 3);
  const baseline = createQuickEditAdvancedContent();
  baseline.annotationEffects = {
    enabled: true,
    instances: [],
    textClips: [textA, textB, textC, covered],
  };
  const cut = {
    id: 'cut-1',
    kind: 'cut' as const,
    start: 2,
    end: 4,
    requestedStart: 2,
    requestedEnd: 4,
  };
  const moved = { ...cut, start: 4, end: 6, requestedStart: 4, requestedEnd: 6 };
  const flags = { ...CANONICAL_REVIEW_EDIT_FLAGS };
  expect(flags.preserveAnnotationTextAnchors).toBe(true);

  const history: ReviewOperation[] = [
    { id: 'add-cut', at: 1, target: 'edit', before: null, after: cut, ...flags },
    { id: 'move-cut', at: 2, target: 'edit', before: cut, after: moved, ...flags },
    { id: 'remove-cut', at: 3, target: 'edit', before: moved, after: null, ...flags },
  ];
  const admitted = history.map((op) => parseReviewOperation(op, source.duration)!);
  expect(admitted).toEqual(history);

  const afterCut = replayReviewHistory(admitted, 1, source, baseline);
  const clipsAfterCut = afterCut.advancedContent.annotationEffects!.textClips!;
  expect(clipsAfterCut.map((c) => c.visualAnchor)).toEqual([
    [{ start: 1, end: 4, offset: 0, rate: 1 }],
    [{ start: 2, end: 5, offset: 0, rate: 1 }],
    [{ start: 6, end: 8, offset: 0, rate: 1 }],
    [{ start: 2.5, end: 3.5, offset: 0, rate: 1 }],
  ]);
  const cutMap = afterCut.advancedContent.audio.voiceoverSegments!;
  expect(projectReviewAnnotationTextClip(clipsAfterCut[0]!, cutMap).slices).toMatchObject([
    { start: 1, end: 2, offset: 0 },
  ]);
  expect(projectReviewAnnotationTextClip(clipsAfterCut[1]!, cutMap).slices).toMatchObject([
    { start: 2, end: 3, offset: 2 },
  ]);
  expect(projectReviewAnnotationTextClip(clipsAfterCut[2]!, cutMap).slices).toMatchObject([
    { start: 4, end: 6, offset: 0 },
  ]);
  expect(projectReviewAnnotationTextClip(clipsAfterCut[3]!, cutMap).slices).toEqual([]);

  const afterMove = replayReviewHistory(admitted, 2, source, baseline);
  expect(afterMove.advancedContent.annotationEffects!.textClips).toEqual(clipsAfterCut);
  const afterRemove = replayReviewHistory(admitted, 3, source, baseline);
  expect(afterRemove.advancedContent.annotationEffects!.textClips).toEqual(clipsAfterCut);
  const undone = replayReviewHistory(admitted, 0, source, baseline);
  expect(undone.advancedContent.annotationEffects!.textClips).toEqual([
    textA,
    textB,
    textC,
    covered,
  ]);

  // Legacy Cut without preserveAnnotationTextAnchors must not mutate textClips, keeping subsequent edits replayable.
  const legacyCut: ReviewOperation = {
    id: 'legacy-cut',
    at: 1,
    target: 'edit',
    before: null,
    after: cut,
    preserveFocusAnchors: true,
    preserveUnderCuts: true,
    preserveVisualAnchors: true,
    preserveVoiceoverAnchors: true,
    preserveTextAnchors: true,
    preserveResultText: true,
    normalizeVoiceoverTempo: true,
  };
  const afterLegacyCut = applyReviewOperation(
    { annotations: [], canvasComments: [], edits: [], advancedContent: baseline },
    legacyCut,
    source
  ).advancedContent;
  const editedAfterLegacy: QuickEditAdvancedContent = {
    ...afterLegacyCut,
    annotationEffects: {
      ...baseline.annotationEffects,
      textClips: [{ ...textA, text: 'Edited after legacy cut' }, textB, textC, covered],
    },
  };
  const legacyReplayed = replayReviewHistory(
    [
      legacyCut,
      {
        id: 'legacy-edit',
        at: 2,
        target: 'advancedContent',
        before: {
          ...afterLegacyCut,
          annotationEffects: baseline.annotationEffects,
        },
        after: editedAfterLegacy,
      },
    ],
    2,
    source,
    baseline
  );
  expect(
    legacyReplayed.advancedContent.annotationEffects!.textClips![0]!.visualAnchor
  ).toBeUndefined();
  expect(legacyReplayed.advancedContent.annotationEffects!.textClips![0]!.text).toBe(
    'Edited after legacy cut'
  );
});

it('enforces projected text work on advancedContent, Speed/Freeze/Cut edits, and complete baselines', async () => {
  const { createReviewAnnotationTextClip } = await import('./annotation-effects/text-animation');
  const full = 'Д'.repeat(4096);
  const anchored = (id: string, start: number, end: number, order: number) => ({
    ...createReviewAnnotationTextClip(id, full, start, end, order),
    visualAnchor: [{ start, end, offset: 0, rate: 1 }],
  });
  const a = anchored('a', 4, 8, 0);
  const b = createReviewAnnotationTextClip('b', full, 0, 4, 1);
  const c = createReviewAnnotationTextClip('c', full, 0, 4, 2);
  const bLater = createReviewAnnotationTextClip('b-later', full, 4, 8, 1);
  const cLater = createReviewAnnotationTextClip('c-later', full, 4, 8, 2);
  const cut = {
    id: 'cut-1',
    kind: 'cut' as const,
    start: 0,
    end: 4,
    requestedStart: 0,
    requestedEnd: 4,
  };
  const base = createQuickEditAdvancedContent();

  // 1. Disjoint projected layout ([0,4) vs [4,8)) with overlapping stored scalars [4,8] is admitted.
  const withAAndCut = {
    annotations: [],
    canvasComments: [],
    edits: [cut],
    advancedContent: {
      ...base,
      annotationEffects: { enabled: true, instances: [], textClips: [a] },
    },
  };
  const disjointAfter = {
    ...withAAndCut.advancedContent,
    annotationEffects: { enabled: true, instances: [], textClips: [a, bLater, cLater] },
  };
  expect(
    applyReviewOperation(
      withAAndCut,
      {
        id: 'add-disjoint',
        at: 1,
        target: 'advancedContent',
        before: withAAndCut.advancedContent,
        after: disjointAfter,
      },
      source
    ).advancedContent.annotationEffects?.textClips
  ).toEqual([a, bLater, cLater]);

  // 2. advancedContent adding unanchored clips converging with anchored clip on [0,4) is refused.
  const convergingAfter = {
    ...withAAndCut.advancedContent,
    annotationEffects: { enabled: true, instances: [], textClips: [a, b, c] },
  };
  expect(() =>
    applyReviewOperation(
      withAAndCut,
      {
        id: 'add-over-cap',
        at: 2,
        target: 'advancedContent',
        before: withAAndCut.advancedContent,
        after: convergingAfter,
      },
      source
    )
  ).toThrow(ReviewHistoryError);

  // 3. Speed edit shifting anchored source [4,8] onto unanchored [0,4) is refused.
  const beforeSpeed = {
    annotations: [],
    canvasComments: [],
    edits: [],
    advancedContent: {
      ...base,
      annotationEffects: { enabled: true, instances: [], textClips: [a, b, c] },
    },
  };
  expect(() =>
    applyReviewOperation(
      beforeSpeed,
      {
        id: 'add-speed',
        at: 3,
        target: 'edit',
        before: null,
        after: {
          id: 'speed-1',
          kind: 'speed',
          start: 0,
          end: 8,
          requestedStart: 0,
          requestedEnd: 8,
          rate: 2,
          audio: 'mute',
        },
      },
      source
    )
  ).toThrow(ReviewHistoryError);

  // 4. Freeze edit shifting anchored source [0,4] onto unanchored [4,8) is refused.
  const beforeFreeze = {
    annotations: [],
    canvasComments: [],
    edits: [],
    advancedContent: {
      ...base,
      annotationEffects: {
        enabled: true,
        instances: [],
        textClips: [anchored('a0', 0, 4, 0), bLater, cLater],
      },
    },
  };
  expect(() =>
    applyReviewOperation(
      beforeFreeze,
      {
        id: 'add-freeze',
        at: 4,
        target: 'edit',
        before: null,
        after: {
          id: 'hold-1',
          kind: 'freeze',
          start: 0,
          end: 0,
          requestedStart: 0,
          requestedEnd: 0,
          duration: 4,
          frameTime: 0,
          frameDuration: 0.04,
        },
      },
      source
    )
  ).toThrow(ReviewHistoryError);

  // 5. Removing a Cut that reveals 3 hidden anchored clips over budget is refused.
  const hiddenClips = [anchored('h1', 0, 4, 0), anchored('h2', 0, 4, 1), anchored('h3', 0, 4, 2)];
  const withHiddenUnderCut = {
    annotations: [],
    canvasComments: [],
    edits: [cut],
    advancedContent: {
      ...base,
      annotationEffects: { enabled: true, instances: [], textClips: hiddenClips },
    },
  };
  expect(() =>
    applyReviewOperation(
      withHiddenUnderCut,
      { id: 'remove-cut', at: 5, target: 'edit', before: cut, after: null },
      source
    )
  ).toThrow(ReviewHistoryError);

  // 6. Raw complete baseline with over-budget projected text work is refused at cursor 0.
  expect(() =>
    replayReviewHistory([], 0, source, { ...withAAndCut, advancedContent: convergingAfter })
  ).toThrow(ReviewHistoryError);
});

it('bounds generated annotation text anchors during preserveAnnotationTextAnchors cut edits', async () => {
  const { createReviewAnnotationTextClip } = await import('./annotation-effects/text-animation');
  const { CANONICAL_REVIEW_EDIT_FLAGS } = await import('./document');
  const { MAX_TOTAL_TEXT_ANCHOR_SPANS } = await import('./annotation-effects/validation');
  const longSource: ReviewSource = { ...source, duration: 500 };

  // 100 alternating speed edits produce 200 non-cut segments; 83 disabled clips would generate 16,600 > 16,384 spans.
  const speedEdits = Array.from({ length: 100 }, (_, i) => ({
    id: `spd-${i}`,
    kind: 'speed' as const,
    start: i * 4,
    end: i * 4 + 2,
    requestedStart: i * 4,
    requestedEnd: i * 4 + 2,
    rate: 2 as const,
    audio: 'mute' as const,
  }));
  const disabledClips = Array.from({ length: 83 }, (_, i) => ({
    ...createReviewAnnotationTextClip(`t-${i}`, '', 0, 400, i),
    enabled: false,
  }));
  expect(83 * 200).toBeGreaterThan(MAX_TOTAL_TEXT_ANCHOR_SPANS);

  const cut = {
    id: 'cut-end',
    kind: 'cut' as const,
    start: 490,
    end: 495,
    requestedStart: 490,
    requestedEnd: 495,
  };
  const cutOp: ReviewOperation = {
    id: 'op-cut',
    at: 1,
    target: 'edit',
    before: null,
    after: cut,
    ...CANONICAL_REVIEW_EDIT_FLAGS,
  };

  expect(() =>
    applyReviewOperation(
      {
        annotations: [],
        canvasComments: [],
        edits: speedEdits,
        advancedContent: {
          ...createQuickEditAdvancedContent(),
          annotationEffects: { enabled: true, instances: [], textClips: disabledClips },
        },
      },
      cutOp,
      longSource
    )
  ).toThrow(ReviewHistoryError);

  // Within the aggregate budget (80 * 200 = 16,000 <= 16,384), anchoring succeeds cleanly.
  const admitted = applyReviewOperation(
    {
      annotations: [],
      canvasComments: [],
      edits: speedEdits,
      advancedContent: {
        ...createQuickEditAdvancedContent(),
        annotationEffects: { enabled: true, instances: [], textClips: disabledClips.slice(0, 80) },
      },
    },
    cutOp,
    longSource
  );
  expect(admitted.advancedContent.annotationEffects?.textClips?.[0]?.visualAnchor).toHaveLength(
    200
  );
});

it('refuses zero-width generated text anchors while keeping unflagged v42 cut replay', async () => {
  const { createReviewAnnotationTextClip } = await import('./annotation-effects/text-animation');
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
  const tinyClip = createReviewAnnotationTextClip('tiny', 'Title', 0.5, 0.5000000000000001, 0);
  const baseDoc = {
    annotations: [],
    canvasComments: [],
    edits: [priorCut],
    advancedContent: {
      ...createQuickEditAdvancedContent(),
      annotationEffects: { enabled: true, instances: [], textClips: [tinyClip] },
    },
  };
  const flaggedCut: ReviewOperation = {
    id: 'op-v43-cut',
    at: 1,
    target: 'edit',
    before: null,
    after: nextCut,
    preserveVisualAnchors: true,
    preserveAnnotationTextAnchors: true,
  };
  expect(() => applyReviewOperation(baseDoc, flaggedCut, source)).toThrow(ReviewHistoryError);
  try {
    replayReviewHistory([flaggedCut], 1, source, baseDoc);
    expect.unreachable();
  } catch (error) {
    expect(error).toBeInstanceOf(ReviewHistoryError);
    expect((error as ReviewHistoryError).reason).toBe('text-invalid');
  }

  // Legacy unflagged v42 cut replay does not generate text anchors and remains admitted.
  const unflaggedCut: ReviewOperation = {
    id: 'op-v42-cut',
    at: 1,
    target: 'edit',
    before: null,
    after: nextCut,
    preserveVisualAnchors: true,
  };
  const legacy = replayReviewHistory([unflaggedCut], 1, source, baseDoc);
  expect(legacy.advancedContent.annotationEffects?.textClips?.[0]).toEqual(tinyClip);
});

it.each(['music', 'voiceover'] as const)(
  'retains the authored $0 interval and asset phase when Cut starts inside it before a freeze',
  (lane) => {
    const clip = {
      id: 'held-audio',
      assetId: 'project-asset:held-audio',
      timeDomain: 'result' as const,
      timelineStart: 2.4,
      duration: 8.5,
      sourceOffset: 0.25,
      volume: 0.8,
      muted: false,
      fadeIn: 0.2,
      fadeOut: 0.3,
    };
    const content = createQuickEditAdvancedContent();
    content.audio[lane] = [clip];
    const freeze = {
      id: 'hold',
      kind: 'freeze' as const,
      start: 6,
      end: 6,
      requestedStart: 6,
      requestedEnd: 6,
      duration: 2,
      frameTime: 6,
      frameDuration: 0.1,
    };
    const baseline = {
      edits: [freeze],
      annotations: [],
      canvasComments: [],
      advancedContent: content,
    };
    const cut = {
      id: 'cut',
      kind: 'cut' as const,
      start: 2,
      end: 4,
      requestedStart: 2,
      requestedEnd: 4,
    };
    const legacy = {
      id: 'legacy',
      at: 1,
      target: 'edit' as const,
      before: null,
      after: cut,
      preserveVoiceoverAnchors: true as const,
      preserveAudioAnchors: true as const,
    };
    const operation = { ...legacy, id: 'anchoring-cut', preserveHeldAudioAnchors: true as const };
    const after = replayReviewHistory([operation], 1, source, baseline);
    expect(after.advancedContent.audio[lane]).toEqual([expect.objectContaining(clip)]);
    const project = (doc: typeof after) =>
      projectReviewVoiceover(
        doc.advancedContent.audio[lane],
        doc.advancedContent.audio.voiceoverSegments,
        lane === 'music' ? 'fill' : 'continue'
      );
    const slices = project(after);
    expect(slices).toHaveLength(1);
    expect(slices[0]).toMatchObject({
      id: clip.id,
      timelineStart: 2,
      sourceOffset: expect.closeTo(1.85, 8),
      duration: expect.closeTo(6.9, 8),
      playbackRate: 1,
      fadePhase: { offset: expect.closeTo(1.6, 8), duration: 8.5 },
    });
    const speed = {
      id: 'later-speed',
      kind: 'speed' as const,
      start: 4,
      end: 5.5,
      requestedStart: 4,
      requestedEnd: 5.5,
      rate: 16 as const,
      audio: 'mute' as const,
    };
    const refitted = applyReviewOperation(
      after,
      {
        ...operation,
        id: 'add-speed',
        before: null,
        after: speed,
      },
      source
    );
    expect(project(refitted).every((slice) => slice.playbackRate === 1)).toBe(true);
    expect(refitted.advancedContent.audio[lane][0]).toMatchObject({
      id: clip.id,
      duration: clip.duration,
      sourceOffset: clip.sourceOffset,
    });
    const newHold = {
      ...freeze,
      id: 'new-hold',
      start: 5,
      end: 5,
      requestedStart: 5,
      requestedEnd: 5,
      frameTime: 5,
      duration: 0.5,
    };
    const afterHold = applyReviewOperation(
      after,
      {
        ...operation,
        id: 'add-hold',
        before: null,
        after: newHold,
      },
      source
    );
    expect(afterHold.advancedContent.audio[lane][0]?.freezePlacement).toEqual(
      expect.arrayContaining([expect.objectContaining({ freezeId: newHold.id })])
    );
    const deleteCut = { ...operation, id: 'remove-cut', before: cut, after: null };
    const restored = replayReviewHistory([operation, deleteCut], 2, source, baseline);
    expect(project(restored)).toEqual([
      expect.objectContaining({ ...clip, duration: expect.closeTo(clip.duration, 8) }),
    ]);
    const old = replayReviewHistory([legacy], 1, source, baseline);
    expect(project(old)).toEqual([{ ...clip, timelineStart: 2 }]);
  }
);

it('anchors non-hold music and voiceover across Cut apply/move/delete/undo while preserving legacy Cut', async () => {
  const { CANONICAL_REVIEW_EDIT_FLAGS } = await import('./document');
  expect(CANONICAL_REVIEW_EDIT_FLAGS.preserveAudioAnchors).toBe(true);
  const makeClip = (id: string, timelineStart: number, duration: number) => ({
    id,
    assetId: `project-asset:${id}`,
    timelineStart,
    sourceOffset: 0.25,
    duration,
    volume: 0.8,
    muted: false,
    fadeIn: 0.2,
    fadeOut: 0.3,
    timeDomain: 'result' as const,
  });
  const baseline = createQuickEditAdvancedContent();
  baseline.audio.music = [
    makeClip('m-inside', 2.5, 1.2),
    makeClip('m-across', 4.2, 2.0),
    makeClip('m-after', 8.0, 1.5),
  ];
  baseline.audio.voiceover = [
    makeClip('v-inside', 2.5, 1.2),
    makeClip('v-across', 4.2, 2.0),
    makeClip('v-after', 8.0, 1.5),
  ];
  const cut = {
    id: 'cut-1',
    kind: 'cut' as const,
    start: 2,
    end: 5,
    requestedStart: 2,
    requestedEnd: 5,
  };
  const movedCut = { ...cut, start: 3.5, end: 6.5, requestedStart: 3.5, requestedEnd: 6.5 };
  const history: ReviewOperation[] = [
    {
      id: 'op-cut',
      at: 1,
      target: 'edit',
      before: null,
      after: cut,
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    },
    {
      id: 'op-move',
      at: 2,
      target: 'edit',
      before: cut,
      after: movedCut,
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    },
    {
      id: 'op-del',
      at: 3,
      target: 'edit',
      before: movedCut,
      after: null,
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    },
  ];

  const afterCut = replayReviewHistory(history, 1, source, baseline);
  const cutMap = afterCut.advancedContent.audio.voiceoverSegments!;
  for (const lane of ['music', 'voiceover'] as const) {
    const clips = afterCut.advancedContent.audio[lane];
    expect(clips.map((c) => c.id)).toEqual(baseline.audio[lane].map((c) => c.id));
    expect(clips.every((c) => c.timeDomain === undefined && Boolean(c.sourceAnchor?.length))).toBe(
      true
    );
    expect(clips[0]).toMatchObject({ timelineStart: 2.5, duration: 1.2, sourceOffset: 0.25 });
    expect(clips[1]).toMatchObject({ timelineStart: 4.2, duration: 2.0, sourceOffset: 0.25 });
    expect(clips[2]).toMatchObject({ timelineStart: 8.0, duration: 1.5, sourceOffset: 0.25 });
    const projected = projectReviewVoiceover(clips, cutMap, lane === 'music' ? 'fill' : 'continue');
    // inside [2.5, 3.7] under Cut [2, 5] yields 0 active slices; across yields [2, 3.2] at offset 0.25+0.8.
    expect(projected).toHaveLength(2);
    expect(projected[0]).toMatchObject({
      id: baseline.audio[lane][1]!.id,
      timelineStart: 2,
      playbackRate: 1,
    });
    expect(projected[0]!.duration).toBeCloseTo(1.2, 9);
    expect(projected[0]!.sourceOffset).toBeCloseTo(1.05, 9);
    expect(projected[0]!.fadePhase?.offset).toBeCloseTo(0.8, 9);
    expect(projected[0]!.fadePhase?.duration).toBeCloseTo(2.0, 9);
    expect(projected[1]).toMatchObject({
      id: baseline.audio[lane][2]!.id,
      timelineStart: 5,
      duration: 1.5,
      sourceOffset: 0.25,
      playbackRate: 1,
    });
  }

  const afterMove = replayReviewHistory(history, 2, source, baseline);
  expect(afterMove.advancedContent.audio.music.map((c) => c.id)).toEqual([
    'm-inside',
    'm-across',
    'm-after',
  ]);
  const afterDelete = replayReviewHistory(history, 3, source, baseline);
  for (const lane of ['music', 'voiceover'] as const) {
    const restored = projectReviewVoiceover(
      afterDelete.advancedContent.audio[lane],
      afterDelete.advancedContent.audio.voiceoverSegments,
      lane === 'music' ? 'fill' : 'continue'
    );
    expect(restored.map((c) => c.id)).toEqual(baseline.audio[lane].map((c) => c.id));
    for (const [index, [start, duration, offset]] of [
      [2.5, 1.2, 0.25],
      [4.2, 2.0, 0.25],
      [8.0, 1.5, 0.25],
    ].entries()) {
      expect(restored[index]!.timelineStart).toBeCloseTo(start!, 9);
      expect(restored[index]!.duration).toBeCloseTo(duration!, 9);
      expect(restored[index]!.sourceOffset).toBeCloseTo(offset!, 9);
    }
  }
  const undone = replayReviewHistory(history, 0, source, baseline);
  expect(undone.advancedContent.audio.music).toEqual(baseline.audio.music);
  expect(undone.advancedContent.audio.voiceover).toEqual(baseline.audio.voiceover);

  // Legacy v43 Cut without preserveAudioAnchors keeps destructive retimeReviewResultRange replay.
  const legacyCut: ReviewOperation = {
    id: 'legacy-cut',
    at: 1,
    target: 'edit',
    before: null,
    after: cut,
    preserveVoiceoverAnchors: true,
  };
  const legacyResult = replayReviewHistory([legacyCut], 1, source, baseline);
  expect(legacyResult.advancedContent.audio.music.map((c) => c.id)).toEqual([
    'm-across',
    'm-after',
  ]);
  expect(legacyResult.advancedContent.audio.music[0]).toMatchObject({
    timelineStart: 2,
    duration: 2,
    timeDomain: 'result',
  });
});

it('preserves sample phase when a flagged Cut overlaps prior or later Speed without retaining stale rate', () => {
  const speed = {
    id: 'spd-2x',
    kind: 'speed' as const,
    start: 2,
    end: 6,
    requestedStart: 2,
    requestedEnd: 6,
    rate: 2 as const,
    audio: 'speed' as const,
  };
  const cut = {
    id: 'cut-1',
    kind: 'cut' as const,
    start: 2,
    end: 3,
    requestedStart: 2,
    requestedEnd: 3,
  };
  const movedCut = { ...cut, start: 3, end: 4, requestedStart: 3, requestedEnd: 4 };
  const makeClip = (id: string) => ({
    id,
    assetId: `project-asset:${id}`,
    timelineStart: 2,
    sourceOffset: 0,
    duration: 2,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
    timeDomain: 'result' as const,
  });
  const baseWithAudio = createQuickEditAdvancedContent();
  baseWithAudio.audio.music = [makeClip('m1')];
  baseWithAudio.audio.voiceover = [makeClip('v1')];
  const seedDoc = {
    annotations: [],
    edits: [speed],
    canvasComments: [],
    advancedContent: baseWithAudio,
  };
  const history: ReviewOperation[] = [
    {
      id: 'op-cut',
      at: 1,
      target: 'edit',
      before: null,
      after: cut,
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    },
    {
      id: 'op-move',
      at: 2,
      target: 'edit',
      before: cut,
      after: movedCut,
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    },
    {
      id: 'op-del',
      at: 3,
      target: 'edit',
      before: movedCut,
      after: null,
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    },
  ];

  // 1. Cut [2, 3] over prior Speed [2, 6] 2x retains sample offset 0.5s and duration 1.5s.
  const afterCut = replayReviewHistory(history, 1, source, seedDoc);
  const cutMap = afterCut.advancedContent.audio.voiceoverSegments!;
  for (const lane of ['music', 'voiceover'] as const) {
    const projected = projectReviewVoiceover(
      afterCut.advancedContent.audio[lane],
      cutMap,
      lane === 'music' ? 'fill' : 'continue'
    );
    expect(projected).toHaveLength(1);
    expect(projected[0]!.timelineStart).toBeCloseTo(2, 7);
    expect(projected[0]!.sourceOffset).toBeCloseTo(0.5, 7);
    expect(projected[0]!.duration).toBeCloseTo(1.5, 7);
    expect(projected[0]!.playbackRate).toBe(1);
    expect(projected[0]!.fadePhase?.offset).toBeCloseTo(0.5, 7);
    expect(projected[0]!.fadePhase?.duration).toBeCloseTo(2, 7);
  }

  // 2. Moving Cut to [3, 4] splits surviving audio at [2, 2.5] (offset 0) and [2.5, 3.5] (offset 1.0).
  const afterMove = replayReviewHistory(history, 2, source, seedDoc);
  const moveMap = afterMove.advancedContent.audio.voiceoverSegments!;
  for (const lane of ['music', 'voiceover'] as const) {
    const projected = projectReviewVoiceover(
      afterMove.advancedContent.audio[lane],
      moveMap,
      lane === 'music' ? 'fill' : 'continue'
    );
    expect(projected).toHaveLength(2);
    expect(projected[0]!.sourceOffset).toBeCloseTo(0, 7);
    expect(projected[0]!.duration).toBeCloseTo(0.5, 7);
    expect(projected[1]!.sourceOffset).toBeCloseTo(1, 7);
    expect(projected[1]!.duration).toBeCloseTo(1, 7);
  }

  // 3. Deleting Cut restores full [2, 4] (offset 0, duration 2) and clears cut rate.
  const afterDelete = replayReviewHistory(history, 3, source, seedDoc);
  for (const lane of ['music', 'voiceover'] as const) {
    expect(
      afterDelete.advancedContent.audio[lane][0]!.sourceAnchor?.some(
        (span) => span.rate !== undefined
      )
    ).toBe(false);
    const projected = projectReviewVoiceover(
      afterDelete.advancedContent.audio[lane],
      afterDelete.advancedContent.audio.voiceoverSegments,
      lane === 'music' ? 'fill' : 'continue'
    );
    expect(projected).toHaveLength(1);
    expect(projected[0]!.timelineStart).toBeCloseTo(2, 7);
    expect(projected[0]!.sourceOffset).toBeCloseTo(0, 7);
    expect(projected[0]!.duration).toBeCloseTo(2, 7);
  }

  // 4. Undo to cursor 0 restores original unanchored clips.
  expect(replayReviewHistory(history, 0, source, seedDoc).advancedContent.audio).toEqual(
    baseWithAudio.audio
  );

  // 5. Clip already anchored by Cut elsewhere [8, 9], then Speed [2, 6] 2x added, then Cut [2, 3] added.
  const farCut = {
    id: 'cut-far',
    kind: 'cut' as const,
    start: 8,
    end: 9,
    requestedStart: 8,
    requestedEnd: 9,
  };
  const laterSpeedHistory: ReviewOperation[] = [
    {
      id: 'c-far',
      at: 1,
      target: 'edit',
      before: null,
      after: farCut,
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    },
    {
      id: 'add-spd',
      at: 2,
      target: 'edit',
      before: null,
      after: speed,
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    },
    {
      id: 'c-on-spd',
      at: 3,
      target: 'edit',
      before: null,
      after: cut,
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    },
  ];
  const afterLaterSpeed = replayReviewHistory(laterSpeedHistory, 3, source, baseWithAudio);
  for (const lane of ['music', 'voiceover'] as const) {
    const projected = projectReviewVoiceover(
      afterLaterSpeed.advancedContent.audio[lane],
      afterLaterSpeed.advancedContent.audio.voiceoverSegments,
      lane === 'music' ? 'fill' : 'continue'
    );
    expect(projected).toHaveLength(1);
    expect(projected[0]!.sourceOffset).toBeCloseTo(0.5, 7);
    expect(projected[0]!.duration).toBeCloseTo(1.5, 7);
  }

  // 6. Clip anchored during Cut [8, 9] while Speed [2, 6] 2x existed, then Speed deleted (now 1x), then Cut [2, 3].
  const removedSpeedHistory: ReviewOperation[] = [
    {
      id: 'c-far',
      at: 1,
      target: 'edit',
      before: null,
      after: farCut,
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    },
    {
      id: 'del-spd',
      at: 2,
      target: 'edit',
      before: speed,
      after: null,
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    },
    {
      id: 'c-at-1x',
      at: 3,
      target: 'edit',
      before: null,
      after: cut,
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    },
  ];
  const afterRemovedSpeed = replayReviewHistory(removedSpeedHistory, 3, source, seedDoc);
  for (const lane of ['music', 'voiceover'] as const) {
    const projected = projectReviewVoiceover(
      afterRemovedSpeed.advancedContent.audio[lane],
      afterRemovedSpeed.advancedContent.audio.voiceoverSegments,
      lane === 'music' ? 'fill' : 'continue'
    );
    expect(projected).toHaveLength(1);
    expect(projected[0]!.sourceOffset).toBeCloseTo(1, 7);
    expect(projected[0]!.duration).toBeCloseTo(1, 7);
  }

  // 7. Own tempo 2x on voiceover with Cut over Speed retains exact phase.
  const fasterVo = { ...afterCut.advancedContent.audio.voiceover[0]!, tempo: 2 };
  const fasterProjected = projectReviewVoiceover([fasterVo], cutMap, 'continue');
  expect(fasterProjected).toHaveLength(1);
  expect(fasterProjected[0]!.sourceOffset).toBeCloseTo(1, 7);
  expect(fasterProjected[0]!.duration).toBeCloseTo(0.5, 7);
  expect(fasterProjected[0]!.playbackRate).toBe(2);

  // 8. Cut [1.5, 3] spanning keep [1, 2] and 2x Speed [2, 6] on clip [1, 4] (duration 3) retains
  //    exact sample phase across both the mixed cut and a subsequent single unsplit Cut segment.
  const mixedClip = (id: string) => ({
    ...makeClip(id),
    timelineStart: 1,
    duration: 3,
  });
  const mixedBase = createQuickEditAdvancedContent();
  mixedBase.audio.music = [mixedClip('m-mixed')];
  mixedBase.audio.voiceover = [mixedClip('v-mixed')];
  const mixedSeed = {
    annotations: [],
    edits: [speed],
    canvasComments: [],
    advancedContent: mixedBase,
  };
  const spanningCut = {
    id: 'cut-span',
    kind: 'cut' as const,
    start: 1.5,
    end: 3,
    requestedStart: 1.5,
    requestedEnd: 3,
  };
  const expandedCut = {
    ...spanningCut,
    start: 1.25,
    end: 3.5,
    requestedStart: 1.25,
    requestedEnd: 3.5,
  };
  const mixedHistory: ReviewOperation[] = [
    {
      id: 'op-span-cut',
      at: 1,
      target: 'edit',
      before: null,
      after: spanningCut,
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    },
    {
      id: 'op-drop-speed',
      at: 2,
      target: 'edit',
      before: speed,
      after: null,
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    },
    {
      id: 'op-expand-cut',
      at: 3,
      target: 'edit',
      before: spanningCut,
      after: expandedCut,
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    },
  ];
  const afterSpanCut = replayReviewHistory(mixedHistory, 1, source, mixedSeed);
  for (const lane of ['music', 'voiceover'] as const) {
    const projected = projectReviewVoiceover(
      afterSpanCut.advancedContent.audio[lane],
      afterSpanCut.advancedContent.audio.voiceoverSegments!,
      lane === 'music' ? 'fill' : 'continue'
    );
    expect(projected).toHaveLength(2);
    expect(projected[0]!.timelineStart).toBeCloseTo(1, 7);
    expect(projected[0]!.sourceOffset).toBeCloseTo(0, 7);
    expect(projected[0]!.duration).toBeCloseTo(0.5, 7);
    expect(projected[1]!.timelineStart).toBeCloseTo(1.5, 7);
    expect(projected[1]!.sourceOffset).toBeCloseTo(1.5, 7);
    expect(projected[1]!.duration).toBeCloseTo(1.5, 7);
  }
  // Deleting Speed leaves a single unsplit Cut [1.5, 3] on music; its unrated [1.5, 2] must not skip rated [2, 3].
  const afterDropSpeed = replayReviewHistory(mixedHistory, 2, source, mixedSeed);
  const musicAfterDrop = projectReviewVoiceover(
    afterDropSpeed.advancedContent.audio.music,
    afterDropSpeed.advancedContent.audio.voiceoverSegments!,
    'fill'
  );
  expect(musicAfterDrop).toHaveLength(2);
  expect(musicAfterDrop[0]!.sourceOffset).toBeCloseTo(0, 7);
  expect(musicAfterDrop[0]!.duration).toBeCloseTo(0.5, 7);
  expect(musicAfterDrop[1]!.sourceOffset).toBeCloseTo(1.5, 7);
  expect(musicAfterDrop[1]!.duration).toBeCloseTo(1.5, 7);
  // Expanding that unsplit Cut to [1.25, 3.5] preserves the inner rated [2, 3] (0.5s)
  // between 1x [1.25, 2] (0.75s) and [3, 3.5] (0.5s).
  const afterExpandCut = replayReviewHistory(mixedHistory, 3, source, mixedSeed);
  const musicAfterExpand = projectReviewVoiceover(
    afterExpandCut.advancedContent.audio.music,
    afterExpandCut.advancedContent.audio.voiceoverSegments!,
    'fill'
  );
  expect(musicAfterExpand).toHaveLength(2);
  expect(musicAfterExpand[0]!.sourceOffset).toBeCloseTo(0, 7);
  expect(musicAfterExpand[0]!.duration).toBeCloseTo(0.25, 7);
  expect(musicAfterExpand[1]!.sourceOffset).toBeCloseTo(2, 7);
  expect(musicAfterExpand[1]!.duration).toBeCloseTo(1, 7);
});

it('rejects flagged Cut with voiceover-invalid over anchor budget and preserves unflagged replay', () => {
  // 85 disjoint 2x Speed edits produce 171 segments; 100 clips spanning all segments need 17,100 > 16,384 spans.
  const longSource = { ...source, duration: 500 };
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
  const clips = Array.from({ length: 100 }, (_, index) => ({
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
  const baseline = createQuickEditAdvancedContent();
  baseline.audio.music = clips;
  const doc = { annotations: [], edits: speeds, canvasComments: [], advancedContent: baseline };
  const cutOp: ReviewOperation = {
    id: 'op-over-budget',
    at: 1,
    target: 'edit',
    before: null,
    after: {
      id: 'cut-tail',
      kind: 'cut',
      start: 198,
      end: 199,
      requestedStart: 198,
      requestedEnd: 199,
    },
    ...CANONICAL_REVIEW_EDIT_FLAGS,
  };
  let caught: unknown;
  try {
    applyReviewOperation(doc, cutOp, longSource);
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ReviewHistoryError);
  expect((caught as ReviewHistoryError).reason).toBe('voiceover-invalid');
  expect(doc.advancedContent.audio.music[0]).not.toHaveProperty('sourceAnchor');

  // Already-anchored clips exceeding budget during captureReviewAudioCutPhase on Cut-over-Speed also fail atomically.
  const anchoredClips = Array.from({ length: 100 }, (_, index) => ({
    id: `a-${index}`,
    assetId: `project-asset:a-${index}`,
    timelineStart: 0,
    sourceOffset: 0,
    duration: 150,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
    sourceAnchor: [{ start: 0, end: 150, offset: 0, duration: 150 }],
  }));
  const anchoredBaseline = createQuickEditAdvancedContent();
  anchoredBaseline.audio.music = anchoredClips;
  const anchoredDoc = {
    annotations: [],
    edits: speeds,
    canvasComments: [],
    advancedContent: anchoredBaseline,
  };
  const cutOverSpeedOp: ReviewOperation = {
    id: 'op-cut-over-speed-budget',
    at: 1,
    target: 'edit',
    before: null,
    after: { id: 'cut-on-spd', kind: 'cut', start: 1, end: 2, requestedStart: 1, requestedEnd: 2 },
    ...CANONICAL_REVIEW_EDIT_FLAGS,
  };
  let phaseCaught: unknown;
  try {
    applyReviewOperation(anchoredDoc, cutOverSpeedOp, longSource);
  } catch (error) {
    phaseCaught = error;
  }
  expect(phaseCaught).toBeInstanceOf(ReviewHistoryError);
  expect((phaseCaught as ReviewHistoryError).reason).toBe('voiceover-invalid');
  expect(anchoredDoc.advancedContent.audio.music[0]!.sourceAnchor).toHaveLength(1);

  // Historical unflagged preserveVoiceoverAnchors (without preserveAudioAnchors) still replays >16,384 spans.
  const legacySpeeds = Array.from({ length: 100 }, (_, index) => ({
    id: `legacy-spd-${index}`,
    kind: 'speed' as const,
    start: index * 4,
    end: index * 4 + 2,
    requestedStart: index * 4,
    requestedEnd: index * 4 + 2,
    rate: 2 as const,
    audio: 'mute' as const,
  }));
  const legacyContent = createQuickEditAdvancedContent();
  legacyContent.audio.voiceover = Array.from({ length: 83 }, (_, index) => ({
    id: `legacy-${index}`,
    assetId: `project-asset:legacy-${index}`,
    timelineStart: 0,
    sourceOffset: 0,
    duration: 300,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
  }));
  const legacyBaseline = {
    ...replayReviewHistory([], 0, longSource, legacyContent),
    edits: legacySpeeds,
  };
  const legacyCut: ReviewOperation = {
    id: 'historical-cut',
    at: 1,
    target: 'edit',
    before: null,
    after: {
      id: 'historical',
      kind: 'cut',
      start: 499,
      end: 500,
      requestedStart: 499,
      requestedEnd: 500,
    },
    preserveVoiceoverAnchors: true,
    preserveVisualAnchors: true,
  };
  const retained = replayReviewHistory([legacyCut], 1, longSource, legacyBaseline).advancedContent
    .audio.voiceover;
  expect(retained).toHaveLength(83);
  expect(retained.reduce((total, clip) => total + clip.sourceAnchor!.length, 0)).toBe(16_600);
});

it.each(['voiceover', 'music'] as const)(
  'preserves captured cut phase on hidden Speed removal, later visible Speed, and partial-cut Speed delete in %s',
  (lane) => {
    const holdPolicy = lane === 'music' ? 'fill' : 'continue';
    const project = (doc: ReturnType<typeof replayReviewHistory>) =>
      projectReviewVoiceover(
        doc.advancedContent.audio[lane],
        doc.advancedContent.audio.voiceoverSegments!,
        holdPolicy
      ).map(({ timelineStart, sourceOffset, duration }) => [
        Number(timelineStart.toFixed(6)),
        Number(sourceOffset.toFixed(6)),
        Number(duration.toFixed(6)),
      ]);

    // 1. Delete wholly hidden Speed [2, 3] under Cut [2, 3] + Undo/Redo.
    const base1 = createQuickEditAdvancedContent();
    const speed23 = {
      id: 'spd-2-3',
      kind: 'speed' as const,
      start: 2,
      end: 3,
      requestedStart: 2,
      requestedEnd: 3,
      rate: 2 as const,
      audio: 'mute' as const,
    };
    const cut23 = {
      id: 'cut-2-3',
      kind: 'cut' as const,
      start: 2,
      end: 3,
      requestedStart: 2,
      requestedEnd: 3,
    };
    const addSpd23: ReviewOperation = {
      id: 'op-1',
      at: 1,
      target: 'edit',
      before: null,
      after: speed23,
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    };
    const afterSpd23 = replayReviewHistory([addSpd23], 1, source, base1);
    const clip3s = {
      id: 'c-3s',
      assetId: 'project-asset:test',
      timelineStart: 2,
      sourceOffset: 0,
      duration: 3,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
      timeDomain: 'result' as const,
    };
    const hist1: ReviewOperation[] = [
      addSpd23,
      {
        id: 'op-2',
        at: 2,
        target: 'advancedContent',
        before: afterSpd23.advancedContent,
        after: {
          ...afterSpd23.advancedContent,
          audio: { ...afterSpd23.advancedContent.audio, [lane]: [clip3s] },
        },
      },
      {
        id: 'op-3',
        at: 3,
        target: 'edit',
        before: null,
        after: cut23,
        ...CANONICAL_REVIEW_EDIT_FLAGS,
      },
      {
        id: 'op-4',
        at: 4,
        target: 'edit',
        before: speed23,
        after: null,
        ...CANONICAL_REVIEW_EDIT_FLAGS,
      },
    ];
    expect(project(replayReviewHistory(hist1, 3, source, base1))).toEqual([[2, 0.5, 2.5]]);
    expect(project(replayReviewHistory(hist1, 4, source, base1))).toEqual([[2, 0.5, 2.5]]);
    // Undo & Redo
    expect(project(replayReviewHistory(hist1, 3, source, base1))).toEqual([[2, 0.5, 2.5]]);
    expect(project(replayReviewHistory(hist1, 4, source, base1))).toEqual([[2, 0.5, 2.5]]);

    // 2. Add disjoint later visible Speed [5, 6] on a 5s take + Undo/Redo.
    const clip5s = { ...clip3s, id: 'c-5s', duration: 5 };
    const laterSpd = {
      id: 'spd-5-6',
      kind: 'speed' as const,
      start: 5,
      end: 6,
      requestedStart: 5,
      requestedEnd: 6,
      rate: 2 as const,
      audio: 'mute' as const,
    };
    const hist2: ReviewOperation[] = [
      addSpd23,
      {
        id: 'op-2b',
        at: 2,
        target: 'advancedContent',
        before: afterSpd23.advancedContent,
        after: {
          ...afterSpd23.advancedContent,
          audio: { ...afterSpd23.advancedContent.audio, [lane]: [clip5s] },
        },
      },
      {
        id: 'op-3b',
        at: 3,
        target: 'edit',
        before: null,
        after: cut23,
        ...CANONICAL_REVIEW_EDIT_FLAGS,
      },
      {
        id: 'op-4b',
        at: 4,
        target: 'edit',
        before: null,
        after: laterSpd,
        ...CANONICAL_REVIEW_EDIT_FLAGS,
      },
    ];
    expect(project(replayReviewHistory(hist2, 3, source, base1))).toEqual([[2, 0.5, 4.5]]);
    // Captured Cut [2,3] stays at 0.5s offset while Speed [5,6] applies locally to the visible span.
    expect(project(replayReviewHistory(hist2, 4, source, base1))).toEqual([[2, 0.5, 4.5]]);
    const retimedAfterLater = replayReviewHistory(hist2, 4, source, base1).advancedContent.audio[
      lane
    ][0]!;
    expect(
      retimedAfterLater.sourceAnchor!.some(
        (span) => span.start === 2 && span.end === 3 && span.rate === 2
      )
    ).toBe(true);
    expect(project(replayReviewHistory(hist2, 3, source, base1))).toEqual([[2, 0.5, 4.5]]);

    // 3. Combination: Speed 2x [2, 4] partially covered by Cut [2, 3], then delete Speed [2, 4].
    const speed24 = { ...speed23, id: 'spd-2-4', end: 4, requestedEnd: 4 };
    const addSpd24: ReviewOperation = {
      id: 'op-1c',
      at: 1,
      target: 'edit',
      before: null,
      after: speed24,
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    };
    const afterSpd24 = replayReviewHistory([addSpd24], 1, source, base1);
    const clip4s = { ...clip3s, id: 'c-4s', duration: 4 };
    const hist3: ReviewOperation[] = [
      addSpd24,
      {
        id: 'op-2c',
        at: 2,
        target: 'advancedContent',
        before: afterSpd24.advancedContent,
        after: {
          ...afterSpd24.advancedContent,
          audio: { ...afterSpd24.advancedContent.audio, [lane]: [clip4s] },
        },
      },
      {
        id: 'op-3c',
        at: 3,
        target: 'edit',
        before: null,
        after: cut23,
        ...CANONICAL_REVIEW_EDIT_FLAGS,
      },
      {
        id: 'op-4c',
        at: 4,
        target: 'edit',
        before: speed24,
        after: null,
        ...CANONICAL_REVIEW_EDIT_FLAGS,
      },
    ];
    expect(project(replayReviewHistory(hist3, 3, source, base1))).toEqual([[2, 0.5, 3.5]]);
    expect(project(replayReviewHistory(hist3, 4, source, base1))).toEqual([[2, 0.5, 3.5]]);
    const afterDelete = replayReviewHistory(hist3, 4, source, base1).advancedContent.audio[
      lane
    ][0]!;
    expect(afterDelete.sourceAnchor![0]).toMatchObject({
      start: 2,
      end: 3,
      rate: 2,
      duration: 0.5,
    });
    expect(project(replayReviewHistory(hist3, 3, source, base1))).toEqual([[2, 0.5, 3.5]]);
  }
);

it('preserves interaction anchors across Cut, Freeze, Speed and Undo/Redo while keeping legacy replay', () => {
  const source = { duration: 12, width: 1280, height: 720, mimeType: 'video/webm', size: 1024 };
  const baseline = createQuickEditAdvancedContent();
  baseline.interactionTimeline = {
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
      {
        timeDomain: 'result',
        id: 'k-across',
        family: 'keyboard',
        start: 4.7,
        end: 5.6,
        label: 'Cmd+S',
        keys: ['Meta', 'S'],
        button: 0,
        x: 0.5,
        y: 0.5,
      },
      {
        timeDomain: 'result',
        id: 'm-after',
        family: 'mouse',
        start: 8.2,
        end: 9.0,
        label: 'Click',
        button: 2,
        x: 0.7,
        y: 0.6,
      },
    ],
    overrides: [
      {
        timeDomain: 'result',
        ref: { kind: 'action', id: 'click-1' },
        start: 3.4,
        end: 3.6,
        enabled: true,
        sourceRange: { start: 1, end: 1.2 },
      },
    ],
  };
  const cut1 = {
    id: 'cut-1',
    kind: 'cut' as const,
    start: 2,
    end: 5,
    requestedStart: 2,
    requestedEnd: 5,
  };
  const cutMoved = {
    ...cut1,
    start: 3.5,
    end: 6.5,
    requestedStart: 3.5,
    requestedEnd: 6.5,
  };
  const history: ReviewOperation[] = [
    {
      id: 'op-cut',
      at: 1,
      target: 'edit',
      before: null,
      after: cut1,
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    },
    {
      id: 'op-move',
      at: 2,
      target: 'edit',
      before: cut1,
      after: cutMoved,
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    },
    {
      id: 'op-delete',
      at: 3,
      target: 'edit',
      before: cutMoved,
      after: null,
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    },
  ];
  const afterCut = replayReviewHistory(history, 1, source, baseline);
  const afterMove = replayReviewHistory(history, 2, source, baseline);
  const afterDelete = replayReviewHistory(history, 3, source, baseline);

  for (const doc of [afterCut, afterMove, afterDelete]) {
    expect(
      doc.advancedContent.interactionTimeline?.presses.map((p) => [p.id, p.start, p.end])
    ).toEqual([
      ['k-inside', 2.4, 2.6],
      ['k-across', 4.7, 5.6],
      ['m-after', 8.2, 9.0],
    ]);
    expect(doc.advancedContent.interactionTimeline?.overrides[0]).toMatchObject({
      ref: { kind: 'action', id: 'click-1' },
      start: 3.4,
      end: 3.6,
      visualAnchor: [{ start: 3.4, end: 3.6, offset: 0, rate: 1 }],
    });
  }

  // Legacy unflagged Cut retains prior retiming behavior.
  const legacyCut = replayReviewHistory(
    [{ id: 'legacy', at: 1, target: 'edit', before: null, after: cut1 }],
    1,
    source,
    baseline
  );
  expect(
    legacyCut.advancedContent.interactionTimeline?.presses.map((p) => Number(p.start.toFixed(3)))
  ).toEqual([2, 2, 5.2]);

  // Freeze-authored press survives unrelated Cut and subsequent Speed edit.
  const freeze = {
    id: 'freeze-1',
    kind: 'freeze' as const,
    start: 6,
    end: 6,
    requestedStart: 6,
    requestedEnd: 6,
    duration: 2,
    frameTime: 6,
    frameDuration: 1 / 30,
  };
  const freezeBase = createQuickEditAdvancedContent();
  freezeBase.interactionTimeline = {
    presses: [
      {
        timeDomain: 'result',
        id: 'k-freeze',
        family: 'keyboard',
        start: 6.5,
        end: 7.0,
        label: 'F',
        keys: ['F'],
        button: 0,
        x: 0.5,
        y: 0.5,
      },
    ],
    overrides: [],
  };
  const speed = {
    id: 'spd-1',
    kind: 'speed' as const,
    start: 0,
    end: 2,
    requestedStart: 0,
    requestedEnd: 2,
    rate: 2 as const,
    audio: 'speed' as const,
  };
  const freezeDoc = replayReviewHistory(
    [
      {
        id: 'op-cut-unrelated',
        at: 1,
        target: 'edit',
        before: null,
        after: { id: 'c0', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 },
        ...CANONICAL_REVIEW_EDIT_FLAGS,
      },
      {
        id: 'op-speed',
        at: 2,
        target: 'edit',
        before: null,
        after: speed,
        ...CANONICAL_REVIEW_EDIT_FLAGS,
      },
    ],
    2,
    source,
    { annotations: [], edits: [freeze], canvasComments: [], advancedContent: freezeBase }
  );
  expect(freezeDoc.advancedContent.interactionTimeline?.presses[0]).toMatchObject({
    id: 'k-freeze',
    start: 6.5,
    end: 7.0,
    visualAnchor: [
      { start: 0.5, end: 1.0, offset: 0, rate: 1, freezeId: 'freeze-1', sourceTime: 6 },
    ],
  });
});

it('rejects over-budget interaction projection in baseline, advancedContent, and edits before allocation', () => {
  const longSource = { ...source, duration: 200 };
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
  const anchoredPresses = Array.from({ length: 170 }, (_, i) => ({
    id: `p-${i}`,
    family: 'keyboard' as const,
    timeDomain: 'result' as const,
    start: 0,
    end: 200,
    label: 'K',
    keys: ['K'],
    button: 0,
    x: 0.5,
    y: 0.5,
    visualAnchor: [{ start: 0, end: 200, offset: 0, rate: 1 }],
  }));
  const heavyContent = {
    ...createQuickEditAdvancedContent(),
    interactionTimeline: { presses: anchoredPresses, overrides: [] },
  };
  // 1. Raw complete baseline exceeding projected slice budget fails atomically.
  expect(() =>
    replayReviewHistory([], 0, longSource, {
      annotations: [],
      edits: speedEdits,
      canvasComments: [],
      advancedContent: heavyContent,
    })
  ).toThrowError(ReviewHistoryError);
  try {
    replayReviewHistory([], 0, longSource, {
      annotations: [],
      edits: speedEdits,
      canvasComments: [],
      advancedContent: heavyContent,
    });
  } catch (error) {
    expect(error).toBeInstanceOf(ReviewHistoryError);
    expect((error as ReviewHistoryError).reason).toBe('interaction-invalid');
  }

  // 2. Active advancedContent mutation exceeding budget fails atomically.
  const emptyDoc = {
    annotations: [],
    edits: speedEdits,
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  expect(() =>
    applyReviewOperation(
      emptyDoc,
      {
        id: 'op-heavy-adv',
        at: 1,
        target: 'advancedContent',
        before: emptyDoc.advancedContent,
        after: heavyContent,
      },
      longSource
    )
  ).toThrowError('Interaction placement is invalid.');

  // 3. Zero-emitted-slice walk budget: 350 cut-covered presses x 200 segments > 65_536 walk steps.
  const cutCoverEdits = [
    { id: 'c0', kind: 'cut' as const, start: 0, end: 0.5, requestedStart: 0, requestedEnd: 0.5 },
    ...speedEdits.slice(1),
  ];
  const cutCoveredPresses = Array.from({ length: 350 }, (_, i) => ({
    id: `c-${i}`,
    family: 'mouse' as const,
    timeDomain: 'result' as const,
    start: 0.1,
    end: 0.2,
    label: 'Click',
    button: 0,
    x: 0.5,
    y: 0.5,
    visualAnchor: [{ start: 0.1, end: 0.2, offset: 0, rate: 1 }],
  }));
  expect(() =>
    replayReviewHistory([], 0, longSource, {
      annotations: [],
      edits: cutCoverEdits,
      canvasComments: [],
      advancedContent: {
        ...createQuickEditAdvancedContent(),
        interactionTimeline: { presses: cutCoveredPresses, overrides: [] },
      },
    })
  ).toThrowError('Interaction placement is invalid.');

  // 4. Disabled overrides exclude superseded presses from active work budget.
  const disabledOverrides = anchoredPresses.map((press) => ({
    ref: { kind: 'action' as const, id: press.id },
    start: 0,
    end: 1,
    enabled: false,
  }));
  expect(() =>
    replayReviewHistory([], 0, longSource, {
      annotations: [],
      edits: speedEdits,
      canvasComments: [],
      advancedContent: {
        ...createQuickEditAdvancedContent(),
        interactionTimeline: { presses: anchoredPresses, overrides: disabledOverrides },
      },
    })
  ).not.toThrow();
});

describe('webcam history through Cut', () => {
  const camera = createQuickEditWebcam('project-asset:camera', source, source);
  const content = {
    ...createQuickEditAdvancedContent(),
    webcam: {
      ...camera,
      timeDomain: 'result' as const,
      positions: [
        {
          id: 'inside-1',
          time: 3.5,
          placement: camera.placement,
          transition: { type: 'ease-in-out' as const, duration: 0.5 },
        },
        {
          id: 'inside-2',
          time: 4.15,
          placement: { ...camera.placement, x: 0.1 },
          transition: { type: 'ease-in-out' as const, duration: 1.1 },
        },
        {
          id: 'after',
          time: 7.5,
          placement: { ...camera.placement, x: 0.4 },
          transition: { type: 'none' as const, duration: 0 },
        },
      ],
      hiddenRanges: [
        { id: 'hidden-inside', start: 2.4, end: 3.3 },
        { id: 'hidden-across', start: 4.2, end: 7.2 },
        { id: 'hidden-after', start: 8, end: 9.5 },
      ],
    },
  };
  const cut = {
    kind: 'cut' as const,
    id: 'cut',
    start: 2,
    end: 5,
    requestedStart: 2,
    requestedEnd: 5,
  };
  const moved = { ...cut, start: 3.5, end: 6.5, requestedStart: 3.5, requestedEnd: 6.5 };

  function cutOperations(canonical: boolean): ReviewOperation[] {
    const flags = canonical ? CANONICAL_REVIEW_EDIT_FLAGS : {};
    return [
      { target: 'edit', id: 'add', at: 1, before: null, after: cut, ...flags },
      { target: 'edit', id: 'move', at: 2, before: cut, after: moved, ...flags },
      { target: 'edit', id: 'remove', at: 3, before: moved, after: null, ...flags },
    ];
  }

  it('retains points authored on the source clock when Cut follows Freeze', () => {
    const { timeDomain: _clock, ...sourceCamera } = content.webcam;
    const freeze = {
      id: 'hold',
      kind: 'freeze' as const,
      start: 6,
      end: 6,
      requestedStart: 6,
      requestedEnd: 6,
      duration: 1,
      frameTime: 5.99,
      frameDuration: 0.04,
    };
    const addFreeze: ReviewOperation = {
      id: 'freeze',
      target: 'edit',
      at: 1,
      before: null,
      after: freeze,
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    };
    const history = [addFreeze, ...cutOperations(true)];
    const baseline = { ...content, webcam: sourceCamera };
    const masked = replayReviewHistory(history, 2, source, baseline).advancedContent.webcam!;
    expect(masked.positions.map((point) => point.pointAnchor)).toEqual([
      { sourceTime: 3.5 },
      { sourceTime: 4.15 },
      { sourceTime: 7.5 },
    ]);
    expect(masked.hiddenRanges.map((range) => range.id)).toEqual(
      sourceCamera.hiddenRanges.map((range) => range.id)
    );
    const uncut = replayReviewHistory(history, 4, source, baseline);
    expect(uncut.advancedContent.webcam?.positions.map((point) => point.id)).toEqual(
      sourceCamera.positions.map((point) => point.id)
    );
  });

  it('replays a legacy Freeze, covering Cut and complete appearance snapshot', () => {
    const { preserveWebcamAnchors: _newFlag, ...legacy } = CANONICAL_REVIEW_EDIT_FLAGS;
    const freeze = {
      id: 'hold',
      kind: 'freeze' as const,
      start: 3,
      end: 3,
      requestedStart: 3,
      requestedEnd: 3,
      duration: 1,
      frameTime: 2.99,
      frameDuration: 0.04,
    };
    const baseline = { ...content, webcam: camera };
    const timing: ReviewOperation[] = [
      { id: 'freeze', target: 'edit', at: 1, before: null, after: freeze, ...legacy },
      { id: 'cut', target: 'edit', at: 2, before: null, after: cut, ...legacy },
    ];
    const before = replayReviewHistory(timing, 2, source, baseline).advancedContent;
    const oldSegments = before.audio.voiceoverSegments!.map(
      ({ coveredFreezes: _new, ...segment }) => segment
    );
    expect(oldSegments).toEqual(before.audio.voiceoverSegments);
    const oldBefore = { ...before, audio: { ...before.audio, voiceoverSegments: oldSegments } };
    const after = { ...oldBefore, webcam: { ...camera, mirrored: true } };
    const history = [
      ...timing,
      {
        id: 'appearance',
        target: 'advancedContent' as const,
        at: 3,
        before: oldBefore,
        after,
      },
    ];
    expect(replayReviewHistory(history, 3, source, baseline).advancedContent).toEqual(after);
  });

  it.each([2.2, 1.5])('keeps both legacy hides after moving a Freeze from %s', (start) => {
    const oldFreeze = {
      id: 'hold',
      kind: 'freeze' as const,
      start: 2,
      end: 2,
      requestedStart: 2,
      requestedEnd: 2,
      duration: 2,
      frameTime: 1.98,
      frameDuration: 0.04,
    };
    const moved = { ...oldFreeze, start: 6, end: 6, requestedStart: 6, requestedEnd: 6 };
    const baseline = {
      annotations: [],
      canvasComments: [],
      edits: [oldFreeze],
      advancedContent: {
        ...content,
        webcam: {
          ...camera,
          timeDomain: 'result' as const,
          hiddenRanges: [
            { id: 'hold-hide', start, end: start + (start < 2 ? 1 : 0.6) },
            { id: 'moving-hide', start: 5, end: 5.5 },
          ],
        },
      },
    };
    const doc = replayReviewHistory(
      [{ id: 'move-hold', target: 'edit', at: 1, before: oldFreeze, after: moved }],
      1,
      source,
      baseline
    );
    const stored = doc.advancedContent.webcam!;
    expect(stored.hiddenRanges.map((range) => range.id)).toEqual(['hold-hide', 'moving-hide']);
    const projected = projectReviewWebcam(stored, buildReviewTimeMap(source.duration, doc.edits))!;
    expect(quickEditWebcamFrameAt(projected, 1.98, 12, 6.4)).toBeNull();
    expect(quickEditWebcamFrameAt(projected, 3.25, 12, 3.25)).toBeNull();
    expect(quickEditWebcamFrameAt(projected, 9, 12, 9)).not.toBeNull();
    expect(projected.hiddenRanges.map((range) => range.id)).toEqual(['hold-hide', 'moving-hide']);
  });

  it.each([
    { action: 'insert', hidden: { start: 1, end: 2 }, frames: [[1.98, 2.75]] },
    {
      action: 'move',
      hidden: { start: 2.5, end: 5 },
      frames: [
        [2.25, 2.25],
        [1.98, 6.75],
      ],
    },
  ])(
    'retains a result-clock camera hide when a canonical Freeze edit is $action',
    ({ action, hidden, frames }) => {
      const hold = {
        id: 'hold',
        kind: 'freeze' as const,
        start: 2,
        end: 2,
        requestedStart: 2,
        requestedEnd: 2,
        duration: 2,
        frameTime: 1.98,
        frameDuration: 0.04,
      };
      const moving = action === 'move';
      const baseline = {
        annotations: [],
        canvasComments: [],
        edits: moving ? [hold] : [],
        advancedContent: {
          ...content,
          webcam: {
            ...camera,
            timeDomain: 'result' as const,
            hiddenRanges: [{ id: 'hide', ...hidden }],
          },
        },
      };
      const doc = replayReviewHistory(
        [
          {
            id: 'edit-hold',
            target: 'edit',
            at: 1,
            before: moving ? hold : null,
            after: moving
              ? { ...hold, start: 6, end: 6, requestedStart: 6, requestedEnd: 6 }
              : hold,
            ...CANONICAL_REVIEW_EDIT_FLAGS,
          },
        ],
        1,
        source,
        baseline
      );
      const stored = doc.advancedContent.webcam!;
      const projected = projectReviewWebcam(
        stored,
        buildReviewTimeMap(source.duration, doc.edits)
      )!;
      for (const [sourceTime, resultTime] of frames) {
        expect(quickEditWebcamFrameAt(projected, sourceTime!, 12, resultTime!)).toBeNull();
      }
      expect(quickEditWebcamFrameAt(projected, 9, 12, 11)).not.toBeNull();
      expect(stored.hiddenRanges.map((range) => range.id)).toEqual(['hide']);
    }
  );

  it('reuses camera timing while replaying repeated camera-only operations', () => {
    const timing = cutOperations(true).slice(0, 1);
    const alreadyAnchored = replayReviewHistory(timing, 1, source, content);
    let builds = 0;
    const edits = new Proxy(alreadyAnchored.edits, {
      get(values, key, receiver) {
        if (key === 'filter') builds += 1;
        return Reflect.get(values, key, receiver);
      },
    });
    const baseline = { ...alreadyAnchored, edits };
    const first = replayReviewHistory([], 0, source, baseline);
    const initialReads = builds;
    expect(initialReads).toBeGreaterThan(0);
    let before = first.advancedContent;
    const history: ReviewOperation[] = [];
    for (let index = 0; index < 40; index += 1) {
      const next = { ...before, webcam: { ...before.webcam!, mirrored: !before.webcam!.mirrored } };
      history.push({
        id: `mirror-${index}`,
        at: index + 1,
        target: 'advancedContent',
        before,
        after: next,
      });
      before = next;
    }
    expect(replayReviewHistory(history, history.length, source, baseline).advancedContent).toEqual(
      before
    );
    expect(builds).toBe(initialReads);
  });

  it('checks the projection budget before admitting a new edit or camera snapshot', () => {
    const speedEdits = Array.from({ length: 256 }, (_, index) => {
      const start = (index + 0.25) / 32;
      const end = (index + 0.75) / 32;
      return {
        id: `speed-${index}`,
        kind: 'speed' as const,
        start,
        end,
        requestedStart: start,
        requestedEnd: end,
        rate: 2 as const,
        audio: 'speed' as const,
      };
    });
    const positions = Array.from({ length: 512 }, (_, index) => {
      const time = (index + 2) / 1024;
      return {
        id: `point-${index}`,
        time,
        pointAnchor: { sourceTime: time },
        placement: camera.placement,
        transition: { type: 'ease-in-out' as const, duration: 8 },
        transitionAnchor: [{ start: 0.01, end: 8.01, offset: 0, rate: 1 }],
        transitionPhaseDuration: 8,
      };
    });
    const webcam = { ...camera, timeDomain: 'result' as const, positions };
    const original = {
      annotations: [],
      edits: speedEdits.slice(0, -1),
      canvasComments: [],
      advancedContent: { ...content, webcam },
    };
    expect(replayReviewHistory([], 0, source, original)).toBe(original);
    expect(() =>
      applyReviewOperation(
        original,
        {
          id: 'cross-budget-edit',
          target: 'edit',
          at: 1,
          before: null,
          after: speedEdits.at(-1)!,
        },
        source
      )
    ).toThrow(expect.objectContaining({ reason: 'webcam-invalid' }));
    const smaller = { ...content, webcam: { ...webcam, positions: positions.slice(0, 510) } };
    const withExtraEdit = { ...original, edits: speedEdits, advancedContent: smaller };
    expect(replayReviewHistory([], 0, source, withExtraEdit)).toBe(withExtraEdit);
    expect(() =>
      applyReviewOperation(
        withExtraEdit,
        {
          id: 'cross-budget-content',
          target: 'advancedContent',
          at: 2,
          before: smaller,
          after: { ...smaller, webcam },
        },
        source
      )
    ).toThrow(expect.objectContaining({ reason: 'webcam-invalid' }));
  });

  it('keeps canonical camera authorship at each cut cursor and after reopening', () => {
    const input = structuredClone(content);
    const operations = cutOperations(true);
    const reopened = structuredClone(operations);
    for (const [index, cursor] of [1, 2, 1, 2, 3, 3].entries()) {
      const history = index === 5 ? reopened : operations;
      const camera = replayReviewHistory(history, cursor, source, content).advancedContent.webcam;
      expect
        .soft(camera?.positions, `positions at cursor ${cursor}`)
        .toMatchObject(content.webcam.positions);
      expect
        .soft(camera?.hiddenRanges, `ranges at cursor ${cursor}`)
        .toMatchObject(content.webcam.hiddenRanges);
    }
    expect(content).toEqual(input);
  });

  it('replays already-saved legacy retiming without rewriting its meaning', () => {
    const operations = cutOperations(false);
    const camera = replayReviewHistory(operations, 3, source, content).advancedContent.webcam!;
    expect(
      camera.positions.map(({ id, time, transition }) => [id, time, transition.duration])
    ).toEqual([
      ['inside-2', 6.5, 0],
      ['after', 7.5, 0],
    ]);
    expect(camera.hiddenRanges.map(({ id, start }) => [id, start])).toEqual([
      ['hidden-across', 6.5],
      ['hidden-after', 8],
    ]);
    const legacyMutation: ReviewOperation = {
      target: 'advancedContent',
      id: 'appearance',
      at: 4,
      before: { ...content, webcam: camera },
      after: { ...content, webcam: { ...camera, mirrored: true } },
    };
    expect(
      replayReviewHistory([...operations, legacyMutation], 4, source, content).advancedContent
        .webcam?.mirrored
    ).toBe(true);
  });

  it('samples the original transition phase on surviving frames at the right Cut edge', () => {
    const current = replayReviewHistory(cutOperations(true), 1, source, content);
    const projected = projectReviewWebcam(
      current.advancedContent.webcam,
      buildReviewTimeMap(source.duration, current.edits)
    )!;
    for (const sourceTime of [5, 5.08, 5.2, 5.3]) {
      const resultTime = sourceTime - (cut.end - cut.start);
      const expected = quickEditWebcamPlacementAt(content.webcam, sourceTime);
      const actual = quickEditWebcamPlacementAt(projected, resultTime);
      expect
        .soft(actual.x, `layout at retained source frame ${sourceTime}`)
        .toBeCloseTo(expected.x, 6);
    }
  });

  it('restores camera visibility for the original hidden span when the Cut is removed', () => {
    const current = replayReviewHistory(cutOperations(true), 3, source, content);
    const camera = projectReviewWebcam(
      current.advancedContent.webcam,
      buildReviewTimeMap(source.duration, current.edits)
    )!;
    expect(quickEditWebcamFrameAt(camera, 3, 12, 3)).toBeNull();
    expect(quickEditWebcamFrameAt(camera, 3.4, 12, 3.4)).not.toBeNull();
  });
});

it('replays editBatch atomically with one undo/redo and rolls back on mid-batch before-mismatch', () => {
  const cut = {
    id: 'cut-b',
    kind: 'cut' as const,
    start: 1,
    end: 2,
    requestedStart: 1,
    requestedEnd: 2,
  };
  const speed = {
    id: 'speed-b',
    kind: 'speed' as const,
    start: 4,
    end: 6,
    requestedStart: 4,
    requestedEnd: 6,
    rate: 2 as const,
    audio: 'speed' as const,
  };
  const freeze = {
    id: 'freeze-b',
    kind: 'freeze' as const,
    start: 8,
    end: 8,
    requestedStart: 8,
    requestedEnd: 8,
    duration: 1.5,
    frameTime: 7.96,
    frameDuration: 0.04,
  };
  const keepCut = {
    id: 'cut-keep',
    kind: 'cut' as const,
    start: 10,
    end: 11,
    requestedStart: 10,
    requestedEnd: 11,
  };
  const base = createQuickEditAdvancedContent();
  base.zoom.enabled = true;
  base.zoom.regions = [createQuickEditZoomRegion({ id: 'z1', at: 5, duration: 1 })];
  const flags = {
    ...CANONICAL_REVIEW_EDIT_FLAGS,
    preserveResultText: true as const,
  };
  const addOps: ReviewOperation[] = [
    { id: 'add-1', at: 1, target: 'edit', before: null, after: cut, ...flags },
    { id: 'add-2', at: 2, target: 'edit', before: null, after: speed, ...flags },
    { id: 'add-3', at: 3, target: 'edit', before: null, after: freeze, ...flags },
    { id: 'add-4', at: 4, target: 'edit', before: null, after: keepCut, ...flags },
  ];
  const beforeBatch = replayReviewHistory(addOps, 4, source, base);
  expect(beforeBatch.edits.map((edit) => edit.id)).toEqual([
    'cut-b',
    'cut-keep',
    'freeze-b',
    'speed-b',
  ]);

  const batchOp: ReviewOperation = {
    id: 'batch-del',
    at: 5,
    target: 'editBatch',
    operations: [
      { before: cut, after: null },
      { before: speed, after: null },
      { before: freeze, after: null },
    ],
    ...flags,
  };
  const sequentialOps: ReviewOperation[] = [
    { id: 'seq-1', at: 5, target: 'edit', before: cut, after: null, ...flags },
    { id: 'seq-2', at: 6, target: 'edit', before: speed, after: null, ...flags },
    { id: 'seq-3', at: 7, target: 'edit', before: freeze, after: null, ...flags },
  ];

  const afterBatch = replayReviewHistory([...addOps, batchOp], 5, source, base);
  const afterSequential = replayReviewHistory([...addOps, ...sequentialOps], 7, source, base);
  expect(afterBatch.edits).toEqual([keepCut]);
  expect(afterBatch).toEqual(afterSequential);

  // Single undo restores all 3 edits and consistent advancedContent; single redo removes all 3 again.
  const afterUndo = replayReviewHistory([...addOps, batchOp], 4, source, base);
  expect(afterUndo).toEqual(beforeBatch);
  const afterRedo = replayReviewHistory([...addOps, batchOp], 5, source, base);
  expect(afterRedo).toEqual(afterBatch);

  // Mid-batch before-mismatch throws ReviewHistoryError and leaves input document untouched.
  const snapshotBeforeFailure = structuredClone(beforeBatch);
  const failingBatch: ReviewOperation = {
    id: 'batch-bad',
    at: 6,
    target: 'editBatch',
    operations: [
      { before: cut, after: null },
      { before: { ...speed, rate: 4 as const }, after: null },
    ],
    ...flags,
  };
  expect(() => applyReviewOperation(beforeBatch, failingBatch, source)).toThrow(ReviewHistoryError);
  expect(beforeBatch).toEqual(snapshotBeforeFailure);
});

it('replays mixed Cut+text and Speed+focus with atomic undo/redo and rollback', async () => {
  const { createReviewAnnotationTextClip } = await import('./annotation-effects/text-animation');
  const { createReviewTimelineDeleteOperation } = await import('./document');
  const cut = {
    id: 'cut-m',
    kind: 'cut' as const,
    start: 1,
    end: 2,
    requestedStart: 1,
    requestedEnd: 2,
  };
  const speed = {
    id: 'speed-m',
    kind: 'speed' as const,
    start: 4,
    end: 6,
    requestedStart: 4,
    requestedEnd: 6,
    rate: 2 as const,
    audio: 'speed' as const,
  };
  const clipRemoved = createReviewAnnotationTextClip('text-del', 'Delete me', 3, 5, 0);
  const clipKept = createReviewAnnotationTextClip('text-keep', 'Keep me', 7, 9, 1);
  const zoomRemoved = createQuickEditZoomRegion({ id: 'z-del', at: 4.5, duration: 1 });
  const zoomKept = createQuickEditZoomRegion({ id: 'z-keep', at: 8, duration: 1 });
  const base = createQuickEditAdvancedContent();
  base.zoom.enabled = true;
  base.zoom.regions = [zoomRemoved, zoomKept];
  base.annotationEffects = {
    enabled: true,
    instances: [],
    textClips: [clipRemoved, clipKept],
  };
  const flags = {
    ...CANONICAL_REVIEW_EDIT_FLAGS,
    preserveResultText: true as const,
  };
  const seedOps: ReviewOperation[] = [
    { id: 'add-cut', at: 1, target: 'edit', before: null, after: cut, ...flags },
    { id: 'add-speed', at: 2, target: 'edit', before: null, after: speed, ...flags },
  ];
  const beforeMixed = replayReviewHistory(seedOps, 2, source, base);

  // 1. Cut + text annotation mixed delete: project Cut removal first, then remove selected textClip.
  const projectedCut = applyReviewOperation(
    beforeMixed,
    { id: 'proj-cut', at: 3, target: 'edit', before: cut, after: null, ...flags },
    source
  );
  const afterCutText = {
    ...projectedCut.advancedContent,
    annotationEffects: {
      ...projectedCut.advancedContent.annotationEffects!,
      textClips: projectedCut.advancedContent.annotationEffects!.textClips!.filter(
        (clip) => clip.id !== 'text-del'
      ),
    },
  };
  const cutTextOp: ReviewOperation = {
    ...createReviewTimelineDeleteOperation({
      id: 'mixed-cut-text',
      at: 3,
      edits: [cut],
      before: projectedCut.advancedContent,
      after: afterCutText,
    })!,
    ...flags,
  };
  const afterMixed1 = replayReviewHistory([...seedOps, cutTextOp], 3, source, base);
  expect(afterMixed1.edits).toEqual([speed]);
  expect(afterMixed1.advancedContent.annotationEffects?.textClips?.map((c) => c.id)).toEqual([
    'text-keep',
  ]);
  expect(afterMixed1.advancedContent.zoom.regions.map((r) => r.id)).toEqual(['z-del', 'z-keep']);
  expect(replayReviewHistory([...seedOps, cutTextOp], 2, source, base)).toEqual(beforeMixed);
  expect(replayReviewHistory([...seedOps, cutTextOp], 3, source, base)).toEqual(afterMixed1);

  // 2. Speed + focus mixed delete: project Speed removal first, then remove selected zoom region.
  const projectedSpeed = applyReviewOperation(
    afterMixed1,
    { id: 'proj-speed', at: 4, target: 'edit', before: speed, after: null, ...flags },
    source
  );
  const afterSpeedZoom = {
    ...projectedSpeed.advancedContent,
    zoom: {
      ...projectedSpeed.advancedContent.zoom,
      regions: projectedSpeed.advancedContent.zoom.regions.filter((r) => r.id !== 'z-del'),
    },
  };
  const speedZoomOp: ReviewOperation = {
    ...createReviewTimelineDeleteOperation({
      id: 'mixed-speed-zoom',
      at: 4,
      edits: [speed],
      before: projectedSpeed.advancedContent,
      after: afterSpeedZoom,
    })!,
    ...flags,
  };
  const history = [...seedOps, cutTextOp, speedZoomOp];
  const afterMixed2 = replayReviewHistory(history, 4, source, base);
  expect(afterMixed2.edits).toEqual([]);
  expect(afterMixed2.advancedContent.zoom.regions.map((r) => r.id)).toEqual(['z-keep']);
  expect(afterMixed2.advancedContent.annotationEffects?.textClips?.map((c) => c.id)).toEqual([
    'text-keep',
  ]);
  expect(replayReviewHistory(history, 3, source, base)).toEqual(afterMixed1);
  expect(replayReviewHistory(history, 4, source, base)).toEqual(afterMixed2);

  // 3. Atomic rollback on before-mismatch in advancedContent after edit deletion.
  const snapshotBefore = structuredClone(beforeMixed);
  const badMixed: ReviewOperation = {
    ...cutTextOp,
    id: 'bad-mixed',
    before: base,
  };
  expect(() => applyReviewOperation(beforeMixed, badMixed, source)).toThrow(ReviewHistoryError);
  expect(beforeMixed).toEqual(snapshotBefore);
});

it('avoids redundant immutability and equality walks on ordinary non-audio advancedContent changes', () => {
  const before = createQuickEditAdvancedContent();
  before.zoom = {
    enabled: true,
    regions: [createQuickEditZoomRegion({ id: 'z1', at: 1, duration: 2, endMax: 12 })],
  };
  const after: QuickEditAdvancedContent = {
    ...before,
    zoom: {
      ...before.zoom,
      regions: [
        {
          ...before.zoom.regions[0]!,
          transform: { ...before.zoom.regions[0]!.transform, scale: 2.5 },
        },
      ],
    },
  };

  const isFrozenSpy = vi.spyOn(Object, 'isFrozen');
  const keysSpy = vi.spyOn(Object, 'keys');
  try {
    const operation = createReviewAdvancedContentOperation({
      id: 'non-audio-zoom-scale',
      at: 1,
      before,
      after,
    });
    expect(operation).toEqual({
      id: 'non-audio-zoom-scale',
      at: 1,
      target: 'advancedContent',
      before,
      after,
    });
    expect(isFrozenSpy.mock.calls.length).toBeLessThanOrEqual(1);
    expect(keysSpy.mock.calls.filter(([target]) => target === after).length).toBeLessThanOrEqual(1);
  } finally {
    isFrozenSpy.mockRestore();
    keysSpy.mockRestore();
  }

  // Parity: pure sourceAudio gain/mute compacts, compound stays advancedContent, no-op returns null.
  const gainOnlyAfter: QuickEditAdvancedContent = {
    ...before,
    audio: { ...before.audio, original: { ...before.audio.original, muted: true, volume: 0.4 } },
  };
  expect(
    createReviewAdvancedContentOperation({
      id: 'gain-only',
      at: 2,
      before,
      after: gainOnlyAfter,
    })
  ).toEqual({
    id: 'gain-only',
    at: 2,
    target: 'sourceAudio',
    before: { muted: false, volume: 1 },
    after: { muted: true, volume: 0.4 },
  });
  expect(
    createReviewAdvancedContentOperation({
      id: 'compound',
      at: 3,
      before,
      after: { ...gainOnlyAfter, zoom: after.zoom },
    })
  ).toEqual({
    id: 'compound',
    at: 3,
    target: 'advancedContent',
    before,
    after: { ...gainOnlyAfter, zoom: after.zoom },
  });
  expect(
    createReviewAdvancedContentOperation({
      id: 'noop',
      at: 4,
      before,
      after: structuredClone(before),
    })
  ).toBeNull();
});

it('keeps timeline audio intact across cuts, speed, holds and retry after overflow', () => {
  const baseline = createQuickEditAdvancedContent();
  const clip = {
    id: 'song',
    assetId: 'track',
    timelineStart: 2,
    sourceOffset: 0.25,
    duration: 8.69,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
    binding: 'timeline' as const,
    timeDomain: 'result' as const,
  };
  baseline.audio.music = [clip];
  baseline.audio.voiceover = [{ ...clip, id: 'speech', tempo: 1.25 }];
  const recording = { ...source, duration: 16 };
  const operation = (after: ReviewDocument['edits'][number]): ReviewOperation => ({
    ...CANONICAL_REVIEW_EDIT_FLAGS,
    id: 'change',
    at: 1,
    target: 'edit',
    before: null,
    after,
  });
  const range = (start: number, end: number) => ({
    id: 'part',
    start,
    end,
    requestedStart: start,
    requestedEnd: end,
  });
  const before = structuredClone(baseline);
  const tooLong = operation({ kind: 'cut', ...range(2, 8) });
  expect(() => replayReviewHistory([tooLong], 1, recording, baseline)).toThrow(
    'audio-outside-timeline'
  );
  expect(baseline).toEqual(before);
  for (const start of [0.5, 3]) {
    const interval = range(start, start === 3 ? 7.85 : 1.5);
    for (const change of [
      operation({ kind: 'cut', ...interval }),
      operation({ kind: 'speed', ...interval, rate: 2, audio: 'speed' }),
      operation({
        kind: 'freeze',
        ...range(start, start),
        duration: 2,
        frameTime: start - 0.02,
        frameDuration: 0.04,
      }),
    ]) {
      for (const cursor of [1, 0, 1]) {
        const { audio } = replayReviewHistory(
          [change],
          cursor,
          recording,
          baseline
        ).advancedContent;
        expect(audio.music).toEqual([clip]);
        expect(audio.voiceover).toEqual(before.audio.voiceover);
        expect(projectReviewVoiceover(audio.voiceover, audio.voiceoverSegments)).toMatchObject([
          { timelineStart: 2, duration: 8.69 / 1.25, playbackRate: 1.25, sourceOffset: 0.25 },
        ]);
      }
    }
  }
});

it('keeps timeline focus fixed across cuts, speed, holds and retry after overflow', () => {
  const baseline = createQuickEditAdvancedContent();
  const camera = {
    ...createQuickEditZoomRegion({ id: 'camera', at: 2, duration: 4 }),
    timeDomain: 'result' as const,
    binding: 'timeline' as const,
  };
  baseline.zoom.regions = [camera];
  const recording = { ...source, duration: 10 };
  const operation = (after: ReviewDocument['edits'][number]): ReviewOperation => ({
    ...CANONICAL_REVIEW_EDIT_FLAGS,
    id: 'change',
    at: 1,
    target: 'edit',
    before: null,
    after,
  });
  const range = (start: number, end: number) => ({
    id: 'part',
    start,
    end,
    requestedStart: start,
    requestedEnd: end,
  });
  const apply = (change: ReviewOperation, cursor: number) =>
    replayReviewHistory([change], cursor, recording, baseline).advancedContent.zoom.regions;
  const before = structuredClone(camera);
  expect(() => apply(operation({ kind: 'cut', ...range(1, 7) }), 1)).toThrow(
    'focus-outside-timeline'
  );
  for (const change of [
    operation({ kind: 'cut', ...range(0, 1) }),
    operation({ kind: 'speed', ...range(3, 5), rate: 2, audio: 'speed' }),
    operation({
      kind: 'freeze',
      ...range(3, 3),
      duration: 2,
      frameTime: 2.98,
      frameDuration: 0.04,
    }),
  ])
    for (const cursor of [1, 0, 1]) expect(apply(change, cursor)).toEqual([before]);
});

it.each([false, true])(
  'refuses a recut that moves a recording shot into a fixed shot (3D %s)',
  (spatial) => {
    const baseline = createQuickEditAdvancedContent();
    const region = (id: string, at: number) => ({
      ...createQuickEditZoomRegion({ id, at, duration: 2 }),
      timeDomain: 'result' as const,
      ...(spatial ? { effect: '3d' as const } : {}),
    });
    baseline.zoom.regions = [{ ...region('fixed', 2), binding: 'timeline' }, region('moving', 5)];
    const cut: ReviewOperation = {
      ...CANONICAL_REVIEW_EDIT_FLAGS,
      id: 'change',
      at: 1,
      target: 'edit',
      before: null,
      after: { kind: 'cut', id: 'part', start: 0, end: 2, requestedStart: 0, requestedEnd: 2 },
    };
    expect(() => replayReviewHistory([cut], 1, { ...source, duration: 10 }, baseline)).toThrow(
      'focus-binding-conflict'
    );
  }
);

it('keeps timeline graphics through cuts, speed, holds and undo and refuses overflow', async () => {
  const { createReviewAnnotationTextClip } = await import('./annotation-effects/text-animation');
  const { createReviewRectangle } = await import('./annotation-effects/shape');
  const baseline = createQuickEditAdvancedContent();
  baseline.annotationEffects = {
    enabled: true,
    instances: [],
    shapeClips: [{ ...createReviewRectangle(2, 6, 0), binding: 'timeline' }],
    textClips: [
      { ...createReviewAnnotationTextClip('fixed', 'Title', 2, 6, 1), binding: 'timeline' },
    ],
  };
  const recording = { ...source, duration: 10 };
  const operation = (after: ReviewDocument['edits'][number]): ReviewOperation => ({
    ...CANONICAL_REVIEW_EDIT_FLAGS,
    id: 'change',
    at: 1,
    target: 'edit',
    before: null,
    after,
  });
  const range = (start: number, end: number) => ({
    id: 'part',
    start,
    end,
    requestedStart: start,
    requestedEnd: end,
  });
  const apply = (change: ReviewOperation, cursor: number) =>
    replayReviewHistory([change], cursor, recording, baseline).advancedContent.annotationEffects;
  const before = structuredClone(baseline.annotationEffects);
  expect(() => apply(operation({ kind: 'cut', ...range(1, 7) }), 1)).toThrow(
    expect.objectContaining({ reason: 'text-invalid' })
  );
  for (const change of [
    operation({ kind: 'cut', ...range(0, 1) }),
    operation({ kind: 'speed', ...range(3, 5), rate: 2, audio: 'speed' }),
    operation({
      kind: 'freeze',
      ...range(3, 3),
      duration: 2,
      frameTime: 2.98,
      frameDuration: 0.04,
    }),
  ])
    for (const cursor of [1, 0, 1]) expect(apply(change, cursor)).toEqual(before);
});

it('admits timeline focus to the end of B after A and retains it across a shortened baseline', () => {
  const a = sequenceFixture();
  const sequence = editSequence(
    a,
    {
      kind: 'insert',
      newTrack: false,
      trackId: 'screen',
      time: 12,
      ripple: true,
      source: { ...a.sources[0]!, duration: 4, id: 'B', assetId: 'other', mediaId: 'media-B' },
    },
    () => crypto.randomUUID()
  );
  const before = createQuickEditAdvancedContent();
  const base = {
    advancedContent: before,
    canvasComments: [],
    annotations: [],
    edits: [],
    sequence,
  };
  const add = (start: number): ReviewOperation => ({
    target: 'advancedContent',
    id: 'focus',
    at: 1,
    before,
    after: {
      ...before,
      zoom: {
        ...before.zoom,
        regions: [
          {
            ...createQuickEditZoomRegion({ id: 'in-B', at: start, duration: 1 }),
            binding: 'timeline',
          },
        ],
      },
    },
  });
  expect(() => applyReviewOperation(base, add(16), source)).toThrow('focus-outside-timeline');
  const longer = applyReviewOperation(base, add(14), source);
  const clip = sequence.tracks[0]!.clips[1]!;
  const removed = planSequenceEdit(
    sequence,
    { kind: 'remove', trackId: 'screen', clipId: clip.id, ripple: false },
    () => crypto.randomUUID()
  )!;
  const shorter = applyReviewOperation(
    longer,
    { target: 'sequence', action: 'remove', id: 'shorten', at: 2, change: removed.change },
    source
  );
  expect(replayReviewHistory([], 0, source, shorter)).toEqual(shorter);
  expect(shorter.advancedContent.zoom.regions[0]!.start).toBe(14);
  expect(source.duration).toBe(12);
});

it('replays a curve-only revision and retains a privacy clock after speed removal', () => {
  const ramp = {
    version: 1,
    mode: 'speed',
    sourceStart: 2,
    sourceEnd: 10,
    seconds: 2.45,
    inSeconds: 0.4,
    outSeconds: 0.8,
    curve: 'smooth',
    windowStart: 0,
    windowEnd: 2.45,
  };
  const speed = {
    id: 'v',
    start: 2,
    end: 10,
    requestedStart: 2,
    requestedEnd: 10,
    kind: 'speed',
    rate: 4,
    audio: 'speed',
    ramp,
  };
  const changed = { ...speed, ramp: { ...ramp, curve: 'linear' } };
  const visualAnchor = [
    { start: 2, end: 3, offset: 0, rate: 4, ramp: { ...ramp, windowEnd: 0.4 } },
  ];
  const shape = { ...createReviewPrivacy(2, 2.4, 0, 'cover'), visualAnchor };
  const advancedContent = {
    ...createQuickEditAdvancedContent(),
    annotationEffects: { enabled: true, instances: [], shapeClips: [shape] },
  };
  const doc = { annotations: [], canvasComments: [], advancedContent, edits: [speed] };
  const baseline = parseReviewDocumentBaseline(doc, source.duration, readSpeedRamps)!;
  expect(baseline).toEqual(doc);
  expect(parseReviewDocumentBaseline({ ...doc, edits: [] }, 9, readSpeedRamps)).toBeNull();
  const history = [
    { id: 'curve', at: 1, target: 'edit', before: speed, after: changed },
    { id: 'remove', at: 2, target: 'edit', before: changed, after: null },
  ].map((entry) =>
    parseReviewOperation(
      { ...entry, ...CANONICAL_REVIEW_EDIT_FLAGS },
      source.duration,
      'retained',
      readSpeedRamps
    )!
  );
  for (const cursor of [0, 1, 2, 1, 2]) {
    const current = replayReviewHistory(history, cursor, source, baseline);
    expect(current.edits).toEqual(cursor === 2 ? [] : [cursor ? changed : speed]);
    const json = JSON.parse(JSON.stringify(current));
    expect(parseReviewDocumentBaseline(json, source.duration)).toBeNull();
    const restored = parseReviewDocumentBaseline(json, source.duration, readSpeedRamps)!;
    const mask = restored.advancedContent.annotationEffects!.shapeClips![0]!;
    expect(mask).toEqual(shape);
    const segments = buildReviewTimeMap(source.duration, restored.edits);
    const time = sourceToReviewResult(2.3125, segments)!;
    expect(resolveReviewVisualAnchorTime(mask.visualAnchor!, segments, time)).toBeCloseTo(0.2, 12);
  }
  expect(() => replayReviewHistory(history.slice(1), 1, source, baseline)).toThrow(
    ReviewHistoryError
  );
  const first = history[0]!;
  if (first.target !== 'edit' || first.before?.kind !== 'speed' || !first.before.ramp)
    throw new Error('missing-speed');
  const { ramp: retained, ...plain } = first.before;
  const before = { ramp: retained, ...plain };
  const broken = { ...before, ramp: { ...before.ramp, windowEnd: 1 } };
  expect(() => applyReviewOperation(baseline, { ...first, before, after: broken }, source)).toThrow(
    ReviewHistoryError
  );
  expect(applyReviewOperation(baseline, { ...first, before }, source).edits).toEqual([changed]);
  const constant = applyReviewOperation(baseline, { ...first, before, after: plain }, source);
  expect(constant.edits).toEqual([plain]);
  const restore = { ...first, before: plain, after: before };
  expect(applyReviewOperation(constant, restore, source).edits).toEqual([before]);
  const draft = { ...plain, [speedRamp]: SpeedRamp.create(retained, { mode: 'speed', rate: 4 }) };
  expect(
    parseReviewOperation({ ...restore, before: draft }, 12, 'retained', readSpeedRamps)
  ).toBeNull();
  for (const stale of [broken, draft, structuredClone(draft)]) {
    expect(() => applyReviewOperation(baseline, { ...first, before: stale }, source)).toThrow(
      ReviewHistoryError
    );
  }
  expect(() => applyReviewOperation(constant, { ...restore, before: draft }, source)).toThrow(
    ReviewHistoryError
  );
  expect(() => applyReviewOperation(constant, { ...restore, after: draft }, source)).toThrow(
    ReviewHistoryError
  );
  expect(baseline).toEqual(doc);
});
