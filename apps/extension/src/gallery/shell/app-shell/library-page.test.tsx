// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { libraryPageEvents } from '../../../ui/library-page-navigation';
import { LibraryPageDialog } from './library-page';

vi.mock('../../../platform/i18n', async (original) => ({
  ...(await original()),
  translate: (key: string) => key,
}));
vi.mock('../../library/actions/library-page', () => ({
  libraryTargetUrl: () => 'about:blank',
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('allows retry only before a tool takes ownership and ignores an obsolete frame', async () => {
  vi.useFakeTimers();
  HTMLDialogElement.prototype.showModal ??= function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function () {
    this.open = false;
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onExit = vi.fn();
  const icon = document.createElement('link');
  icon.rel = 'icon';
  icon.dataset['galleryIcon'] = '32';
  icon.href = '/icons/library-32.png';
  document.head.append(icon);
  try {
    await act(async () =>
      root.render(
        <LibraryPageDialog
          page={{ target: { kind: 'image', assetId: 'asset' }, previewId: 'media' }}
          onExit={onExit}
        />
      )
    );
    const obsolete = host.querySelector('iframe')!;
    expect(host.querySelector('[data-ui="library.page.back"]')).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(10000);
    });
    const retry = [...host.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('shared.libraryPage.retry')
    );
    expect(retry).toBeDefined();
    act(() => retry?.click());
    const current = host.querySelector('iframe')!;
    expect(icon.getAttribute('href')).toBe('/icons/image-editor-32.png');
    expect(current).not.toBe(obsolete);
    obsolete.dispatchEvent(new Event(libraryPageEvents.close));
    expect(onExit).not.toHaveBeenCalled();
    act(() => {
      current.dispatchEvent(new Event(libraryPageEvents.ready));
    });
    act(() => {
      vi.advanceTimersByTime(20000);
    });
    expect(host.querySelector('button')).toBeNull();
    const cancel = new Event('cancel', { cancelable: true });
    host.querySelector('dialog')!.dispatchEvent(cancel);
    expect(cancel.defaultPrevented).toBe(true);
    current.dispatchEvent(new Event(libraryPageEvents.back));
    current.dispatchEvent(new Event(libraryPageEvents.close));
    expect(onExit).toHaveBeenCalledExactlyOnceWith('back');
  } finally {
    act(() => root.unmount());
    host.remove();
    icon.remove();
  }
  expect(icon.getAttribute('href')).toBe('/icons/library-32.png');
});
