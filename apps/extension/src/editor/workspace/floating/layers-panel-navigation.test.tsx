import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import {
  EditorFloatingLayersNavigation,
  resolveEditorLayersPanelMode,
} from './layers-panel-navigation';
import { translate } from '../../../platform/i18n';

vi.mock('../../inspector/layers/file-input', () => ({
  LayerInsertImageControl: () => (
    <button type="button" data-ui="mock.insert-image">
      insert
    </button>
  ),
}));

it('maps only owned settings inspectors into the unified layers panel', () => {
  expect(resolveEditorLayersPanelMode('tool')).toBe('layers');
  expect(resolveEditorLayersPanelMode('history')).toBe('history');
  expect(resolveEditorLayersPanelMode('ai')).toBe('ai');
  expect(resolveEditorLayersPanelMode('elements')).toBe('elements');
  expect(resolveEditorLayersPanelMode('layer-effects')).toBe('layers');
  expect(resolveEditorLayersPanelMode('workspace')).toBe('layers');
  expect(resolveEditorLayersPanelMode('frame')).toBe('frame');
  expect(resolveEditorLayersPanelMode('browser-frame')).toBe('browser-frame');
  expect(resolveEditorLayersPanelMode('meta')).toBe('meta');
  expect(resolveEditorLayersPanelMode('image-size')).toBe('image-size');
  expect(resolveEditorLayersPanelMode('canvas-size')).toBe('canvas-size');
});

it('keeps modes available without image insertion when collapsed', () => {
  const markup = renderToStaticMarkup(
    <EditorFloatingLayersNavigation activeMode="meta" collapsed onSelectMode={vi.fn()} />
  );

  expect(markup).toContain('role="toolbar"');
  expect(markup).toContain('editor.floating.layers.mode.layers');
  expect(markup).toContain('editor.floating.layers.mode.elements');
  expect(markup).toContain('editor.floating.layers.mode.frame');
  expect(markup).toContain('editor.floating.layers.mode.browser-frame');
  expect(markup).toContain('editor.floating.layers.mode.meta');
  expect(markup).toContain('editor.floating.layers.mode.image-size');
  expect(markup).toContain('editor.floating.layers.mode.canvas-size');
  expect(markup).not.toContain('aria-pressed="true"');
  expect(
    [...markup.matchAll(/data-ui="editor\.floating\.layers\.mode\.([^"]+)"/g)].map(
      (match) => match[1]
    )
  ).toEqual([
    'layers',
    'history',
    'elements',
    'frame',
    'browser-frame',
    'ai',
    'meta',
    'image-size',
    'canvas-size',
  ]);
  expect(markup).not.toContain('mock.insert-image');
  expect(markup).toContain('pointer-events-auto flex shrink-0 items-center');
  expect(markup).toContain('flex-row rounded-[4px]');
  expect(markup).not.toContain('editor.floating.layers.collapse-button');
  expectToolbarOrder(markup, false);
});

it('keeps the canonical header order when expanded', () => {
  const markup = renderToStaticMarkup(
    <EditorFloatingLayersNavigation
      activeMode="layers"
      onCollapse={vi.fn()}
      onSelectMode={vi.fn()}
    />
  );

  expectToolbarOrder(markup, true);
  expect(markup).not.toContain('mock.insert-image');
  expect(markup).toContain('editor.floating.layers.collapse-button');
  expect(markup).toContain(`title="${translate('editor.toolbar.collapseLayers')}"`);
  expect(markup).toContain('lucide-chevron-down');
});

it('keeps the active layers mode accent separate from the neutral keyboard focus outline', () => {
  const markup = renderToStaticMarkup(
    <EditorFloatingLayersNavigation
      activeMode="layers"
      onCollapse={vi.fn()}
      onSelectMode={vi.fn()}
    />
  );

  const layersButtonMatch = markup.match(
    /<button[^>]*data-ui="editor\.floating\.layers\.mode\.layers"[^>]*>/
  );
  const layersButtonTag = layersButtonMatch?.[0] ?? '';

  expect(layersButtonTag).toContain('data-active="true"');
  expect(layersButtonTag).toContain('aria-pressed="true"');
  expect(layersButtonTag).toContain('text-[var(--sniptale-color-accent)]');
  expect(layersButtonTag).toContain(
    'focus-visible:outline-[color:var(--sniptale-color-focus-ring)]'
  );
  expect(layersButtonTag).toContain('data-[focus-restoration=pointer]:focus-visible:outline-none');
  expect(layersButtonTag).not.toContain('transition-all');
});

function expectToolbarOrder(markup: string, includeCollapse: boolean) {
  const selectors = [
    'editor.floating.layers.mode.layers',
    'editor.floating.layers.mode.history',
    'editor.floating.layers.mode.elements',
    'editor.floating.layers.mode.frame',
    'editor.floating.layers.mode.browser-frame',
    'editor.floating.layers.mode.ai',
    'editor.floating.layers.mode.meta',
    'editor.floating.layers.mode.image-size',
    'editor.floating.layers.mode.canvas-size',
    ...(includeCollapse ? ['editor.floating.layers.collapse-button'] : []),
  ];
  const positions = selectors.map((selector) => markup.indexOf(selector));
  expect(positions.every((position) => position >= 0)).toBe(true);
  expect(positions).toEqual([...positions].sort((left, right) => left - right));
}
