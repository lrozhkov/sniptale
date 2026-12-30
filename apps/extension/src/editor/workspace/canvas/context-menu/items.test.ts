import { it, expect, vi } from 'vitest';
import { buildCanvasContextMenuItems, resolveCanvasContextMenuEnabledSnapshot } from './items';
import type { CanvasContextMenuController, CanvasContextMenuRequest } from './types';
import type { CompoundActions } from '../../../controller/layer-actions/compound';
import type { EditorLayerItem } from '../../../../features/editor/document/types';
import { createMockController } from '../../../controller/instance/bindings/test-fixtures-controller.test-support';

vi.mock('../../../../platform/i18n', () => ({ translate: (key: string) => key }));

function menu(kind: CanvasContextMenuRequest['kind'], actions?: CompoundActions | null) {
  const request = { kind, layer: null };
  const controller = {
    getVectorClipboardAvailability: () => ({ canCopy: false, canPaste: false }),
    ...(actions === undefined ? {} : { getCompoundActions: () => actions }),
  } as unknown as CanvasContextMenuController;
  return buildCanvasContextMenuItems({
    controller,
    request,
    onClose: vi.fn(),
    onOpenImage: vi.fn(),
    enabledSnapshot: resolveCanvasContextMenuEnabledSnapshot([], request),
  }).find((item) => item.id === 'contours');
}

it('omits unavailable contour actions and respects controllers without that method', () => {
  expect(menu('multi')).toBeUndefined();
  expect(menu('multi', null)).toBeUndefined();
  expect(menu('single', null)).toBeUndefined();
});

it('takes the commands from the live selection for multiple shapes and a nested contour', () => {
  const actions = {
    operation: null,
    isCurrent: () => true,
    preview: vi.fn(),
    apply: vi.fn(),
    cancel: vi.fn(),
    separate: vi.fn(),
  };
  expect(menu('multi', actions)).toMatchObject({ type: 'submenu', compound: { actions } });
  const existing = { ...actions, operation: 'subtract' as const };
  const item = menu('single', existing);
  if (!item || !('type' in item) || item.type !== 'submenu') throw new Error('No submenu');
  item.compound?.actions.separate();
  expect(actions.separate).toHaveBeenCalledOnce();
  expect(menu('blank', existing)).toBeUndefined();
});

function openMenuFixture() {
  const actions = {
    operation: 'union' as const,
    isCurrent: () => true,
    preview: vi.fn(),
    apply: vi.fn(),
    cancel: vi.fn(),
    separate: vi.fn(),
  };
  const controller = {
    ...createMockController(),
    getCompoundActions: vi.fn(() => actions),
    getVectorClipboardAvailability: () => ({ canCopy: false, canPaste: true }),
    copyVectorSelection: vi.fn(async () => true),
    pasteVectorSelection: vi.fn(async () => true),
    mergeSelectedLayers: vi.fn(async () => undefined),
  };
  const layer: EditorLayerItem = {
    id: 'outline',
    type: 'compound-shape',
    name: 'Outline',
    typeLabel: 'Contour',
    immutable: false,
    locked: false,
    visible: true,
    selected: true,
    selectedCount: 1,
    effectCount: 0,
    effects: [],
    previewColor: null,
    previewDataUrl: null,
    previewTransparent: false,
    raster: false,
  };
  const onClose = vi.fn();
  const onOpenImage = vi.fn();
  const open = (request: CanvasContextMenuRequest) => {
    const enabledSnapshot = resolveCanvasContextMenuEnabledSnapshot([layer], request);
    const items = buildCanvasContextMenuItems({
      controller,
      request,
      onClose,
      onOpenImage,
      enabledSnapshot,
    });
    return {
      ids: items.map((item) => item.id),
      choose(id: string) {
        const command = items.find((item) => item.id === id);
        if (!command || !('onSelect' in command) || command.disabled) throw new Error(id);
        command.onSelect();
      },
    };
  };
  return { controller, layer, actions, onClose, onOpenImage, open };
}

it('keeps layer commands targeted at the whole contour beside its operation menu', async () => {
  const { controller, layer, actions, onClose, open } = openMenuFixture();
  const single = open({ kind: 'single', layer: { ...layer, immutable: false } });
  expect(single.ids[0]).toBe('contours');
  for (const id of ['toggle-visibility', 'toggle-lock', 'duplicate-layer', 'delete-layer'])
    single.choose(id);
  await Promise.resolve();
  expect(controller.toggleLayerVisibility).toHaveBeenCalledWith(layer.id);
  expect(controller.toggleLayerLock).toHaveBeenCalledWith(layer.id);
  expect(controller.duplicateSelection).toHaveBeenCalledOnce();
  expect(controller.deleteSelection).toHaveBeenCalledOnce();
  expect(actions.apply).not.toHaveBeenCalled();
  expect(actions.separate).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledTimes(4);
});

it('keeps empty and blank canvas commands independent of a previous contour selection', async () => {
  const { controller, onOpenImage, open } = openMenuFixture();
  const empty = open({ kind: 'no-image', layer: null });
  expect(empty.ids).toEqual(['open-image']);
  empty.choose('open-image');
  const blank = open({ kind: 'blank', layer: null });
  expect(blank.ids).toEqual(['paste-vector-layers', 'insert-image', 'view']);
  blank.choose('insert-image');
  blank.choose('paste-vector-layers');
  await Promise.resolve();
  expect(onOpenImage).toHaveBeenCalledTimes(2);
  expect(controller.pasteVectorSelection).toHaveBeenCalledOnce();
  expect(controller.getCompoundActions).not.toHaveBeenCalled();
});
