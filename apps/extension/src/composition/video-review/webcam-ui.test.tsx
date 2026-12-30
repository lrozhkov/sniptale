// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createQuickEditWebcam,
  moveQuickEditWebcamPosition,
} from '../../features/video/review/advanced/webcam';
import { DEFAULT_CAMERA_SPLIT_FRAMING } from '../../features/video/project/camera/split';
import type { useReviewWebcamEditor } from './webcam-editor';
import { isWebcamTransitionType, ReviewWebcamInspector } from './webcam-inspector';
import { ReviewInspectorPresentation } from './inspector-sections';
import { cancelReviewTimelineGestures } from './timeline-drag';
import { ReviewWebcamTrack } from './webcam-track';
import { ReviewTimelineMagnets } from './timeline-magnets';
import { ReviewWebcamOverlay } from './webcam-overlay';
import { REVIEW_TIMELINE_DRAG_HOLD_MS } from './timeline-drag';
import { createTrackProjection } from './track-projection';
import { mountReviewWebcamPreview } from './webcam-preview';

vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));
vi.mock('./webcam-crop-preview', () => ({ ReviewWebcamCropPreview: () => null }));
vi.mock('./webcam-preview', () => ({ mountReviewWebcamPreview: vi.fn() }));
type Editor = ReturnType<typeof useReviewWebcamEditor>;
let host: HTMLDivElement;
let root: Root;
let editor: Editor;
let render: () => void;
const source = { width: 160, height: 90, duration: 12 };
const label = (name: string) => `gallery.videoReview.${name}`;
const field = (name: string) => host.querySelector<HTMLInputElement>(`[aria-label="${name}"]`)!;
const click = (name: string) => act(() => field(label(name)).click());

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const camera = createQuickEditWebcam('camera', source, source);
  editor = {
    camera,
    pending: false,
    failed: false,
    candidate: {
      id: 'camera',
      filename: 'camera.webm',
      originalFilename: 'camera.webm',
      kind: 'video',
      source: { kind: 'recording', recordingId: 'camera' },
      createdAt: 1,
      updatedAt: 1,
      size: 100,
      mimeType: 'video/webm',
      ...source,
      hasThumbnail: false,
      sourceUrl: null,
      sourceTitle: null,
      sourceFavicon: null,
      tags: [],
    },
    time: 3,
    get sourceTime() {
      return editor.time;
    },
    hideRange: null,
    addPositionTime: 3,
    addHidden: vi.fn(),
    duration: 12,
    available: true,
    retry: vi.fn(() => undefined),
    resourceAttempt: 0,
    toggle: vi.fn(async () => {}),
    selection: { kind: 'webcam' },
    selectedPosition: undefined,
    hidden: undefined,
    placement: camera.placement,
    cropPlacement: camera.placement,
    splitFraming: DEFAULT_CAMERA_SPLIT_FRAMING,
    previewSource: undefined,
    playing: false,
    setSplitRatio: vi.fn((ratio) => {
      editor.splitFraming = { ...editor.splitFraming, ratio };
      render();
    }),
    setScreenPan: vi.fn(),
    screenBehavior: undefined,
    setScreenBehavior: vi.fn(),
    split: null,
    setSplit: vi.fn((split) => {
      editor.split = split;
      render();
    }),
    scene: source,
    crop: {
      zoom: camera.appearance.zoom,
      panX: camera.appearance.panX,
      panY: camera.appearance.panY,
    },
    setCrop: vi.fn((crop) => {
      editor.crop = crop;
      editor.patch({ appearance: { ...editor.camera!.appearance, ...crop } });
    }),
    movePosition: vi.fn((id: string, time: number): number | null => {
      const moved = moveQuickEditWebcamPosition(editor.camera!, id, time, editor.duration);
      editor.patch(moved);
      return moved.positions.find((item) => item.id === id)?.time ?? null;
    }),
    setPositionTransition: vi.fn((id, transition) =>
      editor.patch({
        positions: editor.camera!.positions.map((item) =>
          item.id === id ? { ...item, transition } : item
        ),
      })
    ),
    select: vi.fn(),
    selectVisible: vi.fn(),
    patch: vi.fn((patch) => {
      editor.camera = { ...editor.camera!, ...patch };
      editor.selectedPosition = editor.camera!.positions.find(
        (item) => editor.selection.kind === 'webcam-position' && item.id === editor.selection.id
      );
      render();
    }),
    place: vi.fn((placement) => {
      editor.placement = placement;
      render();
    }),
    addPosition: vi.fn(),
    navigate: vi.fn(),
    canHide: vi.fn(() => true),
    canResizeHidden: vi.fn(
      (id, range) =>
        !!editor.camera?.enabled &&
        editor.camera.hiddenRanges.some((item) => item.id === id) &&
        range.start >= 0 &&
        range.end <= 12 &&
        range.end - range.start >= 0.001 &&
        !editor.camera.hiddenRanges.some(
          (item) => item.id !== id && item.start < range.end && item.end > range.start
        )
    ),
    resizeHidden: vi.fn((id, range) =>
      editor.patch({
        hiddenRanges: editor.camera!.hiddenRanges.map((item) =>
          item.id === id ? { ...item, ...range } : item
        ),
      })
    ),
    hide: vi.fn(),
    remove: vi.fn(),
  };
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 1200, 600)
  );
  HTMLElement.prototype.setPointerCapture = vi.fn();
  HTMLElement.prototype.hasPointerCapture = vi.fn(() => true);
  HTMLElement.prototype.releasePointerCapture = vi.fn();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function reveal(selector: string) {
  if (host.querySelector(selector)) return;
  for (const tab of host.querySelectorAll<HTMLButtonElement>('[role="tab"]')) {
    act(() => tab.click());
    if (host.querySelector(selector)) return;
  }
}
function section(id: string) {
  act(() =>
    host.querySelector<HTMLButtonElement>(`[role="tab"][aria-controls$="-${id}"]`)!.click()
  );
}
async function enter(name: string, value: string) {
  reveal(`[aria-label="${name}"]`);
  act(() =>
    host.querySelector<HTMLButtonElement>(`.opacity-field button[aria-label="${name}"]`)?.click()
  );
  const node = field(name);
  expect(node).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(node, value);
    node.dispatchEvent(new Event('input', { bubbles: true }));
  });
  act(() => node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
}
async function choose(name: string, option: string) {
  reveal(
    name === label('webcamShadowDirection') ? `[title="${option}"]` : `[aria-label="${name}"]`
  );
  if (name === label('webcamShadowDirection')) {
    const direct = host.querySelector<HTMLButtonElement>(`[title="${option}"]`)!;
    expect(direct).not.toBeNull();
    await act(async () => direct.click());
    expect(direct.getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('[role="option"]')).toBeNull();
    return;
  }
  act(() => field(name).click());
  const node = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(
    (item) => item.textContent === option
  );
  expect(node).toBeDefined();
  await act(async () => node!.click());
}
function pointer(node: Element, type: string, x = 0, button = 0) {
  act(() =>
    node.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: 100, button }))
  );
}

it('edits camera placement, appearance and signed timing through inspector controls', async () => {
  render = () =>
    root.render(<ReviewWebcamInspector editor={editor} range={{ start: 4, end: 6 }} />);
  act(render);
  expect(host.textContent).toContain('camera.webm');
  for (const preset of ['full', 'top-left', 'top-right', 'bottom-left', 'bottom-right']) {
    await choose(label('webcamPlacement'), label(`webcamPlacement_${preset}`));
    expect(editor.placement?.x).toBeGreaterThanOrEqual(0);
    expect(editor.placement!.x + editor.placement!.width).toBeLessThanOrEqual(1);
    if (preset === 'full') {
      expect(field(label('webcam_x'))).toBeNull();
      expect(field(label('webcam_y'))).toBeNull();
    }
  }
  const precise = field(label('webcam_x')).closest('details')!;
  expect(precise.querySelector('summary')?.textContent).toBe(label('precisePosition'));
  expect(precise.open).toBe(false);
  expect(precise.contains(field(label('webcam_y')))).toBe(true);
  expect(precise.contains(field(label('webcam_width')))).toBe(false);
  expect(precise.contains(field(label('webcam_height')))).toBe(false);
  act(() => precise.querySelector('summary')!.click());
  expect(precise.open).toBe(true);
  await enter(label('webcam_x'), '20');
  await enter(label('webcam_y'), '25');
  await enter(label('webcam_width'), '90');
  await enter(label('webcam_height'), '80');
  expect(editor.placement).toMatchObject({ width: 0.9, height: 0.8 });
  expect(editor.placement!.x).toBeCloseTo(0.1);
  expect(editor.placement!.y).toBeCloseTo(0.2);
  await choose(label('webcamPlacement'), 'videoEditor.sidebar.cameraLayoutCustom');
  click('webcamAddPosition');
  expect(editor.addPosition).toHaveBeenCalledOnce();
  await choose('videoEditor.sidebar.cameraShape', 'videoEditor.sidebar.cameraShapeEllipse');
  expect(field('videoEditor.sidebar.cameraRoundness')).toBeNull();
  await choose('videoEditor.sidebar.cameraShape', label('webcamCircle'));
  expect(field('videoEditor.sidebar.cameraRoundness')).toBeNull();
  section('webcam-layout');
  expect(field(label('webcam_height'))).toBeNull();
  await enter(label('webcamDiameter'), '30');
  expect(editor.placement!.width).toBe(0.3);
  await enter(label('webcamShadow'), '60');
  expect(editor.camera?.shadow).toEqual({ intensity: 60, color: '#000000ff' });
  await choose('videoEditor.sidebar.cameraShape', 'videoEditor.sidebar.cameraShapeSoft');
  await enter('videoEditor.sidebar.cameraRoundness', '35');
  await choose('videoEditor.sidebar.cameraShape', 'videoEditor.sidebar.cameraShapeRounded');
  section('webcam-appearance');
  const mirrorOption = (state: 'off' | 'on') =>
    [...host.querySelectorAll<HTMLElement>('[role="radiogroup"]')]
      .find(
        (g) =>
          host.querySelector(`[id="${g.getAttribute('aria-labelledby') ?? ''}"]`)?.textContent ===
          label('webcamMirror')
      )!
      .querySelector<HTMLButtonElement>(
        `[role="radio"][aria-label="shared.ui.stateChoice.${state}"]`
      )!;
  expect(mirrorOption('off').getAttribute('aria-checked')).toBe('true');
  act(() => mirrorOption('on').click());
  await enter('videoEditor.sidebar.cameraCropZoom', '2');
  await enter(label('webcamCropX'), '25');
  await enter(label('webcamCropY'), '-30');
  await enter(label('webcamOffset'), '-1.25');
  expect(editor.camera).toMatchObject({
    mirrored: true,
    offsetSeconds: -1.25,
    appearance: { shape: 'rounded', roundness: 35, zoom: 2, panX: 0.25, panY: -0.3 },
  });
  section('webcam-appearance');
  expect(mirrorOption('on').getAttribute('aria-checked')).toBe('true');
  act(() => mirrorOption('off').click());
  click('webcamHideRange');
  expect(editor.hide).toHaveBeenCalledWith({ start: 4, end: 6 });
  click('webcamDisable');
  expect(editor.remove).toHaveBeenCalledOnce();
});

it('selects a split pane and restores docked placement without rewriting its authored rectangle', async () => {
  render = () => root.render(<ReviewWebcamInspector editor={editor} />);
  act(render);
  expect(field(label('webcamPosition'))).toBeNull();
  const dock = editor.placement;
  await choose(label('webcamSplit'), label('webcamSplit_left'));
  expect(editor.setSplit).toHaveBeenCalledWith('left');
  expect(
    field(label('webcamSplit')).compareDocumentPosition(field(label('webcamScreenBehavior'))) &
      Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy();
  expect(field(label('webcamPlacement'))).toBeNull();
  act(() => host.querySelector<HTMLButtonElement>('[title="1/4"]')!.click());
  expect(editor.setSplitRatio).toHaveBeenCalledWith('1/4');
  await choose(label('webcamSplit'), label('webcamSplit_docked'));
  expect(editor.setSplit).toHaveBeenCalledWith(null);
  expect(editor.placement).toEqual(dock);
  expect(field(label('webcamPlacement'))).not.toBeNull();
});

it('edits an authored position and respects neighboring time bounds and transition visibility', async () => {
  editor.camera!.positions = [
    {
      id: 'first',
      time: 2,
      placement: editor.placement!,
      transition: { type: 'none', duration: 0.5 },
    },
    {
      id: 'second',
      time: 8,
      placement: editor.placement!,
      transition: { type: 'ease-in-out', duration: 1 },
    },
  ];
  editor.selection = { kind: 'webcam-position', id: 'first' };
  editor.selectedPosition = editor.camera!.positions[0];
  render = () => root.render(<ReviewWebcamInspector editor={editor} />);
  act(render);
  section('webcam-timing');
  const offset = field(label('webcamOffset')).closest('[role="group"]')!;
  expect(offset.getAttribute('aria-label')).toBe(label('webcamOffsetHint'));
  expect(offset.getAttribute('title')).toBe(label('webcamOffsetHint'));
  expect(field(label('webcamPositionTime'))).not.toBeNull();
  expect(field(label('webcamTransitionDuration'))).toBeNull();
  await choose(label('webcamTransition'), label('webcamSmooth'));
  await enter(label('webcamTransitionDuration'), '2');
  await enter(label('webcamPositionTime'), '9');
  expect(editor.selectedPosition).toMatchObject({ time: 7.999, transition: { duration: 2 } });
  expect(editor.camera!.positions[1]!.time).toBe(8);
  await choose(label('webcamTransition'), 'videoEditor.sidebar.cameraTransitionShrink');
  expect(editor.setPositionTransition).toHaveBeenLastCalledWith('first', {
    type: 'shrink',
    duration: 2,
  });
  expect(field(label('webcamTransitionDuration'))).not.toBeNull();
  await choose(label('webcamPosition'), '2 · 0:08.000');
  expect(editor.navigate).toHaveBeenLastCalledWith('second');
  await choose(label('webcamPosition'), label('webcamBasePosition'));
  expect(editor.navigate).toHaveBeenLastCalledWith(null);
  await choose(label('webcamTransition'), label('webcamInstant'));
  expect(editor.setPositionTransition).toHaveBeenLastCalledWith('first', {
    type: 'none',
    duration: 2,
  });
  expect(field(label('webcamTransitionDuration'))).toBeNull();
  expect(isWebcamTransitionType('none')).toBe(true);
  expect(isWebcamTransitionType('ease-in-out')).toBe(true);
  expect(isWebcamTransitionType('shrink')).toBe(true);
  expect(isWebcamTransitionType('linear')).toBe(false);
  expect(isWebcamTransitionType('')).toBe(false);
  expect(field(label('webcamHideRange')).disabled).toBe(true);
  expect(field(label('webcamHideRange')).title).toBe(label('webcamSelectRange'));
  click('removeEdit');
  expect(editor.remove).toHaveBeenCalledOnce();
});

it.each(['sections', 'all'] as const)(
  'explains hide conflicts and restores the hidden interval without extra controls in %s',
  (value) => {
    editor.canHide = vi.fn(() => false);
    render = () =>
      root.render(
        <ReviewInspectorPresentation value={value}>
          <ReviewWebcamInspector editor={editor} range={{ start: 3, end: 5 }} />
        </ReviewInspectorPresentation>
      );
    act(render);
    expect(field(label('webcamHideRange')).disabled).toBe(true);
    expect(field(label('webcamHideRange')).title).toBe(label('webcamHideConflict'));
    editor.hidden = { id: 'hidden', start: 3, end: 5 };
    editor.selection = { kind: 'webcam-hidden', id: 'hidden' };
    editor.candidate = null;
    act(render);
    expect(field(label('webcamPlacement'))).toBeNull();
    expect(field(label('rangeStart'))).toBeNull();
    expect(field(label('rangeEnd'))).toBeNull();
    expect(field(label('webcamHideRange'))).toBeNull();
    expect(host.querySelector('[role="tablist"]')).toBeNull();
    expect(host.querySelector('[data-ui="gallery.videoReview.disclosure"]')).toBeNull();
    expect(host.querySelector('[data-ui="gallery.videoReview.interval"]')).not.toBeNull();
    expect(host.querySelector('[role="status"]')?.textContent).toBe(label('webcamHidden'));
    expect(field(label('sequenceShowVideo')).dataset['selectionAction']).toBe('delete');
    click('sequenceShowVideo');
    expect(editor.remove).toHaveBeenCalledOnce();
    expect(editor.hide).not.toHaveBeenCalled();
    editor.camera = undefined;
    act(render);
    expect(host.textContent).toBe('');
  }
);

it('omits the no-op remove action at track root while preserving available track actions', () => {
  editor.selection = { kind: 'none' };
  render = () =>
    root.render(
      <ReviewWebcamInspector
        editor={editor}
        range={{ start: 4, end: 6 }}
        renderSections={(sections) => (
          <>
            {sections.map((item) => (
              <div key={item.id} data-section={item.id}>
                {item.content}
              </div>
            ))}
          </>
        )}
      />
    );
  act(render);
  expect(field(label('webcamPosition'))).not.toBeNull();
  expect(field(label('removeEdit'))).toBeNull();
  expect(field(label('webcamDisable'))).toBeNull();
  click('webcamAddPosition');
  expect(editor.addPosition).toHaveBeenCalledOnce();
  click('webcamHideRange');
  expect(editor.hide).toHaveBeenCalledWith({ start: 4, end: 6 });
});

it('renders webcam crop once in layout without duplicating it in appearance or all-sections mode', () => {
  render = () => root.render(<ReviewWebcamInspector editor={editor} />);
  act(render);
  section('webcam-layout');
  expect(
    host.querySelectorAll('input[aria-label="videoEditor.sidebar.cameraCropZoom"]')
  ).toHaveLength(1);
  section('webcam-appearance');
  expect(
    host.querySelectorAll('input[aria-label="videoEditor.sidebar.cameraCropZoom"]')
  ).toHaveLength(0);
  expect(host.querySelectorAll(`input[aria-label="${label('webcamCropX')}"]`)).toHaveLength(0);
  expect(host.querySelectorAll(`input[aria-label="${label('webcamCropY')}"]`)).toHaveLength(0);
  act(() =>
    root.render(
      <ReviewInspectorPresentation value="all">
        <ReviewWebcamInspector editor={editor} />
      </ReviewInspectorPresentation>
    )
  );
  const columns = host.querySelectorAll(
    '[data-presentation="all"] > .review-inspector-section-column'
  );
  expect(columns).toHaveLength(2);
  expect(columns[0]!.querySelector('[data-section="webcam-layout"]')).not.toBeNull();
  expect(columns[1]!.querySelector('[data-section="webcam-appearance"]')).not.toBeNull();
  expect(columns[1]!.querySelector('[data-section="webcam-timing"]')).not.toBeNull();
  expect(
    host.querySelector(
      '[data-section="webcam-layout"] input[aria-label="videoEditor.sidebar.cameraCropZoom"]'
    )
  ).not.toBeNull();
  expect(
    host.querySelector(
      '[data-section="webcam-appearance"] input[aria-label="videoEditor.sidebar.cameraCropZoom"]'
    )
  ).toBeNull();
  expect(
    host.querySelectorAll('input[aria-label="videoEditor.sidebar.cameraCropZoom"]')
  ).toHaveLength(1);
  expect(host.querySelectorAll(`input[aria-label="${label('webcamCropX')}"]`)).toHaveLength(1);
  expect(host.querySelectorAll(`input[aria-label="${label('webcamCropY')}"]`)).toHaveLength(1);
});

it('keeps camera markers on the source axis and does not create hide intervals through lane drags', () => {
  editor.camera!.hiddenRanges = [{ id: 'hidden', start: 2, end: 3 }];
  editor.camera!.positions = [
    {
      id: 'position',
      time: 6,
      placement: editor.placement!,
      transition: { type: 'none', duration: 0 },
    },
  ];
  render = () =>
    root.render(<ReviewWebcamTrack editor={editor} projection={createTrackProjection(12, [])} />);
  act(render);
  const track = host.querySelector<HTMLDivElement>('[data-ui="gallery.videoReview.webcamTrack"]')!;
  expect(track.style.height).toBe('36px');
  expect(field(label('webcamSettings'))).toBeNull();
  pointer(track, 'pointerdown', 100);
  pointer(track, 'pointerup', 100);
  expect(editor.select).not.toHaveBeenCalled();
  expect(editor.hide).not.toHaveBeenCalled();
  const markers = [
    track.querySelector<HTMLButtonElement>('[title="gallery.videoReview.webcamHidden"]')!,
    track.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.webcamPosition"]')!,
  ];
  act(() => markers[0]!.click());
  expect(editor.select).toHaveBeenLastCalledWith(
    { kind: 'webcam-hidden', id: 'hidden' },
    undefined
  );
  pointer(markers[1]!, 'pointerdown', 600);
  pointer(markers[1]!, 'pointerup', 600);
  expect(editor.select).toHaveBeenLastCalledWith(
    { kind: 'webcam-position', id: 'position' },
    undefined
  );
  expect(editor.navigate).not.toHaveBeenCalled();
  act(() => markers[1]!.click());
  expect(editor.navigate).toHaveBeenCalledWith('position');
  pointer(markers[1]!, 'pointerdown', 600);
  pointer(track, 'pointerup', 800);
  expect(editor.hide).not.toHaveBeenCalled();
  pointer(track, 'pointerdown', 400);
  pointer(track, 'pointermove', 700);
  pointer(track, 'pointerup', 700);
  expect(editor.hide).not.toHaveBeenCalled();
  pointer(track, 'pointerdown', 500);
  pointer(track, 'pointerup', 500);
  expect(editor.hide).not.toHaveBeenCalled();
  expect(host.querySelector('[aria-label="gallery.videoReview.compactTrackHeight"]')).toBeNull();
  act(() =>
    root.render(
      <ReviewWebcamTrack compact editor={editor} projection={createTrackProjection(12, [])} />
    )
  );
  expect(track.style.height).toBe('28px');
  editor.selection = { kind: 'webcam-position', id: 'position' };
  act(render);
  editor.selection = { kind: 'webcam-hidden', id: 'hidden' };
  act(render);
  editor.camera!.enabled = false;
  act(render);
  expect(host.querySelector('[data-ui="gallery.videoReview.webcamTrack"]')).not.toBeNull();
  expect(field(label('webcamApply')).getAttribute('aria-pressed')).toBe('false');
  click('webcamApply');
  expect(editor.toggle).toHaveBeenCalledOnce();
});

it('cancels camera range drags on Escape, pointer cancellation and blur without committing', () => {
  render = () =>
    root.render(<ReviewWebcamTrack editor={editor} projection={createTrackProjection(12, [])} />);
  act(render);
  const track = host.querySelector<HTMLDivElement>('[data-ui="gallery.videoReview.webcamTrack"]')!;
  editor.canHide = vi.fn(() => false);
  pointer(track, 'pointerdown', 200, 2);
  pointer(track, 'pointermove', 500);
  pointer(track, 'pointerup', 500);
  for (const cancel of ['pointercancel', 'blur', 'Escape']) {
    pointer(track, 'pointerdown', 200);
    pointer(track, 'pointermove', 500);
    if (cancel === 'Escape')
      act(() =>
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      );
    else if (cancel === 'blur') act(() => window.dispatchEvent(new Event('blur')));
    else pointer(track, cancel);
    pointer(track, 'pointerup', 500);
  }
  expect(editor.hide).not.toHaveBeenCalled();
});

it('binds preview resource recovery and canvas edits while hiding controls during export', () => {
  let nextFrame = 0;
  const frames = new Map<number, FrameRequestCallback>();
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.set(++nextFrame, callback);
    return nextFrame;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
    frames.delete(id);
  });
  const flushFrame = () =>
    act(() => {
      const callbacks = [...frames.values()];
      frames.clear();
      callbacks.forEach((callback) => callback(0));
    });

  const dispose = vi.fn();
  vi.mocked(mountReviewWebcamPreview).mockReset().mockReturnValue(dispose);
  const main = { current: document.createElement('video') };
  const ready = vi.fn();
  let disabled = false;
  editor.selection = { kind: 'none' };
  render = () =>
    root.render(
      <ReviewWebcamOverlay
        main={main}
        output={source}
        binding={{ settings: editor.camera!, editor, disabled, onResourceReady: ready }}
      />
    );
  act(render);
  expect(host.querySelector('[role="status"]')).not.toBeNull();
  const args = () => vi.mocked(mountReviewWebcamPreview).mock.calls.at(-1)!;
  act(() => {
    args()[3].loaded(12);
    args()[3].ready(true);
  });
  expect(ready).toHaveBeenCalledOnce();
  expect(host.querySelector('[role="status"]')).toBeNull();
  const group = field(label('webcamSettings'));
  act(() => group.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
  expect(editor.selectVisible).toHaveBeenCalledOnce();
  expect(editor.place).toHaveBeenCalledOnce();
  editor.selection = { kind: 'webcam' };
  act(render);
  expect(args()[2]().placement).toEqual(editor.placement);
  pointer(field(label('webcamSettings')), 'pointerdown', 900);
  pointer(host.querySelector('[data-ui="gallery.videoReview.focusArea"]')!, 'pointermove', 800);
  flushFrame();
  expect(args()[2]().placement!.x).toBeLessThan(editor.placement!.x);
  pointer(host.querySelector('[data-ui="gallery.videoReview.focusArea"]')!, 'pointerup', 800);
  expect(editor.place).toHaveBeenCalledTimes(2);
  disabled = true;
  act(render);
  expect(field(label('webcamSettings'))).toBeNull();
  expect(args()[2]().placement).toBeUndefined();
  expect(host.querySelector('canvas')).not.toBeNull();
  act(() => args()[3].failed());
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  click('retry');
  expect(editor.retry).toHaveBeenCalledOnce();
  editor.resourceAttempt++;
  act(render);
  expect(dispose).toHaveBeenCalledOnce();
  expect(mountReviewWebcamPreview).toHaveBeenCalledTimes(2);
  expect(host.querySelector('[role="status"]')).not.toBeNull();
  act(() => {
    args()[3].loaded(12);
    args()[3].ready(false);
  });
  expect(field(label('webcamSettings'))).toBeNull();
  editor.resourceAttempt++;
  act(render);
  expect(mountReviewWebcamPreview).toHaveBeenCalledTimes(3);
  act(() => root.render(null));
  expect(dispose).toHaveBeenCalledTimes(3);
});

it('does not acquire camera resources before the main media element exists', () => {
  vi.mocked(mountReviewWebcamPreview).mockClear();
  act(() =>
    root.render(
      <ReviewWebcamOverlay
        main={{ current: null }}
        output={source}
        binding={{ settings: editor.camera!, editor, disabled: false }}
      />
    )
  );
  expect(mountReviewWebcamPreview).not.toHaveBeenCalled();
});

it('drags position markers once, cancels with Escape, and offers keyboard nudges', () => {
  editor.camera!.positions = [2, 8].map((time, index) => ({
    id: `p${index}`,
    time,
    placement: editor.camera!.placement,
    transition: { type: 'none', duration: 0 },
  }));
  render = () =>
    root.render(<ReviewWebcamTrack editor={editor} projection={createTrackProjection(12, [])} />);
  act(render);
  let now = 1000;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
  try {
    const marker = host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.webcamPosition"]'
    )!;
    pointer(marker, 'pointerdown', 200);
    now += REVIEW_TIMELINE_DRAG_HOLD_MS;
    pointer(marker, 'pointermove', 400);
    expect(editor.movePosition).not.toHaveBeenCalled();
    pointer(marker, 'pointerup', 400);
    expect(editor.movePosition).toHaveBeenCalledExactlyOnceWith('p0', 4);
    vi.mocked(editor.movePosition).mockClear();
    pointer(marker, 'pointerdown', 400);
    now += REVIEW_TIMELINE_DRAG_HOLD_MS;
    pointer(marker, 'pointermove', 700);
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    pointer(marker, 'pointerup', 700);
    expect(editor.movePosition).not.toHaveBeenCalled();
    act(() =>
      marker.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    );
    expect(editor.movePosition).toHaveBeenCalledExactlyOnceWith('p0', 4.1);
  } finally {
    clock.mockRestore();
  }
});

it('shows separate covered camera points and commits a move in display coordinates', () => {
  const camera = editor.camera!;
  editor.authoredPositions = [3, 4].map((time) => ({
    id: `covered-${time}`,
    time,
    pointAnchor: { sourceTime: time },
    placement: camera.placement,
    transition: { type: 'none', duration: 0 },
  }));
  editor.authoredPositionDuration = 12;
  const projection = createTrackProjection(12, [
    { id: 'cut', kind: 'cut', start: 2, end: 5, requestedStart: 2, requestedEnd: 5 },
  ]);
  act(() => root.render(<ReviewWebcamTrack editor={editor} projection={projection} />));
  const markers = Array.from(
    host.querySelectorAll<HTMLElement>('[data-ui="gallery.videoReview.webcamPosition"]')
  );
  expect(markers.map((marker) => marker.dataset['reviewSnapStart'])).toEqual(['3', '4']);
  let now = 1000;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
  try {
    const first = markers[0]!;
    pointer(first, 'pointerdown', 300);
    now += REVIEW_TIMELINE_DRAG_HOLD_MS;
    pointer(first, 'pointermove', 340);
    const probe = document.createElement('div');
    probe.style.left = `${(3.4 / 12) * 100}%`;
    expect(first.style.left).toBe(probe.style.left);
    vi.mocked(editor.movePosition).mockImplementation(() => null);
    pointer(first, 'pointerup', 350);
    expect(editor.movePosition).toHaveBeenCalledExactlyOnceWith('covered-3', 3.5);
  } finally {
    clock.mockRestore();
  }
});

it('shows a covered hide interval and sends its resized edge without collapsing it into Cut', () => {
  editor.authoredHiddenRanges = [{ id: 'covered-range', start: 2.5, end: 4 }];
  vi.mocked(editor.canResizeHidden).mockReturnValue(true);
  vi.mocked(editor.resizeHidden).mockImplementation(() => undefined);
  const projection = createTrackProjection(12, [
    { id: 'cut', kind: 'cut', start: 2, end: 5, requestedStart: 2, requestedEnd: 5 },
  ]);
  act(() => root.render(<ReviewWebcamTrack editor={editor} projection={projection} />));
  const handle = hiddenHandle('end', 'covered-range');
  pointer(handle, 'pointerdown', 400);
  pointer(handle, 'pointermove', 416);
  pointer(handle, 'pointerup', 425);
  expect(editor.resizeHidden).toHaveBeenCalledExactlyOnceWith('covered-range', {
    start: 2.5,
    end: 4.25,
  });
});

it('keeps original source-camera markers and resize requests on the source clock under Cut', () => {
  const camera = editor.camera!;
  camera.positions = [
    {
      id: 'source-point',
      time: 3,
      placement: camera.placement,
      transition: { type: 'none', duration: 0 },
    },
  ];
  camera.hiddenRanges = [{ id: 'source-hide', start: 2.5, end: 4 }];
  const projection = createTrackProjection(12, [
    { id: 'cut', kind: 'cut', start: 2, end: 5, requestedStart: 2, requestedEnd: 5 },
  ]);
  act(() => root.render(<ReviewWebcamTrack editor={editor} projection={projection} />));
  const marker = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.webcamPosition"]')!;
  expect(marker.dataset['reviewSnapStart']).toBe('3');
  const handle = hiddenHandle('end', 'source-hide');
  vi.mocked(editor.resizeHidden).mockImplementation(() => undefined);
  pointer(handle, 'pointerdown', 400);
  pointer(handle, 'pointermove', 420);
  pointer(handle, 'pointerup', 425);
  expect(editor.resizeHidden).toHaveBeenCalledExactlyOnceWith('source-hide', {
    start: 2.5,
    end: 4.25,
  });
});

it.each(['shrink', 'shift', 'overlay'] as const)(
  'does not place dormant dock handles over the %s camera panel',
  (screenBehavior) => {
    editor.camera!.split = 'left';
    editor.camera!.screenBehavior = screenBehavior;
    const props = {
      main: { current: document.createElement('video') },
      output: source,
      binding: { settings: editor.camera!, editor, disabled: false },
      manual: { phase: 'ready' as const, duration: 12, ready: true, onPreviewPlacement: vi.fn() },
    };
    act(() => root.render(<ReviewWebcamOverlay {...props} />));
    expect(host.querySelector('[data-ui="gallery.videoReview.focusArea"]')).toBeNull();
    delete editor.camera!.split;
    act(() => root.render(<ReviewWebcamOverlay {...props} />));
    expect(host.querySelector('[data-ui="gallery.videoReview.focusArea"]')).not.toBeNull();
  }
);

it('retains shadow angle across inspector modes and normalizes a full turn', async () => {
  render = () =>
    root.render(<ReviewWebcamInspector editor={editor} range={{ start: 4, end: 6 }} />);
  act(render);
  reveal(`[aria-label="${label('webcamShadow')}"]`);
  expect(host.querySelector(`[title="${label('webcamShadowDirection_angle')}"]`)).toBeNull();
  await enter(label('webcamShadow'), '60');
  await choose(label('webcamShadowDirection'), label('webcamShadowDirection_angle'));
  const angleRange = field(label('webcamShadowAngle range'));
  expect(angleRange.type).toBe('range');
  act(() => {
    angleRange.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    angleRange.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight', bubbles: true }));
  });
  expect(editor.camera?.shadowDirection).toEqual({ mode: 'angle', angle: 1 });
  await enter(label('webcamShadowAngle'), '225');
  for (const mode of ['center', 'nearest-edge', 'classic']) {
    await choose(label('webcamShadowDirection'), label(`webcamShadowDirection_${mode}`));
    expect(editor.camera?.shadowDirection).toEqual({ mode, angle: 225 });
    expect(field(label('webcamShadowAngle'))).toBeNull();
  }
  await choose(label('webcamShadowDirection'), label('webcamShadowDirection_angle'));
  expect(field(label('webcamShadowAngle')).value).toBe('225');
  await enter(label('webcamShadowAngle'), '360');
  expect(editor.camera?.shadowDirection).toEqual({ mode: 'angle', angle: 0 });
});

function hiddenHandle(edge: 'start' | 'end', id = 'hidden') {
  return host.querySelector<HTMLButtonElement>(
    `[data-webcam-hidden-id="${id}"][data-edge="${edge}"]`
  )!;
}
function renderHidden(admit: (action: () => void) => void = (action) => action()) {
  editor.camera!.hiddenRanges = [
    { id: 'before', start: 0, end: 1 },
    { id: 'hidden', start: 2, end: 4 },
    { id: 'after', start: 5, end: 6 },
  ];
  render = () =>
    root.render(
      <ReviewWebcamTrack
        editor={editor}
        projection={createTrackProjection(12, [])}
        beforeAction={admit}
      />
    );
  act(render);
}
it.each([false, true])(
  'previews hidden resizing and commits one target ID only on release (selected=%s)',
  (selected) => {
    if (selected) editor.selection = { kind: 'webcam-hidden', id: 'hidden' };
    renderHidden();
    const handle = hiddenHandle('start');
    const marker = handle.parentElement!;
    pointer(handle, 'pointerdown', 200);
    pointer(handle, 'pointermove', 150);
    expect(editor.resizeHidden).not.toHaveBeenCalled();
    expect(marker.style.left).toBe('12.5%');
    expect(editor.hide).not.toHaveBeenCalled();
    pointer(handle, 'pointerup', 150);
    expect(editor.resizeHidden).toHaveBeenCalledExactlyOnceWith('hidden', { start: 1.5, end: 4 });
    expect(editor.select).not.toHaveBeenCalled();
    expect(editor.duration).toBe(12);
  }
);
it('commits the released hidden edge position even without a final move event', () => {
  renderHidden();
  const handle = hiddenHandle('end');
  pointer(handle, 'pointerdown', 400);
  pointer(handle, 'pointermove', 450);
  pointer(handle, 'pointerup', 480);
  expect(editor.resizeHidden).toHaveBeenCalledExactlyOnceWith('hidden', { start: 2, end: 4.8 });
});
it.each(['escape', 'cancel', 'blur', 'lost', 'disabled', 'unmount', 'deleted', 'lane'])(
  'cancels the hidden edge gesture on %s without a mutation',
  (reason) => {
    renderHidden();
    const handle = hiddenHandle('end');
    pointer(handle, 'pointerdown', 400);
    pointer(handle, 'pointermove', 450);
    if (reason === 'escape')
      act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    if (reason === 'cancel') pointer(handle, 'pointercancel', 450);
    if (reason === 'lost') pointer(handle, 'lostpointercapture', 450);
    if (reason === 'blur') act(() => window.dispatchEvent(new Event('blur')));
    if (reason === 'disabled') {
      editor.camera!.enabled = false;
      act(render);
    }
    if (reason === 'unmount') act(() => root.render(null));
    if (reason === 'deleted') {
      editor.camera!.hiddenRanges = [];
      act(render);
    }
    if (reason === 'lane') act(() => cancelReviewTimelineGestures());
    pointer(handle, 'pointerup', 450);
    expect(editor.resizeHidden).not.toHaveBeenCalled();
  }
);
it('bounds keyboard edges by neighbors and minimum span, and cancels a delayed admission on unmount', () => {
  renderHidden();
  act(() =>
    hiddenHandle('start').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })
    )
  );
  expect(editor.resizeHidden).toHaveBeenLastCalledWith('hidden', { start: 2 - 1 / 30, end: 4 });
  act(() =>
    hiddenHandle('end').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true })
    )
  );
  expect(editor.resizeHidden).toHaveBeenLastCalledWith('hidden', { start: 2 - 1 / 30, end: 5 });
  vi.mocked(editor.resizeHidden).mockClear();
  pointer(hiddenHandle('start'), 'pointerdown', 200);
  pointer(hiddenHandle('start'), 'pointermove', -400);
  pointer(hiddenHandle('start'), 'pointerup', -400);
  expect(editor.resizeHidden).toHaveBeenLastCalledWith('hidden', { start: 1, end: 5 });
  pointer(hiddenHandle('start'), 'pointerdown', 100);
  pointer(hiddenHandle('start'), 'pointermove', 800);
  pointer(hiddenHandle('start'), 'pointerup', 800);
  const next = vi.mocked(editor.resizeHidden).mock.calls.at(-1)![1];
  expect(next.end - next.start).toBeGreaterThanOrEqual(0.001);
  let admit!: () => void;
  renderHidden((action) => {
    admit = action;
  });
  vi.mocked(editor.resizeHidden).mockClear();
  const handle = hiddenHandle('end');
  pointer(handle, 'pointerdown', 400);
  pointer(handle, 'pointermove', 450);
  pointer(handle, 'pointerup', 450);
  act(() => root.render(null));
  act(() => admit());
  expect(editor.resizeHidden).not.toHaveBeenCalled();
});

it('admits only the latest hidden resize when an earlier released gesture is still waiting', () => {
  const admissions: (() => void)[] = [];
  renderHidden((action) => admissions.push(action));
  const handle = hiddenHandle('end');
  pointer(handle, 'pointerdown', 400);
  pointer(handle, 'pointermove', 450);
  pointer(handle, 'pointerup', 450);
  pointer(handle, 'pointerdown', 400);
  pointer(handle, 'pointermove', 480);
  pointer(handle, 'pointerup', 480);
  act(() => admissions[0]!());
  expect(editor.resizeHidden).not.toHaveBeenCalled();
  act(() => admissions[1]!());
  expect(editor.resizeHidden).toHaveBeenCalledExactlyOnceWith('hidden', { start: 2, end: 4.8 });
});
it('cancels delayed keyboard resize before a deleted identity is restored after marker unmount', () => {
  let admit!: () => void;
  renderHidden((action) => {
    admit = action;
  });
  act(() =>
    hiddenHandle('end').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })
    )
  );
  expect(editor.resizeHidden).not.toHaveBeenCalled();
  editor.camera!.hiddenRanges = [];
  act(render);
  editor.camera!.hiddenRanges = [{ id: 'hidden', start: 8, end: 10 }];
  act(render);
  act(() => admit());
  expect(editor.resizeHidden).not.toHaveBeenCalled();
  expect(editor.camera!.hiddenRanges).toEqual([{ id: 'hidden', start: 8, end: 10 }]);
});

it('retries the same source range after disabled resize input is refused', () => {
  renderHidden();
  vi.mocked(editor.canResizeHidden).mockReturnValue(false);
  act(render);
  const handle = hiddenHandle('start');
  expect(handle.disabled).toBe(true);
  pointer(handle, 'pointerdown', 200);
  pointer(handle, 'pointermove', 300);
  pointer(handle, 'pointerup', 300);
  act(() =>
    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  );
  expect(editor.resizeHidden).not.toHaveBeenCalled();
  expect(editor.camera!.hiddenRanges[1]).toEqual({ id: 'hidden', start: 2, end: 4 });
  vi.mocked(editor.canResizeHidden).mockReturnValue(true);
  act(render);
  expect(hiddenHandle('start').disabled).toBe(false);
  pointer(hiddenHandle('start'), 'pointerdown', 200);
  pointer(hiddenHandle('start'), 'pointermove', 300);
  pointer(hiddenHandle('start'), 'pointerup', 300);
  expect(editor.resizeHidden).toHaveBeenCalledExactlyOnceWith('hidden', { start: 3, end: 4 });
  expect(editor.camera!.hiddenRanges[1]).toEqual({ id: 'hidden', start: 3, end: 4 });
  expect(editor.duration).toBe(12);
});

it('does not commit a webcam hidden edge resize on a pointerup-only shift without pointermove', () => {
  renderHidden();
  const handle = hiddenHandle('start');
  pointer(handle, 'pointerdown', 200);
  pointer(handle, 'pointerup', 198);
  expect(editor.resizeHidden).not.toHaveBeenCalled();
  expect(editor.camera!.hiddenRanges[1]).toEqual({ id: 'hidden', start: 2, end: 4 });
});

it('uses immediate 4px for webcam hidden edge resize and hold + 6px for webcam position marker drag', () => {
  let now = 1000;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
  try {
    renderHidden();
    const handle = hiddenHandle('start');
    const marker = handle.parentElement!;
    expect(marker.getAttribute('data-review-draggable')).toBeNull();
    pointer(handle, 'pointerdown', 200);
    pointer(handle, 'pointermove', 197);
    expect(marker.getAttribute('data-review-dragging')).toBeNull();
    pointer(handle, 'pointerup', 197);
    expect(editor.resizeHidden).not.toHaveBeenCalled();

    pointer(handle, 'pointerdown', 200);
    pointer(handle, 'pointermove', 196);
    expect(marker.getAttribute('data-review-dragging')).toBe('true');
    pointer(handle, 'pointerup', 196);
    expect(editor.resizeHidden).toHaveBeenCalledExactlyOnceWith('hidden', { start: 1.96, end: 4 });

    editor.camera!.positions = [
      {
        id: 'p0',
        time: 2,
        placement: editor.camera!.placement,
        transition: { type: 'none', duration: 0 },
      },
    ];
    render = () =>
      root.render(<ReviewWebcamTrack editor={editor} projection={createTrackProjection(12, [])} />);
    act(render);
    const posMarker = host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.webcamPosition"]'
    )!;
    expect(posMarker.dataset['reviewDraggable']).toBe('true');

    // Quick >6px swipe before hold expires stays selection.
    pointer(posMarker, 'pointerdown', 200);
    now += 40;
    pointer(posMarker, 'pointermove', 160);
    pointer(posMarker, 'pointerup', 160);
    expect(editor.movePosition).not.toHaveBeenCalled();
    expect(editor.select).toHaveBeenCalledWith({ kind: 'webcam-position', id: 'p0' }, undefined);

    // Held <6px stays selection.
    vi.mocked(editor.select).mockClear();
    pointer(posMarker, 'pointerdown', 200);
    now += REVIEW_TIMELINE_DRAG_HOLD_MS;
    pointer(posMarker, 'pointermove', 195);
    pointer(posMarker, 'pointerup', 195);
    expect(editor.movePosition).not.toHaveBeenCalled();
    expect(editor.select).toHaveBeenCalledWith({ kind: 'webcam-position', id: 'p0' }, undefined);

    // Held >=6px moves position cleanly.
    pointer(posMarker, 'pointerdown', 200);
    now += REVIEW_TIMELINE_DRAG_HOLD_MS;
    pointer(posMarker, 'pointermove', 194);
    expect(posMarker.style.cursor).toBe('grabbing');
    pointer(posMarker, 'pointerup', 194);
    expect(posMarker.style.cursor).not.toBe('grabbing');
    expect(editor.movePosition).toHaveBeenCalledTimes(1);
  } finally {
    clock.mockRestore();
  }
});

it('snaps webcam hidden edge in display domain under freeze, clears highlight on clamp/Alt/toggle/Escape', () => {
  const projection = createTrackProjection(12, [
    {
      id: 'hold',
      kind: 'freeze',
      start: 2,
      end: 2,
      requestedStart: 2,
      requestedEnd: 2,
      duration: 2,
      frameTime: 1.98,
      frameDuration: 0.04,
    },
  ]);
  editor.camera!.hiddenRanges = [
    { id: 'hidden', start: 3, end: 4 },
    { id: 'neighbor', start: 7, end: 8 },
  ];
  vi.mocked(editor.canResizeHidden).mockReturnValue(true);
  vi.mocked(editor.resizeHidden).mockImplementation(() => undefined);
  let magnetEnabled = true;
  const mount = () =>
    act(() =>
      root.render(
        <ReviewTimelineMagnets display={projection.display} enabled={magnetEnabled}>
          <div data-ui="gallery.videoReview.timePlane">
            {/* Source 5 maps to display 7 under the 2s freeze at t=2; source 8 maps to display 10 (past neighbor at display 9). */}
            <div data-target-valid data-review-snap-start="5" data-review-snap-end="6" />
            <div data-target-clamped data-review-snap-start="8" data-review-snap-end="9" />
            <ReviewWebcamTrack editor={editor} projection={projection} />
          </div>
        </ReviewTimelineMagnets>
      )
    );
  mount();
  const width = projection.display.duration * 100; // 1400px (100px/sec)
  const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
  const track = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.webcamTrack"]')!;
  const validTarget = host.querySelector<HTMLElement>('[data-target-valid]')!;
  const clampedTarget = host.querySelector<HTMLElement>('[data-target-clamped]')!;
  const setRect = (node: HTMLElement, rect: DOMRect) => {
    Object.defineProperty(node, 'getBoundingClientRect', {
      value: () => rect,
      configurable: true,
    });
  };
  setRect(plane, new DOMRect(0, 0, width, 40));
  setRect(track, new DOMRect(0, 0, width, 36));
  setRect(validTarget, new DOMRect(700, 0, 100, 24));
  setRect(clampedTarget, new DOMRect(1000, 0, 100, 24));

  const dispatch = (node: Element, type: string, x: number, altKey = false) => {
    const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: 12, altKey });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    act(() => node.dispatchEvent(event));
  };

  vi.useFakeTimers();
  try {
    // Source [3, 4] displays at [5, 6]. A 97px drag ends 3px before display 7 (source 5).
    const handle = hiddenHandle('end', 'hidden');
    dispatch(handle, 'pointerdown', 600);
    dispatch(handle, 'pointermove', 697);
    act(() => vi.advanceTimersByTime(120));
    expect(validTarget.dataset['reviewMagnetEdge']).toBe('start');
    dispatch(handle, 'pointerup', 697);
    expect(editor.resizeHidden).toHaveBeenCalledExactlyOnceWith('hidden', { start: 3, end: 5 });

    // Target past neighbor (display 10 > neighbor start display 9) is rejected by bounds and never highlighted.
    vi.mocked(editor.resizeHidden).mockClear();
    dispatch(handle, 'pointerdown', 600);
    dispatch(handle, 'pointermove', 997);
    act(() => vi.advanceTimersByTime(120));
    expect(clampedTarget.dataset['reviewMagnetEdge']).toBeUndefined();
    expect(validTarget.dataset['reviewMagnetEdge']).toBeUndefined();
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    dispatch(handle, 'pointerup', 997);
    expect(editor.resizeHidden).not.toHaveBeenCalled();

    // Alt bypasses snap and clears highlight.
    dispatch(handle, 'pointerdown', 600);
    dispatch(handle, 'pointermove', 697, true);
    act(() => vi.advanceTimersByTime(120));
    expect(validTarget.dataset['reviewMagnetEdge']).toBeUndefined();
    dispatch(handle, 'pointerup', 697, true);
    expect(editor.resizeHidden).toHaveBeenCalledExactlyOnceWith('hidden', {
      start: 3,
      end: expect.closeTo(4.97, 6),
    });

    // Global toggle off disables snap and highlight without Alt, and Alt temporarily enables them.
    vi.mocked(editor.resizeHidden).mockClear();
    magnetEnabled = false;
    mount();
    dispatch(hiddenHandle('end', 'hidden'), 'pointerdown', 600);
    dispatch(hiddenHandle('end', 'hidden'), 'pointermove', 697);
    act(() => vi.advanceTimersByTime(120));
    expect(validTarget.dataset['reviewMagnetEdge']).toBeUndefined();
    dispatch(hiddenHandle('end', 'hidden'), 'pointerup', 697);
    expect(editor.resizeHidden).toHaveBeenCalledExactlyOnceWith('hidden', {
      start: 3,
      end: expect.closeTo(4.97, 6),
    });

    vi.mocked(editor.resizeHidden).mockClear();
    dispatch(hiddenHandle('end', 'hidden'), 'pointerdown', 600, true);
    dispatch(hiddenHandle('end', 'hidden'), 'pointermove', 697, true);
    expect(validTarget.dataset['reviewMagnetEdge']).toBe('start');
    dispatch(hiddenHandle('end', 'hidden'), 'pointerup', 697, true);
    expect(editor.resizeHidden).toHaveBeenCalledExactlyOnceWith('hidden', { start: 3, end: 5 });
  } finally {
    vi.useRealTimers();
  }
});

it('preserves mounted pointer capture, mismatch rejection, cancel, and commit semantics on webcam markers', () => {
  editor.camera!.hiddenRanges = [{ id: 'hidden', start: 2, end: 4 }];
  editor.camera!.positions = [
    {
      id: 'p0',
      time: 6,
      placement: editor.camera!.placement,
      transition: { type: 'none', duration: 0 },
    },
  ];
  const trackPointerUps = vi.fn();
  render = () =>
    root.render(
      <div onPointerUp={trackPointerUps}>
        <ReviewWebcamTrack editor={editor} projection={createTrackProjection(12, [])} />
      </div>
    );
  act(render);

  const dispatchWithId = (node: Element, type: string, x: number, pointerId: number) => {
    const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: 12 });
    Object.defineProperty(event, 'pointerId', { value: pointerId });
    act(() => {
      node.dispatchEvent(event);
    });
  };

  const installCapture = (node: HTMLElement) => {
    let activePointerId: number | null = null;
    const setPointerCapture = vi.fn((id: number) => {
      activePointerId = id;
    });
    const hasPointerCapture = vi.fn((id: number) => activePointerId === id);
    const releasePointerCapture = vi.fn((id: number) => {
      if (activePointerId !== id) return;
      activePointerId = null;
      // Mirror browsers that emit lostpointercapture synchronously during releasePointerCapture.
      const lost = new MouseEvent('lostpointercapture', { bubbles: true });
      Object.defineProperty(lost, 'pointerId', { value: id });
      node.dispatchEvent(lost);
    });
    Object.assign(node, { setPointerCapture, hasPointerCapture, releasePointerCapture });
    return { setPointerCapture, hasPointerCapture, releasePointerCapture };
  };

  let now = 1000;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
  try {
    // 1. Webcam hidden resize handle: mismatch stops propagation without releasing or committing;
    //    matching pointerup clears drag before release so synchronous lostpointercapture cannot cancel commit.
    const handle = hiddenHandle('end', 'hidden');
    const hiddenMarker = handle.parentElement!;
    const handleCapture = installCapture(handle);

    dispatchWithId(handle, 'pointerdown', 400, 11);
    expect(handleCapture.setPointerCapture).toHaveBeenCalledExactlyOnceWith(11);
    dispatchWithId(handle, 'pointermove', 450, 11);
    expect(hiddenMarker.getAttribute('data-review-dragging')).toBe('true');

    dispatchWithId(handle, 'pointerup', 450, 99);
    expect(trackPointerUps).not.toHaveBeenCalled();
    expect(handleCapture.releasePointerCapture).not.toHaveBeenCalled();
    expect(hiddenMarker.getAttribute('data-review-dragging')).toBe('true');
    expect(editor.resizeHidden).not.toHaveBeenCalled();

    dispatchWithId(handle, 'pointerup', 480, 11);
    expect(trackPointerUps).not.toHaveBeenCalled();
    expect(handleCapture.hasPointerCapture).toHaveBeenCalledWith(11);
    expect(handleCapture.releasePointerCapture).toHaveBeenCalledExactlyOnceWith(11);
    expect(hiddenMarker.getAttribute('data-review-dragging')).toBeNull();
    expect(editor.resizeHidden).toHaveBeenCalledExactlyOnceWith('hidden', { start: 2, end: 4.8 });

    // Hidden cancel path: mismatched pointercancel is ignored; matching pointercancel releases and blocks commit.
    vi.mocked(editor.resizeHidden).mockClear();
    handleCapture.releasePointerCapture.mockClear();
    dispatchWithId(handle, 'pointerdown', 480, 12);
    dispatchWithId(handle, 'pointermove', 520, 12);
    dispatchWithId(handle, 'pointercancel', 520, 99);
    expect(handleCapture.releasePointerCapture).not.toHaveBeenCalled();
    expect(hiddenMarker.getAttribute('data-review-dragging')).toBe('true');
    dispatchWithId(handle, 'pointercancel', 520, 12);
    expect(handleCapture.releasePointerCapture).toHaveBeenCalledExactlyOnceWith(12);
    expect(hiddenMarker.getAttribute('data-review-dragging')).toBeNull();
    dispatchWithId(handle, 'pointerup', 520, 12);
    expect(editor.resizeHidden).not.toHaveBeenCalled();

    // 2. Webcam position marker: mismatch stops propagation without releasing or committing;
    //    matching pointerup clears drag before release so synchronous lostpointercapture cannot cancel move/select.
    const posMarker = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.webcamPosition"]'
    )!;
    const posCapture = installCapture(posMarker);

    dispatchWithId(posMarker, 'pointerdown', 600, 21);
    expect(posCapture.setPointerCapture).toHaveBeenCalledExactlyOnceWith(21);
    now += REVIEW_TIMELINE_DRAG_HOLD_MS;
    dispatchWithId(posMarker, 'pointermove', 700, 21);
    expect(posMarker.getAttribute('data-review-dragging')).toBe('true');

    dispatchWithId(posMarker, 'pointerup', 700, 88);
    expect(trackPointerUps).not.toHaveBeenCalled();
    expect(posCapture.releasePointerCapture).not.toHaveBeenCalled();
    expect(posMarker.getAttribute('data-review-dragging')).toBe('true');
    expect(editor.movePosition).not.toHaveBeenCalled();
    expect(editor.select).not.toHaveBeenCalled();

    dispatchWithId(posMarker, 'pointerup', 700, 21);
    expect(trackPointerUps).not.toHaveBeenCalled();
    expect(posCapture.hasPointerCapture).toHaveBeenCalledWith(21);
    expect(posCapture.releasePointerCapture).toHaveBeenCalledExactlyOnceWith(21);
    expect(posMarker.getAttribute('data-review-dragging')).toBeNull();
    expect(editor.movePosition).toHaveBeenCalledExactlyOnceWith('p0', 7);

    // Position click-without-drag commits select after release even when release emits lostpointercapture.
    vi.mocked(editor.movePosition).mockClear();
    vi.mocked(editor.select).mockClear();
    posCapture.releasePointerCapture.mockClear();
    dispatchWithId(posMarker, 'pointerdown', 700, 22);
    dispatchWithId(posMarker, 'pointerup', 700, 22);
    expect(posCapture.releasePointerCapture).toHaveBeenCalledExactlyOnceWith(22);
    expect(editor.movePosition).not.toHaveBeenCalled();
    expect(editor.select).toHaveBeenCalledExactlyOnceWith(
      { kind: 'webcam-position', id: 'p0' },
      undefined
    );

    // Position cancel releases capture, clears preview, and prevents subsequent pointerup commit.
    vi.mocked(editor.movePosition).mockClear();
    vi.mocked(editor.select).mockClear();
    posCapture.releasePointerCapture.mockClear();
    dispatchWithId(posMarker, 'pointerdown', 700, 23);
    now += REVIEW_TIMELINE_DRAG_HOLD_MS;
    dispatchWithId(posMarker, 'pointermove', 800, 23);
    expect(posMarker.getAttribute('data-review-dragging')).toBe('true');
    dispatchWithId(posMarker, 'pointercancel', 800, 23);
    expect(posCapture.releasePointerCapture).toHaveBeenCalledExactlyOnceWith(23);
    expect(posMarker.getAttribute('data-review-dragging')).toBeNull();
    dispatchWithId(posMarker, 'pointerup', 800, 23);
    expect(editor.movePosition).not.toHaveBeenCalled();
    expect(editor.select).not.toHaveBeenCalled();
  } finally {
    clock.mockRestore();
  }
});
