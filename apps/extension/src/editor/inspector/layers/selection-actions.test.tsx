// @vitest-environment jsdom
import React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const controllerMocks = vi.hoisted(() => ({
  bringForwardSelection: vi.fn(),
  bringSelectionToFront: vi.fn(),
  deleteSelection: vi.fn(),
  duplicateSelection: vi.fn(),
  groupSelectedLayers: vi.fn(),
  mergeSelectedLayers: vi.fn(),
  sendBackwardSelection: vi.fn(),
  sendSelectionToBack: vi.fn(),
  ungroupSelectedLayers: vi.fn(),
}));

vi.mock('../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/i18n')>()),
  translate: (key: string) => key,
}));

vi.mock('../../application/controller-context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../application/controller-context')>()),
  useEditorController: () => controllerMocks,
}));

vi.mock('../../chrome/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../chrome/ui')>()),
  EditorIconButton: (
    props: React.ButtonHTMLAttributes<HTMLButtonElement> & {
      title: string;
      'data-hint-description'?: string;
      variant?: string;
      danger?: boolean;
    }
  ) => (
    <button
      type="button"
      title={props.title}
      aria-keyshortcuts={props['aria-keyshortcuts']}
      data-hint-description={props['data-hint-description']}
      disabled={props.disabled}
      data-danger={String(Boolean(props.danger))}
      data-variant={props.variant ?? 'tool'}
      onClick={props.onClick}
    >
      {props.title}
    </button>
  ),
}));

import { LayerSelectionActions } from './selection-actions';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

type SelectionActionProps = {
  layers: Array<{
    id: string;
    immutable?: boolean;
    locked?: boolean;
    selected?: boolean;
    type?: string;
  }>;
  selectedObjectCount: number;
};

function renderSelectionActions(props: SelectionActionProps) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  act(() => {
    root?.render(
      <LayerSelectionActions
        layers={props.layers as never}
        selectedObjectCount={props.selectedObjectCount}
      />
    );
  });
}

function getButtons() {
  return Array.from(container?.querySelectorAll<HTMLButtonElement>('button') ?? []);
}

function getButton(title: string) {
  const button = getButtons().find((item) => item.title.startsWith(title));
  expect(button).toBeDefined();
  return button as HTMLButtonElement;
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe('LayerSelectionActions layout', () => {
  it('renders reorder and mass-action groups in the confirmed order', () => {
    renderSelectionActions({
      layers: [
        { id: 'layer-1', immutable: false, selected: true, type: 'shape' },
        { id: 'layer-2', immutable: false, selected: true, type: 'shape' },
      ],
      selectedObjectCount: 2,
    });

    const groups = Array.from(
      container?.querySelectorAll<HTMLElement>('[data-ui^="editor.layers.selection-actions."]') ??
        []
    );
    expect(groups.map((group) => group.getAttribute('data-ui'))).toEqual([
      'editor.layers.selection-actions.reorder-group',
      'editor.layers.selection-actions.mass-group',
    ]);
    expect(groups[0]?.querySelectorAll('button')).toHaveLength(4);
    expect(groups[1]?.querySelectorAll('button')).toHaveLength(4);
    expect(groups[1]?.querySelectorAll('button')[0]?.getAttribute('title')).toBe(
      'editor.toolbar.mergeLayers'
    );
    expect(groups[1]?.querySelectorAll('button')[1]?.getAttribute('title')).toBe(
      'editor.toolbar.groupLayers'
    );
    expect(getButtons().every((button) => button.getAttribute('data-variant') === 'utility')).toBe(
      true
    );
  });
});

describe('LayerSelectionActions behavior routing', () => {
  it.each([
    ['Win32', 'Control+D'],
    ['MacIntel', 'Meta+D'],
  ])('separates the action label, explanation and shortcut on %s', (platform, chord) => {
    vi.stubGlobal('navigator', { platform });
    try {
      renderSelectionActions({
        layers: [{ id: 'layer-1', selected: true, type: 'shape' }],
        selectedObjectCount: 1,
      });
      const duplicate = getButton('editor.toolbar.duplicateLayer');
      expect(duplicate.title).toBe('editor.toolbar.duplicateLayer');
      expect(duplicate.dataset['hintDescription']).toBe('editor.toolbar.duplicateLayerHint');
      expect(duplicate.getAttribute('aria-keyshortcuts')).toBe(chord);
      const remove = getButton('editor.toolbar.deleteLayer');
      expect(remove.getAttribute('aria-keyshortcuts')).toBe('Delete');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('routes every action through the controller', () => {
    renderSelectionActions({
      layers: [
        { id: 'layer-1', immutable: false, selected: true, type: 'shape' },
        { id: 'layer-2', immutable: false, selected: true, type: 'shape' },
      ],
      selectedObjectCount: 2,
    });

    act(() => {
      getButton('editor.toolbar.frontLayer').click();
      getButton('editor.toolbar.raiseSelection').click();
      getButton('editor.toolbar.lowerSelection').click();
      getButton('editor.toolbar.backLayer').click();
      getButton('editor.toolbar.mergeLayers').click();
      getButton('editor.toolbar.groupLayers').click();
      getButton('editor.toolbar.duplicateLayer').click();
      getButton('editor.toolbar.deleteLayer').click();
    });

    expect(controllerMocks.bringSelectionToFront).toHaveBeenCalledOnce();
    expect(controllerMocks.bringForwardSelection).toHaveBeenCalledOnce();
    expect(controllerMocks.sendBackwardSelection).toHaveBeenCalledOnce();
    expect(controllerMocks.sendSelectionToBack).toHaveBeenCalledOnce();
    expect(controllerMocks.mergeSelectedLayers).toHaveBeenCalledOnce();
    expect(controllerMocks.groupSelectedLayers).toHaveBeenCalledOnce();
    expect(controllerMocks.duplicateSelection).toHaveBeenCalledOnce();
    expect(controllerMocks.deleteSelection).toHaveBeenCalledOnce();
    expect(getButton('editor.toolbar.deleteLayer').getAttribute('data-danger')).toBe('true');
  });

  it('offers ungroup for one selected group', () => {
    renderSelectionActions({
      layers: [{ id: 'group-1', selected: true, type: 'group' }],
      selectedObjectCount: 1,
    });

    act(() => getButton('editor.toolbar.ungroupLayers').click());

    expect(controllerMocks.ungroupSelectedLayers).toHaveBeenCalledOnce();
    expect(getButton('editor.toolbar.ungroupLayers').disabled).toBe(false);
  });
});

describe('LayerSelectionActions disabled states', () => {
  it('disables all actions when nothing is selected', () => {
    renderSelectionActions({ layers: [], selectedObjectCount: 0 });

    expect(getButtons().every((button) => button.disabled)).toBe(true);
    expect(container?.querySelector('[aria-keyshortcuts]')).toBeNull();
    expect(getButton('editor.toolbar.duplicateLayer').dataset['hintDescription']).toBe(
      'editor.toolbar.layerSelectionRequiredReason'
    );
  });

  it('enables reorder, duplicate, and delete for a regular single-layer selection', () => {
    renderSelectionActions({
      layers: [{ id: 'layer-1', immutable: false, selected: true, type: 'rectangle' }],
      selectedObjectCount: 1,
    });

    expect(getButton('editor.toolbar.frontLayer').disabled).toBe(false);
    expect(getButton('editor.toolbar.raiseSelection').disabled).toBe(false);
    expect(getButton('editor.toolbar.lowerSelection').disabled).toBe(false);
    expect(getButton('editor.toolbar.backLayer').disabled).toBe(false);
    expect(getButton('editor.toolbar.mergeLayers').disabled).toBe(true);
    expect(getButton('editor.toolbar.duplicateLayer').disabled).toBe(false);
    expect(getButton('editor.toolbar.deleteLayer').disabled).toBe(false);
  });
});

describe('LayerSelectionActions source and locked rows', () => {
  it('keeps duplicate available and delete disabled for a source-image-only selection', () => {
    renderSelectionActions({
      layers: [{ id: 'source-image', immutable: true, selected: true, type: 'source-image' }],
      selectedObjectCount: 1,
    });

    expect(getButton('editor.toolbar.frontLayer').disabled).toBe(true);
    expect(getButton('editor.toolbar.duplicateLayer').disabled).toBe(false);
    expect(getButton('editor.toolbar.deleteLayer').disabled).toBe(true);
  });

  it('disables all mutation actions for a locked layer selection', () => {
    renderSelectionActions({
      layers: [
        { id: 'layer-1', immutable: false, locked: true, selected: true, type: 'rectangle' },
      ],
      selectedObjectCount: 1,
    });

    expect(getButton('editor.toolbar.frontLayer').disabled).toBe(true);
    expect(getButton('editor.toolbar.raiseSelection').disabled).toBe(true);
    expect(getButton('editor.toolbar.lowerSelection').disabled).toBe(true);
    expect(getButton('editor.toolbar.backLayer').disabled).toBe(true);
    expect(getButton('editor.toolbar.mergeLayers').disabled).toBe(true);
    expect(getButton('editor.toolbar.duplicateLayer').disabled).toBe(true);
    expect(container?.querySelector('[aria-keyshortcuts]')).toBeNull();
    expect(getButton('editor.toolbar.duplicateLayer').dataset['hintDescription']).toBeUndefined();
    expect(getButton('editor.toolbar.deleteLayer').disabled).toBe(true);
  });
});
