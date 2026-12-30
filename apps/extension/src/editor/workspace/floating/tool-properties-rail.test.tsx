// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { EditorTool } from '../../../features/editor/document/types';
import type { CompactCommand } from '../../inspector/compact';
import type { EditorToolbarSelectionState } from '../toolbar/types';
import { useEditorStore } from '../../state/useEditorStore';
import { cancelEditorTransientInteraction } from '../../controller/input/canvas-actions/transient';
import { serializeEditorDrawingMetadata } from '../../document/import-boundary';

const listeners = new Map<string, Set<() => void>>();
const mocks = vi.hoisted(() => ({
  drawingOptions: vi.fn((props: { selectedType?: string | null; tool: string }) => (
    <div data-ui={`drawing-options.${props.tool}`}>{props.selectedType}</div>
  )),
}));
let activeCanvasObjects: object[] = [];
const controller = {
  cancelTransientInteraction: () =>
    cancelEditorTransientInteraction({
      canvas: controller.canvas as never,
      activeTool: 'select',
      drawSession: null,
      cropGuide: null,
      clearCropSelection: vi.fn(),
      switchToSelectTool: vi.fn(),
      syncRuntimeState: vi.fn(),
    }),
  getRasterRuntime: vi.fn(() => null),
  clearSelection: vi.fn(),
  getCompoundActions: vi.fn(),
  groupSelectedLayers: vi.fn(),
  mergeSelectedLayers: vi.fn(),
  ungroupSelectedLayers: vi.fn(),
  canvas: {
    getActiveObjects: () => activeCanvasObjects,
    discardActiveObject: () => {
      activeCanvasObjects = [];
    },
    requestRenderAll: vi.fn(),
    off: vi.fn((event: string, handler: () => void) => listeners.get(event)?.delete(handler)),
    on: vi.fn((event: string, handler: () => void) => {
      const bucket = listeners.get(event) ?? new Set();
      bucket.add(handler);
      listeners.set(event, bucket);
    }),
  },
};

vi.mock('../../application/controller-context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../application/controller-context')>()),
  useEditorController: () => controller,
}));
vi.mock('../../drawing/options', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../drawing/options')>()),
  EditorDrawingOptions: mocks.drawingOptions,
}));

vi.mock('./raster-tools', () => ({
  useRasterToolPropertiesDisclosure: () => null,
  EditorRasterSelectionActions: () => <div data-ui="raster-selection-actions" />,
  EditorRasterProperties: (props: {
    runtime: { setTool: (tool: string) => void };
    onBeforeToolChange?: () => void;
  }) => (
    <button
      data-ui="raster-tools"
      onClick={() => {
        props.onBeforeToolChange?.();
        props.runtime.setTool('select');
      }}
    />
  ),
}));

import { getDocumentFloatingEscapeStack } from '@sniptale/ui/floating-interactions/dismissal';
import {
  beginEditorDrawingSelectionContinuity,
  clearEditorDrawingSelectionContinuity,
} from '../../controller/draw-workflow/selection-actions-continuity';
import { EditorFloatingToolPropertiesRail } from './tool-properties-rail';

let container: HTMLDivElement;
let root: Root;

function command(id: string): CompactCommand {
  return { content: <div data-ui={`content.${id}`} />, id, title: id, trigger: id };
}

function selection(
  overrides: Partial<EditorToolbarSelectionState> = {}
): EditorToolbarSelectionState {
  return {
    hasSelection: false,
    selectedObjectCount: 0,
    selectedObjectId: null,
    selectedObjectType: null,
    ...overrides,
  };
}

function renderRail(
  overrides: {
    activeTool?: EditorTool;
    collapsedDrawingOptionsTool?: EditorTool | null;
    documentController?: { compactCommandGroups?: CompactCommand[][]; inspector?: string };
    hasImage?: boolean;
    leftDrawerOpen?: boolean;
    selection?: Partial<EditorToolbarSelectionState>;
  } = {}
) {
  const documentController = Object.assign(Object.create(null), {
    compactCommandGroups: [[command('step-color'), command('step-size')]],
    inspector: 'tool',
    ...overrides.documentController,
  });
  act(() => {
    root.render(
      <EditorFloatingToolPropertiesRail
        activeTool={overrides.activeTool ?? 'pencil'}
        collapsedDrawingOptionsTool={overrides.collapsedDrawingOptionsTool ?? null}
        documentController={documentController}
        hasImage={overrides.hasImage ?? true}
        leftDrawerOpen={overrides.leftDrawerOpen ?? false}
        selection={selection(overrides.selection)}
      />
    );
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  listeners.clear();
  vi.clearAllMocks();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  useEditorStore.setState({ layers: [] });
  vi.unstubAllGlobals();
});

it('shows a mixed family until the selected texts share the same font', () => {
  const text = (id: string, fontFamily: 'face-literata' | 'serif') => ({
    sniptaleId: id,
    sniptaleDrawingJson: serializeEditorDrawingMetadata({
      id,
      kind: 'text',
      text: 'Текст',
      fontFamily,
      fontSize: 24,
      color: '#222222',
      backgroundColor: null,
      bounds: { x: 10, y: 30, width: 120, height: 40 },
    }),
  });
  const selection = { hasSelection: true, selectedObjectCount: 2, selectedObjectType: 'text' };
  activeCanvasObjects = [text('a', 'face-literata'), text('b', 'serif')];
  renderRail({ activeTool: 'select', selection });
  expect(mocks.drawingOptions.mock.lastCall?.[0]).toMatchObject({ selectedFontFamily: null });
  activeCanvasObjects = [text('a', 'face-literata'), text('b', 'face-literata')];
  renderRail({ activeTool: 'select', selection });
  expect(mocks.drawingOptions.mock.lastCall?.[0]).toMatchObject({
    selectedFontFamily: 'face-literata',
  });
  activeCanvasObjects = [];
});

it('anchors current drawing tools and renders their shared options directly', () => {
  renderRail({ activeTool: 'pencil', documentController: { compactCommandGroups: [] } });
  expect(container.querySelector('[data-ui="drawing-options.pencil"]')).not.toBeNull();
  const properties = container.querySelector<HTMLElement>(
    '[data-ui="editor.floating.tool-properties"]'
  );
  expect(properties?.parentElement?.className).not.toContain('left-1/2');
  expect(properties?.parentElement?.className).not.toContain('-translate-x-1/2');
  expect(properties?.className).not.toContain('!rounded-none');
  expect(properties?.className).toContain('overflow-y-hidden');

  renderRail({
    activeTool: 'select',
    documentController: { compactCommandGroups: [] },
    selection: { hasSelection: true, selectedObjectCount: 1, selectedObjectType: 'blur' },
  });
  expect(container.querySelector('[data-ui="drawing-options.blur"]')).not.toBeNull();
});

it('shows blur settings immediately when the blur tool is selected', () => {
  renderRail({ activeTool: 'blur', documentController: { compactCommandGroups: [] } });
  expect(container.querySelector('[data-ui="drawing-options.blur"]')).not.toBeNull();
});

it('keeps retained step command groups interactive and dismissible', () => {
  renderRail({ activeTool: 'step' });
  expect(
    container.querySelector<HTMLElement>('[data-ui="editor.floating.tool-properties"]')?.className
  ).not.toContain('overflow-y-hidden');
  const button = container.querySelector<HTMLButtonElement>(
    '[data-ui="editor.floating.tool-properties.group.fill"]'
  );
  expect(button).not.toBeNull();
  act(() => button?.click());
  expect(
    container.querySelector('[data-ui="editor.floating.tool-properties.popover.fill"]')
  ).not.toBeNull();
  act(() => document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
  expect(
    container.querySelector('[data-ui="editor.floating.tool-properties.popover.fill"]')
  ).toBeNull();
});

it('keeps frame controls in the shared top toolbar and hides unavailable surfaces', () => {
  renderRail({ activeTool: 'frame-annotation', documentController: { compactCommandGroups: [] } });
  expect(container.querySelector('[data-ui="editor.floating.tool-properties"]')).toBeNull();

  renderRail({ activeTool: 'select', documentController: { compactCommandGroups: [] } });
  expect(container.querySelector('[data-ui="editor.floating.tool-properties"]')).toBeNull();

  renderRail({
    activeTool: 'step',
    documentController: { inspector: 'frame' },
    hasImage: false,
  });
  expect(container.querySelector('[data-ui="editor.floating.tool-properties"]')).toBeNull();
});

it('keeps drawing options stable during canvas interaction and only honors an explicit toggle', () => {
  renderRail({ activeTool: 'pencil' });
  act(() => listeners.get('mouse:down')?.forEach((handler) => handler()));
  expect(container.querySelector('[data-ui="editor.floating.tool-properties"]')).not.toBeNull();
  expect(controller.canvas.on).not.toHaveBeenCalled();

  renderRail({ activeTool: 'pencil', collapsedDrawingOptionsTool: 'pencil' });
  expect(container.querySelector('[data-ui="editor.floating.tool-properties"]')).toBeNull();

  renderRail({
    activeTool: 'shape',
    collapsedDrawingOptionsTool: 'shape',
    selection: { hasSelection: true, selectedObjectCount: 1, selectedObjectType: 'shape' },
  });
  expect(container.querySelector('[data-ui="editor.floating.tool-properties"]')).toBeNull();

  renderRail({
    activeTool: 'select',
    collapsedDrawingOptionsTool: 'pencil',
    selection: { hasSelection: true, selectedObjectCount: 1, selectedObjectType: 'pencil' },
  });
  expect(container.querySelector('[data-ui="drawing-options.pencil"]')).not.toBeNull();

  renderRail({
    activeTool: 'select',
    selection: {
      hasSelection: true,
      selectedObjectCount: 2,
      selectedObjectType: null,
      selectedObjectsAreDrawing: true,
    },
  });
  expect(container.querySelector('[data-ui="editor.floating.tool-properties"]')).toBeNull();
  expect(container.querySelector('[data-ui="editor.floating.selection-actions"]')).not.toBeNull();
});

it('places selection actions beside drawing properties and allows deselection', () => {
  renderRail({
    activeTool: 'select',
    selection: { hasSelection: true, selectedObjectCount: 1, selectedObjectType: 'pencil' },
  });
  const properties = container.querySelector('[data-ui="editor.floating.tool-properties"]');
  const actions = container.querySelector('[data-ui="editor.floating.selection-actions"]');
  expect(actions?.querySelector('[data-ui="drawing.selection.actions.front"]')).toBeNull();
  expect(properties?.parentElement).toBe(actions?.parentElement);
  expect(properties?.querySelector('[data-ui="drawing.selection.actions"]')).toBeNull();
  expect(actions?.querySelector('[data-ui="drawing.selection.actions.group"]')).toBeNull();
  expect(actions?.querySelector('[data-ui="drawing.selection.actions.merge"]')).toBeNull();
  act(() =>
    actions
      ?.querySelector<HTMLButtonElement>('[data-ui="content.toolbar.drawing-options.deselect"]')
      ?.click()
  );
  expect(controller.clearSelection).toHaveBeenCalledOnce();
});

it('shows a single contour button for eligible selections without expanding the layer commands', () => {
  const selection = {
    hasSelection: true,
    selectedObjectCount: 2,
    selectedObjectType: null,
    selectedObjectsAreDrawing: true,
  };
  controller.getCompoundActions.mockReturnValueOnce({ operation: null, cancel: vi.fn() });
  renderRail({ activeTool: 'select', selection });
  expect(container.querySelectorAll('[data-ui="editor.contours"]')).toHaveLength(1);
  expect(container.querySelector('[data-ui="editor.contours.union"]')).toBeNull();
  renderRail({
    activeTool: 'select',
    selection: { ...selection, selectedObjectsAreDrawing: false },
  });
  expect(container.querySelector('[data-ui="editor.contours"]')).toBeNull();
});

it('omits empty properties and exposes group and merge for multiple selected layers', () => {
  useEditorStore.setState({
    layers: [
      { id: 'first', type: 'shape', selected: true, locked: false, immutable: false },
      { id: 'second', type: 'shape', selected: true, locked: false, immutable: false },
    ] as never,
  });
  renderRail({
    activeTool: 'select',
    selection: {
      hasSelection: true,
      selectedObjectCount: 2,
      selectedObjectType: null,
      selectedObjectsAreDrawing: true,
    },
  });
  act(() =>
    container
      .querySelector<HTMLButtonElement>('[data-ui="drawing.selection.actions.reveal"]')
      ?.click()
  );
  const properties = container.querySelector('[data-ui="editor.floating.tool-properties"]');
  const actions = container.querySelector('[data-ui="editor.floating.selection-actions"]');
  expect(properties).toBeNull();
  expect(actions?.className).not.toContain('!rounded-none');
  expect(actions?.querySelector('[data-ui="drawing.selection.actions"]')?.className).toContain(
    'gap-2'
  );
  act(() =>
    actions
      ?.querySelector<HTMLButtonElement>('[data-ui="drawing.selection.actions.group"]')
      ?.click()
  );
  act(() =>
    actions
      ?.querySelector<HTMLButtonElement>('[data-ui="drawing.selection.actions.merge"]')
      ?.click()
  );
  expect(controller.groupSelectedLayers).toHaveBeenCalledOnce();
  expect(controller.mergeSelectedLayers).toHaveBeenCalledOnce();
});

it('uses layer selection guards and offers ungroup for a selected group', () => {
  useEditorStore.setState({
    layers: [
      { id: 'first', type: 'shape', selected: true, locked: true },
      { id: 'second', type: 'shape', selected: true, locked: false },
    ] as never,
  });
  renderRail({
    activeTool: 'select',
    selection: {
      hasSelection: true,
      selectedObjectCount: 2,
      selectedObjectsAreDrawing: true,
    },
  });
  act(() =>
    container
      .querySelector<HTMLButtonElement>('[data-ui="drawing.selection.actions.reveal"]')
      ?.click()
  );
  expect(
    container.querySelector<HTMLButtonElement>('[data-ui="drawing.selection.actions.group"]')
      ?.disabled
  ).toBe(true);
  expect(
    container.querySelector<HTMLButtonElement>('[data-ui="drawing.selection.actions.merge"]')
      ?.disabled
  ).toBe(true);

  useEditorStore.setState({
    layers: [{ id: 'group', type: 'group', selected: true, locked: false }] as never,
  });
  renderRail({
    activeTool: 'select',
    selection: {
      hasSelection: true,
      selectedObjectCount: 1,
      selectedObjectsAreDrawing: true,
    },
  });
  const ungroup = container.querySelector<HTMLButtonElement>(
    '[data-ui="drawing.selection.actions.ungroup"]'
  );
  expect(ungroup?.disabled).toBe(false);
  expect(container.querySelector('[data-ui="drawing.selection.actions.merge"]')).toBeNull();
  act(() => ungroup?.click());
  expect(controller.ungroupSelectedLayers).toHaveBeenCalledOnce();
});

it('keeps the shared shell gap after viewport changes', () => {
  const toolbar = document.createElement('div');
  toolbar.dataset['ui'] = 'editor.floating.tool-rail';
  document.body.append(toolbar);
  const bounds = vi.spyOn(toolbar, 'getBoundingClientRect');
  bounds.mockReturnValue(new DOMRect(20, 12, 400, 52));
  renderRail();
  const panel = container.querySelector<HTMLElement>('[data-ui="editor.floating.tool-properties"]');
  expect(panel?.parentElement?.style.top).toBe('65px');
  bounds.mockReturnValue(new DOMRect(12, 136, 400, 94));
  act(() => window.dispatchEvent(new Event('resize')));
  expect(panel?.parentElement?.style.top).toBe('231px');
  toolbar.remove();
});

it('keeps expanded commands when selected layer kind or composition changes and resets on clear', () => {
  const single = {
    hasSelection: true,
    selectedObjectCount: 1,
    selectedObjectType: 'pencil' as const,
  };
  renderRail({ activeTool: 'select', selection: single });
  const reveal = () =>
    container.querySelector<HTMLButtonElement>('[data-ui="drawing.selection.actions.reveal"]');
  act(() => reveal()?.click());
  renderRail({ activeTool: 'select', selection: { ...single, selectedObjectType: 'shape' } });
  expect(reveal()?.getAttribute('aria-expanded')).toBe('true');
  renderRail({
    activeTool: 'select',
    selection: { hasSelection: true, selectedObjectCount: 2, selectedObjectsAreDrawing: true },
  });
  expect(reveal()?.getAttribute('aria-expanded')).toBe('true');
  renderRail({ activeTool: 'select', selection: { hasSelection: false, selectedObjectCount: 0 } });
  expect(reveal()).toBeNull();
  renderRail({ activeTool: 'select', selection: single });
  expect(reveal()?.getAttribute('aria-expanded')).toBe('false');
});

it.each(['image', 'source-image', 'background'] as const)(
  'shows raster controls for one selected %s without inspector navigation',
  (selectedObjectType) => {
    const snapshot = { available: true };
    controller.getRasterRuntime.mockReturnValue({
      subscribe: () => () => undefined,
      getSnapshot: () => snapshot,
    } as never);
    renderRail({
      activeTool: 'select',
      documentController: { inspector: 'ai' },
      selection: { hasSelection: true, selectedObjectCount: 1, selectedObjectType },
    });
    expect(container.querySelector('[data-ui="raster-tools"]')).not.toBeNull();
    controller.getRasterRuntime.mockReturnValue(null);
  }
);

it('keeps the selected source when the raster tool callback activates Select', () => {
  const source = { sniptaleId: 'source', sniptaleType: 'source-image' };
  activeCanvasObjects = [source];
  const snapshot = { available: true };
  const setTool = vi.fn();
  controller.getRasterRuntime.mockReturnValue({
    subscribe: () => () => undefined,
    getSnapshot: () => snapshot,
    setTool,
  } as never);
  renderRail({
    activeTool: 'select',
    selection: { hasSelection: true, selectedObjectCount: 1, selectedObjectType: 'source-image' },
  });
  act(() => container.querySelector<HTMLButtonElement>('[data-ui="raster-tools"]')?.click());
  expect(setTool).toHaveBeenCalledWith('select');
  expect(controller.canvas.getActiveObjects()).toEqual([source]);
  activeCanvasObjects = [];
  controller.getRasterRuntime.mockReturnValue(null);
});

it('centers the raster entry below the main toolbar instead of its Cursor button', () => {
  const toolbar = document.createElement('div');
  toolbar.dataset['ui'] = 'editor.floating.tool-rail';
  toolbar.getBoundingClientRect = () => new DOMRect(400, 12, 400, 50);
  const cursor = document.createElement('button');
  cursor.dataset['ui'] = 'editor.floating.tool-rail.select';
  cursor.getBoundingClientRect = () => new DOMRect(406, 18, 28, 28);
  toolbar.append(cursor);
  document.body.append(toolbar);
  const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(270);
  const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(42);
  const snapshot = { available: true, editing: false };
  controller.getRasterRuntime.mockReturnValue({
    subscribe: () => () => undefined,
    getSnapshot: () => snapshot,
  } as never);
  try {
    renderRail({
      activeTool: 'select',
      selection: { hasSelection: true, selectedObjectCount: 1, selectedObjectType: 'image' },
    });
    const panel = container.querySelector<HTMLElement>(
      '[data-ui="editor.floating.raster-tools"]'
    )?.parentElement;
    expect(panel?.style.left).toBe('465px');
    expect(panel?.style.top).toBe('63px');
  } finally {
    width.mockRestore();
    height.mockRestore();
    toolbar.remove();
    controller.getRasterRuntime.mockReturnValue(null);
  }
});

it.each(['active', 'empty'] as const)(
  'keeps the separate %s mask strip when Cursor has no properties',
  (mask) => {
    const snapshot = { available: true, editing: true, tool: null, error: null, selection: mask };
    controller.getRasterRuntime.mockReturnValue({
      subscribe: () => () => undefined,
      getSnapshot: () => snapshot,
    } as never);
    try {
      renderRail({
        activeTool: 'select',
        selection: { hasSelection: true, selectedObjectCount: 1, selectedObjectType: 'image' },
      });
      expect(container.querySelector('[data-ui="editor.floating.raster-tools"]')).toBeNull();
      expect(
        container.querySelector('[data-ui="editor.floating.raster-selection-actions"]')
      ).not.toBeNull();
      expect(container.querySelector('[data-ui="raster-selection-actions"]')).not.toBeNull();
    } finally {
      controller.getRasterRuntime.mockReturnValue(null);
    }
  }
);

it('omits the raster action strip when a selected image has no pixel mask', () => {
  const snapshot = {
    available: true,
    editing: true,
    tool: 'select',
    error: null,
    selection: 'none',
  };
  controller.getRasterRuntime.mockReturnValue({
    subscribe: () => () => undefined,
    getSnapshot: () => snapshot,
  } as never);
  try {
    renderRail({
      activeTool: 'select',
      selection: { hasSelection: true, selectedObjectCount: 1, selectedObjectType: 'image' },
    });
    expect(container.querySelector('[data-ui="editor.floating.raster-tools"]')).not.toBeNull();
    expect(
      container.querySelector('[data-ui="editor.floating.raster-selection-actions"]')
    ).toBeNull();
  } finally {
    controller.getRasterRuntime.mockReturnValue(null);
  }
});

it('closes nested Escape layers before the tool properties popover and supports toolbar arrows', () => {
  renderRail({ activeTool: 'step' });

  const toolbar = container.querySelector<HTMLElement>(
    '[data-ui="editor.floating.tool-properties"]'
  )!;
  expect(toolbar.getAttribute('role')).toBe('toolbar');

  const fillTrigger = container.querySelector<HTMLButtonElement>(
    '[data-ui="editor.floating.tool-properties.group.fill"]'
  )!;
  const groupButtons = [
    ...toolbar.querySelectorAll<HTMLButtonElement>(
      'button[data-ui^="editor.floating.tool-properties.group."]'
    ),
  ];
  expect(groupButtons.length).toBeGreaterThanOrEqual(2);
  const secondTrigger = groupButtons[1]!;
  fillTrigger.focus();
  act(() => {
    fillTrigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  });
  expect(document.activeElement).toBe(secondTrigger);

  act(() => fillTrigger.click());
  expect(
    container.querySelector('[data-ui="editor.floating.tool-properties.popover.fill"]')
  ).not.toBeNull();

  const onNestedEscape = vi.fn(() => true);
  const popNested = getDocumentFloatingEscapeStack(document).push({ onEscape: onNestedEscape });
  try {
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onNestedEscape).toHaveBeenCalledOnce();
    expect(
      container.querySelector('[data-ui="editor.floating.tool-properties.popover.fill"]')
    ).not.toBeNull();
  } finally {
    popNested();
  }

  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(
    container.querySelector('[data-ui="editor.floating.tool-properties.popover.fill"]')
  ).toBeNull();
  expect(document.activeElement).toBe(fillTrigger);
});

it('retains expanded selection actions and disables layer commands during same-tool creation', () => {
  const canvas = controller.canvas as never;
  useEditorStore.setState({
    layers: [
      { id: 'shape-1', type: 'shape', selected: true, locked: false, immutable: false },
    ] as never,
  });
  renderRail({
    activeTool: 'shape',
    selection: {
      hasSelection: true,
      selectedObjectCount: 1,
      selectedObjectId: 'shape-1',
      selectedObjectType: 'shape',
      selectedObjectsAreDrawing: true,
    },
  });

  const actionsRoot = container.querySelector('[data-ui="editor.floating.selection-actions"]');
  const reveal = () =>
    container.querySelector<HTMLButtonElement>('[data-ui="drawing.selection.actions.reveal"]');
  expect(actionsRoot).not.toBeNull();
  act(() => reveal()?.click());
  expect(reveal()?.getAttribute('aria-expanded')).toBe('true');

  // Begin same-tool creation: real selection becomes empty, layers unselected, continuity active
  act(() => {
    beginEditorDrawingSelectionContinuity(canvas, 'shape');
    useEditorStore.setState({
      layers: [
        { id: 'shape-1', type: 'shape', selected: false, locked: false, immutable: false },
      ] as never,
    });
  });
  renderRail({
    activeTool: 'shape',
    selection: {
      hasSelection: false,
      selectedObjectCount: 0,
      selectedObjectId: null,
      selectedObjectType: null,
      selectedObjectsAreDrawing: false,
    },
  });

  // Same DOM node stays mounted, disclosure stays expanded, all layer commands disabled
  expect(container.querySelector('[data-ui="editor.floating.selection-actions"]')).toBe(
    actionsRoot
  );
  expect(reveal()?.getAttribute('aria-expanded')).toBe('true');
  for (const suffix of ['front', 'forward', 'backward', 'back', 'duplicate', 'delete']) {
    expect(
      container.querySelector<HTMLButtonElement>(`[data-ui="drawing.selection.actions.${suffix}"]`)
        ?.disabled
    ).toBe(true);
  }
  expect(
    container.querySelector<HTMLButtonElement>(
      '[data-ui="content.toolbar.drawing-options.deselect"]'
    )?.disabled
  ).toBe(true);

  // Runtime reconciliation and selection publication share one synchronous event.
  // Batch the corresponding prop update too; do not render an artificial empty selection.
  act(() => {
    clearEditorDrawingSelectionContinuity(canvas);
    useEditorStore.setState({
      layers: [
        { id: 'shape-2', type: 'shape', selected: true, locked: false, immutable: false },
        { id: 'shape-1', type: 'shape', selected: false, locked: false, immutable: false },
      ] as never,
    });
    renderRail({
      activeTool: 'shape',
      selection: {
        hasSelection: true,
        selectedObjectCount: 1,
        selectedObjectId: 'shape-2',
        selectedObjectType: 'shape',
        selectedObjectsAreDrawing: true,
      },
    });
  });
  expect(container.querySelector('[data-ui="editor.floating.selection-actions"]')).toBe(
    actionsRoot
  );
  expect(reveal()?.getAttribute('aria-expanded')).toBe('true');
  expect(
    container.querySelector<HTMLButtonElement>('[data-ui="drawing.selection.actions.delete"]')
      ?.disabled
  ).toBe(false);
  expect(
    container.querySelector<HTMLButtonElement>(
      '[data-ui="content.toolbar.drawing-options.deselect"]'
    )?.disabled
  ).toBe(false);

  // Failed/cancelled draft (or tool switch) drops actions and resets disclosure
  act(() => {
    beginEditorDrawingSelectionContinuity(canvas, 'shape');
    useEditorStore.setState({ layers: [] });
  });
  renderRail({
    activeTool: 'shape',
    selection: { hasSelection: false, selectedObjectCount: 0 },
  });
  expect(container.querySelector('[data-ui="editor.floating.selection-actions"]')).toBe(
    actionsRoot
  );

  // Switching tool drops continuity immediately
  renderRail({
    activeTool: 'arrow',
    selection: { hasSelection: false, selectedObjectCount: 0 },
  });
  expect(container.querySelector('[data-ui="editor.floating.selection-actions"]')).toBeNull();
  act(() => clearEditorDrawingSelectionContinuity(canvas));
});
