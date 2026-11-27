// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, expect, it, vi } from 'vitest';
import {
  loadGalleryCatalogFixture,
  prepareGalleryTranslations,
} from '../test-support/translations.test-support';

vi.mock('../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadGalleryCatalogFixture>[0]) =>
    loadGalleryCatalogFixture(locale),
}));

beforeAll(() => prepareGalleryTranslations('en'));

import { translate } from '../../platform/i18n';
import { FragmentQuickPreviewModal } from './fragment-quick-preview-dialog';
import type { FragmentQuickPreviewState } from './use-fragment-quick-preview';

type OpenState = Exclude<FragmentQuickPreviewState, { status: 'closed' }>;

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
  HTMLDialogElement.prototype.showModal = showModal;
  HTMLDialogElement.prototype.close = closeDialog;
  const pauseSpy = vi.fn();
  const playSpy = vi.fn(async () => undefined);
  HTMLMediaElement.prototype.pause = pauseSpy;
  HTMLMediaElement.prototype.play = playSpy;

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

    const video = f
      .dialog()!
      .querySelector<HTMLVideoElement>('[data-ui="gallery.videoReview.quickPreviewVideo"]')!;
    expect(video.getAttribute('src')).toBe('blob:ready-1');
    expect(video.controls).toBe(true);
    expect(video.getAttribute('controlslist')).toBe('nodownload nofullscreen');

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

it('keeps video mounted across fullscreen, exits fullscreen first on Escape, and restores focus', async () => {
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
  });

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
    const stage = f
      .dialog()!
      .querySelector<HTMLElement>('[data-ui="gallery.videoReview.quickPreviewStage"]')!;
    const videoBefore = f
      .dialog()!
      .querySelector<HTMLVideoElement>('[data-ui="gallery.videoReview.quickPreviewVideo"]')!;
    stage.requestFullscreen = vi.fn(async () => {
      fullscreenEl = stage;
      document.dispatchEvent(new Event('fullscreenchange'));
    });

    const enterFsBtn = f
      .dialog()!
      .querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.quickPreviewFullscreen"]')!;
    await act(async () => enterFsBtn.click());
    expect(stage.requestFullscreen).toHaveBeenCalledOnce();
    expect(f.dialog()!.querySelector('[data-ui="gallery.videoReview.quickPreviewVideo"]')).toBe(
      videoBefore
    );

    // First Escape exits fullscreen ONLY; modal stays open.
    await act(async () => {
      f.dialog()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.exitFullscreen).toHaveBeenCalledOnce();
    expect(f.callbacks.onClose).not.toHaveBeenCalled();
    expect(f.dialog()!.querySelector('[data-ui="gallery.videoReview.quickPreviewVideo"]')).toBe(
      videoBefore
    );

    // Second Escape closes the Quick Preview modal.
    await act(async () => {
      f.dialog()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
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
  }
});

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

    await act(async () => prepareGalleryTranslations('ru'));
    const ruText = translate('videoEditor.exportDialog.detailEnhancementDeviceLost', 'ru');
    expect(ruText).not.toBe(enText);
    expect(f.dialog()!.querySelector('[role="alert"]')?.textContent).toBe(ruText);
  } finally {
    await act(async () => prepareGalleryTranslations('en'));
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
