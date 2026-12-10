// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createGlTransitionSelection,
  type GlTransitionSelection,
} from '../../../../features/video/project/transition/gl-catalog';
import { GlTransitionPreview } from './gl-transition-preview';

describe('GlTransitionPreview', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('renders the shared packaged poster for bundled GL transitions without preloading reels', () => {
    const selection = createGlTransitionSelection('Fade')!;

    act(() => root.render(<GlTransitionPreview selection={selection} />));

    const preview = host.querySelector<HTMLElement>('[data-ui="settings.gl-transition-preview"]');
    expect(preview).not.toBeNull();
    const poster = preview?.querySelector<HTMLImageElement>('.review-preset-poster');
    expect(poster?.src).toContain('/gallery-preset-previews/posters/Fade.webp');
    expect(preview?.querySelector('.review-preset-reel')).toBeNull();
  });

  it('skips hover reel playback under prefers-reduced-motion and plays on hover otherwise', () => {
    const selection = createGlTransitionSelection('Accordion')!;

    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: true }))
    );

    act(() => root.render(<GlTransitionPreview selection={selection} />));
    const preview = host.querySelector<HTMLElement>('[data-ui="settings.gl-transition-preview"]')!;

    act(() => {
      preview.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
    });
    expect(preview.querySelector('.review-preset-reel')).toBeNull();

    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: false }))
    );
    act(() => {
      preview.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
    });
    const reel = preview.querySelector<HTMLImageElement>('.review-preset-reel');
    expect(reel?.src).toContain('/gallery-preset-previews/reels/Accordion.webp');

    act(() => {
      reel?.dispatchEvent(new Event('load'));
    });
    expect(reel?.hasAttribute('data-ready')).toBe(true);

    act(() => {
      preview.dispatchEvent(new MouseEvent('pointerout', { bubbles: true }));
    });
    expect(preview.querySelector('.review-preset-reel')).toBeNull();
  });

  it('hides broken posters gracefully and falls back without images for unknown transitions', () => {
    const selection = createGlTransitionSelection('CrossZoom')!;

    act(() => root.render(<GlTransitionPreview selection={selection} />));
    const poster = host.querySelector<HTMLImageElement>('.review-preset-poster')!;
    act(() => {
      poster.dispatchEvent(new Event('error'));
    });
    expect(poster.hidden).toBe(true);

    const unknown: GlTransitionSelection = { ...selection, name: 'NonExistentTransition' };
    act(() => root.render(<GlTransitionPreview selection={unknown} />));
    expect(host.querySelectorAll('img')).toHaveLength(0);
    expect(host.querySelector('.review-preset-sample svg')).not.toBeNull();
  });
});
