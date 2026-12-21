// @vitest-environment jsdom
import { act, useState } from 'react';
import { packQuickEditFocusRows } from '../../features/video/review/advanced/focus-layout';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useReviewZoomEditor, withReviewFocusType } from './zoom-editor';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { reconcileReviewFocus, projectReviewFocus } from '../../features/video/review/focus-edits';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import {
  createQuickEditBorder,
  createQuickEditSpotlight,
} from '../../features/video/project/scene/focus-appearance';
import {
  evaluateQuickEditZoomKeyAtPhase,
  resolveQuickEditFocusKeyPresentedTime,
} from '../../features/video/review/advanced/focus-keyframes';
import { DEFAULT_CAMERA_PERSPECTIVE } from '../../features/video/project/motion/spatial';
import { resolveEditableFocusTarget } from './focus-keyframe-panel';
import { ReviewZoomInspector } from './zoom-inspector';
import { translate } from '../../platform/i18n';
import type {
  QuickEditZoomRegion,
  QuickEditZoomState,
} from '../../features/video/review/advanced/types';

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const region = (id: string, start: number, end: number): QuickEditZoomRegion => ({
  id,
  start,
  end,
  transform: { scale: 1.5, centerX: 0.5, centerY: 0.5 },
  enter: { type: 'ease-in-out', duration: 0.3 },
  exit: { type: 'ease-in-out', duration: 0.3 },
});

function apply(setZoom: ReturnType<typeof vi.fn>, zoom: QuickEditZoomState) {
  const update = setZoom.mock.lastCall?.[0] as (zoom: QuickEditZoomState) => QuickEditZoomState;
  return update(zoom);
}

it('creates the default focus with two source seconds under video Speed', () => {
  const setZoom = vi.fn();
  const map = buildReviewTimeMap(20, [
    {
      id: 's',
      kind: 'speed',
      start: 2,
      end: 8,
      requestedStart: 2,
      requestedEnd: 8,
      rate: 2,
      audio: 'speed',
    },
  ]);
  let editor!: ReturnType<typeof useReviewZoomEditor>;
  function Harness() {
    editor = useReviewZoomEditor({
      setZoom,
      zoom: { enabled: true, regions: [] },
      timelineDuration: 17,
      timeMap: map,
    });
    return null;
  }
  act(() => root.render(<Harness />));
  act(() => editor.add(3, 17));
  expect(apply(setZoom, { enabled: true, regions: [] }).regions[0]).toMatchObject({
    start: 3,
    end: 4,
    sourceAnchor: { start: 4, end: 6 },
  });
});

it('owns region selection, updates, and the stage focus overlay through one hook', async () => {
  const setZoom = vi.fn((_update: (zoom: QuickEditZoomState) => QuickEditZoomState) => undefined);
  const ref = { current: null as ReturnType<typeof useReviewZoomEditor> | null };
  function Harness() {
    ref.current = useReviewZoomEditor({
      setZoom: setZoom as (update: (zoom: QuickEditZoomState) => QuickEditZoomState) => void,
      zoom: { ...createQuickEditAdvancedState().zoom },
      timelineDuration: 10,
    });
    return null;
  }
  act(() => root.render(<Harness />));
  if (!ref.current) throw new Error('Editor hook did not mount.');
  const current = () => {
    if (!ref.current) throw new Error('Editor hook did not mount.');
    return ref.current;
  };

  act(() => current().add(3, 10));
  const added = apply(setZoom, { ...createQuickEditAdvancedState().zoom });
  expect(added.enabled).toBe(true);
  expect(added.regions).toHaveLength(1);
  expect(added.regions[0]).toMatchObject({ start: 3, end: 5, transform: { scale: 1.5 } });
  expect(current().selection).toBe(added.regions[0]!.id);
  expect(current().selected(added)).toBe(added.regions[0]);

  act(() => current().resetPosition(added.regions[0]!.id));
  expect(apply(setZoom, added).regions[0]!.transform).toMatchObject({
    centerX: 0.5,
    centerY: 0.5,
  });

  act(() => current().change(added.regions[0]!.id, { scale: 2 }));
  expect(apply(setZoom, added).regions[0]!.transform.scale).toBe(2);

  act(() => current().commitDrag(added.regions[0]!.id, { start: 2, end: 5 }, 'move'));
  expect(apply(setZoom, added).regions[0]).toMatchObject({ start: 2, end: 4 });

  act(() => current().change(added.regions[0]!.id, { start: 2 }));
  expect(apply(setZoom, added).regions[0]!.start).toBe(2);

  act(() => current().change(added.regions[0]!.id, { end: 4 }));
  expect(apply(setZoom, added).regions[0]!.end).toBe(4);

  act(() => current().commitDrag(added.regions[0]!.id, { start: 1, end: 5 }, 'start'));
  expect(apply(setZoom, added).regions[0]!.start).toBe(1);

  act(() => current().remove(added.regions[0]!.id));
  expect(apply(setZoom, added).regions).toHaveLength(0);
  expect(current().selection).toBeNull();
});

it('keeps the selection when removing a different region', async () => {
  const setZoom = vi.fn((_update: (zoom: QuickEditZoomState) => QuickEditZoomState) => undefined);
  const ref = { current: null as ReturnType<typeof useReviewZoomEditor> | null };
  function Harness() {
    ref.current = useReviewZoomEditor({
      setZoom: setZoom as never,
      zoom: { ...createQuickEditAdvancedState().zoom },
      timelineDuration: 10,
    });
    return null;
  }
  act(() => root.render(<Harness />));
  if (!ref.current) throw new Error('Editor hook did not mount.');
  const current = () => {
    if (!ref.current) throw new Error('Editor hook did not mount.');
    return ref.current;
  };
  const zoomed: QuickEditZoomState = {
    enabled: true,
    regions: [region('a', 0, 2), region('b', 4, 6)],
  };
  act(() => current().setSelection('a'));
  act(() => current().remove('b'));
  expect(current().selection).toBe('a');
  expect(apply(setZoom, zoomed).regions).toHaveLength(1);
});

it('revives a dormant migrated region on a user edit and keeps invalid commits dormant', async () => {
  const setZoom = vi.fn((_update: (zoom: QuickEditZoomState) => QuickEditZoomState) => undefined);
  const ref = { current: null as ReturnType<typeof useReviewZoomEditor> | null };
  const dormant: QuickEditZoomState = {
    enabled: true,
    regions: [
      {
        id: 'z',
        start: 0.5,
        end: 1.5,
        transform: { scale: 1.5, centerX: 0.5, centerY: 0.5 },
        enter: { type: 'none', duration: 0 },
        exit: { type: 'none', duration: 0 },
        dormant: true,
      },
    ],
  };
  function Harness() {
    ref.current = useReviewZoomEditor({
      setZoom: setZoom as (update: (zoom: QuickEditZoomState) => QuickEditZoomState) => void,
      zoom: dormant,
      timelineDuration: 10,
    });
    return null;
  }
  act(() => root.render(<Harness />));
  const current = () => {
    if (!ref.current) throw new Error('Editor hook did not mount.');
    return ref.current;
  };
  act(() => current().change('z', { scale: 3 }));
  const revived = apply(setZoom, dormant);
  expect(revived.regions[0]).toMatchObject({ dormant: false, transform: { scale: 3 } });
  // Recheck the latest state: the revived camera now reserves its coordinates.
  act(() => current().add(1, 10));
  const after = apply(setZoom, revived);
  expect(after.regions).toEqual(revived.regions);
});

it('keeps a dormant region dormant when its stored interval collides with an active one', async () => {
  const setZoom = vi.fn((_update: (zoom: QuickEditZoomState) => QuickEditZoomState) => undefined);
  const ref = { current: null as ReturnType<typeof useReviewZoomEditor> | null };
  const mixed: QuickEditZoomState = {
    enabled: true,
    regions: [
      {
        id: 'z',
        start: 0.5,
        end: 5.5,
        transform: { scale: 1.5, centerX: 0.5, centerY: 0.5 },
        enter: { type: 'none', duration: 0 },
        exit: { type: 'none', duration: 0 },
        dormant: true,
      },
      {
        id: 'a',
        start: 4,
        end: 6,
        transform: { scale: 1.5, centerX: 0.5, centerY: 0.5 },
        enter: { type: 'none', duration: 0 },
        exit: { type: 'none', duration: 0 },
      },
    ],
  };
  function Harness() {
    ref.current = useReviewZoomEditor({
      setZoom: setZoom as (update: (zoom: QuickEditZoomState) => QuickEditZoomState) => void,
      zoom: mixed,
      timelineDuration: 10,
    });
    return null;
  }
  act(() => root.render(<Harness />));
  const current = () => {
    if (!ref.current) throw new Error('Editor hook did not mount.');
    return ref.current;
  };
  // Inspector edit: revival refused, the stored dormant state stays untouched.
  act(() => current().change('z', { scale: 3 }));
  let result = apply(setZoom, mixed);
  expect(result.regions[0]).toMatchObject({ dormant: true, transform: { scale: 1.5 } });
  // Drag revival: the moved interval would overlap the active neighbor.
  act(() => current().commitDrag('z', { start: 1, end: 6 }, 'move'));
  result = apply(setZoom, mixed);
  expect(result.regions[0]).toMatchObject({ dormant: true, start: 0.5, end: 5.5 });
  // A fitting edit revives: trimming the dormant region out of the overlap.
  act(() => current().change('z', { end: 3.5 }));
  result = apply(setZoom, mixed);
  expect(result.regions[0]).toMatchObject({ dormant: false, start: 0.5, end: 3.5 });
  // The occupied-playhead fallback points at the active region, not the dormant one.
  act(() => current().add(5, 10));
  expect(current().selection).toBe('a');
});

it('refuses a zoom at EOF and selects the existing region when the playhead is occupied', async () => {
  const setZoom = vi.fn((_update: (zoom: QuickEditZoomState) => QuickEditZoomState) => undefined);
  const ref = { current: null as ReturnType<typeof useReviewZoomEditor> | null };
  const zoomRef = { current: { ...createQuickEditAdvancedState().zoom } };
  function Harness() {
    ref.current = useReviewZoomEditor({
      setZoom: setZoom as (update: (zoom: QuickEditZoomState) => QuickEditZoomState) => void,
      zoom: zoomRef.current,
      timelineDuration: 10,
    });
    return null;
  }
  act(() => root.render(<Harness />));
  const current = () => {
    if (!ref.current) throw new Error('Editor hook did not mount.');
    return ref.current;
  };
  let appliedCalls = 0;
  const applyZoom = () => {
    while (appliedCalls < setZoom.mock.calls.length) {
      const update = setZoom.mock.calls[appliedCalls]![0] as (
        zoom: QuickEditZoomState
      ) => QuickEditZoomState;
      zoomRef.current = update(zoomRef.current);
      appliedCalls += 1;
    }
    return zoomRef.current;
  };

  act(() => current().add(10, 10));
  expect(setZoom).not.toHaveBeenCalled();
  expect(current().selection).toBeNull();

  act(() => current().add(3, 10));
  const first = applyZoom();
  act(() => root.render(<Harness />));
  expect(first.regions).toHaveLength(1);
  const firstId = first.regions[0]!.id;
  act(() => current().add(3.5, 10));
  const second = applyZoom();
  expect(second.regions).toHaveLength(1);
  expect(current().selection).toBe(firstId);
});

it('selects a contextual focus with its supplied geometry and refuses occupied intervals', () => {
  const zoom = { ...createQuickEditAdvancedState().zoom, regions: [region('occupied', 4, 6)] };
  const setZoom = vi.fn(),
    onSelectionChange = vi.fn();
  let editor!: ReturnType<typeof useReviewZoomEditor>;
  function Harness() {
    editor = useReviewZoomEditor({ zoom, setZoom, timelineDuration: 10, onSelectionChange });
    return null;
  }
  act(() => root.render(<Harness />));
  expect(editor.addRegion(region('blocked', 3, 5))).toBeNull();
  expect(editor.addRegion(region('out-of-bounds', 9, 11))).toBeNull();
  expect(setZoom).not.toHaveBeenCalled();
  const target = {
    ...region('from-action', 1, 3),
    transform: { scale: 2.5, centerX: 0.2, centerY: 0.3 },
  };
  act(() => {
    expect(editor.addRegion(target)).toEqual(expect.any(String));
  });
  const created = apply(setZoom, zoom).regions[0]!;
  expect(created).toMatchObject({ start: 1, end: 3, transform: target.transform });
  expect(created.id).not.toBe(target.id);
  expect(onSelectionChange).toHaveBeenCalledWith(created.id, undefined, { kind: 'preserve' });
});

it('stores source geometry when creating and editing focus around an existing cut', () => {
  const timeMap = buildReviewTimeMap(8, [
    {
      id: 'cut',
      kind: 'cut',
      start: 2,
      end: 4,
      requestedStart: 2,
      requestedEnd: 4,
    },
  ]);
  let zoom = createQuickEditAdvancedState().zoom;
  let editor!: ReturnType<typeof useReviewZoomEditor>;
  function Harness() {
    editor = useReviewZoomEditor({
      zoom,
      timelineDuration: 6,
      timeMap,
      setZoom(update) {
        zoom = update(zoom);
      },
    });
    return null;
  }
  act(() => root.render(<Harness />));
  act(() => editor.add(1, 6));
  expect(zoom.regions[0]).toMatchObject({ start: 1, end: 2, sourceAnchor: { start: 1, end: 3 } });
  act(() => root.render(<Harness />));
  act(() => editor.change(zoom.regions[0]!.id, { end: 4 }));
  expect(zoom.regions[0]).toMatchObject({ start: 1, end: 4, sourceAnchor: { start: 1, end: 6 } });
});

it('commits authored source intent under a Cut and rejects stale source collisions', () => {
  const cut = {
    id: 'cut',
    kind: 'cut' as const,
    start: 3,
    end: 7,
    requestedStart: 3,
    requestedEnd: 7,
  };
  const zoom = {
    ...createQuickEditAdvancedState().zoom,
    regions: [
      { ...region('focus', 0, 2), sourceAnchor: { start: 0, end: 2 } },
      { ...region('neighbor', 4, 6), sourceAnchor: { start: 8, end: 10 } },
    ],
  };
  const setZoom = vi.fn();
  let editor!: ReturnType<typeof useReviewZoomEditor>;
  function Harness() {
    editor = useReviewZoomEditor({
      setZoom,
      zoom,
      timelineDuration: 6,
      timeMap: buildReviewTimeMap(10, [cut]),
    });
    return null;
  }
  act(() => root.render(<Harness />));
  act(() => editor.commitDrag('focus', { start: 0, end: 2 }, 'move', { start: 4, end: 6 }));
  const hidden = apply(setZoom, zoom);
  expect(hidden.regions[0]).toMatchObject({ start: 0, end: 2, sourceAnchor: { start: 4, end: 6 } });
  act(() => editor.commitDrag('focus', { start: 3, end: 4 }, 'move', { start: 6, end: 8 }));
  expect(apply(setZoom, hidden).regions[0]).toMatchObject({
    start: 3,
    end: 4,
    sourceAnchor: { start: 6, end: 8 },
  });
  for (const anchor of [
    { start: 7, end: 9 },
    { start: -1, end: 1 },
    { start: 9, end: 11 },
    { start: 4, end: 4 },
    { start: NaN, end: 5 },
  ]) {
    act(() => editor.commitDrag('focus', { start: 0, end: 2 }, 'move', anchor));
    expect(apply(setZoom, hidden)).toBe(hidden);
  }
});

it.each(
  (['start', 'end'] as const).flatMap((edge) =>
    (['source', 'result', 'inspector'] as const).map((method) => ({ edge, method }))
  )
)('contracts phases on the $edge edge through $method under Speed', ({ edge, method }) => {
  const original = {
    ...region('focus', 0, 5),
    sourceAnchor: { start: 0, end: 10 },
    enter: { type: 'linear' as const, duration: 4 },
    exit: { type: 'linear' as const, duration: 2 },
  };
  let zoom: QuickEditZoomState = { enabled: true, regions: [original] };
  const timeMap = buildReviewTimeMap(10, [
    {
      id: 'speed',
      kind: 'speed',
      start: 0,
      end: 10,
      requestedStart: 0,
      requestedEnd: 10,
      rate: 2,
      audio: 'speed',
    },
  ]);
  let editor!: ReturnType<typeof useReviewZoomEditor>;
  function Harness() {
    editor = useReviewZoomEditor({
      zoom,
      timeMap,
      timelineDuration: 5,
      setZoom(update) {
        zoom = update(zoom);
      },
    });
    return null;
  }
  act(() => root.render(<Harness />));
  const sourceAnchor = edge === 'start' ? { start: 7, end: 10 } : { start: 0, end: 3 };
  act(() => {
    const range = { start: sourceAnchor.start / 2, end: sourceAnchor.end / 2 };
    if (method === 'inspector') editor.change('focus', { [edge]: range[edge] });
    else editor.commitDrag('focus', range, edge, method === 'source' ? sourceAnchor : undefined);
  });
  expect(zoom.regions[0]).toMatchObject({
    sourceAnchor,
    enter: { duration: 2 },
    exit: { duration: 1 },
  });
  expect(original.enter.duration).toBe(4);
});

it.each([
  [{ scale: 3 }, { transform: { scale: 3 } }],
  [{ centerX: 0.7 }, { transform: { centerX: 0.7 } }],
  [{ centerY: 0.2 }, { transform: { centerY: 0.2 } }],
  [{ enter: { type: 'ease-in-out' as const, duration: 0.7 } }, { enter: { duration: 0.7 } }],
  [{ exit: { type: 'ease-in-out' as const, duration: 0.6 } }, { exit: { duration: 0.6 } }],
])(
  'commits property %j beside a cut-hidden region without changing source intent',
  (patch, expected) => {
    const cut = {
      id: 'cut',
      kind: 'cut' as const,
      start: 2,
      end: 6,
      requestedStart: 2,
      requestedEnd: 6,
    };
    const retained = reconcileReviewFocus({
      regions: [region('hidden', 2, 4), region('visible', 6, 8)],
      duration: 10,
      before: [],
      after: [cut],
      edit: cut,
      preserveUnderCuts: true,
    });
    const timeMap = buildReviewTimeMap(10, [cut]);
    expect(retained.map(({ start, end }) => ({ start, end }))).toEqual([
      { start: 2, end: 4 },
      { start: 2, end: 4 },
    ]);
    expect(projectReviewFocus(retained, timeMap).map(({ id }) => id)).toEqual(['visible']);
    let zoom = { enabled: true, regions: retained };
    let editor!: ReturnType<typeof useReviewZoomEditor>;
    function Harness() {
      editor = useReviewZoomEditor({
        zoom,
        timelineDuration: 6,
        timeMap,
        setZoom: (update) => {
          zoom = update(zoom);
        },
      });
      return null;
    }
    act(() => root.render(<Harness />));
    act(() => editor.change('visible', patch));
    expect(zoom.regions[1]).toMatchObject(expected);
    expect(zoom.regions[0]).toEqual(retained[0]);
    expect(zoom.regions.map(({ sourceAnchor, dormant }) => ({ sourceAnchor, dormant }))).toEqual(
      retained.map(({ sourceAnchor, dormant }) => ({ sourceAnchor, dormant }))
    );
    const restored = reconcileReviewFocus({
      regions: zoom.regions,
      duration: 10,
      before: [cut],
      after: [],
      edit: null,
      preserveUnderCuts: true,
    });
    expect(restored[1]).toMatchObject({ ...expected, start: 6, end: 8 });
    expect(restored[0]).toMatchObject({ start: 2, end: 4 });
  }
);

it('inserts overlapping borders and retains camera and area through type conversion', () => {
  const camera = region('camera', 1, 5);
  const border = withReviewFocusType(camera, 'border');
  border.border!.area = { x: 0.1, y: 0.2, width: 0.6, height: 0.4 };
  border.border!.roundness = 0.23;
  const spotlight = withReviewFocusType(border, 'spotlight');
  expect(spotlight.spotlight).toMatchObject({ area: border.border!.area, roundness: 0.23 });
  const lens = withReviewFocusType(spotlight, 'lens');
  expect(lens.spotlight).toMatchObject({
    effect: 'magnify',
    magnification: 2,
    lensOptics: 'flat',
    lensShape: 'circle',
    area: border.border!.area,
    roundness: 0.23,
  });
  expect(withReviewFocusType(lens, 'lens')).toBe(lens);
  expect(withReviewFocusType(lens, 'zoom').transform).toEqual(camera.transform);
  expect(withReviewFocusType(spotlight, 'zoom').transform).toEqual(camera.transform);
  const setZoom = vi.fn();
  const zoom = { enabled: true, regions: [camera] };
  let editor!: ReturnType<typeof useReviewZoomEditor>;
  function Harness() {
    editor = useReviewZoomEditor({ setZoom, zoom, timelineDuration: 10 });
    return null;
  }
  act(() => root.render(<Harness />));
  act(() => editor.setInsertionType('border'));
  act(() => editor.add(2, 10));
  const added = apply(setZoom, zoom);
  expect(added.regions).toHaveLength(2);
  expect(added.regions.find((item) => item.id !== camera.id)?.border).toBeDefined();
  act(() => editor.change(camera.id, { border: border.border! }));
  expect(apply(setZoom, zoom).regions[0]?.transform).toEqual(camera.transform);
});

it('refuses dormant overlay conversion against the intended active camera without a history entry', () => {
  const dormant = { ...withReviewFocusType(region('dormant', 1, 3), 'spotlight'), dormant: true };
  let zoom: QuickEditZoomState = { enabled: true, regions: [dormant, region('camera', 2, 4)] };
  const initial = zoom;
  const history = vi.fn();
  let editor!: ReturnType<typeof useReviewZoomEditor>;
  function Harness() {
    editor = useReviewZoomEditor({
      zoom,
      timelineDuration: 10,
      selection: 'dormant',
      setZoom(update) {
        const next = update(zoom);
        if (next !== zoom) history(next);
        zoom = next;
      },
    });
    return null;
  }
  act(() => root.render(<Harness />));
  act(() => editor.change('dormant', { spotlight: null, border: null }));
  expect(zoom).toBe(initial);
  expect(history).not.toHaveBeenCalled();
  expect(editor.selection).toBe('dormant');
});

it('revives a nonconflicting dormant overlay as Zoom using its intended result-time placement', () => {
  const timeMap = buildReviewTimeMap(12, [
    {
      id: 'speed',
      kind: 'speed',
      start: 0,
      end: 4,
      requestedStart: 0,
      requestedEnd: 4,
      rate: 2,
      audio: 'speed',
    },
  ]);
  const dormant = {
    ...withReviewFocusType(region('dormant', 1, 2), 'spotlight'),
    dormant: true,
    sourceAnchor: { start: 8, end: 10 },
  };
  let zoom: QuickEditZoomState = {
    enabled: true,
    regions: [dormant, { ...region('camera', 5, 7), sourceAnchor: { start: 7, end: 9 } }],
  };
  let editor!: ReturnType<typeof useReviewZoomEditor>;
  function Harness() {
    editor = useReviewZoomEditor({
      zoom,
      timeMap,
      timelineDuration: 10,
      setZoom(update) {
        zoom = update(zoom);
      },
    });
    return null;
  }
  act(() => root.render(<Harness />));
  act(() => editor.change('dormant', { spotlight: null, border: null }));
  expect(zoom.regions[0]).toMatchObject({
    dormant: false,
    sourceAnchor: { start: 2, end: 4 },
    transform: dormant.transform,
  });
  expect(zoom.regions[0]?.spotlight).toBeUndefined();
});

it('defaults new Borders to a one-second entrance and fits short source intervals', () => {
  const camera = region('camera', 1, 5);
  const border = withReviewFocusType(camera, 'border');
  expect(border.enter).toEqual({ type: 'ease-in-out', duration: 1 });
  expect(border.border?.segmentPercent).toBe(100);
  const short = withReviewFocusType({ ...camera, sourceAnchor: { start: 1, end: 1.5 } }, 'border');
  expect(short.enter.duration).toBeGreaterThan(short.exit.duration);
  expect(short.enter.duration + short.exit.duration).toBeCloseTo(0.5);
  border.enter.duration = 0.2;
  border.border!.segmentPercent = 25;
  expect(withReviewFocusType(border, 'border')).toBe(border);
});

it.each(['spotlight', 'border', 'lens'] as const)(
  'duplicates %s independently on its retained source interval',
  (type) => {
    const original = {
      ...withReviewFocusType(region('original', 1, 3), type),
      sourceAnchor: { start: 4, end: 8 },
      linkTo: 'next',
      linkEasing: 'linear' as const,
    };
    const next = withReviewFocusType(region('next', 7, 9), type);
    let editor!: ReturnType<typeof useReviewZoomEditor>;
    let state!: QuickEditZoomState;
    function Harness() {
      const [zoom, setZoom] = useState({
        enabled: true,
        regions: [original, next] as QuickEditZoomRegion[],
      });
      state = zoom;
      editor = useReviewZoomEditor({ zoom, setZoom, timelineDuration: 10 });
      return null;
    }
    act(() => root.render(<Harness />));
    act(() => {
      editor.duplicate(original.id);
    });
    const copy = state.regions.find((item) => item.id === editor.selection)!;
    expect(copy.id).not.toBe(original.id);
    expect(copy).toMatchObject({ start: 1, end: 3, sourceAnchor: { start: 4, end: 8 } });
    expect(copy.linkTo).toBeUndefined();
    expect(copy.linkEasing).toBeUndefined();
    const appearance = type === 'lens' ? 'spotlight' : type;
    expect(copy[appearance]).toEqual(original[appearance]);
    expect(copy[appearance]).not.toBe(original[appearance]);
    expect(state.regions.find((item) => item.id === original.id)).toEqual(original);
    const rows = packQuickEditFocusRows(state.regions);
    expect(rows.get(copy.id)).not.toBe(rows.get(original.id));
    act(() => editor.change(copy.id, { scale: 2.5 }));
    expect(state.regions.find((item) => item.id === original.id)?.transform.scale).toBe(1.5);
    act(() => {
      editor.duplicate(copy.id);
    });
    expect(state.regions).toHaveLength(4);
    expect(editor.selection).not.toBe(copy.id);
  }
);

it('does not duplicate an unresolved placement or missing selection', () => {
  const setZoom = vi.fn();
  let editor!: ReturnType<typeof useReviewZoomEditor>;
  function Harness() {
    editor = useReviewZoomEditor({
      zoom: {
        enabled: true,
        regions: [
          region('camera', 1, 3),
          { ...withReviewFocusType(region('dormant', 2, 4), 'border'), dormant: true },
        ],
      },
      setZoom,
      timelineDuration: 10,
    });
    return null;
  }
  act(() => root.render(<Harness />));
  for (const id of ['dormant', 'missing']) {
    act(() => {
      expect(editor.duplicate(id)).toBeNull();
    });
  }
  expect(setZoom).not.toHaveBeenCalled();
  expect(editor.selection).toBeNull();
});

it.each(['zoom', 'spotlight', 'border', 'lens'] as const)(
  'resets all %s parameters without changing its interval or link target',
  (type) => {
    const initial = withReviewFocusType(region('selected', 2, 5), 'zoom');
    const authored = {
      ...withReviewFocusType(initial, 'spotlight'),
      sourceAnchor: { start: 4, end: 10 },
      transform: { scale: 3, centerX: 0.2, centerY: 0.7 },
      enter: { type: 'linear' as const, duration: 2 },
      exit: { type: 'linear' as const, duration: 2 },
      perspective: { enabled: true, rotateX: 10, rotateY: 15, rotateZ: 20, strength: 0.6 },
      motionBlur: { enter: { enabled: true, strength: 0.8 } },
      linkTo: 'next',
    };
    // Each effect kind shares the same complete reset protocol.
    const selected = withReviewFocusType(authored, type);
    const neighbour = region('next', 7, 9);
    const zoom = { enabled: true, regions: [selected, neighbour] };
    const setZoom = vi.fn();
    let editor!: ReturnType<typeof useReviewZoomEditor>;
    function Harness() {
      editor = useReviewZoomEditor({ zoom, setZoom, timelineDuration: 10 });
      return null;
    }
    act(() => root.render(<Harness />));
    act(() => editor.resetPosition(selected.id));
    const reset = apply(setZoom, zoom);
    const expected = withReviewFocusType(
      { ...initial, ...(selected.sourceAnchor ? { sourceAnchor: selected.sourceAnchor } : {}) },
      type
    );
    expect(reset.regions[0]).toEqual({
      ...expected,
      cursorComposition: { mode: type === 'zoom' ? 'off' : 'orbit', amount: 0.5, smoothness: 0.6 },
      linkTo: 'next',
    });
    expect(reset.regions[1]).toBe(neighbour);
  }
);

it('keeps a camera copy inactive through reset and activates it after moving clear', () => {
  let editor!: ReturnType<typeof useReviewZoomEditor>;
  let state!: QuickEditZoomState;
  function Harness() {
    const [zoom, setZoom] = useState({ enabled: true, regions: [region('original', 1, 3)] });
    state = zoom;
    editor = useReviewZoomEditor({ zoom, setZoom, timelineDuration: 10 });
    return null;
  }
  act(() => root.render(<Harness />));
  act(() => {
    editor.duplicate('original');
  });
  const id = editor.selection!;
  expect(state.regions).toHaveLength(2);
  expect(projectReviewFocus(state.regions).map((r) => r.id)).toEqual(['original']);
  act(() => {
    editor.resetPosition(id);
  });
  expect(state.regions.find((r) => r.id === id)?.overlapPolicy).toBe('suppress');
  expect(projectReviewFocus(state.regions).map((r) => r.id)).toEqual(['original']);
  act(() => {
    editor.commitDrag(id, { start: 4, end: 6 }, 'move');
  });
  expect(state.regions.find((r) => r.id === id)).toMatchObject({ start: 4, end: 6 });
  expect(projectReviewFocus(state.regions).map((r) => r.id)).toEqual(['original', id]);
});

it.each(['first', null])('preserves the Focus key sequence when resetting target %s', (keyId) => {
  const original: QuickEditZoomRegion = {
    ...region('keyed', 2, 5),
    followCursor: true,
    keys: [
      {
        id: 'first',
        family: 'zoom',
        at: 0.2,
        transition: 'hold',
        transform: { scale: 2.5, centerX: 0.3, centerY: 0.65 },
      },
      {
        id: 'last',
        family: 'zoom',
        at: 0.8,
        transform: { scale: 3, centerX: 0.6, centerY: 0.45 },
      },
    ],
  };
  const zoom = { enabled: true, regions: [original] };
  const setZoom = vi.fn();
  let editor!: ReturnType<typeof useReviewZoomEditor>;
  function Harness() {
    editor = useReviewZoomEditor({
      zoom,
      setZoom,
      timelineDuration: 10,
      selection: original.id,
      selectedKeyId: keyId,
    });
    return null;
  }
  act(() => root.render(<Harness />));
  act(() => editor.resetPosition(original.id));
  const reset = setZoom.mock.calls.length ? apply(setZoom, zoom) : zoom;
  expect(reset.regions[0]).toEqual(
    keyId
      ? {
          ...original,
          keys: [
            { ...original.keys![0], transform: { scale: 1.5, centerX: 0.5, centerY: 0.5 } },
            original.keys![1],
          ],
        }
      : original
  );
});

it('keeps hidden focus placement through Reset and permits insertion on different footage', () => {
  const focus: QuickEditZoomRegion = {
    ...region('hidden', 2, 5),
    timeDomain: 'result',
    visualAnchor: [{ start: 2, end: 5, offset: 0, rate: 1 }],
    transform: { scale: 3, centerX: 0.2, centerY: 0.2 },
  };
  const map = buildReviewTimeMap(14, [
    { id: 'cut', kind: 'cut', start: 0, end: 6, requestedStart: 0, requestedEnd: 6 },
  ]);
  let editor!: ReturnType<typeof useReviewZoomEditor>;
  let state!: QuickEditZoomState;
  function Harness() {
    const [zoom, setZoom] = useState({ enabled: true, regions: [focus] });
    state = zoom;
    editor = useReviewZoomEditor({ zoom, setZoom, timelineDuration: 8, timeMap: map });
    return null;
  }
  act(() => root.render(<Harness />));
  act(() => editor.resetPosition(focus.id));
  expect(state.regions[0]).toMatchObject({
    id: focus.id,
    start: 2,
    end: 5,
    timeDomain: 'result',
    visualAnchor: focus.visualAnchor,
  });
  expect(state.regions[0]?.transform.scale).not.toBe(3);
  act(() => editor.add(3, 8));
  expect(state.regions).toHaveLength(2);
  expect(state.regions.find((item) => item.id === editor.selection)?.sourceAnchor).toEqual({
    start: 9,
    end: 11,
  });
});

it('resets selected key pose for spotlight, lens, border, and 3d while keeping siblings', () => {
  const defaultSpotlight = createQuickEditSpotlight();
  const defaultBorder = createQuickEditBorder();
  const cases: Array<{
    name: string;
    region: QuickEditZoomRegion;
    expectedFirstKey: NonNullable<QuickEditZoomRegion['keys']>[number];
  }> = [
    {
      name: 'spotlight',
      region: {
        ...withReviewFocusType(region('spot', 1, 5), 'spotlight'),
        spotlight: { ...defaultSpotlight, reveal: 'contract', exitReveal: 'contract' },
        linkTo: 'next',
        keys: [
          {
            id: 'k1',
            family: 'spotlight',
            at: 0.25,
            transition: 'linear',
            spotlight: {
              area: { x: 0.1, y: 0.1, width: 0.3, height: 0.3 },
              effect: 'blur',
              strength: 0.9,
              blur: 24,
              roundness: 0.2,
            },
          },
          {
            id: 'k2',
            family: 'spotlight',
            at: 0.75,
            spotlight: {
              area: { x: 0.4, y: 0.4, width: 0.4, height: 0.4 },
              effect: 'dim',
              strength: 0.4,
              blur: 6,
              roundness: 0.1,
            },
          },
        ],
      },
      expectedFirstKey: {
        id: 'k1',
        family: 'spotlight',
        at: 0.25,
        transition: 'linear',
        spotlight: {
          area: defaultSpotlight.area,
          effect: 'dim',
          strength: defaultSpotlight.strength,
          blur: defaultSpotlight.blur,
          roundness: defaultSpotlight.roundness,
        },
      },
    },
    {
      name: 'lens',
      region: {
        ...withReviewFocusType(region('lens', 1, 5), 'lens'),
        followCursor: true,
        spotlight: {
          ...withReviewFocusType(region('lens', 1, 5), 'lens').spotlight!,
          reveal: 'contract',
          exitReveal: 'contract',
        },
        keys: [
          {
            id: 'k1',
            family: 'lens',
            at: 0.2,
            transition: 'hold',
            spotlight: {
              area: { x: 0.1, y: 0.2, width: 0.25, height: 0.25 },
              magnification: 3.5,
              lensOptics: 'optical',
              lensShape: 'rounded',
              lensEdgeWidth: 16,
              roundness: 0.3,
            },
          },
          {
            id: 'k2',
            family: 'lens',
            at: 0.8,
            spotlight: {
              area: { x: 0.5, y: 0.5, width: 0.3, height: 0.3 },
              magnification: 2.5,
              lensOptics: 'flat',
              lensShape: 'circle',
              roundness: 0.04,
            },
          },
        ],
      },
      expectedFirstKey: {
        id: 'k1',
        family: 'lens',
        at: 0.2,
        transition: 'hold',
        spotlight: {
          area: defaultSpotlight.area,
          magnification: 2,
          lensOptics: 'flat',
          lensShape: 'circle',
          roundness: defaultSpotlight.roundness,
        },
      },
    },
    {
      name: 'border',
      region: {
        ...withReviewFocusType(region('border', 1, 5), 'border'),
        border: { ...defaultBorder, reveal: 'draw', loop: true, motion: 'pulse' },
        keys: [
          {
            id: 'k1',
            family: 'border',
            at: 0.3,
            transition: 'ease-in-out',
            border: {
              area: { x: 0.15, y: 0.15, width: 0.4, height: 0.4 },
              color: '#ff0000ff',
              width: 10,
              roundness: 0.25,
              style: 'dashed',
            },
          },
          {
            id: 'k2',
            family: 'border',
            at: 0.7,
            border: {
              area: { x: 0.2, y: 0.2, width: 0.5, height: 0.5 },
              color: '#00ff00ff',
              width: 6,
              roundness: 0.1,
              style: 'dotted',
            },
          },
        ],
      },
      expectedFirstKey: {
        id: 'k1',
        family: 'border',
        at: 0.3,
        transition: 'ease-in-out',
        border: {
          area: defaultBorder.area,
          color: defaultBorder.color,
          width: defaultBorder.width,
          roundness: defaultBorder.roundness,
          style: defaultBorder.style,
        },
      },
    },
    {
      name: '3d',
      region: {
        ...withReviewFocusType(region('spatial', 1, 5), '3d'),
        cursorComposition: { mode: 'orbit', amount: 0.7, smoothness: 0.4 },
        linkTo: 'next',
        keys: [
          {
            id: 'k1',
            family: '3d',
            at: 0.2,
            transition: 'linear',
            cursorComposition: { mode: 'left', amount: 0.9, smoothness: 0.2 },
            perspective: { enabled: true, rotateX: 25, rotateY: -30, rotateZ: 15, strength: 0.9 },
            depthOfField: {
              enabled: true,
              mode: 'area',
              x: 0.4,
              y: 0.6,
              width: 0.3,
              softness: 0.2,
              strength: 0.7,
            },
          },
          {
            id: 'k2',
            family: '3d',
            at: 0.9,
            cursorComposition: { mode: 'right', amount: 0.8, smoothness: 0.3 },
            perspective: { enabled: true, rotateX: -5, rotateY: 5, rotateZ: 0, strength: 0.5 },
          },
        ],
      },
      expectedFirstKey: {
        id: 'k1',
        family: '3d',
        at: 0.2,
        transition: 'linear',
        perspective: { enabled: true, rotateX: -12, rotateY: 18, rotateZ: 0, strength: 0.5 },
      },
    },
  ];

  for (const item of cases) {
    const zoom: QuickEditZoomState = { enabled: true, regions: [item.region] };
    const setZoom = vi.fn();
    let editor!: ReturnType<typeof useReviewZoomEditor>;
    function Harness() {
      editor = useReviewZoomEditor({
        zoom,
        setZoom,
        timelineDuration: 10,
        selection: item.region.id,
        selectedKeyId: 'k1',
      });
      return null;
    }
    act(() => root.render(<Harness />));
    act(() => editor.resetPosition(item.region.id));
    const reset = apply(setZoom, zoom);
    expect(reset.regions[0], item.name).toEqual({
      ...item.region,
      keys: [item.expectedFirstKey, item.region.keys![1]],
    });
    if (item.name === '3d') {
      expect('depthOfField' in reset.regions[0]!.keys![0]!).toBe(false);
    }
  }
});

it('rejects keyed reset when the selected key disappeared or belongs to another region', () => {
  const keyed: QuickEditZoomRegion = {
    ...region('keyed', 2, 5),
    keys: [
      {
        id: 'first',
        family: 'zoom',
        at: 0.2,
        transform: { scale: 2.5, centerX: 0.3, centerY: 0.65 },
      },
    ],
  };
  const zoom: QuickEditZoomState = { enabled: true, regions: [keyed] };
  const setZoom = vi.fn();
  let editor!: ReturnType<typeof useReviewZoomEditor>;

  function MissingKeyHarness() {
    editor = useReviewZoomEditor({
      zoom,
      setZoom,
      timelineDuration: 10,
      selection: keyed.id,
      selectedKeyId: 'gone',
    });
    return null;
  }
  act(() => root.render(<MissingKeyHarness />));
  act(() => editor.resetPosition(keyed.id));
  expect(apply(setZoom, zoom)).toBe(zoom);

  // Concurrent removal of the last key before reset executes must not wipe the region.
  const unkeyedAfterDelete: QuickEditZoomState = {
    enabled: true,
    regions: [region('keyed', 2, 5)],
  };
  expect(apply(setZoom, unkeyedAfterDelete)).toBe(unkeyedAfterDelete);

  function StaleSelectionHarness() {
    editor = useReviewZoomEditor({
      zoom,
      setZoom,
      timelineDuration: 10,
      selection: 'other-region',
      selectedKeyId: 'first',
    });
    return null;
  }
  act(() => root.render(<StaleSelectionHarness />));
  act(() => editor.resetPosition(keyed.id));
  expect(apply(setZoom, zoom)).toBe(zoom);
});

it('blocks root pose patches and exposes the point list on keyed regions without a selected key', () => {
  const keyed: QuickEditZoomRegion = {
    ...region('keyed', 2, 5),
    keys: [
      {
        id: 'first',
        family: 'zoom',
        at: 0.2,
        transform: { scale: 2.5, centerX: 0.3, centerY: 0.65 },
      },
      {
        id: 'last',
        family: 'zoom',
        at: 0.8,
        transform: { scale: 3, centerX: 0.6, centerY: 0.45 },
      },
    ],
  };
  const target = resolveEditableFocusTarget(keyed, null);
  expect(target.requiresKeySelection).toBe(true);
  expect(target.toRegionPatch({ scale: 2, centerX: 0.4 })).toBeNull();

  const onSelectKey = vi.fn();
  const onChange = vi.fn();
  const onReset = vi.fn();
  act(() =>
    root.render(
      <ReviewZoomInspector
        region={keyed}
        selectedKeyId={null}
        onSelectKey={onSelectKey}
        onChange={onChange}
        onReset={onReset}
        onDelete={vi.fn()}
      />
    )
  );
  expect(
    host.querySelector(`[aria-label="${translate('gallery.videoReview.zoomScale')}"]`)
  ).toBeNull();
  expect(host.querySelector('[data-ui="camera.followTarget"]')).not.toBeNull();
  expect(host.querySelector('[data-selection-action="reset"]')).toBeNull();
  const firstRow = host.querySelector<HTMLButtonElement>('[data-focus-key-row="first"]')!;
  expect(firstRow.disabled).toBe(false);
  act(() => firstRow.click());
  expect(onSelectKey).toHaveBeenLastCalledWith('first');
});

it('adds and selects Focus keys from result time via onSelectKey and ignores invalid proposals', () => {
  const focus = {
    ...region('focus', 2, 6),
    transform: { scale: 2, centerX: 0.4, centerY: 0.6 },
  };
  const sibling = region('sibling', 7, 9);
  let state: QuickEditZoomState = { enabled: true, regions: [focus, sibling] };
  let editor!: ReturnType<typeof useReviewZoomEditor>;
  const onSelectKey = vi.fn<(id: string, keyId?: string) => void>();

  function ControlledKeyHarness() {
    const [zoom, setZoom] = useState<QuickEditZoomState>(state);
    const [selection, setSelection] = useState<string | null>(focus.id);
    const [selectedKeyId, setSelectedKeyId] = useState<string | null>(null);
    state = zoom;
    editor = useReviewZoomEditor({
      zoom,
      setZoom,
      timelineDuration: 10,
      selection,
      selectedKeyId,
      onSelectKey: (id, keyId) => {
        onSelectKey(id, keyId);
        setSelection(id);
        setSelectedKeyId(keyId ?? null);
      },
    });
    return null;
  }

  act(() => root.render(<ControlledKeyHarness />));

  let firstKeyId: string | null = null;
  act(() => {
    firstKeyId = editor.addKeyAtResultTime(focus.id, 4);
  });
  expect(firstKeyId).toEqual(expect.any(String));
  expect(state.regions[0]!.keys).toEqual([
    { id: expect.any(String), family: 'zoom', at: 0, transform: focus.transform },
    {
      id: firstKeyId,
      family: 'zoom',
      at: 0.5,
      transform: focus.transform,
    },
    { id: expect.any(String), family: 'zoom', at: 1, transform: focus.transform },
  ]);
  expect(state.regions[1]).toEqual(sibling);
  expect(onSelectKey).toHaveBeenLastCalledWith(focus.id, firstKeyId);
  expect(editor.selectedKeyId).toBe(firstKeyId);

  let secondKeyId: string | null = null;
  act(() => {
    secondKeyId = editor.addKeyAtResultTime(focus.id, 5);
  });
  expect(secondKeyId).toEqual(expect.any(String));
  expect(state.regions[0]!.keys?.map((item) => item.at)).toEqual([0, 0.5, 0.75, 1]);
  expect(editor.selectedKeyId).toBe(secondKeyId);

  act(() => editor.selectKey(focus.id, firstKeyId!));
  expect(onSelectKey).toHaveBeenLastCalledWith(focus.id, firstKeyId);
  expect(editor.selectedKeyId).toBe(firstKeyId);

  const beforeRefusals = state;
  onSelectKey.mockClear();
  act(() => {
    expect(editor.addKeyAtResultTime(focus.id, 4)).toBeNull();
    expect(editor.addKeyAtResultTime(focus.id, 1)).toBeNull();
    expect(editor.addKeyAtResultTime('missing', 4)).toBeNull();
  });
  expect(state).toBe(beforeRefusals);
  expect(onSelectKey).not.toHaveBeenCalled();
  expect(editor.selectedKeyId).toBe(firstKeyId);
});

it('seeds and pins Zoom boundaries without changing the evaluated pose', () => {
  const keyed: QuickEditZoomRegion = {
    ...region('keyed', 2, 6),
    sourceAnchor: { start: 2, end: 6 },
    keys: [
      {
        id: 'k-mid',
        family: 'zoom',
        at: 0.4,
        transition: 'linear',
        transform: { scale: 2.2, centerX: 0.3, centerY: 0.7 },
      },
      {
        id: 'k-late',
        family: 'zoom',
        at: 0.75,
        transform: { scale: 3.1, centerX: 0.7, centerY: 0.4 },
      },
    ],
  };
  const samplePhases = [0, 0.2, 0.4, 0.6, 0.75, 0.9, 1];
  const beforePoses = samplePhases.map((phase) => evaluateQuickEditZoomKeyAtPhase(keyed, phase));

  let state: QuickEditZoomState = { enabled: true, regions: [keyed] };
  let editor!: ReturnType<typeof useReviewZoomEditor>;
  function Harness({ timeMap }: { timeMap?: ReturnType<typeof buildReviewTimeMap> }) {
    const [zoom, setZoom] = useState<QuickEditZoomState>(state);
    state = zoom;
    editor = useReviewZoomEditor({
      zoom,
      setZoom,
      timelineDuration: 10,
      ...(timeMap ? { timeMap } : {}),
    });
    return null;
  }

  act(() => root.render(<Harness />));

  let startId: string | null = null;
  let endId: string | null = null;
  act(() => {
    startId = editor.addKeyAtPhase(keyed.id, 0);
  });
  act(() => {
    endId = editor.addKeyAtPhase(keyed.id, 1);
  });
  expect(startId).toEqual(expect.any(String));
  expect(endId).toEqual(expect.any(String));
  const afterMaterialize = state.regions[0]!;
  expect(afterMaterialize.keys?.map((item) => item.at)).toEqual([0, 0.4, 0.75, 1]);
  for (const [index, phase] of samplePhases.entries()) {
    const actual = evaluateQuickEditZoomKeyAtPhase(afterMaterialize, phase);
    expect(actual).toEqual({
      scale: expect.closeTo(beforePoses[index]!.scale, 10),
      centerX: expect.closeTo(beforePoses[index]!.centerX, 10),
      centerY: expect.closeTo(beforePoses[index]!.centerY, 10),
    });
  }

  // Boundary keys stay pinned when moveKey is called.
  act(() => {
    editor.moveKey(keyed.id, startId!, 0.15);
    editor.moveKey(keyed.id, endId!, 0.85);
  });
  expect(state.regions[0]!.keys?.map((item) => item.at)).toEqual([0, 0.4, 0.75, 1]);

  const cutStart = buildReviewTimeMap(10, [
    { id: 'cut-start', kind: 'cut', start: 0, end: 3, requestedStart: 0, requestedEnd: 3 },
  ]);
  act(() => root.render(<Harness timeMap={cutStart} />));
  act(() => {
    expect(editor.recoverKey(keyed.id, startId!)).toBe(false);
  });
  expect(state.regions[0]!.keys?.[0]?.at).toBe(0);
  act(() => {
    editor.deleteKey(keyed.id, startId!);
    editor.deleteKey(keyed.id, endId!);
  });
  expect(state.regions[0]!.keys?.map((item) => item.id)).toEqual([
    startId,
    'k-mid',
    'k-late',
    endId,
  ]);
  const beforeCutRefusal = state;
  act(() => {
    expect(editor.addKeyAtPhase(keyed.id, 0)).toBeNull();
  });
  expect(state).toBe(beforeCutRefusal);
});

it('keeps ordinary Focus key moves inside (0, 1) while preserving near-edge recovery and adjacent gaps', () => {
  const spotlight = createQuickEditSpotlight();
  const zoomRegion: QuickEditZoomRegion = {
    ...region('zoom-bounds', 0, 10),
    keys: [
      {
        id: 'z-near-start',
        family: 'zoom',
        at: 0.0002,
        transform: { scale: 1.5, centerX: 0.5, centerY: 0.5 },
      },
      {
        id: 'z-mid',
        family: 'zoom',
        at: 0.0015,
        transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
      },
      {
        id: 'z-late',
        family: 'zoom',
        at: 0.9985,
        transform: { scale: 2.5, centerX: 0.5, centerY: 0.5 },
      },
      {
        id: 'z-near-end',
        family: 'zoom',
        at: 0.9998,
        transform: { scale: 3, centerX: 0.5, centerY: 0.5 },
      },
    ],
  };
  const singleZoom: QuickEditZoomRegion = {
    ...region('zoom-single', 0, 10),
    keys: [
      {
        id: 'z-only',
        family: 'zoom',
        at: 0.4,
        transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
      },
    ],
  };
  const spotRegion: QuickEditZoomRegion = {
    ...withReviewFocusType(region('spot-bounds', 0, 10), 'spotlight'),
    keys: [
      {
        id: 's-only',
        family: 'spotlight',
        at: 0.4,
        spotlight: {
          area: spotlight.area,
          effect: 'dim',
          strength: spotlight.strength,
          blur: spotlight.blur,
          roundness: spotlight.roundness,
        },
      },
    ],
  };
  let state: QuickEditZoomState = {
    enabled: true,
    regions: [zoomRegion, singleZoom, spotRegion],
  };
  let editor!: ReturnType<typeof useReviewZoomEditor>;
  function Harness() {
    const [zoom, setZoom] = useState<QuickEditZoomState>(state);
    state = zoom;
    editor = useReviewZoomEditor({ zoom, setZoom, timelineDuration: 10 });
    return null;
  }
  act(() => root.render(<Harness />));

  // Ordinary single Zoom key cannot be moved to exact 0 or 1, but accepts interior bounds.
  act(() => {
    editor.moveKey('zoom-single', 'z-only', 0);
    editor.moveKey('zoom-single', 'z-only', 1);
  });
  expect(state.regions[1]!.keys![0]!.at).toBe(0.4);

  act(() => editor.moveKey('zoom-single', 'z-only', 0.001));
  expect(state.regions[1]!.keys![0]!.at).toBe(0.001);
  act(() => editor.moveKey('zoom-single', 'z-only', 0.999));
  expect(state.regions[1]!.keys![0]!.at).toBe(0.999);

  // Stored very-near-edge ordinary Zoom keys can move away while respecting neighbor min gap.
  act(() => {
    editor.moveKey('zoom-bounds', 'z-near-start', 0);
    editor.moveKey('zoom-bounds', 'z-near-start', 0.0001);
    editor.moveKey('zoom-bounds', 'z-near-start', 0.0006);
  });
  expect(state.regions[0]!.keys![0]!.at).toBe(0.0002);
  act(() => editor.moveKey('zoom-bounds', 'z-near-start', 0.0005));
  expect(state.regions[0]!.keys![0]!.at).toBe(0.0005);

  act(() => {
    editor.moveKey('zoom-bounds', 'z-near-end', 1);
    editor.moveKey('zoom-bounds', 'z-near-end', 0.9999);
    editor.moveKey('zoom-bounds', 'z-near-end', 0.9994);
  });
  expect(state.regions[0]!.keys![3]!.at).toBe(0.9998);
  act(() => editor.moveKey('zoom-bounds', 'z-near-end', 0.9995));
  expect(state.regions[0]!.keys![3]!.at).toBe(0.9995);

  // Other Focus families apply the same phase bounds and never pin an ordinary key during a drag.
  act(() => editor.moveKey('spot-bounds', 's-only', 0));
  act(() => editor.moveKey('spot-bounds', 's-only', 1));
  expect(state.regions[2]!.keys![0]!.at).toBe(0.4);
  act(() => editor.moveKey('spot-bounds', 's-only', 0.001));
  expect(state.regions[2]!.keys![0]!.at).toBe(0.001);
});

it.each(['zoom', 'spotlight'] as const)(
  'allows result-time Add Key at a final Cut splice for %s while rejecting unreachable direct phases',
  (family) => {
    const cut = {
      id: 'cut-tail',
      kind: 'cut' as const,
      start: 4,
      end: 7,
      requestedStart: 4,
      requestedEnd: 7,
    };
    const timeMap = buildReviewTimeMap(10, [cut]);
    const base: QuickEditZoomRegion = {
      ...withReviewFocusType(region(`focus-${family}`, 2, 4), family),
      sourceAnchor: { start: 2, end: 6 },
    };
    let state: QuickEditZoomState = { enabled: true, regions: [base] };
    let editor!: ReturnType<typeof useReviewZoomEditor>;
    function Harness() {
      const [zoom, setZoom] = useState<QuickEditZoomState>(state);
      state = zoom;
      editor = useReviewZoomEditor({
        zoom,
        setZoom,
        timelineDuration: 7,
        timeMap,
      });
      return null;
    }
    act(() => root.render(<Harness />));

    // Unreachable direct phases (cut-hidden tail and splice boundary via explicit phase) are rejected.
    const beforeDirectRefusal = state;
    act(() => {
      expect(editor.addKeyAtPhase(base.id, 1)).toBeNull();
      expect(editor.addKeyAtPhase(base.id, 0.5)).toBeNull();
    });
    expect(state).toBe(beforeDirectRefusal);

    // Ordinary result-time Add Key at the final visible Cut splice (result 4 -> phase 0.5) stays allowed.
    expect(editor.canAddKeyAtResultTime(base.id, 4)).toBe(true);
    let createdId: string | null = null;
    act(() => {
      createdId = editor.addKeyAtResultTime(base.id, 4);
    });
    expect(createdId).toEqual(expect.any(String));
    const keys = state.regions[0]!.keys!;
    expect(keys.map((key) => key.at)).toEqual([0, expect.closeTo(0.5, 6), 1]);
    expect(keys[1]).toMatchObject({ family, id: createdId });
  }
);

it('reanchors an inspector trim and a result drag after a cut', () => {
  const focus: QuickEditZoomRegion = {
    ...region('shot', 2, 5),
    timeDomain: 'result',
    visualAnchor: [{ start: 8, end: 11, rate: 1, offset: 0 }],
  };
  const map = buildReviewTimeMap(14, [
    { id: 'cut', kind: 'cut', start: 0, end: 6, requestedStart: 0, requestedEnd: 6 },
  ]);
  let editor!: ReturnType<typeof useReviewZoomEditor>;
  let state!: QuickEditZoomState;
  function Harness() {
    const [zoom, setZoom] = useState({ enabled: true, regions: [focus] });
    state = zoom;
    editor = useReviewZoomEditor({ zoom, setZoom, timelineDuration: 8, timeMap: map });
    return null;
  }
  act(() => root.render(<Harness />));
  act(() => editor.change('shot', { start: 1 }));
  expect(state.regions[0]?.visualAnchor).toEqual([{ start: 7, end: 11, offset: 0, rate: 1 }]);
  act(() => editor.commitDrag('shot', { start: 3, end: 7, timeDomain: 'result' }, 'move'));
  expect(state.regions[0]?.visualAnchor).toEqual([{ start: 9, end: 13, offset: 0, rate: 1 }]);
  act(() => editor.change('shot', { binding: 'timeline' }));
  expect(state.regions[0]).toMatchObject({ binding: 'timeline', start: 3, end: 7 });
  expect(state.regions[0]?.visualAnchor).toBeUndefined();
  act(() => editor.change('shot', { binding: 'recording' }));
  expect(state.regions[0]?.visualAnchor).toEqual([{ start: 9, end: 13, offset: 0, rate: 1 }]);
});

it('checks inspector collisions in result time beside both anchored and new shots', () => {
  const shot = (id: string, start: number, end: number): QuickEditZoomRegion => ({
    ...region(id, start, end),
    timeDomain: 'result',
    visualAnchor: [{ start, end, rate: 1, offset: 0 }],
  });
  const regions: QuickEditZoomRegion[] = [
    shot('target', 8, 11),
    shot('earlier', 6, 7),
    { ...region('new', 6, 7.5), timeDomain: 'result' },
  ];
  const map = buildReviewTimeMap(14, [
    { id: 'cut', kind: 'cut', start: 0, end: 6, requestedStart: 0, requestedEnd: 6 },
  ]);
  let editor!: ReturnType<typeof useReviewZoomEditor>;
  let state!: QuickEditZoomState;
  function Harness() {
    const [zoom, setZoom] = useState({ enabled: true, regions });
    state = zoom;
    editor = useReviewZoomEditor({ zoom, setZoom, timelineDuration: 8, timeMap: map });
    return null;
  }
  act(() => root.render(<Harness />));
  act(() => editor.change('target', { start: 0.5 }));
  expect(state.regions).toBe(regions);
  act(() => editor.change('target', { start: 1, end: 6 }));
  expect(state.regions[0]?.visualAnchor).toEqual([{ start: 7, end: 12, rate: 1, offset: 0 }]);
});

it('links and trims a fixed shot beside a recording shot after a cut', () => {
  const left: QuickEditZoomRegion = {
    ...region('left', 4, 6),
    timeDomain: 'result',
    visualAnchor: [{ start: 4, end: 6, offset: 0, rate: 1 }],
  };
  const right: QuickEditZoomRegion = {
    ...region('right', 4, 6),
    timeDomain: 'result',
    binding: 'timeline',
  };
  const map = buildReviewTimeMap(10, [
    { id: 'cut', kind: 'cut', start: 0, end: 2, requestedStart: 0, requestedEnd: 2 },
  ]);
  let editor!: ReturnType<typeof useReviewZoomEditor>;
  let state!: QuickEditZoomState;
  function Harness() {
    const [zoom, setZoom] = useState({ enabled: true, regions: [left, right] });
    state = zoom;
    editor = useReviewZoomEditor({ zoom, setZoom, timelineDuration: 8, timeMap: map });
    return null;
  }
  act(() => root.render(<Harness />));
  act(() => editor.change('right', { start: 4.5 }));
  expect.soft(state.regions[1]?.start).toBe(4.5);
  act(() => editor.change('left', { linkTo: 'right' }));
  expect(state.regions[0]?.linkTo).toBe('right');
});

it('preserves playhead on focus create, duplicate, and key authoring while keeping key selection', () => {
  const initial: QuickEditZoomState = { enabled: true, regions: [region('first', 2, 6)] };
  let state = initial;
  const onSelectionChange = vi.fn();
  const onSelectKey = vi.fn();
  let editor!: ReturnType<typeof useReviewZoomEditor>;
  function Harness() {
    const [zoom, setZoom] = useState<QuickEditZoomState>(state);
    state = zoom;
    editor = useReviewZoomEditor({
      zoom,
      setZoom,
      timelineDuration: 10,
      selection: 'first',
      onSelectionChange,
      onSelectKey,
    });
    return null;
  }
  act(() => root.render(<Harness />));

  act(() => editor.add(7, 10));
  const addedId = state.regions.find((item) => item.id !== 'first')!.id;
  expect(onSelectionChange).toHaveBeenLastCalledWith(addedId, undefined, { kind: 'preserve' });

  let copyId: string | null = null;
  act(() => {
    copyId = editor.duplicate('first');
  });
  expect(copyId).toEqual(expect.any(String));
  expect(onSelectionChange).toHaveBeenLastCalledWith(copyId, undefined, { kind: 'preserve' });

  let keyId: string | null = null;
  act(() => {
    keyId = editor.addKeyAtResultTime('first', 4);
  });
  expect(keyId).toEqual(expect.any(String));
  expect(onSelectKey).toHaveBeenLastCalledWith('first', keyId, undefined, { kind: 'preserve' });

  // Explicit temporal key selection keeps default seek intent.
  act(() => editor.selectKey('first', keyId!));
  expect(onSelectKey).toHaveBeenLastCalledWith('first', keyId, undefined);
});

it('seeks to exact presented result time on accepted Focus/3D key move and skips refused moves', () => {
  const edits = [
    {
      id: 'speed',
      kind: 'speed' as const,
      start: 2,
      end: 6,
      requestedStart: 2,
      requestedEnd: 6,
      rate: 2 as const,
      audio: 'speed' as const,
    },
    {
      id: 'cut',
      kind: 'cut' as const,
      start: 6,
      end: 8,
      requestedStart: 6,
      requestedEnd: 8,
    },
    {
      id: 'hold',
      kind: 'freeze' as const,
      start: 8,
      end: 8,
      requestedStart: 8,
      requestedEnd: 8,
      duration: 2,
      frameTime: 8,
      frameDuration: 0.04,
    },
  ];
  const timeMap = buildReviewTimeMap(12, edits);
  const spatial: QuickEditZoomRegion = {
    ...region('spatial', 1, 10),
    effect: '3d',
    sourceAnchor: { start: 1, end: 11 },
    visualAnchor: [{ start: 1, end: 11, offset: 0, rate: 1 }],
    keys: [
      { id: 'k-start', at: 0, family: '3d', perspective: DEFAULT_CAMERA_PERSPECTIVE },
      { id: 'k-mid', at: 0.2, family: '3d', perspective: DEFAULT_CAMERA_PERSPECTIVE },
      { id: 'k-end', at: 1, family: '3d', perspective: DEFAULT_CAMERA_PERSPECTIVE },
    ],
  };
  let state: QuickEditZoomState = { enabled: true, regions: [spatial] };
  let locked = false;
  let canEdit = true;
  let inUpdater = false;
  const setZoomCalls = vi.fn();
  const seekResult = vi.fn(() => {
    expect(inUpdater).toBe(false);
  });
  let editor!: ReturnType<typeof useReviewZoomEditor>;
  function Harness() {
    const [zoom, setZoom] = useState<QuickEditZoomState>(state);
    state = zoom;
    editor = useReviewZoomEditor({
      zoom,
      setZoom: (update) => {
        setZoomCalls();
        setZoom((current) => {
          inUpdater = true;
          try {
            return update(current);
          } finally {
            inUpdater = false;
          }
        });
      },
      readZoom: () => state,
      isTrackLocked: () => locked,
      canStart: () => canEdit,
      seekResult,
      timelineDuration: 10,
      timeMap,
    });
    return null;
  }
  act(() => root.render(<Harness />));

  // Accepted move into 2x speed region: source 4 -> result 3.
  const speedAt = 0.3;
  const expectedSpeedTime = resolveQuickEditFocusKeyPresentedTime(spatial, speedAt, timeMap)!;
  expect(expectedSpeedTime).toBeCloseTo(3, 6);
  act(() => editor.moveKey('spatial', 'k-mid', speedAt));
  expect(setZoomCalls).toHaveBeenCalledTimes(1);
  expect(seekResult).toHaveBeenCalledExactlyOnceWith(expectedSpeedTime);
  expect(state.regions[0]!.keys![1]!.at).toBeCloseTo(speedAt, 6);

  // Accepted move past cut and hold: source 9 -> result 7.
  setZoomCalls.mockClear();
  seekResult.mockClear();
  const afterHoldAt = 0.8;
  const expectedHoldTime = resolveQuickEditFocusKeyPresentedTime(spatial, afterHoldAt, timeMap)!;
  expect(expectedHoldTime).toBeCloseTo(7, 6);
  act(() => editor.moveKey('spatial', 'k-mid', afterHoldAt));
  expect(setZoomCalls).toHaveBeenCalledTimes(1);
  expect(seekResult).toHaveBeenCalledExactlyOnceWith(expectedHoldTime);

  // Refused: no-op, pinned boundary, cut-hidden, stale key/region, locked track, blocked canStart.
  setZoomCalls.mockClear();
  seekResult.mockClear();
  act(() => {
    editor.moveKey('spatial', 'k-mid', afterHoldAt);
    editor.moveKey('spatial', 'k-start', 0.1);
    editor.moveKey('spatial', 'k-end', 0.9);
    editor.moveKey('spatial', 'k-mid', 0.6); // source 7 inside cut [6, 8]
    editor.moveKey('spatial', 'missing', 0.25);
    editor.moveKey('missing-region', 'k-mid', 0.25);
  });
  expect(setZoomCalls).not.toHaveBeenCalled();
  expect(seekResult).not.toHaveBeenCalled();
  locked = true;
  act(() => editor.moveKey('spatial', 'k-mid', 0.25));
  expect(setZoomCalls).not.toHaveBeenCalled();
  expect(seekResult).not.toHaveBeenCalled();
  locked = false;
  canEdit = false;
  act(() => editor.moveKey('spatial', 'k-mid', 0.25));
  expect(setZoomCalls).not.toHaveBeenCalled();
  expect(seekResult).not.toHaveBeenCalled();
});
