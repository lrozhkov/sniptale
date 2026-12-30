// @vitest-environment jsdom
import { act, startTransition, Suspense, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { linkSequenceContent } from '../../features/video/review/montage/links';
import { loadQuickEditAdvancedContentState } from '../../features/video/review/advanced/validation';
import { createQuickEditAdvancedContent } from '../../features/video/review/advanced/defaults';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import type { QuickEditAdvancedState } from '../../features/video/review/advanced/types';
import type { ReviewSelection } from '../../features/video/review/types';
import {
  useReviewCursorMotions,
  ReviewCursorMotionInspector,
  ReviewCursorMotionTrack,
  ReviewCursorMotionAdd,
  ReviewCursorMotionAddPoint,
} from './cursor-motion-editor';
import { reviewSelectionSeekTarget } from './use-review-selection';
import { createTrackProjection } from './track-projection';
import { REVIEW_TIMELINE_DRAG_HOLD_MS } from './timeline-drag';
import { ReviewTimelineResizeGuide } from './timeline-resize-guide';
import { ReviewTimelineMagnets } from './timeline-magnets';
import { anchorReviewVisualSource } from '../../features/video/review/visual-anchor';
import { SpeedRamp } from '../../features/video/review/speed-ramp';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { translate } from '../../platform/i18n';
import { InspectorLayout } from '../../ui/compact-inspector-controls/layout';
import { ReviewInspectorPresentation } from './inspector-sections';
import { ReviewIntervalMap } from './interval-timing';
import { createReviewCommandFixture } from './editor-fixture.test-support';

afterEach(() => {
  vi.restoreAllMocks();
});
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
vi.mock('../../platform/i18n', async (original) => {
  const actual = await original<typeof import('../../platform/i18n')>();
  const { translateCatalogFixture } =
    await import('../../platform/i18n/catalog-fixture.test-support');
  return {
    ...actual,
    translate: vi.fn((key: string) => {
      if (key === 'editor.compact.unitPx') return translateCatalogFixture(key, 'en');
      return key === 'gallery.videoReview.focusKeyTransitionTo' ? `${key}:{target}` : key;
    }),
  };
});
vi.mock('../../features/video/project/cursor-motion/paint', () => ({
  appleCursorDataUrl: () => 'data:image/png;base64,cursor',
}));

it('authors cursor intervals and points; edits, copies and toggles without accepting overlaps', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let editor!: ReturnType<typeof useReviewCursorMotions>;
  let content!: QuickEditAdvancedState;
  let setTime!: (value: number) => void;
  const select = vi.fn(),
    message = vi.fn(),
    enabled = vi.fn();
  let admitted = true;
  function Editor() {
    const [advanced, change] = useState(createQuickEditAdvancedState);
    const latestAdvanced = useRef(advanced);
    latestAdvanced.current = advanced;
    const [selection, selectionChange] = useState<ReviewSelection>({ kind: 'none' });
    const [time, seek] = useState(0);
    content = advanced;
    setTime = seek;
    editor = useReviewCursorMotions({
      commands: createReviewCommandFixture(() => ({
        duration: 12,
        time,
        resultTime: time,
        advanced: latestAdvanced.current,
        selection,
      })),
      advanced,
      time,
      duration: 12,
      selection,
      onChange: (cursorMotions) => {
        latestAdvanced.current = { ...latestAdvanced.current, cursorMotions };
        change((old) => ({ ...old, cursorMotions }));
      },
      onEnabledChange: (cursorMotionEnabled) => {
        enabled(cursorMotionEnabled);
        latestAdvanced.current = { ...latestAdvanced.current, cursorMotionEnabled };
        change((old) => ({ ...old, cursorMotionEnabled }));
      },
      select: (value, _context, intent) => {
        select(value);
        selectionChange(value);
        const navigation = {
          document: {
            edits: [],
            annotations: [],
            canvasComments: [],
            advancedContent: latestAdvanced.current,
          },
          advanced: latestAdvanced.current,
          duration: 12,
          markers: [],
          sourceTime: time,
          resultTime: time,
        };
        const target = reviewSelectionSeekTarget(value, navigation, intent);
        if (target) seek(target.time);
      },
      seek,
      canStart: () => admitted,
      setMessage: message,
    });
    return (
      <>
        <ReviewCursorMotionAdd editor={editor} busy={false} />
        <ReviewCursorMotionTrack
          editor={editor}
          busy={false}
          projection={createTrackProjection(12, [
            { id: 'cut', kind: 'cut', start: 5, end: 6, requestedStart: 5, requestedEnd: 6 },
          ])}
        />
        <InspectorLayout>
          <ReviewCursorMotionInspector editor={editor} busy={false} />
        </InspectorLayout>
      </>
    );
  }
  const click = (key: string) =>
    act(() => {
      const button = host.querySelector<HTMLButtonElement>(
        `[aria-label="gallery.videoReview.${key}"]`
      )!;
      expect(button).not.toBeNull();
      button.click();
    });
  try {
    act(() => root.render(<Editor />));
    expect(editor.selected).toBeUndefined();
    admitted = false;
    act(() => editor.add());
    expect(content.cursorMotions).toBeUndefined();
    admitted = true;
    click('cursorMotionAdd');
    expect(editor.selected?.points).toHaveLength(2);
    expect(editor.selected?.inherit).toEqual({ appearance: true });
    expect(editor.pointId).toBeUndefined();
    const id = editor.selected!.id;
    expect(editor.overlay?.path.segments[0]?.start).toBe(0);
    act(() => setTime(1));
    act(() =>
      host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-path"]')!.click()
    );
    expect(host.querySelectorAll('.review-cursor-point-row')).toHaveLength(0);
    const pointRows = () => [
      ...host.querySelectorAll<HTMLButtonElement>('.review-cursor-point-row'),
    ];
    const endpoints = editor.selected!.points;
    act(() => editor.overlay!.onSelect!(endpoints[1]!.id, 3));
    expect(editor.time).toBeCloseTo(3 - 1e-6, 8);
    expect(editor.pointId).toBeUndefined();
    act(() => editor.overlay!.onSelect!(endpoints[0]!.id, 0));
    expect(editor.time).toBe(0);
    act(() => setTime(1));
    click('cursorMotionAddPoint');
    expect(editor.selected?.points).toHaveLength(3);
    const drawer = () => host.querySelector('[data-ui="gallery.videoReview.pointDrawer"]');
    expect(drawer()).not.toBeNull();
    const transition = () =>
      drawer()?.querySelector('[data-ui="gallery.videoReview.cursorMotionPointEasing"]');
    const connectors = () =>
      drawer()?.querySelectorAll('[data-ui="gallery.videoReview.cursorMotionPointSchematic"] line');
    expect(connectors()).toHaveLength(2);
    expect(transition()?.closest('details')?.querySelector('summary')?.textContent).toContain(
      'gallery.videoReview.focusKeyTransitionTo:gallery.videoReview.focusKeyEnd'
    );
    const key = editor.pointId!;
    act(() => setTime(2));
    act(() => editor.overlay!.onSelect!(key, 1));
    expect(editor.time).toBeCloseTo(1);
    expect(editor.pointId).toBe(key);
    act(() => editor.addPoint());
    expect(editor.selected?.points).toHaveLength(3);
    const path = editor.overlay!.path;
    const movedInterior = {
      ...path,
      segments: path.segments.map((s) => ({
        ...s,
        keys: s.keys.map((k, index) => (index === 1 ? { ...k, x: 0.7, y: 0.3 } : k)),
      })),
    };
    act(() => editor.overlay!.onChange(movedInterior));
    expect(editor.selected!.points).toEqual([
      endpoints[0],
      expect.objectContaining({ id: key, x: 0.7, y: 0.3 }),
      endpoints[1],
    ]);
    const moved = {
      ...path,
      segments: path.segments.map((s) => ({
        ...s,
        keys: s.keys.map((k) => ({ ...k, x: 0.8, y: 0.2 })),
      })),
    };
    act(() => editor.overlay!.onChange(moved));
    expect(editor.selected!.points.every((p) => p.x === 0.8)).toBe(true);
    act(() => editor.overlay!.onChange({ ...path, segments: [] }));
    act(() => drawer()?.querySelector<HTMLButtonElement>('header button')?.click());
    expect(drawer()).toBeNull();
    act(() =>
      host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-appearance"]')!.click()
    );
    expect(
      host.querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.cursorShapePointer"]')
        ?.disabled
    ).toBe(true);
    click('styleModeCustom');
    expect(editor.selected!.inherit).toBeUndefined();
    click('cursorShapePointer');
    expect(editor.selected!.shape).toBe('pointer');
    act(() =>
      host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-path"]')!.click()
    );
    expect(pointRows().map((row) => row.getAttribute('aria-label'))).toEqual([
      'gallery.videoReview.focusKeyStart',
      'gallery.videoReview.cursorMotionPoint',
      'gallery.videoReview.focusKeyEnd',
    ]);
    act(() => pointRows()[0]!.click());
    expect(editor.time).toBe(0);
    expect(connectors()).toHaveLength(1);
    expect(transition()?.getAttribute('aria-label')).toBe(
      'gallery.videoReview.focusKeyTransitionTo:gallery.videoReview.cursorMotionPoint'
    );
    expect(
      drawer()?.querySelector('[aria-label="gallery.videoReview.cursorMotionDeletePoint"]')
    ).toBeNull();
    act(() => pointRows()[2]!.click());
    expect(editor.time).toBeCloseTo(3 - 1e-6, 8);
    expect(connectors()).toHaveLength(1);
    expect(transition()).toBeNull();
    expect(
      drawer()?.querySelector('[aria-label="gallery.videoReview.cursorMotionDeletePoint"]')
    ).toBeNull();
    act(() => host.querySelector<HTMLButtonElement>(`[data-motion-point-row="${key}"]`)!.click());
    const editedEndpoints = [editor.selected!.points[0], editor.selected!.points[2]];
    click('cursorMotionDeletePoint');
    expect(editor.selected!.points).toEqual(editedEndpoints);
    expect(pointRows()).toHaveLength(0);
    expect(drawer()).toBeNull();
    act(() => editor.choose(id));
    act(() => editor.choose('missing'));
    act(() => editor.pickPoint(key, 20));
    expect(editor.time).toBeLessThan(3);
    click('cursorMotionEnabled');
    expect(editor.enabled).toBe(false);
    click('cursorMotionEnabled');
    expect(editor.enabled).toBe(true);
    expect(enabled.mock.calls).toEqual([[false], [true]]);
    act(() => editor.copy('missing'));
    act(() => editor.copy(id));
    expect(editor.motions).toHaveLength(2);
    const copyId = editor.selected!.id;
    act(() => editor.move(copyId, 1, 4));
    expect(editor.selected!.start).toBe(3);
    act(() => editor.move(copyId, -1, 2));
    act(() => editor.move(copyId, 10, 13));
    act(() => editor.move(copyId, 4, 4.01));
    act(() => editor.move(copyId, 6, 9));
    expect(editor.selected!.start).toBe(6);
    act(() => setTime(0));
    act(() => editor.add());
    expect(editor.selected!.start).toBe(6);
    expect(message).toHaveBeenCalledWith('gallery.videoReview.cursorMotionNoSpace');
    act(() => setTime(3));
    act(() => editor.add());
    expect(editor.selected!.start).toBe(3);
    act(() => setTime(11.99));
    act(() => editor.add());
    expect(message).toHaveBeenCalledWith('gallery.videoReview.cursorMotionNoSpace');
    act(() => editor.copy(id));
    expect(editor.motions).toHaveLength(4);
    act(() => editor.copy(id));
    expect(message).toHaveBeenCalled();
    const count = editor.motions.length;
    click('deleteSelected');
    expect(editor.motions).toHaveLength(count - 1);
    expect(editor.selected).toBeUndefined();
    act(() => editor.addPoint());
    expect(select).toHaveBeenCalledWith({ kind: 'none' });

    act(() => editor.choose(id));
    act(() => setTime((editor.selected!.start + editor.selected!.end) / 2));
    act(() => editor.addPoint());
    const pill = host.querySelector<HTMLElement>(
      `[data-review-removal-key="cursor-motion:${id}"]`
    )!;
    Object.assign(pill, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
    vi.spyOn(pill.parentElement!, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 1200, 40)
    );
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const pointer = (node: Element, type: string, x: number, button = 0, altKey = true) =>
      act(() => {
        if (type === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
        const event = new MouseEvent(type, { bubbles: true, button, clientX: x, altKey });
        Object.defineProperty(event, 'pointerId', { value: 1 });
        node.dispatchEvent(event);
      });
    pointer(pill, 'pointermove', 20);
    pointer(pill, 'pointerdown', 0, 2);
    for (const edge of ['start', 'end'] as const) {
      pointer(pill.querySelector(`[data-motion-edge="${edge}"]`)!, 'pointerdown', 0);
      pointer(pill, 'pointermove', edge === 'start' ? 10 : -10, 0, false);
      pointer(pill, 'pointerup', edge === 'start' ? 10 : -10, 0, false);
    }
    const first = pill.querySelector<HTMLButtonElement>('[data-focus-boundary-mark="start"]')!;
    const last = pill.querySelector<HTMLButtonElement>('[data-focus-boundary-mark="end"]')!;
    expect(first.tagName).toBe('BUTTON');
    expect(last.tagName).toBe('BUTTON');
    pointer(first, 'pointerdown', 0);
    pointer(first, 'pointerup', 0);
    pointer(first, 'click', 0);
    expect(editor.pointId).toBe(editor.selected!.points[0]!.id);
    act(() => last.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })));
    expect(editor.pointId).toBe(editor.selected!.points.at(-1)!.id);
    const middle = pill.querySelector('[data-motion-point]:not([data-focus-boundary-mark])')!;
    pointer(middle, 'pointerdown', 0);
    pointer(pill, 'pointermove', 10);
    pointer(pill, 'pointerup', 10);
    expect(editor.selected!.points[1]!.at).toBeGreaterThan(0.5);
    pointer(pill, 'pointerdown', 0);
    pointer(pill, 'pointermove', 10);
    pointer(pill, 'pointercancel', 10);
    pointer(pill, 'pointerdown', 0);
    pointer(pill, 'pointermove', -100);
    pointer(pill, 'pointerup', -100);
    expect(editor.selected!.start).toBeGreaterThanOrEqual(0);
    act(() => pill.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })));
    await act(async () => pill.click());
  } finally {
    vi.restoreAllMocks();
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('reserves a cursor interval only on its own video and keeps both paths editable', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div'));
  const initial = sequenceFixture();
  const track = initial.tracks[0]!;
  let sequence: typeof initial = {
    ...initial,
    tracks: [...initial.tracks, { ...track, id: 'B', clips: [] }],
  };
  let content = createQuickEditAdvancedContent();
  let advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const commands = createReviewCommandFixture(() => ({
    duration: 12,
    time: 2,
    resultTime: 2,
    advanced,
    document: {
      annotations: [],
      canvasComments: [],
      edits: [],
      advancedContent: content,
      sequence,
    },
  }));
  let editor!: ReturnType<typeof useReviewCursorMotions>;
  function Probe({ id }: { id: string }) {
    editor = useReviewCursorMotions({
      commands,
      advanced,
      sequence,
      videoTrackId: id,
      segments: buildReviewTimeMap(12, []),
      duration: 12,
      time: 2,
      selection: { kind: 'none' },
      onChange(cursorMotions) {
        const next = { ...content, cursorMotions };
        expect(loadQuickEditAdvancedContentState(next)).not.toBeNull();
        sequence = linkSequenceContent(sequence, content, next, id);
        advanced = { ...advanced, cursorMotions };
        content = next;
      },
      onEnabledChange: vi.fn(),
      select: vi.fn(),
      seek: vi.fn(),
      canStart: () => true,
      setMessage: vi.fn(),
    });
    return null;
  }
  try {
    for (const id of [track.id, 'B']) {
      act(() => root.render(<Probe id={id} />));
      expect(editor.canAdd).toBe(true);
      act(() => editor.add());
      act(() => root.render(<Probe id={id} />));
      expect(editor.canAdd).toBe(false);
    }
    expect(content.cursorMotions?.map(({ start, end }) => [start, end])).toEqual([
      [2, 5],
      [2, 5],
    ]);
    expect(sequence.tracks.map((video) => video.bindings?.[0]?.itemId)).toEqual(
      content.cursorMotions?.map((motion) => motion.id)
    );
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('uses the accepted temporal projection when a retained add callback outlives a map edit', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div'));
  const advanced = createQuickEditAdvancedState();
  advanced.cursorMotions = [
    {
      id: 'recorded',
      start: 3,
      end: 5,
      enabled: true,
      shape: 'arrow',
      size: 1,
      color: '#ffffff',
      outline: '#000000',
      shadow: false,
      easing: 'linear',
      points: [{ id: 'p', at: 0, x: 0.5, y: 0.5 }],
    },
  ];
  let edits: import('../../features/video/review/types').ReviewEdit[] = [];
  let resultTime = 7;
  const onChange = vi.fn();
  const setMessage = vi.fn();
  let retained!: ReturnType<typeof useReviewCursorMotions>['add'];
  const commands = createReviewCommandFixture(() => ({
    duration: 12,
    time: 4,
    resultTime,
    advanced,
    document: { annotations: [], canvasComments: [], edits, advancedContent: advanced },
  }));
  function Probe() {
    retained = useReviewCursorMotions({
      commands,
      advanced,
      time: 0,
      duration: 12,
      selection: { kind: 'none' },
      onChange,
      onEnabledChange: vi.fn(),
      select: vi.fn(),
      seek: vi.fn(),
      canStart: () => true,
      setMessage,
    }).add;
    return null;
  }
  try {
    act(() => root.render(<Probe />));
    edits = [
      {
        id: 'hold',
        kind: 'freeze',
        start: 1,
        end: 1,
        requestedStart: 1,
        requestedEnd: 1,
        duration: 3,
        frameTime: 0.98,
        frameDuration: 0.04,
      },
    ];
    resultTime = 7;
    act(() => retained());
    expect(onChange).not.toHaveBeenCalled();
    expect(setMessage).toHaveBeenCalledWith('gallery.videoReview.cursorMotionNoSpace');
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('skips the cursor lane body for fresh controller callbacks and unrelated live time', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const motion = {
    id: 'motion',
    start: 1,
    end: 3,
    enabled: true,
    shape: 'arrow' as const,
    size: 48,
    color: '#000000',
    outline: '#ffffff',
    shadow: true,
    easing: 'smooth' as const,
    points: [{ id: 'first', at: 0, x: 0.5, y: 0.5 }],
  };
  const visualRead = vi.mocked(translate);
  const motions = [motion];
  const projection = createTrackProjection(12, []);
  const latest = vi.fn();
  const initial = vi.fn();
  const abandoned = vi.fn();
  const never = new Promise<void>(() => {});
  function Suspend(): never {
    throw never;
  }
  function Probe({
    time,
    choose,
    suspended = false,
    busy = false,
    selected = false,
    data = motions,
  }: {
    time: number;
    choose: (selection: ReviewSelection) => void;
    suspended?: boolean;
    busy?: boolean;
    selected?: boolean;
    data?: typeof motions;
  }) {
    const editor = useReviewCursorMotions({
      commands: createReviewCommandFixture(() => ({ duration: 12, time })),
      advanced: { ...createQuickEditAdvancedState(), cursorMotions: data },
      time,
      duration: 12,
      selection: selected ? { kind: 'cursor-motion', id: 'motion' } : { kind: 'none' },
      onChange: vi.fn(),
      onEnabledChange: vi.fn(),
      select: choose,
      seek: vi.fn(),
      canStart: () => true,
      setMessage: vi.fn(),
    });
    return (
      <>
        <ReviewCursorMotionTrack editor={editor} busy={busy} projection={projection} />
        {suspended && <Suspend />}
      </>
    );
  }
  try {
    act(() =>
      root.render(
        <Suspense fallback={null}>
          <Probe time={0} choose={initial} />
        </Suspense>
      )
    );
    visualRead.mockClear();
    act(() =>
      root.render(
        <Suspense fallback={null}>
          <Probe time={5} choose={latest} />
        </Suspense>
      )
    );
    expect(visualRead).not.toHaveBeenCalled();
    act(() =>
      host.querySelector<HTMLElement>('[data-review-removal-key="cursor-motion:motion"]')!.click()
    );
    expect(latest).toHaveBeenCalledWith(
      { kind: 'cursor-motion', id: 'motion' },
      undefined,
      undefined
    );
    expect(initial).not.toHaveBeenCalled();
    act(() =>
      startTransition(() =>
        root.render(
          <Suspense fallback={null}>
            <Probe time={8} choose={abandoned} suspended />
          </Suspense>
        )
      )
    );
    act(() =>
      host.querySelector<HTMLElement>('[data-review-removal-key="cursor-motion:motion"]')!.click()
    );
    expect(latest).toHaveBeenCalledTimes(2);
    expect(abandoned).not.toHaveBeenCalled();
    act(() =>
      root.render(
        <Suspense fallback={null}>
          <Probe time={5} choose={latest} busy selected data={[{ ...motion, start: 2 }]} />
        </Suspense>
      )
    );
    expect(
      host
        .querySelector('[data-review-removal-key="cursor-motion:motion"]')!
        .getAttribute('aria-pressed')
    ).toBe('true');
    expect(
      host.querySelector<HTMLButtonElement>(
        '[aria-label="gallery.videoReview.cursorMotionEnabled"]'
      )!.disabled
    ).toBe(true);
    const probe = document.createElement('div');
    probe.style.left = `${(2 / 12) * 100}%`;
    expect(
      host.querySelector<HTMLElement>('[data-review-removal-key="cursor-motion:motion"]')!.style
        .left
    ).toBe(probe.style.left);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('ignores secondary pointers during a Cursor point drag and discards on owner cancel', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const motion = {
    id: 'm1',
    start: 0,
    end: 5,
    enabled: true,
    shape: 'arrow' as const,
    size: 48,
    color: '#000000',
    outline: '#ffffff',
    shadow: true,
    easing: 'smooth' as const,
    points: [
      { id: 'p0', at: 0, x: 0.2, y: 0.2 },
      { id: 'p1', at: 0.2, x: 0.5, y: 0.5 },
      { id: 'p2', at: 1, x: 0.8, y: 0.8 },
    ],
  };
  const siblingMotion = { ...motion, id: 'm2', start: 5, end: 10 };
  const onChange = vi.fn();
  const projection = createTrackProjection(10, []);
  function Harness() {
    const editor = useReviewCursorMotions({
      commands: createReviewCommandFixture(() => ({ duration: 10, time: 0 })),
      advanced: {
        ...createQuickEditAdvancedState(),
        cursorMotions: [motion, siblingMotion],
      },
      time: 0,
      duration: 10,
      selection: { kind: 'cursor-motion', id: 'm1', pointId: 'p1' },
      onChange,
      onEnabledChange: vi.fn(),
      select: vi.fn(),
      seek: vi.fn(),
      canStart: () => true,
      setMessage: vi.fn(),
      projection,
    });
    return <ReviewCursorMotionTrack editor={editor} busy={false} projection={projection} />;
  }
  try {
    act(() => root.render(<Harness />));
    const pill = host.querySelector<HTMLElement>('[data-review-removal-key="cursor-motion:m1"]')!;
    const sibling = host.querySelector<HTMLElement>(
      '[data-review-removal-key="cursor-motion:m2"]'
    )!;
    const siblingCapture = vi.fn();
    Object.assign(sibling, {
      setPointerCapture: siblingCapture,
      hasPointerCapture: () => false,
    });
    const captured = new Set<number>();
    Object.assign(pill, {
      setPointerCapture: vi.fn((id: number) => captured.add(id)),
      hasPointerCapture: vi.fn((id: number) => captured.has(id)),
      releasePointerCapture: vi.fn((id: number) => captured.delete(id)),
    });
    vi.spyOn(pill.parentElement!, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 1000, 40)
    );
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const dispatchPointer = (target: Element, type: string, x: number, pointerId: number) =>
      act(() => {
        if (type === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
        const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x, altKey: true });
        Object.defineProperty(event, 'pointerId', { value: pointerId });
        target.dispatchEvent(event);
      });
    const p1 = pill.querySelector<HTMLElement>('[data-motion-point="p1"]')!;

    dispatchPointer(p1, 'pointerdown', 100, 1);
    dispatchPointer(pill, 'pointermove', 150, 1);
    expect(Number.parseFloat(p1.style.left)).toBeCloseTo(30);

    dispatchPointer(pill, 'pointerdown', 800, 2);
    dispatchPointer(pill, 'pointermove', 700, 2);
    dispatchPointer(pill, 'pointerup', 700, 2);
    dispatchPointer(pill, 'pointercancel', 700, 2);
    dispatchPointer(pill, 'lostpointercapture', 700, 2);
    dispatchPointer(sibling, 'pointerdown', 750, 2);
    dispatchPointer(sibling, 'pointermove', 650, 2);
    dispatchPointer(sibling, 'pointerup', 650, 2);
    expect(siblingCapture).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
    expect(Number.parseFloat(p1.style.left)).toBeCloseTo(30);

    dispatchPointer(pill, 'pointerup', 150, 1);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]![0][0].points[1].at).toBeCloseTo(0.3, 6);

    dispatchPointer(p1, 'pointerdown', 100, 3);
    dispatchPointer(pill, 'pointermove', 175, 3);
    dispatchPointer(pill, 'pointercancel', 175, 3);
    dispatchPointer(pill, 'pointerup', 175, 3);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(Number.parseFloat(p1.style.left)).toBeCloseTo(20);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('retains the last visible Cursor point phase instead of clamping into a Cut-hidden neighbor', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const cut = {
    id: 'cut',
    kind: 'cut' as const,
    start: 4,
    end: 6,
    requestedStart: 4,
    requestedEnd: 6,
  };
  const projection = createTrackProjection(10, [cut]);
  const segments = buildReviewTimeMap(10, [cut]);
  const motion = {
    id: 'm1',
    start: 0,
    end: 10,
    visualAnchor: anchorReviewVisualSource({ start: 0, end: 10 }),
    enabled: true,
    shape: 'arrow' as const,
    size: 48,
    color: '#000000',
    outline: '#ffffff',
    shadow: true,
    easing: 'smooth' as const,
    points: [
      { id: 'p0', at: 0, x: 0.1, y: 0.1 },
      { id: 'p1', at: 0.2, x: 0.3, y: 0.3 },
      { id: 'pHidden', at: 0.5, x: 0.5, y: 0.5 },
      { id: 'p3', at: 0.8, x: 0.7, y: 0.7 },
      { id: 'p4', at: 1, x: 0.9, y: 0.9 },
    ],
  };
  const onChange = vi.fn();
  function Harness({ pointId = 'p1' }: { pointId?: string }) {
    const editor = useReviewCursorMotions({
      commands: createReviewCommandFixture(() => ({ duration: 10, time: 0 })),
      advanced: { ...createQuickEditAdvancedState(), cursorMotions: [motion] },
      time: 0,
      duration: 8,
      selection: { kind: 'cursor-motion', id: 'm1', pointId },
      onChange,
      onEnabledChange: vi.fn(),
      select: vi.fn(),
      seek: vi.fn(),
      canStart: () => true,
      setMessage: vi.fn(),
      projection,
      segments,
    });
    return (
      <ReviewIntervalMap value={segments}>
        <ReviewCursorMotionTrack editor={editor} busy={false} projection={projection} />
        <ReviewCursorMotionInspector editor={editor} busy={false} />
      </ReviewIntervalMap>
    );
  }
  try {
    act(() => root.render(<Harness />));
    const pill = host.querySelector<HTMLElement>('[data-review-removal-key="cursor-motion:m1"]')!;
    Object.assign(pill, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
    vi.spyOn(pill.parentElement!, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 1000, 40)
    );
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const dispatchPointer = (target: Element, type: string, x: number, pointerId: number) =>
      act(() => {
        if (type === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
        const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x, altKey: true });
        Object.defineProperty(event, 'pointerId', { value: pointerId });
        target.dispatchEvent(event);
      });
    const p1 = pill.querySelector<HTMLElement>('[data-motion-point="p1"]')!;
    const p3 = pill.querySelector<HTMLElement>('[data-motion-point="p3"]')!;

    // Forward drag across Cut toward visible 0.65 must retain visible 0.3, not clamp to hidden 0.499.
    dispatchPointer(p1, 'pointerdown', 200, 1);
    dispatchPointer(pill, 'pointermove', 300, 1);
    dispatchPointer(pill, 'pointermove', 650, 1);
    dispatchPointer(pill, 'pointerup', 650, 1);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]![0][0].points[1].at).toBeCloseTo(0.3, 6);

    // Backward drag across Cut toward visible 0.35 must retain visible 0.7, not clamp to hidden 0.501.
    dispatchPointer(p3, 'pointerdown', 800, 2);
    dispatchPointer(pill, 'pointermove', 700, 2);
    dispatchPointer(pill, 'pointermove', 350, 2);
    dispatchPointer(pill, 'pointerup', 350, 2);
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange.mock.calls[1]![0][0].points[3].at).toBeCloseTo(0.7, 6);

    act(() => root.render(<Harness pointId="pHidden" />));
    const notice = host.querySelector(
      '[data-ui="gallery.videoReview.cursorMotionPointHiddenNotice"]'
    )!;
    expect(notice.closest('details')).toBeNull();
    const recover = notice.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.cursorMotionPointRecover"]'
    )!;
    act(() => recover.click());
    expect(onChange).toHaveBeenCalledTimes(3);
    expect(onChange.mock.calls[2]![0][0].points[2].at).toBeCloseTo(0.6, 6);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('preserves local values and disclosure choices across cursor inheritance changes', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const projection = createTrackProjection(10, []);
  const readyHistory = {
    status: 'ready' as const,
    hasRecordedTrack: true,
    embeddedFallback: false,
    canRenderRecordedOverlay: true,
  };
  let editor!: ReturnType<typeof useReviewCursorMotions>;
  let currentSelection: ReviewSelection = { kind: 'cursor-motion', id: 'clip', pointId: 'p1' };
  const initialAdvanced: QuickEditAdvancedState = {
    ...createQuickEditAdvancedState(),
    cursorAppearance: {
      mode: 'fixed',
      set: 'apple',
      shape: 'grab',
      size: 64,
      color: '#112233',
      outline: '#ffffff',
      shadow: false,
    },
    cursorMotions: [
      {
        id: 'clip',
        start: 1,
        end: 6,
        timeDomain: 'result',
        enabled: true,
        shape: 'pointer',
        size: 36,
        color: '#cc0000',
        outline: '#eeeeee',
        shadow: true,
        easing: 'linear',
        points: [
          { id: 'p0', at: 0, x: 0.1, y: 0.2 },
          { id: 'p1', at: 0.5, x: 0.4, y: 0.6 },
          { id: 'p2', at: 1, x: 0.9, y: 0.8 },
        ],
      },
    ],
  };

  function Harness({ view = 'sections' }: { view?: 'sections' | 'all' }) {
    const [advanced, setAdvanced] = useState(initialAdvanced);
    const latestAdvanced = useRef(advanced);
    latestAdvanced.current = advanced;
    const [selection, setSelection] = useState<ReviewSelection>(currentSelection);
    currentSelection = selection;
    editor = useReviewCursorMotions({
      commands: createReviewCommandFixture(() => ({
        duration: 10,
        time: 3,
        resultTime: 3,
        advanced: latestAdvanced.current,
        selection,
      })),
      advanced,
      time: 3,
      duration: 10,
      selection,
      onChange: (cursorMotions) => {
        latestAdvanced.current = { ...latestAdvanced.current, cursorMotions };
        setAdvanced((prev) => ({ ...prev, cursorMotions }));
      },
      onEnabledChange: vi.fn(),
      select: (next) => setSelection(next),
      seek: vi.fn(),
      canStart: () => true,
      setMessage: vi.fn(),
      projection,
      historyCapability: readyHistory,
    });
    return (
      <>
        <ReviewCursorMotionAddPoint editor={editor} busy={false} />
        <ReviewCursorMotionTrack editor={editor} busy={false} projection={projection} />
        <InspectorLayout>
          <ReviewInspectorPresentation
            value={view}
            section="selected"
            selectionScope="cursor-motion"
          >
            <ReviewCursorMotionInspector editor={editor} busy={false} />
          </ReviewInspectorPresentation>
        </InspectorLayout>
      </>
    );
  }

  try {
    act(() => root.render(<Harness />));
    // Legacy clip without inherit keeps explicit custom style and manual path with selected interior point.
    expect(editor.selected?.inherit).toBeUndefined();
    expect(editor.pointId).toBe('p1');
    expect(editor.overlay).toBeDefined();
    expect(host.querySelectorAll('[data-motion-point]')).toHaveLength(3);

    const modeLabel = (owner: string) =>
      host.querySelector(`[data-cursor-inheritance="${owner}"] .sniptale-parameter-name`)
        ?.textContent;
    expect(modeLabel('appearance')).toBe('gallery.videoReview.styleFamilyMode');

    // Switch Appearance to Track default: dormant local style stays intact.
    act(() =>
      host
        .querySelector<HTMLButtonElement>(
          '[aria-label="gallery.videoReview.styleModeTrackDefault"]'
        )!
        .click()
    );
    expect(editor.selected?.inherit).toEqual({ appearance: true });
    expect(editor.selected?.shape).toBe('pointer');
    expect(editor.selected?.color).toBe('#cc0000');
    expect(editor.selected?.size).toBe(36);
    const preview = () =>
      host.querySelector('[data-ui="gallery.videoReview.cursorMotionAppearancePreview"]')!;
    expect(preview().textContent).toContain('gallery.videoReview.cursorShapeGrab');
    expect(preview().textContent).toContain('64 px');
    expect(preview().closest('details')).toBeNull();
    const styleFields = () =>
      host.querySelector('[data-ui="gallery.videoReview.cursorStyleFields"]')!;
    expect(styleFields().closest('fieldset')?.hidden).toBe(true);
    await act(async () => root.render(<Harness view="all" />));
    const group = preview().closest('details')!;
    expect(group.open).toBe(true);
    expect(group.parentElement?.closest('details')).toBeNull();
    await act(async () => {
      group.open = false;
      group.dispatchEvent(new Event('toggle'));
    });
    await act(async () => root.render(<Harness />));
    expect(preview().closest('details')).toBeNull();
    await act(async () => root.render(<Harness view="all" />));
    expect(preview().closest('details')?.open).toBe(false);
    await act(async () => root.render(<Harness />));
    expect(editor.selected?.inherit).toEqual({ appearance: true });

    // Switch to Path tab and switch Trajectory to Recorded: clears selected pointId, hides markers/overlay, disables Add Point.
    act(() =>
      host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-path"]')!.click()
    );
    expect(modeLabel('path')).toBe('gallery.videoReview.layerSource');
    act(() =>
      host
        .querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.cursorPathRecorded"]')!
        .click()
    );
    expect(editor.selected?.inherit).toEqual({ appearance: true, path: true });
    expect(currentSelection).toEqual({ kind: 'cursor-motion', id: 'clip' });
    expect(editor.pointId).toBeUndefined();
    expect(editor.overlay).toBeUndefined();
    expect(host.querySelectorAll('[data-motion-point]')).toHaveLength(0);
    expect(host.querySelector('[data-ui="gallery.videoReview.pointDrawer"]')).toBeNull();
    const toolbarAddPoint = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.cursorMotionAddPoint"]'
    )!;
    expect(toolbarAddPoint).not.toBeNull();
    expect(toolbarAddPoint.disabled).toBe(true);

    // Blocked manual point mutations on recorded path keep dormant points untouched.
    act(() => editor.addPoint());
    act(() => editor.movePoint('clip', 'p1', 0.7));
    act(() => editor.deletePoint('clip', 'p1'));
    expect(editor.selected?.points).toHaveLength(3);
    expect(editor.selected?.points[1]?.at).toBe(0.5);
    expect(editor.selected?.easing).toBe('linear');

    // Pill interval remains selectable and resizable while recorded path is active.
    act(() => editor.move('clip', 2, 7));
    expect(editor.selected?.start).toBe(2);
    expect(editor.selected?.end).toBe(7);

    act(() =>
      host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-time"]')!.click()
    );
    const timing = (key: string) =>
      host.querySelector<HTMLInputElement>(`input[aria-label="gallery.videoReview.${key}"]`)!;
    expect(timing('rangeStart').value).toBe('2');
    expect(timing('zoomTransitionDuration').value).toBe('5');
    expect(timing('rangeStart').closest('details')).toBeNull();
    await act(async () => root.render(<Harness view="all" />));
    const interval = timing('rangeStart').closest('details')!;
    expect(interval.open).toBe(true);
    expect(timing('zoomTransitionDuration').closest('details')).toBe(interval);
    await act(async () => {
      interval.open = false;
      interval.dispatchEvent(new Event('toggle'));
    });
    await act(async () => root.render(<Harness />));
    expect(timing('rangeStart').closest('details')).toBeNull();
    expect(timing('zoomTransitionDuration').value).toBe('5');
    act(() =>
      host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-path"]')!.click()
    );

    // Switch back to Custom path and Custom appearance: dormant points, easing, and local style return intact.
    act(() =>
      host
        .querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.cursorPathManual"]')!
        .click()
    );
    expect(editor.selected?.inherit).toEqual({ appearance: true });
    expect(editor.overlay).toBeDefined();
    expect(host.querySelectorAll('[data-motion-point]')).toHaveLength(3);
    expect(editor.selected?.points.map((point) => point.id)).toEqual(['p0', 'p1', 'p2']);
    expect(editor.selected?.easing).toBe('linear');

    act(() =>
      host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-appearance"]')!.click()
    );
    act(() =>
      host
        .querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.styleModeCustom"]')!
        .click()
    );
    expect(editor.selected?.inherit).toBeUndefined();
    expect(editor.selected?.shape).toBe('pointer');
    expect(editor.selected?.color).toBe('#cc0000');
    expect(styleFields().closest('fieldset')?.hidden).toBe(false);
    expect(preview().textContent).toContain('gallery.videoReview.cursorShapePointer');
    expect(preview().textContent).toContain('36 px');
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('hides the recorded path toggle on imported video without recorded cursor history', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const advanced: QuickEditAdvancedState = {
    ...createQuickEditAdvancedState(),
    cursorMotions: [
      {
        id: 'clip',
        start: 0,
        end: 3,
        timeDomain: 'result',
        enabled: true,
        inherit: { appearance: true },
        shape: 'arrow',
        size: 48,
        color: '#000000',
        outline: '#ffffff',
        shadow: true,
        easing: 'smooth',
        points: [
          { id: 'p0', at: 0, x: 0.2, y: 0.2 },
          { id: 'p1', at: 1, x: 0.8, y: 0.8 },
        ],
      },
    ],
  };
  const change = vi.fn();
  function Harness() {
    const editor = useReviewCursorMotions({
      commands: createReviewCommandFixture(() => ({ duration: 10, time: 1, advanced })),
      advanced,
      time: 1,
      duration: 10,
      selection: { kind: 'cursor-motion', id: 'clip' },
      onChange: change,
      onEnabledChange: vi.fn(),
      select: vi.fn(),
      seek: vi.fn(),
      canStart: () => true,
      setMessage: vi.fn(),
    });
    return (
      <InspectorLayout>
        <ReviewCursorMotionInspector editor={editor} busy={false} />
      </InspectorLayout>
    );
  }
  try {
    act(() => root.render(<Harness />));
    act(() =>
      host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-path"]')!.click()
    );
    expect(host.querySelector('[data-ui="gallery.videoReview.cursorMotionPathMode"]')).toBeNull();
    expect(
      host.querySelector('[data-ui="gallery.videoReview.cursorMotionEndpoints"]')
    ).not.toBeNull();
    const handles = host.querySelectorAll<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.cursorMotionPathSchematic"] button'
    );
    expect(handles).toHaveLength(2);
    act(() =>
      handles[0]!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }))
    );
    expect(change).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({
        points: [
          { id: 'p0', at: 0, x: 0.21, y: 0.2 },
          { id: 'p1', at: 1, x: 0.8, y: 0.8 },
        ],
      }),
    ]);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('selects CursorMotion points (including boundaries) on first click under capture retargeting', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const projection = createTrackProjection(10, []);
  const motion = {
    id: 'm1',
    start: 1,
    end: 5,
    timeDomain: 'result' as const,
    enabled: true,
    shape: 'arrow' as const,
    size: 48,
    color: '#000000',
    outline: '#ffffff',
    shadow: true,
    easing: 'smooth' as const,
    points: [
      { id: 'p0', at: 0, x: 0.2, y: 0.2 },
      { id: 'p1', at: 0.5, x: 0.5, y: 0.5 },
      { id: 'p2', at: 1, x: 0.8, y: 0.8 },
    ],
  };
  const advanced: QuickEditAdvancedState = {
    ...createQuickEditAdvancedState(),
    cursorMotions: [motion],
  };
  const onChange = vi.fn();
  const selectSpy = vi.fn();
  let editor!: ReturnType<typeof useReviewCursorMotions>;
  let setSelectionState!: (next: ReviewSelection) => void;
  let currentSelection: ReviewSelection = { kind: 'none' };

  function Harness() {
    const [selection, setSelection] = useState<ReviewSelection>({ kind: 'none' });
    setSelectionState = setSelection;
    currentSelection = selection;
    editor = useReviewCursorMotions({
      commands: createReviewCommandFixture(() => ({
        duration: 10,
        time: 0,
        resultTime: 0,
        advanced,
        selection,
      })),
      advanced,
      time: 0,
      duration: 10,
      selection,
      onChange,
      onEnabledChange: vi.fn(),
      select: (next) => {
        selectSpy(next);
        setSelection(next);
      },
      seek: vi.fn(),
      canStart: () => true,
      setMessage: vi.fn(),
      projection,
    });
    return (
      <>
        <ReviewCursorMotionTrack editor={editor} busy={false} projection={projection} />
        <InspectorLayout>
          <ReviewCursorMotionInspector editor={editor} busy={false} />
        </InspectorLayout>
      </>
    );
  }

  try {
    act(() => root.render(<Harness />));
    const pill = host.querySelector<HTMLElement>('[data-review-removal-key="cursor-motion:m1"]')!;
    const captured = new Set<number>();
    const setPointerCapture = vi.fn((id: number) => captured.add(id));
    const hasPointerCapture = vi.fn((id: number) => captured.has(id));
    const releasePointerCapture = vi.fn((id: number) => captured.delete(id));
    Object.assign(pill, { setPointerCapture, hasPointerCapture, releasePointerCapture });
    vi.spyOn(pill.parentElement!, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 1000, 40)
    );
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const dispatchPointer = (target: Element, type: string, x: number, pointerId: number) =>
      act(() => {
        if (type === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
        const event = new MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: x,
        });
        Object.defineProperty(event, 'pointerId', { value: pointerId });
        target.dispatchEvent(event);
      });
    const p0 = pill.querySelector<HTMLButtonElement>('[data-focus-boundary-mark="start"]')!;
    const p1 = pill.querySelector<HTMLButtonElement>('[data-motion-point="p1"]')!;
    const p2 = pill.querySelector<HTMLButtonElement>('[data-focus-boundary-mark="end"]')!;

    // First click on interior point of an unselected pill with real capture retargeting (pointerup + click on pill).
    expect(p1.style.cursor).toBe('grab');
    dispatchPointer(p1, 'pointerdown', 300, 1);
    expect(setPointerCapture).toHaveBeenCalledExactlyOnceWith(1);
    dispatchPointer(pill, 'pointerup', 300, 1);
    dispatchPointer(pill, 'click', 300, 1);
    expect(selectSpy.mock.calls).toEqual([[{ kind: 'cursor-motion', id: 'm1', pointId: 'p1' }]]);
    expect(currentSelection).toEqual({ kind: 'cursor-motion', id: 'm1', pointId: 'p1' });
    expect(editor.pointId).toBe('p1');
    expect(p1.style.cursor).toBe('grab');
    expect(onChange).not.toHaveBeenCalled();
    expect(host.querySelector('[data-ui="gallery.videoReview.pointDrawer"]')).not.toBeNull();

    // First click on start boundary key of an unselected pill selects the boundary point directly.
    act(() => setSelectionState({ kind: 'none' }));
    selectSpy.mockClear();
    setPointerCapture.mockClear();
    dispatchPointer(p0, 'pointerdown', 100, 2);
    dispatchPointer(p0, 'pointerup', 100, 2);
    dispatchPointer(p0, 'click', 100, 2);
    expect(selectSpy.mock.calls).toEqual([[{ kind: 'cursor-motion', id: 'm1', pointId: 'p0' }]]);
    expect(currentSelection).toEqual({ kind: 'cursor-motion', id: 'm1', pointId: 'p0' });
    expect(editor.pointId).toBe('p0');
    expect(p0.style.cursor).toBe('grab');
    expect(setPointerCapture).not.toHaveBeenCalled();
    expect(host.querySelector('[data-ui="gallery.videoReview.pointDrawer"]')).not.toBeNull();

    // First click on end boundary key of an unselected pill selects the boundary point directly.
    act(() => setSelectionState({ kind: 'none' }));
    selectSpy.mockClear();
    setPointerCapture.mockClear();
    dispatchPointer(p2, 'pointerdown', 500, 3);
    dispatchPointer(p2, 'pointerup', 500, 3);
    dispatchPointer(p2, 'click', 500, 3);
    expect(selectSpy.mock.calls).toEqual([[{ kind: 'cursor-motion', id: 'm1', pointId: 'p2' }]]);
    expect(currentSelection).toEqual({ kind: 'cursor-motion', id: 'm1', pointId: 'p2' });
    expect(editor.pointId).toBe('p2');
    expect(setPointerCapture).not.toHaveBeenCalled();
    expect(host.querySelector('[data-ui="gallery.videoReview.pointDrawer"]')).not.toBeNull();

    // Interior release without a synthesized click on the pill must not swallow subsequent marker activation.
    act(() => setSelectionState({ kind: 'none' }));
    selectSpy.mockClear();
    dispatchPointer(p1, 'pointerdown', 300, 4);
    dispatchPointer(pill, 'pointerup', 300, 4);
    act(() => p0.click());
    expect(selectSpy).toHaveBeenLastCalledWith({ kind: 'cursor-motion', id: 'm1', pointId: 'p0' });
    expect(editor.pointId).toBe('p0');

    // Visible diamond glyphs inherit pointer-events from their marker button and activate on first click.
    const p0Glyph = p0.querySelector<HTMLElement>('span')!;
    const p1Glyph = p1.querySelector<HTMLElement>('span')!;
    expect(p0Glyph.className).not.toContain('pointer-events-none');
    expect(p1Glyph.className).not.toContain('pointer-events-none');
    act(() => setSelectionState({ kind: 'none' }));
    selectSpy.mockClear();
    setPointerCapture.mockClear();
    dispatchPointer(p1Glyph, 'pointerdown', 300, 5);
    expect(setPointerCapture).toHaveBeenCalledExactlyOnceWith(5);
    dispatchPointer(pill, 'pointerup', 300, 5);
    dispatchPointer(pill, 'click', 300, 5);
    expect(selectSpy.mock.calls).toEqual([[{ kind: 'cursor-motion', id: 'm1', pointId: 'p1' }]]);
    expect(editor.pointId).toBe('p1');

    act(() => setSelectionState({ kind: 'none' }));
    selectSpy.mockClear();
    setPointerCapture.mockClear();
    dispatchPointer(p0Glyph, 'pointerdown', 100, 6);
    dispatchPointer(p0Glyph, 'pointerup', 100, 6);
    dispatchPointer(p0Glyph, 'click', 100, 6);
    expect(selectSpy.mock.calls).toEqual([[{ kind: 'cursor-motion', id: 'm1', pointId: 'p0' }]]);
    expect(editor.pointId).toBe('p0');
    expect(p0.style.cursor).toBe('grab');
    expect(setPointerCapture).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('keeps keyed CursorMotion trim grips vertically unclipped while preserving independent trim drags', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const projection = createTrackProjection(10, []);
  const motion = {
    id: 'm1',
    start: 2,
    end: 6,
    timeDomain: 'result' as const,
    enabled: true,
    shape: 'arrow' as const,
    size: 48,
    color: '#000000',
    outline: '#ffffff',
    shadow: true,
    easing: 'smooth' as const,
    points: [
      { id: 'p0', at: 0, x: 0.2, y: 0.2 },
      { id: 'p1', at: 0.5, x: 0.5, y: 0.5 },
      { id: 'p2', at: 1, x: 0.8, y: 0.8 },
    ],
  };
  const onChange = vi.fn();
  const select = vi.fn();
  function Harness() {
    const editor = useReviewCursorMotions({
      commands: createReviewCommandFixture(() => ({ duration: 10, time: 0 })),
      advanced: { ...createQuickEditAdvancedState(), cursorMotions: [motion] },
      time: 0,
      duration: 10,
      selection: { kind: 'cursor-motion', id: 'm1', pointId: 'p1' },
      onChange,
      onEnabledChange: vi.fn(),
      select,
      seek: vi.fn(),
      canStart: () => true,
      setMessage: vi.fn(),
      projection,
    });
    return <ReviewCursorMotionTrack editor={editor} busy={false} projection={projection} />;
  }
  try {
    act(() => root.render(<Harness />));
    const pill = host.querySelector<HTMLElement>('[data-review-removal-key="cursor-motion:m1"]')!;
    Object.assign(pill, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
    vi.spyOn(pill.parentElement!, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 1000, 40)
    );
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const dispatchPointer = (target: Element, type: string, x: number, pointerId: number) =>
      act(() => {
        if (type === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
        const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x, altKey: true });
        Object.defineProperty(event, 'pointerId', { value: pointerId });
        target.dispatchEvent(event);
      });

    const startEdge = pill.querySelector<HTMLElement>('[data-motion-edge="start"]')!;
    const endEdge = pill.querySelector<HTMLElement>('[data-motion-edge="end"]')!;
    expect(startEdge.style.zIndex).toBe('');
    expect(startEdge.style.top).toBe('');
    expect(startEdge.style.bottom).toBe('');
    expect(endEdge.style.zIndex).toBe('');
    expect(endEdge.style.top).toBe('');
    expect(endEdge.style.bottom).toBe('');

    dispatchPointer(startEdge, 'pointerdown', 200, 1);
    dispatchPointer(pill, 'pointermove', 250, 1);
    dispatchPointer(pill, 'pointerup', 250, 1);
    expect(onChange).toHaveBeenLastCalledWith([
      expect.objectContaining({ id: 'm1', start: 2.5, end: 6, points: motion.points }),
    ]);

    dispatchPointer(endEdge, 'pointerdown', 600, 2);
    dispatchPointer(pill, 'pointermove', 550, 2);
    dispatchPointer(pill, 'pointerup', 550, 2);
    expect(onChange).toHaveBeenLastCalledWith([
      expect.objectContaining({ id: 'm1', start: 2, end: 5.5, points: motion.points }),
    ]);
    expect(select).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('publishes accepted display time while dragging an interior CursorMotion point and clears on end or Escape', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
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
  const projection = createTrackProjection(10, [speed]);
  const motion = {
    id: 'm1',
    start: 1,
    end: 5,
    timeDomain: 'result' as const,
    enabled: true,
    shape: 'arrow' as const,
    size: 48,
    color: '#000000',
    outline: '#ffffff',
    shadow: true,
    easing: 'smooth' as const,
    points: [
      { id: 'p0', at: 0, x: 0.2, y: 0.2 },
      { id: 'p1', at: 0.5, x: 0.5, y: 0.5 },
      { id: 'p2', at: 1, x: 0.8, y: 0.8 },
    ],
  };
  const onChange = vi.fn();
  const onBoundaryTime = vi.fn();
  const select = vi.fn();
  const seek = vi.fn();
  function Harness() {
    const editor = useReviewCursorMotions({
      commands: createReviewCommandFixture(() => ({ duration: 10, time: 0 })),
      advanced: { ...createQuickEditAdvancedState(), cursorMotions: [motion] },
      time: 0,
      duration: 8,
      selection: { kind: 'cursor-motion', id: 'm1', pointId: 'p1' },
      onChange,
      onEnabledChange: vi.fn(),
      select,
      seek,
      canStart: () => true,
      setMessage: vi.fn(),
      projection,
      segments: projection.display.parts.map((part) => part.segment),
    });
    return (
      <ReviewTimelineResizeGuide
        hover={null}
        viewport={{ current: null }}
        gutter={0}
        width={1000}
        duration={projection.display.duration}
        onBoundaryTime={onBoundaryTime}
      >
        <ReviewCursorMotionTrack editor={editor} busy={false} projection={projection} />
      </ReviewTimelineResizeGuide>
    );
  }
  try {
    act(() => root.render(<Harness />));
    const pill = host.querySelector<HTMLElement>('[data-review-removal-key="cursor-motion:m1"]')!;
    Object.assign(pill, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
    vi.spyOn(pill.parentElement!, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 1000, 40)
    );
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const dispatchPointer = (target: Element, type: string, x: number, pointerId: number) =>
      act(() => {
        if (type === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
        const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x });
        Object.defineProperty(event, 'pointerId', { value: pointerId });
        target.dispatchEvent(event);
      });
    const p1 = pill.querySelector<HTMLButtonElement>('[data-motion-point="p1"]')!;

    // Simple click does not emit preview time.
    dispatchPointer(p1, 'pointerdown', 400, 1);
    expect(onBoundaryTime).not.toHaveBeenCalled();
    dispatchPointer(pill, 'pointerup', 400, 1);
    expect(onBoundaryTime).not.toHaveBeenCalled();
    expect(select).toHaveBeenCalledWith({ kind: 'cursor-motion', id: 'm1', pointId: 'p1' });

    // Drag across 2x speed region emits accepted display time 5 without duration badge.
    dispatchPointer(p1, 'pointerdown', 400, 2);
    dispatchPointer(pill, 'pointermove', 500, 2);
    expect(onBoundaryTime.mock.calls).toEqual([[5, expect.any(Function)]]);
    expect(seek).not.toHaveBeenCalled();
    expect(host.querySelector<HTMLElement>('[data-resizing]')?.style.left).toBe(
      'calc(50% - 0.5px)'
    );
    expect(host.querySelector('[data-ui="gallery.videoReview.resizeDuration"]')).toBeNull();
    dispatchPointer(pill, 'pointerup', 500, 2);
    expect(onBoundaryTime.mock.calls).toEqual([[5, expect.any(Function)], [null]]);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0]?.[0]?.points[1]?.at).toBeCloseTo(0.625, 6);
    expect(seek).toHaveBeenCalledExactlyOnceWith(expect.closeTo(3.5, 6), false);

    // Escape cancels and clears without committing or seeking.
    onBoundaryTime.mockClear();
    onChange.mockClear();
    seek.mockClear();
    dispatchPointer(p1, 'pointerdown', 400, 3);
    dispatchPointer(pill, 'pointermove', 600, 3);
    expect(onBoundaryTime.mock.calls).toEqual([[6, expect.any(Function)]]);
    expect(seek).not.toHaveBeenCalled();
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    expect(onBoundaryTime.mock.calls).toEqual([[6, expect.any(Function)], [null]]);
    expect(onChange).not.toHaveBeenCalled();
    expect(seek).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('seeks on accepted CursorMotion point move across cut and hold while skipping refused moves', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const projection = createTrackProjection(10, [
    {
      id: 'cut',
      kind: 'cut',
      start: 2,
      end: 4,
      requestedStart: 2,
      requestedEnd: 4,
    },
    {
      id: 'hold',
      kind: 'freeze',
      start: 5,
      end: 5,
      requestedStart: 5,
      requestedEnd: 5,
      duration: 2,
      frameTime: 5,
      frameDuration: 0.04,
    },
  ]);
  const segments = projection.display.parts.map((part) => part.segment);
  const motion = {
    id: 'm1',
    start: 1,
    end: 7,
    timeDomain: 'result' as const,
    visualAnchor: [
      { start: 1, end: 2, offset: 0, rate: 1 },
      { start: 2, end: 4, offset: 1, rate: 1 },
      { start: 4, end: 5, offset: 3, rate: 1 },
      { start: 0, end: 2, offset: 4, rate: 1, freezeId: 'hold', sourceTime: 5 },
    ],
    enabled: true,
    shape: 'arrow' as const,
    size: 48,
    color: '#000000',
    outline: '#ffffff',
    shadow: true,
    easing: 'smooth' as const,
    points: [
      { id: 'p0', at: 0, x: 0.2, y: 0.2 },
      { id: 'p1', at: 0.1, x: 0.5, y: 0.5 },
      { id: 'p2', at: 1, x: 0.8, y: 0.8 },
    ],
  };
  let canEdit = true;
  let locked = false;
  const onChange = vi.fn();
  const seek = vi.fn();
  let editor!: ReturnType<typeof useReviewCursorMotions>;
  function Harness() {
    const base = createQuickEditAdvancedState();
    const advanced: QuickEditAdvancedState = {
      ...base,
      ui: { ...base.ui, lockedTracks: locked ? { cursorMotion: true } : {} },
      cursorMotions: [motion],
    };
    editor = useReviewCursorMotions({
      commands: createReviewCommandFixture(() => ({ duration: 10, time: 0, advanced })),
      advanced,
      time: 0,
      duration: projection.resultDuration,
      selection: { kind: 'cursor-motion', id: 'm1', pointId: 'p1' },
      onChange,
      onEnabledChange: vi.fn(),
      select: vi.fn(),
      seek,
      canStart: () => canEdit,
      setMessage: vi.fn(),
      projection,
      segments,
    });
    return null;
  }
  try {
    act(() => root.render(<Harness />));

    // Accepted move into freeze (hold) segment: phase 5/6 -> offset 5 -> result time 4.
    act(() => editor.movePoint('m1', 'p1', 5 / 6));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(seek).toHaveBeenCalledExactlyOnceWith(expect.closeTo(4, 6), false);

    // Refused: no-op, pinned boundaries, cut-hidden phase (offset 2 in cut [2,4]), stale id.
    onChange.mockClear();
    seek.mockClear();
    act(() => {
      editor.movePoint('m1', 'p1', 0.1);
      editor.movePoint('m1', 'p0', 0.05);
      editor.movePoint('m1', 'p2', 0.95);
      editor.movePoint('m1', 'p1', 2 / 6);
      editor.movePoint('m1', 'missing', 0.8);
      editor.movePoint('missing', 'p1', 0.8);
    });
    expect(onChange).not.toHaveBeenCalled();
    expect(seek).not.toHaveBeenCalled();

    // Locked track and blocked canStart neither write nor seek.
    locked = true;
    act(() => root.render(<Harness />));
    act(() => editor.movePoint('m1', 'p1', 5 / 6));
    locked = false;
    canEdit = false;
    act(() => root.render(<Harness />));
    act(() => editor.movePoint('m1', 'p1', 5 / 6));
    expect(onChange).not.toHaveBeenCalled();
    expect(seek).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('publishes a memoized CursorMotion point drag draft and clears it on cancel', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const projection = createTrackProjection(10, []);
  const motion = {
    id: 'm1',
    start: 2,
    end: 6,
    timeDomain: 'result' as const,
    enabled: true,
    shape: 'arrow' as const,
    size: 48,
    color: '#000000',
    outline: '#ffffff',
    shadow: true,
    easing: 'smooth' as const,
    points: [
      { id: 'p0', at: 0, x: 0.2, y: 0.2 },
      { id: 'p1', at: 0.5, x: 0.5, y: 0.5 },
      { id: 'p2', at: 1, x: 0.8, y: 0.8 },
    ],
  };
  const authoredBase: QuickEditAdvancedState = {
    ...createQuickEditAdvancedState(),
    cursorMotions: [motion],
  };
  const onChange = vi.fn();
  const seek = vi.fn();
  function Harness() {
    const editor = useReviewCursorMotions({
      commands: createReviewCommandFixture(() => ({
        duration: 10,
        time: 0,
        advanced: authoredBase,
      })),
      advanced: authoredBase,
      time: 0,
      duration: projection.resultDuration,
      selection: { kind: 'cursor-motion', id: 'm1', pointId: 'p1' },
      onChange,
      onEnabledChange: vi.fn(),
      select: vi.fn(),
      seek,
      canStart: () => true,
      setMessage: vi.fn(),
      projection,
    });
    return <ReviewCursorMotionTrack editor={editor} busy={false} projection={projection} />;
  }
  try {
    act(() => root.render(<Harness />));
    const pill = host.querySelector<HTMLElement>('[data-review-removal-key="cursor-motion:m1"]')!;
    Object.assign(pill, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
    vi.spyOn(pill.parentElement!, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 1000, 40)
    );
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const dispatchPointer = (target: Element, type: string, x: number, pointerId: number) =>
      act(() => {
        if (type === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
        const event = new MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: x,
        });
        Object.defineProperty(event, 'pointerId', { value: pointerId });
        target.dispatchEvent(event);
      });
    const p1 = pill.querySelector<HTMLButtonElement>('[data-motion-point="p1"]')!;
    gestureGuideSpy.mockClear();

    // Drag p1 from 4s (x=400) to 5s (x=500 -> at=0.75) without committing or seeking.
    dispatchPointer(p1, 'pointerdown', 400, 1);
    dispatchPointer(pill, 'pointermove', 500, 1);
    expect(onChange).not.toHaveBeenCalled();
    expect(seek).not.toHaveBeenCalled();
    const [gesture, displayTime, draft] = gestureGuideSpy.mock.calls.at(-1)!;
    expect(gesture).not.toBeNull();
    expect(displayTime).toBeCloseTo(5, 6);
    expect(draft).toEqual(expect.any(Function));
    const drafted = draft!(authoredBase);
    expect(drafted.cursorMotions![0]!.points[1]!.at).toBeCloseTo(0.75, 6);
    expect(authoredBase.cursorMotions![0]!.points[1]!.at).toBe(0.5);
    expect(drafted.zoom).toBe(authoredBase.zoom);

    // Rerender with unchanged target keeps the memoized draft reference.
    act(() => root.render(<Harness />));
    expect(gestureGuideSpy.mock.calls.at(-1)?.[2]).toBe(draft);

    // Escape clears the active draft and leaves authored values intact.
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(gestureGuideSpy.mock.calls.at(-1)?.[2]).toBeUndefined();
    expect(onChange).not.toHaveBeenCalled();
    expect(seek).not.toHaveBeenCalled();
    expect(authoredBase.cursorMotions![0]!.points[1]!.at).toBe(0.5);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('snaps both move edges in display px, does not snap across a cut, and respects Alt and global magnet toggle', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const projection = createTrackProjection(20, [
    { id: 'cut', kind: 'cut', start: 4, end: 14, requestedStart: 4, requestedEnd: 14 },
  ]);
  const motion = {
    id: 'm1',
    start: 0,
    end: 2,
    timeDomain: 'result' as const,
    enabled: true,
    shape: 'arrow' as const,
    size: 48,
    color: '#000000',
    outline: '#ffffff',
    shadow: true,
    easing: 'smooth' as const,
    points: [
      { id: 'p0', at: 0, x: 0.2, y: 0.2 },
      { id: 'p1', at: 1, x: 0.8, y: 0.8 },
    ],
  };
  const onChange = vi.fn();
  const authoredBase: QuickEditAdvancedState = {
    ...createQuickEditAdvancedState(),
    cursorMotions: [motion],
  };
  function Harness({ magnetEnabled }: { magnetEnabled: boolean }) {
    const editor = useReviewCursorMotions({
      commands: createReviewCommandFixture(() => ({
        duration: 20,
        time: 0,
        advanced: authoredBase,
      })),
      advanced: authoredBase,
      time: 0,
      duration: projection.resultDuration,
      selection: { kind: 'cursor-motion', id: 'm1' },
      onChange,
      onEnabledChange: vi.fn(),
      select: vi.fn(),
      seek: vi.fn(),
      canStart: () => true,
      setMessage: vi.fn(),
      projection,
    });
    return (
      <ReviewTimelineMagnets display={projection.display} enabled={magnetEnabled}>
        <div data-ui="gallery.videoReview.timePlane">
          <div
            data-test-magnet="near-end"
            data-review-snap-domain="display"
            data-review-snap-start="3.5"
            data-review-snap-end="3.5"
          />
          <div
            data-test-magnet="across-cut"
            data-review-snap-domain="display"
            data-review-snap-start="14"
            data-review-snap-end="14"
          />
          <ReviewCursorMotionTrack editor={editor} busy={false} projection={projection} />
        </div>
      </ReviewTimelineMagnets>
    );
  }
  let now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const dispatchPointer = (
    target: Element,
    type: string,
    x: number,
    pointerId: number,
    altKey = false
  ) =>
    act(() => {
      if (type === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
      const event = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: x,
        altKey,
      });
      Object.defineProperty(event, 'pointerId', { value: pointerId });
      target.dispatchEvent(event);
    });
  const mount = (magnetEnabled: boolean) => {
    act(() => root.render(<Harness magnetEnabled={magnetEnabled} />));
    const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
    const pill = host.querySelector<HTMLElement>('[data-review-removal-key="cursor-motion:m1"]')!;
    const nearEnd = host.querySelector<HTMLElement>('[data-test-magnet="near-end"]')!;
    const acrossCut = host.querySelector<HTMLElement>('[data-test-magnet="across-cut"]')!;
    vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 2000, 100));
    vi.spyOn(pill.parentElement!, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 2000, 40)
    );
    vi.spyOn(pill, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 4, 200, 24));
    vi.spyOn(nearEnd, 'getBoundingClientRect').mockReturnValue(new DOMRect(350, 4, 4, 24));
    vi.spyOn(acrossCut, 'getBoundingClientRect').mockReturnValue(new DOMRect(1400, 4, 4, 24));
    Object.assign(pill, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
    return { pill, nearEnd, acrossCut };
  };
  try {
    // Move right by +146px (end moves to display 3.46, 4px from near-end at 3.5): snaps end edge.
    let mounted = mount(true);
    dispatchPointer(mounted.pill, 'pointerdown', 100, 1);
    dispatchPointer(mounted.pill, 'pointermove', 246, 1);
    act(() => vi.advanceTimersByTime(120));
    expect(mounted.nearEnd.dataset['reviewMagnetEdge']).toBe('point');
    dispatchPointer(mounted.pill, 'pointerup', 246, 1);
    act(() => vi.runOnlyPendingTimers());
    expect(onChange).toHaveBeenLastCalledWith([
      expect.objectContaining({
        id: 'm1',
        start: expect.closeTo(1.5, 5),
        end: expect.closeTo(3.5, 5),
      }),
    ]);
    expect(mounted.nearEnd.dataset['reviewMagnetEdge']).toBeUndefined();

    // Move right so end is at display 3.9 (result 3.9): must NOT snap to across-cut at display 14 (result 4.0).
    onChange.mockClear();
    dispatchPointer(mounted.pill, 'pointerdown', 100, 2);
    dispatchPointer(mounted.pill, 'pointermove', 290, 2);
    act(() => vi.advanceTimersByTime(120));
    expect(mounted.acrossCut.dataset['reviewMagnetEdge']).toBeUndefined();
    dispatchPointer(mounted.pill, 'pointerup', 290, 2);
    act(() => vi.runOnlyPendingTimers());
    expect(onChange).toHaveBeenLastCalledWith([
      expect.objectContaining({
        id: 'm1',
        start: expect.closeTo(1.9, 5),
        end: expect.closeTo(3.9, 5),
      }),
    ]);

    // Alt bypasses snapping and clears highlight.
    onChange.mockClear();
    dispatchPointer(mounted.pill, 'pointerdown', 100, 3, true);
    dispatchPointer(mounted.pill, 'pointermove', 246, 3, true);
    act(() => vi.advanceTimersByTime(120));
    expect(mounted.nearEnd.dataset['reviewMagnetEdge']).toBeUndefined();
    dispatchPointer(mounted.pill, 'pointerup', 246, 3, true);
    act(() => vi.runOnlyPendingTimers());
    expect(onChange).toHaveBeenLastCalledWith([
      expect.objectContaining({
        id: 'm1',
        start: expect.closeTo(1.46, 5),
        end: expect.closeTo(3.46, 5),
      }),
    ]);

    // Global magnet toggle off disables snapping and highlighting.
    onChange.mockClear();
    mounted = mount(false);
    dispatchPointer(mounted.pill, 'pointerdown', 100, 4);
    dispatchPointer(mounted.pill, 'pointermove', 246, 4);
    act(() => vi.advanceTimersByTime(120));
    expect(mounted.nearEnd.dataset['reviewMagnetEdge']).toBeUndefined();
    dispatchPointer(mounted.pill, 'pointerup', 246, 4);
    act(() => vi.runOnlyPendingTimers());
    expect(onChange).toHaveBeenLastCalledWith([
      expect.objectContaining({
        id: 'm1',
        start: expect.closeTo(1.46, 5),
        end: expect.closeTo(3.46, 5),
      }),
    ]);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it(
  'snaps draggable interior cursor motion points via useReviewTimelineMagnet' +
    ' while respecting Alt and global toggle',
  () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const projection = createTrackProjection(10, []);
    const motion = {
      id: 'm1',
      start: 2,
      end: 6,
      timeDomain: 'result' as const,
      enabled: true,
      shape: 'arrow' as const,
      size: 48,
      color: '#000000',
      outline: '#ffffff',
      shadow: true,
      easing: 'smooth' as const,
      points: [
        { id: 'p0', at: 0, x: 0.2, y: 0.2 },
        { id: 'p1', at: 0.5, x: 0.5, y: 0.5 },
        { id: 'p2', at: 1, x: 0.8, y: 0.8 },
      ],
    };
    const authoredBase: QuickEditAdvancedState = {
      ...createQuickEditAdvancedState(),
      cursorMotions: [motion],
    };
    const onChange = vi.fn();
    function Harness({ magnetEnabled }: { magnetEnabled: boolean }) {
      const editor = useReviewCursorMotions({
        commands: createReviewCommandFixture(() => ({
          duration: 10,
          time: 0,
          advanced: authoredBase,
        })),
        advanced: authoredBase,
        time: 0,
        duration: projection.resultDuration,
        selection: { kind: 'cursor-motion', id: 'm1', pointId: 'p1' },
        onChange,
        onEnabledChange: vi.fn(),
        select: vi.fn(),
        seek: vi.fn(),
        canStart: () => true,
        setMessage: vi.fn(),
        projection,
      });
      return (
        <ReviewTimelineMagnets display={projection.display} enabled={magnetEnabled}>
          <div data-ui="gallery.videoReview.timePlane">
            <div
              data-test-magnet="pt-target"
              data-review-snap-domain="display"
              data-review-snap-start="5"
              data-review-snap-end="5"
            />
            <ReviewCursorMotionTrack editor={editor} busy={false} projection={projection} />
          </div>
        </ReviewTimelineMagnets>
      );
    }
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const dispatchPointer = (
      target: Element,
      type: string,
      x: number,
      pointerId: number,
      altKey = false
    ) =>
      act(() => {
        if (type === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
        const event = new MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: x,
          altKey,
        });
        Object.defineProperty(event, 'pointerId', { value: pointerId });
        target.dispatchEvent(event);
      });
    const mount = (magnetEnabled: boolean) => {
      act(() => root.render(<Harness magnetEnabled={magnetEnabled} />));
      const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
      const pill = host.querySelector<HTMLElement>('[data-review-removal-key="cursor-motion:m1"]')!;
      const ptTarget = host.querySelector<HTMLElement>('[data-test-magnet="pt-target"]')!;
      const p1 = pill.querySelector<HTMLButtonElement>('[data-motion-point="p1"]')!;
      vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 100));
      vi.spyOn(pill.parentElement!, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(0, 0, 1000, 40)
      );
      vi.spyOn(pill, 'getBoundingClientRect').mockReturnValue(new DOMRect(200, 4, 400, 24));
      vi.spyOn(ptTarget, 'getBoundingClientRect').mockReturnValue(new DOMRect(500, 4, 4, 24));
      Object.assign(pill, {
        setPointerCapture: vi.fn(),
        hasPointerCapture: () => true,
        releasePointerCapture: vi.fn(),
      });
      return { pill, p1, ptTarget };
    };
    try {
      // Drag p1 from 4s (x=400) to x=496 (4px from target at 5s -> at=0.75).
      let mounted = mount(true);
      dispatchPointer(mounted.p1, 'pointerdown', 400, 1);
      dispatchPointer(mounted.pill, 'pointermove', 496, 1);
      act(() => vi.advanceTimersByTime(120));
      expect(mounted.ptTarget.dataset['reviewMagnetEdge']).toBe('point');
      dispatchPointer(mounted.pill, 'pointerup', 496, 1);
      act(() => vi.runOnlyPendingTimers());
      expect(onChange.mock.lastCall?.[0][0].points[1].at).toBeCloseTo(0.75, 6);
      expect(mounted.ptTarget.dataset['reviewMagnetEdge']).toBeUndefined();

      // Alt bypasses snapping and clears highlight.
      onChange.mockClear();
      dispatchPointer(mounted.p1, 'pointerdown', 400, 2, true);
      dispatchPointer(mounted.pill, 'pointermove', 496, 2, true);
      act(() => vi.advanceTimersByTime(120));
      expect(mounted.ptTarget.dataset['reviewMagnetEdge']).toBeUndefined();
      dispatchPointer(mounted.pill, 'pointerup', 496, 2, true);
      act(() => vi.runOnlyPendingTimers());
      expect(onChange.mock.lastCall?.[0][0].points[1].at).toBeCloseTo(0.74, 5);

      // Global magnet toggle off disables snapping and highlighting.
      onChange.mockClear();
      mounted = mount(false);
      dispatchPointer(mounted.p1, 'pointerdown', 400, 3);
      dispatchPointer(mounted.pill, 'pointermove', 496, 3);
      act(() => vi.advanceTimersByTime(120));
      expect(mounted.ptTarget.dataset['reviewMagnetEdge']).toBeUndefined();
      dispatchPointer(mounted.pill, 'pointerup', 496, 3);
      act(() => vi.runOnlyPendingTimers());
      expect(onChange.mock.lastCall?.[0][0].points[1].at).toBeCloseTo(0.74, 5);
    } finally {
      act(() => root.unmount());
      host.remove();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  }
);

it('adds a cursor point at the visible ramp sample and seeks back to that frame', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const ramp = SpeedRamp.create(
    { sourceStart: 0, sourceEnd: 3, curve: 'linear', inSeconds: 1, outSeconds: 0 },
    { mode: 'speed', rate: 2 }
  );
  const edits = [
    {
      id: 'speed',
      kind: 'speed',
      start: 0,
      end: 3,
      requestedStart: 0,
      requestedEnd: 3,
      rate: 2,
      audio: 'speed',
      ramp: ramp.store(),
    } as const,
  ];
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  advanced.cursorMotions = [
    {
      id: 'manual',
      start: 0,
      end: 1,
      visualAnchor: anchorReviewVisualSource({ start: 0, end: 1 }),
      timeDomain: 'result',
      enabled: true,
      shape: 'arrow',
      size: 48,
      color: '#000000',
      outline: '#ffffff',
      shadow: true,
      easing: 'linear',
      points: [
        { id: 'a', at: 0, x: 0, y: 0.5 },
        { id: 'b', at: 1, x: 1, y: 0.5 },
      ],
    },
  ];
  const selection = { kind: 'cursor-motion', id: 'manual' } as const;
  const commands = createReviewCommandFixture(() => ({
    duration: 3,
    time: 0.625,
    resultTime: 0.5,
    selection,
    advanced,
    document: { annotations: [], canvasComments: [], edits, advancedContent: advanced },
  }));
  const seek = vi.fn();
  const onChange = vi.fn();
  let editor!: ReturnType<typeof useReviewCursorMotions>;
  function Probe() {
    editor = useReviewCursorMotions({
      commands,
      advanced,
      time: 0.5,
      duration: ramp.profile.seconds,
      selection,
      onChange,
      seek,
      segments: buildReviewTimeMap(3, edits),
      projection: createTrackProjection(3, edits),
      onEnabledChange: vi.fn(),
      select: vi.fn(),
      canStart: () => true,
      setMessage: vi.fn(),
    });
    return <ReviewCursorMotionAddPoint editor={editor} busy={false} />;
  }
  try {
    act(() => root.render(<Probe />));
    expect(editor.overlay?.time).toBe(0.625);
    act(() => host.querySelector<HTMLButtonElement>('button')!.click());
    const changed = onChange.mock.calls[0]![0][0];
    expect(changed.points[1]).toMatchObject({ at: 0.625, x: 0.625, y: 0.5 });
    expect(changed).not.toHaveProperty('projection');
    act(() => editor.overlay!.onSeek!(0.625));
    expect(seek).toHaveBeenLastCalledWith(0.5, false);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
