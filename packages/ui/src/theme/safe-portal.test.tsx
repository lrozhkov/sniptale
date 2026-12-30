// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  mergeThemeScopedStyle,
  resolvePortalTheme,
  resolveThemeSafePortalTarget,
  useResolvedPortalTheme,
} from './safe-portal';

let container: HTMLDivElement | null = null;
let latestTheme: 'light' | 'dark' | null = null;
let root: Root | null = null;

function HookHarness(props: { source: Node | null }) {
  latestTheme = useResolvedPortalTheme(props.source);
  return null;
}

async function renderHarness(source: Node | null) {
  if (!container) {
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  }

  await act(async () => {
    root?.render(<HookHarness source={source} />);
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  document.documentElement.removeAttribute('data-theme');
  document.body.removeAttribute('data-theme');
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  latestTheme = null;
  container?.remove();
  container = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('theme-safe-portal pure helpers', () => {
  registerPortalTargetResolutionTests();
  registerPortalThemeStyleTests();
});

function registerPortalTargetResolutionTests() {
  it('uses the nearest opted-in preview while preserving top-layer and shadow targets', () => {
    const surface = document.createElement('section');
    surface.setAttribute('data-sniptale-portal-scope', '');
    const trigger = document.createElement('button');
    surface.append(trigger);
    expect(resolveThemeSafePortalTarget(trigger)).toBe(surface);
    const dialog = document.createElement('dialog');
    dialog.open = true;
    surface.append(dialog);
    dialog.append(trigger);
    expect(resolveThemeSafePortalTarget(trigger)).toBe(dialog);
    const host = document.createElement('div');
    const root = host.attachShadow({ mode: 'open' });
    root.append(surface);
    surface.append(trigger);
    expect(resolveThemeSafePortalTarget(trigger)).toBe(root);
  });

  it('resolves portal targets and theme owners across DOM and fallback roots', () => {
    const owner = document.createElement('section');
    owner.setAttribute('data-theme', 'dark');
    const anchor = document.createElement('div');
    owner.append(anchor);
    document.body.append(owner);

    const fragment = document.createDocumentFragment();
    const detachedAnchor = document.createElement('span');
    fragment.append(detachedAnchor);

    const host = document.createElement('div');
    host.setAttribute('data-theme', 'dark');
    const shadowRoot = host.attachShadow({ mode: 'open' });
    const shadowAnchor = document.createElement('span');
    shadowRoot.append(shadowAnchor);
    document.body.append(host);

    expect(resolveThemeSafePortalTarget(anchor)).toBe(document.body);
    expect(resolveThemeSafePortalTarget(detachedAnchor)).toBe(fragment);
    expect(resolveThemeSafePortalTarget(shadowAnchor)).toBe(shadowRoot);
    expect(resolvePortalTheme(anchor)).toBe('dark');
    expect(resolvePortalTheme(shadowAnchor)).toBe('dark');
    expect(resolvePortalTheme(host)).toBe('dark');

    document.body.setAttribute('data-theme', 'light');
    expect(resolvePortalTheme(document.createTextNode('fallback'))).toBe('light');
    expect(resolvePortalTheme(null)).toBe('light');
  });
}

function registerPortalThemeStyleTests() {
  it('returns null when the resolved theme attribute is invalid', () => {
    const owner = document.createElement('section');
    owner.setAttribute('data-theme', 'system');
    const anchor = document.createElement('div');
    owner.append(anchor);
    document.body.append(owner);

    expect(resolvePortalTheme(anchor)).toBeNull();
  });

  it('resolves dark class theme owners used by local preview surfaces', () => {
    const owner = document.createElement('section');
    owner.className = 'sniptale-theme-dark';
    const anchor = document.createElement('div');
    owner.append(anchor);
    document.body.append(owner);

    expect(resolvePortalTheme(anchor)).toBe('dark');
  });

  it('merges theme-scoped styles only when a resolved theme exists', () => {
    expect(mergeThemeScopedStyle(null, { display: 'block' })).toEqual({ display: 'block' });
    expect(mergeThemeScopedStyle('dark', { display: 'block' })).toEqual({
      colorScheme: 'dark',
      display: 'block',
    });
    expect(mergeThemeScopedStyle('light')).toEqual({ colorScheme: 'light' });
  });
}

describe('useResolvedPortalTheme', () => {
  it('hydrates from the nearest owner and reacts to theme attribute changes', async () => {
    const owner = document.createElement('section');
    owner.setAttribute('data-theme', 'light');
    const source = document.createElement('div');
    owner.append(source);
    document.body.append(owner);

    await renderHarness(source);
    expect(latestTheme).toBe('light');

    await act(async () => {
      owner.setAttribute('data-theme', 'dark');
      await Promise.resolve();
    });

    expect(latestTheme).toBe('dark');
  });

  it('returns null when there is no owner or observer support', async () => {
    const source = document.createElement('div');
    const originalObserver = globalThis.MutationObserver;

    vi.stubGlobal('MutationObserver', undefined);
    await renderHarness(source);
    expect(latestTheme).toBeNull();

    if (originalObserver) {
      vi.stubGlobal('MutationObserver', originalObserver);
    }
  });
  it('reacts when a closer ancestor dynamically gains and removes data-theme', async () => {
    document.documentElement.setAttribute('data-theme', 'light');
    const player = document.createElement('div');
    const source = document.createElement('div');
    player.append(source);
    document.body.append(player);

    try {
      await renderHarness(source);
      expect(latestTheme).toBe('light');

      await act(async () => {
        player.setAttribute('data-theme', 'dark');
        await Promise.resolve();
      });
      expect(latestTheme).toBe('dark');

      await act(async () => {
        player.removeAttribute('data-theme');
        await Promise.resolve();
      });
      expect(latestTheme).toBe('light');
    } finally {
      player.remove();
    }
  });
});

it('keeps floating controls inside the nearest open native dialog and restores the normal target on close', () => {
  const outer = document.createElement('dialog');
  const inner = document.createElement('dialog');
  const anchor = document.createElement('button');
  outer.open = true;
  inner.open = true;
  inner.append(anchor);
  outer.append(inner);
  document.body.append(outer);
  try {
    expect(resolveThemeSafePortalTarget(anchor)).toBe(inner);
    inner.open = false;
    expect(resolveThemeSafePortalTarget(anchor)).toBe(outer);
    outer.open = false;
    expect(resolveThemeSafePortalTarget(anchor)).toBe(document.body);
  } finally {
    outer.remove();
  }
});

it('keeps floating controls inside their fullscreen element', () => {
  const fullscreen = document.createElement('div');
  const anchor = document.createElement('button');
  fullscreen.append(anchor);
  document.body.append(fullscreen);
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: fullscreen });
  try {
    expect(resolveThemeSafePortalTarget(anchor)).toBe(fullscreen);
  } finally {
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
    fullscreen.remove();
  }
});

it('prefers the inner fullscreen element over an ancestor open dialog', () => {
  const dialog = document.createElement('dialog');
  dialog.open = true;
  const fullscreen = document.createElement('div');
  const anchor = document.createElement('button');
  fullscreen.append(anchor);
  dialog.append(fullscreen);
  document.body.append(dialog);
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: fullscreen });
  try {
    expect(resolveThemeSafePortalTarget(anchor)).toBe(fullscreen);
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
    expect(resolveThemeSafePortalTarget(anchor)).toBe(dialog);
  } finally {
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
    dialog.remove();
  }
});

it('prefers an inner open dialog nested inside a fullscreen element', () => {
  const fullscreen = document.createElement('div');
  const dialog = document.createElement('dialog');
  dialog.open = true;
  const anchor = document.createElement('button');
  dialog.append(anchor);
  fullscreen.append(dialog);
  document.body.append(fullscreen);
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: fullscreen });
  try {
    expect(resolveThemeSafePortalTarget(anchor)).toBe(dialog);
    dialog.open = false;
    expect(resolveThemeSafePortalTarget(anchor)).toBe(fullscreen);
  } finally {
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
    fullscreen.remove();
  }
});
