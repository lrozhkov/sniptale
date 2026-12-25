import { isValidElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';

import { buildCompactInspectorControlsSharedPreviews } from './design-system';

type PreviewCallback = () => unknown;

function collectCallbacks(
  value: unknown,
  callbacks: PreviewCallback[],
  visited = new Set<object>()
): void {
  if (typeof value === 'function') {
    callbacks.push(value as PreviewCallback);
    return;
  }
  if (value === null || typeof value !== 'object' || visited.has(value)) {
    return;
  }
  visited.add(value);
  if (isValidElement<Record<string, unknown>>(value)) {
    collectCallbacks(value.props, callbacks, visited);
    return;
  }
  for (const child of Array.isArray(value) ? value : Object.values(value)) {
    collectCallbacks(child, callbacks, visited);
  }
}

it('renders every compact inspector preview and keeps its example callbacks callable', () => {
  const previews = buildCompactInspectorControlsSharedPreviews('en');
  const callbacks: PreviewCallback[] = [];

  for (const preview of previews) {
    expect(isValidElement(preview.preview)).toBe(true);
    expect(renderToStaticMarkup(preview.preview as ReactElement)).not.toBe('');
    collectCallbacks(preview.preview, callbacks);
  }

  expect(callbacks.length).toBeGreaterThanOrEqual(15);
  for (const callback of callbacks) {
    expect(() => callback()).not.toThrow();
  }
});

it('rebuilds panel-header, reference-panel, preset-list, and toggle-grid on live inspector surfaces', () => {
  const previews = new Map(
    buildCompactInspectorControlsSharedPreviews('en').map((item) => [item.variantId, item.preview])
  );

  const panelHeaderMarkup = renderToStaticMarkup(previews.get('panel-header') as ReactElement);
  expect(panelHeaderMarkup).toContain('sniptale-inspector-surface');
  expect(panelHeaderMarkup).toContain('sniptale-disclosure');
  expect(panelHeaderMarkup).toContain('gallery.videoReview.disclosure');
  expect(panelHeaderMarkup).toContain('<summary');

  const referencePanelMarkup = renderToStaticMarkup(
    previews.get('reference-panel') as ReactElement
  );
  expect(referencePanelMarkup).toContain('sniptale-inspector-surface');
  expect(referencePanelMarkup).toContain('sniptale-disclosure');
  expect(referencePanelMarkup).toContain('shared.ui.compact-inspector.numeric-dial');
  expect(referencePanelMarkup).toContain('shared.ui.compact-inspector.color-field');

  const presetListMarkup = renderToStaticMarkup(previews.get('preset-list') as ReactElement);
  expect(presetListMarkup).toContain('sniptale-inspector-surface');
  expect(presetListMarkup).toContain('data-preset-row="line"');
  expect(presetListMarkup).toContain('data-preset-row="accent"');
  expect(presetListMarkup).toContain('<svg');

  const toggleGridMarkup = renderToStaticMarkup(previews.get('toggle-grid') as ReactElement);
  expect(toggleGridMarkup).toContain('sniptale-inspector-surface');
  expect(toggleGridMarkup).toContain('shared.ui.compact-inspector.toggle-grid');
  expect(toggleGridMarkup).toContain('aria-pressed="true"');
});
