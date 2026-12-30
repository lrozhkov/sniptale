// @vitest-environment jsdom
import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import { act, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { reviewAdvancedContentBaseline } from '../../features/video/review/document';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { prepareSequenceExecution } from '../../workflows/video-review/sequence-frames';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { compositionOf, withItem } from '../../features/video/review/montage/composition';
import { translate } from '../../platform/i18n';
import { createReviewCommandFixture } from './editor-fixture.test-support';
import { SequenceClipFraming } from './sequence-framing';
import { dragFraming, framingGeometry, framingStart } from './sequence-framing-geometry';
import { useFramingEditor } from './sequence-framing-overlay';
import { previewSequencePaint, type SequencePaintPreview } from './sequence-styles';
import { SequenceWindowPlane, SequenceWindowProvider } from './sequence-window';
import { ReviewSequenceContext, ReviewSequencePaint } from './use-sequence';
import { useReviewSequenceControls } from './use-sequence-controls';

vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (await import('../../platform/i18n/catalog-fixture.test-support'))
    .translateCatalogFixture,
}));

const media = { read: vi.fn() };
const canvas = { width: 1920, height: 1080 };

function fixture() {
  const sequence = sequenceFixture();
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const session = createVideoReviewSession({
    draft: null,
    workspace: {
      aggregateId: 'recording:quick-project:demo',
      sourceAssetId: sequence.sources[0]!.assetId,
      source: sequence.sources[0]!,
      formatVersion: 5,
      revision: 1,
      cursor: 0,
      history: [],
      project: {
        name: 'Clip framing',
        lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
      },
      advanced,
      baseline: {
        sequence,
        advancedContent: reviewAdvancedContentBaseline(advanced),
        canvasComments: [],
        annotations: [],
        edits: [],
      },
      createdAt: 1,
      updatedAt: 1,
    },
  });
  session.setAutosaveEnabled(false);
  return session;
}

let dispose: (() => Promise<void>) | undefined;
afterEach(async () => {
  await dispose?.();
  dispose = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mount(Framing?: typeof SequenceClipFraming) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const session = fixture();
  dispose = async () => {
    act(() => root.unmount());
    host.remove();
    await session.dispose();
  };
  const pause = vi.fn();
  const state = session.getSnapshot;
  const commands = createReviewCommandFixture(
    () => ({ session, duration: 12, time: 12, resultTime: 12, document: { ...state().document } }),
    { pause }
  );
  const seek = vi.fn();
  let panel: ReturnType<typeof useFramingEditor>;
  function Overlay({ controls, track, clip }: Parameters<typeof SequenceClipFraming>[0]) {
    panel = useFramingEditor(controls, track, clip);
    return panel.editor;
  }
  const Content = Framing ?? Overlay;
  function Panel() {
    const current = useSyncExternalStore(session.subscribe, state);
    const sequence = current.document.sequence!;
    const controls = useReviewSequenceControls({
      resource: { session },
      commands,
      duration: 12,
      time: 0,
      sequence,
      active: true,
      editing: false,
      blocked: false,
      selectedObject: false,
      selectTrack: vi.fn(),
      seek,
    })!;
    const track = sequence.tracks[0]!;
    return <Content controls={controls} track={track} clip={track.clips[0]!} />;
  }
  function Editor({ playing }: { playing: boolean }) {
    const [paint, setPaint] = useState<SequencePaintPreview>();
    const current = useSyncExternalStore(session.subscribe, state);
    const visible = previewSequencePaint(current.document.sequence!, paint);
    const execution = prepareSequenceExecution(visible, canvas, media);
    return (
      <ReviewSequenceContext.Provider value={execution}>
        <ReviewSequencePaint.Provider value={setPaint}>
          <SequenceWindowProvider>
            {!playing && <SequenceWindowPlane width={640} height={360} time={0} />}
            <Panel />
          </SequenceWindowProvider>
        </ReviewSequencePaint.Provider>
      </ReviewSequenceContext.Provider>
    );
  }
  const render = (playing: boolean) => act(() => root.render(<Editor playing={playing} />));
  render(false);
  const button = (name: string) =>
    host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.framing' + name + '"]')!;
  return {
    session,
    host,
    render,
    seek,
    pause,
    button,
    panel: () => panel,
    frame: () => host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.framingFrame"]'),
    history: () => state().snapshot.workspace.history,
    accepted: () => state().document.sequence!.tracks[0]!.clips[0]!.framing,
    click: (name: string) => act(async () => button(name).click()),
  };
}

function pointer(host: HTMLElement) {
  const node = host.querySelector<HTMLElement>('.review-framing-plane')!;
  const release = vi.fn();
  const frames = new Map<number, FrameRequestCallback>();
  let id = 0;
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.set(++id, callback);
    return id;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((frame) => {
    frames.delete(frame);
  });
  Object.assign(node, {
    getBoundingClientRect: () => new DOMRect(0, 0, 640, 360),
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: release,
  });
  return {
    release,
    draw() {
      act(() => {
        for (const [id, callback] of [...frames]) {
          frames.delete(id);
          callback(0);
        }
      });
    },
    send(type: string, x: number, y: number, grip?: string) {
      const target = grip ? node.querySelector('[data-resize="' + grip + '"]')! : node;
      act(() => {
        const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 });
        Object.defineProperty(event, 'pointerId', { value: 1 });
        target.dispatchEvent(event);
      });
    },
  };
}

it('groups canvas tools separately from exact offsets, crop and transfer', async () => {
  const ui = mount(SequenceClipFraming);
  const [quick, exact] = ui.host.querySelector('.review-inspector-columns')!.children;
  expect(quick?.contains(ui.button('Edit'))).toBe(true);
  expect(quick?.querySelector('[data-ui="gallery.videoReview.framingScale"] input')).toBeTruthy();
  expect(quick?.querySelector('[data-ui="gallery.videoReview.framingAlignment"]')).toBeTruthy();
  for (const axis of ['X', 'Y']) {
    const offset = exact?.querySelector(
      `[data-ui="gallery.videoReview.framingOffset${axis}"] input`
    );
    expect(offset).toBeTruthy();
    expect(offset?.closest('details')).toBeNull();
  }
  const crop = exact?.querySelector('[data-ui="gallery.videoReview.framingEdges"] details');
  expect(
    crop
      ?.closest('.sniptale-disclosure-shell')
      ?.parentElement?.classList.contains('sniptale-parameter-stack')
  ).toBe(true);
  expect(crop?.querySelector('summary h4')).toBeTruthy();
  expect(exact?.contains(ui.button('Transfer'))).toBe(true);
  expect(ui.button('Transfer').querySelector('svg[aria-hidden="true"]')).not.toBeNull();
  await ui.click('Edit');
  expect(ui.button('Transfer')).toBeNull();
  await ui.click('Cancel');
  expect(document.activeElement).toBe(ui.button('Edit'));
  expect(ui.history()).toHaveLength(0);
});

it('tracks composition fit on Auto across explicit overrides', async () => {
  const ui = mount(SequenceClipFraming);
  const control = (label: string) =>
    Array.from(ui.host.querySelectorAll('button')).find(
      (node) => node.getAttribute('aria-label') === label
    )!;
  const auto = () => control(translate('gallery.videoReview.sequenceAuto'));
  const checkHint = (fit: string) => {
    const hint = translate('gallery.videoReview.framingAutoFit').replace('{fit}', fit);
    expect(auto().getAttribute('aria-description')).toBe(hint);
    expect(auto().title).toBe(hint);
    expect(ui.host.textContent).not.toContain(hint);
  };
  checkHint(translate('gallery.videoReview.sequenceFit'));
  await act(async () => control(translate('gallery.videoReview.sequenceFit')).click());
  expect(auto().getAttribute('aria-pressed')).toBe('false');
  checkHint(translate('gallery.videoReview.sequenceFit'));
  await act(async () => {
    const base = compositionOf(ui.session.getSnapshot().document.sequence!);
    await ui.session.commitSequence({
      kind: 'composition',
      value: withItem(base, null, ['screen'], { fit: 'cover' }),
    });
  });
  checkHint(translate('gallery.videoReview.sequenceFill'));
  await act(async () => auto().click());
  expect(auto().getAttribute('aria-pressed')).toBe('true');
  checkHint(translate('gallery.videoReview.sequenceFill'));
});

it('keeps graphics unobstructed until activation, previews a stationary header and commits once', async () => {
  const ui = mount();
  expect(ui.frame()).toBeNull();
  expect(ui.host.querySelector('[data-resize]')).toBeNull();
  expect(ui.button('Edit').querySelector('svg[aria-hidden="true"]')).not.toBeNull();
  await ui.click('Edit');
  for (const action of ['Cancel', 'Apply']) {
    expect(ui.button(action).querySelector('svg[aria-hidden="true"]')).not.toBeNull();
  }
  expect(ui.pause).toHaveBeenCalledOnce();
  expect(ui.seek).toHaveBeenCalledWith(0);
  expect(ui.frame()?.querySelectorAll('[data-resize]')).toHaveLength(4);
  act(() =>
    ui.host.querySelectorAll<HTMLButtonElement>('[data-property-segments] button')[1]!.click()
  );
  const drag = pointer(ui.host);
  drag.send('pointerdown', 320, 360, 's');
  drag.send('pointerup', 320, 48);
  expect(ui.frame()!.style.top).toBe('0%');
  expect(parseFloat(ui.frame()!.style.height)).toBeCloseTo((144 / 1080) * 100);
  expect(ui.accepted()).toBeUndefined();
  expect(ui.history()).toHaveLength(0);
  act(() => ui.panel().change({ ...ui.panel().value, offsetX: 0.1 }));
  expect(ui.frame()!.style.left).toBe('10%');
  await ui.click('Apply');
  expect(ui.accepted()?.crop?.height).toBeCloseTo(144 / 1080);
  expect(ui.accepted()?.offsetX).toBe(0.1);
  expect(ui.history()).toHaveLength(1);
  expect(ui.frame()).toBeNull();
  expect(document.activeElement).toBe(ui.button('Edit'));
  await act(async () => {
    await ui.session.history('undo');
  });
  expect(ui.accepted()).toBeUndefined();
});

it('rolls back only the lost gesture and releases capture on Escape without a write', async () => {
  const ui = mount();
  await ui.click('Edit');
  const drag = pointer(ui.host);
  drag.send('pointerdown', 240, 100);
  drag.send('pointerup', 400, 100);
  expect(ui.panel().value.offsetX).toBeCloseTo(0.25);
  drag.send('pointerdown', 400, 100);
  drag.send('pointermove', 300, 100);
  drag.send('pointermove', 240, 100);
  expect(ui.panel().value.offsetX).toBeCloseTo(0.25);
  drag.draw();
  expect(ui.panel().value.offsetX).toBeCloseTo(0);
  drag.send('lostpointercapture', 240, 100);
  expect(ui.panel().value.offsetX).toBeCloseTo(0.25);
  drag.send('pointerdown', 300, 180);
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
  });
  expect(drag.release).toHaveBeenCalledTimes(3);
  expect(ui.frame()).toBeNull();
  expect(document.activeElement).toBe(ui.button('Edit'));
  expect(ui.history()).toHaveLength(0);
  await ui.click('Edit');
  expect(ui.frame()!.style.left).toBe('0%');
  await ui.click('Cancel');
  expect(ui.frame()).toBeNull();
});

it('keeps canvas placement when Escape cancels a numeric field', async () => {
  const ui = mount(SequenceClipFraming);
  await ui.click('Edit');
  const drag = pointer(ui.host);
  drag.send('pointerdown', 240, 100);
  drag.send('pointerup', 400, 100);
  const input = ui.host.querySelector<HTMLInputElement>(
    '[data-ui="gallery.videoReview.framingScale"] input[type="text"]'
  )!;
  act(() => input.focus());
  act(() =>
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    )
  );
  expect(ui.frame()).not.toBeNull();
  expect(ui.frame()!.style.left).toBe('25%');
  expect(ui.history()).toHaveLength(0);
});
it('discards the open draft on playback or a replacement document', async () => {
  const ui = mount();
  await ui.click('Edit');
  act(() => ui.panel().change({ scale: 0.5 }));
  ui.render(true);
  expect(ui.panel().editing).toBe(false);
  ui.render(false);
  await ui.click('Edit');
  act(() => ui.panel().change({ scale: 0.5 }));
  await act(async () => {
    await ui.session.commitSequence({ kind: 'framing-default', fit: 'cover' });
  });
  expect(ui.frame()).toBeNull();
  expect(ui.accepted()).toBeUndefined();
  expect(ui.history()).toHaveLength(1);
  await act(async () => {
    await ui.session.commitSequence({ kind: 'lock', trackId: 'screen', locked: true });
  });
  expect(ui.button('Edit').disabled).toBe(true);
});

it('pins the opposite corner, moves a crop in source space and retains one pixel', () => {
  const sequence = sequenceFixture();
  const track = sequence.tracks[0]!;
  const clip = track.clips[0]!;
  const projection = () => prepareSequenceExecution(sequence, canvas, media);
  const geometry = () => framingGeometry(projection(), track.id, clip.id, 0)!;
  const mirrored = { ...geometry(), mirrored: true };
  expect(dragFraming(mirrored, {}, 'move', null, 480, 0).offsetX).toBe(-0.25);
  expect(dragFraming(mirrored, {}, 'crop', 'w', 480, 0).crop).toEqual({
    x: 0,
    y: 0,
    width: 0.75,
    height: 1,
  });
  const smaller = dragFraming(geometry(), {}, 'move', 'se', -960, -540);
  clip.framing = smaller;
  expect(smaller.scale).toBe(0.5);
  expect(geometry().area).toEqual({ x: 0, y: 0, width: 960, height: 540 });
  const upper = dragFraming(geometry(), smaller, 'crop', 'se', -480, -270);
  clip.framing = upper;
  const shifted = dragFraming(geometry(), upper, 'crop', null, 240, 135);
  expect(shifted.crop).toEqual({ x: 0.25, y: 0.25, width: 0.5, height: 0.5 });
  expect(shifted.scale).toBe(0.5);
  const pixel = dragFraming(geometry(), upper, 'crop', 'se', -1000, -1000);
  expect(pixel.crop?.width).toBeCloseTo(1 / 1920);
  expect(pixel.crop?.height).toBeCloseTo(1 / 1080);
  track.hidden = [{ start: 0, end: 2 }];
  expect(framingStart(projection(), track, clip, 13)).toBe(2);
});

it('stops a dragged clip at composition margins without shrinking it or hiding the header', () => {
  const sequence = sequenceFixture();
  const track = sequence.tracks[0]!;
  const clip = track.clips[0]!;
  const crop = { x: 0.25, y: 0, width: 0.5, height: 0.8 };
  track.appearance = { ...track.appearance, windowHeader: DEFAULT_WINDOW_HEADER };
  sequence.composition = { initial: { items: [], padding: 0.1 }, points: [] };
  clip.framing = { crop, scale: 0.75 };
  const read = () =>
    framingGeometry(prepareSequenceExecution(sequence, canvas, media), track.id, clip.id, 0)!;
  const before = read();
  const { panel, area } = before;
  const drag = (dx: number, dy: number) => {
    clip.framing = dragFraming(read(), clip.framing!, 'move', null, dx, dy);
    const next = read();
    expect(next.area.width).toBeCloseTo(area.width, 6);
    expect(next.area.height).toBeCloseTo(area.height, 6);
    expect(clip.framing).toMatchObject({ crop, scale: 0.75 });
    return next.area;
  };
  const first = drag(-2000, -2000);
  expect(first.x).toBeCloseTo(panel.x, 6);
  expect(first.y).toBeGreaterThan(panel.y);
  const inward = drag(30, 20);
  expect(inward.x).toBeCloseTo(first.x + 30, 6);
  expect(inward.y).toBeCloseTo(first.y + 20, 6);
  const end = drag(2000, 2000);
  expect(end.x + end.width).toBeCloseTo(panel.x + panel.width, 6);
  expect(end.y + end.height).toBeCloseTo(panel.y + panel.height, 6);

  clip.framing = { scale: 2 };
  const zoomed = read();
  clip.framing = dragFraming(zoomed, clip.framing, 'move', null, 2000, 0);
  expect(read().full.x).toBeCloseTo(panel.x, 6);
  expect(read().area.width).toBeCloseTo(panel.width, 6);
});
