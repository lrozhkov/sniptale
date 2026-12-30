// @vitest-environment jsdom

import { act } from 'react';
import { renderThemeSurface } from './fixtures';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  assertContentPopoverTheme,
  assertHighRiskPreviewsStayFramed,
  assertPortalSurfaceTheme,
  assertThemeScopedPreviewCases,
  assertThemeSwitch,
  PortalThemeHarness,
  ThemePopoverHarness,
  ThemeSwitchHarness,
} from './helpers';
import { renderDesignSystemPageMarkup } from './runtime';

let container: HTMLDivElement | null = null;
let cleanupPreviewHarness: (() => void) | null = null;

vi.mock('@sniptale/platform/browser/runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@sniptale/platform/browser/runtime')>();
  const runtimeInfo = {
    getContexts: vi.fn(),
    getLastError: vi.fn(),
    getManifest: vi.fn(() => ({ version: '0.0.0-test' })),
    getPlatformInfo: vi.fn(),
    getURL: vi.fn(),
  };

  return {
    ...actual,
    browserRuntime: {
      ...runtimeInfo,
      subscribeToConnections: vi.fn(),
      subscribeToMessages: vi.fn(),
    },
    runtimeInfo,
  };
});

beforeAll(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(() => {
  cleanupPreviewHarness?.();
  cleanupPreviewHarness = null;
  container?.remove();
  container = null;
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.style.colorScheme = '';
  document.body.removeAttribute('data-theme');
  document.body.style.colorScheme = '';
});

describe('design-system parity fixtures', () => {
  it('renders the page inside a design-system-owned theme surface', async () => {
    const markup = await renderDesignSystemPageMarkup();
    expectDesignSystemPageMarkup(markup);
  }, 30000);

  it('keeps high-risk floating previews inside the shared preview frame', async () => {
    await assertHighRiskPreviewsStayFramed();
  }, 10000);
});

describe('design-system theme ownership surfaces', () => {
  it('keeps preview theme ownership local when switching between light and dark modes', async () => {
    const { DesignSystemThemeSurface, useDesignSystemThemeSurface } = await import('../theme');

    function Harness() {
      const { setPreviewTheme } = useDesignSystemThemeSurface();
      return <ThemeSwitchHarness setPreviewTheme={setPreviewTheme} />;
    }

    const rendered = await assertThemeSwitch(
      <DesignSystemThemeSurface>
        <Harness />
      </DesignSystemThemeSurface>
    );
    cleanupPreviewHarness = rendered.cleanup;
  }, 10000);

  it('keeps per-mode overrides in the preview and rejects unreadable local updates', async () => {
    const { DesignSystemThemeSurface, useDesignSystemThemeSurface } = await import('../theme');
    function Harness() {
      const { palette, setPreviewTheme } = useDesignSystemThemeSurface();
      return (
        <>
          <button id="warm" onClick={() => palette.select('warm')}>
            Warm
          </button>
          <button id="accent" onClick={() => palette.setAccent('#A33B09')}>
            Accent
          </button>
          <button id="invalid" onClick={() => palette.setAccent('#FFFFFF')}>
            Invalid
          </button>
          <button id="warning" onClick={() => palette.setAccent('#737373')}>
            Reduced contrast
          </button>
          <button id="reset" onClick={() => palette.setAccent(null)}>
            Reset
          </button>
          <ThemeSwitchHarness setPreviewTheme={setPreviewTheme} />
        </>
      );
    }
    const rendered = renderThemeSurface(
      <DesignSystemThemeSurface>
        <Harness />
      </DesignSystemThemeSurface>
    );
    cleanupPreviewHarness = rendered.cleanup;
    const host = rendered.container;
    const click = (selector: string) =>
      act(async () => host.querySelector<HTMLButtonElement>(selector)!.click());
    const surface = host.querySelector<HTMLElement>('[data-ui="design-system.theme-surface"]')!;
    const value = (mode: string) =>
      surface.style.getPropertyValue('--sniptale-palette-' + mode + '-accent');
    await click('[data-ui="theme-switch.light"]');
    const original = value('light');
    await click('#warm');
    const warm = value('light');
    expect(warm).not.toBe(original);
    await click('#accent');
    expect(value('light')).toBe('#A33B09');
    await click('#invalid');
    expect(value('light')).toBe('#A33B09');
    await click('#warning');
    expect(value('light')).toBe('#A33B09');
    await click('[data-ui="theme-switch.dark"]');
    expect(surface.dataset['palette']).toBe('sniptale');
    expect(value('light')).toBe('#A33B09');
    await click('[data-ui="theme-switch.light"]');
    expect(surface.dataset['palette']).toBe('warm');
    await click('#reset');
    expect(value('light')).toBe(warm);
    expect(document.body.style.getPropertyValue('--sniptale-palette-light-accent')).toBe('');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });

  it('propagates the local theme onto portaled glass-select surfaces', async () => {
    const { DesignSystemThemeSurface, useDesignSystemThemeSurface } = await import('../theme');

    function Harness() {
      const { setPreviewTheme } = useDesignSystemThemeSurface();
      return <PortalThemeHarness setPreviewTheme={setPreviewTheme} />;
    }

    const rendered = await assertPortalSurfaceTheme(
      <DesignSystemThemeSurface>
        <Harness />
      </DesignSystemThemeSurface>
    );
    cleanupPreviewHarness = rendered.cleanup;
  }, 10000);
});

describe('design-system propagated theme surfaces', () => {
  it('propagates the local theme onto content-popover adapter surfaces', async () => {
    const { DesignSystemThemeSurface, useDesignSystemThemeSurface } = await import('../theme');

    function Harness() {
      const { setPreviewTheme } = useDesignSystemThemeSurface();
      return <ThemePopoverHarness setPreviewTheme={setPreviewTheme} />;
    }

    const rendered = await assertContentPopoverTheme(
      <DesignSystemThemeSurface>
        <Harness />
      </DesignSystemThemeSurface>
    );
    cleanupPreviewHarness = rendered.cleanup;
  }, 10000);

  it('keeps product preview families theme-scoped when switching light and dark modes', async () => {
    await assertThemeScopedPreviewCases((cleanup) => {
      cleanupPreviewHarness = cleanup;
    });
  }, 10000);
});

function expectDesignSystemPageMarkup(markup: string) {
  expect(markup).toContain('data-ui="design-system.theme-surface"');
  expect(markup).toContain('data-ui="design-system.page.root"');
}
