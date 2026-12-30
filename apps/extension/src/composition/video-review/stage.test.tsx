// @vitest-environment jsdom
import { planReviewPresentationSequence } from '../../features/video/review/presentation-sequence';
import { createNewWorkspacePresentationSettings } from '../../features/video/review/advanced/presentation';
import { createQuickEditWatermark } from '../../features/video/project/scene/watermark';
import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  installPersistenceLockManagerForTests,
  runWithExclusivePersistenceMutationPermit,
} from '../persistence/infrastructure/mutation-barrier';
import { reviewOwnsPlaybackKeys } from './keyboard-context';
import { useReviewEditorShortcuts } from './use-review-shortcuts';
import type { ReviewStageFocus } from './stage-focus';
import { ReviewStage } from './stage';
import {
  reviewPresentedGeometry,
  reviewPresentedStageProjection,
} from '../../workflows/video-review/gpu-preview-geometry';
import { quickEditProjectionCss } from '../../features/video/composition/motion/spatial-geometry';
import * as headerPreview from './use-window-header';
import * as stageVideo from './stage-video';
import type {
  QuickEditBackgroundSettings,
  QuickEditCameraTransform,
} from '../../features/video/review/advanced/types';

const presentation = vi.hoisted(() => ({
  active: false,
  ready: true,
  phase: 'ready' as 'ready' | 'pending' | 'failed',
  input: vi.fn(),
  retry: vi.fn(),
  draft: vi.fn(),
  conflicts: [] as import('../../features/video/review/caption-plan').ReviewCaptionConflict[],
}));
vi.mock('./use-preview-presentation', () => ({
  useReviewPreviewPresentation: (input: unknown) => {
    presentation.input(input);
    return {
      active: presentation.active,
      status: {
        phase: presentation.active ? presentation.phase : 'inactive',
        actualRaster:
          presentation.active && presentation.ready ? { width: 800, height: 450 } : null,
        presentedFPS: null,
        nativeVideoFPS: null,
        captionConflicts: presentation.conflicts,
      },
      retry: presentation.retry,
      onCommentPreview: presentation.draft,
      onClickPreview: presentation.draft,
      clickPreviews: {},
      onWebcamPreview: presentation.draft,
      webcamManual: {
        phase: 'ready',
        duration: 4,
        ready: true,
        onPreviewPlacement: presentation.draft,
      },
      watermarkManual: { bounds: null },
    };
  },
}));

vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));

vi.mock('./watermark-overlay', () => ({
  ReviewWatermarkOverlay: (props: {
    output: { width: number; height: number };
    editable: boolean;
  }) => (
    <div
      data-ui="watermark-proof"
      data-width={props.output.width}
      data-height={props.output.height}
      data-editable={String(props.editable)}
      data-has-pending={String('pending' in props)}
    />
  ),
}));
vi.mock('./cut-transition-preview', async (original) => ({
  ...(await original<typeof import('./cut-transition-preview')>()),
  ReviewCutBlackout: () => <div data-ui="blackout-proof" />,
}));

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  window.localStorage.clear();
  presentation.active = false;
  presentation.ready = true;
  presentation.phase = 'ready';
  presentation.conflicts = [];
  presentation.input.mockClear();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(450);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  installPersistenceLockManagerForTests(null);
  vi.restoreAllMocks();
  Reflect.deleteProperty(HTMLVideoElement.prototype, 'requestVideoFrameCallback');
  Reflect.deleteProperty(HTMLVideoElement.prototype, 'cancelVideoFrameCallback');
  vi.unstubAllGlobals();
});

const source = { duration: 4, width: 320, height: 180, mimeType: 'video/webm', size: 5 };
const identity: QuickEditCameraTransform = { scale: 1, centerX: 0.5, centerY: 0.5 };
const disabled: QuickEditBackgroundSettings = { enabled: false };

it('keeps stage preparation and static media asleep as accepted cameras move', async () => {
  presentation.active = true;
  const media = vi.spyOn(stageVideo, 'ReviewSceneVideo');
  const { createCanvasComment } = await import('../../features/video/review/comments');
  const onGeometry = vi.fn();
  const onSelect = vi.fn();
  const onMove = vi.fn();
  renderStage({
    scene: { background: disabled, camera: identity },
    comments: {
      items: [{ ...createCanvasComment({ id: 'live' }), position: { x: 0.3, y: 0.4 } }],
      annotations: [],
      time: 0,
      background: disabled,
      camera: identity,
      selectedId: 'live',
      busy: false,
      onSelect,
      onMove,
      onGeometry,
    },
  });
  const publish = (centerX: number) => {
    const input: Parameters<
      typeof import('./use-preview-presentation').useReviewPreviewPresentation
    >[0] = presentation.input.mock.lastCall![0];
    act(() =>
      input.onGeometry?.(
        reviewPresentedGeometry(
          { source, background: disabled, zoomRegions: [], comments: [], keys: [], clicks: [] },
          { canonical: source, backing: { width: 800, height: 450 } },
          centerX,
          { scale: 2, centerX, centerY: 0.5 }
        ),
        centerX,
        'blob:review'
      )
    );
  };
  publish(0.3);
  const prepares = presentation.input.mock.calls.length;
  const videos = media.mock.calls.length;
  const first = onGeometry.mock.lastCall![0];
  publish(0.5);
  publish(0.7);
  expect(onGeometry.mock.lastCall![0].videoTransform).not.toEqual(first.videoTransform);
  expect(presentation.input).toHaveBeenCalledTimes(prepares);
  expect(media).toHaveBeenCalledTimes(videos);
  act(() =>
    host
      .querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.canvasComment"] button')!
      .click()
  );
  expect(onSelect).toHaveBeenCalledWith('live');
  const handle = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.canvasComment"] button'
  )!;
  handle.setPointerCapture = vi.fn();
  for (const [kind, x] of [
    ['pointerdown', 100],
    ['pointermove', 180],
    ['pointerup', 180],
  ] as const)
    act(() =>
      handle.dispatchEvent(
        new MouseEvent(kind, { bubbles: true, button: 0, clientX: x, clientY: 100 })
      )
    );
  expect(onMove).toHaveBeenCalledWith('live', {
    x: expect.closeTo(0.3 + 80 / onGeometry.mock.lastCall![0].videoTransform.width, 7),
    y: expect.closeTo(0.4, 7),
  });
});

const renderStage = (
  props: Partial<
    Pick<
      Parameters<typeof ReviewStage>[0],
      | 'scene'
      | 'displayScale'
      | 'zoom'
      | 'backgroundImageUrl'
      | 'backgroundPending'
      | 'drawing'
      | 'region'
      | 'comments'
      | 'watermark'
      | 'outerFadePlan'
      | 'captions'
      | 'onCaptionSelect'
      | 'url'
      | 'preview'
      | 'annotationEditing'
      | 'onAnnotationGeometry'
      | 'clickCues'
      | 'clickEditing'
      | 'cursorPath'
      | 'cursorMotions'
      | 'webcam'
    >
  >
) => {
  act(() => {
    root.render(
      <ReviewStage
        displayScale={props.displayScale}
        watermark={props.watermark}
        outerFadePlan={props.outerFadePlan}
        captions={props.captions}
        onCaptionSelect={props.onCaptionSelect}
        url={props.url ?? 'blob:review'}
        source={source}
        preview={props.preview}
        annotationEditing={props.annotationEditing}
        onAnnotationGeometry={props.onAnnotationGeometry}
        clickCues={props.clickCues}
        clickEditing={props.clickEditing}
        cursorPath={props.cursorPath}
        cursorMotions={props.cursorMotions}
        webcam={props.webcam}
        video={{ current: null }}
        drawing={props.drawing ?? false}
        region={props.region}
        {...(props.comments ? { comments: props.comments } : {})}
        backgroundImageUrl={props.backgroundImageUrl}
        backgroundPending={props.backgroundPending}
        {...(props.scene ? { scene: props.scene } : {})}
        {...(props.zoom ? { zoom: props.zoom } : {})}
        onRegion={vi.fn()}
        onReady={vi.fn()}
        onTime={vi.fn()}
        onPlaying={vi.fn()}
        onError={vi.fn()}
      />
    );
  });
  return {
    video: host.querySelector('video')!,
    event: async (target: Element, kind: string, x: number, y: number, pointerId?: number) =>
      act(async () => {
        const event = new MouseEvent(kind, { bubbles: true, clientX: x, clientY: y, button: 0 });
        if (pointerId !== undefined) {
          Object.defineProperty(event, 'pointerId', { value: pointerId, configurable: true });
        }
        target.dispatchEvent(event);
      }),
  };
};

it.each([
  { drawing: true, button: 0, x: 160, y: 90, admitted: true },
  { drawing: false, button: 0, x: 160, y: 90, admitted: false },
  { drawing: true, button: 2, x: 160, y: 90, admitted: false },
  { drawing: true, button: 0, x: -5, y: -5, admitted: false },
])('preserves native pointer focus unless drawing admits $drawing/$button/$x', async (scenario) => {
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  renderStage({ drawing: scenario.drawing });
  const stage = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.stage"]')!;
  const capture = vi.fn();
  Object.assign(stage, {
    getBoundingClientRect: () => new DOMRect(0, 0, 800, 450),
    setPointerCapture: capture,
  });
  const event = new MouseEvent('pointerdown', {
    bubbles: true,
    cancelable: true,
    button: scenario.button,
    clientX: scenario.x,
    clientY: scenario.y,
  });
  await act(async () => stage.dispatchEvent(event));
  expect(event.defaultPrevented).toBe(scenario.admitted);
  expect(capture).toHaveBeenCalledTimes(scenario.admitted ? 1 : 0);
});

it('keeps caption conflict pointer navigation out of scene gesture preparation', async () => {
  presentation.active = true;
  presentation.conflicts = [{ fragmentId: 'phrase', start: 0, end: 2, reason: 'space' }];
  const onCaptionSelect = vi.fn();
  const stage = renderStage({
    onCaptionSelect,
    captions: {
      settings: undefined,
      segments: [],
      document: {
        version: 1,
        fragments: [
          {
            id: 'phrase',
            text: 'Long caption',
            originalText: 'Long caption',
            start: 0,
            end: 2,
            timeDomain: 'source',
            alignment: 'manual',
            revision: 0,
            timingRevision: 0,
            showInVideo: true,
          },
        ],
      },
    },
  });
  const button = host.querySelector<HTMLButtonElement>(
    '[data-review-issue="captions"][role="status"] button'
  )!;
  await stage.event(button, 'pointerdown', 5, 5);
  expect(presentation.input.mock.lastCall![0].interacting).toBe(false);
  await stage.event(button, 'pointerup', 5, 5);
  act(() => button.click());
  expect(onCaptionSelect).toHaveBeenCalledExactlyOnceWith('phrase');
});

it('dismisses the advisory caption-conflict notice across subsequent edits and reopen until cleared', async () => {
  presentation.active = true;
  presentation.conflicts = [{ fragmentId: 'phrase', start: 0, end: 2, reason: 'space' }];
  renderStage({});
  const alert = () => host.querySelector('[data-ui="gallery.videoReview.captionConflicts"]');
  expect(alert()).not.toBeNull();
  const dismiss = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.captionConflictsDismiss"]'
  )!;
  expect(dismiss).not.toBeNull();
  expect(dismiss.getAttribute('aria-label')).toBe('gallery.videoReview.dismissFeedback');

  act(() => dismiss.click());
  await vi.waitFor(() =>
    expect(window.localStorage.getItem('sniptale.gallery.caption-conflict-dismissed')).toBe('1')
  );
  expect(alert()).toBeNull();

  // Subsequent conflict edits keep the notice hidden.
  presentation.conflicts = [{ fragmentId: 'second', start: 2, end: 4, reason: 'overlay' }];
  renderStage({});
  expect(alert()).toBeNull();

  // Unmount and remount (editor reopen) keeps the notice hidden.
  await act(async () => root.unmount());
  root = createRoot(host);
  renderStage({});
  expect(alert()).toBeNull();

  // Clearing the preference (e.g. privacy erasure) allows the notice to show again.
  window.localStorage.removeItem('sniptale.gallery.caption-conflict-dismissed');
  await act(async () => root.unmount());
  root = createRoot(host);
  renderStage({});
  expect(alert()).not.toBeNull();
});

it('dismisses the advisory caption-conflict notice safely when storage is unavailable', async () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('storage-unavailable');
  });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('storage-unavailable');
  });
  presentation.active = true;
  presentation.conflicts = [{ fragmentId: 'phrase', start: 0, end: 2, reason: 'space' }];
  renderStage({});
  const alert = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.captionConflicts"]');
  expect(alert).not.toBeNull();
  act(() => {
    alert!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(host.querySelector('[data-ui="gallery.videoReview.captionConflicts"]')).toBeNull();
});

const refusalTitle =
  'refuses to queue caption-conflict dismissal behind an exclusive persistence permit';
it(refusalTitle, async () => {
  presentation.active = true;
  presentation.conflicts = [{ fragmentId: 'phrase', start: 0, end: 2, reason: 'space' }];
  renderStage({});
  const alert = () => host.querySelector('[data-ui="gallery.videoReview.captionConflicts"]');
  const dismiss = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.captionConflictsDismiss"]'
  )!;
  expect(alert()).not.toBeNull();

  let entered!: () => void;
  let release!: () => void;
  const permitHeld = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const exclusive = runWithExclusivePersistenceMutationPermit(async () => {
    entered();
    await gate;
  });
  await permitHeld;

  act(() => dismiss.click());
  expect(alert()).toBeNull();

  release();
  await exclusive;
  await Promise.resolve();
  await Promise.resolve();
  expect(window.localStorage.getItem('sniptale.gallery.caption-conflict-dismissed')).toBeNull();

  await act(async () => root.unmount());
  root = createRoot(host);
  renderStage({});
  expect(alert()).not.toBeNull();
});

const asyncFailureTitle =
  'dismisses the advisory caption-conflict notice when the persistence lock rejects asynchronously';
it(asyncFailureTitle, async () => {
  const rejections: unknown[] = [];
  const onRejection = (reason: unknown) => {
    rejections.push(reason);
  };
  process.on('unhandledRejection', onRejection);
  try {
    installPersistenceLockManagerForTests({
      request: () => Promise.reject(new Error('lock-unavailable')),
    });
    presentation.active = true;
    presentation.conflicts = [{ fragmentId: 'phrase', start: 0, end: 2, reason: 'space' }];
    renderStage({});
    const dismiss = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.captionConflictsDismiss"]'
    )!;
    act(() => dismiss.click());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(host.querySelector('[data-ui="gallery.videoReview.captionConflicts"]')).toBeNull();
    expect(rejections).toEqual([]);
  } finally {
    process.off('unhandledRejection', onRejection);
  }
});

const spaceAndFocusTitle =
  'keeps Space local on caption-conflict dismiss and restores focus only when notice had focus';
it(spaceAndFocusTitle, async () => {
  presentation.active = true;
  presentation.conflicts = [{ fragmentId: 'phrase', start: 0, end: 2, reason: 'space' }];
  const play = vi.fn();
  const noop = () => undefined;
  const noopAsync = async () => undefined;

  function EditorShortcutHarness({ includePrior }: { includePrior: boolean }) {
    useReviewEditorShortcuts({
      commands: { capture: () => null, isCurrent: () => false, admit: () => false },
      time: 0,
      navigation: { start: 0, end: 4 },
      seek: noop,
      play,
      composerAnnotation: null,
      busy: false,
      exporterPhase: 'idle',
      exporterAvailable: false,
      boundaries: undefined,
      run: noopAsync,
      undo: noopAsync,
      redo: noopAsync,
      cancelDrawing: noop,
      pointTool: noop,
      remove: noop,
      addComment: noop,
      toggleCut: noop,
    });
    return (
      <div data-ui="gallery.videoReview.dialog">
        {includePrior ? (
          <button type="button" data-ui="test-prior-control">
            Prior
          </button>
        ) : null}
        <div data-ui="gallery.videoReview.previewFrame">
          <ReviewStage
            url="blob:review"
            source={source}
            video={{ current: null }}
            drawing={false}
            region={undefined}
            onRegion={noop}
            onReady={noop}
            onTime={noop}
            onPlaying={noop}
            onError={noop}
          />
          <button type="button" data-ui="gallery.videoReview.previewSettings">
            Preview settings
          </button>
        </div>
      </div>
    );
  }

  // 1. Space on focused dismiss button stays local (no playback) and restores surviving prior focus.
  act(() => root.render(<EditorShortcutHarness includePrior />));
  const prior = host.querySelector<HTMLButtonElement>('[data-ui="test-prior-control"]')!;
  const dismiss = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.captionConflictsDismiss"]'
  )!;
  expect(dismiss.getAttribute('data-local-space-activation')).toBe('true');
  expect(reviewOwnsPlaybackKeys(dismiss)).toBe(true);
  act(() => {
    prior.focus();
    dismiss.focus();
  });
  const spaceDown = new KeyboardEvent('keydown', {
    key: ' ',
    code: 'Space',
    bubbles: true,
    cancelable: true,
  });
  act(() => {
    dismiss.dispatchEvent(spaceDown);
  });
  expect(spaceDown.defaultPrevented).toBe(false);
  expect(play).not.toHaveBeenCalled();
  act(() => dismiss.click());
  expect(host.querySelector('[data-ui="gallery.videoReview.captionConflicts"]')).toBeNull();
  expect(document.activeElement).toBe(prior);
  await vi.waitFor(() =>
    expect(window.localStorage.getItem('sniptale.gallery.caption-conflict-dismissed')).toBe('1')
  );

  // 2. Escape when prior focus is gone falls back to a sensible preview control.
  window.localStorage.removeItem('sniptale.gallery.caption-conflict-dismissed');
  await act(async () => root.unmount());
  root = createRoot(host);
  act(() => root.render(<EditorShortcutHarness includePrior />));
  const ephemeral = host.querySelector<HTMLButtonElement>('[data-ui="test-prior-control"]')!;
  const dismiss2 = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.captionConflictsDismiss"]'
  )!;
  act(() => {
    ephemeral.focus();
    dismiss2.focus();
  });
  act(() => root.render(<EditorShortcutHarness includePrior={false} />));
  act(() => {
    dismiss2.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    );
  });
  expect(host.querySelector('[data-ui="gallery.videoReview.captionConflicts"]')).toBeNull();
  expect(document.activeElement).toBe(
    host.querySelector('[data-ui="gallery.videoReview.previewSettings"]')
  );
  await vi.waitFor(() =>
    expect(window.localStorage.getItem('sniptale.gallery.caption-conflict-dismissed')).toBe('1')
  );

  // 3. External Escape and unfocused pointer click never steal focus from another control.
  window.localStorage.removeItem('sniptale.gallery.caption-conflict-dismissed');
  await act(async () => root.unmount());
  root = createRoot(host);
  act(() => root.render(<EditorShortcutHarness includePrior />));
  const outside = host.querySelector<HTMLButtonElement>('[data-ui="test-prior-control"]')!;
  const alert3 = host.querySelector<HTMLElement>(
    '[data-ui="gallery.videoReview.captionConflicts"]'
  )!;
  act(() => outside.focus());
  act(() => {
    alert3.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    );
  });
  expect(host.querySelector('[data-ui="gallery.videoReview.captionConflicts"]')).toBeNull();
  expect(document.activeElement).toBe(outside);
  await vi.waitFor(() =>
    expect(window.localStorage.getItem('sniptale.gallery.caption-conflict-dismissed')).toBe('1')
  );

  window.localStorage.removeItem('sniptale.gallery.caption-conflict-dismissed');
  await act(async () => root.unmount());
  root = createRoot(host);
  act(() => root.render(<EditorShortcutHarness includePrior />));
  const outsideClick = host.querySelector<HTMLButtonElement>('[data-ui="test-prior-control"]')!;
  const dismiss4 = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.captionConflictsDismiss"]'
  )!;
  act(() => outsideClick.focus());
  act(() => dismiss4.click());
  expect(host.querySelector('[data-ui="gallery.videoReview.captionConflicts"]')).toBeNull();
  expect(document.activeElement).toBe(outsideClick);
  await vi.waitFor(() =>
    expect(window.localStorage.getItem('sniptale.gallery.caption-conflict-dismissed')).toBe('1')
  );
});

it('applies the scene camera transform to the video element (R05)', async () => {
  const stage = renderStage({
    scene: { background: disabled, camera: { scale: 2, centerX: 0.5, centerY: 0.5 } },
  });
  // Fitted rect for an 800x450 host and a 320x180 source fills the host; a 2x
  // camera scales the video around the focus and crops to the content rect.
  expect(stage.video.style.transform).toBe('translate3d(-400px, -225px, 0px) scale(2)');
  expect(stage.video.style.top).toBe('0px');
  expect(stage.video.style.width).toBe('800px');
  expect(stage.video.style.height).toBe('450px');
  expect(stage.video.style.maxWidth).toBe('none');
});

it('paints the scene background and crops the video to the content rect', async () => {
  const stage = renderStage({
    scene: {
      background: {
        enabled: true,
        type: 'solid',
        color: '#112233ff',
        layout: { padding: 40, cornerRadius: 12 },
      },
      camera: identity,
    },
  });
  expect(
    host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.backgroundPlane"]')!.style
      .background
  ).toBe('rgb(17, 34, 51)');
  const clip = stage.video.parentElement!;
  expect(Number.parseFloat(clip.style.left)).toBe(178);
  expect(clip.style.top).toBe('100px');
  expect(Number.parseFloat(clip.style.width)).toBe(444);
  expect(clip.style.height).toBe('250px');
  expect(clip.style.overflow).toBe('hidden');
  // Fitted video inside the padded content rect (letterboxed horizontally).
  const left = Number(stage.video.style.left.replace('px', ''));
  const width = Number(stage.video.style.width.replace('px', ''));
  expect(left).toBe(0);
  expect(Number(stage.video.style.top.replace('px', ''))).toBeCloseTo(0, 6);
  expect(width).toBe(444);
  expect(Number(stage.video.style.height.replace('px', ''))).toBeCloseTo(250, 6);
});

it('keeps the scene applied when the zoom selection is absent (R05)', async () => {
  const stage = renderStage({
    scene: { background: disabled, camera: { scale: 2, centerX: 0.3, centerY: 0.4 } },
  });
  expect(host.querySelector('[data-ui="gallery.videoReview.zoomTarget"]')).toBeNull();
  expect(stage.video.style.width).toBe('800px');
});

it('keeps the identity scene for basic mode without advanced content', async () => {
  const stage = renderStage({ scene: { background: disabled, camera: identity } });
  expect(stage.video.style.left).toBe('0px');
  expect(stage.video.style.top).toBe('0px');
  expect(stage.video.style.width).toBe('800px');
  expect(stage.video.style.height).toBe('450px');
  expect(host.querySelector('[data-ui="gallery.videoReview.zoomTarget"]')).toBeNull();
});

it('pans the grabbed frame with stable deltas and cancels without a commit', async () => {
  const onPreview = vi.fn(),
    onChange = vi.fn(),
    onInteract = vi.fn();
  const zoom: ReviewStageFocus = {
    region: {
      id: 'z',
      start: 0,
      end: 4,
      transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
      enter: { type: 'none', duration: 0 },
      exit: { type: 'none', duration: 0 },
    },
    onPreview,
    onChange,
    onInteract,
  };
  const stage = renderStage({ scene: { background: disabled, camera: identity }, zoom });
  const target = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.zoomTarget"]')!;
  vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 450));
  Object.assign(target, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  await stage.event(target, 'pointerdown', 300, 200);
  expect(onPreview).toHaveBeenLastCalledWith({ centerX: 0.5, centerY: 0.5 });
  expect(onInteract).toHaveBeenCalledOnce();
  await stage.event(target, 'pointermove', 380, 245);
  expect(onPreview).toHaveBeenLastCalledWith({ centerX: 0.45, centerY: 0.45 });
  renderStage({
    scene: { background: disabled, camera: identity },
    zoom: {
      ...zoom,
      region: { ...zoom.region, transform: { scale: 2, centerX: 0.45, centerY: 0.45 } },
    },
  });
  await stage.event(target, 'pointermove', 460, 290);
  expect(onPreview).toHaveBeenLastCalledWith({ centerX: 0.4, centerY: 0.4 });
  expect(onChange).not.toHaveBeenCalled();
  const arrow = new KeyboardEvent('keydown', {
    key: 'ArrowRight',
    bubbles: true,
    cancelable: true,
  });
  await act(async () => target.dispatchEvent(arrow));
  expect(arrow.defaultPrevented).toBe(true);
  await act(async () =>
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  );
  expect(onPreview).toHaveBeenLastCalledWith(null);
  await stage.event(target, 'pointerup', 460, 290);
  expect(onChange).not.toHaveBeenCalled();
  await stage.event(target, 'pointerdown', 300, 200);
  await stage.event(target, 'pointermove', 380, 245);
  await stage.event(target, 'pointerup', 380, 245);
  expect(onChange).toHaveBeenCalledOnce();
  expect(onChange).toHaveBeenLastCalledWith({ centerX: 0.4, centerY: 0.4 });
});

it('uses export-space padding and radius at every preview size', () => {
  const stage = renderStage({
    scene: {
      background: {
        enabled: true,
        type: 'solid',
        color: '#112233ff',
        layout: { padding: 40, cornerRadius: 12 },
      },
      camera: identity,
    },
  });
  const scale = 800 / source.width;
  expect(Number.parseFloat(stage.video.parentElement!.style.top)).toBe(40 * scale);
  expect(Number.parseFloat(stage.video.parentElement!.style.borderRadius)).toBe(12 * scale);
});

it('fits a landscape source inside the selected portrait canvas without stretching it', () => {
  const result = renderStage({
    scene: { background: disabled, camera: identity, canvas: { width: 1080, height: 1920 } },
  });
  const stage = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.stage"]')!;
  expect(Number.parseFloat(stage.style.width) / Number.parseFloat(stage.style.height)).toBeCloseTo(
    9 / 16
  );
  expect(
    Number.parseFloat(result.video.style.width) / Number.parseFloat(result.video.style.height)
  ).toBeCloseTo(16 / 9);
  expect(Number.parseFloat(result.video.parentElement!.style.top)).toBeGreaterThan(0);
});

it('keeps video layout fixed throughout slow zoom and clips its fitted corners at rest', () => {
  const background: QuickEditBackgroundSettings = {
    enabled: true,
    type: 'solid',
    color: '#112233ff',
    layout: { padding: 40, cornerRadius: 12 },
  };
  const first = renderStage({ scene: { background, camera: identity } });
  const width = first.video.style.width;
  expect(Number.parseFloat(first.video.parentElement!.style.width)).toBeCloseTo(
    Number.parseFloat(width)
  );
  const next = renderStage({
    scene: { background, camera: { scale: 1.001, centerX: 0.5001, centerY: 0.5 } },
  });
  expect(next.video.style.width).toBe(width);
  expect(next.video.style.transform).toContain('scale(1.001)');
  expect(next.video.style.transformOrigin).toBe('0px 0px');
});

it('moves and resizes spotlight on the stage with live preview and one durable commit', async () => {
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

  const onPreview = vi.fn(),
    onChange = vi.fn(),
    onInteract = vi.fn();
  const zoom: ReviewStageFocus = {
    region: {
      id: 's',
      start: 0,
      end: 4,
      transform: identity,
      enter: { type: 'none', duration: 0 },
      exit: { type: 'none', duration: 0 },
      spotlight: {
        area: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
        effect: 'dim',
        strength: 0.65,
        blur: 12,
        roundness: 0.04,
        reveal: 'fade',
        exitReveal: 'fade',
      },
    },
    onPreview,
    onChange,
    onInteract,
  };
  const stage = renderStage({
    scene: { background: disabled, camera: identity, focus: { regions: [zoom.region], time: 2 } },
    zoom,
  });
  expect(host.querySelector('[data-ui="gallery.videoReview.spotlight"]')).not.toBeNull();
  const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.focusArea"]')!;
  const area = plane.querySelector<HTMLElement>('[role="group"]')!;
  vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 450));
  Object.assign(plane, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  await stage.event(area, 'pointerdown', 400, 225);
  await stage.event(plane, 'pointermove', 480, 270);
  flushFrame();
  expect(onPreview).toHaveBeenLastCalledWith({
    spotlight: {
      ...zoom.region.spotlight,
      area: { x: 0.35, y: 0.35, width: 0.5, height: 0.5 },
    },
  });
  expect(onChange).not.toHaveBeenCalled();
  await stage.event(plane, 'pointercancel', 480, 270);
  expect(onPreview).toHaveBeenLastCalledWith(null);
  await stage.event(area.querySelector('[data-resize="se"]')!, 'pointerdown', 600, 338);
  await stage.event(plane, 'pointermove', 680, 383);
  await stage.event(plane, 'pointerup', 680, 383);
  expect(onChange).toHaveBeenCalledOnce();
  expect(onChange).toHaveBeenLastCalledWith({
    spotlight: {
      ...zoom.region.spotlight,
      area: { x: 0.25, y: 0.25, width: 0.6, height: 0.6 },
    },
  });
  expect(onInteract).toHaveBeenCalledTimes(2);
});

it.each([
  [1550, 892],
  [910, 524],
  [530, 708],
])('fills the basic preview raster at %ix%i without a second contain fit', (width, height) => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(height);
  const result = renderStage({ scene: { background: disabled, camera: identity } });
  const stage = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.stage"]')!;
  const clip = result.video.parentElement!;
  expect(clip.style.left).toBe('0px');
  expect(clip.style.top).toBe('0px');
  for (const dimension of ['width', 'height'] as const) {
    expect(result.video.style.objectFit).toBe('fill');
    expect(result.video.style[dimension]).toBe(stage.style[dimension]);
    expect(clip.style[dimension]).toBe(stage.style[dimension]);
  }
});

it('restores the source raster after gradient and image scene backgrounds', () => {
  const layout = { padding: 23.7, cornerRadius: 12 };
  renderStage({
    scene: {
      camera: identity,
      background: {
        enabled: true,
        type: 'gradient',
        layout,
        gradient: {
          type: 'linear',
          angle: 90,
          stops: [
            { id: 'a', color: '#111318ff', position: 0, midpoint: 0.5 },
            { id: 'b', color: '#2b2f3aff', position: 1, midpoint: 0.5 },
          ],
          interpolation: 'srgb',
          repeat: { enabled: false, span: 1 },
        },
      },
    },
  });
  const stage = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.stage"]')!;
  expect(
    host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.backgroundPlane"]')!.style
      .background
  ).toContain('linear-gradient');
  const imageScene = {
    camera: identity,
    background: {
      enabled: true as const,
      type: 'image' as const,
      layout,
      assetId: 'background',
      imageFit: 'cover' as const,
    },
  };
  renderStage({ scene: imageScene, backgroundImageUrl: 'blob:background' });
  expect(host.querySelector('img')?.style.objectFit).toBe('cover');
  expect(
    host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.backgroundPlane"]')!.style
      .background
  ).toBe('rgb(0, 0, 0)');
  const result = renderStage({ scene: { camera: identity, background: disabled } });
  expect(host.querySelector('img')).toBeNull();
  expect(result.video.parentElement!.style.borderRadius).toBe('');
  expect(result.video.style.width).toBe(stage.style.width);
  expect(result.video.style.height).toBe(stage.style.height);
  expect(result.video.style.objectFit).toBe('fill');
});

it('keeps note-region bounds aligned to the fitted raster when drawing and leaving the scene', async () => {
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  const scene = { camera: identity, background: disabled };
  const view = renderStage({ scene, drawing: true });
  const stage = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.stage"]')!;
  Object.assign(stage, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  await view.event(stage, 'pointerdown', 80, 45);
  await view.event(stage, 'pointermove', 400, 225);
  const overlay = host.querySelector<HTMLElement>(
    '[aria-label="gallery.videoReview.selectedRegion"]'
  )!;
  expect(overlay.style.left).toBe('80px');
  expect(overlay.style.top).toBe('45px');
  expect(overlay.style.width).toBe('320px');
  expect(overlay.querySelectorAll('[data-region-corner]')).toHaveLength(4);
  await view.event(stage, 'pointerup', 400, 225);
  renderStage({ scene, region: { x: 0.1, y: 0.1, width: 0.4, height: 0.4 } });
  expect(host.querySelector('[data-region-corner]')).toBeNull();
  expect(
    host.querySelector<HTMLElement>('[aria-label="gallery.videoReview.selectedRegion"]')!.style.left
  ).toBe('80px');
  renderStage({ scene });
  expect(host.querySelector('[aria-label="gallery.videoReview.selectedRegion"]')).toBeNull();
});

it.each(['fixed', 'follow-video'] as const)(
  'keeps %s background and rounded frame aligned during zoom',
  (zoomBehavior) => {
    const background: QuickEditBackgroundSettings = {
      enabled: true,
      type: 'image',
      assetId: 'image',
      imageFit: 'contain',
      zoomBehavior,
      layout: { padding: 0, cornerRadius: 12 },
    };
    for (const scale of [1, 1.25, 2, 1.25, 1]) {
      const { video } = renderStage({
        scene: { background, camera: { ...identity, scale } },
        backgroundImageUrl: 'blob:image',
      });
      const clip = video.parentElement!;
      const follows = zoomBehavior === 'follow-video';
      expect(clip.style.width).toBe(`${800 * (follows ? scale : 1)}px`);
      expect(clip.style.borderRadius).toBe(`${30 * (follows ? scale : 1)}px`);
      expect(video.style.transform).toContain(
        follows
          ? 'translate3d(0px, 0px, 0px)'
          : `translate3d(${-(scale - 1) * 400}px, ${-(scale - 1) * 225}px, 0px)`
      );
      const plane = host.querySelector<HTMLElement>(
        '[data-ui="gallery.videoReview.backgroundPlane"]'
      )!;
      expect(plane.style.transform).toBe(
        follows
          ? `translate3d(${-(scale - 1) * 400}px, ${-(scale - 1) * 225}px, 0px) scale(${scale})`
          : 'translate3d(0px, 0px, 0px) scale(1)'
      );
    }
  }
);

it.each(['fixed', 'follow-video', 'window', 'content'] as const)(
  'keeps the DOM header attached through camera changes with %s background',
  (zoomBehavior) => {
    vi.spyOn(headerPreview, 'useReviewWindowHeader').mockReturnValue({
      joinColor: '#ffffff',
      url: 'data:image/svg+xml,header',
      image: { width: 800, height: 86, close: vi.fn() },
      failed: false,
      retry: vi.fn(),
    });
    const background: QuickEditBackgroundSettings = {
      enabled: true,
      type: 'solid',
      color: '#123456ff',
      zoomBehavior,
      layout: { padding: 10, cornerRadius: 12 },
    };
    for (const scale of [1, 1.2, 2, 4])
      for (const center of [0, 0.5, 1]) {
        const { video } = renderStage({
          scene: {
            background,
            camera: { scale, centerX: center, centerY: center },
            windowHeader: { ...DEFAULT_WINDOW_HEADER, kind: 'browser' as const, title: 'Browser' },
          },
        });
        const header = host.querySelector('img')!;
        expect(header.style.left).toBe('0px');
        expect(header.style.top).toBe('0px');
        expect(header.style.transform).toBe(`${video.style.transform} translateY(-100%)`);
        expect(header.style.transformOrigin).toBe(video.style.transformOrigin);
        expect(header.style.width).toBe(video.style.width);
        expect(header.parentElement).toBe(video.parentElement);
        expect(video.parentElement!.style.overflow).toBe('hidden');
      }
  }
);

it('recomputes the decorated pan plane and top boundary across header and background switches', () => {
  vi.spyOn(headerPreview, 'useReviewWindowHeader').mockReturnValue({
    joinColor: '#ffffff',
    url: 'data:image/svg+xml,header',
    image: { width: 800, height: 86, close: vi.fn() },
    failed: false,
    retry: vi.fn(),
  });
  const camera = { scale: 4, centerX: 0.5, centerY: 0 };
  const region = {
    id: 'top',
    start: 0,
    end: 4,
    transform: camera,
    enter: { type: 'none' as const, duration: 0 },
    exit: { type: 'none' as const, duration: 0 },
  };
  for (const zoomBehavior of ['fixed', 'follow-video', 'fixed'] as const) {
    for (const windowHeader of [
      { ...DEFAULT_WINDOW_HEADER, kind: 'browser' as const, title: '' },
      undefined,
      { ...DEFAULT_WINDOW_HEADER, kind: 'browser' as const, title: '' },
    ]) {
      const { video } = renderStage({
        scene: {
          camera,
          windowHeader,
          background: {
            enabled: true,
            type: 'solid',
            color: '#000000ff',
            zoomBehavior,
            layout: { padding: 10, cornerRadius: 12 },
          },
        },
        zoom: { region, onChange: vi.fn(), onPreview: vi.fn(), onInteract: vi.fn() },
      });
      const target = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.zoomTarget"]')!;
      const header = host.querySelector('img');
      if (windowHeader) {
        expect(Number.parseFloat(header!.style.top)).toBeCloseTo(0);
        expect(Number.parseFloat(target.style.height)).toBeGreaterThan(
          Number.parseFloat(video.style.height)
        );
      } else
        expect(Number.parseFloat(target.style.height)).toBeCloseTo(
          Number.parseFloat(video.style.height)
        );
    }
  }
});

it('uses the scene canvas scale for projected comments at rounded window corners', async () => {
  const { createCanvasComment } = await import('../../features/video/review/comments');
  const { createQuickEditZoomRegion } = await import('../../features/video/review/advanced/zoom');
  const { quickEditSpatialTargetCamera } =
    await import('../../features/video/review/advanced/spatial');
  const { DEFAULT_CAMERA_PERSPECTIVE: DEFAULT_QUICK_EDIT_PERSPECTIVE } =
    await import('../../features/video/project/motion/spatial');
  const background = {
    enabled: true as const,
    type: 'solid' as const,
    color: '#333333',
    layout: { padding: 20, cornerRadius: 24 },
  };
  const camera = quickEditSpatialTargetCamera({
    ...createQuickEditZoomRegion({ id: 'z', at: 0 }),
    perspective: { ...DEFAULT_QUICK_EDIT_PERSPECTIVE, enabled: true, rotateY: 35 },
  });
  renderStage({
    scene: { background, camera, canvas: { width: 640, height: 360 } },
    comments: {
      items: [
        { ...createCanvasComment({ id: 'corner' }), text: 'Corner', position: { x: 0, y: 0 } },
      ],
      annotations: [],
      time: 0,
      background,
      camera,
      selectedId: null,
      busy: false,
      onSelect: vi.fn(),
      onMove: vi.fn(),
    },
  });
  const overlay = host.querySelector<HTMLElement>(
    '[data-ui="gallery.videoReview.commentOverlay"]'
  )!;
  // 24px scene radius * (800 output / 640 canvas) * 1.5 outer zoom = 45px, not75px from source320.
  expect(overlay.style.clipPath).toContain('round 45px');
});

it('places watermark after keys and before blackout at full scene resolution independent of fitted preview', () => {
  renderStage({
    scene: { background: disabled, camera: identity, canvas: { width: 1920, height: 1080 } },
    watermark: {
      settings: { ...createQuickEditWatermark('Saved'), mode: 'text' },
      editable: false,
      onPreview: vi.fn(),
      onChange: vi.fn(),
      onError: vi.fn(),
    },
  });
  const watermark = host.querySelector<HTMLElement>('[data-ui="watermark-proof"]')!;
  expect(watermark.dataset['width']).toBe('1920');
  expect(watermark.dataset['height']).toBe('1080');
  expect(watermark.dataset['editable']).toBe('false');
  expect(watermark.previousElementSibling?.getAttribute('data-ui')).toBe(
    'gallery.videoReview.keyAnimation'
  );
  expect(watermark.nextElementSibling?.getAttribute('data-ui')).toBe('blackout-proof');
});

it('keeps the native video node mounted while switching all scene pixels to managed presentation', () => {
  const props = { scene: { background: disabled, camera: identity }, backgroundPending: true };
  const original = renderStage(props).video;
  expect(host.querySelector('[data-ui="blackout-proof"]')).not.toBeNull();
  presentation.active = true;
  presentation.ready = false;
  const waiting = renderStage(props).video;
  expect(waiting).toBe(original);
  expect(waiting.parentElement!.style.opacity).toBe('');
  presentation.ready = true;
  const managed = renderStage(props).video;
  expect(presentation.input.mock.lastCall?.[0].assetsPending).toBe(true);
  expect(managed).toBe(original);
  expect(managed.parentElement!.style.opacity).toBe('0');
  expect(host.querySelector('[data-ui="blackout-proof"]')).toBeNull();
  expect(host.querySelector('[data-ui="gallery.videoReview.keyAnimation"]')).toBeNull();
  expect(
    host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.manualPreview"]')!.style.display
  ).toBe('');
  presentation.active = false;
  expect(renderStage(props).video).toBe(original);
  expect(original.parentElement!.style.opacity).toBe('');
  expect(host.querySelector('[data-ui="blackout-proof"]')).not.toBeNull();
});

it('shares the manual preview wait for background and watermark publication', () => {
  const watermark = {
    settings: {
      ...createQuickEditWatermark(''),
      mode: 'image' as const,
      image: {
        assetId: 'project-asset:watermark-png',
        width: 64,
        height: 64,
        size: 0.2,
        opacity: 1,
      },
    },
    editable: false,
    onPreview: vi.fn(),
    onChange: vi.fn(),
    onError: vi.fn(),
  };
  renderStage({
    scene: { background: disabled, camera: identity },
    backgroundPending: false,
    watermark: { ...watermark, pending: true },
  });
  expect(presentation.input.mock.lastCall?.[0].assetsPending).toBe(true);
  expect(
    host.querySelector<HTMLElement>('[data-ui="watermark-proof"]')?.dataset['hasPending']
  ).toBe('false');
  renderStage({
    scene: { background: disabled, camera: identity },
    backgroundPending: false,
    watermark: { ...watermark, pending: false },
  });
  expect(presentation.input.mock.lastCall?.[0].assetsPending).toBe(false);
  renderStage({
    scene: { background: disabled, camera: identity },
    backgroundPending: true,
    watermark: { ...watermark, pending: false },
  });
  expect(presentation.input.mock.lastCall?.[0].assetsPending).toBe(true);
});

it('preserves paused exposure and marks pointer gestures for selected-quality rendering', async () => {
  const view = renderStage({
    scene: { background: disabled, camera: identity, focus: { regions: [], time: 0 } },
  });
  const input = () =>
    presentation.input.mock
      .lastCall![0] as import('./use-preview-presentation').ReviewPreviewPresentationInput;
  expect(input().cameraTransform).toBeUndefined();
  const surface = host.querySelector('[data-ui="gallery.videoReview.stage"]')!;
  await view.event(surface, 'pointerdown', 100, 100, 1);
  expect(input().interacting).toBe(false);
  await view.event(surface, 'pointerup', 100, 100, 1);
  expect(input().interacting).toBe(false);
  await view.event(surface, 'pointerdown', 100, 100, 1);
  expect(input().interacting).toBe(false);
  await view.event(surface, 'pointermove', 100, 100, 1);
  expect(input().interacting).toBe(false);
  await view.event(surface, 'pointermove', 120, 100, 2);
  expect(input().interacting).toBe(false);
  await view.event(surface, 'pointermove', 120, 100, 1);
  expect(input().interacting).toBe(true);
  await view.event(surface, 'pointerup', 120, 100, 1);
  expect(input().interacting).toBe(false);
  renderStage({
    scene: {
      background: disabled,
      camera: { ...identity, scale: 2 },
      focus: { regions: [], time: 0 },
    },
  });
  expect(input().cameraTransform?.scale).toBe(2);
});

it('places native outer fade over the complete scene after blackout and disables it for manual frames', () => {
  const result = planReviewPresentationSequence({
    settings: createNewWorkspacePresentationSettings(),
    mainDuration: 4,
    fragmentOffset: 0,
    includeBookends: true,
    rate: { numerator: 30, denominator: 1 },
  });
  if (!result.ok) throw new Error('Expected valid plan');
  renderStage({ outerFadePlan: result.plan });
  const fade = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.outerFade"]')!;
  expect(fade.style.opacity).toBe('1');
  expect(fade.className).toContain('inset-0');
  expect(fade.className).toContain('pointer-events-none');
  expect(fade.className).toContain('z-40');
  expect(fade.previousElementSibling?.getAttribute('data-ui')).toBe('blackout-proof');
  expect(presentation.input.mock.lastCall![0].scene.outerFadePlan).toBe(result.plan);
  presentation.active = true;
  renderStage({ outerFadePlan: result.plan });
  expect(host.querySelector('[data-ui="gallery.videoReview.outerFade"]')).toBeNull();
});

it.each([false, true])(
  'delays pending preview feedback with existing raster=%s and shows errors immediately',
  (ready) => {
    vi.useFakeTimers();
    try {
      presentation.active = true;
      presentation.ready = ready;
      presentation.phase = 'pending';
      renderStage({});
      const message = ready
        ? 'gallery.videoReview.previewUpdating'
        : 'gallery.videoReview.previewLoading';
      expect(host.textContent).not.toContain(message);
      act(() => vi.advanceTimersByTime(999));
      expect(host.textContent).not.toContain(message);
      act(() => vi.advanceTimersByTime(1));
      expect(
        host.querySelector('[data-ui="gallery.videoReview.previewWaiting"]')?.getAttribute('title')
      ).toContain(message);
      presentation.phase = 'ready';
      renderStage({});
      expect(host.textContent).not.toContain(message);
      presentation.phase = 'pending';
      renderStage({});
      expect(host.textContent).not.toContain(message);
      presentation.phase = 'failed';
      renderStage({});
      expect(host.textContent).toContain('gallery.videoReview.previewFailed');
      expect(host.querySelector('button[title="gallery.videoReview.retry"]')).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  }
);

it('cancels brief preview preparation and restarts the delay for the next operation', () => {
  vi.useFakeTimers();
  try {
    presentation.active = true;
    presentation.ready = false;
    presentation.phase = 'pending';
    renderStage({});
    act(() => vi.advanceTimersByTime(600));
    presentation.phase = 'ready';
    renderStage({});
    act(() => vi.advanceTimersByTime(1000));
    expect(host.textContent).not.toContain('gallery.videoReview.previewLoading');
    presentation.phase = 'pending';
    renderStage({});
    act(() => vi.advanceTimersByTime(600));
    expect(host.textContent).not.toContain('gallery.videoReview.previewLoading');
    presentation.active = false;
    renderStage({});
    act(() => vi.advanceTimersByTime(1000));
    expect(host.textContent).not.toContain('gallery.videoReview.previewLoading');
  } finally {
    vi.useRealTimers();
  }
});

it('retains the decoded native header across detailed pause and playback handoffs', () => {
  const windowHeader = { ...DEFAULT_WINDOW_HEADER, kind: 'browser' as const, title: 'Browser' };
  const header = vi.spyOn(headerPreview, 'useReviewWindowHeader').mockReturnValue({
    joinColor: '#fff',
    url: 'data:image/svg+xml,header',
    image: { width: 800, height: 86, close: vi.fn() },
    failed: false,
    retry: vi.fn(),
  });
  const props = { scene: { background: disabled, camera: identity, windowHeader } };
  for (const manual of [false, true, false, true]) {
    presentation.active = manual;
    presentation.ready = true;
    renderStage(props);
    expect(header.mock.lastCall![0]).toEqual(windowHeader);
  }
});

it('keeps the native header stable while the manual front shows a local header', () => {
  const baseHeader = { ...DEFAULT_WINDOW_HEADER, title: 'Base' };
  const localHeader = { ...baseHeader, title: 'Local' };
  const header = vi.spyOn(headerPreview, 'useReviewWindowHeader').mockReturnValue({
    joinColor: '#fff',
    url: null,
    image: null,
    failed: false,
    retry: vi.fn(),
  });
  const props = { scene: { background: disabled, camera: identity, windowHeader: baseHeader } };
  presentation.active = true;
  renderStage(props);

  const input: Parameters<
    typeof import('./use-preview-presentation').useReviewPreviewPresentation
  >[0] = presentation.input.mock.lastCall![0];
  const receipt = reviewPresentedGeometry(
    {
      source,
      background: disabled,
      windowHeader: localHeader,
      zoomRegions: [],
      comments: [],
      keys: [],
      clicks: [],
    },
    { canonical: source, backing: { width: 800, height: 450 } },
    2
  );
  act(() => input.onGeometry?.(receipt, 2, 'blob:review'));
  expect(header.mock.lastCall![0]).toEqual(baseHeader);

  presentation.active = false;
  renderStage(props);
  expect(header.mock.lastCall![0]).toEqual(localHeader);
});

it('keeps the camera grab surface on the completed outer window rather than the inner content zoom', () => {
  presentation.active = true;
  const camera: QuickEditCameraTransform = {
    scale: 1.7,
    centerX: 0.6,
    centerY: 0.4,
    spatial: {
      rotation: [0, Math.sin(0.15), 0, Math.cos(0.15)],
      perspective: 0.7,
      windowMotion: 0.5,
      lockBackground: true,
      focus: [],
    },
  };
  const zoom: ReviewStageFocus = {
    region: {
      id: 'window',
      start: 0,
      end: 4,
      transform: camera,
      enter: { type: 'none', duration: 0 },
      exit: { type: 'none', duration: 0 },
    },
    onPreview: vi.fn(),
    onChange: vi.fn(),
    onInteract: vi.fn(),
  };
  renderStage({ scene: { background: disabled, camera } });
  const receipt = reviewPresentedGeometry(
    {
      source,
      background: disabled,
      zoomRegions: [zoom.region],
      comments: [],
      keys: [],
      clicks: [],
    },
    { canonical: source, backing: { width: 800, height: 450 } },
    1,
    camera
  );
  const input: unknown = presentation.input.mock.lastCall?.[0];
  if (
    typeof input !== 'object' ||
    input === null ||
    !('onGeometry' in input) ||
    typeof input.onGeometry !== 'function'
  )
    throw new Error('Expected the mounted presentation geometry callback');
  const receiveGeometry = input.onGeometry;
  act(() => receiveGeometry(receipt));
  const latestReceipt = reviewPresentedGeometry(
    {
      source,
      background: disabled,
      zoomRegions: [zoom.region],
      comments: [],
      keys: [],
      clicks: [],
    },
    { canonical: source, backing: { width: 800, height: 450 } },
    2,
    { ...camera, centerX: 0.75 }
  );
  act(() => receiveGeometry(latestReceipt));
  renderStage({
    scene: { background: disabled, camera },
    zoom: {
      ...zoom,
      region: { ...zoom.region, id: 'newly-selected' },
    },
  });
  const expected = quickEditProjectionCss(
    reviewPresentedStageProjection(latestReceipt, { width: 800, height: 450 }, 'window')
  );
  const target = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.zoomTarget"]')!;
  const transforms: string[] = [];
  for (let node: HTMLElement | null = target; node && node !== host; node = node.parentElement)
    if (node.style.transform) transforms.push(node.style.transform);
  // CSSOM serializes matrix coefficients at the precision of the DOM implementation.
  const reference = document.createElement('div').style;
  reference.transform = expected;
  expect(reference.transform).toMatch(/^matrix3d\(/);
  expect(transforms).toEqual([reference.transform]);
});

it('clears frame geometry on null, source replacement and unmount without accepting stale callbacks', () => {
  presentation.active = true;
  const onGeometry = vi.fn();
  const props = {
    scene: { background: disabled, camera: identity },
    comments: {
      items: [],
      annotations: [],
      time: 0,
      background: disabled,
      camera: identity,
      selectedId: null,
      busy: false,
      onSelect: vi.fn(),
      onMove: vi.fn(),
      onGeometry,
    },
  };
  renderStage(props);
  const input: Parameters<
    typeof import('./use-preview-presentation').useReviewPreviewPresentation
  >[0] = presentation.input.mock.lastCall![0];
  const receive = input.onGeometry!;
  const receipt = reviewPresentedGeometry(
    { source, background: disabled, zoomRegions: [], comments: [], keys: [], clicks: [] },
    { canonical: source, backing: { width: 800, height: 450 } },
    2,
    { scale: 2, centerX: 0.7, centerY: 0.5 }
  );
  act(() => receive(receipt, 2, 'blob:review'));
  const accepted = onGeometry.mock.lastCall![0].videoTransform;
  act(() => receive(null, 0, 'blob:review'));
  expect(onGeometry.mock.lastCall![0].videoTransform).not.toEqual(accepted);
  act(() => receive(receipt, 2, 'blob:review'));
  renderStage({ ...props, url: 'blob:replacement' });
  expect(onGeometry.mock.lastCall![0].videoTransform).not.toEqual(accepted);
  const count = onGeometry.mock.calls.length;
  act(() => receive(receipt, 2, 'blob:review'));
  expect(onGeometry).toHaveBeenCalledTimes(count);
  const replacement: Parameters<
    typeof import('./use-preview-presentation').useReviewPreviewPresentation
  >[0] = presentation.input.mock.lastCall![0];
  act(() => root.render(null));
  act(() => replacement.onGeometry?.(receipt, 2, 'blob:replacement'));
  expect(onGeometry).toHaveBeenCalledTimes(count);
});

it('retains accepted aspect through pending canvas changes and rescales live geometry on resize', () => {
  presentation.active = true;
  let resize = () => {};
  const disconnect = vi.fn();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      disconnect = disconnect;
    }
  );
  const onGeometry = vi.fn();
  const props = {
    scene: { background: disabled, camera: identity },
    comments: {
      items: [],
      annotations: [],
      time: 0,
      background: disabled,
      camera: identity,
      selectedId: null,
      busy: false,
      onSelect: vi.fn(),
      onMove: vi.fn(),
      onGeometry,
    },
  };
  renderStage(props);
  const input: Parameters<
    typeof import('./use-preview-presentation').useReviewPreviewPresentation
  >[0] = presentation.input.mock.lastCall![0];
  const receipt = reviewPresentedGeometry(
    { source, background: disabled, zoomRegions: [], comments: [], keys: [], clicks: [] },
    { canonical: source, backing: { width: 800, height: 450 } },
    2,
    { scale: 2, centerX: 0.7, centerY: 0.5 }
  );
  act(() => input.onGeometry?.(receipt, 2, 'blob:review'));
  const stage = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.stage"]')!;
  expect(stage.style.width).toBe('800px');
  expect(stage.style.height).toBe('450px');
  const canvas = { width: 640, height: 640 };
  renderStage({ ...props, scene: { ...props.scene, canvas } });
  expect(stage.style.width).toBe('800px');
  expect(stage.style.height).toBe('450px');
  expect(presentation.input.mock.lastCall![0].canonical).toEqual(canvas);
  const next = reviewPresentedGeometry(
    { source, background: disabled, canvas, zoomRegions: [], comments: [], keys: [], clicks: [] },
    { canonical: canvas, backing: canvas },
    3,
    identity
  );
  act(() => input.onGeometry?.(next, 3, 'blob:review'));
  expect(stage.style.width).toBe('450px');
  expect(stage.style.height).toBe('450px');
  const before = onGeometry.mock.lastCall![0];
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(225);
  act(() => resize());
  expect(stage.style.width).toBe('225px');
  expect(stage.style.height).toBe('225px');
  expect(onGeometry.mock.lastCall![0].videoTransform.width).toBeCloseTo(
    before.videoTransform.width / 2
  );
  act(() => root.render(null));
  expect(disconnect).toHaveBeenCalledOnce();
});

it('keeps decoded native comment time local while parent snapshots stay fixed', async () => {
  const { createCanvasComment } = await import('../../features/video/review/comments');
  const media = vi.spyOn(stageVideo, 'ReviewSceneVideo');
  const callbacks: VideoFrameRequestCallback[] = [];
  const cancel = vi.fn();
  Object.defineProperties(HTMLVideoElement.prototype, {
    requestVideoFrameCallback: {
      configurable: true,
      value: (callback: VideoFrameRequestCallback) => {
        callbacks.push(callback);
        return callbacks.length;
      },
    },
    cancelVideoFrameCallback: { configurable: true, value: cancel },
  });
  const props: Parameters<typeof renderStage>[0] = {
    scene: { background: disabled, camera: identity },
    preview: {
      preferences: {
        renderer: 'legacy',
        rasterPreset: 'current',
        frameRate: 'current',
        pausedQuality: 'same',
        showFrameRate: false,
      },
      playing: true,
      sourceToResult: (time) => time,
    },
    comments: {
      items: [createCanvasComment({ id: 'timed', start: 1, end: 2 })],
      annotations: [],
      time: 0,
      background: disabled,
      camera: identity,
      selectedId: null,
      busy: false,
      onSelect: vi.fn(),
      onMove: vi.fn(),
    },
  };
  renderStage(props);
  const prepares = presentation.input.mock.calls.length;
  const videos = media.mock.calls.length;
  expect(callbacks.length).toBeGreaterThan(0);
  act(() => callbacks.at(-1)!(0, { mediaTime: 1.2 } as VideoFrameCallbackMetadata));
  expect(host.querySelector('[data-ui="gallery.videoReview.canvasComment"]')).not.toBeNull();
  const pulse = () =>
    host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.canvasComment"] button span')!
      .style.opacity;
  const firstPulse = pulse();
  act(() => callbacks.at(-1)!(1, { mediaTime: 1.4 } as VideoFrameCallbackMetadata));
  expect(pulse()).not.toBe(firstPulse);
  const video = host.querySelector('video')!;
  let seeking = true;
  Object.defineProperty(video, 'seeking', { configurable: true, get: () => seeking });
  const seekingPulse = pulse();
  const late = callbacks.at(-1)!;
  video.currentTime = 2.1;
  act(() => video.dispatchEvent(new Event('seeking')));
  act(() => late(2, { mediaTime: 1.8 } as VideoFrameCallbackMetadata));
  expect(pulse()).toBe(seekingPulse);
  seeking = false;
  act(() => callbacks.at(-1)!(3, { mediaTime: 2.1 } as VideoFrameCallbackMetadata));
  expect(host.querySelector('[data-ui="gallery.videoReview.canvasComment"]')).toBeNull();
  expect(presentation.input).toHaveBeenCalledTimes(prepares);
  expect(media).toHaveBeenCalledTimes(videos);
  const previous = callbacks.at(-1)!;
  renderStage({ ...props, url: 'blob:replacement' });
  const replacement = callbacks.at(-1)!;
  const count = presentation.input.mock.calls.length;
  act(() => previous(4, { mediaTime: 1.2 } as VideoFrameCallbackMetadata));
  expect(host.querySelector('[data-ui="gallery.videoReview.canvasComment"]')).toBeNull();
  expect(presentation.input).toHaveBeenCalledTimes(count);
  act(() => root.render(null));
  const callbackCount = callbacks.length;
  act(() => replacement(5, { mediaTime: 1.2 } as VideoFrameCallbackMetadata));
  expect(callbacks).toHaveLength(callbackCount);
  expect(cancel).toHaveBeenCalled();
});

it('uses accepted manual source time for content and viewport handles across a held result', async () => {
  presentation.active = true;
  const { createCanvasComment } = await import('../../features/video/review/comments');
  renderStage({
    scene: { background: disabled, camera: identity },
    comments: {
      items: [
        { ...createCanvasComment({ id: 'content', start: 1, end: 2 }), attachment: 'content' },
        { ...createCanvasComment({ id: 'viewport', start: 1, end: 2 }), attachment: 'viewport' },
      ],
      annotations: [],
      time: 0,
      background: disabled,
      camera: identity,
      selectedId: null,
      busy: false,
      onSelect: vi.fn(),
      onMove: vi.fn(),
    },
  });
  const input: Parameters<
    typeof import('./use-preview-presentation').useReviewPreviewPresentation
  >[0] = presentation.input.mock.lastCall![0];
  const publish = (resultTime: number, sourceTime: number) =>
    act(() =>
      input.onGeometry?.(
        reviewPresentedGeometry(
          { source, background: disabled, zoomRegions: [], comments: [], keys: [], clicks: [] },
          { canonical: source, backing: { width: 800, height: 450 } },
          resultTime,
          identity
        ),
        sourceTime,
        'blob:review'
      )
    );
  const handles = () => host.querySelectorAll('[data-ui="gallery.videoReview.canvasComment"]');
  expect(handles()).toHaveLength(0);
  publish(5, 1.2);
  expect(handles()).toHaveLength(2);
  const count = presentation.input.mock.calls.length;
  publish(6, 1.2);
  expect(handles()).toHaveLength(2);
  publish(7, 2.1);
  expect(handles()).toHaveLength(0);
  expect(presentation.input).toHaveBeenCalledTimes(count);
});

it('projects annotation hit geometry from presented split screen without altering scene geometry', async () => {
  presentation.active = true;
  const { createReviewRectangle } =
    await import('../../features/video/review/annotation-effects/shape');
  const { createReviewAnnotationTextClip } =
    await import('../../features/video/review/annotation-effects/text-animation');
  const { createQuickEditWebcam } = await import('../../features/video/review/advanced/webcam');
  const { cameraSplitPanels } = await import('../../features/video/project/camera/split');
  const { reviewAnnotationSplitScreenTransform } = await import('./annotation-effects-geometry');
  const { createLiveTool } = await import('./live-region-edit');

  const shape = createReviewRectangle(0, 4, 0);
  const text = createReviewAnnotationTextClip('title', 'Split Title', 0, 4, 1);
  const lane = { enabled: true, instances: [], shapeClips: [shape], textClips: [text] };
  const onAnnotationGeometry = vi.fn();
  const baseWebcam = createQuickEditWebcam('project-asset:camera', source, source);
  const webcamSettings = {
    ...baseWebcam,
    timeDomain: 'result' as const,
    split: 'right' as const,
    screenBehavior: 'shrink' as const,
    positions: [
      {
        id: 'shift-pos',
        time: 2,
        placement: baseWebcam.placement,
        split: 'right' as const,
        screenBehavior: 'shift' as const,
        transition: { type: 'none' as const, duration: 0 },
      },
    ],
    hiddenRanges: [{ id: 'hide', start: 3, end: 4 }],
  };
  const annotationEditing = {
    editor: {
      lane,
      previewLane: lane,
      geometry: { read: () => null, subscribe: () => () => undefined },
      gestureId: null,
      placementGestureActive: false,
      setGeometry: vi.fn(),
      pending: false,
      failure: null,
      add: vi.fn(),
      addText: vi.fn(),
      changeShape: vi.fn(),
      splitShape: vi.fn(),
      copyGroup: vi.fn(),
      canvasActive: false,
      selectCanvas: vi.fn(),
      updateCanvas: vi.fn(),
      transfer: vi.fn(),
      reorderLayers: vi.fn(),
      orderShape: vi.fn(),
      liveTool: createLiveTool(),
      solo: { read: () => null, subscribe: () => () => {}, show: () => () => {} },
      curveSelection: { read: () => null, subscribe: () => () => {}, show: () => () => {} },
      changeText: vi.fn(),
      change: vi.fn(),
      enabled: vi.fn(),
      remove: vi.fn(),
      duplicate: vi.fn(),
      beginGesture: vi.fn(() => true),
      bodyMeasurements: new Map(),
      refreshBodyGeometry: vi.fn(),
      movement: { subscribe: vi.fn(() => () => undefined) },
      previewMovement: vi.fn(() => false),
      previewGesture: vi.fn(),
      cancelGesture: vi.fn(),
      commitGesture: vi.fn(async () => true),
      hasPending: vi.fn(() => false),
      flush: vi.fn(async () => undefined),
      retry: vi.fn(),
    },
    selectedId: text.id,
    snapshots: [],
    segments: [],
    time: 1,
    busy: false,
    onSelect: vi.fn(),
  };

  renderStage({
    scene: { background: disabled, camera: identity, focus: { regions: [], time: 0 } },
    onAnnotationGeometry,
    annotationEditing: annotationEditing as unknown as Parameters<
      typeof ReviewStage
    >[0]['annotationEditing'],
    webcam: {
      settings: webcamSettings,
      editor: {
        crop: undefined,
        place: vi.fn(),
        placement: undefined,
        resourceAttempt: 0,
        retry: vi.fn(),
        selectVisible: vi.fn(),
        selection: { kind: 'none' },
        time: 0,
        sourceTime: 0,
      },
      disabled: false,
    },
  });

  const input: Parameters<
    typeof import('./use-preview-presentation').useReviewPreviewPresentation
  >[0] = presentation.input.mock.lastCall![0];
  const publish = (resultTime: number, sourceTime: number) =>
    act(() =>
      input.onGeometry?.(
        reviewPresentedGeometry(
          { source, background: disabled, zoomRegions: [], comments: [], keys: [], clicks: [] },
          { canonical: source, backing: { width: 800, height: 450 } },
          resultTime,
          identity
        ),
        sourceTime,
        'blob:review'
      )
    );

  // Published resultTime=1 uses shrink split even while sourceTime=0.5 differs.
  publish(1, 0.5);
  const shrinkTransform = reviewAnnotationSplitScreenTransform(
    source,
    cameraSplitPanels('right', 'shrink').screen
  )!;
  expect(
    host
      .querySelector('[data-ui="gallery.videoReview.annotationSplitTransform"]')
      ?.getAttribute('transform')
  ).toBe(shrinkTransform.svgTransform);
  expect(
    host
      .querySelector('[data-ui="gallery.videoReview.annotationTextSplitTransform"]')
      ?.getAttribute('transform')
  ).toBe(shrinkTransform.svgTransform);
  // Reported canonical scene geometry stays unwarped.
  const reportedGeometry = onAnnotationGeometry.mock.lastCall?.[0];
  expect(reportedGeometry?.viewport).toEqual({ width: source.width, height: source.height });
  expect(reportedGeometry?.contentToViewport).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);

  // Published resultTime=2.5 switches to shift split at the exact presented frame time.
  publish(2.5, 0.5);
  const shiftTransform = reviewAnnotationSplitScreenTransform(
    source,
    cameraSplitPanels('right', 'shift').screen
  )!;
  expect(
    host
      .querySelector('[data-ui="gallery.videoReview.annotationSplitTransform"]')
      ?.getAttribute('transform')
  ).toBe(shiftTransform.svgTransform);
  expect(
    host
      .querySelector('[data-ui="gallery.videoReview.annotationTextSplitTransform"]')
      ?.getAttribute('transform')
  ).toBe(shiftTransform.svgTransform);

  // Inside hiddenRanges (resultTime=3.5), camera is absent -> overlay returns to untransformed path.
  publish(3.5, 0.5);
  expect(host.querySelector('[data-ui="gallery.videoReview.annotationSplitPane"]')).toBeNull();
  expect(host.querySelector('[data-ui="gallery.videoReview.annotationTextSplitPane"]')).toBeNull();
});

it.each([true, false])(
  'isolates cursor points from overlapping preview controls until editing ends (authored %s)',
  async (authoredMotion) => {
    const { REVIEW_CLICK_DEFAULT } =
      await import('../../features/video/review/advanced/click-animation');
    const onSelect = vi.fn();
    const scene = { background: disabled, camera: identity, focus: { regions: [], time: 1 } };
    const props = {
      cursorMotions: [
        {
          id: 'path',
          start: 0,
          end: 2,
          enabled: true,
          shape: 'arrow' as const,
          size: 32,
          color: '#000000',
          outline: '#ffffff',
          shadow: false,
          easing: 'linear' as const,
          points: [
            { id: 'key', at: 0, x: 0.5, y: 0.5 },
            { id: 'end', at: 1, x: 0.6, y: 0.6 },
          ],
        },
      ],
      scene,
      clickCues: [
        {
          id: 'overlap',
          settings: { ...REVIEW_CLICK_DEFAULT, effect: 'ripple' as const },
          point: { x: 0.5, y: 0.5 },
          anchor: 1,
          start: 0.5,
          end: 1.5,
        },
      ],
      clickEditing: {
        selectedId: null,
        magnetEnabled: false,
        beforeAction: (action: () => void) => action(),
        onSelect: vi.fn(),
        onMove: vi.fn(),
      },
    };
    const cursorPath: NonNullable<Parameters<typeof ReviewStage>[0]['cursorPath']> = {
      authoredMotion,
      time: 1,
      onSelect,
      onSeek: vi.fn(),
      onChange: vi.fn(),
      path: {
        version: 1,
        mode: 'follow',
        smoothing: 0.5,
        sensitivity: 0.5,
        gapPolicy: 'hold',
        segments: [
          {
            id: 'path',
            binding: { kind: 'project' },
            start: 0,
            end: 2,
            keys: [
              { id: 'key', time: 1, x: 0.5, y: 0.5, anchor: 'manual', interpolation: 'smooth' },
            ],
          },
        ],
      },
    };
    const other = () => host.querySelector('[data-click-handle="overlap"]')!;
    renderStage(props);
    expect(other().closest('[inert]')).toBeNull();
    const stage = renderStage({ ...props, cursorPath });
    const point = host.querySelector<SVGCircleElement>(
      authoredMotion ? '[data-cursor-motion-point="key"]' : '[data-cursor-focus-key="key"]'
    )!;
    expect(other().closest('[inert]')).not.toBeNull();
    expect(point.closest('[inert]')).toBeNull();
    point.ownerSVGElement!.setPointerCapture = vi.fn();
    await stage.event(point, 'pointerdown', 400, 225, 7);
    expect(onSelect).toHaveBeenCalledWith('key', 1);
    await stage.event(point, 'pointercancel', 400, 225, 7);
    onSelect.mockClear();
    act(() => {
      point.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }));
    });
    expect(onSelect).toHaveBeenCalledWith('key', 1);
    expect(props.clickEditing.onSelect).not.toHaveBeenCalled();
    if (authoredMotion) {
      renderStage({ ...props, cursorPath, cursorMotions: [] });
      expect(host.querySelector('[data-cursor-motion-point]')).toBeNull();
      expect(other().closest('[inert]')).toBeNull();
    }
    renderStage({
      ...props,
      cursorPath: { ...cursorPath, path: { ...cursorPath.path, segments: [] } },
    });
    expect(other().closest('[inert]')).toBeNull();
    renderStage(props);
    expect(other().closest('[inert]')).toBeNull();
  }
);

it('mounts click position handles when paused, hides in playback/drawing, and keeps stage pan', async () => {
  const { REVIEW_CLICK_DEFAULT } =
    await import('../../features/video/review/advanced/click-animation');
  const { DEFAULT_QUICK_PREVIEW_PREFERENCES } =
    await import('../../features/video/preview/quick-preferences');
  const clickCue = {
    id: 'stage-click',
    settings: { ...REVIEW_CLICK_DEFAULT, effect: 'ripple' as const },
    point: { x: 0.25, y: 0.5 },
    anchor: 1,
    start: 0.5,
    end: 1.5,
  };
  const onSelect = vi.fn();
  const onMove = vi.fn();
  const beforeAction = vi.fn((action: () => void) => action());
  presentation.draft.mockClear();

  // Manual GPU/canvas mode still mounts interactive click handles and routes preview drafts.
  presentation.active = true;
  renderStage({
    displayScale: 'original',
    scene: { background: disabled, camera: identity, focus: { regions: [], time: 1 } },
    clickCues: [clickCue],
    clickEditing: { selectedId: null, magnetEnabled: false, beforeAction, onSelect, onMove },
  });
  const svg = host.querySelector(
    'svg[data-ui="gallery.videoReview.clickPositionOverlay"]'
  ) as SVGSVGElement | null;
  expect(svg).not.toBeNull();
  vi.spyOn(svg!, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    right: 320,
    bottom: 180,
    width: 320,
    height: 180,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect);
  const handle = svg!.querySelector('[data-click-handle="stage-click"]') as SVGGElement;
  expect(handle).not.toBeNull();

  const down = new MouseEvent('pointerdown', {
    bubbles: true,
    cancelable: true,
    clientX: 80,
    clientY: 90,
    button: 0,
  });
  Object.defineProperty(down, 'pointerId', { value: 1 });
  const move = new MouseEvent('pointermove', {
    bubbles: true,
    cancelable: true,
    clientX: 240,
    clientY: 135,
    button: 0,
  });
  Object.defineProperty(move, 'pointerId', { value: 1 });
  const up = new MouseEvent('pointerup', {
    bubbles: true,
    cancelable: true,
    clientX: 240,
    clientY: 135,
    button: 0,
  });
  Object.defineProperty(up, 'pointerId', { value: 1 });

  act(() => {
    handle.dispatchEvent(down);
    svg!.dispatchEvent(move);
  });
  expect(onSelect).toHaveBeenCalledWith('stage-click');
  expect(presentation.draft).toHaveBeenCalledWith('stage-click', { x: 0.75, y: 0.75 });
  // Stage in original scale must not enter pan-dragging cursor while dragging a click handle.
  const stageEl = host.querySelector('[data-ui="gallery.videoReview.stage"]') as HTMLElement;
  expect(stageEl.style.cursor).toBe('grab');

  act(() => {
    svg!.dispatchEvent(up);
  });
  expect(presentation.draft).toHaveBeenLastCalledWith('stage-click', null);
  expect(beforeAction).toHaveBeenCalledOnce();
  expect(onMove).toHaveBeenCalledWith('stage-click', { x: 0.75, y: 0.75 });

  // Legacy (!manual) mode also mounts click handles.
  presentation.active = false;
  renderStage({
    scene: { background: disabled, camera: identity, focus: { regions: [], time: 1 } },
    clickCues: [clickCue],
    clickEditing: { selectedId: 'stage-click', magnetEnabled: false, onSelect, onMove },
  });
  expect(
    host.querySelector(
      '[data-ui="gallery.videoReview.clickPositionOverlay"] [data-click-handle="stage-click"]'
    )
  ).not.toBeNull();

  // Hidden while playing or drawing.
  renderStage({
    scene: { background: disabled, camera: identity, focus: { regions: [], time: 1 } },
    clickCues: [clickCue],
    clickEditing: { selectedId: 'stage-click', magnetEnabled: false, onSelect, onMove },
    preview: {
      preferences: DEFAULT_QUICK_PREVIEW_PREFERENCES,
      playing: true,
      sourceToResult: (t) => t,
    },
  });
  expect(host.querySelector('[data-ui="gallery.videoReview.clickPositionOverlay"]')).toBeNull();

  renderStage({
    drawing: true,
    scene: { background: disabled, camera: identity, focus: { regions: [], time: 1 } },
    clickCues: [clickCue],
    clickEditing: { selectedId: 'stage-click', magnetEnabled: false, onSelect, onMove },
  });
  expect(host.querySelector('[data-ui="gallery.videoReview.clickPositionOverlay"]')).toBeNull();
});

it('hides out-of-crop click handles on padded cropped split stage while keeping visible click draggable', async () => {
  presentation.active = true;
  const { REVIEW_CLICK_DEFAULT } =
    await import('../../features/video/review/advanced/click-animation');
  const { createQuickEditWebcam } = await import('../../features/video/review/advanced/webcam');
  const baseWebcam = createQuickEditWebcam('project-asset:camera', source, source);
  const webcamSettings = {
    ...baseWebcam,
    timeDomain: 'result' as const,
    split: 'right' as const,
    screenBehavior: 'shrink' as const,
  };
  const visibleClick = {
    id: 'visible-click',
    settings: { ...REVIEW_CLICK_DEFAULT, effect: 'ripple' as const },
    point: { x: 0.5, y: 0.5 },
    anchor: 1,
    start: 0.5,
    end: 1.5,
  };
  const offCropClick = {
    id: 'off-crop-click',
    settings: { ...REVIEW_CLICK_DEFAULT, effect: 'ripple' as const },
    point: { x: 0.19, y: 0.5 },
    anchor: 1,
    start: 0.5,
    end: 1.5,
  };
  const onSelect = vi.fn<(id: string) => void>();
  const onMove = vi.fn<(id: string, point: { x: number; y: number }) => void>();
  const scene = {
    background: {
      enabled: true as const,
      type: 'solid' as const,
      color: '#222222',
      layout: { padding: 15, cornerRadius: 12 },
    },
    canvas: { width: 320, height: 180, crop: { x: 0.2, y: 0.2, width: 0.6, height: 0.6 } },
    camera: identity,
    focus: { regions: [], time: 1 },
  };

  renderStage({
    scene,
    clickCues: [visibleClick, offCropClick],
    clickEditing: { selectedId: null, magnetEnabled: true, onSelect, onMove },
    webcam: {
      settings: webcamSettings,
      editor: {
        crop: undefined,
        place: vi.fn(),
        placement: undefined,
        resourceAttempt: 0,
        retry: vi.fn(),
        selectVisible: vi.fn(),
        selection: { kind: 'none' },
        time: 1,
        sourceTime: 1,
      },
      disabled: false,
    },
  });

  const svg = host.querySelector(
    'svg[data-ui="gallery.videoReview.clickPositionOverlay"]'
  ) as SVGSVGElement | null;
  expect(svg).not.toBeNull();
  expect(svg!.querySelector('[data-click-handle="off-crop-click"]')).toBeNull();
  const handle = svg!.querySelector('[data-click-handle="visible-click"]') as SVGGElement | null;
  expect(handle).not.toBeNull();

  const hitCircle = handle!.querySelector('circle') as SVGCircleElement;
  const cx = Number(hitCircle.getAttribute('cx'));
  const cy = Number(hitCircle.getAttribute('cy'));
  expect(cx).toBeGreaterThan(0);
  expect(cx).toBeLessThan(400);

  vi.spyOn(svg!, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    right: 800,
    bottom: 450,
    width: 800,
    height: 450,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect);

  const down = new MouseEvent('pointerdown', {
    bubbles: true,
    cancelable: true,
    clientX: cx,
    clientY: cy,
    button: 0,
  });
  Object.defineProperty(down, 'pointerId', { value: 11 });
  const move = new MouseEvent('pointermove', {
    bubbles: true,
    cancelable: true,
    clientX: 10,
    clientY: cy,
    button: 0,
  });
  Object.defineProperty(move, 'pointerId', { value: 11 });
  const up = new MouseEvent('pointerup', {
    bubbles: true,
    cancelable: true,
    clientX: 10,
    clientY: cy,
    button: 0,
  });
  Object.defineProperty(up, 'pointerId', { value: 11 });

  act(() => {
    handle!.dispatchEvent(down);
    svg!.dispatchEvent(move);
    svg!.dispatchEvent(up);
  });
  expect(onSelect).toHaveBeenCalledWith('visible-click');
  expect(onMove).toHaveBeenCalledOnce();
  const [movedId, movedPoint] = onMove.mock.calls[0]!;
  expect(movedId).toBe('visible-click');
  expect(movedPoint.x).toBeCloseTo(0.2, 5);
  expect(movedPoint.y).toBeCloseTo(0.5, 5);
});
