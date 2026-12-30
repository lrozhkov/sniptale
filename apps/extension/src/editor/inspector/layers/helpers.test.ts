import { translate } from '../../../platform/i18n';
import type { EditorLayerItem } from '../../../features/editor/document/types';
import { describe, expect, it } from 'vitest';
import {
  canDeleteLayerSelection,
  canDuplicateLayerSelection,
  canMergeLayerSelection,
  canGroupLayerSelection,
  canReorderLayerSelection,
  getLayerActionDescription,
} from './helpers';

describe('editor layers sidebar helpers', () => {
  it('adds the disabled reason only when a selection action is unavailable', () => {
    const action = { enabled: false, description: 'Edit the copy' };
    expect(getLayerActionDescription({ ...action, enabled: true }, 1)).toBe('Edit the copy');
    expect(getLayerActionDescription(action, 0)).toBe(
      translate('editor.toolbar.layerSelectionRequiredReason')
    );
    expect(getLayerActionDescription(action, 1)).toBeUndefined();
  });
});

describe('editor layers sidebar selection capabilities', () => {
  it('resolves reorder, merge, duplicate, and delete capabilities from the current selection', () => {
    const regularLayer = {
      id: 'layer-1',
      immutable: false,
      locked: false,
      selected: true,
      type: 'rectangle',
    };
    const sourceLayer = {
      id: 'source-image',
      immutable: true,
      locked: false,
      selected: true,
      type: 'source-image',
    };
    const immutableLayer = {
      id: 'locked',
      immutable: true,
      locked: false,
      selected: true,
      type: 'rectangle',
    };
    const lockedLayer = {
      id: 'layer-locked',
      immutable: false,
      locked: true,
      selected: true,
      type: 'rectangle',
    };

    expect(canReorderLayerSelection([])).toBe(false);
    expect(canReorderLayerSelection([regularLayer] as never)).toBe(true);
    expect(canMergeLayerSelection([regularLayer] as never)).toBe(false);
    expect(canMergeLayerSelection([regularLayer, sourceLayer] as never)).toBe(true);
    expect(canDuplicateLayerSelection([regularLayer] as never)).toBe(true);
    expect(canDuplicateLayerSelection([sourceLayer] as never)).toBe(true);
    expect(canDuplicateLayerSelection([immutableLayer] as never)).toBe(false);
    expect(canDeleteLayerSelection([regularLayer] as never)).toBe(true);
    expect(canDeleteLayerSelection([sourceLayer] as never)).toBe(false);
    expect(canReorderLayerSelection([lockedLayer] as never)).toBe(false);
    expect(
      canReorderLayerSelection([{ ...sourceLayer, locked: true, reorderable: true }] as never)
    ).toBe(true);
    expect(canMergeLayerSelection([regularLayer, lockedLayer] as never)).toBe(false);
    expect(canDuplicateLayerSelection([lockedLayer] as never)).toBe(false);
    expect(canDeleteLayerSelection([lockedLayer] as never)).toBe(false);
  });
});

it('keeps nested selection commands available without treating the containing group as selected', () => {
  const layers = [
    {
      id: 'group',
      type: 'group',
      locked: false,
      selected: false,
      containsSelection: true,
      groupChildren: [
        {
          id: 'child',
          type: 'shape',
          name: 'Child',
          typeLabel: 'Shape',
          selected: true,
          locked: false,
        },
      ],
    },
  ];
  expect(canDeleteLayerSelection(layers as never)).toBe(true);
  expect(canDuplicateLayerSelection(layers as never)).toBe(true);
  expect(canReorderLayerSelection(layers as never)).toBe(true);
  expect(canMergeLayerSelection(layers as never)).toBe(false);
  layers[0]!.locked = true;
  expect(canDeleteLayerSelection(layers as never)).toBe(false);
  expect(canDuplicateLayerSelection(layers as never)).toBe(false);
});

it('enables grouping actual vector layer types while retaining source and locked admission guards', () => {
  const layer: EditorLayerItem = {
    id: 'vector-1',
    type: 'vector-element',
    name: 'Vector 1',
    typeLabel: 'Vector',
    effectCount: 0,
    effects: [],
    previewColor: null,
    previewDataUrl: null,
    previewTransparent: true,
    raster: false,
    locked: false,
    selected: true,
    selectedCount: 2,
    visible: true,
  };
  const other = { ...layer, id: 'vector-2' };
  expect(canGroupLayerSelection([layer, other])).toBe(true);
  expect(canGroupLayerSelection([layer])).toBe(false);
  expect(canGroupLayerSelection([layer, { ...other, locked: true }])).toBe(false);
  expect(canGroupLayerSelection([layer, { ...other, type: 'source-image' }])).toBe(false);
});
