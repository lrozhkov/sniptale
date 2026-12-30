// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const pinSessionMocks = vi.hoisted(() => ({
  load: vi.fn(),
  write: vi.fn(),
  writeVisibility: vi.fn(),
}));

vi.mock('./pin-session', () => ({
  loadContentPinToTabSessionState: pinSessionMocks.load,
  readContentPinToTabSessionState: () => false,
  writeContentPinToTabSessionState: pinSessionMocks.write,
  writeContentPinToTabToolbarVisibilityState: pinSessionMocks.writeVisibility,
}));

import { useContentSurfaceState } from './surface';

let container: HTMLDivElement | null = null;
let root: Root | null = null;
let latestState: ReturnType<typeof useContentSurfaceState> | null = null;

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

function Harness({ host }: { host: 'content' | 'viewer' }) {
  latestState = useContentSurfaceState(host);
  return null;
}

function getLatestState() {
  expect(latestState).not.toBeNull();
  return latestState as ReturnType<typeof useContentSurfaceState>;
}

async function renderHarness(host: 'content' | 'viewer' = 'content') {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  await act(async () => {
    root?.render(<Harness host={host} />);
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  pinSessionMocks.load.mockReset();
  pinSessionMocks.load.mockResolvedValue({
    pinToTab: false,
    pinToTabAvailable: true,
    toolbarVisible: true,
  });
  pinSessionMocks.write.mockReset();
  pinSessionMocks.write.mockImplementation(async (value: boolean) => ({
    pinToTabAvailable: true,
    status: 'acknowledged',
    value,
  }));
  pinSessionMocks.writeVisibility.mockReset();
  pinSessionMocks.writeVisibility.mockResolvedValue(undefined);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  latestState = null;
  vi.unstubAllGlobals();
});

it('keeps viewer toolbar visibility local without waking a content pin session', async () => {
  await renderHarness('viewer');
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
    expect(await getLatestState().setPinToTab(true)).toBe(false);
    getLatestState().setPinnedToolbarVisible(true);
  });
  expect(getLatestState().isToolbarVisible).toBe(true);
  act(() => getLatestState().setPinnedToolbarVisible(false));
  expect(getLatestState().isToolbarVisible).toBe(false);
  expect(getLatestState().pinToTabAvailable).toBe(false);
  expect(pinSessionMocks.load).not.toHaveBeenCalled();
  expect(pinSessionMocks.write).not.toHaveBeenCalled();
  expect(pinSessionMocks.writeVisibility).not.toHaveBeenCalled();
});

it('rolls the optimistic pin toggle back when background persistence fails', async () => {
  pinSessionMocks.write.mockRejectedValueOnce(new Error('runtime unavailable'));
  await renderHarness();

  act(() => {
    getLatestState().setPinToTab(true);
  });
  expect(getLatestState().pinToTab).toBe(true);

  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

  expect(getLatestState().pinToTab).toBe(false);
});

it('reports whether the background confirmed a pin request before dependent work proceeds', async () => {
  await renderHarness();
  expect(getLatestState().pinToTabConfirmed).toBe(false);

  let accepted = false;
  await act(async () => {
    accepted = await getLatestState().setPinToTab(true);
  });
  expect(accepted).toBe(true);
  expect(getLatestState().pinToTabConfirmed).toBe(true);

  pinSessionMocks.write.mockResolvedValueOnce({
    pinToTabAvailable: false,
    status: 'acknowledged',
    value: false,
  });
  await act(async () => {
    accepted = await getLatestState().setPinToTab(true);
  });
  expect(accepted).toBe(false);
  expect(getLatestState().pinToTab).toBe(false);
  expect(getLatestState().pinToTabConfirmed).toBe(false);
});

it('keeps an optimistic pin unconfirmed until the background responds', async () => {
  const pending = createDeferred<{
    pinToTabAvailable: boolean;
    status: 'acknowledged';
    value: boolean;
  }>();
  pinSessionMocks.write.mockReturnValueOnce(pending.promise);
  await renderHarness();

  let result: Promise<boolean> | undefined;
  act(() => {
    result = getLatestState().setPinToTab(true);
  });
  expect(getLatestState().pinToTab).toBe(true);
  expect(getLatestState().pinToTabConfirmed).toBe(false);

  await act(async () => {
    pending.resolve({ pinToTabAvailable: true, status: 'acknowledged', value: true });
    expect(await result).toBe(true);
  });
  expect(getLatestState().pinToTabConfirmed).toBe(true);
});

it('does not accept an acknowledged pin superseded by a later request', async () => {
  const pending = createDeferred<{
    pinToTabAvailable: boolean;
    status: 'acknowledged';
    value: boolean;
  }>();
  pinSessionMocks.write.mockReturnValueOnce(pending.promise);
  await renderHarness();

  let first: Promise<boolean> | undefined;
  let second: Promise<boolean> | undefined;
  act(() => {
    first = getLatestState().setPinToTab(true);
    second = getLatestState().setPinToTab(false);
  });
  await act(async () => {
    pending.resolve({ pinToTabAvailable: true, status: 'acknowledged', value: true });
    expect(await first).toBe(false);
    expect(await second).toBe(true);
  });
  expect(getLatestState().pinToTabConfirmed).toBe(false);
});

it('refreshes pin availability when the tab regains focus after permission changes', async () => {
  pinSessionMocks.load
    .mockResolvedValueOnce({ pinToTab: true, pinToTabAvailable: true })
    .mockResolvedValueOnce({ pinToTab: false, pinToTabAvailable: false });
  await renderHarness();

  expect(getLatestState().pinToTab).toBe(true);
  expect(getLatestState().pinToTabAvailable).toBe(true);

  await act(async () => {
    window.dispatchEvent(new Event('focus'));
    await Promise.resolve();
    await Promise.resolve();
  });

  expect(getLatestState().pinToTab).toBe(false);
  expect(getLatestState().pinToTabAvailable).toBe(false);
});

it('does not let a focus refresh started during a write overwrite its newer acknowledgement', async () => {
  const write = createDeferred<{
    pinToTabAvailable: boolean;
    status: 'acknowledged';
    value: boolean;
  }>();
  const staleRefresh = createDeferred<{ pinToTab: boolean; pinToTabAvailable: boolean }>();
  pinSessionMocks.load
    .mockResolvedValueOnce({ pinToTab: false, pinToTabAvailable: true })
    .mockReturnValueOnce(staleRefresh.promise);
  pinSessionMocks.write.mockReturnValueOnce(write.promise);
  await renderHarness();

  act(() => {
    getLatestState().setPinToTab(true);
  });
  act(() => {
    window.dispatchEvent(new Event('focus'));
  });

  await act(async () => {
    write.resolve({ pinToTabAvailable: true, status: 'acknowledged', value: true });
    await Promise.resolve();
  });
  await act(async () => {
    staleRefresh.resolve({ pinToTab: false, pinToTabAvailable: false });
    await Promise.resolve();
  });

  expect(getLatestState().pinToTab).toBe(true);
  expect(getLatestState().pinToTabAvailable).toBe(true);
});

it('does not let a focus refresh restore stale visibility while collapse persistence is pending', async () => {
  const visibilityWrite = createDeferred<void>();
  const staleRefresh = createDeferred<{
    pinToTab: boolean;
    pinToTabAvailable: boolean;
    toolbarVisible: boolean;
  }>();
  pinSessionMocks.load
    .mockResolvedValueOnce({
      pinToTab: true,
      pinToTabAvailable: true,
      toolbarVisible: true,
    })
    .mockReturnValueOnce(staleRefresh.promise);
  pinSessionMocks.writeVisibility.mockReturnValueOnce(visibilityWrite.promise);
  await renderHarness();

  act(() => {
    getLatestState().setPinnedToolbarVisible(false);
    window.dispatchEvent(new Event('focus'));
  });
  expect(getLatestState().isToolbarVisible).toBe(false);

  await act(async () => {
    staleRefresh.resolve({
      pinToTab: true,
      pinToTabAvailable: true,
      toolbarVisible: true,
    });
    await Promise.resolve();
  });
  await act(async () => {
    visibilityWrite.resolve(undefined);
    await Promise.resolve();
  });

  expect(getLatestState().isToolbarVisible).toBe(false);
});

it('reconciles an optimistic pin with the authoritative background value', async () => {
  pinSessionMocks.write.mockResolvedValueOnce({
    pinToTabAvailable: true,
    status: 'acknowledged',
    value: false,
  });
  await renderHarness();

  act(() => {
    getLatestState().setPinToTab(true);
  });

  await act(async () => {
    await Promise.resolve();
  });

  expect(getLatestState().pinToTab).toBe(false);
});

it('rolls back to confirmed authority when a superseded optimistic write is followed by failure', async () => {
  pinSessionMocks.write
    .mockResolvedValueOnce({ status: 'superseded' })
    .mockRejectedValueOnce(new Error('runtime unavailable'));
  await renderHarness();

  act(() => {
    getLatestState().setPinToTab(true);
    getLatestState().setPinToTab(false);
  });

  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

  expect(getLatestState().pinToTab).toBe(false);
});

it('does not treat a superseded acknowledgement as the confirmed current pin', async () => {
  pinSessionMocks.write
    .mockResolvedValueOnce({ pinToTabAvailable: true, status: 'acknowledged', value: true })
    .mockRejectedValueOnce(new Error('runtime unavailable'));
  await renderHarness();

  act(() => {
    getLatestState().setPinToTab(true);
    getLatestState().setPinToTab(false);
  });

  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

  expect(getLatestState().pinToTab).toBe(false);
  expect(getLatestState().pinToTabConfirmed).toBe(false);
});

it('rolls an optimistic toolbar show back when visibility persistence fails', async () => {
  pinSessionMocks.writeVisibility.mockRejectedValueOnce(new Error('runtime unavailable'));
  await renderHarness();

  act(() => {
    getLatestState().setPinnedToolbarVisible(true);
  });
  expect(getLatestState().isToolbarVisible).toBe(true);

  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

  expect(getLatestState().isToolbarVisible).toBe(false);
});

it('rolls an optimistic toolbar hide back when visibility persistence fails', async () => {
  pinSessionMocks.writeVisibility.mockRejectedValueOnce(new Error('runtime unavailable'));
  await renderHarness();
  act(() => {
    getLatestState().setIsToolbarVisible(true);
  });

  act(() => {
    getLatestState().setPinnedToolbarVisible(false);
  });
  expect(getLatestState().isToolbarVisible).toBe(false);

  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

  expect(getLatestState().isToolbarVisible).toBe(true);
});

it('rolls overlapping visibility failures back to the last confirmed state', async () => {
  pinSessionMocks.writeVisibility
    .mockRejectedValueOnce(new Error('first runtime failure'))
    .mockRejectedValueOnce(new Error('second runtime failure'));
  await renderHarness();
  act(() => {
    getLatestState().setIsToolbarVisible(true);
  });

  act(() => {
    getLatestState().setPinnedToolbarVisible(false);
    getLatestState().setPinnedToolbarVisible(true);
  });

  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });

  expect(getLatestState().isToolbarVisible).toBe(true);
});

it('uses a stale successful visibility acknowledgement when the current write fails', async () => {
  const hide = createDeferred<void>();
  const show = createDeferred<void>();
  pinSessionMocks.writeVisibility
    .mockReturnValueOnce(hide.promise)
    .mockReturnValueOnce(show.promise);
  await renderHarness();
  act(() => {
    getLatestState().setIsToolbarVisible(true);
  });

  act(() => {
    getLatestState().setPinnedToolbarVisible(false);
    getLatestState().setPinnedToolbarVisible(true);
  });
  await act(async () => {
    hide.resolve(undefined);
    await Promise.resolve();
  });
  await act(async () => {
    show.reject(new Error('current visibility write failed'));
    await Promise.resolve();
  });

  expect(getLatestState().isToolbarVisible).toBe(false);
});

it('restores an automatic collapsed pin without granting confirmed auto-apply', async () => {
  pinSessionMocks.load.mockResolvedValueOnce({
    pinToTab: true,
    pinToTabAutomatic: true,
    pinToTabAvailable: true,
    toolbarVisible: false,
  });
  await renderHarness();
  expect(getLatestState().pinToTab).toBe(true);
  expect(getLatestState().pinToTabConfirmed).toBe(true);
  expect(getLatestState().pinToTabAutomaticallyConfirmed).toBe(true);
  expect(getLatestState().isToolbarVisible).toBe(false);
  pinSessionMocks.write.mockRejectedValueOnce(new Error('unpin failed'));
  await act(async () => {
    await getLatestState().setPinToTab(false);
  });
  expect(getLatestState().pinToTab).toBe(true);
  expect(getLatestState().pinToTabConfirmed).toBe(true);
  expect(getLatestState().pinToTabAutomaticallyConfirmed).toBe(true);
});

it('projects automatic collapse and its removal from acknowledged visibility writes', async () => {
  pinSessionMocks.writeVisibility.mockImplementation(async (visible, _source, onAccepted) => {
    onAccepted({
      pinToTab: !visible,
      pinToTabAutomatic: !visible,
      pinToTabAvailable: true,
      toolbarVisible: visible,
    });
  });
  await renderHarness();
  act(() => getLatestState().setIsToolbarVisible(true));
  await act(async () => getLatestState().setPinnedToolbarVisible(false));
  expect(getLatestState().pinToTab).toBe(true);
  expect(getLatestState().pinToTabConfirmed).toBe(true);
  expect(getLatestState().pinToTabAutomaticallyConfirmed).toBe(true);
  await act(async () => getLatestState().setPinnedToolbarVisible(true));
  expect(getLatestState().pinToTab).toBe(false);
  expect(getLatestState().isToolbarVisible).toBe(true);
});

it('does not let an older visibility acknowledgement replace a newer explicit pin', async () => {
  let acknowledge:
    | ((state: { pinToTab: boolean; pinToTabAvailable: boolean; toolbarVisible: boolean }) => void)
    | undefined;
  const pending = createDeferred<void>();
  pinSessionMocks.writeVisibility.mockImplementationOnce((_value, _source, onAccepted) => {
    acknowledge = onAccepted;
    return pending.promise;
  });
  await renderHarness();
  act(() => getLatestState().setPinnedToolbarVisible(false));
  await act(async () => {
    await getLatestState().setPinToTab(true);
  });
  await act(async () => {
    acknowledge?.({ pinToTab: false, pinToTabAvailable: true, toolbarVisible: false });
    pending.resolve(undefined);
  });
  expect(getLatestState().pinToTab).toBe(true);
  expect(getLatestState().pinToTabConfirmed).toBe(true);
});

it('keeps the effective release guard until an automatic unpin is acknowledged', async () => {
  pinSessionMocks.load.mockResolvedValueOnce({
    pinToTab: true,
    pinToTabAutomatic: true,
    pinToTabAvailable: true,
    toolbarVisible: false,
  });
  await renderHarness();
  const pending = createDeferred<{
    status: 'acknowledged';
    value: boolean;
    pinToTabAvailable: boolean;
  }>();
  pinSessionMocks.write.mockReturnValueOnce(pending.promise);
  let unpin: Promise<boolean> | undefined;
  act(() => {
    unpin = getLatestState().setPinToTab(false);
  });
  expect(getLatestState().pinToTab).toBe(false);
  expect(getLatestState().pinToTabConfirmed).toBe(true);
  expect(getLatestState().pinToTabAutomaticallyConfirmed).toBe(true);
  await act(async () => {
    pending.resolve({ status: 'acknowledged', value: false, pinToTabAvailable: true });
    await unpin;
  });
  expect(getLatestState().pinToTabConfirmed).toBe(false);
  expect(getLatestState().pinToTabAutomaticallyConfirmed).toBeUndefined();
});
