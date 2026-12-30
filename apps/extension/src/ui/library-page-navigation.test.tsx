// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  isLibraryPage,
  LibraryPageNavigation,
  libraryPageEvents,
  registerLibraryPageCleanup,
} from './library-page-navigation';

vi.mock('../platform/i18n', () => ({ translate: (key: string) => key }));
vi.mock('@sniptale/platform/browser/runtime', () => ({
  runtimeInfo: { getURL: (path: string) => new URL('/' + path, document.baseURI).href },
}));

let host: HTMLElement;
let root: Root;
let frame: HTMLIFrameElement;
const back = () => host.querySelector<HTMLButtonElement>('[data-ui="library.page.back"]');
const close = () => host.querySelector<HTMLButtonElement>('[data-ui="library.page.close"]')!;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  frame = document.createElement('iframe');
  frame.setAttribute('data-library-page', 'image');
  host = document.createElement('div');
  document.body.append(frame, host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  frame.remove();
  host.remove();
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
});

function enterGallery() {
  history.replaceState(null, '', '/apps/extension/src/gallery/index.html?filter=images');
  vi.stubGlobal('window', frame.contentWindow);
}

it('keeps standalone tabs, unrelated parents and unmarked frames free of Library controls', () => {
  act(() => root.render(<LibraryPageNavigation />));
  expect(host.childElementCount).toBe(0);
  vi.stubGlobal('window', frame.contentWindow);
  expect(isLibraryPage()).toBe(false);
  enterGallery();
  expect(isLibraryPage()).toBe(true);
  frame.removeAttribute('data-library-page');
  expect(isLibraryPage()).toBe(false);
});

it('waits for one save and releases the editor before returning to the preview', async () => {
  enterGallery();
  frame.setAttribute('data-library-back', 'true');
  const events: string[] = [];
  for (const event of Object.values(libraryPageEvents)) {
    frame.addEventListener(event, () => events.push(event));
  }
  registerLibraryPageCleanup(() => events.push('released'));
  let finish!: (saved: boolean) => void;
  const prepare = vi.fn(
    () =>
      new Promise<boolean>((resolve) => {
        finish = resolve;
      })
  );
  act(() => root.render(<LibraryPageNavigation prepareExit={prepare} />));
  act(() => {
    back()!.click();
    close().click();
  });
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(close().disabled).toBe(true);
  expect(events).toEqual([libraryPageEvents.ready]);
  await act(async () => finish(true));
  expect(events).toEqual([libraryPageEvents.ready, 'released', libraryPageEvents.back]);
});

it('retains the page after refusal or failure and allows a fresh close request', async () => {
  enterGallery();
  const dismissed = vi.fn();
  frame.addEventListener(libraryPageEvents.close, dismissed);
  const cleanup = vi.fn();
  registerLibraryPageCleanup(cleanup);
  const prepare = vi
    .fn<() => Promise<boolean>>()
    .mockResolvedValueOnce(false)
    .mockRejectedValueOnce(new Error('save'))
    .mockResolvedValueOnce(true);
  act(() => root.render(<LibraryPageNavigation prepareExit={prepare} />));
  expect(back()).toBeNull();
  await act(async () => close().click());
  expect(host.querySelector('[role=alert]')).toBeNull();
  await act(async () => close().click());
  expect(host.querySelector('[role=alert]')).not.toBeNull();
  expect(cleanup).not.toHaveBeenCalled();
  expect(dismissed).not.toHaveBeenCalled();
  await act(async () => close().click());
  expect(host.querySelector('[role=alert]')).toBeNull();
  expect(cleanup).toHaveBeenCalledTimes(1);
  expect(dismissed).toHaveBeenCalledTimes(1);
});

it('does not release or dismiss a replaced editor when its outstanding save resolves', async () => {
  enterGallery();
  const dismissed = vi.fn();
  frame.addEventListener(libraryPageEvents.close, dismissed);
  const cleanup = vi.fn();
  registerLibraryPageCleanup(cleanup);
  const prepare = async () => {
    frame.removeAttribute('data-library-page');
    return true;
  };
  act(() => root.render(<LibraryPageNavigation prepareExit={prepare} />));
  await act(async () => close().click());
  expect(cleanup).not.toHaveBeenCalled();
  expect(dismissed).not.toHaveBeenCalled();
});
