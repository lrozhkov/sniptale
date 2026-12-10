// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SettingsRoute } from '../../platform/navigation/extension-pages/settings-route/codec';
import { getSettingsRouteHref, navigateWithinSettings } from './route-navigation';

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
  history.replaceState(null, '', '/settings.html');
});

describe('settings runtime route navigation', () => {
  it('builds canonical search and hash while preserving unrelated query parameters', () => {
    history.replaceState(
      null,
      '',
      '/settings.html?keep=1&section=saving&view=queue&queueFilter=problems#anchor'
    );

    expect(getSettingsRouteHref({ section: 'interface-browser', view: 'interface' })).toBe(
      '?keep=1&section=interface-browser&view=interface#anchor'
    );
    expect(
      getSettingsRouteHref({
        section: 'saving',
        view: 'queue',
        queueFilter: 'action-required',
      })
    ).toBe('?keep=1&section=saving&view=queue&queueFilter=action-required#anchor');
    expect(getSettingsRouteHref({ section: 'quick-actions' })).toBe(
      '?keep=1&section=quick-actions#anchor'
    );

    history.replaceState(null, '', '/settings.html?keep=1');
    expect(getSettingsRouteHref({ section: 'saving', view: 'connection' })).toBe(
      '?keep=1&section=saving&view=connection'
    );
  });

  it('pushes canonical history state and dispatches popstate after updating location', () => {
    history.replaceState(null, '', '/settings.html?keep=1&section=quick-actions#anchor');
    const pushSpy = vi.spyOn(history, 'pushState');
    const observed: Array<{ isPopState: boolean; search: string; hash: string }> = [];
    const onPopState = (event: Event) => {
      observed.push({
        isPopState: event instanceof PopStateEvent,
        search: location.search,
        hash: location.hash,
      });
    };

    window.addEventListener('popstate', onPopState);
    try {
      navigateWithinSettings({
        section: 'saving',
        view: 'queue',
        queueFilter: 'problems',
      });
    } finally {
      window.removeEventListener('popstate', onPopState);
    }

    expect(pushSpy).toHaveBeenCalledOnce();
    const pushedUrl = pushSpy.mock.calls[0]?.[2];
    expect(pushedUrl).toBeInstanceOf(URL);
    expect((pushedUrl as URL).search).toBe(
      '?keep=1&section=saving&view=queue&queueFilter=problems'
    );
    expect((pushedUrl as URL).hash).toBe('#anchor');
    expect(observed).toEqual([
      {
        isPopState: true,
        search: '?keep=1&section=saving&view=queue&queueFilter=problems',
        hash: '#anchor',
      },
    ]);
  });

  it('propagates codec validation errors without pushing history or dispatching popstate', () => {
    history.replaceState(null, '', '/settings.html?keep=1&section=quick-actions#anchor');
    const pushSpy = vi.spyOn(history, 'pushState');
    const onPopState = vi.fn();
    const invalidView = { section: 'saving', view: 'missing' } as unknown as SettingsRoute;
    const invalidFilter = {
      section: 'saving',
      view: 'connection',
      queueFilter: 'problems',
    } as unknown as SettingsRoute;

    window.addEventListener('popstate', onPopState);
    try {
      expect(() => getSettingsRouteHref(invalidView)).toThrow(
        'Invalid settings view "missing" for section "saving"'
      );
      expect(() => navigateWithinSettings(invalidView)).toThrow(
        'Invalid settings view "missing" for section "saving"'
      );
      expect(() => getSettingsRouteHref(invalidFilter)).toThrow('Invalid settings queue filter.');
      expect(() => navigateWithinSettings(invalidFilter)).toThrow('Invalid settings queue filter.');
    } finally {
      window.removeEventListener('popstate', onPopState);
    }

    expect(pushSpy).not.toHaveBeenCalled();
    expect(onPopState).not.toHaveBeenCalled();
    expect(location.search).toBe('?keep=1&section=quick-actions');
    expect(location.hash).toBe('#anchor');
  });

  it('handles plain and modifier link clicks deterministically without browser navigation', () => {
    history.replaceState(null, '', '/settings.html?keep=1&section=quick-actions#anchor');
    const targetRoute: SettingsRoute = { section: 'interface-browser', view: 'interface' };
    const anchor = document.createElement('a');
    anchor.href = getSettingsRouteHref(targetRoute);
    expect(anchor.getAttribute('href')).toBe(
      '?keep=1&section=interface-browser&view=interface#anchor'
    );
    anchor.addEventListener('click', (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      navigateWithinSettings(targetRoute);
    });
    document.body.appendChild(anchor);

    const pushSpy = vi.spyOn(history, 'pushState');
    const onPopState = vi.fn();
    const preventedBeforeGuard: boolean[] = [];
    const preventJsdomNavigation = (event: MouseEvent) => {
      preventedBeforeGuard.push(event.defaultPrevented);
      event.preventDefault();
    };

    document.addEventListener('click', preventJsdomNavigation);
    window.addEventListener('popstate', onPopState);
    try {
      for (const modifier of [
        { metaKey: true },
        { ctrlKey: true },
        { shiftKey: true },
        { altKey: true },
      ]) {
        anchor.dispatchEvent(
          new MouseEvent('click', { bubbles: true, cancelable: true, ...modifier })
        );
      }

      expect(preventedBeforeGuard).toEqual([false, false, false, false]);
      expect(pushSpy).not.toHaveBeenCalled();
      expect(onPopState).not.toHaveBeenCalled();
      expect(location.search).toBe('?keep=1&section=quick-actions');
      expect(location.hash).toBe('#anchor');

      anchor.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

      expect(preventedBeforeGuard).toEqual([false, false, false, false, true]);
      expect(pushSpy).toHaveBeenCalledOnce();
      expect(onPopState).toHaveBeenCalledOnce();
      expect(location.search).toBe('?keep=1&section=interface-browser&view=interface');
      expect(location.hash).toBe('#anchor');
    } finally {
      document.removeEventListener('click', preventJsdomNavigation);
      window.removeEventListener('popstate', onPopState);
    }
  });
});
