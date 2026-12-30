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

const getFilterMaskActions = vi.hoisted(() => vi.fn());
vi.mock('../../application/controller-context', () => ({
  useOptionalEditorController: () => ({ getFilterMaskActions }),
}));

vi.mock('../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/i18n')>()),
  translate: (key: string) => key,
}));

import { EditorInspectorLayerEffectsPanel } from './';
import { getAppliedRasterEffect } from './shared';
import { getLayerEffectCategoryLabel, resolveLayerEffectsActiveLayer } from './helpers';
import { pickLayerEffectControlProps } from './props';
import { createDefaultEditorRasterEffect } from '../../controller/layer-effects/registry';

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
  getFilterMaskActions.mockReset();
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
  const adjustments = container?.querySelector('[data-section="adjustments"]');
  const disclosures = Array.from(
    adjustments?.querySelectorAll<HTMLDetailsElement>(':scope > details.sniptale-disclosure') ?? []
  );
  expect(adjustments?.classList.contains('sniptale-parameter-stack')).toBe(true);
  expect(disclosures).toHaveLength(2);
  expect(disclosures[0]?.open).toBe(true);
  expect(disclosures[0]?.querySelector('summary')?.textContent).toBe(
    'editor.layerEffects.toneAndColor'
  );
  expect(disclosures[1]?.open).toBe(false);
  expect(disclosures[1]?.querySelector('summary')?.textContent).toBe('editor.layerEffects.gamma');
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

it('offers a selection or a layer mask copy and keeps filter mask controls in an empty list', () => {
  const commands = { select: vi.fn(), copy: vi.fn(), change: vi.fn(), remove: vi.fn() };
  getFilterMaskActions.mockReturnValue(commands);
  const props = renderPanel({
    layerEffectsState: { activeEffectId: null, category: 'filters', layerId: 'layer-1', query: '' },
    layers: [createLayer({ effects: [createDefaultEditorRasterEffect('grayscale')] })],
  });
  const click = (selector: string) => {
    const button = container?.querySelector<HTMLButtonElement>(selector);
    if (!button) throw new Error('Missing filter command ' + selector);
    act(() => button.click());
  };
  expect(getFilterMaskActions).toHaveBeenCalledWith('layer-1');
  click('[data-ui="editor.filters.addMask"] button');
  click('[data-ui="editor.filters.copyMask"]');
  expect(commands.select).toHaveBeenCalledOnce();
  expect(commands.copy).toHaveBeenCalledOnce();
  getFilterMaskActions.mockReturnValue({
    ...commands,
    mask: { enabled: true, inverted: false, feather: 6 },
    thumbnail: 'data:image/png;base64,QUJDRA==',
  });
  act(() =>
    root?.render(
      <EditorInspectorLayerEffectsPanel
        {...props}
        layers={[createLayer({ effects: [], effectCount: 0 })]}
      />
    )
  );
  expect(container?.textContent).toContain('editor.layerEffects.filtersEmpty');
  expect(queryNumericInput('editor.toolbar.layerMaskFeather')?.value).toBe('6');
  click('[data-ui="editor.filters.mask.thumbnail"]');
  click('[data-ui="editor.filters.mask.invert"]');
  click('button[aria-label="editor.toolbar.layerMaskDisable"]');
  click('[data-ui="editor.filters.mask.remove"]');
  expect(commands.select).toHaveBeenCalledTimes(2);
  expect(commands.change.mock.calls).toEqual([[{ inverted: true }], [{ enabled: false }]]);
  expect(commands.remove).toHaveBeenCalledOnce();
});

it('shows a real poster in the catalogue and forwards Bake from the image inspector', async () => {
  const bake = vi.fn(async () => {});
  const props = renderPanel({
    bakeLayerEffects: bake,
    layerEffectsState: { activeEffectId: null, category: 'filters', layerId: 'layer-1', query: '' },
  });
  expect(pickLayerEffectControlProps(props).bakeLayerEffects).toBe(bake);
  const add = container?.querySelector<HTMLButtonElement>('.review-preset-field button');
  await act(async () => add?.click());
  expect(container?.querySelector('img[src$="review-filter-invert.webp"]')).not.toBeNull();
  expect(container?.querySelector('img[src$="review-filter-monochrome.webp"]')).not.toBeNull();
  await act(async () => {
    container
      ?.querySelector('.review-preset-drawer input')
      ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  const button = container?.querySelector<HTMLButtonElement>(
    'button[title="editor.layerEffects.bakeEffectsHint"]'
  );
  await act(async () => button?.click());
  expect(bake).toHaveBeenCalledWith('layer-1');
});

it('cancels filter catalog preview via the header back/cancel button and restores trigger focus', async () => {
  const props = renderPanel({
    layerEffectsState: { activeEffectId: null, category: 'filters', layerId: 'layer-1', query: '' },
  });
  const add = container?.querySelector<HTMLButtonElement>('.review-preset-field button');
  await act(async () => add?.click());
  const back = container?.querySelector<HTMLButtonElement>(
    '.layer-effects-inspector .review-preset-drawer > .review-preset-header > button.review-preset-back'
  );
  expect(back?.getAttribute('aria-label')).toBe('common.actions.cancel');
  const invert = container
    ?.querySelector('img[src$="review-filter-invert.webp"]')
    ?.closest('button');
  await act(async () => {
    invert?.click();
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  });
  expect(props.previewLayerEffect).toHaveBeenCalledWith('layer-1', { id: 'invert', enabled: true });
  await act(async () => back?.click());
  expect(container?.querySelector('.review-preset-drawer')).toBeNull();
  expect(props.resetLayerEffectPreview).toHaveBeenCalledWith('layer-1');
  expect(document.activeElement).toBe(add);
});

it('hides Bake when the raster permission owner rejects the target', () => {
  const canBakeLayerEffects = vi.fn(() => false);
  const props = renderPanel({
    bakeLayerEffects: vi.fn(async () => {}),
    canBakeLayerEffects,
    layerEffectsState: { activeEffectId: null, category: 'filters', layerId: 'layer-1', query: '' },
  });
  expect(pickLayerEffectControlProps(props).canBakeLayerEffects).toBe(canBakeLayerEffects);
  expect(canBakeLayerEffects).toHaveBeenCalledWith('layer-1');
  expect(
    container?.querySelector('button[title="editor.layerEffects.bakeEffectsHint"]')
  ).toBeNull();
});

it('edits the retained filter rows and can add a filter from the illustrated catalog', async () => {
  const vignette = createDefaultEditorRasterEffect('vignette');
  const sepia = createDefaultEditorRasterEffect('sepia');
  const props = renderPanel({
    layers: [createLayer({ effects: [vignette, sepia] })],
    layerEffectsState: { activeEffectId: null, category: 'filters', layerId: 'layer-1', query: '' },
  });
  const featured = container?.querySelector('[data-layer-filter="vignette"]');
  const secondary = container?.querySelector('[data-layer-filter="sepia"]');
  const click = async (container: ParentNode | null | undefined, selector: string) => {
    const button = container?.querySelector<HTMLElement>(selector);
    if (!button) throw new Error('Expected enabled layer effect action');
    await act(async () => button.click());
  };
  await click(featured, 'summary');
  expect(featured?.querySelector('fieldset')).not.toBeNull();
  await click(featured, 'summary');
  expect(featured?.querySelector('fieldset')).toBeNull();
  expect(featured?.querySelector('[role="switch"]')?.getAttribute('data-state-label')).toBe(
    'shared.ui.stateChoice.shortOn'
  );
  await click(featured, '[role="switch"]');
  expect(featured?.querySelector('fieldset')).toBeNull();
  await click(featured, 'button[title="videoEditor.sidebar.sourceFiltersDown"]');
  await click(secondary, 'button[title="videoEditor.sidebar.sourceFiltersUp"]');
  await click(featured, 'summary');
  await click(featured, 'button[title="editor.toolbar.layerEffectsRemove"]');
  expect(featured?.querySelector('fieldset')).toBeNull();
  expect(props.updateLayerEffect).toHaveBeenCalledWith('layer-1', { ...vignette, enabled: false });
  expect(props.updateLayerEffect).toHaveBeenCalledWith('layer-1', vignette, 1);
  expect(props.updateLayerEffect).toHaveBeenCalledWith('layer-1', sepia, -1);
  expect(props.removeLayerEffect).toHaveBeenCalledWith('layer-1', 'vignette');
  await click(container, '.review-preset-field button');
  const poster = container?.querySelector('img[src$="review-filter-invert.webp"]');
  const choice = poster?.closest('button');
  await act(async () => choice?.click());
  const footer = container?.querySelector('.review-preset-drawer footer');
  const add = Array.from(footer?.querySelectorAll('button') ?? []).find((button) =>
    button.textContent?.includes('common.actions.add')
  );
  await act(async () => add?.click());
  expect(props.applyLayerEffect).toHaveBeenCalledWith('layer-1', { id: 'invert', enabled: true });
});

it.each([
  { type: 'background', effects: [ACTIVE_EFFECT] },
  { type: 'image', effects: [{ ...ACTIVE_EFFECT, enabled: false }] },
] satisfies Array<Partial<EditorLayerItem>>)(
  'hides Bake for $type without a bakeable stack',
  (layer) => {
    renderPanel({
      bakeLayerEffects: vi.fn(async () => {}),
      layers: [createLayer(layer)],
      layerEffectsState: {
        activeEffectId: null,
        category: 'filters',
        layerId: 'layer-1',
        query: '',
      },
    });
    expect(
      container?.querySelector('button[title="editor.layerEffects.bakeEffectsHint"]')
    ).toBeNull();
  }
);

it('restores the accepted slider value when the correction command rejects', async () => {
  const updateLayerEffect = vi.fn(async () => {
    throw new Error('Correction refused');
  });
  renderPanel({ updateLayerEffect });
  const label = 'editor.layerEffects.brightness';
  await act(async () => {
    const input = queryNumericInput(`${label} range`);
    input?.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    input?.dispatchEvent(new KeyboardEvent('keyup', { key: 'End', bubbles: true }));
  });
  expect(updateLayerEffect).toHaveBeenCalledWith('layer-1', {
    id: 'brightness',
    enabled: true,
    amount: 1,
  });
  expect(queryNumericInput(`${label} range`)?.value).toBe('0.25');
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
    type: vector.type,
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
    type: child.type,
    effects: child.effects,
  });
});
