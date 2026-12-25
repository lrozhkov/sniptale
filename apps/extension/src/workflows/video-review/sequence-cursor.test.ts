import { REVIEW_KEY_DEFAULT } from '../../features/video/project/action-feedback/key-animation';
import { expect, it, vi } from 'vitest';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { editSequence } from '../../features/video/review/montage/commands';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { patchReviewClicks } from '../../features/video/review/advanced/click-animation';
import { attachReviewRecordingWindow } from '../../features/video/review/telemetry';
import { resolveReviewInteractions } from '../../features/video/review/interaction-timeline';
import { canvasEvents, sequenceEventId } from '../../features/video/review/montage/events';
import { prepareSequenceExecution } from './sequence-frames';
import {
  createSequenceEvents,
  hasSequenceCursorOverlays,
  sequenceCursorOverlays,
} from './sequence-cursor';

const initial = sequenceFixture();
const source = initial.sources[0]!;
const b = { ...source, id: 'B', duration: 4, mediaId: 'media-B', assetId: 'asset-B' };
const id = sequenceEventId('first', 'cl');
const click = {
  ref: { kind: 'action' as const, id: 'cl' },
  eventType: 'CLICK',
  start: 7,
  end: 7,
  focusPoint: { x: 0.1, y: 0.5 },
};
const state = createQuickEditAdvancedState();
const ui = {
  ...state.ui,
  mode: 'advanced' as const,
  tracks: { ...state.ui.tracks, mouse: true, keyboard: true },
};
const content = {
  ...state,
  clickAnimations: patchReviewClicks([], [id], { effect: 'ripple', after: 1 }),
};
const signal = new AbortController().signal;

it('renders a source-local click and freezes its phase at the retained endpoint, never on B', async () => {
  let next = 0;
  const allocate = () => String(++next);
  const inserted = editSequence(
    initial,
    { kind: 'insert', newTrack: false, trackId: 'screen', source: b, time: 6, ripple: true },
    allocate
  );
  const middle = inserted.tracks[0]!.clips[1]!;
  const sequence = editSequence(
    inserted,
    {
      kind: 'join',
      trackId: 'screen',
      leftId: 'a1',
      rightId: middle.id,
      settings: { type: 'dissolve', before: 0.5, after: 0.5 },
    },
    allocate
  );
  const media = {
    read: vi.fn(async (key: string) => ({
      url: 'blob:source',
      file: new File([], 'source.webm'),
      index: async () => {
        throw new Error('unexpected index read');
      },
      source: key === 'A' ? source : b,
      history: async () => ({
        historyProject: null,
        telemetry: attachReviewRecordingWindow(
          {
            actionEvents: [],
            signals: [],
            cursorTrack: null,
            createdAt: 1,
            updatedAt: 1,
            recordingId: key,
            captureMode: null,
            viewport: null,
          },
          { markers: [click, { ...click, start: 5.8, end: 5.8 }] }
        ),
      }),
    })),
  };
  const { projection, layerContext } = prepareSequenceExecution(
    sequence,
    source,
    media,
    content,
    [],
    ui
  );
  const events = createSequenceEvents();
  const context = layerContext!;
  const frame = (time: number) => projection.frameAt(time).layers[0]!;
  const sample = frame(11.25);
  expect(hasSequenceCursorOverlays(sample, context)).toBe(true);
  expect(hasSequenceCursorOverlays(sample, { ...context, ui: { ...ui, mode: 'basic' } })).toBe(
    false
  );
  expect(
    hasSequenceCursorOverlays(sample, {
      ...context,
      ui: { ...ui, outputVisibility: { mouse: false } },
    })
  ).toBe(false);
  const result = await sequenceCursorOverlays(sample, 11.25, context, signal, events);
  expect(result.clicks).toMatchObject([{ id, anchor: 11, point: click.focusPoint }]);
  expect((await sequenceCursorOverlays(frame(7), 7, context, signal, events)).clicks).toEqual([]);
  const join = frame(6.2).join!;
  const retained = await sequenceCursorOverlays(join.left, 6.2, context, signal, events);
  expect(retained.clicks).toHaveLength(1);
  expect(6.2 - retained.clicks[0]!.anchor).toBeCloseTo(0.2, 9);
  expect((await sequenceCursorOverlays(join.right, 6.2, context, signal, events)).clicks).toEqual(
    []
  );
  expect(media.read.mock.calls.map(([key]) => key)).toEqual(['A', 'B']);
  events.dispose();
});

it('positions an authored cursor on its own clip without reading recorded events', async () => {
  const sequence = sequenceFixture();
  const clip = sequence.tracks[0]!.clips[0]!;
  clip.bindings = [
    {
      id: 'bound',
      kind: 'cursor',
      itemId: 'pointer',
      position: 'layer',
      time: 'material',
      anchor: [{ start: 1, end: 3, offset: 0, rate: 1 }],
    },
  ];
  const read = vi.fn();
  const { projection, layerContext } = prepareSequenceExecution(
    sequence,
    source,
    { read },
    {
      ...content,
      clickAnimations: [],
      cursorMotions: [
        {
          id: 'pointer',
          start: 1,
          end: 3,
          timeDomain: 'result',
          enabled: true,
          shape: 'arrow',
          size: 64,
          color: '#000000',
          outline: '#ffffff',
          shadow: false,
          easing: 'linear',
          points: [
            { id: 'a', at: 0, x: 0.1, y: 0.2 },
            { id: 'b', at: 1, x: 0.5, y: 0.5 },
          ],
        },
      ],
      cursorMotionEnabled: true,
    },
    undefined,
    { ...ui, tracks: { ...ui.tracks, cursorMotion: true } }
  );
  const sample = projection.frameAt(2).layers[0]!;
  const events = createSequenceEvents();
  try {
    expect(hasSequenceCursorOverlays(sample, layerContext!)).toBe(true);
    const overlay = await sequenceCursorOverlays(sample, 2, layerContext!, signal, events);
    expect(overlay.cursorMotions).toMatchObject([
      { id: 'pointer', start: 1, end: 3, timeDomain: 'result' },
    ]);
    expect(overlay.clicks).toEqual([]);
    expect(read).not.toHaveBeenCalled();
  } finally {
    events.dispose();
  }
});

it.each([true, false])(
  'keeps the ripple tail of a retimed press on its own layer when enabled=%s',
  async (enabled) => {
    const press = {
      family: 'mouse' as const,
      id: 'manual',
      label: 'Click',
      start: 1,
      end: 1.2,
      timeDomain: 'result' as const,
      x: 0.25,
      y: 0.5,
      button: 0,
    };
    const ref = { kind: 'action' as const, id: press.id };
    const interactionTimeline = {
      presses: [press, { ...press, id: 'key', family: 'keyboard' as const, label: 'K' }],
      overrides: [{ ref, start: 2, end: 2.2, enabled, timeDomain: 'result' as const }],
    };
    let next = 0;
    const sequence = editSequence(
      sequenceFixture(),
      { kind: 'insert', newTrack: true, trackId: 'other', source: b, time: 0, ripple: false },
      () => String(++next)
    );
    sequence.tracks.find((track) => track.id === 'screen')!.bindings = [
      { id: 'bound', kind: 'press', itemId: press.id, position: 'layer', time: 'project' },
      { id: 'bound-key', kind: 'press', itemId: 'key', position: 'layer', time: 'project' },
    ];
    const media = {
      read: async (key: string) => ({
        url: 'blob:source',
        file: new File([], 'source.webm'),
        index: async () => {
          throw new Error('index');
        },
        source: key === 'A' ? source : b,
        history: async () => ({ historyProject: null, telemetry: null }),
      }),
    };
    const { projection, layerContext } = prepareSequenceExecution(
      sequence,
      source,
      media,
      {
        ...content,
        interactionTimeline,
        keyAnimations: [{ ...REVIEW_KEY_DEFAULT, id: 'key', enabled: true, after: 0.6 }],
        clickAnimations: patchReviewClicks([], [press.id], { effect: 'ripple', after: 0.6 }),
      },
      [],
      ui
    );
    const events = createSequenceEvents();
    const held = prepareSequenceExecution(
      {
        ...sequence,
        composition: {
          initial: {
            items: [
              {
                id: 'screen',
                fragment: { sourceId: source.id, start: 0, end: 1, mode: 'hold' },
              },
            ],
          },
          points: [],
        },
      },
      source,
      media,
      layerContext!.content,
      [],
      ui
    );
    // A visible composition fragment can run over a hole in the original track.
    const gap = prepareSequenceExecution(
      {
        ...held.sequence,
        tracks: held.sequence.tracks.map((track) =>
          track.id === 'screen'
            ? { ...track, clips: track.clips.map((clip) => ({ ...clip, start: 3 })) }
            : track
        ),
      },
      source,
      media,
      layerContext!.content,
      [],
      ui
    );
    for (const time of [1.1, 2.3]) {
      const sample = gap.projection
        .frameAt(time)
        .layers.find((layer) => layer.trackId === 'screen')!;
      expect(sample.laneSample).toBeNull();
      const result = await sequenceCursorOverlays(sample, time, gap.layerContext!, signal, events);
      expect(result.keys.map((cue) => cue.label)).toEqual(time === 1.1 ? ['K'] : []);
      expect(result.clicks.map((cue) => cue.anchor)).toEqual(time === 2.3 && enabled ? [2] : []);
    }
    for (const time of [1.1, 2.1, 2.3, 2.7]) {
      const { layers } = projection.frameAt(time);
      expect(layers).toHaveLength(2);
      for (const layer of layers) {
        const { clicks, keys } = await sequenceCursorOverlays(
          layer,
          time,
          layerContext!,
          signal,
          events
        );
        expect(keys.map((cue) => cue.label)).toEqual(
          layer.source.id === 'A' && time === 1.1 ? ['K'] : []
        );
        if (layer.trackId === 'screen') {
          const fragment = held.projection
            .frameAt(time)
            .layers.find((l) => l.trackId === 'screen')!;
          const result = await sequenceCursorOverlays(
            fragment,
            time,
            held.layerContext!,
            signal,
            events
          );
          expect(result.keys).toEqual(keys);
          expect(result.clicks).toEqual(clicks);
        }
        const muted = await sequenceCursorOverlays(
          { ...layer, hiddenLanes: ['keyboard', 'mouse'] },
          time,
          layerContext!,
          signal,
          events
        );
        expect(muted.keys).toEqual([]);
        expect(muted.clicks).toEqual([]);
        expect(clicks.map((c) => c.anchor)).toEqual(
          enabled && layer.source.id === 'A' && time >= 2 && time < 2.6 ? [2] : []
        );
      }
    }
    events.dispose();
  }
);

it('renders retained result-time click and key overrides after dragging away from the captured run', async () => {
  let next = 0;
  const sequence = editSequence(
    sequenceFixture(),
    { kind: 'insert', newTrack: false, trackId: 'screen', source: b, time: 6, ripple: true },
    () => String(++next)
  );
  const key = sequenceEventId('first', 'key');
  const overrides = (['mouse', 'keyboard'] as const).map((family) => {
    const item = family === 'mouse' ? id : key;
    return {
      ref: { kind: 'action' as const, id: item },
      source: { id: item, family, label: 'K', start: 11, end: 11.2, button: 0, x: 0.3, y: 0.4 },
      sourceRange: { start: 11, end: 11.2 },
      timeDomain: 'result' as const,
      start: 2,
      end: 2.2,
      enabled: true,
      visualAnchor: [{ start: 2, end: 2.2, offset: 0, rate: 1 }],
    };
  });
  const state = {
    ...content,
    interactionTimeline: { presses: [], overrides },
    keyAnimations: [{ ...REVIEW_KEY_DEFAULT, id: key, enabled: true }],
  };
  const { projection, layerContext } = prepareSequenceExecution(
    sequence,
    source,
    { read: vi.fn() },
    state,
    [],
    ui
  );
  const events = createSequenceEvents('live');
  const read = vi.spyOn(events, 'read').mockResolvedValue(null);
  const frame = (time: number) => projection.frameAt(time).layers[0]!;
  try {
    const sample = frame(2.1);
    const overlay = await sequenceCursorOverlays(sample, 2.1, layerContext!, signal, events);
    expect(overlay.clicks).toMatchObject([{ id, anchor: 2, point: { x: 0.3, y: 0.4 } }]);
    expect(overlay.keys.map((cue) => cue.label)).toEqual(['K']);
    const retained = resolveReviewInteractions([], state.interactionTimeline);
    expect(canvasEvents(sequence, retained, state.interactionTimeline)).toEqual([]);
    expect(canvasEvents(undefined, retained, state.interactionTimeline)).toEqual(retained);
    expect(read).not.toHaveBeenCalled();
    const hidden = await sequenceCursorOverlays(
      { ...sample, hiddenLanes: ['keyboard', 'mouse'] },
      2.1,
      layerContext!,
      signal,
      events
    );
    expect(hidden).toMatchObject({ clicks: [], keys: [] });
    expect(
      await sequenceCursorOverlays(frame(11), 11, layerContext!, signal, events)
    ).toMatchObject({ clicks: [], keys: [] });
  } finally {
    events.dispose();
  }
});
