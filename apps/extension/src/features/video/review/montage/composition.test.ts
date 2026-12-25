import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import { expect, it } from 'vitest';
import { createQuickEditAdvancedContent, createQuickEditAdvancedState } from '../advanced/defaults';
import { resolveQuickEditEffectiveState } from '../advanced/effective';
import { projectSequenceVisuals } from './materials';
import { computeCompositionLayout } from '../advanced/scene';
import {
  validateComposition,
  compositionOf,
  updateCompositionPosition,
  withScene,
} from './composition';
import { applySequenceChange, planSequenceEdit } from './history';
import { parseReviewSequence, parseSequenceChange } from './parser';
import { createSequenceProjection } from './projection';
import { sequenceFixture } from './test-support';

const source = sequenceFixture();
const first = source.tracks[0]!;
const tracks = ['one', 'two', 'three', 'four'].map((id) => ({
  ...first,
  id,
  clips: [{ ...first.clips[0]!, id: 'clip-' + id, occurrenceId: 'occurrence-' + id }],
}));
const sequence = { ...source, tracks };
const grid = updateCompositionPosition(sequence, 'one', {
  ...first.position,
  layout: { kind: 'grid', partnerIds: ['two', 'three', 'four'] },
});
const value = withScene(grid, null, { padding: 0.05, gap: 0.02 });
const command = { kind: 'composition' as const, value };

it('reserves four cells and keeps the same pixel gap on both axes with one missing video', () => {
  const projection = createSequenceProjection({
    ...sequence,
    composition: value,
    tracks: tracks.map((track) =>
      track.id === 'two' ? { ...track, hidden: [{ start: 3, end: 5 }] } : track
    ),
  });
  const a = projection.frameAt(2).layers;
  const [one, two, three] = a.map((layer) => layer.placement);
  expect(one!.x * 1920).toBeCloseTo(54);
  expect(one!.y * 1080).toBeCloseTo(54);
  expect((two!.x - one!.x - one!.width) * 1920).toBeCloseTo(21.6);
  expect((three!.y - one!.y - one!.height) * 1080).toBeCloseTo(21.6);
  expect(projection.frameAt(4).layers.map((layer) => layer.placement)).toEqual(
    a.filter((layer) => layer.trackId !== 'two').map((layer) => layer.placement)
  );
});

it('refuses a locked layout and retries as one reversible operation', () => {
  const locked = {
    ...sequence,
    tracks: tracks.map((track) => ({ ...track, locked: track.id === 'four' })),
  };
  expect(() => planSequenceEdit(locked, command, () => 'unused')).toThrow('track-locked');
  const plan = planSequenceEdit(sequence, command, () => 'unused')!;
  const restored = parseReviewSequence(JSON.parse(JSON.stringify(plan.after)))!;
  const change = parseSequenceChange(JSON.parse(JSON.stringify(plan.change)))!;
  expect(restored).toEqual(plan.after);
  expect(applySequenceChange(restored, change, 'undo')).toEqual(sequence);
  expect(applySequenceChange(sequence, change, 'redo')).toEqual(restored);
});

it('combines coincident legacy points and restores their separate identities on undo', () => {
  const legacy = {
    ...sequence,
    tracks: tracks.map((track) => ({
      ...track,
      positions: [
        {
          ...track.position,
          id: track.id,
          time: 3,
          transition: { type: 'none' as const, duration: 0 },
        },
      ],
    })),
  };
  const shared = compositionOf(legacy);
  expect(shared.points).toHaveLength(1);
  expect(shared.points[0]?.items).toHaveLength(4);
  const plan = planSequenceEdit(legacy, { kind: 'composition', value: shared }, () => 'unused')!;
  expect(applySequenceChange(plan.after, plan.change, 'undo')).toEqual(legacy);
});

it('keeps the header inside its own cell without changing adjacent videos', () => {
  const projection = createSequenceProjection({
    ...sequence,
    composition: value,
    tracks: tracks.map((track) =>
      track.id === 'one'
        ? {
            ...track,
            styles: [
              {
                id: 'header',
                start: 2,
                end: 4,
                appearance: { windowHeader: DEFAULT_WINDOW_HEADER },
              },
            ],
          }
        : track
    ),
  });
  const before = projection.frameAt(1).layers;
  const during = projection.frameAt(3).layers;
  expect(during.map((layer) => layer.placement)).toEqual(before.map((layer) => layer.placement));
  expect(during[0]?.appearance.windowHeader).toEqual(DEFAULT_WINDOW_HEADER);
  expect(during.slice(1).every((layer) => !layer.appearance.windowHeader)).toBe(true);
  const output = { width: 800, height: 500 };
  const layout = computeCompositionLayout(
    {
      source: during[0]!.source,
      canvas: output,
      output,
      background: { enabled: false },
      windowHeader: during[0]!.appearance.windowHeader,
      camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
    },
    { fit: 'cover', zoom: 1, panX: 0, panY: 0 }
  );
  expect(layout.windowRect).toEqual({ x: 0, y: 0, ...output });
  expect(layout.visibleVideoRect!.y).toBeGreaterThan(0);
  expect(layout.visibleVideoRect!.height + layout.visibleVideoRect!.y).toBe(500);
});

it('keeps the surviving grid after deleting its owner and restores it on undo', () => {
  const before = { ...sequence, composition: value };
  const plan = planSequenceEdit(before, { kind: 'delete-track', trackId: 'one' }, () => 'unused')!;
  const layers = createSequenceProjection(plan.after).frameAt(2).layers;
  expect(layers.map((layer) => layer.trackId)).toEqual(['two', 'three', 'four']);
  expect(layers.every((layer) => layer.ownerId === 'two')).toBe(true);
  expect(applySequenceChange(plan.after, plan.change, 'undo')).toEqual(before);
});

it('keeps new videos and hidden intervals out of an explicit full-frame scene until its layout changes', () => {
  const full = updateCompositionPosition(
    { ...sequence, tracks: tracks.slice(0, 2) },
    'two',
    { ...first.position, layout: { kind: 'full' } },
    true
  );
  const expanded = {
    ...sequence,
    composition: full,
    tracks: tracks.map((track) =>
      track.id === 'two' ? { ...track, hidden: [{ start: 2, end: 3 }] } : track
    ),
  };
  const next = updateCompositionPosition(
    expanded,
    'three',
    {
      ...first.position,
      id: 'grid',
      time: 4,
      transition: { type: 'none', duration: 0 },
      layout: { kind: 'grid', partnerIds: ['one', 'two', 'four'] },
    },
    true
  );
  const restored = parseReviewSequence(
    JSON.parse(JSON.stringify({ ...expanded, composition: next }))
  )!;
  const view = createSequenceProjection(restored);
  expect(view.frameAt(1).layers.map((layer) => layer.trackId)).toEqual(['two']);
  expect(view.frameAt(2).layers).toEqual([]);
  expect(view.frameAt(4).layers).toHaveLength(4);
  expect(view.frameAt(3).layers.map((layer) => layer.trackId)).toEqual(['two']);
});

it('fits and transforms the header and video as one decorated window', () => {
  const output = { width: 500, height: 300 };
  const layout = computeCompositionLayout(
    {
      source: source.sources[0]!,
      canvas: output,
      output,
      windowHeader: DEFAULT_WINDOW_HEADER,
      background: { enabled: false },
      camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
    },
    { fit: 'contain', zoom: 1, panX: 0, panY: 0 }
  );
  const video = layout.visibleVideoRect!;
  expect(layout.contentRect).toEqual(layout.windowRect);
  expect(video.y).toBeGreaterThan(layout.windowRect.y);
  expect(video.x).toBe(layout.windowRect.x);
  expect(video.width).toBe(layout.windowRect.width);
  expect(video.y + video.height).toBeCloseTo(layout.windowRect.y + layout.windowRect.height);
});

it('keeps the window header on its video when an old canvas header and a selected style exist', () => {
  const montage = {
    ...sequence,
    composition: value,
    tracks: tracks.map((track) =>
      track.id === 'two'
        ? { ...track, appearance: { ...track.appearance, windowHeader: DEFAULT_WINDOW_HEADER } }
        : track
    ),
  };
  const legacy = { ...createQuickEditAdvancedContent(), windowHeader: DEFAULT_WINDOW_HEADER };
  expect(projectSequenceVisuals(montage, legacy).windowHeader).toBeUndefined();
  expect(projectSequenceVisuals(undefined, legacy).windowHeader).toEqual(DEFAULT_WINDOW_HEADER);
  const state = createQuickEditAdvancedState();
  const effective = resolveQuickEditEffectiveState(
    {
      ...state,
      ...legacy,
      ui: { ...state.ui, mode: 'advanced' },
      sourceStyles: [
        {
          id: 'selected',
          start: 0,
          end: 4,
          background: { enabled: false },
          visualAnchor: [{ start: 0, end: 4, rate: 1, offset: 0 }],
          windowHeader: DEFAULT_WINDOW_HEADER,
        },
      ],
    },
    undefined,
    montage
  );
  expect(effective.windowHeader).toBeUndefined();
  expect(effective.sourceStyles).toBeUndefined();
  expect(
    createSequenceProjection(montage)
      .frameAt(2)
      .layers.filter((layer) => layer.appearance.windowHeader)
      .map((layer) => layer.trackId)
  ).toEqual(['two']);
});

it.each(['ease-in-out', 'shrink'] as const)(
  'finishes the %s transition at the composition marker',
  (type) => {
    const next = updateCompositionPosition(
      { ...sequence, composition: grid },
      'two',
      {
        ...first.position,
        id: 'rows',
        time: 5,
        transition: { type, duration: 0.3 },
        layout: { kind: 'grid', partnerIds: ['one', 'three', 'four'] },
        gridFlow: 'rows',
        crop: { zoom: 2, panX: 0, panY: 0 },
      },
      true
    );
    const projection = createSequenceProjection({ ...sequence, composition: next });
    const boxes = (time: number) => projection.frameAt(time).layers.map((layer) => layer.placement);
    const final = boxes(6);
    expect(boxes(5)).toEqual(final);
    expect(boxes(5.01)).toEqual(final);
    expect(boxes(4.7)).toEqual(boxes(0));
    expect(boxes(4.85)).not.toEqual(boxes(0));
    expect(boxes(4.85)).not.toEqual(final);
    expect(projection.frameAt(5).layers.find((layer) => layer.trackId === 'two')?.crop.zoom).toBe(
      2
    );
  }
);

it('limits incoming motion to the previous marker and applies the first key at zero', () => {
  const points = [0, 0.1, 0.2].map((time, index) => ({
    ...grid.initial,
    id: String(index),
    time,
    padding: 0.1 * index,
    transition: { type: 'ease-in-out' as const, duration: 1 },
  }));
  const projection = createSequenceProjection({ ...sequence, composition: { ...grid, points } });
  const edge = (time: number) => projection.frameAt(time).layers[0]!.placement.y;
  expect(edge(0)).toBe(0);
  expect(edge(0.05)).toBeCloseTo(0.05);
  expect(edge(0.1)).toBeCloseTo(0.1);
  expect(edge(0.15)).toBeCloseTo(0.15);
  expect(edge(0.2)).toBeCloseTo(0.2);
});

it('reveals the split partner before the key and fades it out on return without changing source time', () => {
  const full = updateCompositionPosition(
    sequence,
    'one',
    { ...first.position, layout: { kind: 'full' } },
    true
  );
  const pair = updateCompositionPosition(
    { ...sequence, composition: full },
    'two',
    {
      ...first.position,
      id: 'pair',
      time: 4,
      layout: { kind: 'pair', partnerId: 'one' },
      split: 'right',
      transition: { type: 'ease-in-out', duration: 1 },
    },
    true
  );
  const back = updateCompositionPosition(
    { ...sequence, composition: pair },
    'one',
    {
      ...first.position,
      id: 'back',
      time: 7,
      layout: { kind: 'full' },
      transition: { type: 'ease-in-out', duration: 1 },
    },
    true
  );
  const view = createSequenceProjection({ ...sequence, composition: back });
  const at = (time: number, id: string) =>
    view.frameAt(time).layers.find((layer) => layer.trackId === id);
  expect(at(3, 'two')).toBeUndefined();
  expect(at(3.5, 'two')?.opacity).toBeCloseTo(0.5);
  expect(at(3.5, 'two')?.address.sourceTime).toBeCloseTo(3.5);
  expect(at(3.5, 'two')?.placement).toEqual(at(4, 'two')?.placement);
  expect(at(3.5, 'one')?.placement.width).toBeCloseTo((1 + at(4, 'one')!.placement.width) / 2);
  expect(at(3.5, 'one')?.element?.fit).toBe('cover');
  expect(at(3.99999, 'one')?.placement.width).toBeCloseTo(at(4, 'one')!.placement.width, 7);
  expect(at(4, 'two')?.opacity).toBe(1);
  expect(at(6.5, 'two')?.opacity).toBeCloseTo(0.5);
  expect(at(7, 'two')).toBeUndefined();
  expect(at(7, 'one')?.placement.width).toBe(1);
  expect(at(3.5, 'three')).toBeUndefined();
});

it('takes the visible members from the grid even with obsolete per-cell switches', () => {
  const mounted = {
    ...grid,
    initial: {
      ...grid.initial,
      items: grid.initial.items.map((item) =>
        item.id === 'two' ? { ...item, hidden: true } : item
      ),
    },
  };
  expect(
    createSequenceProjection({ ...sequence, composition: mounted }).frameAt(2).layers
  ).toHaveLength(4);
});

it('retains the common paint without a second padded shadow around the composite', () => {
  const content = {
    ...createQuickEditAdvancedContent(),
    background: {
      enabled: true as const,
      type: 'solid' as const,
      color: '#223344ff',
      layout: {
        padding: 40,
        cornerRadius: 12,
        blur: 6,
        shadow: { intensity: 70, color: '#000000ff' },
      },
    },
  };
  const projected = projectSequenceVisuals({ ...sequence, composition: grid }, content);
  expect(projected.background).toEqual({
    ...content.background,
    layout: { padding: 0, cornerRadius: 0, blur: 6 },
  });
  expect(content.background.layout.padding).toBe(40);
});

it('finishes a smooth background change at an instant layout key and respects adjacent keys', () => {
  const background = {
    enabled: true,
    type: 'solid',
    color: '#112233ff',
    layout: { padding: 0, cornerRadius: 0 },
  } as const;
  const point = {
    id: 'paint',
    time: 2,
    items: [],
    background,
    transition: { type: 'none', duration: 0 },
  } as const;
  const composition = {
    initial: { items: [] },
    points: [
      point,
      {
        ...point,
        id: 'reset',
        time: 2.1,
        background: { enabled: false as const },
        backgroundTransition: { type: 'ease-in-out' as const, duration: 1 },
      },
      {
        ...point,
        id: 'cut',
        time: 4,
        transition: { type: 'ease-in-out' as const, duration: 1 },
        backgroundTransition: { type: 'none' as const, duration: 1 },
      },
    ],
  };
  const view = createSequenceProjection({ ...sequence, composition });
  expect(view.frameAt(1.85).backdropTransition?.opacity).toBeCloseTo(0.5);
  expect(view.frameAt(2).backdropTransition).toBeUndefined();
  expect(view.frameAt(2).backdrop).toEqual(background);
  expect(view.frameAt(2.05).backdropTransition?.opacity).toBeCloseTo(0.5);
  expect(view.frameAt(3.9).backdropTransition).toBeUndefined();
  expect(
    parseReviewSequence(JSON.parse(JSON.stringify({ ...sequence, composition })))?.composition
  ).toEqual(composition);
  const content = {
    ...createQuickEditAdvancedContent(),
    background: { ...background, layout: { ...background.layout, padding: 12 } },
  };
  const same = createSequenceProjection({ ...sequence, composition }, content);
  expect(same.frameAt(1.85).backdropTransition).toBeUndefined();
});

it('keeps video still when only the backdrop changes on a shrink key', () => {
  const view = createSequenceProjection({
    ...sequence,
    composition: {
      initial: { items: [], soloId: 'one' },
      points: [
        {
          items: [],
          soloId: 'one',
          id: 'paint',
          time: 2,
          transition: { type: 'shrink', duration: 0.3 },
          background: {
            enabled: true,
            type: 'solid',
            color: '#223344ff',
            layout: { padding: 0, cornerRadius: 0 },
          },
        },
      ],
    },
  });
  const mid = view.frameAt(1.85);
  expect(mid.backdropTransition?.opacity).toBeCloseTo(0.5);
  expect(mid.layers.map((layer) => layer.placement)).toEqual(
    view.frameAt(2).layers.map((layer) => layer.placement)
  );
});

it('rejects sparse scenes before expanding every key for every participant', () => {
  const slots = Array.from({ length: 500 }, (_, i) => 'slot-' + i);
  const points = Array.from({ length: 200 }, (_, i) => ({
    id: 'key-' + i,
    time: i + 1,
    items: [],
    transition: { type: 'none' as const, duration: 0 },
  }));
  expect(() =>
    validateComposition({ ...source, composition: { initial: { items: [] }, slots, points } })
  ).toThrow('composition-size');
});

it('bounds imported legacy scenes by distinct times and permits coincident edits', () => {
  const legacy = (spread: boolean) => ({
    ...source,
    tracks: Array.from({ length: 320 }, (_, index) => ({
      ...first,
      id: 'track-' + index,
      clips: index === 0 ? first.clips : [],
      positions: [
        {
          ...first.position,
          id: 'key-' + index,
          time: spread ? index + 1 : 1,
          transition: { type: 'none' as const, duration: 0 },
        },
      ],
    })),
  });
  const shared = parseReviewSequence(legacy(false));
  expect(shared).not.toBeNull();
  expect(compositionOf(shared!).points).toHaveLength(1);
  expect(parseReviewSequence(legacy(true))).toBeNull();
  expect(() => compositionOf(legacy(true))).toThrow('composition-size');
});

it('releases a virtual layout owner when its real partner selects a new group', () => {
  const position = { ...first.position, layout: { kind: 'pair' as const, partnerId: 'one' } };
  const original = {
    ...sequence,
    composition: { slots: ['copy'], initial: { items: [{ id: 'copy', position }] }, points: [] },
  };
  const composition = updateCompositionPosition(original, 'one', {
    ...first.position,
    layout: { kind: 'pair', partnerId: 'two' },
  });
  expect(composition.initial.items.find((item) => item.id === 'copy')).toMatchObject({
    hidden: true,
    position: { layout: { kind: 'full' } },
  });
  expect(() => validateComposition({ ...sequence, composition })).not.toThrow();
});

it('protects a locked track when only the automatic layout changes', () => {
  const locked = {
    ...sequence,
    tracks: tracks.map((track) => ({ ...track, locked: track.id === 'four' })),
  };
  const composition = withScene(compositionOf(locked), null, { automatic: true });
  expect(() => validateComposition({ ...locked, composition }, locked)).toThrow('track-locked');
});
