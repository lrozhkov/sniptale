// @vitest-environment jsdom
import React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type {
  EditorLayerItem,
  EditorSelectionState,
} from '../../../features/editor/document/types';
import type { EditorRasterEffect } from '../../../features/editor/document/effects';
import { INSPECTOR_PRIMARY_BUTTON_CLASS_NAME } from '../chrome';

vi.mock('../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/i18n')>()),
  translate: (key: string) => key,
}));

import { EditorInspectorLayerEffectsPanel } from './';
import { getAppliedRasterEffect } from './shared';
import { getLayerEffectCategoryLabel, resolveLayerEffectsActiveLayer } from './helpers';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const ACTIVE_EFFECT: EditorRasterEffect = { amount: 0.25, enabled: true, id: 'brightness' };

const DEFAULT_SELECTION: EditorSelectionState = {
  hasSelection: true,
  selectedObjectCount: 1,
  selectedObjectHeight: 120,
  selectedObjectId: 'layer-1',
  selectedObjectIds: ['layer-1'],
  selectedObjectType: 'image',
  selectedObjectWidth: 160,
};

function createLayer(overrides: Partial<EditorLayerItem> = {}): EditorLayerItem {
  return {
    effectCount: 1,
    effects: [ACTIVE_EFFECT],
    id: 'layer-1',
    locked: false,
    name: 'Layer 1',
    previewColor: '#ffffff',
    previewDataUrl: null,
    previewTransparent: false,
    raster: true,
    selected: true,
    selectedCount: 1,
    type: 'image',
    typeLabel: 'Image',
    visible: true,
    ...overrides,
  };
}

function renderPanel(
  overrides: Partial<React.ComponentProps<typeof EditorInspectorLayerEffectsPanel>> = {}
) {
  const props: React.ComponentProps<typeof EditorInspectorLayerEffectsPanel> = {
    applyLayerEffect: vi.fn(async () => undefined),
    applyLayerTransformation: vi.fn(async () => undefined),
    layerAspectRatio: 4 / 3,
    layerEffectsState: {
      activeEffectId: 'brightness',
      category: 'adjustments',
      layerId: 'layer-1',
      query: '',
    },
    layerSizeDraft: { height: 120, width: 160 },
    layerSizeLocked: false,
    layerSizeText: '160 x 120',
    layers: [createLayer()],
    onOpenLayerEffects: vi.fn(),
    onResizeLayer: vi.fn(async () => undefined),
    previewLayerEffect: vi.fn(),
    removeLayerEffect: vi.fn(),
    resetLayerEffectPreview: vi.fn(),
    selection: DEFAULT_SELECTION,
    setLayerEffectsState: vi.fn(),
    setLayerSizeDraft: vi.fn(),
    setLayerSizeLocked: vi.fn(),
    updateLayerEffect: vi.fn(async () => undefined),
    updateLockedDraft: vi.fn((state) => state),
    ...overrides,
  };

  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(<EditorInspectorLayerEffectsPanel {...props} />));

  return props;
}

function changeInput(input: HTMLInputElement, value: string) {
  act(() => {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

function queryNumericInput(label: string): HTMLInputElement | null {
  return container?.querySelector(`input[aria-label="${label}"]`) ?? null;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function expectLayerEffectsHelperFallbacks() {
  expect(container?.textContent).toContain('editor.toolbar.layerEffectsSelectLayer');
  expect(getLayerEffectCategoryLabel('adjustments')).toBe('editor.toolbar.layerEffectsAdjustments');
  expect(resolveLayerEffectsActiveLayer([], DEFAULT_SELECTION, null)).toBeNull();
  expect(getAppliedRasterEffect(null, 'brightness')).toBeNull();
}

it('renders empty state and layer effect helper fallbacks', () => {
  renderPanel({
    layerEffectsState: {
      activeEffectId: null,
      category: 'filters',
      layerId: null,
      query: '',
    },
    layers: [],
    selection: {
      ...DEFAULT_SELECTION,
      hasSelection: false,
      selectedObjectCount: 0,
      selectedObjectId: null,
      selectedObjectIds: [],
    },
  });

  expectLayerEffectsHelperFallbacks();
});

it('renders accepted brightness and neutral contrast sliders without opening a catalog', () => {
  const props = renderPanel();
  const brightness = queryNumericInput('editor.layerEffects.brightness');
  const contrast = queryNumericInput('editor.layerEffects.contrast');
  expect(brightness?.value).toBe('0.25');
  expect(contrast?.value).toBe('0');
  expect(
    container?.querySelector('[data-section="adjustments"] input[type="range"]')
  ).not.toBeNull();
  expect(container?.querySelector('.review-preset-drawer')).toBeNull();
  expect(props.previewLayerEffect).not.toHaveBeenCalled();
});

it('restores the accepted slider value when the correction command rejects', async () => {
  const updateLayerEffect = vi.fn(async () => {
    throw new Error('Correction refused');
  });
  renderPanel({ updateLayerEffect });
  const label = 'editor.layerEffects.brightness';
  await act(async () => {
    const input = queryNumericInput(label);
    input?.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    input?.dispatchEvent(new KeyboardEvent('keyup', { key: 'End', bubbles: true }));
  });
  expect(updateLayerEffect).toHaveBeenCalledWith('layer-1', {
    id: 'brightness',
    enabled: true,
    amount: 1,
  });
  expect(queryNumericInput(label)?.value).toBe('0.25');
  expect(queryNumericInput(label)?.disabled).toBe(false);
});

it('renders compact transformation actions and forwards immediate actions plus resize', () => {
  const props = renderPanel({
    layerEffectsState: {
      activeEffectId: 'resize-layer',
      category: 'transformations',
      layerId: 'layer-1',
      query: '',
    },
    setLayerSizeDraft: vi.fn((updater) => updater({ height: 120, width: 160 })),
    setLayerSizeLocked: vi.fn(),
  });

  const inputs = Array.from(
    container?.querySelectorAll<HTMLInputElement>('input[type="text"]') ?? []
  );
  const rotateLeftButton = container?.querySelector(
    'button[title="editor.layerEffects.rotateLeft"]'
  ) as HTMLButtonElement | null;
  const applyButton = Array.from(container?.querySelectorAll('button') ?? []).find((button) =>
    button.textContent?.includes('editor.toolbar.layerEffectsApplyResize')
  );

  expect(inputs).toHaveLength(2);
  expect(
    container?.querySelector('input[placeholder="editor.toolbar.layerEffectsSearchPlaceholder"]')
  ).toBeNull();
  expect(rotateLeftButton?.parentElement?.className).toContain('grid-cols-4');
  expect(rotateLeftButton?.getAttribute('aria-label')).toBe('editor.layerEffects.rotateLeft');
  expect(container?.textContent).toContain('editor.layerEffects.flipAndRotate');
  expect(applyButton?.className).toContain(INSPECTOR_PRIMARY_BUTTON_CLASS_NAME);
  expect(applyButton?.className).toContain('bg-transparent');
  expect(applyButton?.className).not.toContain('text-white');
  expect(
    container?.querySelector('button[aria-label="editor.toolbar.layerEffectsTransformations"]')
  ).not.toBeNull();
  act(() => rotateLeftButton?.click());
  changeInput(inputs[0] as HTMLInputElement, '240');
  act(() => applyButton?.click());

  expect(props.applyLayerTransformation).toHaveBeenCalledWith('layer-1', 'rotate-left');
  expect(props.updateLockedDraft).toEqual(expect.any(Function));
  expect(props.onResizeLayer).toHaveBeenCalledWith('layer-1', 160, 120);
});

it('does not offer Resize Apply while the inspected layer has no valid single selection', () => {
  const props = renderPanel({
    layerEffectsState: {
      activeEffectId: null,
      category: 'transformations',
      layerId: 'layer-1',
      query: '',
    },
    layerSizeDraft: { width: 1, height: 1 },
    selection: {
      ...DEFAULT_SELECTION,
      hasSelection: false,
      selectedObjectCount: 0,
      selectedObjectId: null,
      selectedObjectIds: [],
      selectedObjectWidth: null,
      selectedObjectHeight: null,
    },
  });
  expect(container?.textContent).not.toContain('editor.toolbar.layerEffectsApplyResize');
  expect(container?.textContent).toContain('editor.layerEffects.flipAndRotate');
  act(() =>
    root?.render(
      <EditorInspectorLayerEffectsPanel
        {...props}
        layerSizeDraft={{ width: 320, height: 180 }}
        layerSizeText="320 x 180"
        selection={{
          ...DEFAULT_SELECTION,
          selectedObjectWidth: 320,
          selectedObjectHeight: 180,
        }}
      />
    )
  );
  const apply = Array.from(container?.querySelectorAll('button') ?? []).find((button) =>
    button.textContent?.includes('editor.toolbar.layerEffectsApplyResize')
  );
  expect(apply).toBeDefined();
  act(() => apply?.click());
  expect(props.onResizeLayer).toHaveBeenCalledWith('layer-1', 320, 180);
});

it('switches directly to the filter category', () => {
  const props = renderPanel();
  const filters = container?.querySelector<HTMLButtonElement>(
    'button[aria-label="editor.toolbar.layerEffectsFilters"]'
  );
  act(() => filters?.click());
  expect(props.onOpenLayerEffects).toHaveBeenCalledWith('layer-1', 'filters', null, {
    focusViewport: false,
  });
});

it('opens the selected nested image current effect and updates the exact child identity', () => {
  const child = {
    id: 'nested-image',
    name: 'Nested image',
    type: 'image' as const,
    typeLabel: 'Image',
    effects: [{ id: 'brightness' as const, enabled: true, amount: 0.6 }],
  };
  const group = createLayer({
    id: 'parent-group',
    name: 'Parent group',
    type: 'group',
    effects: [],
    groupChildren: [
      {
        id: 'inner-group',
        name: 'Inner group',
        type: 'group',
        typeLabel: 'Group',
        groupChildren: [child],
      },
    ],
  });
  const props = renderPanel({
    layers: [group],
    selection: { ...DEFAULT_SELECTION, selectedObjectId: child.id, selectedObjectIds: [child.id] },
    layerEffectsState: {
      activeEffectId: 'brightness',
      category: 'adjustments',
      layerId: child.id,
      query: '',
    },
  });
  expect(queryNumericInput('editor.layerEffects.brightness')?.value).toBe('0.6');
  expect(props.previewLayerEffect).not.toHaveBeenCalled();
  act(() =>
    root?.render(
      <EditorInspectorLayerEffectsPanel
        {...props}
        layers={[{ ...group, groupChildren: [{ ...child, id: 'sibling-image', name: 'Sibling' }] }]}
        selection={{
          ...DEFAULT_SELECTION,
          hasSelection: false,
          selectedObjectCount: 0,
          selectedObjectId: null,
          selectedObjectIds: [],
        }}
      />
    )
  );
  expect(container?.textContent).toContain('editor.toolbar.layerEffectsSelectLayer');
  expect(queryNumericInput('editor.layerEffects.brightness')).toBeNull();
});

it('keeps root vector effects supported without admitting nested vector or group targets', () => {
  const vector = createLayer({ id: 'root-vector', type: 'shape', raster: false });
  const nestedVector = {
    id: 'nested-vector',
    name: 'Nested vector',
    type: 'shape' as const,
    typeLabel: 'Shape',
    effects: [ACTIVE_EFFECT],
  };
  const innerGroup = {
    id: 'inner-group',
    name: 'Inner group',
    type: 'group' as const,
    typeLabel: 'Group',
    groupChildren: [nestedVector],
  };
  const parent = createLayer({ id: 'outer-group', type: 'group', groupChildren: [innerGroup] });
  const selected = (id: string) => ({
    ...DEFAULT_SELECTION,
    selectedObjectId: id,
    selectedObjectIds: [id],
  });
  expect(resolveLayerEffectsActiveLayer([vector, parent], selected(vector.id), vector.id)).toEqual({
    id: vector.id,
    name: vector.name,
    effects: vector.effects,
  });
  expect(
    resolveLayerEffectsActiveLayer([vector, parent], selected(nestedVector.id), nestedVector.id)
  ).toBeNull();
  expect(
    resolveLayerEffectsActiveLayer([vector, parent], selected(innerGroup.id), innerGroup.id)
  ).toBeNull();
});

it('resolves source-image descendants already admitted by the raster toolbar and backend', () => {
  const child = {
    id: 'nested-source',
    name: 'Source image',
    type: 'source-image' as const,
    typeLabel: 'Source image',
    effects: [ACTIVE_EFFECT],
  };
  const parent = createLayer({ id: 'source-parent', type: 'group', groupChildren: [child] });
  const selection = {
    ...DEFAULT_SELECTION,
    selectedObjectId: child.id,
    selectedObjectIds: [child.id],
    selectedObjectType: 'source-image' as const,
  };
  expect(resolveLayerEffectsActiveLayer([parent], selection, child.id)).toEqual({
    id: child.id,
    name: child.name,
    effects: child.effects,
  });
});
