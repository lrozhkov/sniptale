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
