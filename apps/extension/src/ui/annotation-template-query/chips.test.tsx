// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { AnnotationTemplatePresetMetaLine, AnnotationTemplateTagChips } from './chips';

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it('shows at most two tag chips and an accessible overflow count with full-list tooltip', () => {
  const markup = renderToStaticMarkup(
    <AnnotationTemplateTagChips
      tags={[
        { id: 'one', label: 'One' },
        { id: 'two', label: 'Two' },
        { id: 'three', label: 'Three' },
      ]}
    />
  );
  expect(markup).toContain('aria-label="One, Two, Three"');
  expect(markup).toContain('title="One, Two, Three"');
  expect(markup).toContain('+1');
  expect(markup).not.toContain('>Three<');
});

it('omits redundant title when all tag chips fit and restores it when a chip is clipped', () => {
  let observerCallback: ResizeObserverCallback | null = null;
  class ResizeObserverStub implements ResizeObserver {
    constructor(callback: ResizeObserverCallback) {
      observerCallback = callback;
    }
    disconnect() {}
    observe() {}
    unobserve() {}
  }

  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);

  act(() =>
    root.render(
      <AnnotationTemplateTagChips
        tags={[
          { id: 'one', label: 'Review' },
          { id: 'two', label: 'Important' },
        ]}
      />
    )
  );

  const container = host.querySelector<HTMLElement>(
    '[data-ui="shared.annotation-template-tags.chips"]'
  );
  const firstChip = container?.querySelector<HTMLElement>('[data-template-tag-chip]');
  if (!container || !firstChip || !observerCallback) throw new Error('Expected observed chips');

  expect(container.getAttribute('aria-label')).toBe('Review, Important');
  expect(container.hasAttribute('title')).toBe(false);

  Object.defineProperty(firstChip, 'clientWidth', { configurable: true, value: 48 });
  Object.defineProperty(firstChip, 'scrollWidth', { configurable: true, value: 96 });
  act(() => observerCallback?.([], {} as ResizeObserver));
  expect(container.getAttribute('title')).toBe('Review, Important');

  Object.defineProperty(firstChip, 'scrollWidth', { configurable: true, value: 40 });
  act(() => observerCallback?.([], {} as ResizeObserver));
  expect(container.hasAttribute('title')).toBe(false);

  act(() => root.unmount());
});

it('keeps a preset name and its tag chips in one clipped row', () => {
  const markup = renderToStaticMarkup(
    <AnnotationTemplatePresetMetaLine
      name={<span>Review frame</span>}
      tags={[{ id: 'review', label: 'Review' }]}
    />
  );
  expect(markup).toContain('preset-meta-line');
  expect(markup).toContain('items-center');
  expect(markup).toContain('flex-nowrap');
});
