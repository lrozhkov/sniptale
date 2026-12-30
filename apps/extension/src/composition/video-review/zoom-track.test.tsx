// @vitest-environment jsdom
import { sequenceRanges } from './graphic-lane-layout';
import { createQuickEditSpotlight } from '../../features/video/project/scene/focus-appearance';
import { ReviewTimelineResizeGuide } from './timeline-resize-guide';
import { ReviewTimelineMagnets } from './timeline-magnets';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi, beforeAll } from 'vitest';
import {
  loadCompositionCatalogFixture,
  prepareCompositionTranslations,
} from '../catalog-fixture.test-support';

const gestureGuideSpy = vi.hoisted(() =>
  vi.fn<
    (
      gesture: object | null,
      time: number | null,
      draft?: (advanced: QuickEditAdvancedState) => QuickEditAdvancedState
    ) => void
  >()
);
vi.mock('./timeline-resize-guide', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./timeline-resize-guide')>();
  return {
    ...actual,
    useReviewGestureGuide: (
      gesture: object | null,
      time: number | null,
      draft?: (advanced: QuickEditAdvancedState) => QuickEditAdvancedState
    ) => {
      gestureGuideSpy(gesture, time, draft);
      return (
        actual.useReviewGestureGuide as (
          g: object | null,
          t: number | null,
          d?: (advanced: QuickEditAdvancedState) => QuickEditAdvancedState
        ) => void
      )(gesture, time, draft);
    },
  };
});

vi.mock('../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadCompositionCatalogFixture>[0]) =>
    loadCompositionCatalogFixture(locale),
}));

beforeAll(() => prepareCompositionTranslations('gallery', 'ru'));
import { REVIEW_TIMELINE_DRAG_HOLD_MS } from './timeline-drag';
import { ReviewZoomTrack } from './zoom-track';
import { useReviewZoomEditor } from './zoom-editor';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import type {
  QuickEditAdvancedState,
  QuickEditZoomRegion,
  QuickEditZoomState,
} from '../../features/video/review/advanced/types';
import type { ReviewEdit } from '../../features/video/review/types';
import { createTrackProjection } from './track-projection';
import * as focusLayout from '../../features/video/review/advanced/focus-layout';
import { reconcileReviewFocus } from '../../features/video/review/focus-edits';
import { resolveQuickEditFocusKeyPresentedTime } from '../../features/video/review/advanced/focus-keyframes';
import { DEFAULT_CAMERA_PERSPECTIVE } from '../../features/video/project/motion/spatial';

vi.mock('../../platform/i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../platform/i18n')>();
  return {
    ...actual,
    translate: (...args: Parameters<typeof actual.translate>) =>
      [
        'gallery.videoReview.resizeDuration',
        'gallery.videoReview.resizeBefore',
        'gallery.videoReview.resizeSeconds',
      ].includes(args[0])
        ? actual.translate(...args)
        : args[0],
  };
});

let root: Root;
let host: HTMLDivElement;
let now = 1000;

beforeEach(() => {
  now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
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

const locale = vi.hoisted(() => ({ value: 'en' as 'en' | 'ru' }));
vi.mock('../../platform/i18n/locale/hook', () => ({ useAppLocale: () => locale.value }));

const zoom = (id: string, start: number, end: number): QuickEditZoomRegion => ({
  id,
  start,
  end,
  transform: { scale: 1.5, centerX: 0.5, centerY: 0.5 },
  enter: { type: 'ease-in-out', duration: 0.3 },
  exit: { type: 'ease-in-out', duration: 0.3 },
});

const edits: ReviewEdit[] = [];

function renderTrack(
  regions: QuickEditZoomRegion[],
  onDragCommit: (
    id: string,
    range: { start: number; end: number },
    edge: 'start' | 'end' | 'move'
  ) => void,
  time: number | null = 6,
  overrides?: {
    graphicsLane?: React.ReactNode;
    beforeAction?: Parameters<typeof ReviewZoomTrack>[0]['beforeAction'];
    edits?: ReviewEdit[];
    snapTimes?: readonly number[];
    toOutputTime?: (source: number) => number | null;
    enabled?: boolean;
    onLink?: (id: string, targetId: string | null) => void;
    onSelectLink?: (id: string) => void;
    linkSelectedId?: string | null;
    projection?: ReturnType<typeof createTrackProjection>;
    duration?: number;
    compact?: boolean;
    selectedId?: string | null;
    selectedKeyId?: string | null;
    onSelect?: Parameters<typeof ReviewZoomTrack>[0]['onSelect'];
    onSelectKey?: Parameters<typeof ReviewZoomTrack>[0]['onSelectKey'];
    onMoveKey?: Parameters<typeof ReviewZoomTrack>[0]['onMoveKey'];
    onBoundaryTime?: (time: number | null) => void;
  }
) {
  act(() => {
    root.render(
      <ReviewTimelineResizeGuide
        hover={null}
        viewport={{ current: null }}
        gutter={0}
        width={1000}
        duration={10}
        onBoundaryTime={overrides?.onBoundaryTime}
      >
        {overrides?.graphicsLane}
        {[false, true].map((graphics) => (
          <ReviewZoomTrack
            key={String(graphics)}
            graphics={graphics}
            beforeAction={overrides?.beforeAction}
            duration={overrides?.duration ?? 10}
            compact={overrides?.compact}
            {...(time === null ? { time: null } : { time })}
            regions={regions}
            edits={overrides?.edits ?? edits}
            snapTimes={overrides?.snapTimes}
            toOutputTime={overrides?.toOutputTime ?? ((source: number) => source)}
            projection={overrides?.projection}
            selectedId={overrides?.selectedId ?? null}
            {...(overrides?.selectedKeyId !== undefined
              ? { selectedKeyId: overrides.selectedKeyId }
              : {})}
            onSelect={overrides?.onSelect ?? vi.fn()}
            {...(overrides?.onSelectKey ? { onSelectKey: overrides.onSelectKey } : {})}
            {...(overrides?.onMoveKey ? { onMoveKey: overrides.onMoveKey } : {})}
            onDragCommit={onDragCommit}
            {...(overrides?.enabled === undefined ? {} : { enabled: overrides.enabled })}
            {...(overrides?.onLink ? { onLink: overrides.onLink } : {})}
            {...(overrides?.onSelectLink ? { onSelectLink: overrides.onSelectLink } : {})}
            {...(overrides?.linkSelectedId !== undefined
              ? { linkSelectedId: overrides.linkSelectedId }
              : {})}
          />
        ))}
      </ReviewTimelineResizeGuide>
    );
  });
  const lanes = [
    ...host.querySelectorAll<HTMLElement>(
      '[data-ui="gallery.videoReview.zoomLane"],[data-ui="gallery.videoReview.graphicMotionLane"]'
    ),
  ];
  for (const element of lanes)
    vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 32));
  const lane = lanes.find((item) => item.querySelector('[role="button"]')) ?? lanes[0]!;
  return {
    lane,
    blocks: lanes.flatMap((item) => [...item.querySelectorAll<HTMLElement>('[role="button"]')]),
    event: async (target: Element, kind: string, x: number, shift = false, elapsedMs?: number) =>
      act(async () => {
        if (elapsedMs !== undefined) now += elapsedMs;
        else if (kind === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
        target.dispatchEvent(
          new MouseEvent(kind, { bubbles: true, clientX: x, button: 0, altKey: shift })
        );
      }),
  };
}

it('keeps the Focus lane free of a duplicate creation control', () => {
  renderTrack([zoom('a', 0, 2)], vi.fn());
  expect(host.querySelector('[aria-label="gallery.videoReview.zoomAdd"]')).toBeNull();
});

it.each([false, true])(
  'keeps source width while moving focus across a speed segment (compact=%s)',
  async (compact) => {
    const speed: ReviewEdit = {
      id: 'speed',
      kind: 'speed',
      start: 2,
      end: 6,
      requestedStart: 2,
      requestedEnd: 6,
      rate: 2,
      audio: 'speed',
    };
    const projection = createTrackProjection(10, [speed]);
    const commit = vi.fn();
    const track = renderTrack([zoom('a', 0, 2)], commit, null, {
      projection,
      compact,
      toOutputTime: projection.output,
    });
    const block = track.blocks[0]!;
    Object.assign(block, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
    expect(block.style.width).toBe('20%');
    await track.event(block, 'pointerdown', 0);
    await track.event(block, 'pointermove', 300, true);
    expect(Number.parseFloat(block.style.left)).toBeCloseTo(30);
    expect(Number.parseFloat(block.style.width)).toBeCloseTo(20);
    await track.event(block, 'pointerup', 300, true);
    expect(commit).toHaveBeenCalledWith(
      'a',
      { start: 2.5, end: 3.5, timeDomain: 'result' },
      'move'
    );
    renderTrack([{ ...zoom('a', 2.5, 3.5), sourceAnchor: { start: 3, end: 5 } }], commit, null, {
      projection,
      toOutputTime: projection.output,
    });
    expect(Number.parseFloat(track.blocks[0]!.style.width)).toBeCloseTo(20);
  }
);

it('snaps to edit edges projected into result time (R03)', async () => {
  const commit = vi.fn((_id: string, _range: { start: number; end: number }) => undefined);
  const sourceEdits: ReviewEdit[] = [
    { id: 'edit-1', start: 6, end: 7, requestedStart: 6, requestedEnd: 7, kind: 'cut' },
  ];
  const track = renderTrack([zoom('a', 0, 2)], commit, 6, {
    edits: sourceEdits,
    toOutputTime: (source) => source / 2,
  });
  const first = track.blocks[0];
  if (!first) throw new Error('Zoom region did not render.');
  Object.assign(first, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  await track.event(first, 'pointerdown', 100);
  await track.event(first, 'pointermove', 400);
  expect(Number.parseFloat(first.style.width)).toBeCloseTo(20);
  await track.event(first, 'pointerup', 400);
  // Source edge 6 projects to result 3: the move snaps there instead of 2.75.
  expect(commit).toHaveBeenLastCalledWith('a', { start: 3, end: 5 }, 'move');
});

it('ignores dormant regions for snapping (R03)', async () => {
  const commit = vi.fn((_id: string, _range: { start: number; end: number }) => undefined);
  const dormant = { ...zoom('d', 3, 5), dormant: true };
  const track = renderTrack([zoom('a', 0, 2), dormant], commit, 6);
  const first = track.blocks[0];
  if (!first) throw new Error('Zoom region did not render.');
  Object.assign(first, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  // freeStart 2.96: a dormant region at [3,5) must not magnet the move to 3.
  await track.event(first, 'pointerdown', 100);
  await track.event(first, 'pointermove', 396);
  await track.event(first, 'pointerup', 396);
  expect(commit).toHaveBeenLastCalledWith('a', { start: 2.96, end: 4.96 }, 'move');
});

it('exposes a connect affordance on an eligible gap and creates the link', async () => {
  const onLink = vi.fn((_id: string, _target: string | null) => undefined);
  const onSelectLink = vi.fn((_id: string) => undefined);
  renderTrack([zoom('a', 0, 2), zoom('b', 4, 6)], vi.fn(), 6, {
    onLink,
    onSelectLink,
    selectedId: 'a',
  });
  const gap = host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.zoomLink"]')!;
  expect(gap.getAttribute('data-connected')).toBe('false');
  expect(gap.getAttribute('aria-pressed')).toBe('false');
  await act(async () => gap.click());
  expect(onLink).toHaveBeenCalledWith('a', 'b');
  expect(onSelectLink).toHaveBeenCalledWith('a');
});

it('keeps a connected gap visible and reopens its transition settings without unlinking', async () => {
  const onLink = vi.fn((_id: string, _target: string | null) => undefined);
  const onSelectLink = vi.fn((_id: string) => undefined);
  const linked: QuickEditZoomRegion = { ...zoom('a', 0, 2), linkTo: 'b' };
  renderTrack([linked, zoom('b', 4, 6)], vi.fn(), 6, {
    onLink,
    onSelectLink,
    selectedId: 'a',
    linkSelectedId: null,
  });
  const gap = host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.zoomLink"]')!;
  expect(gap.tagName).toBe('BUTTON');
  expect(gap.type).toBe('button');
  expect(gap.getAttribute('data-connected')).toBe('true');
  expect(gap.dataset['localSpaceActivation']).toBe('true');
  expect(gap.getAttribute('aria-pressed')).toBe('false');
  expect(gap.getAttribute('aria-label')).toBe('gallery.videoReview.zoomLinkSettings');
  expect(gap.title).toBe('gallery.videoReview.zoomLinkSettings');
  await act(async () => gap.click());
  expect(onSelectLink).toHaveBeenCalledExactlyOnceWith('a');
  expect(onLink).not.toHaveBeenCalled();

  renderTrack([linked, zoom('b', 4, 6)], vi.fn(), 6, {
    onLink,
    onSelectLink,
    selectedId: 'a',
    linkSelectedId: 'a',
  });
  expect(gap.getAttribute('data-connected')).toBe('true');
  expect(gap.getAttribute('aria-pressed')).toBe('true');
  await act(async () => gap.click());
  expect(onSelectLink).toHaveBeenCalledTimes(2);
  expect(onSelectLink).toHaveBeenLastCalledWith('a');
  expect(onLink).not.toHaveBeenCalled();
});

it('hides the affordance for dormant, touching, or disabled pairs', () => {
  const onLink = vi.fn((_id: string, _target: string | null) => undefined);
  // Touching edges leave no gap to link.
  renderTrack([zoom('a', 0, 2), zoom('b', 2, 4)], vi.fn(), 6, { onLink });
  expect(host.querySelector('[data-ui="gallery.videoReview.zoomLink"]')).toBeNull();
  // A dormant source is skipped entirely.
  const dormant: QuickEditZoomRegion = { ...zoom('a', 0, 2), dormant: true };
  renderTrack([dormant, zoom('b', 4, 6)], vi.fn(), 6, { onLink });
  expect(host.querySelector('[data-ui="gallery.videoReview.zoomLink"]')).toBeNull();
  // Disabled zoom lane keeps no connect control.
  renderTrack([zoom('a', 0, 2), zoom('b', 4, 6)], vi.fn(), 6, {
    onLink,
    enabled: false,
  });
  expect(host.querySelector('[data-ui="gallery.videoReview.zoomLink"]')).toBeNull();
});

it('leaves playhead ownership to the shared timeline across kept and removed source points', () => {
  renderTrack([zoom('a', 0, 2)], vi.fn(), 6);
  const playhead = host.querySelector<HTMLElement>('[data-zoom-playhead]');
  expect(playhead).toBeNull();
  renderTrack([zoom('a', 0, 2)], vi.fn(), null);
  expect(host.querySelector('[data-zoom-playhead]')).toBeNull();
});

it('moves a whole region and keeps a trim drag inside the neighbor window', async () => {
  const commit = vi.fn((_id: string, _range: { start: number; end: number }) => undefined);
  const track = renderTrack([zoom('a', 0, 2), zoom('b', 4, 6)], commit);
  const [first, second] = track.blocks;
  if (!first || !second) throw new Error('Zoom regions did not render.');
  Object.assign(first, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  Object.assign(second, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  // Move the first region by one second.
  await track.event(first, 'pointerdown', 100);
  await track.event(first, 'pointermove', 200);
  await track.event(first, 'pointerup', 200);
  expect(commit).toHaveBeenLastCalledWith('a', { start: 1, end: 3 }, 'move');
  const startEdge = second.querySelector('[data-zoom-edge="start"]')!;
  if (!(first instanceof HTMLElement) || !(second instanceof HTMLElement)) return;
  // Trim the start edge of the second region onto the first region's boundary (8px magnet).
  await track.event(startEdge, 'pointerdown', 400);
  await track.event(second, 'pointermove', 195);
  expect(host.querySelector<HTMLElement>('[data-resizing]')?.style.left).toBe('calc(20% - 0.5px)');
  expect(document.querySelector('[data-zoom-guide]')).toBeNull();
  await track.event(second, 'pointerup', 195);
  expect(commit).toHaveBeenLastCalledWith('b', { start: 2, end: 6 }, 'start');
  expect(document.querySelector('[data-zoom-guide]')).toBeNull();
  // The Alt bypass releases the magnet; the clamp still keeps the window open.
  await track.event(startEdge, 'pointerdown', 400);
  await track.event(second, 'pointermove', 205, true);
  await track.event(second, 'pointerup', 205, true);
  expect(commit).toHaveBeenLastCalledWith('b', { start: 2.05, end: 6 }, 'start');
  expect(commit).toHaveBeenCalledTimes(3);
  // Escape cancels the transient drag without committing.
  await track.event(startEdge, 'pointerdown', 400);
  await track.event(second, 'pointermove', 195);
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
  await track.event(second, 'pointerup', 195);
  expect(commit).toHaveBeenCalledTimes(3);
});

it('reserves the middle third of a minimum-width focus clip for selection and movement', () => {
  const block = renderTrack([zoom('a', 2, 2.24)], vi.fn()).blocks[0]!;
  const handles = block.querySelectorAll<HTMLElement>('[data-zoom-edge]');
  expect(handles).toHaveLength(2);
  for (const handle of handles) {
    expect(handle.classList.contains('max-w-[34%]')).toBe(true);
    expect(handle.style.maxWidth).toBe('');
  }
});

function resizingGuidePercent(container: HTMLElement): number {
  const left = container.querySelector<HTMLElement>('[data-resizing]')?.style.left ?? '';
  const match = /^calc\(([\d.]+)% - 0\.5px\)$/.exec(left);
  return match ? Number.parseFloat(match[1]!) : Number.NaN;
}

for (const width of [1000, 4000]) {
  for (const edge of ['start', 'end'] as const) {
    it(`clamps ${edge} through the opposite edge at timeline width ${width}`, async () => {
      const commit = vi.fn();
      const track = renderTrack([zoom('a', 2, 4)], commit);
      vi.mocked(track.lane.getBoundingClientRect).mockReturnValue(new DOMRect(0, 0, width, 32));
      const block = track.blocks[0]!;
      Object.assign(block, {
        setPointerCapture: vi.fn(),
        hasPointerCapture: () => true,
        releasePointerCapture: vi.fn(),
      });
      await track.event(
        block.querySelector(`[data-zoom-edge="${edge}"]`)!,
        'pointerdown',
        ((edge === 'start' ? 2 : 4) * width) / 10
      );
      await track.event(block, 'pointermove', edge === 'start' ? width : -width, true);
      expect((Number.parseFloat(block.style.width) * width) / 100).toBeCloseTo(24);
      expect(Number.parseFloat(block.style.left)).toBeCloseTo(
        edge === 'start' ? 40 - 2400 / width : 20
      );
      const visibleEdge =
        Number.parseFloat(block.style.left) +
        (edge === 'end' ? Number.parseFloat(block.style.width) : 0);
      expect(resizingGuidePercent(host)).toBeCloseTo(visibleEdge);
      await track.event(block, 'pointerup', edge === 'start' ? width : -width, true);
      expect(host.querySelector('[data-resizing]')).toBeNull();
      const range = commit.mock.calls[0]![1];
      expect(range.end - range.start).toBeCloseTo(240 / width);
      expect(edge === 'start' ? range.end : range.start).toBe(edge === 'start' ? 4 : 2);
      renderTrack([{ ...zoom('a', 2, 4), ...range }], commit);
      expect((Number.parseFloat(block.style.width) * width) / 100).toBeCloseTo(24);
    });
  }
}

it('keeps a cut-boundary fixed end and speed-projected minimum consistent with the preview', async () => {
  const sourceEdits: ReviewEdit[] = [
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
    { id: 'cut', kind: 'cut', start: 4, end: 5, requestedStart: 4, requestedEnd: 5 },
  ];
  const projection = createTrackProjection(10, sourceEdits);
  const commit = vi.fn();
  const track = renderTrack([zoom('a', 1, 2)], commit, null, { projection });
  const block = track.blocks[0]!;
  Object.assign(block, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  await track.event(block.querySelector('[data-zoom-edge="start"]')!, 'pointerdown', 200);
  await track.event(block, 'pointermove', 900, true);
  expect(Number.parseFloat(block.style.width)).toBeCloseTo(2.4);
  expect(Number.parseFloat(block.style.left)).toBeCloseTo(37.6);
  expect(resizingGuidePercent(host)).toBeCloseTo(37.6);
  await track.event(block, 'pointerup', 900, true);
  expect(commit).toHaveBeenCalledWith('a', { start: 1.88, end: 2, timeDomain: 'result' }, 'start');
  expect(projection.source(commit.mock.calls[0]![1].end, 'end')).toBe(4);
  expect(host.querySelector('[data-zoom-guide]')).toBeNull();
});

it.each([true, false])(
  'keeps the released focus until delayed note admission (accepted %s)',
  async (accepted) => {
    let admit!: () => void;
    const commit = vi.fn();
    const track = renderTrack([zoom('a', 2, 4)], commit, null, {
      beforeAction: (action, refused) => {
        admit = accepted ? action : refused!;
      },
    });
    const block = track.blocks[0]!;
    Object.assign(block, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
    await track.event(block, 'pointerdown', 200);
    await track.event(block, 'pointermove', 400);
    await track.event(block, 'pointerup', 400);
    expect(Number.parseFloat(block.style.left)).toBeCloseTo(40);
    expect(commit).not.toHaveBeenCalled();
    await act(async () => admit());
    if (accepted) expect(commit).toHaveBeenCalledExactlyOnceWith('a', { start: 4, end: 6 }, 'move');
    else {
      expect(commit).not.toHaveBeenCalled();
      expect(Number.parseFloat(block.style.left)).toBeCloseTo(20);
    }
  }
);

it('formats timeline scale and tooltip with one localized decimal without mutating the region', () => {
  const region = zoom('fraction', 2, 4);
  region.transform.scale = 1.6666666667;
  for (const [language, expected] of [
    ['en', '1.7×'],
    ['ru', '1,7×'],
  ] as const) {
    locale.value = language;
    const view = renderTrack([region], vi.fn());
    expect(view.blocks[0]!.textContent).toContain(expected);
    expect(view.blocks[0]!.title).toContain(expected);
    expect(view.blocks[0]!.getAttribute('aria-label')).toContain(expected);
    expect(view.blocks[0]!.dataset['reviewHint']).toContain(expected);
    expect(view.blocks[0]!.textContent).not.toContain('666666');
    expect(region.transform.scale).toBe(1.6666666667);
  }
  region.transform.scale = 2;
  const view = renderTrack([region], vi.fn());
  expect(view.blocks[0]!.title).toContain('2×');
  expect(view.blocks[0]!.title).not.toContain('2,0');
  locale.value = 'en';
});

it('omits the unused zoom scale from 3D camera labels and hints', () => {
  const view = renderTrack([{ ...zoom('camera', 2, 4), effect: '3d' }], vi.fn());
  const camera = view.blocks[0]!;
  expect(camera.textContent).toContain('gallery.videoReview.focus3d');
  expect(camera.textContent).not.toContain('×');
  expect(camera.title).not.toContain('×');
  expect(camera.getAttribute('aria-label')).not.toContain('×');
  expect(camera.dataset['reviewHint']).not.toContain('×');
});

it('marks disabled focus content as muted without disabling selection', async () => {
  const view = renderTrack([zoom('z1', 2, 4)], vi.fn(), 0, { enabled: false });
  const row = view.lane.closest('[data-review-track-muted]');
  expect(row?.getAttribute('data-review-track-muted')).toBe('true');
  expect(view.blocks[0]!.tabIndex).toBe(0);
  expect(view.blocks[0]!.getAttribute('aria-disabled')).toBeNull();
  renderTrack([zoom('z1', 2, 4)], vi.fn());
  expect(row?.getAttribute('data-review-track-muted')).toBe('false');
});

for (const spotlight of [false, true]) {
  it(
    'keeps authored plate geometry when Cut is created over existing focus ' +
      (spotlight ? 'Spotlight' : 'Zoom'),
    () => {
      const cut: ReviewEdit = {
        id: 'cut',
        kind: 'cut',
        start: 3,
        end: 7,
        requestedStart: 3,
        requestedEnd: 7,
      };
      const original = {
        ...zoom('a', 2, 6),
        ...(spotlight ? { spotlight: createQuickEditSpotlight() } : {}),
      };
      const regions = reconcileReviewFocus({
        regions: [original],
        duration: 10,
        before: [],
        after: [cut],
        edit: cut,
        preserveUnderCuts: true,
      });
      const projection = createTrackProjection(10, [cut]);
      const track = renderTrack(regions, vi.fn(), null, {
        projection,
        edits: [cut],
        duration: projection.resultDuration,
      });
      expect(track.blocks[0]!.style.left).toBe('20%');
      expect(track.blocks[0]!.style.width).toBe('40%');
      expect(track.blocks[0]!.dataset['cutSuppressed']).toBe('true');
    }
  );

  it(
    'does not stretch or jump authored focus dragged under an existing Cut ' +
      (spotlight ? 'Spotlight' : 'Zoom'),
    async () => {
      const cut: ReviewEdit = {
        id: 'cut',
        kind: 'cut',
        start: 3,
        end: 7,
        requestedStart: 3,
        requestedEnd: 7,
      };
      const projection = createTrackProjection(10, [cut]);
      const region = {
        ...zoom('a', 0, 2),
        sourceAnchor: { start: 0, end: 2 },
        ...(spotlight ? { spotlight: createQuickEditSpotlight() } : {}),
      };
      const commit = vi.fn();
      const track = renderTrack([region], commit, null, {
        projection,
        edits: [cut],
        duration: projection.resultDuration,
      });
      const block = track.blocks[0]!;
      Object.assign(block, {
        setPointerCapture: vi.fn(),
        hasPointerCapture: () => true,
        releasePointerCapture: vi.fn(),
      });
      await track.event(block, 'pointerdown', 100);
      await track.event(block, 'pointermove', 500, true);
      expect(Number.parseFloat(block.style.left)).toBeCloseTo(40);
      expect(Number.parseFloat(block.style.width)).toBeCloseTo(20);
      expect(block.dataset['cutSuppressed']).toBe('true');
      await track.event(block, 'pointermove', 600, true);
      expect(Number.parseFloat(block.style.left)).toBeCloseTo(50);
      expect(Number.parseFloat(block.style.width)).toBeCloseTo(20);
      await track.event(block, 'pointermove', 800, true);
      expect(Number.parseFloat(block.style.left)).toBeCloseTo(70);
      expect(Number.parseFloat(block.style.width)).toBeCloseTo(20);
      expect(block.dataset['cutSuppressed']).toBe('false');
      await track.event(block, 'pointermove', 200, true);
      expect(Number.parseFloat(block.style.left)).toBeCloseTo(10);
      expect(Number.parseFloat(block.style.width)).toBeCloseTo(20);
      expect(block.dataset['cutSuppressed']).toBe('false');
      await track.event(block, 'pointermove', 700, true);
      expect(Number.parseFloat(block.style.left)).toBeCloseTo(60);
      expect(block.dataset['cutSuppressed']).toBe('true');
      await track.event(block, 'pointerup', 700, true);
      expect(commit).toHaveBeenCalledExactlyOnceWith(
        'a',
        {
          start: 3,
          end: 5,
          timeDomain: 'result',
          visualAnchor: [
            { start: 6, end: 7, offset: 0, rate: 1 },
            { start: 7, end: 8, offset: 1, rate: 1 },
          ],
        },
        'move'
      );
    }
  );
}

it('does not magnet focus to invisible codec keyframes', async () => {
  const commit = vi.fn();
  const track = renderTrack([zoom('a', 0, 1)], commit, 9);
  const block = track.blocks[0]!;
  Object.assign(block, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  await track.event(block, 'pointerdown', 0);
  await track.event(block, 'pointermove', 195);
  await track.event(block, 'pointerup', 195);
  expect(commit).toHaveBeenLastCalledWith(
    'a',
    { start: expect.closeTo(1.95, 8), end: expect.closeTo(2.95, 8) },
    'move'
  );
});

it('snaps to the latest committed playhead after a time-only update', async () => {
  const commit = vi.fn();
  const regions = [zoom('a', 2, 4)];
  renderTrack(regions, commit, 9);
  const track = renderTrack(regions, commit, 2);
  const block = track.blocks[0]!;
  Object.assign(block, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  await track.event(block, 'pointerdown', 200);
  await track.event(block, 'pointermove', 206);
  await track.event(block, 'pointerup', 206);
  expect(commit).toHaveBeenLastCalledWith('a', { start: 2, end: 4 }, 'move');
});

it('retains a visible playhead target coinciding with the moving focus old edge', async () => {
  const commit = vi.fn();
  const track = renderTrack([zoom('a', 2, 4)], commit, 2);
  const block = track.blocks[0]!;
  Object.assign(block, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  await track.event(block, 'pointerdown', 200);
  await track.event(block, 'pointermove', 206);
  await track.event(block, 'pointerup', 206);
  expect(commit).toHaveBeenLastCalledWith('a', { start: 2, end: 4 }, 'move');
});

it.each([false, true])(
  'preserves visible timeline-end snapping with Alt bypass %s',
  async (shift) => {
    const commit = vi.fn();
    const track = renderTrack([zoom('a', 1, 2)], commit, 9);
    const block = track.blocks[0]!;
    Object.assign(block, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
    await track.event(block, 'pointerdown', 100);
    await track.event(block, 'pointermove', 5, shift);
    await track.event(block, 'pointerup', 5, shift);
    expect(commit).toHaveBeenLastCalledWith(
      'a',
      {
        start: expect.closeTo(shift ? 0.05 : 0, 8),
        end: expect.closeTo(shift ? 1.05 : 1, 8),
      },
      'move'
    );
  }
);

it.each([false, true])(
  'repacks transient anchored ranges and restores rows on Escape (projection=%s)',
  async (projected) => {
    const overlay = (id: string, start: number, end: number) => ({
      ...zoom(id, start, end),
      sourceAnchor: { start, end },
      spotlight: createQuickEditSpotlight(),
    });
    const commit = vi.fn();
    const projection = projected ? createTrackProjection(10, []) : undefined;
    const track = renderTrack([overlay('a', 0, 2), overlay('b', 3, 5)], commit, null, {
      ...(projection ? { projection } : {}),
    });
    const [first, second] = track.blocks;
    first!.setPointerCapture = vi.fn();
    first!.hasPointerCapture = vi.fn(() => false);
    expect(first!.style.top).toBe(second!.style.top);
    await track.event(first!, 'pointerdown', 0);
    await track.event(first!, 'pointermove', 300, true);
    expect(first!.style.top).not.toBe(second!.style.top);
    expect(track.lane.style.height).toBe('72px');
    expect(commit).not.toHaveBeenCalled();
    await act(async () =>
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    );
    expect(first!.style.top).toBe(second!.style.top);
    await track.event(first!, 'pointerup', 300, true);
    expect(commit).not.toHaveBeenCalled();
  }
);

it('offers the immediate Spotlight neighbor instead of a stored link across it', async () => {
  const overlay = (id: string, start: number, end: number) => ({
    ...zoom(id, start, end),
    spotlight: createQuickEditSpotlight(),
  });
  const onLink = vi.fn();
  const onSelectLink = vi.fn();
  const track = renderTrack(
    [{ ...overlay('a', 0, 2), linkTo: 'b' }, overlay('c', 3, 4), overlay('b', 6, 8)],
    vi.fn(),
    null,
    { onLink, onSelectLink, selectedId: 'a' }
  );
  const link = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.zoomLink"][data-connected="false"]'
  )!;
  expect(
    host.querySelector('[data-ui="gallery.videoReview.zoomLink"][data-connected="true"]')
  ).toBeNull();
  expect(link.style.left).toBe('min(20% + 2px, 30% - 22px)');
  expect(link.style.width).toBe('20px');
  expect(track.blocks[0]!.style.top).toBe(track.blocks[2]!.style.top);
  expect(track.blocks[0]!.style.top).toBe(track.blocks[1]!.style.top);
  await act(async () => link.click());
  expect(onSelectLink).toHaveBeenCalledWith('a');
  expect(onLink).toHaveBeenCalledWith('a', 'c');
  expect(host.querySelectorAll('[data-ui="gallery.videoReview.zoomLink"]')).toHaveLength(1);
});

it('offers no Border links or camera link across an intervening camera', async () => {
  const { createQuickEditBorder } =
    await import('../../features/video/project/scene/focus-appearance');
  renderTrack(
    [
      { ...zoom('a', 0, 2), border: createQuickEditBorder() },
      { ...zoom('b', 6, 8), border: createQuickEditBorder() },
    ],
    vi.fn(),
    null,
    { onLink: vi.fn() }
  );
  expect(host.querySelector('[data-ui="gallery.videoReview.zoomLink"]')).toBeNull();
  renderTrack([zoom('a', 0, 2), zoom('c', 1, 4), zoom('b', 6, 8)], vi.fn(), null, {
    onLink: vi.fn(),
  });
  const links = [
    ...host.querySelectorAll<HTMLButtonElement>('[data-ui="gallery.videoReview.zoomLink"]'),
  ];
  expect(links.some((link) => link.style.left === '20%')).toBe(false);
});

it('packs adjacent intervals on their own View and Graphics rows', async () => {
  const { createQuickEditBorder } =
    await import('../../features/video/project/scene/focus-appearance');
  const track = renderTrack(
    [
      zoom('camera-a', 0, 2),
      { ...zoom('spotlight', 2, 4), spotlight: createQuickEditSpotlight() },
      { ...zoom('border', 4, 6), border: createQuickEditBorder() },
      zoom('camera-b', 6, 8),
    ],
    vi.fn()
  );
  expect(track.blocks).toHaveLength(4);
  expect(track.lane.querySelectorAll('[role="button"]')).toHaveLength(2);
  expect(
    host.querySelectorAll('[data-ui="gallery.videoReview.graphicMotionLane"] [role="button"]')
  ).toHaveLength(2);
  expect(new Set(track.blocks.map((block) => block.style.top)).size).toBe(1);
  expect(track.lane.style.height).toBe('36px');
});

it.each(['zoom', 'spotlight'] as const)(
  'does not offer a %s link across an installed focus of another type',
  async (kind) => {
    const { createQuickEditBorder } =
      await import('../../features/video/project/scene/focus-appearance');
    const endpoint = (id: string, start: number, end: number) => ({
      ...zoom(id, start, end),
      ...(kind === 'spotlight' ? { spotlight: createQuickEditSpotlight() } : {}),
    });
    for (const middle of [
      { ...zoom('middle', 3, 4), border: createQuickEditBorder() },
      {
        ...zoom('middle', 3, 4),
        ...(kind === 'zoom' ? { spotlight: createQuickEditSpotlight() } : {}),
      },
    ]) {
      for (const connected of [false, true]) {
        renderTrack(
          [
            { ...endpoint('a', 0, 2), ...(connected ? { linkTo: 'b' } : {}) },
            middle,
            endpoint('b', 6, 8),
          ],
          vi.fn(),
          null,
          { onLink: vi.fn(), onSelectLink: vi.fn() }
        );
        expect(host.querySelector('[data-ui="gallery.videoReview.zoomLink"]')).toBeNull();
      }
    }
  }
);

it.each(['start', 'end'] as const)(
  'shows unchanged source duration on initial %s capture of legacy focus across Speed',
  async (edge) => {
    const projection = createTrackProjection(10, [
      {
        id: 'speed',
        kind: 'speed',
        start: 2,
        end: 6,
        requestedStart: 2,
        requestedEnd: 6,
        rate: 2,
        audio: 'speed',
      },
    ]);
    const track = renderTrack([zoom('legacy', 2.5, 3.5)], vi.fn(), null, { projection });
    const block = track.blocks[0]!;
    Object.assign(block, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
    await track.event(
      block.querySelector(`[data-zoom-edge="${edge}"]`)!,
      'pointerdown',
      edge === 'start' ? 300 : 500
    );
    const readout = host.querySelector('[data-ui="gallery.videoReview.resizeDuration"]');
    expect(readout?.textContent).toBe('Duration 2.00 sWas 2.00 s · 0.00 s');
  }
);

it('snaps a focus trim to a source loop edge through a speed projection', async () => {
  const speed: ReviewEdit = {
    id: 'speed',
    kind: 'speed',
    start: 2,
    end: 6,
    requestedStart: 2,
    requestedEnd: 6,
    rate: 2,
    audio: 'speed',
  };
  const projection = createTrackProjection(10, [speed]);
  const commit = vi.fn();
  const view = renderTrack([zoom('a', 0, 2)], commit, null, {
    projection,
    toOutputTime: projection.output,
    duration: 8,
    snapTimes: [4, 7],
  });
  const block = view.blocks[0]!;
  Object.assign(block, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  const end = block.querySelector('[data-zoom-edge="end"]')!;
  await view.event(end, 'pointerdown', 200);
  await view.event(block, 'pointermove', 395);
  await view.event(block, 'pointerup', 395);
  expect(commit).toHaveBeenCalledWith('a', expect.objectContaining({ end: 3 }), 'end');
});

it('retains focus row geometry while selection changes and invalidates authored ranges', () => {
  const pack = vi.spyOn(focusLayout, 'packQuickEditFocusRows');
  const regions = [zoom('first', 0, 2), zoom('second', 1, 3)];
  const commit = vi.fn();
  renderTrack(regions, commit, null, { selectedId: 'first' });
  pack.mockClear();
  renderTrack(regions, commit, null, { selectedId: 'second' });
  expect(pack).not.toHaveBeenCalled();
  renderTrack([...regions, zoom('third', 1.5, 4)], commit, null, { selectedId: 'second' });
  expect(pack).toHaveBeenCalledOnce();
});

it('packs automatic 3D and zoom using the same intervals as their visible blocks', () => {
  const track = renderTrack(
    [
      { ...zoom('manual', 0, 2), sourceAnchor: { start: 0, end: 2 } },
      {
        ...zoom('automatic', 4, 6),
        effect: '3d',
        sourceAnchor: { start: 1, end: 3 },
        spatialClock: { offset: 0, rate: 1, duration: 2 },
        cursorComposition: { mode: 'orbit', amount: 0.5, smoothness: 0.6 },
      },
    ],
    vi.fn(),
    null
  );
  const [manual, automatic] = track.blocks;
  expect(manual!.style.left).toBe('0%');
  expect(automatic!.style.left).toBe('10%');
  expect(manual!.style.top).not.toBe(automatic!.style.top);
});

it.each([false, true])(
  'separates dormant Spotlight and View blocks (projection=%s)',
  (projected) => {
    const projection = projected ? createTrackProjection(10, []) : undefined;
    const spotlight = {
      ...zoom('hidden-by-cut', 1, 4),
      spotlight: createQuickEditSpotlight(),
      dormant: true,
      sourceAnchor: { start: 1, end: 4 },
    };
    const track = renderTrack([spotlight, zoom('visible-camera', 2, 3)], vi.fn(), null, {
      ...(projection ? { projection } : {}),
    });
    expect(track.blocks).toHaveLength(2);
    expect(track.blocks[0]!.parentElement).not.toBe(track.blocks[1]!.parentElement);
    expect(track.blocks[0]!.style.top).toBe(track.blocks[1]!.style.top);
    expect(track.lane.style.height).toBe('36px');
  }
);

it('ignores secondary pointers during a Focus keyframe drag and discards on owner cancel', async () => {
  const onMoveKey = vi.fn();
  const keyed: QuickEditZoomRegion = {
    ...zoom('a', 0, 10),
    keys: [
      { id: 'k1', at: 0.2, family: 'zoom', transform: { scale: 1.5, centerX: 0.5, centerY: 0.5 } },
      { id: 'k2', at: 0.8, family: 'zoom', transform: { scale: 2, centerX: 0.5, centerY: 0.5 } },
    ],
  };
  const track = renderTrack([keyed], vi.fn(), null, {
    selectedId: 'a',
    selectedKeyId: 'k1',
    onMoveKey,
    onSelectKey: vi.fn(),
  });
  const block = track.blocks[0]!;
  const captured = new Set<number>();
  Object.assign(block, {
    setPointerCapture: vi.fn((id: number) => captured.add(id)),
    hasPointerCapture: vi.fn((id: number) => captured.has(id)),
    releasePointerCapture: vi.fn((id: number) => captured.delete(id)),
  });
  const dispatchPointer = (target: Element, type: string, x: number, pointerId: number) =>
    act(async () => {
      if (type === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
      const event = new MouseEvent(type, { bubbles: true, clientX: x, button: 0 });
      Object.defineProperty(event, 'pointerId', { value: pointerId });
      target.dispatchEvent(event);
    });
  const k1 = block.querySelector<HTMLElement>('[data-focus-key="k1"]')!;
  const k2 = block.querySelector<HTMLElement>('[data-focus-key="k2"]')!;

  expect(k1.style.cursor).toBe('grab');
  expect(k2.style.cursor).toBe('grab');
  await dispatchPointer(k1, 'pointerdown', 200, 1);
  expect(k1.style.cursor).toBe('grab');
  await dispatchPointer(block, 'pointermove', 300, 1);
  expect(k1.style.cursor).toBe('grabbing');
  expect(Number.parseFloat(k1.style.left)).toBeCloseTo(30);

  await dispatchPointer(k2, 'pointerdown', 800, 2);
  await dispatchPointer(block, 'pointermove', 700, 2);
  await dispatchPointer(block, 'pointerup', 700, 2);
  await dispatchPointer(block, 'pointercancel', 700, 2);
  await dispatchPointer(block, 'lostpointercapture', 700, 2);
  expect(onMoveKey).not.toHaveBeenCalled();
  expect(Number.parseFloat(k1.style.left)).toBeCloseTo(30);

  await dispatchPointer(block, 'pointerup', 300, 1);
  expect(onMoveKey).toHaveBeenCalledTimes(1);
  expect(onMoveKey).toHaveBeenLastCalledWith('a', 'k1', expect.closeTo(0.3, 6));

  await dispatchPointer(k1, 'pointerdown', 200, 3);
  await dispatchPointer(block, 'pointermove', 350, 3);
  await dispatchPointer(block, 'pointercancel', 350, 3);
  expect(k1.style.cursor).toBe('grab');
  await dispatchPointer(block, 'pointerup', 350, 3);
  expect(onMoveKey).toHaveBeenCalledTimes(1);
  expect(Number.parseFloat(k1.style.left)).toBeCloseTo(20);
});

it('retains the last visible Focus keyframe phase instead of clamping into a Cut-hidden neighbor', async () => {
  const cut: ReviewEdit = {
    id: 'cut',
    kind: 'cut',
    start: 4,
    end: 6,
    requestedStart: 4,
    requestedEnd: 6,
  };
  const projection = createTrackProjection(10, [cut]);
  const onMoveKey = vi.fn();
  const region: QuickEditZoomRegion = {
    ...zoom('a', 0, 8),
    sourceAnchor: { start: 0, end: 10 },
    keys: [
      { id: 'k1', at: 0.2, family: 'zoom', transform: { scale: 1.5, centerX: 0.5, centerY: 0.5 } },
      {
        id: 'kHidden',
        at: 0.5,
        family: 'zoom',
        transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
      },
      { id: 'k3', at: 0.8, family: 'zoom', transform: { scale: 2.5, centerX: 0.5, centerY: 0.5 } },
    ],
  };
  const track = renderTrack([region], vi.fn(), null, {
    projection,
    edits: [cut],
    duration: projection.resultDuration,
    selectedId: 'a',
    selectedKeyId: 'k1',
    onMoveKey,
    onSelectKey: vi.fn(),
  });
  const block = track.blocks[0]!;
  Object.assign(block, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  const dispatchPointer = (target: Element, type: string, x: number, pointerId: number) =>
    act(async () => {
      if (type === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
      const event = new MouseEvent(type, { bubbles: true, clientX: x, button: 0 });
      Object.defineProperty(event, 'pointerId', { value: pointerId });
      target.dispatchEvent(event);
    });
  const k1 = block.querySelector<HTMLElement>('[data-focus-key="k1"]')!;
  const k3 = block.querySelector<HTMLElement>('[data-focus-key="k3"]')!;

  // Forward drag across Cut toward visible 0.65 must retain visible 0.3, not clamp to hidden 0.499.
  await dispatchPointer(k1, 'pointerdown', 200, 1);
  await dispatchPointer(block, 'pointermove', 300, 1);
  await dispatchPointer(block, 'pointermove', 650, 1);
  await dispatchPointer(block, 'pointerup', 650, 1);
  expect(onMoveKey).toHaveBeenCalledTimes(1);
  expect(onMoveKey).toHaveBeenLastCalledWith('a', 'k1', expect.closeTo(0.3, 6));

  // Backward drag across Cut toward visible 0.35 must retain visible 0.7, not clamp to hidden 0.501.
  await dispatchPointer(k3, 'pointerdown', 800, 2);
  await dispatchPointer(block, 'pointermove', 700, 2);
  await dispatchPointer(block, 'pointermove', 350, 2);
  await dispatchPointer(block, 'pointerup', 350, 2);
  expect(onMoveKey).toHaveBeenCalledTimes(2);
  expect(onMoveKey).toHaveBeenLastCalledWith('a', 'k3', expect.closeTo(0.7, 6));
});

it.each([
  { placement: 'leading', start: 1, holdAt: 1, span: 4 },
  { placement: 'leading at frame zero', start: 0, holdAt: 0, span: 4 },
  { placement: 'interior', start: 1, holdAt: 2, span: 4 },
  { placement: 'trailing', start: 1, holdAt: 3, span: 2 },
])(
  'aligns source-anchored Focus key markers and drag after a $placement Hold',
  async ({ start, holdAt, span }) => {
    const end = start + 2;
    const hold: ReviewEdit = {
      id: 'hold',
      kind: 'freeze',
      start: holdAt,
      end: holdAt,
      requestedStart: holdAt,
      requestedEnd: holdAt,
      duration: 2,
      frameTime: holdAt,
      frameDuration: 0.04,
    };
    const region = zoom('a', start, end);
    const authored: QuickEditZoomRegion = {
      ...region,
      sourceAnchor: { start, end },
      keys: [
        { id: 'early', at: 0.125, family: 'zoom', transform: region.transform },
        { id: 'k1', at: 0.375, family: 'zoom', transform: region.transform },
      ],
    };
    const regions = reconcileReviewFocus({
      regions: [authored],
      duration: 10,
      before: [],
      after: [hold],
      edit: hold,
      preserveUnderCuts: true,
    });
    const projection = createTrackProjection(10, [hold]);
    const segments = projection.display.parts.map((part) => part.segment);
    const reconciled = regions[0]!;
    const presentedTime = resolveQuickEditFocusKeyPresentedTime(reconciled, 0.375, segments);
    expect(presentedTime).toBeCloseTo(start + span * 0.375, 6);

    const onMoveKey = vi.fn();
    const track = renderTrack(regions, vi.fn(), null, {
      projection,
      edits: [hold],
      duration: projection.resultDuration,
      selectedId: 'a',
      selectedKeyId: 'k1',
      onMoveKey,
      onSelectKey: vi.fn(),
    });
    const block = track.blocks[0]!;
    Object.assign(block, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
    const earlyMarker = block.querySelector<HTMLElement>('[data-focus-key="early"]')!;
    const marker = block.querySelector<HTMLElement>('[data-focus-key="k1"]')!;
    const laneRect = track.lane.getBoundingClientRect();
    const blockLeftPercent = Number.parseFloat(block.style.left);
    const blockWidthPercent = Number.parseFloat(block.style.width);
    const markerLeftPercent = Number.parseFloat(marker.style.left);
    const expectedDisplayTime = projection.display.resultToDisplay(presentedTime!);
    // Compare percentages after CSSOM serialization, which rounds repeating fractions.
    const expectedPercent = (seconds: number) => {
      const probe = document.createElement('div');
      probe.style.width = (seconds / projection.display.duration) * 100 + '%';
      return Number.parseFloat(probe.style.width);
    };
    expect.soft(blockLeftPercent).toBe(expectedPercent(start));
    expect.soft(blockWidthPercent).toBe(expectedPercent(span));
    expect.soft(Number.parseFloat(earlyMarker.style.left)).toBeCloseTo(12.5, 4);
    expect.soft(markerLeftPercent).toBeCloseTo(37.5, 4);
    expect.soft(start + (span * markerLeftPercent) / 100).toBeCloseTo(expectedDisplayTime, 6);

    const dispatchPointer = (target: Element, type: string, x: number, pointerId: number) =>
      act(async () => {
        if (type === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
        const event = new MouseEvent(type, { bubbles: true, clientX: x, button: 0 });
        Object.defineProperty(event, 'pointerId', { value: pointerId });
        target.dispatchEvent(event);
      });
    const markerX =
      laneRect.left +
      ((blockLeftPercent + (blockWidthPercent * markerLeftPercent) / 100) / 100) * laneRect.width;
    const dragPx = 25;
    const expectedDeltaPhase = ((dragPx / laneRect.width) * projection.display.duration) / span;

    await dispatchPointer(marker, 'pointerdown', markerX, 1);
    await dispatchPointer(block, 'pointermove', markerX + dragPx, 1);
    await dispatchPointer(block, 'pointerup', markerX + dragPx, 1);

    expect(onMoveKey).toHaveBeenCalledTimes(1);
    expect(onMoveKey).toHaveBeenLastCalledWith(
      'a',
      'k1',
      expect.closeTo(0.375 + expectedDeltaPhase, 4)
    );
  }
);

it('keeps boundary marks clear of trim hit targets on narrow keyed Zoom pills', async () => {
  const onDragCommit = vi.fn();
  const onSelectKey = vi.fn();
  const keyedNarrow: QuickEditZoomRegion = {
    ...zoom('narrow', 2, 2.24),
    transform: { scale: 2.5, centerX: 0.5, centerY: 0.5 },
    keys: [
      {
        id: 'start-k',
        at: 0,
        family: 'zoom',
        transform: { scale: 1.5, centerX: 0.5, centerY: 0.5 },
      },
      {
        id: 'mid-k',
        at: 0.5,
        family: 'zoom',
        transform: { scale: 2.2, centerX: 0.5, centerY: 0.5 },
      },
      { id: 'end-k', at: 1, family: 'zoom', transform: { scale: 3, centerX: 0.5, centerY: 0.5 } },
    ],
  };
  const track = renderTrack([keyedNarrow], onDragCommit, null, {
    selectedId: 'narrow',
    selectedKeyId: 'start-k',
    onSelectKey,
  });
  const block = track.blocks[0]!;
  Object.assign(block, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });

  // Keyed Zoom omits static scale suffix from pill text, title, and hover hint.
  expect(block.textContent).not.toContain('2.5×');
  expect(block.title).not.toContain('2.5×');
  expect(block.dataset['reviewHint']).not.toContain('2.5×');

  // Endpoint selection uses the marker's hit target without starting an interval drag.
  const startMark = block.querySelector<HTMLElement>('[data-focus-boundary-mark="start"]')!;
  const endMark = block.querySelector<HTMLElement>('[data-focus-boundary-mark="end"]')!;
  expect(startMark.tagName).toBe('BUTTON');
  expect(endMark.tagName).toBe('BUTTON');
  expect(startMark.dataset['localSpaceActivation']).toBe('true');
  expect(endMark.dataset['localSpaceActivation']).toBe('true');
  expect(startMark.dataset['focusBoundarySelected']).toBe('true');
  expect(block.querySelectorAll('[data-focus-key]')).toHaveLength(3);
  await track.event(startMark, 'pointerdown', 200);
  await track.event(startMark, 'pointerup', 200);
  await track.event(startMark, 'click', 200);
  expect(onSelectKey).toHaveBeenCalledExactlyOnceWith('narrow', 'start-k');
  await act(async () => {
    endMark.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(onSelectKey).toHaveBeenLastCalledWith('narrow', 'end-k');
  expect(onDragCommit).not.toHaveBeenCalled();
  onSelectKey.mockClear();
  const midMarker = block.querySelector<HTMLElement>('[data-focus-key="mid-k"]')!;
  expect(midMarker).not.toBeNull();
  expect(midMarker.className).not.toContain('top-1/2');

  // Horizontal trim grips keep default neutral z-index and full pill height without vertical clipping on keyed pills.
  const startEdge = block.querySelector<HTMLElement>('[data-zoom-edge="start"]')!;
  expect(startEdge.style.zIndex).toBe('');
  expect(startEdge.style.top).toBe('');
  await track.event(startEdge, 'pointerdown', 200);
  await track.event(block, 'pointermove', 150, true);
  await track.event(block, 'pointerup', 150, true);
  expect(onDragCommit).toHaveBeenCalledWith(
    'narrow',
    expect.objectContaining({ start: expect.closeTo(1.5, 4), end: 2.24 }),
    'start'
  );

  const endEdge = block.querySelector<HTMLElement>('[data-zoom-edge="end"]')!;
  expect(endEdge.style.zIndex).toBe('');
  expect(endEdge.style.top).toBe('');
  await track.event(endEdge, 'pointerdown', 224);
  await track.event(block, 'pointermove', 300, true);
  await track.event(block, 'pointerup', 300, true);
  expect(onDragCommit).toHaveBeenCalledWith(
    'narrow',
    expect.objectContaining({ start: 2, end: expect.closeTo(3, 4) }),
    'end'
  );
  expect(onSelectKey).not.toHaveBeenCalled();

  // Other Focus families use the same upper marker band.
  const spotlight = createQuickEditSpotlight();
  const keyedSpotlight: QuickEditZoomRegion = {
    ...zoom('spot', 4, 6),
    spotlight,
    keys: [
      {
        id: 'spot-k',
        at: 0.5,
        family: 'spotlight',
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
  const spotlightTrack = renderTrack([keyedSpotlight], vi.fn(), null, {
    selectedId: 'spot',
    selectedKeyId: 'spot-k',
  });
  const spotMarker = spotlightTrack.blocks[0]!.querySelector<HTMLElement>(
    '[data-focus-key="spot-k"]'
  )!;
  expect(spotMarker.className).not.toContain('top-1/2');
});

it('clamps ordinary Zoom key drags inside (0, 1) and lets stored near-edge keys move away', async () => {
  const onMoveKey = vi.fn();
  const keyed: QuickEditZoomRegion = {
    ...zoom('a', 0, 10),
    keys: [
      { id: 'k1', at: 0.2, family: 'zoom', transform: { scale: 1.5, centerX: 0.5, centerY: 0.5 } },
      { id: 'k2', at: 0.8, family: 'zoom', transform: { scale: 2, centerX: 0.5, centerY: 0.5 } },
    ],
  };
  const track = renderTrack([keyed], vi.fn(), null, {
    selectedId: 'a',
    selectedKeyId: 'k1',
    onMoveKey,
    onSelectKey: vi.fn(),
  });
  const block = track.blocks[0]!;
  Object.assign(block, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  const dispatchPointer = (target: Element, type: string, x: number, pointerId: number) =>
    act(async () => {
      if (type === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
      const event = new MouseEvent(type, { bubbles: true, clientX: x, button: 0 });
      Object.defineProperty(event, 'pointerId', { value: pointerId });
      target.dispatchEvent(event);
    });
  const k1 = block.querySelector<HTMLElement>('[data-focus-key="k1"]')!;
  const k2 = block.querySelector<HTMLElement>('[data-focus-key="k2"]')!;

  await dispatchPointer(k1, 'pointerdown', 200, 1);
  await dispatchPointer(block, 'pointermove', 0, 1);
  expect(Number.parseFloat(k1.style.left)).toBeCloseTo(0.1, 4);
  await dispatchPointer(block, 'pointerup', 0, 1);
  expect(onMoveKey).toHaveBeenLastCalledWith('a', 'k1', 0.001);

  await dispatchPointer(k2, 'pointerdown', 800, 2);
  await dispatchPointer(block, 'pointermove', 1000, 2);
  expect(Number.parseFloat(k2.style.left)).toBeCloseTo(99.9, 4);
  await dispatchPointer(block, 'pointerup', 1000, 2);
  expect(onMoveKey).toHaveBeenLastCalledWith('a', 'k2', 0.999);

  // Stored very-near-edge ordinary keys can move away from the edge within neighbor gap bounds.
  onMoveKey.mockClear();
  const nearEdge: QuickEditZoomRegion = {
    ...zoom('near', 0, 10),
    keys: [
      {
        id: 'near-start',
        at: 0.0002,
        family: 'zoom',
        transform: { scale: 1.5, centerX: 0.5, centerY: 0.5 },
      },
      {
        id: 'tight-left',
        at: 0.0015,
        family: 'zoom',
        transform: { scale: 1.8, centerX: 0.5, centerY: 0.5 },
      },
      {
        id: 'tight-right',
        at: 0.9985,
        family: 'zoom',
        transform: { scale: 2.2, centerX: 0.5, centerY: 0.5 },
      },
      {
        id: 'near-end',
        at: 0.9998,
        family: 'zoom',
        transform: { scale: 2.5, centerX: 0.5, centerY: 0.5 },
      },
    ],
  };
  const nearTrack = renderTrack([nearEdge], vi.fn(), null, {
    selectedId: 'near',
    selectedKeyId: 'near-start',
    onMoveKey,
    onSelectKey: vi.fn(),
  });
  const nearBlock = nearTrack.blocks[0]!;
  Object.assign(nearBlock, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  const nearStart = nearBlock.querySelector<HTMLElement>('[data-focus-key="near-start"]')!;
  const nearEnd = nearBlock.querySelector<HTMLElement>('[data-focus-key="near-end"]')!;

  await dispatchPointer(nearStart, 'pointerdown', 0.2, 3);
  await dispatchPointer(nearBlock, 'pointermove', 20, 3);
  await dispatchPointer(nearBlock, 'pointerup', 20, 3);
  expect(onMoveKey).toHaveBeenLastCalledWith('near', 'near-start', expect.closeTo(0.0005, 6));

  await dispatchPointer(nearEnd, 'pointerdown', 999.8, 4);
  await dispatchPointer(nearBlock, 'pointermove', 980, 4);
  await dispatchPointer(nearBlock, 'pointerup', 980, 4);
  expect(onMoveKey).toHaveBeenLastCalledWith('near', 'near-end', expect.closeTo(0.9995, 6));
});

it('selects Focus keyframes (including boundaries) on first click under capture retargeting', async () => {
  const onSelect = vi.fn();
  const onSelectKey = vi.fn();
  const onMoveKey = vi.fn();
  const onDragCommit = vi.fn();
  const keyed: QuickEditZoomRegion = {
    ...zoom('a', 0, 10),
    keys: [
      {
        id: 'start-k',
        at: 0,
        family: 'zoom',
        transform: { scale: 1.4, centerX: 0.5, centerY: 0.5 },
      },
      {
        id: 'mid-k',
        at: 0.5,
        family: 'zoom',
        transform: { scale: 1.8, centerX: 0.5, centerY: 0.5 },
      },
      {
        id: 'end-k',
        at: 1,
        family: 'zoom',
        transform: { scale: 2.2, centerX: 0.5, centerY: 0.5 },
      },
    ],
  };
  const track = renderTrack([keyed], onDragCommit, null, {
    selectedId: null,
    selectedKeyId: null,
    onSelect,
    onSelectKey,
    onMoveKey,
  });
  const block = track.blocks[0]!;
  const captured = new Set<number>();
  const setPointerCapture = vi.fn((id: number) => captured.add(id));
  const hasPointerCapture = vi.fn((id: number) => captured.has(id));
  const releasePointerCapture = vi.fn((id: number) => captured.delete(id));
  Object.assign(block, { setPointerCapture, hasPointerCapture, releasePointerCapture });
  const dispatchPointer = (target: Element, type: string, x: number, pointerId: number) =>
    act(async () => {
      const event = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX: x,
        button: 0,
      });
      Object.defineProperty(event, 'pointerId', { value: pointerId });
      target.dispatchEvent(event);
    });
  const startMark = block.querySelector<HTMLButtonElement>('[data-focus-boundary-mark="start"]')!;
  const midMark = block.querySelector<HTMLButtonElement>('[data-focus-key="mid-k"]')!;
  const endMark = block.querySelector<HTMLButtonElement>('[data-focus-boundary-mark="end"]')!;

  // First click on interior key of an unselected pill with real capture retargeting (pointerup + click on pill).
  await dispatchPointer(midMark, 'pointerdown', 500, 1);
  expect(setPointerCapture).toHaveBeenCalledExactlyOnceWith(1);
  await dispatchPointer(block, 'pointerup', 500, 1);
  await dispatchPointer(block, 'click', 500, 1);
  expect(onSelectKey).toHaveBeenCalledExactlyOnceWith('a', 'mid-k');
  expect(onSelect).not.toHaveBeenCalled();
  expect(onMoveKey).not.toHaveBeenCalled();
  expect(onDragCommit).not.toHaveBeenCalled();

  // Capture-retargeted click on the pill must not leave stale click suppression for subsequent marker activation.
  await act(async () => {
    endMark.click();
  });
  expect(onSelectKey).toHaveBeenCalledTimes(2);
  expect(onSelectKey).toHaveBeenLastCalledWith('a', 'end-k');
  expect(onSelect).not.toHaveBeenCalled();

  // First click on boundary keys of an unselected pill selects the boundary key directly without pill capture.
  onSelect.mockClear();
  onSelectKey.mockClear();
  setPointerCapture.mockClear();
  await dispatchPointer(startMark, 'pointerdown', 0, 2);
  await dispatchPointer(startMark, 'pointerup', 0, 2);
  await dispatchPointer(startMark, 'click', 0, 2);
  expect(onSelectKey).toHaveBeenCalledExactlyOnceWith('a', 'start-k');
  expect(onSelect).not.toHaveBeenCalled();
  expect(onDragCommit).not.toHaveBeenCalled();
  expect(setPointerCapture).not.toHaveBeenCalled();

  await dispatchPointer(endMark, 'pointerdown', 1000, 3);
  await dispatchPointer(endMark, 'pointerup', 1000, 3);
  await dispatchPointer(endMark, 'click', 1000, 3);
  expect(onSelectKey).toHaveBeenCalledTimes(2);
  expect(onSelectKey).toHaveBeenLastCalledWith('a', 'end-k');
  expect(onSelect).not.toHaveBeenCalled();
  expect(onDragCommit).not.toHaveBeenCalled();
  expect(setPointerCapture).not.toHaveBeenCalled();

  // Visible diamond glyphs inherit pointer-events from their marker button and activate on first click.
  const midGlyph = midMark.querySelector<HTMLElement>('span')!;
  const startGlyph = startMark.querySelector<HTMLElement>('span')!;
  expect(midGlyph.className).not.toContain('pointer-events-none');
  expect(startGlyph.className).not.toContain('pointer-events-none');
  onSelect.mockClear();
  onSelectKey.mockClear();
  setPointerCapture.mockClear();
  await dispatchPointer(midGlyph, 'pointerdown', 500, 4);
  expect(setPointerCapture).toHaveBeenCalledExactlyOnceWith(4);
  await dispatchPointer(block, 'pointerup', 500, 4);
  await dispatchPointer(block, 'click', 500, 4);
  expect(onSelectKey).toHaveBeenCalledExactlyOnceWith('a', 'mid-k');
  expect(onSelect).not.toHaveBeenCalled();

  onSelectKey.mockClear();
  setPointerCapture.mockClear();
  await dispatchPointer(startGlyph, 'pointerdown', 0, 5);
  await dispatchPointer(startGlyph, 'pointerup', 0, 5);
  await dispatchPointer(startGlyph, 'click', 0, 5);
  expect(onSelectKey).toHaveBeenCalledExactlyOnceWith('a', 'start-k');
  expect(onSelect).not.toHaveBeenCalled();
  expect(setPointerCapture).not.toHaveBeenCalled();
});

it('mounts a lifted interval and its key alongside other Graphics outside View', async () => {
  const { ReviewAnnotationLane } = await import('./timeline-lane-bindings');
  const { createReviewRectangle } =
    await import('../../features/video/review/annotation-effects/shape');
  const { createQuickEditAdvancedState } =
    await import('../../features/video/review/advanced/defaults');
  const advanced = createQuickEditAdvancedState();
  const live = createReviewRectangle(1, 6, 0, true),
    shape = createReviewRectangle(2, 5, 1);
  advanced.annotationEffects = { enabled: true, instances: [], shapeClips: [live, shape] };
  const curve = {
    id: live.id,
    name: 'Y',
    points: [{ id: 'y1', at: 1, target: 2, project: () => null }],
    seek: vi.fn(),
  };
  const editor = {
    curveSelection: { read: () => curve, subscribe: () => () => {} },
  } as unknown as React.ComponentProps<typeof ReviewAnnotationLane>['editor'];
  const graphicsLane = (
    <ReviewAnnotationLane
      sourceId="recording"
      tool=""
      editor={editor}
      advanced={advanced}
      onSelect={vi.fn()}
      snapshots={[]}
      duration={10}
      time={2}
      busy={false}
      selectedId={live.id}
      snapTimes={[]}
    />
  );
  renderTrack([zoom('focus', 1, 5)], vi.fn(), 2, { graphicsLane });
  const graphics = host.querySelector('[data-review-track="annotationEffects"]')!;
  expect(graphics.querySelectorAll('[data-annotation-effect-id]')).toHaveLength(2);
  expect(host.querySelector('[data-review-track="zoom"] [data-annotation-effect-id]')).toBeNull();
  const key = graphics.querySelector<HTMLButtonElement>('[data-property-key]')!;
  expect(
    key.closest('[data-annotation-effect-id]')?.getAttribute('data-annotation-effect-id')
  ).toBe(live.id);
  expect(key.style.left).toBe('20%');
  key.click();
  expect(curve.seek).toHaveBeenCalledWith(2);
});

it('reveals the selected Graphics subrow below pinned Video without changing the horizontal scroll', async () => {
  const { createQuickEditBorder } =
    await import('../../features/video/project/scene/focus-appearance');
  host.dataset['ui'] = 'gallery.videoReview.timelineViewport';
  host.style.scrollPaddingBlockStart = '50px';
  host.scrollLeft = 195;
  vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 500, 130));
  const regions = [{ ...zoom('frame', 0, 2), border: createQuickEditBorder() }];
  const item = renderTrack(regions, vi.fn()).blocks[0]!;
  vi.spyOn(item, 'getBoundingClientRect').mockReturnValue(new DOMRect(220, 154, 90, 30));
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
  renderTrack(regions, vi.fn(), null, { selectedId: 'frame' });
  for (const frame of frames.splice(0)) frame(0);
  expect(host.scrollTop).toBe(58);
  expect(host.scrollLeft).toBe(195);
});

it('publishes 3D Focus key drag display time without duration badge and clears on end or cancel', async () => {
  const speed: ReviewEdit = {
    id: 'speed',
    kind: 'speed',
    start: 2,
    end: 6,
    requestedStart: 2,
    requestedEnd: 6,
    rate: 2,
    audio: 'speed',
  };
  const projection = createTrackProjection(10, [speed]);
  const onBoundaryTime = vi.fn();
  const onSelectKey = vi.fn();
  const onMoveKey = vi.fn();
  const spatial: QuickEditZoomRegion = {
    ...zoom('spatial', 1, 5),
    effect: '3d',
    timeDomain: 'result',
    keys: [
      { id: 'k-start', at: 0, family: '3d', perspective: DEFAULT_CAMERA_PERSPECTIVE },
      { id: 'k-mid', at: 0.5, family: '3d', perspective: DEFAULT_CAMERA_PERSPECTIVE },
    ],
  };
  const track = renderTrack([spatial], vi.fn(), null, {
    projection,
    edits: [speed],
    toOutputTime: projection.output,
    selectedId: 'spatial',
    selectedKeyId: 'k-mid',
    onSelectKey,
    onMoveKey,
    onBoundaryTime,
  });
  const block = track.blocks[0]!;
  Object.assign(block, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  const dispatchPointer = (target: Element, type: string, x: number, pointerId: number) =>
    act(async () => {
      if (type === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
      const event = new MouseEvent(type, { bubbles: true, clientX: x, button: 0 });
      Object.defineProperty(event, 'pointerId', { value: pointerId });
      target.dispatchEvent(event);
    });
  const mid = block.querySelector<HTMLElement>('[data-focus-key="k-mid"]')!;
  const start = block.querySelector<HTMLElement>('[data-focus-boundary-mark="start"]')!;

  // Simple click on interior key does not emit preview time.
  await dispatchPointer(mid, 'pointerdown', 400, 1);
  expect(onBoundaryTime).not.toHaveBeenCalled();
  await dispatchPointer(block, 'pointerup', 400, 1);
  expect(onBoundaryTime).not.toHaveBeenCalled();
  expect(onSelectKey).toHaveBeenCalledExactlyOnceWith('spatial', 'k-mid');

  // Dragging across the 2x speed region publishes display time 5 (result 3.5 -> phase 0.625).
  await dispatchPointer(mid, 'pointerdown', 400, 2);
  expect(onBoundaryTime).not.toHaveBeenCalled();
  await dispatchPointer(block, 'pointermove', 500, 2);
  expect(onBoundaryTime.mock.calls).toEqual([[5, expect.any(Function)]]);
  expect(host.querySelector<HTMLElement>('[data-resizing]')?.style.left).toBe('calc(50% - 0.5px)');
  expect(host.querySelector('[data-ui="gallery.videoReview.resizeDuration"]')).toBeNull();
  await dispatchPointer(block, 'pointerup', 500, 2);
  expect(onBoundaryTime.mock.calls).toEqual([[5, expect.any(Function)], [null]]);
  expect(onMoveKey).toHaveBeenLastCalledWith('spatial', 'k-mid', expect.closeTo(0.625, 6));

  // Escape and lostpointercapture both clear the guide without committing.
  onBoundaryTime.mockClear();
  onMoveKey.mockClear();
  await dispatchPointer(mid, 'pointerdown', 400, 3);
  await dispatchPointer(block, 'pointermove', 600, 3);
  expect(onBoundaryTime.mock.calls).toEqual([[6, expect.any(Function)]]);
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
  expect(onBoundaryTime.mock.calls).toEqual([[6, expect.any(Function)], [null]]);
  expect(onMoveKey).not.toHaveBeenCalled();

  onBoundaryTime.mockClear();
  await dispatchPointer(mid, 'pointerdown', 400, 4);
  await dispatchPointer(block, 'pointermove', 600, 4);
  await dispatchPointer(block, 'lostpointercapture', 600, 4);
  expect(onBoundaryTime.mock.calls).toEqual([[6, expect.any(Function)], [null]]);
  expect(onMoveKey).not.toHaveBeenCalled();

  // Pinned boundary key stays non-draggable and never publishes preview time.
  onBoundaryTime.mockClear();
  await dispatchPointer(start, 'pointerdown', 100, 5);
  await dispatchPointer(block, 'pointermove', 200, 5);
  await dispatchPointer(block, 'pointerup', 200, 5);
  expect(onBoundaryTime).not.toHaveBeenCalled();
});

it('seeks 3D Focus key from 2.524 to 2.023 only after accepted release', async () => {
  const spatial: QuickEditZoomRegion = {
    ...zoom('spatial-3d', 0, 5),
    effect: '3d',
    timeDomain: 'result',
    keys: [
      { id: 'k-start', at: 0, family: '3d', perspective: DEFAULT_CAMERA_PERSPECTIVE },
      { id: 'k-mid', at: 2.524 / 5, family: '3d', perspective: DEFAULT_CAMERA_PERSPECTIVE },
      { id: 'k-end', at: 1, family: '3d', perspective: DEFAULT_CAMERA_PERSPECTIVE },
    ],
  };
  const onSelectKey = vi.fn();
  const seekResult = vi.fn();
  const setZoomCalls = vi.fn();
  let state: QuickEditZoomState = { enabled: true, regions: [spatial] };
  function Harness() {
    const [zoomState, setZoomState] = useState<QuickEditZoomState>(state);
    state = zoomState;
    const editor = useReviewZoomEditor({
      zoom: zoomState,
      setZoom: (update) => {
        setZoomCalls();
        setZoomState(update);
      },
      readZoom: () => state,
      seekResult,
      timelineDuration: 5,
      selection: 'spatial-3d',
      selectedKeyId: 'k-mid',
      onSelectKey,
    });
    return (
      <ReviewZoomTrack
        regions={zoomState.regions}
        duration={5}
        time={0}
        edits={[]}
        toOutputTime={(value) => value}
        selectedId={editor.selection}
        selectedKeyId={editor.selectedKeyId}
        onSelect={editor.setSelection}
        onSelectKey={editor.selectKey}
        onMoveKey={editor.moveKey}
        onDragCommit={editor.commitDrag}
      />
    );
  }
  act(() => root.render(<Harness />));
  const lane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.zoomLane"]')!;
  vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 40));
  const block = host.querySelector<HTMLElement>('[role="button"]')!;
  Object.assign(block, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  const dispatchPointer = (target: Element, type: string, x: number, pointerId: number) =>
    act(async () => {
      if (type === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
      const event = new MouseEvent(type, { bubbles: true, clientX: x, button: 0 });
      Object.defineProperty(event, 'pointerId', { value: pointerId });
      target.dispatchEvent(event);
    });
  const mid = block.querySelector<HTMLElement>('[data-focus-key="k-mid"]')!;

  // Dragging moves draft from 2.524 to 2.023 without moving the playhead; Escape cancels cleanly.
  gestureGuideSpy.mockClear();
  await dispatchPointer(mid, 'pointerdown', 504.8, 1);
  await dispatchPointer(block, 'pointermove', 404.6, 1);
  expect(Number.parseFloat(mid.style.left)).toBeCloseTo(40.46, 2);
  expect(seekResult).not.toHaveBeenCalled();
  expect(setZoomCalls).not.toHaveBeenCalled();
  const [dragGesture, dragDisplayTime, dragDraft] = gestureGuideSpy.mock.calls.at(-1)!;
  expect(dragGesture).not.toBeNull();
  expect(dragDisplayTime).toBeCloseTo(2.023, 3);
  expect(dragDraft).toEqual(expect.any(Function));
  const authoredBase: QuickEditAdvancedState = {
    ...createQuickEditAdvancedState(),
    zoom: state,
  };
  const drafted = dragDraft!(authoredBase);
  expect(drafted.zoom.regions[0]!.keys![1]!.at).toBeCloseTo(2.023 / 5, 6);
  expect(authoredBase.zoom.regions[0]!.keys![1]!.at).toBeCloseTo(2.524 / 5, 6);
  expect(drafted.ui).toBe(authoredBase.ui);
  // Unchanged target keeps the memoized draft reference across rerenders.
  act(() => root.render(<Harness />));
  expect(gestureGuideSpy.mock.calls.at(-1)?.[2]).toBe(dragDraft);
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
  expect(gestureGuideSpy.mock.calls.at(-1)?.[2]).toBeUndefined();
  expect(seekResult).not.toHaveBeenCalled();
  expect(setZoomCalls).not.toHaveBeenCalled();
  expect(state.regions[0]!.keys![1]!.at).toBeCloseTo(2.524 / 5, 6);

  // Returning to the starting position before release is a no-op: no write and no seek.
  await dispatchPointer(mid, 'pointerdown', 504.8, 2);
  await dispatchPointer(block, 'pointermove', 404.6, 2);
  await dispatchPointer(block, 'pointermove', 504.8, 2);
  await dispatchPointer(block, 'pointerup', 504.8, 2);
  expect(seekResult).not.toHaveBeenCalled();
  expect(setZoomCalls).not.toHaveBeenCalled();

  // Accepted release commits once and seeks playhead to exact 2.023.
  await dispatchPointer(mid, 'pointerdown', 504.8, 3);
  await dispatchPointer(block, 'pointermove', 404.6, 3);
  expect(seekResult).not.toHaveBeenCalled();
  await dispatchPointer(block, 'pointerup', 404.6, 3);
  expect(setZoomCalls).toHaveBeenCalledTimes(1);
  expect(seekResult).toHaveBeenCalledExactlyOnceWith(expect.closeTo(2.023, 3));
  expect(state.regions[0]!.keys![1]!.at).toBeCloseTo(2.023 / 5, 6);

  // Simple click preserves selection without writing or triggering moveKey seek.
  setZoomCalls.mockClear();
  seekResult.mockClear();
  await dispatchPointer(mid, 'pointerdown', 404.6, 4);
  await dispatchPointer(block, 'pointerup', 404.6, 4);
  expect(onSelectKey).toHaveBeenCalledWith('spatial-3d', 'k-mid', undefined);
  expect(setZoomCalls).not.toHaveBeenCalled();
  expect(seekResult).not.toHaveBeenCalled();
});

it(
  'keeps zoom region range and selects on quick >6px swipes and held <6px clicks,' +
    ' exposes draggable cursor semantics, and drags after hold + 6px',
  async () => {
    const commit = vi.fn();
    const onSelect = vi.fn();
    const lens: QuickEditZoomRegion = {
      ...zoom('lens', 5, 7),
      spotlight: createQuickEditSpotlight('lens'),
    };
    const track = renderTrack([zoom('a', 2, 4), lens], commit, 9, { onSelect });
    const block = track.blocks[0]!;
    const lensBlock = track.blocks[1]!;
    expect(block.dataset['reviewDraggable']).toBe('true');
    expect(lensBlock.dataset['reviewDraggable']).toBe('true');
    Object.assign(block, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });

    // Quick >6px swipe before hold expires stays selection without preview or commit.
    await track.event(block, 'pointerdown', 200);
    expect(block.getAttribute('data-review-dragging')).toBeNull();
    await track.event(block, 'pointermove', 160, false, 40);
    expect(block.style.left).toBe('20%');
    expect(block.getAttribute('data-review-dragging')).toBeNull();
    await track.event(block, 'pointerup', 160, false, 10);
    expect(commit).not.toHaveBeenCalled();
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('a');

    // Held <6px click stays selection without preview or commit.
    onSelect.mockClear();
    await track.event(block, 'pointerdown', 200);
    await track.event(block, 'pointermove', 195, false, REVIEW_TIMELINE_DRAG_HOLD_MS);
    expect(block.style.left).toBe('20%');
    expect(block.getAttribute('data-review-dragging')).toBeNull();
    await track.event(block, 'pointerup', 195);
    expect(commit).not.toHaveBeenCalled();
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('a');

    // Held >=6px drags and commits cleanly.
    await track.event(block, 'pointerdown', 200);
    await track.event(block, 'pointermove', 194, true, REVIEW_TIMELINE_DRAG_HOLD_MS);
    expect(block.getAttribute('data-review-dragging')).toBe('true');
    await track.event(block, 'pointerup', 194, true);
    expect(commit).toHaveBeenCalledExactlyOnceWith(
      'a',
      { start: expect.closeTo(1.94, 6), end: expect.closeTo(3.94, 6) },
      'move'
    );
  }
);

it(
  'emits display snap domain under freeze, snaps move via useReviewTimelineMagnet,' +
    ' and clears highlight on clamp or disabled toggle',
  async () => {
    const freeze: ReviewEdit = {
      id: 'freeze-1',
      kind: 'freeze',
      start: 2,
      end: 2,
      requestedStart: 2,
      requestedEnd: 2,
      duration: 2,
      frameTime: 1.98,
      frameDuration: 0.04,
    };
    const projection = createTrackProjection(10, [freeze]);
    const commit = vi.fn();
    const regions = [
      { ...zoom('a', 0, 2), timeDomain: 'result' as const },
      { ...zoom('b', 7, 9), timeDomain: 'result' as const },
    ];
    const mount = (magnetEnabled: boolean) => {
      act(() => {
        root.render(
          <ReviewTimelineResizeGuide
            hover={null}
            viewport={{ current: null }}
            gutter={0}
            width={1200}
            duration={12}
          >
            <ReviewTimelineMagnets display={projection.display} enabled={magnetEnabled}>
              <div data-ui="gallery.videoReview.timePlane">
                <div
                  data-test-magnet="blocked"
                  data-review-snap-domain="display"
                  data-review-snap-start="8"
                  data-review-snap-end="8"
                />
                <ReviewZoomTrack
                  duration={10}
                  time={null}
                  regions={regions}
                  edits={[freeze]}
                  projection={projection}
                  toOutputTime={projection.output}
                  selectedId={null}
                  onSelect={vi.fn()}
                  onDragCommit={commit}
                />
              </div>
            </ReviewTimelineMagnets>
          </ReviewTimelineResizeGuide>
        );
      });
      const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
      const lane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.zoomLane"]')!;
      const blocked = host.querySelector<HTMLElement>('[data-test-magnet="blocked"]')!;
      const blocks = [...lane.querySelectorAll<HTMLElement>('[role="button"]')];
      const [first, second] = blocks as [HTMLElement, HTMLElement];
      vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1200, 100));
      vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1200, 32));
      vi.spyOn(first, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 4, 200, 24));
      vi.spyOn(second, 'getBoundingClientRect').mockReturnValue(new DOMRect(700, 4, 200, 24));
      vi.spyOn(blocked, 'getBoundingClientRect').mockReturnValue(new DOMRect(800, 4, 4, 24));
      Object.assign(first, {
        setPointerCapture: vi.fn(),
        hasPointerCapture: () => true,
        releasePointerCapture: vi.fn(),
      });
      return { first, second, blocked };
    };
    const dispatchPointer = (
      target: Element,
      type: string,
      x: number,
      pointerId: number,
      altKey = false
    ) =>
      act(async () => {
        if (type === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
        const event = new MouseEvent(type, { bubbles: true, clientX: x, button: 0, altKey });
        Object.defineProperty(event, 'pointerId', { value: pointerId });
        target.dispatchEvent(event);
      });
    const settle = () =>
      act(async () => {
        vi.advanceTimersByTime(120);
      });

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      let mounted = mount(true);
      // Display-projected regions without sourceAnchor must declare display snap domain.
      expect(mounted.first.dataset['reviewSnapDomain']).toBe('display');
      expect(mounted.second.dataset['reviewSnapDomain']).toBe('display');
      expect(Number(mounted.second.dataset['reviewSnapStart'])).toBeCloseTo(7, 4);
      expect(Number(mounted.second.dataset['reviewSnapEnd'])).toBeCloseTo(9, 4);

      // Move 'a' rightwards so end is 4px before 'b' (display 7.0) without tying the freeze end at 4.0:
      // snaps and highlights b's start edge once the pointer settles.
      await dispatchPointer(mounted.first, 'pointerdown', 100, 1);
      await dispatchPointer(mounted.first, 'pointermove', 596, 1);
      await settle();
      expect(mounted.second.dataset['reviewMagnetEdge']).toBe('start');
      expect(Number.parseFloat(mounted.first.style.left)).toBeCloseTo((5 / 12) * 100, 3);

      // Move 'a' further into 'b' near 'blocked' (display 8.0): moveQuickEditZoomRegion clamps against 'b',
      // so highlight on 'blocked' must be cleared.
      await dispatchPointer(mounted.first, 'pointermove', 696, 1);
      await settle();
      expect(mounted.blocked.dataset['reviewMagnetEdge']).toBeUndefined();
      await dispatchPointer(mounted.first, 'pointerup', 596, 1);

      // Global magnet toggle off disables snapping without Alt, and Alt temporarily enables snapping.
      commit.mockClear();
      mounted = mount(false);
      await dispatchPointer(mounted.first, 'pointerdown', 100, 2);
      await dispatchPointer(mounted.first, 'pointermove', 596, 2);
      await settle();
      expect(mounted.second.dataset['reviewMagnetEdge']).toBeUndefined();
      expect(Number.parseFloat(mounted.first.style.left)).toBeCloseTo((4.96 / 12) * 100, 3);
      await dispatchPointer(mounted.first, 'pointerup', 596, 2);

      commit.mockClear();
      await dispatchPointer(mounted.first, 'pointerdown', 100, 3, true);
      await dispatchPointer(mounted.first, 'pointermove', 596, 3, true);
      expect(mounted.second.dataset['reviewMagnetEdge']).toBe('start');
      expect(Number.parseFloat(mounted.first.style.left)).toBeCloseTo((5 / 12) * 100, 3);
      await dispatchPointer(mounted.first, 'pointerup', 596, 3, true);
    } finally {
      vi.useRealTimers();
    }
  }
);

it(
  'snaps draggable interior focus keys via useReviewTimelineMagnet' +
    ' while respecting Alt and global toggle',
  async () => {
    const projection = createTrackProjection(5, []);
    const spatial: QuickEditZoomRegion = {
      ...zoom('spatial-3d', 0, 5),
      effect: '3d',
      timeDomain: 'result',
      keys: [
        { id: 'k-start', at: 0, family: '3d', perspective: DEFAULT_CAMERA_PERSPECTIVE },
        { id: 'k-mid', at: 0.5, family: '3d', perspective: DEFAULT_CAMERA_PERSPECTIVE },
        { id: 'k-end', at: 1, family: '3d', perspective: DEFAULT_CAMERA_PERSPECTIVE },
      ],
    };
    const onMoveKey = vi.fn(() => null);
    const mount = (magnetEnabled: boolean) => {
      act(() => {
        root.render(
          <ReviewTimelineResizeGuide
            hover={null}
            viewport={{ current: null }}
            gutter={0}
            width={1000}
            duration={5}
          >
            <ReviewTimelineMagnets display={projection.display} enabled={magnetEnabled}>
              <div data-ui="gallery.videoReview.timePlane">
                <div
                  data-test-magnet="focus-key-target"
                  data-review-snap-domain="display"
                  data-review-snap-start="2"
                  data-review-snap-end="2"
                />
                <ReviewZoomTrack
                  duration={5}
                  time={0}
                  regions={[spatial]}
                  edits={[]}
                  projection={projection}
                  toOutputTime={projection.output}
                  selectedId="spatial-3d"
                  selectedKeyId="k-mid"
                  onSelect={vi.fn()}
                  onSelectKey={vi.fn()}
                  onMoveKey={onMoveKey}
                  onDragCommit={vi.fn()}
                />
              </div>
            </ReviewTimelineMagnets>
          </ReviewTimelineResizeGuide>
        );
      });
      const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
      const lane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.zoomLane"]')!;
      const block = lane.querySelector<HTMLElement>('[role="button"]')!;
      const target = host.querySelector<HTMLElement>('[data-test-magnet="focus-key-target"]')!;
      const mid = block.querySelector<HTMLElement>('[data-focus-key="k-mid"]')!;
      vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 100));
      vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 40));
      vi.spyOn(block, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 4, 1000, 24));
      vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(new DOMRect(400, 4, 4, 24));
      Object.assign(block, {
        setPointerCapture: vi.fn(),
        hasPointerCapture: () => true,
        releasePointerCapture: vi.fn(),
      });
      return { block, mid, target };
    };
    const dispatchPointer = (
      target: Element,
      type: string,
      x: number,
      pointerId: number,
      altKey = false
    ) =>
      act(async () => {
        if (type === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
        const event = new MouseEvent(type, { bubbles: true, clientX: x, button: 0, altKey });
        Object.defineProperty(event, 'pointerId', { value: pointerId });
        target.dispatchEvent(event);
      });

    const settle = () =>
      act(async () => {
        vi.advanceTimersByTime(120);
      });

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      // Drag k-mid from 2.5s (x=500) to x=404 (4px from target at 2.0s -> at=0.4).
      let mounted = mount(true);
      await dispatchPointer(mounted.mid, 'pointerdown', 500, 1);
      await dispatchPointer(mounted.block, 'pointermove', 404, 1);
      await settle();
      expect(mounted.target.dataset['reviewMagnetEdge']).toBe('point');
      await dispatchPointer(mounted.block, 'pointerup', 404, 1);
      expect(onMoveKey).toHaveBeenLastCalledWith('spatial-3d', 'k-mid', expect.closeTo(0.4, 6));
      expect(mounted.target.dataset['reviewMagnetEdge']).toBeUndefined();

      // Alt bypasses snapping and clears highlight.
      onMoveKey.mockClear();
      await dispatchPointer(mounted.mid, 'pointerdown', 500, 2, true);
      await dispatchPointer(mounted.block, 'pointermove', 404, 2, true);
      expect(mounted.target.dataset['reviewMagnetEdge']).toBeUndefined();
      await dispatchPointer(mounted.block, 'pointerup', 404, 2, true);
      expect(onMoveKey).toHaveBeenLastCalledWith(
        'spatial-3d',
        'k-mid',
        expect.closeTo(2.02 / 5, 5)
      );

      // Global magnet toggle off disables snapping without Alt, and Alt temporarily enables snapping.
      onMoveKey.mockClear();
      mounted = mount(false);
      await dispatchPointer(mounted.mid, 'pointerdown', 500, 3);
      await dispatchPointer(mounted.block, 'pointermove', 404, 3);
      await settle();
      expect(mounted.target.dataset['reviewMagnetEdge']).toBeUndefined();
      await dispatchPointer(mounted.block, 'pointerup', 404, 3);
      expect(onMoveKey).toHaveBeenLastCalledWith(
        'spatial-3d',
        'k-mid',
        expect.closeTo(2.02 / 5, 5)
      );

      onMoveKey.mockClear();
      await dispatchPointer(mounted.mid, 'pointerdown', 500, 4, true);
      await dispatchPointer(mounted.block, 'pointermove', 404, 4, true);
      expect(mounted.target.dataset['reviewMagnetEdge']).toBe('point');
      await dispatchPointer(mounted.block, 'pointerup', 404, 4, true);
      expect(onMoveKey).toHaveBeenLastCalledWith('spatial-3d', 'k-mid', expect.closeTo(0.4, 6));
      expect(mounted.target.dataset['reviewMagnetEdge']).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  }
);

it(
  're-evaluates mounted zoom region drag draft, guide, highlight, and release on stationary Alt' +
    ' for both global magnet states',
  async () => {
    const commit = vi.fn();
    const region = zoom('z1', 2, 4);
    const projection = createTrackProjection(10, []);
    let magnetEnabled = true;

    const mount = () =>
      act(() => {
        root.render(
          <ReviewTimelineMagnets display={projection.display} enabled={magnetEnabled}>
            <div data-ui="gallery.videoReview.timePlane">
              <div data-testid="zoom-target" data-review-snap-start="5" data-review-snap-end="6" />
              <ReviewZoomTrack
                duration={10}
                time={0}
                regions={[region]}
                edits={[]}
                toOutputTime={(source) => source}
                projection={projection}
                selectedId={region.id}
                onSelect={vi.fn()}
                onDragCommit={commit}
              />
            </div>
          </ReviewTimelineMagnets>
        );
      });

    mount();
    const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
    const lane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.zoomLane"]')!;
    const target = host.querySelector<HTMLElement>('[data-testid="zoom-target"]')!;
    const block = lane.querySelector<HTMLElement>('[role="button"]')!;
    vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 120));
    vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 36));
    vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(new DOMRect(500, 0, 100, 24));
    vi.spyOn(block, 'getBoundingClientRect').mockReturnValue(new DOMRect(200, 0, 200, 24));
    Object.assign(block, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });

    const guideNode = () => lane.querySelector<HTMLElement>('[data-zoom-guide="true"]');
    const dispatch = async (type: string, x: number, pointerId: number, altKey = false) =>
      act(async () => {
        if (type === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
        const event = new MouseEvent(type, { bubbles: true, clientX: x, button: 0, altKey });
        Object.defineProperty(event, 'pointerId', { value: pointerId });
        block.dispatchEvent(event);
      });

    const settle = () =>
      act(async () => {
        vi.advanceTimersByTime(120);
      });

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      // Global magnet ON: stationary Alt keydown unsnaps immediately; pointerup commits unsnapped.
      await dispatch('pointerdown', 200, 1);
      await dispatch('pointermove', 305, 1);
      await settle();
      expect(block.style.left).toBe('30%');
      expect(guideNode()?.style.left).toBe('50%');
      expect(target.dataset['reviewMagnetEdge']).toBe('start');

      act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt' })));
      expect(parseFloat(block.style.left)).toBeCloseTo(30.5, 5);
      expect(guideNode()).toBeNull();
      expect(target.dataset['reviewMagnetEdge']).toBeUndefined();

      await dispatch('pointerup', 305, 1, true);
      expect(commit).toHaveBeenLastCalledWith(
        'z1',
        expect.objectContaining({
          start: expect.closeTo(3.05, 6),
          end: expect.closeTo(5.05, 6),
        }),
        'move'
      );

      // Global magnet OFF: stationary Alt keydown snaps; keyup reverses back to unsnapped.
      commit.mockClear();
      magnetEnabled = false;
      mount();
      await dispatch('pointerdown', 200, 2);
      await dispatch('pointermove', 305, 2);
      await settle();
      expect(parseFloat(block.style.left)).toBeCloseTo(30.5, 5);
      expect(guideNode()).toBeNull();
      expect(target.dataset['reviewMagnetEdge']).toBeUndefined();

      act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt' })));
      expect(block.style.left).toBe('30%');
      expect(guideNode()?.style.left).toBe('50%');
      expect(target.dataset['reviewMagnetEdge']).toBe('start');

      act(() => window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt' })));
      expect(parseFloat(block.style.left)).toBeCloseTo(30.5, 5);
      expect(guideNode()).toBeNull();
      expect(target.dataset['reviewMagnetEdge']).toBeUndefined();

      await dispatch('pointerup', 305, 2, false);
      expect(commit).toHaveBeenLastCalledWith(
        'z1',
        expect.objectContaining({
          start: expect.closeTo(3.05, 6),
          end: expect.closeTo(5.05, 6),
        }),
        'move'
      );
    } finally {
      vi.useRealTimers();
    }
  }
);

it('leaves the inserted clip out of the hit area and label while keeping a shared pair of edges', () => {
  const path = sequenceRanges([
    { start: 4, end: 5 },
    { start: 5, end: 6 },
    { start: 10, end: 12 },
  ]);
  expect(path?.clipPath).toBe(
    'polygon(0% 0,0% 100%,25% 100%,25% 0,75% 0,75% 100%,100% 100%,100% 0)'
  );
  expect(path?.duration).toBe(4);
  expect(path?.label.right).toBe('calc(75% + 12px)');
  expect(
    sequenceRanges([
      { start: 4, end: 6 },
      { start: 6.00000000001, end: 8 },
    ])
  ).toBeUndefined();
});
