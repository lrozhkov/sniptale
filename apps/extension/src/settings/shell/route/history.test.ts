// @vitest-environment jsdom

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { hasPaletteDraft } from '../../../composition/persistence/interface-palette';
import { useSettingsRoute } from './history';
import { navigateWithinSettings } from '../../runtime/route-navigation';

vi.mock('../../../composition/persistence/interface-palette', () => ({
  hasPaletteDraft: vi.fn(() => false),
}));

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let latest: ReturnType<typeof useSettingsRoute> | null = null;
let navigationBlocked = false;

function Harness() {
  latest = useSettingsRoute({ navigationBlocked });
  return null;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  latest = null;
  navigationBlocked = false;
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('normalizes the initial legacy route with replaceState', () => {
  history.replaceState(null, '', '/settings.html?section=video&keep=1#anchor');
  const replaceSpy = vi.spyOn(history, 'replaceState');
  act(() => root?.render(createElement(Harness)));
  expect(latest?.route).toEqual({ section: 'media-quality', view: 'video' });
  expect(replaceSpy).toHaveBeenCalledOnce();
  expect(location.search).toContain('keep=1');
  expect(location.hash).toBe('#anchor');
});

it('pushes user navigation and reparses browser navigation', () => {
  history.replaceState(null, '', '/settings.html?keep=1');
  act(() => root?.render(createElement(Harness)));
  act(() => latest?.navigate({ section: 'annotations', view: 'callouts' }));
  expect(location.search).toContain('section=annotations');
  expect(location.search).toContain('view=callouts');
  expect(location.search).toContain('keep=1');

  act(() => {
    history.replaceState(null, '', '/settings.html?section=access-data&view=privacy');
    dispatchEvent(new PopStateEvent('popstate'));
  });
  expect(latest?.route).toEqual({ section: 'access-data', view: 'privacy' });
});

it('tracks Interface subpages across button navigation and browser history', () => {
  history.replaceState(null, '', '/settings.html?keep=1#anchor');
  act(() => root?.render(createElement(Harness)));
  expect(latest?.route).toEqual({ section: 'interface-browser', view: 'interface' });
  expect(location.search).toBe('?keep=1');

  act(() => latest?.navigate({ section: 'interface-browser', view: 'context-menu' }));
  expect(latest?.route).toEqual({ section: 'interface-browser', view: 'context-menu' });
  expect(location.search).toContain('view=context-menu');
  expect(location.search).toContain('keep=1');
  expect(location.hash).toBe('#anchor');

  act(() => {
    history.replaceState(null, '', '/settings.html?keep=1&section=appearance#anchor');
    dispatchEvent(new PopStateEvent('popstate'));
  });
  expect(latest?.route).toEqual({ section: 'interface-browser', view: 'interface' });
  expect(location.search).toContain('view=interface');
  expect(location.search).toContain('keep=1');
  expect(location.hash).toBe('#anchor');

  act(() => {
    history.replaceState(
      null,
      '',
      '/settings.html?keep=1&section=interface-browser&view=invalid#anchor'
    );
    dispatchEvent(new PopStateEvent('popstate'));
  });
  expect(latest?.route).toEqual({ section: 'interface-browser', view: 'interface' });
  expect(location.search).toContain('view=interface');
  expect(location.search).toContain('keep=1');
  expect(location.hash).toBe('#anchor');
});

it('keeps the mounted route for programmatic and browser navigation while blocked', () => {
  history.replaceState(null, '', '/settings.html?section=settings-transfer');
  act(() => root?.render(createElement(Harness)));
  expect(latest?.route).toEqual({ section: 'settings-transfer', view: 'export' });
  navigationBlocked = true;
  act(() => root?.render(createElement(Harness)));

  act(() => latest?.navigate({ section: 'settings-transfer', view: 'import' }));
  expect(latest?.route).toEqual({ section: 'settings-transfer', view: 'export' });
  expect(location.search).toContain('section=settings-transfer');

  act(() => latest?.navigate({ section: 'interface-browser' }));
  expect(latest?.route).toEqual({ section: 'settings-transfer', view: 'export' });
  expect(location.search).toContain('section=settings-transfer');

  act(() => {
    history.replaceState(null, '', '/settings.html?section=access-data');
    dispatchEvent(new PopStateEvent('popstate'));
  });
  expect(latest?.route).toEqual({ section: 'settings-transfer', view: 'export' });
  expect(location.search).toContain('section=settings-transfer');
  expect(location.search).toContain('view=export');
});

it('restores queue filters through actual back and forward history navigation', async () => {
  history.replaceState(
    null,
    '',
    '/settings.html?section=saving&view=queue&queueFilter=problems&keep=1'
  );
  act(() => root?.render(createElement(Harness)));
  expect(latest?.route).toEqual({ section: 'saving', view: 'queue', queueFilter: 'problems' });
  act(() => latest?.navigate({ section: 'saving', view: 'queue', queueFilter: 'action-required' }));
  expect(location.search).toContain('queueFilter=action-required');
  await act(async () => {
    const popped = new Promise<void>((resolve) =>
      addEventListener('popstate', () => resolve(), { once: true })
    );
    history.back();
    await popped;
  });
  expect(latest?.route).toEqual({ section: 'saving', view: 'queue', queueFilter: 'problems' });
  await act(async () => {
    const popped = new Promise<void>((resolve) =>
      addEventListener('popstate', () => resolve(), { once: true })
    );
    history.forward();
    await popped;
  });
  expect(latest?.route).toEqual({
    section: 'saving',
    view: 'queue',
    queueFilter: 'action-required',
  });
  expect(location.search).toContain('keep=1');
});
it('normalizes a stale nonqueue filter when browser navigation restores it', () => {
  history.replaceState(null, '', '/settings.html?section=saving&view=queue&queueFilter=problems');
  act(() => root?.render(createElement(Harness)));
  act(() => {
    history.replaceState(
      null,
      '',
      '/settings.html?section=saving&view=connection&queueFilter=problems'
    );
    dispatchEvent(new PopStateEvent('popstate'));
  });
  expect(latest?.route).toEqual({ section: 'saving', view: 'connection' });
  expect(location.search).not.toContain('queueFilter');
});

it('restores video-effects and settings-transfer subpages across back/forward and obeys navigation lock', async () => {
  history.replaceState(null, '', '/settings.html?section=video-effects&view=transition&keep=1');
  act(() => root?.render(createElement(Harness)));
  expect(latest?.route).toEqual({ section: 'video-effects', view: 'transition' });

  act(() => latest?.navigate({ section: 'video-effects', view: 'animation' }));
  expect(latest?.route).toEqual({ section: 'video-effects', view: 'animation' });
  expect(location.search).toContain('section=video-effects');
  expect(location.search).toContain('view=animation');

  await act(async () => {
    const popped = new Promise<void>((resolve) =>
      addEventListener('popstate', () => resolve(), { once: true })
    );
    history.back();
    await popped;
  });
  expect(latest?.route).toEqual({ section: 'video-effects', view: 'transition' });

  await act(async () => {
    const popped = new Promise<void>((resolve) =>
      addEventListener('popstate', () => resolve(), { once: true })
    );
    history.forward();
    await popped;
  });
  expect(latest?.route).toEqual({ section: 'video-effects', view: 'animation' });

  act(() => latest?.navigate({ section: 'settings-transfer', view: 'import' }));
  expect(latest?.route).toEqual({ section: 'settings-transfer', view: 'import' });
  expect(location.search).toContain('section=settings-transfer');
  expect(location.search).toContain('view=import');

  navigationBlocked = true;
  act(() => root?.render(createElement(Harness)));
  act(() => latest?.navigate({ section: 'settings-transfer', view: 'export' }));
  expect(latest?.route).toEqual({ section: 'settings-transfer', view: 'import' });

  act(() => {
    history.replaceState(null, '', '/settings.html?section=video-effects&view=transition');
    dispatchEvent(new PopStateEvent('popstate'));
  });
  expect(latest?.route).toEqual({ section: 'settings-transfer', view: 'import' });
  expect(location.search).toContain('section=settings-transfer');
  expect(location.search).toContain('view=import');
});

it('normalizes legacy editor-resources?view=tools and editor URLs to palettes with replaceState', () => {
  history.replaceState(
    null,
    '',
    '/settings.html?section=editor-resources&view=tools&keep=1#anchor'
  );
  const replaceSpy = vi.spyOn(history, 'replaceState');
  act(() => root?.render(createElement(Harness)));
  expect(latest?.route).toEqual({ section: 'editor-resources', view: 'palettes' });
  expect(replaceSpy).toHaveBeenCalledOnce();
  expect(location.search).toContain('section=editor-resources');
  expect(location.search).toContain('view=palettes');
  expect(location.search).toContain('keep=1');
  expect(location.hash).toBe('#anchor');

  act(() => {
    history.replaceState(null, '', '/settings.html?section=editor&keep=1#anchor');
    dispatchEvent(new PopStateEvent('popstate'));
  });
  expect(latest?.route).toEqual({ section: 'editor-resources', view: 'palettes' });
  expect(location.search).toContain('section=editor-resources');
  expect(location.search).toContain('view=palettes');
});

it('redirects legacy editor-resources?view=audio URLs to video-effects?view=audio with replaceState', () => {
  history.replaceState(
    null,
    '',
    '/settings.html?section=editor-resources&view=audio&keep=1#anchor'
  );
  const replaceSpy = vi.spyOn(history, 'replaceState');
  act(() => root?.render(createElement(Harness)));
  expect(latest?.route).toEqual({ section: 'video-effects', view: 'audio' });
  expect(replaceSpy).toHaveBeenCalledOnce();
  expect(location.search).toContain('section=video-effects');
  expect(location.search).toContain('view=audio');
  expect(location.search).toContain('keep=1');
  expect(location.hash).toBe('#anchor');

  act(() => {
    history.replaceState(
      null,
      '',
      '/settings.html?section=editor-resources&view=audio&keep=2#next'
    );
    dispatchEvent(new PopStateEvent('popstate'));
  });
  expect(latest?.route).toEqual({ section: 'video-effects', view: 'audio' });
  expect(location.search).toContain('section=video-effects');
  expect(location.search).toContain('view=audio');
  expect(location.search).toContain('keep=2');
  expect(location.hash).toBe('#next');
});

it('syncs navigateWithinSettings when unlocked and restores the locked URL when blocked', () => {
  history.replaceState(null, '', '/settings.html?keep=1&section=quick-actions#anchor');
  act(() => root?.render(createElement(Harness)));
  expect(latest?.route).toEqual({ section: 'quick-actions' });

  const pushSpy = vi.spyOn(history, 'pushState');
  act(() => navigateWithinSettings({ section: 'saving', view: 'connection' }));
  expect(pushSpy).toHaveBeenCalledOnce();
  expect(latest?.route).toEqual({ section: 'saving', view: 'connection' });
  expect(location.search).toBe('?keep=1&section=saving&view=connection');
  expect(location.hash).toBe('#anchor');

  navigationBlocked = true;
  act(() => root?.render(createElement(Harness)));

  const replaceSpy = vi.spyOn(history, 'replaceState');
  act(() => navigateWithinSettings({ section: 'access-data', view: 'secret-protection' }));
  expect(replaceSpy).toHaveBeenCalledOnce();
  expect(latest?.route).toEqual({ section: 'saving', view: 'connection' });
  expect(location.search).toBe('?keep=1&section=saving&view=connection');
  expect(location.hash).toBe('#anchor');
});

it('restores a connected appearance draft without putting it into the address', () => {
  vi.stubEnv('MODE', 'standalone');
  vi.mocked(hasPaletteDraft).mockReturnValueOnce(true);
  history.replaceState(null, '', '/settings.html?section=events-logs&source=delivery');
  act(() => root?.render(createElement(Harness)));
  expect(latest?.route).toEqual({ section: 'interface-browser', view: 'interface' });
  expect(location.search).toBe('?source=delivery&section=interface-browser&view=interface');
});

it('preserves the exact implicit appearance address until the editor releases navigation', () => {
  history.replaceState(null, '', '/settings.html?keep=appearance#anchor');
  navigationBlocked = true;
  act(() => root?.render(createElement(Harness)));
  act(() => {
    history.replaceState(null, '', '/settings.html?section=saving&keep=other');
    dispatchEvent(new PopStateEvent('popstate'));
  });
  expect(location.search + location.hash).toBe('?keep=appearance#anchor');
  expect(latest?.route).toEqual({ section: 'interface-browser', view: 'interface' });
  navigationBlocked = false;
  act(() => root?.render(createElement(Harness)));
  act(() => latest?.navigate({ section: 'saving' }));
  expect(location.search).toContain('section=saving');
});
