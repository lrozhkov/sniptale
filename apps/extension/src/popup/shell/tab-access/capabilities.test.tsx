// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  get: vi.fn(),
  activated: vi.fn(),
  updated: vi.fn(),
  resolveLibraryToolFrame: vi.fn(),
  getCapabilities: vi.fn((tab: { id?: number } | null) => {
    const supported: { reason: string | null; supported: boolean } = {
      reason: null,
      supported: true,
    };
    return {
      tabId: tab?.id ?? null,
      url: null as string | null,
      title: null as string | null,
      isRestrictedPage: false,
      restrictedPageLabel: null as string | null,
      screenshotMode: supported,
      quickActions: supported,
      export: supported,
      videoByMode: {
        TAB: supported,
        TAB_CROP: supported,
        CAMERA: supported,
        SCREEN: supported,
      },
    };
  }),
}));

vi.mock('@sniptale/platform/browser/tabs', () => ({
  browserTabs: {
    query: mocks.query,
    get: mocks.get,
    subscribeToActivated: (listener: () => void) => {
      mocks.activated(listener);
      return vi.fn();
    },
    subscribeToUpdated: (listener: (...args: unknown[]) => void) => {
      mocks.updated(listener);
      return vi.fn();
    },
  },
}));
vi.mock('@sniptale/platform/browser/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/platform/browser/runtime')>()),
  runtimeInfo: { getURL: (path: string) => `chrome-extension://test/${path}` },
}));
vi.mock('../../../platform/navigation/extension-pages/library-frame', () => ({
  resolveLibraryToolFrame: mocks.resolveLibraryToolFrame,
}));
vi.mock('../../../features/tab-capabilities/capabilities', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../features/tab-capabilities/capabilities')>()),
  getTabCapabilities: mocks.getCapabilities,
}));

beforeEach(() => vi.clearAllMocks());

it('projects an open archive for popup tools and restores Library restrictions on focus', async () => {
  const tab = { id: 33, url: 'chrome-extension://test/apps/extension/src/gallery/index.html' };
  const url =
    'chrome-extension://test/apps/extension/src/web-snapshot-viewer/index.html?snapshotId=one';
  mocks.query.mockResolvedValue([tab]);
  mocks.resolveLibraryToolFrame
    .mockResolvedValueOnce({ documentId: 'current', frameId: 2, url })
    .mockResolvedValueOnce(null);
  const { useActiveTabCapabilities } = await import('./capabilities');
  function Harness() {
    return <div>{useActiveTabCapabilities().url}</div>;
  }
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () => root.render(<Harness />));
  expect(mocks.resolveLibraryToolFrame).toHaveBeenCalledWith(33, 'archive');
  expect(mocks.getCapabilities).toHaveBeenLastCalledWith({ id: 33, url });
  expect(container.textContent).toBe(tab.url);
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
  });
  expect(mocks.getCapabilities).toHaveBeenLastCalledWith(tab);
  act(() => root.unmount());
});

it('keeps launch capabilities bound to the selected source when another tab is active', async () => {
  mocks.query.mockResolvedValue([{ id: 99 }]);
  mocks.get.mockResolvedValue({ id: 21 });
  const { useActiveTabCapabilities } = await import('./capabilities');
  function Harness() {
    const capabilities = useActiveTabCapabilities(21);
    return <div>{capabilities.tabId}</div>;
  }
  const container = document.createElement('div');
  const root = createRoot(container);
  act(() => root.render(<Harness />));
  await vi.waitFor(() => expect(container.textContent).toBe('21'));
  expect(mocks.get).toHaveBeenCalledWith(21);
  expect(mocks.query).not.toHaveBeenCalled();
  const listener = mocks.updated.mock.calls[0]?.[0];
  mocks.get.mockClear();
  await act(async () => listener(21, { url: 'chrome://settings' }, { active: false }));
  expect(mocks.get).toHaveBeenCalledExactlyOnceWith(21);
  mocks.get.mockClear();
  await act(async () => listener(99, { url: 'https://decoy.test' }, { active: true }));
  expect(mocks.get).not.toHaveBeenCalled();
  act(() => root.unmount());
});

it('loads capabilities only for a mounted route and refreshes on active-tab changes', async () => {
  mocks.query.mockResolvedValue([{ id: 3 }]);
  const { useActiveTabCapabilities } = await import('./capabilities');
  function Harness() {
    const capabilities = useActiveTabCapabilities();
    return <div data-testid="tab">{capabilities.tabId ?? 'none'}</div>;
  }
  const container = document.createElement('div');
  const root = createRoot(container);
  act(() => root.render(<Harness />));
  await vi.waitFor(() =>
    expect(container.querySelector('[data-testid="tab"]')?.textContent).toBe('3')
  );
  expect(mocks.query).toHaveBeenCalledTimes(1);
  const listener = mocks.activated.mock.calls[0]?.[0] as () => void;
  listener();
  await vi.waitFor(() => expect(mocks.query).toHaveBeenCalledTimes(2));
  act(() => root.unmount());
});

it('falls back safely after a query failure and ignores irrelevant tab updates', async () => {
  mocks.query.mockRejectedValue(new Error('unavailable'));
  const { useActiveTabCapabilities } = await import('./capabilities');
  function Harness() {
    return <div>{useActiveTabCapabilities().tabId ?? 'none'}</div>;
  }
  const root = createRoot(document.createElement('div'));
  act(() => root.render(<Harness />));
  await vi.waitFor(() => expect(mocks.query).toHaveBeenCalled());
  const listener = mocks.updated.mock.calls[0]?.[0] as (
    id: number,
    change: { status?: string; url?: string },
    tab: { active: boolean }
  ) => void;
  listener(1, {}, { active: false });
  expect(mocks.query).toHaveBeenCalledTimes(1);
  await act(async () => listener(1, { status: 'complete' }, { active: true }));
  await vi.waitFor(() => expect(mocks.query).toHaveBeenCalledTimes(2));
  await act(async () => listener(1, { url: 'https://example.com' }, { active: true }));
  await vi.waitFor(() => expect(mocks.query).toHaveBeenCalledTimes(3));
  act(() => root.unmount());
});

it('skips identical capabilities but reacts to tab, availability and locale changes', async () => {
  mocks.query.mockResolvedValue([{ id: 7 }]);
  const { useActiveTabCapabilities } = await import('./capabilities');
  let renderCount = 0;
  function Harness() {
    renderCount += 1;
    const capabilities = useActiveTabCapabilities();
    return (
      <div>
        {capabilities.tabId ?? 'none'}|{capabilities.title ?? ''}|
        {String(capabilities.screenshotMode.supported)}|{capabilities.screenshotMode.reason ?? ''}|
        {capabilities.restrictedPageLabel ?? ''}|{capabilities.videoByMode.TAB.reason ?? ''}
      </div>
    );
  }
  const container = document.createElement('div');
  const root = createRoot(container);
  act(() => root.render(<Harness />));
  await vi.waitFor(() => expect(container.textContent).toBe('7||true|||'));
  expect(renderCount).toBe(2);

  const onActivated = mocks.activated.mock.calls[0]?.[0] as () => void;
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
    await Promise.resolve();
  });
  await act(async () => {
    onActivated();
    await Promise.resolve();
  });
  expect(mocks.query).toHaveBeenCalledTimes(3);
  expect(renderCount).toBe(2);

  const base = mocks.getCapabilities({ id: 7 });
  mocks.getCapabilities.mockReturnValueOnce({
    ...base,
    title: 'Updated title',
  });
  await act(async () => {
    onActivated();
    await Promise.resolve();
  });
  expect(container.textContent).toBe('7|Updated title|true|||');
  expect(renderCount).toBe(3);

  mocks.getCapabilities.mockReturnValueOnce({
    ...base,
    title: 'Updated title',
    isRestrictedPage: true,
    restrictedPageLabel: 'Browser page',
    screenshotMode: { supported: false, reason: 'Unavailable in EN' },
    videoByMode: {
      ...base.videoByMode,
      TAB: { supported: false, reason: 'Tab capture unavailable in EN' },
    },
  });
  await act(async () => {
    onActivated();
    await Promise.resolve();
  });
  expect(container.textContent).toBe(
    '7|Updated title|false|Unavailable in EN|Browser page|Tab capture unavailable in EN'
  );
  expect(renderCount).toBe(4);

  mocks.getCapabilities.mockReturnValueOnce({
    ...base,
    title: 'Updated title',
    isRestrictedPage: true,
    restrictedPageLabel: 'Страница браузера',
    screenshotMode: { supported: false, reason: 'Недоступно в RU' },
    videoByMode: {
      ...base.videoByMode,
      TAB: { supported: false, reason: 'Запись вкладки недоступна в RU' },
    },
  });
  await act(async () => {
    onActivated();
    await Promise.resolve();
  });
  expect(container.textContent).toBe(
    '7|Updated title|false|Недоступно в RU|Страница браузера|Запись вкладки недоступна в RU'
  );
  expect(renderCount).toBe(5);

  act(() => root.unmount());
});

it('ignores stale resolution or rejection from an earlier request after a newer request starts', async () => {
  type TabResult = Array<{ id?: number }>;
  const first = Promise.withResolvers<TabResult>();
  const second = Promise.withResolvers<TabResult>();
  const third = Promise.withResolvers<TabResult>();
  const fourth = Promise.withResolvers<TabResult>();
  mocks.query
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise)
    .mockReturnValueOnce(third.promise)
    .mockReturnValueOnce(fourth.promise);

  const { useActiveTabCapabilities } = await import('./capabilities');
  let renderCount = 0;
  function Harness() {
    renderCount += 1;
    const capabilities = useActiveTabCapabilities();
    return <div>{capabilities.tabId ?? 'none'}</div>;
  }

  const container = document.createElement('div');
  const root = createRoot(container);
  act(() => root.render(<Harness />));
  const onActivated = mocks.activated.mock.calls[0]?.[0] as () => void;

  act(() => onActivated());
  await act(async () => {
    second.resolve([{ id: 20 }]);
    await Promise.resolve();
  });
  expect(container.textContent).toBe('20');
  const rendersAfterSecond = renderCount;

  await act(async () => {
    first.resolve([{ id: 10 }]);
    await Promise.resolve();
  });
  expect(container.textContent).toBe('20');
  expect(renderCount).toBe(rendersAfterSecond);

  act(() => onActivated());
  act(() => onActivated());
  await act(async () => {
    fourth.resolve([{ id: 30 }]);
    await Promise.resolve();
  });
  expect(container.textContent).toBe('30');
  const rendersAfterFourth = renderCount;

  await act(async () => {
    third.reject(new Error('stale failure'));
    await Promise.resolve();
  });
  expect(container.textContent).toBe('30');
  expect(renderCount).toBe(rendersAfterFourth);

  act(() => root.unmount());
});
