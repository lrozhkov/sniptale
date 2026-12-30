// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { eraseSniptaleDatabaseForPrivacyErasure } from '../persistence/infrastructure/indexed-db/core';
import { ExportEnhancementError } from '../../features/video/composition/export-enhancement/enhancer';
import { QuickEditExportUnavailable } from '../../workflows/video-review/export-lifecycle';
import type { downloadGalleryBlob } from '../../platform/media-utils/blob-download';
import type { ReviewSelectionPreviewOptions, ReviewSelectionPreviewResult } from './use-export';
import { useFragmentQuickPreview } from './use-fragment-quick-preview';

type Deferred<T> = {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function makeResult(name: string): ReviewSelectionPreviewResult {
  return {
    file: new File(['bytes'], name, { type: 'video/webm' }),
    receipt: {
      videoPackets: 12,
      audioPackets: 8,
      resultDuration: 2,
      audioRanges: [],
      revision: 1,
      mediaId: null,
      filename: name,
      createdAt: 100,
    },
  };
}

let createUrlSpy: ReturnType<typeof vi.spyOn>;
let revokeUrlSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let seq = 0;
  createUrlSpy = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:preview-${++seq}`);
  revokeUrlSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
});

afterEach(() => {
  createUrlSpy.mockRestore();
  revokeUrlSpy.mockRestore();
  vi.unstubAllGlobals();
});

function mountHook(initialFile = new File(['src'], 'source.webm', { type: 'video/webm' })) {
  const render = vi.fn(
    (
      _selection: { kind: 'range'; start: number; end: number },
      _options: ReviewSelectionPreviewOptions
    ): Promise<ReviewSelectionPreviewResult> => deferred<ReviewSelectionPreviewResult>().promise
  );
  const download = vi.fn<typeof downloadGalleryBlob>();
  const host = document.createElement('div');
  const root = createRoot(host);
  let currentFile = initialFile;
  let api!: ReturnType<typeof useFragmentQuickPreview>;
  function Harness({ file }: { file: File }) {
    api = useFragmentQuickPreview({ sourceFile: file, render, download });
    return null;
  }
  const mount = async (file = currentFile) => {
    currentFile = file;
    await act(async () => root.render(<Harness file={file} />));
  };
  const unmount = async () => {
    await act(async () => root.unmount());
  };
  return {
    render,
    download,
    mount,
    unmount,
    get api() {
      return api;
    },
  };
}

it('renders ready bytes, downloads the same file without re-rendering, and revokes once on close', async () => {
  const f = mountHook();
  const job = deferred<ReviewSelectionPreviewResult>();
  f.render.mockReturnValueOnce(job.promise);
  let downloadStateCallback:
    | ((outcome: 'complete' | 'interrupted' | 'unconfirmed') => void)
    | undefined;
  f.download.mockImplementationOnce((_file, _name, _release, _onErr, onState) => {
    downloadStateCallback = onState;
  });
  const selection = { kind: 'range' as const, start: 1, end: 3 };
  const result = makeResult('clip_fragment-1.000-3.000.webm');
  try {
    await f.mount();
    act(() => f.api.open(selection, null, { start: 1, end: 3 }));
    expect(f.api.state.status).toBe('pending');
    const options = f.render.mock.calls[0]![1];
    act(() => {
      options.onProgress?.(60);
      options.onTimeEstimate?.({ remainingMs: 1200 });
    });
    expect(f.api.state).toMatchObject({
      status: 'pending',
      progress: 60,
      timeEstimate: { remainingMs: 1200 },
    });
    await act(async () => {
      job.resolve(result);
      await job.promise;
    });
    expect(f.api.state).toMatchObject({
      status: 'ready',
      file: result.file,
      receipt: result.receipt,
      url: 'blob:preview-1',
      downloadState: 'idle',
    });
    expect(f.download).not.toHaveBeenCalled();

    act(() => f.api.download());
    expect(f.render).toHaveBeenCalledOnce();
    expect(f.download).toHaveBeenCalledWith(
      result.file,
      result.receipt.filename,
      undefined,
      undefined,
      expect.any(Function)
    );
    expect(f.api.state).toMatchObject({ status: 'ready', downloadState: 'started' });

    act(() => f.api.close());
    expect(f.api.state.status).toBe('closed');
    expect(revokeUrlSpy).toHaveBeenCalledExactlyOnceWith('blob:preview-1');

    // Late download completion after close does not reopen or throw.
    act(() => downloadStateCallback?.('complete'));
    expect(f.api.state.status).toBe('closed');
    await f.unmount();
    expect(revokeUrlSpy).toHaveBeenCalledOnce();
  } finally {
    await f.unmount();
  }
});

it('carries the admitted output size into ready state only for the current attempt', async () => {
  const f = mountHook();
  const stale = deferred<ReviewSelectionPreviewResult>();
  const fresh = deferred<ReviewSelectionPreviewResult>();
  f.render
    .mockReturnValueOnce(stale.promise)
    .mockReturnValueOnce(fresh.promise)
    .mockResolvedValueOnce(makeResult('legacy.webm'));
  const selection = { kind: 'range' as const, start: 1, end: 3 };
  try {
    await f.mount();
    act(() => f.api.open(selection));
    expect(f.api.state).not.toHaveProperty('outputDimensions');
    act(() => f.api.cancel());
    act(() => f.api.retry());
    await act(async () => {
      stale.resolve({
        ...makeResult('stale.webm'),
        outputDimensions: { width: 1920, height: 1080 },
      });
      await stale.promise;
    });
    expect(f.api.state.status).toBe('pending');
    await act(async () => {
      fresh.resolve({
        ...makeResult('portrait.webm'),
        outputDimensions: { width: 720, height: 1280 },
      });
      await fresh.promise;
    });
    expect(f.api.state).toMatchObject({
      status: 'ready',
      url: 'blob:preview-1',
      outputDimensions: { width: 720, height: 1280 },
    });

    // Results without a hint stay valid; decoded metadata alone sizes the modal.
    await act(async () => {
      f.api.retry();
      await Promise.resolve();
    });
    expect(revokeUrlSpy).toHaveBeenCalledExactlyOnceWith('blob:preview-1');
    expect(f.api.state).toMatchObject({ status: 'ready', url: 'blob:preview-2' });
    expect(f.api.state).not.toHaveProperty('outputDimensions');
    expect(createUrlSpy).toHaveBeenCalledTimes(2);
  } finally {
    await f.unmount();
  }
});

it('cancels in-flight preview, ignores stale resolution, and recovers on retry', async () => {
  const f = mountHook();
  const first = deferred<ReviewSelectionPreviewResult>();
  const second = deferred<ReviewSelectionPreviewResult>();
  f.render.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  const selection = { kind: 'range' as const, start: 2, end: 5 };
  try {
    await f.mount();
    act(() => f.api.open(selection));
    const firstSignal = f.render.mock.calls[0]![1].signal;
    expect(firstSignal.aborted).toBe(false);

    act(() => f.api.cancel());
    expect(firstSignal.aborted).toBe(true);
    expect(f.api.state.status).toBe('cancelled');

    // Stale completion from cancelled attempt never creates a URL or replaces state.
    await act(async () => {
      first.resolve(makeResult('stale.webm'));
      await first.promise;
    });
    expect(createUrlSpy).not.toHaveBeenCalled();
    expect(f.api.state.status).toBe('cancelled');

    act(() => f.api.retry());
    expect(f.api.state.status).toBe('pending');
    const fresh = makeResult('fresh.webm');
    await act(async () => {
      second.resolve(fresh);
      await second.promise;
    });
    expect(f.api.state).toMatchObject({ status: 'ready', file: fresh.file, url: 'blob:preview-1' });
  } finally {
    await f.unmount();
  }
});

it('waits for a cancelled render to drain when Retry is pressed immediately', async () => {
  const f = mountHook();
  const first = deferred<ReviewSelectionPreviewResult>();
  const fresh = makeResult('fresh.webm');
  f.render.mockReturnValueOnce(first.promise).mockResolvedValueOnce(fresh);
  try {
    await f.mount();
    act(() => f.api.open({ kind: 'range', start: 2, end: 5 }));
    act(() => f.api.cancel());
    act(() => f.api.retry());
    expect(f.render).toHaveBeenCalledOnce();

    await act(async () => {
      first.resolve(makeResult('superseded.webm'));
      await first.promise;
    });
    expect(f.render).toHaveBeenCalledTimes(2);
    expect(f.api.state).toMatchObject({ status: 'ready', file: fresh.file });
    expect(createUrlSpy).toHaveBeenCalledOnce();
  } finally {
    await f.unmount();
  }
});

it('surfaces blockers, failures, and download errors without losing ready bytes', async () => {
  const f = mountHook();
  const selection = { kind: 'range' as const, start: 0, end: 2 };
  const conflict = {
    regionId: 'z1',
    interval: { start: 0, end: 2 },
    time: 1,
    reason: 'dynamics' as const,
  };
  f.render
    .mockRejectedValueOnce(new QuickEditExportUnavailable(['camera-follow'], [], [conflict]))
    .mockRejectedValueOnce(new Error('encode failed'))
    .mockResolvedValueOnce(makeResult('ok.webm'));
  f.download.mockImplementationOnce(() => {
    throw new Error('download blocked');
  });
  try {
    await f.mount();
    await act(async () => {
      f.api.open(selection);
      await Promise.resolve();
    });
    expect(f.api.state).toMatchObject({
      status: 'blocked',
      reasons: ['camera-follow'],
      cameraConflicts: [conflict],
    });

    await act(async () => {
      f.api.open(selection);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(f.api.state).toMatchObject({ status: 'failed', failureCode: null });

    await act(async () => {
      f.api.retry();
      await Promise.resolve();
    });
    expect(f.api.state).toMatchObject({ status: 'ready', url: 'blob:preview-1' });

    act(() => f.api.download());
    expect(f.api.state).toMatchObject({
      status: 'ready',
      url: 'blob:preview-1',
      downloadState: 'failed',
    });
  } finally {
    await f.unmount();
  }
});

it('aborts and revokes once when sourceFile changes and ignores late failure from prior file', async () => {
  const fileA = new File(['a'], 'a.webm', { type: 'video/webm' });
  const fileB = new File(['b'], 'b.webm', { type: 'video/webm' });
  const f = mountHook(fileA);
  const job = deferred<ReviewSelectionPreviewResult>();
  f.render.mockReturnValueOnce(job.promise);
  try {
    await f.mount(fileA);
    act(() => f.api.open({ kind: 'range', start: 0, end: 2 }));
    const signal = f.render.mock.calls[0]![1].signal;

    await f.mount(fileB);
    expect(signal.aborted).toBe(true);
    expect(f.api.state.status).toBe('closed');

    await act(async () => {
      job.reject(new Error('late failure'));
      await job.promise.catch(() => undefined);
    });
    expect(f.api.state.status).toBe('closed');
  } finally {
    await f.unmount();
  }
});

it('drops a queued retry when closed before the prior cancellation drains', async () => {
  const f = mountHook();
  const first = deferred<ReviewSelectionPreviewResult>();
  f.render.mockReturnValueOnce(first.promise).mockResolvedValueOnce(makeResult('never.webm'));
  try {
    await f.mount();
    act(() => f.api.open({ kind: 'range', start: 2, end: 5 }));
    act(() => f.api.cancel());
    act(() => f.api.retry());
    act(() => f.api.close());
    expect(f.api.state.status).toBe('closed');
    expect(f.render).toHaveBeenCalledOnce();

    await act(async () => {
      first.resolve(makeResult('stale.webm'));
      await first.promise;
    });
    expect(f.render).toHaveBeenCalledOnce();
    expect(createUrlSpy).not.toHaveBeenCalled();
    expect(f.api.state.status).toBe('closed');
  } finally {
    await f.unmount();
  }
});

it('drains a cancelled render on close and reopen without resurrecting stale bytes', async () => {
  const f = mountHook();
  const first = deferred<ReviewSelectionPreviewResult>();
  const fresh = makeResult('reopened.webm');
  const nextSelection = { kind: 'range' as const, start: 4, end: 6 };
  f.render.mockReturnValueOnce(first.promise).mockResolvedValueOnce(fresh);
  try {
    await f.mount();
    act(() => f.api.open({ kind: 'range', start: 1, end: 3 }));
    act(() => f.api.close());
    act(() => f.api.open(nextSelection));
    expect(f.api.state.status).toBe('pending');
    expect(f.render).toHaveBeenCalledOnce();

    await act(async () => {
      first.resolve(makeResult('stale.webm'));
      await first.promise;
    });
    expect(f.render).toHaveBeenCalledTimes(2);
    expect(f.render).toHaveBeenLastCalledWith(nextSelection, expect.any(Object));
    expect(f.api.state).toMatchObject({ status: 'ready', file: fresh.file, url: 'blob:preview-1' });
    expect(createUrlSpy).toHaveBeenCalledOnce();
  } finally {
    await f.unmount();
  }
});

it('drops a queued retry when sourceFile switches before prior cancellation drains', async () => {
  const fileA = new File(['a'], 'a.webm', { type: 'video/webm' });
  const fileB = new File(['b'], 'b.webm', { type: 'video/webm' });
  const f = mountHook(fileA);
  const first = deferred<ReviewSelectionPreviewResult>();
  const fresh = makeResult('file-b.webm');
  f.render.mockReturnValueOnce(first.promise).mockResolvedValueOnce(fresh);
  try {
    await f.mount(fileA);
    act(() => f.api.open({ kind: 'range', start: 0, end: 2 }));
    act(() => f.api.cancel());
    act(() => f.api.retry());
    expect(f.render).toHaveBeenCalledOnce();

    await f.mount(fileB);
    expect(f.api.state.status).toBe('closed');

    await act(async () => {
      first.resolve(makeResult('stale-a.webm'));
      await first.promise;
    });
    expect(f.render).toHaveBeenCalledOnce();
    expect(createUrlSpy).not.toHaveBeenCalled();
    expect(f.api.state.status).toBe('closed');
  } finally {
    await f.unmount();
  }
});

it('restores focus once when a closed pending render drains and the trigger re-enables', async () => {
  const f = mountHook();
  const first = deferred<ReviewSelectionPreviewResult>();
  f.render.mockReturnValueOnce(first.promise);
  const trigger = document.createElement('button');
  document.body.appendChild(trigger);
  const focusSpy = vi.spyOn(trigger, 'focus');
  try {
    await f.mount();
    trigger.disabled = true;
    act(() => f.api.open({ kind: 'range', start: 2, end: 5 }, trigger));
    act(() => f.api.close());
    act(() => f.api.deferFocusRestore(trigger, document.body));

    expect(document.activeElement).not.toBe(trigger);
    expect(focusSpy).not.toHaveBeenCalled();

    // Render settles before React commits the re-enabled button attribute.
    await act(async () => {
      first.reject(new DOMException('Preview closed.', 'AbortError'));
      await first.promise.catch(() => undefined);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(document.activeElement).not.toBe(trigger);
    expect(focusSpy).not.toHaveBeenCalled();

    // Button becomes enabled on commit -> focus returns once.
    await act(async () => {
      trigger.disabled = false;
      await Promise.resolve();
    });
    expect(document.activeElement).toBe(trigger);
    expect(focusSpy).toHaveBeenCalledOnce();
  } finally {
    focusSpy.mockRestore();
    trigger.remove();
    await f.unmount();
  }
});

it('preserves new focus, modal or source during a pending dismissal', async () => {
  const fileA = new File(['a'], 'a.webm', { type: 'video/webm' });
  const fileB = new File(['b'], 'b.webm', { type: 'video/webm' });
  const f = mountHook(fileA);
  const trigger = document.createElement('button');
  const otherButton = document.createElement('button');
  const otherModal = document.createElement('dialog');
  document.body.append(trigger, otherButton, otherModal);
  try {
    await f.mount(fileA);

    // 1) User moves focus to another button before drain finishes.
    const first = deferred<ReviewSelectionPreviewResult>();
    f.render.mockReturnValueOnce(first.promise);
    trigger.disabled = true;
    act(() => f.api.open({ kind: 'range', start: 0, end: 2 }, trigger));
    act(() => f.api.close());
    act(() => f.api.deferFocusRestore(trigger, document.body));
    otherButton.focus();
    await act(async () => {
      first.reject(new DOMException('Preview closed.', 'AbortError'));
      await first.promise.catch(() => undefined);
      await Promise.resolve();
      await Promise.resolve();
      trigger.disabled = false;
      await Promise.resolve();
    });
    expect(document.activeElement).toBe(otherButton);

    // 2) Another modal opens before drain finishes.
    otherButton.blur();
    const second = deferred<ReviewSelectionPreviewResult>();
    f.render.mockReturnValueOnce(second.promise);
    trigger.disabled = true;
    act(() => f.api.open({ kind: 'range', start: 0, end: 2 }, trigger));
    act(() => f.api.close());
    act(() => f.api.deferFocusRestore(trigger, document.body));
    otherModal.setAttribute('open', '');
    await act(async () => {
      second.reject(new DOMException('Preview closed.', 'AbortError'));
      await second.promise.catch(() => undefined);
      await Promise.resolve();
      await Promise.resolve();
      trigger.disabled = false;
      await Promise.resolve();
    });
    expect(document.activeElement).not.toBe(trigger);
    otherModal.removeAttribute('open');

    // 3) Source switches before drain finishes.
    const third = deferred<ReviewSelectionPreviewResult>();
    f.render.mockReturnValueOnce(third.promise);
    trigger.disabled = true;
    act(() => f.api.open({ kind: 'range', start: 0, end: 2 }, trigger));
    act(() => f.api.close());
    act(() => f.api.deferFocusRestore(trigger, document.body));
    await f.mount(fileB);
    await act(async () => {
      third.reject(new DOMException('Preview disposed.', 'AbortError'));
      await third.promise.catch(() => undefined);
      await Promise.resolve();
      await Promise.resolve();
      trigger.disabled = false;
      await Promise.resolve();
    });
    expect(document.activeElement).not.toBe(trigger);
  } finally {
    trigger.remove();
    otherButton.remove();
    otherModal.remove();
    await f.unmount();
  }
});

it('stores typed enhancement failure codes for render-time translation and ignores stale errors', async () => {
  const f = mountHook();
  const stale = deferred<ReviewSelectionPreviewResult>();
  const fresh = makeResult('recovered.webm');
  const selection = { kind: 'range' as const, start: 0, end: 2 };
  f.render
    .mockRejectedValueOnce(new ExportEnhancementError('clark-x2', 'device-lost'))
    .mockReturnValueOnce(stale.promise)
    .mockResolvedValueOnce(fresh);
  try {
    await f.mount();
    act(() => f.api.open(selection));
    await vi.waitFor(() => {
      expect(f.api.state).toMatchObject({ status: 'failed', failureCode: 'device-lost' });
    });

    act(() => f.api.retry());
    act(() => f.api.close());
    await act(async () => {
      stale.reject(new ExportEnhancementError('clark-x2', 'unavailable'));
      await stale.promise.catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(f.api.state.status).toBe('closed');

    await act(async () => {
      f.api.open(selection);
      await Promise.resolve();
    });
    expect(f.api.state).toMatchObject({ status: 'ready', file: fresh.file });
  } finally {
    await f.unmount();
  }
});

it('synchronously invalidates ready preview on DB deletion and allows a fresh sourceFile', async () => {
  const fileA = new File(['a'], 'a.webm', { type: 'video/webm' });
  const fileB = new File(['b'], 'b.webm', { type: 'video/webm' });
  const f = mountHook(fileA);
  const readyA = makeResult('a-part.webm');
  const readyB = makeResult('b-part.webm');
  f.render.mockResolvedValueOnce(readyA).mockResolvedValueOnce(readyB);
  let priorDownloadOutcome:
    | ((outcome: 'complete' | 'interrupted' | 'unconfirmed') => void)
    | undefined;
  f.download.mockImplementationOnce((_file, _name, _release, _onErr, onState) => {
    priorDownloadOutcome = onState;
  });
  const pause = vi.fn();
  const closeDialog = vi.fn();
  const deleteDatabase = vi.fn(() => {
    const request = {} as IDBOpenDBRequest;
    queueMicrotask(() => request.onsuccess?.call(request, new Event('success')));
    return request;
  });
  vi.stubGlobal('indexedDB', { deleteDatabase });
  try {
    await f.mount(fileA);
    f.api.registerSurface({ pause, closeDialog });
    await act(async () => {
      f.api.open({ kind: 'range', start: 1, end: 3 });
      await Promise.resolve();
    });
    expect(f.api.state).toMatchObject({ status: 'ready', url: 'blob:preview-1' });

    // An explicit download admitted before deletion stays external; its late callback is fenced.
    act(() => f.api.download());
    expect(f.download).toHaveBeenCalledOnce();

    // Trigger DB deletion and check synchronous effects BEFORE React commit.
    let erasePromise!: Promise<void>;
    await act(async () => {
      erasePromise = eraseSniptaleDatabaseForPrivacyErasure();
      expect(pause).toHaveBeenCalledOnce();
      expect(closeDialog).toHaveBeenCalledOnce();
      expect(revokeUrlSpy).toHaveBeenCalledExactlyOnceWith('blob:preview-1');
      expect(f.api.shouldRestoreFocus()).toBe(false);
      // Stale download and reopen for invalidated File are blocked immediately before commit.
      f.api.download();
      f.api.open({ kind: 'range', start: 1, end: 3 });
      f.api.retry();
      await erasePromise;
    });
    expect(f.download).toHaveBeenCalledOnce();
    expect(f.render).toHaveBeenCalledOnce();
    expect(f.api.state.status).toBe('closed');

    // Old workspace still rendering the invalidated File remains blocked.
    act(() => f.api.open({ kind: 'range', start: 1, end: 3 }));
    act(() => priorDownloadOutcome?.('complete'));
    expect(f.render).toHaveBeenCalledOnce();
    expect(f.api.state.status).toBe('closed');

    // A fresh sourceFile identity can preview again and restores focus normally.
    await f.mount(fileB);
    expect(f.api.shouldRestoreFocus()).toBe(true);
    await act(async () => {
      f.api.open({ kind: 'range', start: 0, end: 2 });
      await Promise.resolve();
    });
    expect(f.render).toHaveBeenCalledTimes(2);
    expect(f.api.state).toMatchObject({
      status: 'ready',
      file: readyB.file,
      url: 'blob:preview-2',
    });

    await f.unmount();
    expect(revokeUrlSpy).toHaveBeenCalledTimes(2);
  } finally {
    await f.unmount();
  }
});

it('drops queued retries and cancels deferred focus on DB deletion without stealing focus', async () => {
  const fileA = new File(['a'], 'a.webm', { type: 'video/webm' });
  const fileB = new File(['b'], 'b.webm', { type: 'video/webm' });
  const f = mountHook(fileA);
  const first = deferred<ReviewSelectionPreviewResult>();
  const second = deferred<ReviewSelectionPreviewResult>();
  f.render
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise)
    .mockResolvedValueOnce(makeResult('never.webm'));
  const trigger = document.createElement('button');
  trigger.disabled = true;
  document.body.appendChild(trigger);
  const deleteDatabase = vi.fn(() => {
    const request = {} as IDBOpenDBRequest;
    queueMicrotask(() => request.onsuccess?.call(request, new Event('success')));
    return request;
  });
  vi.stubGlobal('indexedDB', { deleteDatabase });
  try {
    await f.mount(fileA);
    // 1) Deferred focus restoration is cancelled on DB deletion.
    act(() => f.api.open({ kind: 'range', start: 0, end: 2 }, trigger));
    act(() => f.api.close());
    act(() => f.api.deferFocusRestore(trigger, document.body));

    await act(async () => {
      await eraseSniptaleDatabaseForPrivacyErasure();
    });
    await act(async () => {
      first.reject(new DOMException('Preview closed.', 'AbortError'));
      await first.promise.catch(() => undefined);
      await Promise.resolve();
      await Promise.resolve();
      trigger.disabled = false;
      await Promise.resolve();
    });
    expect(document.activeElement).not.toBe(trigger);
    expect(f.render).toHaveBeenCalledOnce();
    expect(f.api.state.status).toBe('closed');

    // 2) Queued retry waiting on a cancelled render is dropped on DB deletion.
    await f.mount(fileB);
    act(() => f.api.open({ kind: 'range', start: 0, end: 2 }));
    act(() => f.api.cancel());
    act(() => f.api.retry());
    expect(f.render).toHaveBeenCalledTimes(2);
    await act(async () => {
      await eraseSniptaleDatabaseForPrivacyErasure();
    });
    await act(async () => {
      second.resolve(makeResult('stale.webm'));
      await second.promise;
    });
    expect(f.render).toHaveBeenCalledTimes(2);
    expect(createUrlSpy).not.toHaveBeenCalled();
    expect(f.api.state.status).toBe('closed');
  } finally {
    trigger.remove();
    await f.unmount();
  }
});

const profiles = [
  { version: 1, preset: 'quality', settings: { frameRate: 30 } },
  { version: 1, preset: 'compact', settings: { frameRate: 24 } },
] as const;
const compareRange = { kind: 'range', start: 1, end: 3 } as const;
function makeComparison() {
  return { ...makeResult('A.webm'), comparison: { profiles, second: makeResult('B.webm') } };
}
it('keeps download callbacks on the chosen variant and releases both URLs on deletion and recreation', async () => {
  const f = mountHook();
  const result = makeComparison();
  f.render.mockResolvedValue(result);
  vi.stubGlobal('indexedDB', {
    deleteDatabase: () => {
      const request = {} as IDBOpenDBRequest;
      queueMicrotask(() => request.onsuccess?.call(request, new Event('success')));
      return request;
    },
  });
  try {
    await f.mount();
    await act(async () => f.api.open(compareRange, null, undefined, profiles));
    expect(f.api.state).toMatchObject({
      status: 'ready',
      url: 'blob:preview-1',
      comparison: { active: 'A' },
    });
    act(() => f.api.switchSample('B'));
    act(() => f.api.download());
    expect(f.download).toHaveBeenCalledWith(
      result.comparison.second.file,
      'B.webm',
      undefined,
      undefined,
      expect.any(Function)
    );
    act(() => f.api.switchSample('A'));
    act(() => f.download.mock.calls[0]![4]?.('interrupted'));
    expect(f.api.state).toMatchObject({
      downloadState: 'idle',
      comparison: { other: { downloadState: 'failed' } },
    });
    act(() => f.api.switchSample('B'));
    expect(f.api.state).toMatchObject({ downloadState: 'failed', url: 'blob:preview-2' });
    await act(async () => {
      await eraseSniptaleDatabaseForPrivacyErasure();
    });
    expect(f.api.state.status).toBe('closed');
    expect(revokeUrlSpy.mock.calls).toEqual([['blob:preview-1'], ['blob:preview-2']]);
    await act(async () => f.api.retry());
    expect(f.render).toHaveBeenCalledOnce();
    await f.mount(new File(['replacement'], 'source.webm'));
    await act(async () => f.api.open(compareRange, null, undefined, profiles));
    act(() => f.download.mock.calls[0]![4]?.('complete'));
    expect(f.api.state).toMatchObject({
      status: 'ready',
      url: 'blob:preview-3',
      downloadState: 'idle',
    });
    await f.mount(new File(['another'], 'source.webm'));
    expect(revokeUrlSpy).toHaveBeenCalledTimes(4);
  } finally {
    await f.unmount();
  }
});
it('rolls back a failed URL pair, retries both profiles and never publishes a cancelled comparison', async () => {
  const f = mountHook();
  const pending = deferred<ReviewSelectionPreviewResult>();
  f.render.mockReturnValueOnce(pending.promise).mockResolvedValue(makeComparison());
  createUrlSpy.mockReturnValueOnce('blob:first').mockImplementationOnce(() => {
    throw Error('second');
  });
  try {
    await f.mount();
    act(() => f.api.open(compareRange, null, undefined, profiles));
    act(() => f.api.cancel());
    await act(async () => {
      pending.resolve(makeComparison());
      await pending.promise;
    });
    expect(createUrlSpy).not.toHaveBeenCalled();
    await act(async () => f.api.retry());
    expect(f.api.state.status).toBe('failed');
    expect(revokeUrlSpy).toHaveBeenCalledExactlyOnceWith('blob:first');
    await act(async () => f.api.retry());
    expect(f.render.mock.calls.map((call) => call[1].compare)).toEqual([
      profiles,
      profiles,
      profiles,
    ]);
    expect(f.api.state).toMatchObject({ status: 'ready', comparison: { active: 'A' } });
    act(() => f.api.close());
    expect(revokeUrlSpy).toHaveBeenCalledTimes(3);
    f.render.mockResolvedValueOnce(makeResult('simple.webm'));
    await act(async () => f.api.open(compareRange));
    expect(f.render.mock.calls.at(-1)![1].compare).toBeUndefined();
    expect(f.api.state).not.toHaveProperty('comparison');
  } finally {
    await f.unmount();
  }
});
