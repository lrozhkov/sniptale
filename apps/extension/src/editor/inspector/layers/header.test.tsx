// @vitest-environment jsdom
import { act } from 'react';
import { CommandPressScope } from '@sniptale/ui/control-language/press';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { EditorInspectorLayersHeader, EditorInspectorLayersList } from './header';

vi.mock('../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/i18n')>()),
  translate: (key: string) => key,
  useAppLocale: vi.fn(),
}));
const selectLayer = vi.hoisted(() => vi.fn());
vi.mock('../../application/controller-context', () => ({
  useEditorController: () => ({ selectLayer }),
}));
vi.mock('./file-input', () => ({
  LayerInsertImageControl: () => <button data-ui="mock.insert" type="button" />,
}));
vi.mock('./row', () => ({
  LayerRow: ({ layer }: { layer: { id: string } }) => <div data-ui={`mock.layer.${layer.id}`} />,
}));

it('renders layer insertion before navigation in the header', () => {
  const onToggleAutoNavigateSelectedLayer = vi.fn();
  const markup = renderToStaticMarkup(
    <CommandPressScope value={true}>
      <EditorInspectorLayersHeader
        autoNavigateSelectedLayer
        expanded
        layerCount={3}
        onCollapsePanel={vi.fn()}
        onToggle={vi.fn()}
        onToggleAutoNavigateSelectedLayer={onToggleAutoNavigateSelectedLayer}
      />
    </CommandPressScope>
  );

  expect(markup).toContain('editor.layers.action-rail');
  expect(markup).toContain('editor.layers.auto-navigate');
  expect(markup).toContain('editor.toolbar.layerAutoNavigate');
  expect(markup).toContain('data-active="true"');
  const rendered = document.createElement('div');
  rendered.innerHTML = markup;
  const navigation = rendered.querySelector('[data-ui="editor.layers.auto-navigate"]');
  expect(navigation?.getAttribute('aria-pressed')).toBe('true');
  expect(navigation?.getAttribute('data-command-property')).toBe('true');
  expect(navigation?.hasAttribute('data-command-chrome')).toBe(false);
  expect(navigation?.classList.contains('bg-[var(--sniptale-color-surface-hover)]')).toBe(true);
  expect(navigation?.className).not.toContain('var(--sniptale-color-accent)');
  const navigationIcon = navigation?.querySelector('svg');
  expect(navigationIcon?.classList.contains('text-current')).toBe(true);
  expect(markup).toContain('mock.insert');
  expect(markup.indexOf('mock.insert')).toBeLessThan(markup.indexOf('editor.layers.auto-navigate'));
  expect(markup).not.toContain('editor.layers.show-outside-canvas');
  expect(markup).toContain('editor.toolbar.layersTitle');
  expect(markup).toContain('data-ui="editor.layers.count"');
  expect(markup).toContain('text-[12px] font-normal leading-4');
  expect(markup).not.toContain('editor.toolbar.layerCountSuffix');
  expect(markup).not.toContain(
    'hover:bg-[color:color-mix(in_srgb,var(--sniptale-color-surface-hover)_72%,transparent)]'
  );
});

it('renders the image-library trigger as a shared secondary action without !h overrides', () => {
  const markup = renderToStaticMarkup(
    <CommandPressScope value={true}>
      <EditorInspectorLayersHeader
        expanded
        layerCount={1}
        onOpenImages={vi.fn()}
        onToggle={vi.fn()}
        streamlined
      />
    </CommandPressScope>
  );
  const rendered = document.createElement('div');
  rendered.innerHTML = markup;
  const trigger = rendered.querySelector('[data-ui="editor.layers.add-image"]');

  expect(trigger?.getAttribute('data-command-tone')).toBe('secondary');
  expect(trigger?.getAttribute('aria-haspopup')).toBe('dialog');
  expect(trigger?.className).not.toContain('!h-');
  expect(trigger?.className).not.toContain('!w-');
  expect(rendered.querySelector('[data-ui="editor.layers.count"]')?.textContent).toBe('1');
});

it('renders layer rows or empty state with stable scroll classes', () => {
  const rows = renderToStaticMarkup(
    <EditorInspectorLayersList
      layers={[{ id: 'layer-1' } as never]}
      setDraggedLayerId={vi.fn()}
      setDragOverLayerId={vi.fn()}
      onOpenLayerEffects={vi.fn()}
      reserveScrollbarGutter
      scrollable
    />
  );
  const empty = renderToStaticMarkup(
    <EditorInspectorLayersList
      layers={[]}
      setDraggedLayerId={vi.fn()}
      setDragOverLayerId={vi.fn()}
      onOpenLayerEffects={vi.fn()}
    />
  );

  expect(rows).toContain('mock.layer.layer-1');
  expect(rows).toContain('overflow-y-auto');
  expect(rows).toContain('px-3 [scrollbar-gutter:stable]');
  expect(rows).not.toContain('[scrollbar-gutter:stable_both-edges]');
  expect(empty).toContain('editor.toolbar.noLayers');
});

it('shows members beneath a selected group without generating thumbnails', () => {
  const markup = renderToStaticMarkup(
    <EditorInspectorLayersList
      layers={[
        {
          id: 'group-1',
          selected: true,
          groupChildren: [
            { id: 'child-1', name: 'Final Arrow', type: 'arrow', typeLabel: 'Arrow' },
          ],
        } as never,
      ]}
      setDraggedLayerId={vi.fn()}
      setDragOverLayerId={vi.fn()}
      onOpenLayerEffects={vi.fn()}
    />
  );
  expect(markup).toContain('editor.layers.group-children');
  expect(markup).toContain('Final Arrow');
  expect(markup).not.toContain('<img');
});

it('keeps insertion beside navigation in the integrated header', () => {
  const markup = renderToStaticMarkup(
    <EditorInspectorLayersHeader
      expanded
      layerCount={4}
      onCollapsePanel={vi.fn()}
      onToggle={vi.fn()}
      streamlined
    />
  );

  expect(markup).toContain('editor.toolbar.layersTitle');
  expect(markup).toContain('editor.layers.auto-navigate');
  expect(markup).toContain('data-ui="editor.layers.count"');
  expect(markup).toContain('>4<');
  expect(markup).not.toContain('editor.toolbar.layerCountSuffix');
  expect(markup).toContain('mock.insert');
  expect(markup).not.toContain('lucide-layers-3');
  expect(markup.match(/<button/g)).toHaveLength(2);
});

it('selects only one editable contour part without offering layer reorder', () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  const part = { id: 'part', name: 'Part', type: 'shape', typeLabel: 'Shape', compoundPart: true };
  act(() =>
    root.render(
      <EditorInspectorLayersList
        layers={[
          {
            id: 'owner',
            type: 'compound-shape',
            selected: true,
            groupChildren: [part, { ...part, id: 'locked', locked: true }],
          } as never,
        ]}
        setDraggedLayerId={vi.fn()}
        setDragOverLayerId={vi.fn()}
        onOpenLayerEffects={vi.fn()}
      />
    )
  );
  const row = host.querySelector<HTMLButtonElement>('[data-editor-layer-id="part"]')!;
  expect(row.draggable).toBe(false);
  expect(host.querySelector<HTMLButtonElement>('[data-editor-layer-id="locked"]')!.disabled).toBe(
    true
  );
  act(() => {
    row.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true, shiftKey: true }));
  });
  expect(selectLayer).toHaveBeenCalledWith('part', {
    additive: false,
    toggle: false,
    range: false,
    focusViewport: false,
  });
  act(() => root.unmount());
});

it('selects a child through its keyboard-accessible button while retaining parent context', () => {
  const container = document.createElement('div');
  const root = createRoot(container);
  act(() =>
    root.render(
      <EditorInspectorLayersList
        layers={[
          {
            id: 'group',
            selected: false,
            containsSelection: true,
            groupChildren: [
              { id: 'child', name: 'Child', type: 'shape', typeLabel: 'Shape', selected: true },
            ],
          } as never,
        ]}
        setDraggedLayerId={vi.fn()}
        setDragOverLayerId={vi.fn()}
        onOpenLayerEffects={vi.fn()}
      />
    )
  );
  const button = container.querySelector<HTMLButtonElement>('[data-editor-layer-id="child"]')!;
  expect(button.tagName).toBe('BUTTON');
  expect(button.getAttribute('aria-pressed')).toBe('true');
  act(() => button.click());
  expect(selectLayer).toHaveBeenCalledWith('child', {
    additive: false,
    toggle: false,
    range: false,
    focusViewport: false,
  });
  act(() => root.unmount());
});
