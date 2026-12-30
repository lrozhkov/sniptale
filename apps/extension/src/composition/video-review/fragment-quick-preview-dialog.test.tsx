// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, expect, it, vi } from 'vitest';
import {
  loadCompositionCatalogFixture,
  prepareCompositionTranslations,
} from '../catalog-fixture.test-support';

vi.mock('../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadCompositionCatalogFixture>[0]) =>
    loadCompositionCatalogFixture(locale),
}));

beforeAll(() => prepareCompositionTranslations('gallery', 'en'));

import { translate } from '../../platform/i18n';
import {
  FragmentQuickPreviewModal,
  resolveQuickPreviewModalLayout,
  resolveQuickPreviewVideoSize,
} from './fragment-quick-preview-dialog';
import type { FragmentQuickPreviewState } from './use-fragment-quick-preview';

type OpenState = Exclude<FragmentQuickPreviewState, { status: 'closed' }>;

const FOOTER_BUTTON_SELECTOR = '[data-ui="gallery.videoReview.quickPreviewFooter"] button';

const READY_RECEIPT = {
  videoPackets: 10,
  audioPackets: 5,
  resultDuration: 2,
  audioRanges: [],
  revision: 1,
  mediaId: null,
  filename: 'part.webm',
  createdAt: 1,
};

const originalViewport = {
  innerWidth: Object.getOwnPropertyDescriptor(window, 'innerWidth'),
  innerHeight: Object.getOwnPropertyDescriptor(window, 'innerHeight'),
};

function setViewport(width: number, height: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
}

function restoreViewport() {
  for (const key of ['innerWidth', 'innerHeight'] as const) {
    const descriptor = originalViewport[key];
    if (descriptor) Object.defineProperty(window, key, descriptor);
    else delete (window as { innerWidth?: number; innerHeight?: number })[key];
  }
}

function setupDialog(
  initialState: OpenState,
  options?: {
    onDeferFocusRestore?: (target: HTMLElement, baselineActive: Element | null) => void;
    onRegisterSurface?: (surface: { pause(): void; closeDialog(): void } | null) => void;
    shouldRestoreFocus?: () => boolean;
  }
) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const showModal = vi.fn(function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  });
  const closeDialog = vi.fn(function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  });
  const origShowModal = HTMLDialogElement.prototype.showModal;
  const origClose = HTMLDialogElement.prototype.close;
  const origPause = HTMLMediaElement.prototype.pause;
  const origPlay = HTMLMediaElement.prototype.play;
  const origLoad = HTMLMediaElement.prototype.load;
  HTMLDialogElement.prototype.showModal = showModal;
  HTMLDialogElement.prototype.close = closeDialog;
  const pauseSpy = vi.fn();
  const playSpy = vi.fn(async () => undefined);
  HTMLMediaElement.prototype.pause = pauseSpy;
  HTMLMediaElement.prototype.play = playSpy;
  HTMLMediaElement.prototype.load = vi.fn();

  const anchor = document.createElement('button');
  document.body.appendChild(anchor);
  anchor.focus();
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const callbacks = {
    onCancel: vi.fn(),
    onRetry: vi.fn(),
    onDownload: vi.fn(),
    onSwitch: vi.fn(),
    onClose: vi.fn(),
  };

  const render = (state: OpenState) =>
    act(() =>
      root.render(
        <FragmentQuickPreviewModal
          state={state}
          {...callbacks}
          onDeferFocusRestore={options?.onDeferFocusRestore}
          onRegisterSurface={options?.onRegisterSurface}
          shouldRestoreFocus={options?.shouldRestoreFocus}
        />
      )
    );

  render(initialState);

  return {
    anchor,
    host,
    callbacks,
    pauseSpy,
    playSpy,
    render,
    dialog: () =>
      document.querySelector<HTMLDialogElement>('[data-ui="gallery.videoReview.quickPreview"]'),
    cleanup() {
      act(() => root.unmount());
      anchor.remove();
      host.remove();
      HTMLDialogElement.prototype.showModal = origShowModal;
      HTMLDialogElement.prototype.close = origClose;
      HTMLMediaElement.prototype.pause = origPause;
      HTMLMediaElement.prototype.play = origPlay;
      HTMLMediaElement.prototype.load = origLoad;
      vi.unstubAllGlobals();
    },
  };
}

it('renders pending progress, transitions to ready video, and isolates keyboard events', () => {
  const anchor = document.createElement('button');
  document.body.appendChild(anchor);
  const base = {
    selection: { kind: 'range' as const, start: 2, end: 4 },
    displayRange: { start: 2, end: 4 },
    anchor,
  };
  const f = setupDialog({
    ...base,
    status: 'pending',
    progress: 35,
    timeEstimate: { remainingMs: 4000 },
  });
  const parentKeydown = vi.fn();
  document.addEventListener('keydown', parentKeydown);
  try {
    expect(f.dialog()).not.toBeNull();
    expect(f.dialog()!.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe(
      '35'
    );
    const cancelBtn = [...f.dialog()!.querySelectorAll<HTMLButtonElement>('button')].find(
      (btn) => btn.textContent === translate('gallery.videoReview.quickPreviewCancel')
    )!;
    act(() => cancelBtn.click());
    expect(f.callbacks.onCancel).toHaveBeenCalledOnce();

    f.render({
      ...base,
      status: 'ready',
      file: new File(['v'], 'clip_fragment-2.000-4.000.webm', { type: 'video/webm' }),
      receipt: {
        videoPackets: 10,
        audioPackets: 5,
        resultDuration: 2,
        audioRanges: [],
        revision: 1,
        mediaId: null,
        filename: 'clip_fragment-2.000-4.000.webm',
        createdAt: 1,
      },
      url: 'blob:ready-1',
      downloadState: 'idle',
    });

    const player = f.dialog()!.querySelector<HTMLElement>('[data-ui="gallery.preview.player"]')!;
    const video = f
      .dialog()!
      .querySelector<HTMLVideoElement>('[data-ui="gallery.videoReview.quickPreviewVideo"]')!;
    expect(player.getAttribute('data-surface')).toBe('modal');
    expect(
      f.dialog()!.querySelector('[data-ui="gallery.videoReview.quickPreviewInterval"]')?.textContent
    ).toBe('2.0 – 4.0');
    expect(video.getAttribute('src')).toBe('blob:ready-1');
    expect(video.controls).toBe(false);
    expect(video.getAttribute('controlslist')).toBe('nodownload');
    expect(
      f.dialog()!.querySelector(`[aria-label="${translate('gallery.preview.player.scale')}"]`)
    ).not.toBeNull();
    expect(
      f.dialog()!.querySelector('[data-ui="gallery.videoReview.quickPreviewFullscreen"]')
    ).toBeNull();

    // Space on dialog chrome toggles playback and does not bubble to parent document.
    act(() => {
      f.dialog()!.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    });
    expect(f.playSpy).toHaveBeenCalledOnce();
    expect(parentKeydown).not.toHaveBeenCalled();

    // Delete / Ctrl+Z stop at the dialog.
    act(() => {
      f.dialog()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
      f.dialog()!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true })
      );
    });
    expect(parentKeydown).not.toHaveBeenCalled();

    const downloadBtn = f
      .dialog()!
      .querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.quickPreviewDownload"]')!;
    act(() => downloadBtn.click());
    expect(f.callbacks.onDownload).toHaveBeenCalledOnce();
  } finally {
    document.removeEventListener('keydown', parentKeydown);
    f.cleanup();
    anchor.remove();
  }
});

it(
  'keeps video mounted across fullscreen, exits fullscreen on Escape without closing the modal, ' +
    'and restores focus',
  async () => {
    const readyState = (anchor: HTMLElement): OpenState => ({
      status: 'ready',
      selection: { kind: 'range', start: 2, end: 4 },
      displayRange: { start: 2, end: 4 },
      anchor,
      file: new File(['v'], 'part.webm', { type: 'video/webm' }),
      receipt: {
        videoPackets: 10,
        audioPackets: 5,
        resultDuration: 2,
        audioRanges: [],
        revision: 1,
        mediaId: null,
        filename: 'part.webm',
        createdAt: 1,
      },
      url: 'blob:ready-fs',
      downloadState: 'idle',
      outputDimensions: { width: 640, height: 360 },
    });

    setViewport(1280, 720);
    const anchor = document.createElement('button');
    document.body.appendChild(anchor);
    let fullscreenEl: Element | null = null;
    const origFsEl = Object.getOwnPropertyDescriptor(document, 'fullscreenElement');
    const origFsEnabled = Object.getOwnPropertyDescriptor(document, 'fullscreenEnabled');
    const origExitFs = document.exitFullscreen;
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      get: () => fullscreenEl,
    });
    Object.defineProperty(document, 'fullscreenEnabled', {
      configurable: true,
      get: () => true,
    });
    document.exitFullscreen = vi.fn(async () => {
      fullscreenEl = null;
      document.dispatchEvent(new Event('fullscreenchange'));
    });

    const f = setupDialog(readyState(anchor));
    try {
      const player = f.dialog()!.querySelector<HTMLElement>('[data-ui="gallery.preview.player"]')!;
      const videoBefore = f
        .dialog()!
        .querySelector<HTMLVideoElement>('[data-ui="gallery.videoReview.quickPreviewVideo"]')!;
      player.requestFullscreen = vi.fn(async () => {
        fullscreenEl = player;
        document.dispatchEvent(new Event('fullscreenchange'));
      });

      const enterFsBtn = f
        .dialog()!
        .querySelector<HTMLButtonElement>(
          `[aria-label="${translate('gallery.preview.player.fullscreen')}"]`
        )!;
      expect(videoBefore.style.width).toBe('640px');
      expect(videoBefore.style.height).toBe('360px');
      await act(async () => enterFsBtn.click());
      expect(player.requestFullscreen).toHaveBeenCalledOnce();
      expect(f.dialog()!.querySelector('[data-ui="gallery.videoReview.quickPreviewVideo"]')).toBe(
        videoBefore
      );
      expect(
        f.dialog()!.querySelector('[data-ui="gallery.videoReview.quickPreviewExitFullscreen"]')
      ).toBeNull();
      // Fullscreen clears the windowed inline size and lets the stage contain the footage.
      expect(videoBefore.style.width).toBe('');
      expect(videoBefore.style.height).toBe('');
      expect(videoBefore.className).toContain('h-full');
      expect(videoBefore.className).toContain('object-contain');

      // First Escape exits fullscreen ONLY; modal stays open.
      await act(async () => {
        f.dialog()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
      expect(document.exitFullscreen).toHaveBeenCalledOnce();
      expect(f.callbacks.onClose).not.toHaveBeenCalled();
      expect(f.dialog()!.querySelector('[data-ui="gallery.videoReview.quickPreviewVideo"]')).toBe(
        videoBefore
      );
      // Restored windowed geometry is identical to the geometry before fullscreen.
      expect(videoBefore.style.width).toBe('640px');
      expect(videoBefore.style.height).toBe('360px');
      expect(document.activeElement).toBe(enterFsBtn);

      // Second Escape does NOT close the Quick Preview modal.
      const secondEscape = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      });
      await act(async () => {
        f.dialog()!.dispatchEvent(secondEscape);
      });
      expect(secondEscape.defaultPrevented).toBe(true);
      expect(f.callbacks.onClose).not.toHaveBeenCalled();

      // Explicit header close (X) button closes the modal.
      const closeBtn = f.dialog()!.querySelector<HTMLButtonElement>('.sniptale-modal-close')!;
      expect(closeBtn.title).toBe(translate('common.actions.close'));
      act(() => closeBtn.click());
      expect(f.callbacks.onClose).toHaveBeenCalledOnce();
    } finally {
      f.cleanup();
      expect(document.activeElement).toBe(anchor);
      anchor.remove();
      if (origFsEl) Object.defineProperty(document, 'fullscreenElement', origFsEl);
      else delete (document as { fullscreenElement?: unknown }).fullscreenElement;
      if (origFsEnabled) Object.defineProperty(document, 'fullscreenEnabled', origFsEnabled);
      else delete (document as { fullscreenEnabled?: unknown }).fullscreenEnabled;
      document.exitFullscreen = origExitFs;
      restoreViewport();
    }
  }
);

it('shows localized retryable failure and playback error alerts', () => {
  const anchor = document.createElement('button');
  document.body.appendChild(anchor);
  const f = setupDialog({
    status: 'failed',
    selection: { kind: 'range', start: 0, end: 2 },
    displayRange: { start: 0, end: 2 },
    anchor,
    failureCode: null,
  });
  try {
    expect(f.dialog()!.querySelector('[role="alert"]')?.textContent).toBe(
      translate('gallery.videoReview.quickPreviewFailed')
    );
    const retryBtn = [...f.dialog()!.querySelectorAll<HTMLButtonElement>('button')].find(
      (btn) => btn.textContent === translate('gallery.videoReview.retry')
    )!;
    act(() => retryBtn.click());
    expect(f.callbacks.onRetry).toHaveBeenCalledOnce();
  } finally {
    f.cleanup();
    anchor.remove();
  }
});

it('translates a typed enhancement failure code in the current locale across live switches', async () => {
  const anchor = document.createElement('button');
  document.body.appendChild(anchor);
  const f = setupDialog({
    status: 'failed',
    selection: { kind: 'range', start: 0, end: 2 },
    displayRange: { start: 0, end: 2 },
    anchor,
    failureCode: 'device-lost',
  });
  try {
    const enText = translate('videoEditor.exportDialog.detailEnhancementDeviceLost', 'en');
    expect(f.dialog()!.querySelector('[role="alert"]')?.textContent).toBe(enText);

    await act(async () => prepareCompositionTranslations('gallery', 'ru'));
    const ruText = translate('videoEditor.exportDialog.detailEnhancementDeviceLost', 'ru');
    expect(ruText).not.toBe(enText);
    expect(f.dialog()!.querySelector('[role="alert"]')?.textContent).toBe(ruText);
  } finally {
    await act(async () => prepareCompositionTranslations('gallery', 'en'));
    f.cleanup();
    anchor.remove();
  }
});

it('defers focus restoration only when unmounting while the trigger button is disabled', () => {
  const anchor = document.createElement('button');
  anchor.disabled = true;
  document.body.appendChild(anchor);
  const onDeferFocusRestore = vi.fn();
  const f = setupDialog(
    {
      status: 'pending',
      selection: { kind: 'range', start: 2, end: 5 },
      displayRange: { start: 2, end: 5 },
      anchor,
      progress: 100,
      timeEstimate: null,
    },
    { onDeferFocusRestore }
  );
  try {
    expect(f.dialog()).not.toBeNull();
  } finally {
    f.cleanup();
    expect(onDeferFocusRestore).toHaveBeenCalledExactlyOnceWith(anchor, null);
    anchor.remove();
  }

  const enabledAnchor = document.createElement('button');
  document.body.appendChild(enabledAnchor);
  const onDeferEnabled = vi.fn();
  const f2 = setupDialog(
    {
      status: 'failed',
      selection: { kind: 'range', start: 0, end: 2 },
      displayRange: { start: 0, end: 2 },
      anchor: enabledAnchor,
      failureCode: null,
    },
    { onDeferFocusRestore: onDeferEnabled }
  );
  try {
    expect(f2.dialog()).not.toBeNull();
  } finally {
    f2.cleanup();
    expect(document.activeElement).toBe(enabledAnchor);
    expect(onDeferEnabled).not.toHaveBeenCalled();
    enabledAnchor.remove();
  }
});

it('registers synchronous surface controls and skips focus restoration when suppressed', () => {
  const anchor = document.createElement('button');
  document.body.appendChild(anchor);
  const onDeferFocusRestore = vi.fn();
  const onRegisterSurface =
    vi.fn<(surface: { pause(): void; closeDialog(): void } | null) => void>();
  const f = setupDialog(
    {
      status: 'ready',
      selection: { kind: 'range', start: 0, end: 2 },
      displayRange: { start: 0, end: 2 },
      anchor,
      file: new File(['v'], 'part.webm', { type: 'video/webm' }),
      receipt: {
        videoPackets: 10,
        audioPackets: 5,
        resultDuration: 2,
        audioRanges: [],
        revision: 1,
        mediaId: null,
        filename: 'part.webm',
        createdAt: 1,
      },
      url: 'blob:ready-delete',
      downloadState: 'idle',
    },
    {
      onDeferFocusRestore,
      onRegisterSurface,
      shouldRestoreFocus: () => false,
    }
  );
  try {
    const surface = onRegisterSurface.mock.calls[0]?.[0];
    expect(surface).toBeDefined();
    surface?.pause();
    expect(f.pauseSpy).toHaveBeenCalledOnce();
    surface?.closeDialog();
    expect(f.dialog()?.hasAttribute('open')).toBe(false);
  } finally {
    f.cleanup();
    expect(onRegisterSurface).toHaveBeenLastCalledWith(null);
    expect(document.activeElement).not.toBe(anchor);
    expect(onDeferFocusRestore).not.toHaveBeenCalled();
    anchor.remove();
  }
});

it('contains export geometry without upscaling and preserves aspect at supported viewports', () => {
  const chrome = { x: 34, y: 120 };
  // [source, viewport, expected video, expected modal width]
  const cases: Array<[[number, number], [number, number], [number, number], number]> = [
    [[160, 90], [1280, 560], [160, 90], 480],
    [[160, 90], [1920, 900], [160, 90], 480],
    [[1280, 720], [1920, 900], [1280, 720], 1314],
    [[1280, 720], [1280, 560], [739, 416], 773],
    [[1280, 720], [1280, 720], [1024, 576], 1058],
    [[1920, 1080], [1920, 900], [1344, 756], 1378],
    [[1920, 1080], [1280, 720], [1024, 576], 1058],
    [[1920, 1080], [1200, 560], [739, 416], 773],
    [[720, 1280], [1280, 560], [234, 416], 480],
    [[720, 1280], [1920, 900], [425, 756], 480],
    [[1080, 1080], [1200, 560], [416, 416], 480],
    [[1080, 1080], [1280, 720], [576, 576], 610],
    // Below the supported workspace width the modal still fits inside the inset viewport.
    [[1920, 1080], [400, 560], [342, 192], 376],
  ];
  for (const [[sw, sh], [vw, vh], [ew, eh], modalWidth] of cases) {
    const layout = resolveQuickPreviewModalLayout({
      source: { width: sw, height: sh },
      viewport: { width: vw, height: vh },
      chrome,
    });
    expect([layout.video.width, layout.video.height, layout.modalWidth]).toEqual([
      ew,
      eh,
      modalWidth,
    ]);
    expect(layout.video.width).toBeLessThanOrEqual(sw);
    expect(layout.video.height).toBeLessThanOrEqual(sh);
    expect(Math.abs((layout.video.width * sh) / sw - layout.video.height)).toBeLessThanOrEqual(1);
    expect(layout.video.width + chrome.x).toBeLessThanOrEqual(vw - 24);
    expect(layout.video.height + chrome.y).toBeLessThanOrEqual(vh - 24);
    expect(layout.modalWidth).toBeLessThanOrEqual(vw - 24);
  }
  const degenerate = resolveQuickPreviewVideoSize(
    { width: 100, height: 50 },
    { width: -5, height: 10 }
  );
  expect(degenerate).toEqual({ width: 1, height: 1, scale: 0 });
});

it('sizes the ready video from the output hint, then decoded metadata and viewport changes', () => {
  setViewport(1280, 560);
  const anchor = document.createElement('button');
  document.body.appendChild(anchor);
  const f = setupDialog({
    status: 'ready',
    selection: { kind: 'range', start: 0, end: 2 },
    displayRange: { start: 0, end: 2 },
    anchor,
    file: new File(['v'], 'part.webm', { type: 'video/webm' }),
    receipt: READY_RECEIPT,
    url: 'blob:ready-geometry',
    downloadState: 'idle',
    outputDimensions: { width: 1920, height: 1080 },
  });
  try {
    const dialog = f.dialog()!;
    const video = dialog.querySelector<HTMLVideoElement>(
      '[data-ui="gallery.videoReview.quickPreviewVideo"]'
    )!;
    const body = dialog.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.quickPreviewBody"]'
    )!;
    const meta = () =>
      dialog.querySelector('[data-ui="gallery.videoReview.quickPreviewMeta"]')?.textContent;
    // jsdom has no layout, so measured chrome is zero: available box is 1256x536.
    expect([video.style.width, video.style.height]).toEqual(['952px', '536px']);
    expect(body.parentElement!.style.width).toBe('952px');
    expect(meta()).toBe('1920×1080 · 49%');

    Object.defineProperty(video, 'videoWidth', { configurable: true, value: 720 });
    Object.defineProperty(video, 'videoHeight', { configurable: true, value: 1280 });
    act(() => {
      video.dispatchEvent(new Event('loadedmetadata'));
    });
    expect([video.style.width, video.style.height]).toEqual(['301px', '536px']);
    expect(body.parentElement!.style.width).toBe('480px');
    expect(meta()).toBe('720×1280 · 41%');

    setViewport(1920, 900);
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect([video.style.width, video.style.height]).toEqual(['492px', '876px']);
    expect(video.getAttribute('src')).toBe('blob:ready-geometry');
  } finally {
    f.cleanup();
    restoreViewport();
    anchor.remove();
  }
});

it('keeps small outputs at 100% and shows one action set per state without a duplicate close', () => {
  setViewport(1920, 900);
  const anchor = document.createElement('button');
  document.body.appendChild(anchor);
  const base = {
    selection: { kind: 'range' as const, start: 0, end: 2 },
    displayRange: { start: 0, end: 2 },
    anchor,
  };
  const f = setupDialog({
    ...base,
    status: 'ready',
    file: new File(['v'], 'part.webm', { type: 'video/webm' }),
    receipt: READY_RECEIPT,
    url: 'blob:ready-small',
    downloadState: 'idle',
    outputDimensions: { width: 160, height: 90 },
  });
  const footerButtonElements = () => [
    ...f.dialog()!.querySelectorAll<HTMLButtonElement>(FOOTER_BUTTON_SELECTOR),
  ];
  const footerButtons = () => footerButtonElements().map((button) => button.textContent);
  try {
    const video = f
      .dialog()!
      .querySelector<HTMLVideoElement>('[data-ui="gallery.videoReview.quickPreviewVideo"]')!;
    expect([video.style.width, video.style.height]).toEqual(['160px', '90px']);
    expect(
      f.dialog()!.querySelector('[data-ui="gallery.videoReview.quickPreviewMeta"]')?.textContent
    ).toBe('160×90');
    expect(footerButtons()).toEqual([translate('gallery.videoReview.quickPreviewDownload')]);
    expect(
      f.dialog()!.querySelector('[data-ui="gallery.videoReview.quickPreviewFullscreen"]')
    ).toBeNull();
    expect(
      f.dialog()!.querySelector(`[aria-label="${translate('gallery.preview.player.fullscreen')}"]`)
    ).not.toBeNull();

    f.render({ ...base, status: 'pending', progress: 10, timeEstimate: null });
    expect(footerButtons()).toEqual([translate('gallery.videoReview.quickPreviewCancel')]);
    expect(f.dialog()!.querySelector('video')).toBeNull();

    f.render({ ...base, status: 'cancelled' });
    expect(footerButtons()).toEqual([translate('gallery.videoReview.retry')]);

    f.render({ ...base, status: 'failed', failureCode: null });
    expect(footerButtons()).toEqual([translate('gallery.videoReview.retry')]);

    f.render({ ...base, status: 'blocked', reasons: ['asset-missing'], cameraConflicts: [] });
    expect(footerButtons()).toEqual([translate('gallery.videoReview.retry')]);

    f.render({ ...base, status: 'blocked', reasons: ['font-unavailable'], cameraConflicts: [] });
    expect(footerButtons()).toEqual([translate('gallery.videoReview.retry')]);

    f.render({ ...base, status: 'blocked', reasons: ['camera-follow'], cameraConflicts: [] });
    expect(footerButtons()).toEqual([]);
    expect(
      f.dialog()!.querySelector('[data-ui="gallery.videoReview.quickPreviewFooter"]')
    ).toBeNull();
    const close = f.dialog()!.querySelector<HTMLButtonElement>('.sniptale-modal-close')!;
    expect(close.title).toBe(translate('common.actions.close'));
    act(() => close.click());
    expect(f.callbacks.onClose).toHaveBeenCalledOnce();
  } finally {
    f.cleanup();
    restoreViewport();
    anchor.remove();
  }
});

it('toggles Fit / Original (1:1) with stable modal width and lets menu Escape close only the menu', () => {
  setViewport(1280, 560);
  const anchor = document.createElement('button');
  document.body.appendChild(anchor);
  const f = setupDialog({
    status: 'ready',
    selection: { kind: 'range', start: 0, end: 2 },
    displayRange: { start: 0, end: 2 },
    anchor,
    file: new File(['v'], 'part.webm', { type: 'video/webm' }),
    receipt: READY_RECEIPT,
    url: 'blob:ready-scale-escape',
    downloadState: 'idle',
    outputDimensions: { width: 1920, height: 1080 },
  });
  try {
    const dialog = f.dialog()!;
    const body = dialog.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.quickPreviewBody"]'
    )!;
    const modal = body.parentElement!;
    const viewport = dialog.querySelector<HTMLElement>(
      '[data-ui="gallery.preview.player.viewport"]'
    )!;
    const video = dialog.querySelector<HTMLVideoElement>(
      '[data-ui="gallery.videoReview.quickPreviewVideo"]'
    )!;
    const modalWidthBefore = modal.style.width;
    expect(viewport.getAttribute('data-scale')).toBe('fit');
    expect([video.style.width, video.style.height]).toEqual(['952px', '536px']);

    // Open speed menu and press Escape: menu closes, modal remains open.
    const speedBtn = dialog.querySelector<HTMLButtonElement>(
      `[aria-label="${translate('gallery.preview.player.speed')}"]`
    )!;
    act(() => speedBtn.click());
    const speedMenu = dialog.querySelector<HTMLElement>('[role="listbox"]');
    expect(speedMenu).not.toBeNull();
    const speedOption = speedMenu?.querySelector<HTMLButtonElement>('[role="option"]');
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    act(() => speedOption?.dispatchEvent(escape));
    expect(escape.defaultPrevented).toBe(true);
    expect(dialog.querySelector('[role="listbox"]')).toBeNull();
    expect(f.callbacks.onClose).not.toHaveBeenCalled();

    const followUpEscape = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    act(() => dialog.dispatchEvent(followUpEscape));
    expect(followUpEscape.defaultPrevented).toBe(true);
    expect(f.callbacks.onClose).not.toHaveBeenCalled();

    // Switch to Original (1:1): modal width stays stable, viewport locks height and scrolls, video uses intrinsic size.
    const scaleBtn = dialog.querySelector<HTMLButtonElement>(
      `[aria-label="${translate('gallery.preview.player.scale')}"]`
    )!;
    act(() => scaleBtn.click());
    const originalOption = [
      ...dialog.querySelectorAll<HTMLButtonElement>('[role="listbox"] [role="option"]'),
    ].find((item) => item.textContent?.includes(translate('gallery.preview.player.original')))!;
    act(() => originalOption.click());
    expect(modal.style.width).toBe(modalWidthBefore);
    expect(viewport.getAttribute('data-scale')).toBe('original');
    expect(viewport.style.height).toBe('536px');
    expect([video.style.width, video.style.height]).toEqual(['', '']);

    // Switch back to Fit: restores contained videoSize without altering modal width.
    act(() => scaleBtn.click());
    const fitOption = [
      ...dialog.querySelectorAll<HTMLButtonElement>('[role="listbox"] [role="option"]'),
    ].find((item) => item.textContent?.includes(translate('gallery.preview.player.fit')))!;
    act(() => fitOption.click());
    expect(modal.style.width).toBe(modalWidthBefore);
    expect(viewport.getAttribute('data-scale')).toBe('fit');
    expect([video.style.width, video.style.height]).toEqual(['952px', '536px']);
  } finally {
    f.cleanup();
    restoreViewport();
    anchor.remove();
  }
});

it(
  'closes only via the explicit header X button across states, blocking backdrop click, ' +
    'Escape, and native cancel',
  () => {
    setViewport(1280, 560);
    const anchor = document.createElement('button');
    document.body.appendChild(anchor);
    const base = {
      selection: { kind: 'range' as const, start: 0, end: 2 },
      displayRange: { start: 0, end: 2 },
      anchor,
    };
    const states: OpenState[] = [
      { ...base, status: 'pending', progress: 42, timeEstimate: null },
      {
        ...base,
        status: 'ready',
        file: new File(['v'], 'part.webm', { type: 'video/webm' }),
        receipt: READY_RECEIPT,
        url: 'blob:ready-explicit-close',
        downloadState: 'idle',
        outputDimensions: { width: 1280, height: 720 },
      },
      { ...base, status: 'cancelled' },
      { ...base, status: 'failed', failureCode: null },
      { ...base, status: 'blocked', reasons: ['camera-follow'], cameraConflicts: [] },
    ];
    const f = setupDialog(states[0]!);
    const parentClick = vi.fn();
    const parentKeydown = vi.fn();
    document.addEventListener('click', parentClick);
    document.addEventListener('keydown', parentKeydown);
    try {
      for (const state of states) {
        f.render(state);
        const dialog = f.dialog()!;
        const backdrop = dialog.querySelector<HTMLElement>('.sniptale-modal-backdrop')!;
        expect(backdrop).not.toBeNull();

        act(() => backdrop.click());
        act(() => dialog.click());

        const escapeEvent = new KeyboardEvent('keydown', {
          key: 'Escape',
          bubbles: true,
          cancelable: true,
        });
        act(() => dialog.dispatchEvent(escapeEvent));
        expect(escapeEvent.defaultPrevented).toBe(true);

        const cancelEvent = new Event('cancel', { cancelable: true });
        act(() => dialog.dispatchEvent(cancelEvent));
        expect(cancelEvent.defaultPrevented).toBe(true);

        if (state.status === 'ready') {
          const scaleBtn = dialog.querySelector<HTMLButtonElement>(
            `[aria-label="${translate('gallery.preview.player.scale')}"]`
          )!;
          act(() => scaleBtn.click());
          const scaleOption = dialog.querySelector<HTMLButtonElement>(
            '[role="listbox"] [role="option"]'
          )!;
          const menuEscape = new KeyboardEvent('keydown', {
            key: 'Escape',
            bubbles: true,
            cancelable: true,
          });
          act(() => scaleOption.dispatchEvent(menuEscape));
          expect(menuEscape.defaultPrevented).toBe(true);
          expect(dialog.querySelector('[role="listbox"]')).toBeNull();

          const afterMenuEscape = new KeyboardEvent('keydown', {
            key: 'Escape',
            bubbles: true,
            cancelable: true,
          });
          act(() => dialog.dispatchEvent(afterMenuEscape));
          expect(afterMenuEscape.defaultPrevented).toBe(true);
        }

        expect(f.callbacks.onClose).not.toHaveBeenCalled();
      }

      expect(parentClick).not.toHaveBeenCalled();
      expect(parentKeydown).not.toHaveBeenCalled();

      const closeBtn = f.dialog()!.querySelector<HTMLButtonElement>('.sniptale-modal-close')!;
      expect(closeBtn.title).toBe(translate('common.actions.close'));
      act(() => closeBtn.click());
      expect(f.callbacks.onClose).toHaveBeenCalledOnce();
    } finally {
      document.removeEventListener('click', parentClick);
      document.removeEventListener('keydown', parentKeydown);
      f.cleanup();
      expect(document.activeElement).toBe(anchor);
      restoreViewport();
      anchor.remove();
    }
  }
);

it('switches real comparison files at the same time and restores the 1:1 viewport and mute', () => {
  const first = {
    file: new File(['a'], 'A.webm'),
    receipt: READY_RECEIPT,
    url: 'blob:a',
    downloadState: 'idle' as const,
  };
  const second = { ...first, file: new File(['bb'], 'B.webm'), url: 'blob:b' };
  const profiles = [
    { version: 1, preset: 'quality', settings: { frameRate: 30 } },
    { version: 1, preset: 'compact', settings: { frameRate: 24 } },
  ] as const;
  const base = {
    status: 'ready' as const,
    selection: { kind: 'range' as const, start: 2, end: 4 },
    displayRange: { start: 2, end: 4 },
    anchor: null,
  };
  const f = setupDialog({
    ...base,
    ...first,
    comparison: { profiles, active: 'A', other: second },
  });
  const media = () => {
    const video = f.dialog()!.querySelector('video')!;
    Object.defineProperty(video, 'duration', { configurable: true, value: 2 });
    Object.defineProperty(video, 'readyState', { configurable: true, value: 4 });
    act(() => video.dispatchEvent(new Event('loadedmetadata')));
    return video;
  };
  try {
    const a = media();
    expect(a.getAttribute('src')).toBe('blob:a');
    expect(f.dialog()!.querySelector('[data-scale]')?.getAttribute('data-scale')).toBe('original');
    a.currentTime = 1.25;
    a.muted = true;
    const buttons = f
      .dialog()!
      .querySelectorAll<HTMLButtonElement>('[data-ui="gallery.videoReview.comparison"] button');
    expect(buttons[0]!.textContent).toContain('A');
    const comparison = () =>
      f.dialog()!.querySelector('[data-ui="gallery.videoReview.comparison"]')!.textContent;
    const summary = 'A → B · Preset (Maximum quality → Compact) · 30 fps → 24 fps';
    expect(comparison()).toContain(summary);
    act(() => buttons[1]!.click());
    expect(f.callbacks.onSwitch).toHaveBeenCalledWith('B');
    f.render({ ...base, ...second, comparison: { profiles, active: 'B', other: first } });
    const b = media();
    expect(comparison()).toContain(summary);
    expect(b).not.toBe(a);
    expect(b.getAttribute('src')).toBe('blob:b');
    expect(b.currentTime).toBe(1.25);
    expect(b.muted).toBe(true);
    expect(f.playSpy).not.toHaveBeenCalled();
  } finally {
    f.cleanup();
  }
});
