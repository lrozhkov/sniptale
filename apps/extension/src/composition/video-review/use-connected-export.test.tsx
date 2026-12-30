// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { useConnectedExport } from './use-connected-export';
import type { VideoClient } from './export-contract';

const request = { destination: 'download', settings: { frameRate: 30 } } as const;
const running = { request, id: 'render', phase: 'exporting', version: 'v', progress: 40 };
const ready = {
  ...running,
  phase: 'ready',
  receipt: { filename: 'result.mp4', mediaId: 'clip' },
  retained: { id: 'render', filename: 'result.mp4' },
};
let root: Root;
let api: NonNullable<ReturnType<typeof useConnectedExport>>;
async function mount(call: VideoClient['call']) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const client = { call, version: () => 'v' };
  function Observer() {
    api = useConnectedExport(client)!;
    return null;
  }
  root = createRoot(document.createElement('div'));
  await act(async () => root.render(<Observer />));
}
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('ignores a late response and allows explicit download after reconnect', async () => {
  const delayed = Promise.withResolvers<unknown>();
  const call = vi
    .fn()
    .mockReturnValueOnce(delayed.promise)
    .mockResolvedValueOnce(ready)
    .mockResolvedValue({ id: 'ticket' });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  await mount(call);
  await act(async () => {
    window.dispatchEvent(new Event('sniptale-video-status'));
  });
  await act(async () => {
    delayed.resolve(running);
  });
  expect(api.view.completion?.mediaId).toBe('clip');
  expect(click).not.toHaveBeenCalled();
  await act(async () => api.start(request));
  expect(call).toHaveBeenLastCalledWith({ kind: 'video-file', id: 'render' });
  api.view.retained?.download();
  await act(async () => api.view.dismissCompletion());
  expect(click).toHaveBeenCalledTimes(2);
  expect(api.view.completion).toBeNull();
});

it('polls only the active job and respects cancellation', async () => {
  vi.useFakeTimers();
  const call = vi
    .fn()
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(running)
    .mockResolvedValueOnce(running)
    .mockResolvedValueOnce(undefined)
    .mockResolvedValue({ ...running, phase: 'cancelled' });
  await mount(call);
  await act(async () => api.start(request));
  expect(api.view.phase).toBe('exporting');
  api.view.cancel();
  expect(call).toHaveBeenLastCalledWith({ kind: 'video-cancel', id: 'render' });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1200);
  });
  expect(api.view.phase).toBe('idle');
  expect(call).toHaveBeenCalledTimes(5);
});

it('reports failed admission and fetches a preview only for the matching job', async () => {
  vi.useFakeTimers();
  const call = vi
    .fn()
    .mockRejectedValueOnce(Error('lost'))
    .mockRejectedValueOnce(Error('busy'))
    .mockResolvedValueOnce(running)
    .mockResolvedValueOnce(ready)
    .mockResolvedValueOnce({ id: 'ticket' });
  const fetcher = vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(['clip']) });
  vi.stubGlobal('fetch', fetcher);
  await mount(call);
  await act(async () => api.start(request));
  expect(api.view.failed).toBe(true);
  const signal = new AbortController().signal;
  const onProgress = vi.fn();
  const preview = api.preview({ ...request, destination: 'preview' }, { signal, onProgress });
  await vi.advanceTimersByTimeAsync(400);
  expect((await preview).file.name).toBe('result.mp4');
  expect(onProgress).toHaveBeenCalledWith(40);
  expect(fetcher).toHaveBeenCalledWith('/download/ticket', { signal, redirect: 'error' });
  call.mockResolvedValueOnce(running).mockResolvedValueOnce({ ...ready, id: 'other' });
  const stale = expect(
    api.preview({ ...request, destination: 'preview' }, { signal })
  ).rejects.toThrow('stale');
  await vi.advanceTimersByTimeAsync(400);
  await stale;
  expect(fetcher).toHaveBeenCalledOnce();
});

it('handles connected material download reuse and exposes material errorCode on failure', async () => {
  const materialRequest = {
    destination: 'download' as const,
    material: { kind: 'frame' as const, time: 2.5 },
  };
  const readyMaterial = {
    id: 'mat-1',
    version: 'v',
    request: materialRequest,
    phase: 'ready' as const,
    progress: 100,
    estimate: null,
    receipt: { filename: 'clip-frame-2-500.png', mediaId: null },
    retained: { id: 'mat-1', filename: 'clip-frame-2-500.png' },
  };
  const failedAudio = {
    id: 'mat-2',
    version: 'v',
    request: {
      destination: 'download' as const,
      material: { kind: 'audio' as const, scope: 'full' as const },
    },
    phase: 'failed' as const,
    progress: 0,
    estimate: null,
    errorCode: 'no-audio',
  };
  const call = vi
    .fn()
    .mockResolvedValueOnce(readyMaterial)
    .mockResolvedValueOnce({ id: 'grant-mat-1' })
    .mockResolvedValueOnce(failedAudio)
    .mockResolvedValueOnce(failedAudio);
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  await mount(call);
  await act(async () => api.start(materialRequest));
  expect(call).toHaveBeenCalledWith({ kind: 'video-file', id: 'mat-1' });
  expect(click).toHaveBeenCalledOnce();
  await act(async () =>
    api.start({ destination: 'download', material: { kind: 'audio', scope: 'full' } })
  );
  expect(api.view.failed).toBe(true);
  expect(api.view.errorCode).toBe('no-audio');
});

it('reuses a download only when the preset and target also match the completed job', async () => {
  const completed = { ...request, render: { preset: 'size', targetBytes: 400000 } } as const;
  const call = vi
    .fn()
    .mockResolvedValueOnce({ ...ready, request: completed })
    .mockResolvedValueOnce({ id: 'ticket' })
    .mockResolvedValueOnce(running)
    .mockResolvedValueOnce(null);
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  await mount(call);
  await act(async () => api.start(completed));
  expect(click).toHaveBeenCalledOnce();
  const smaller = { ...request, render: { preset: 'size', targetBytes: 280000 } } as const;
  await act(async () => api.start(smaller));
  expect(call).toHaveBeenCalledWith({ kind: 'video-start', input: smaller });
  expect(click).toHaveBeenCalledOnce();
});

it('refuses another version before launch, and cancels a stale comparison before requesting a file grant', async () => {
  const selected = {
    ...request,
    destination: 'preview',
    selection: { kind: 'range', start: 1, end: 3 },
  } as const;
  const options = { signal: new AbortController().signal };
  const call = vi
    .fn()
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ ...running, request: selected, version: 'v2' })
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce({ ...ready, request: selected })
    .mockResolvedValueOnce({ id: 'ticket' });
  await mount(call);
  await expect(api.preview(selected, options, 'stale')).rejects.toThrow('stale');
  expect(call).toHaveBeenCalledOnce();
  await expect(api.preview(selected, options, 'v')).rejects.toThrow('stale');
  expect(call).toHaveBeenLastCalledWith({ kind: 'video-cancel', id: running.id });
  expect(call).not.toHaveBeenCalledWith({ kind: 'video-file', id: running.id });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true, blob: async () => new Blob(['encoded']) }))
  );
  const value = await api.preview(selected, options, 'v');
  expect(value.file.name).toBe('result.mp4');
  expect(value.file.size).toBe(7);
});

it('drops a connected sample when the page revision changes during file retrieval', async () => {
  const grant = Promise.withResolvers<Response>();
  const fetchStarted = Promise.withResolvers<void>();
  vi.stubGlobal(
    'fetch',
    vi.fn(() => {
      fetchStarted.resolve();
      return grant.promise;
    })
  );
  const call = vi
    .fn()
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(ready)
    .mockResolvedValueOnce({ id: 'ticket' });
  const client = { call, version: vi.fn(() => 'v') };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  function Connected() {
    api = useConnectedExport(client)!;
    return null;
  }
  root = createRoot(document.createElement('div'));
  await act(async () => root.render(<Connected />));
  const value = api.preview(
    { ...request, destination: 'preview', selection: { kind: 'range', start: 1, end: 3 } },
    { signal: new AbortController().signal },
    'v'
  );
  await fetchStarted.promise;
  client.version.mockReturnValue('v2');
  grant.resolve(new Response(new Blob(['encoded'])));
  await expect(value).rejects.toThrow('stale');
});
