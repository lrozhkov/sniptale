import { projectReviewFocus } from './focus-edits';
import {
  projectReviewAnnotationEffect,
  sampleReviewAnnotationEffect,
} from './annotation-effects/timing';
import { projectReviewCursorMotions } from './timeline-placement';
import { evaluateCursorMotion } from '../project/cursor-motion';
import { createQuickEditZoomRegion } from './advanced/zoom';
import { createQuickEditWatermark } from '../project/scene/watermark';
import { reviewAdvancedContentBaseline } from './document';
import { projectReviewVoiceover } from './voiceover-edits';
import { buildReviewTimeMap, createReviewDisplayMap } from './timeline';
import { anchorReviewVisualDisplay } from './visual-anchor';
import {
  createQuickEditSourceStyle,
  projectQuickEditSourceStyles,
  resolveQuickEditSourceStyleSliceAtTime,
} from './advanced/source-style';
import { describe, expect, it, vi } from 'vitest';
import {
  applyReviewOperation,
  createReviewAdvancedContentOperation,
  replayReviewHistory,
  ReviewHistoryError,
} from './document';
import { createQuickEditAdvancedContent } from './advanced/defaults';
import type { QuickEditAdvancedContent } from './advanced/types';
import { createCanvasComment } from './comments';
import { parseReviewOperation } from './validation';
import type { ReviewAnnotation, ReviewOperation, ReviewSource } from './types';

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
    const cut: ReviewOperation = {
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
          after: { id: 'd', kind: 'cut', start: 4, end: 12, requestedStart: 4, requestedEnd: 12 },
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
    expect(sampleReviewAnnotationEffect(effect, 1, 3.5)?.progress).toBeCloseTo(0.25, 9);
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
      expect(sampleReviewAnnotationEffect(restoredEffect, 1, 4)?.progress).toBeCloseTo(0.5, 9);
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
