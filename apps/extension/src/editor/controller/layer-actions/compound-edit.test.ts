// @vitest-environment jsdom
import { Point } from 'fabric';
import { it, expect, vi } from 'vitest';
import { createCompoundObjectFixture } from '../../../composition/persistence/document-assets/test-support';
import { EditorCanvas } from '../../document/canvas-surface/render-region';
import { createCompoundPath } from '../../objects/compound-shape';
import { collectLayers } from '../document/layers';
import { serializeCanvasObjects } from '../document/serialization';
import { createMockController } from '../instance/bindings/test-fixtures-controller.test-support';
import { createEditorControllerPublicApiAdapter } from '../public-api/bindings';
import {
  getEditorControllerCompoundActions,
  nudgeEditorControllerSelection,
  selectEditorControllerLayer,
} from '../public-api/layer-selection-actions';
import {
  editCompoundAtPoint,
  editCompoundById,
  finishCompoundGesture,
  leaveCompoundEdit,
  nudgeCompoundPart,
} from './compound-edit';

vi.mock('../../../platform/i18n', () => ({ translate: (key: string) => key }));
vi.mock('@sniptale/ui/product-feedback/toast-service', () => ({ showToast: vi.fn() }));

function setup() {
  const canvas = new EditorCanvas(undefined, { width: 240, height: 160, renderOnAddRemove: false });
  const owner = createCompoundPath(
    createCompoundObjectFixture().sniptaleCompoundShape,
    'owner',
    'Outline'
  );
  if (!owner || owner === 'empty') throw new Error('Missing contour');
  owner.set({ top: 80, left: 120 });
  canvas.add(owner);
  canvas.setActiveObject(owner);
  return { canvas, owner };
}

it('selects one part from the layer list, moves just that part and cancels an unfinished gesture', async () => {
  const { canvas, owner } = setup();
  try {
    expect(editCompoundAtPoint(canvas, owner, new Point(9, 8))).toBe(false);
    expect(editCompoundById(canvas, 'unknown')).toBe(false);
    expect(editCompoundById(canvas, 'upper')).toBe(true);
    const handle = canvas.getActiveObject()!;
    const parts = owner.sniptaleCompoundShape!.parts;
    expect(collectLayers(canvas)[0]?.groupChildren?.[0]).toMatchObject({
      selected: true,
      id: 'upper',
    });
    expect(nudgeCompoundPart(canvas, { deltaX: 3, deltaY: 5 })).toBe(true);
    expect(owner.sniptaleCompoundShape!.parts[0]).toEqual(parts[0]);
    expect(owner.sniptaleCompoundShape!.parts[1]?.matrix.slice(4)).toEqual([23, 5]);
    const accepted = serializeCanvasObjects(canvas);
    handle.set({ left: 104, scaleY: 2 });
    handle.fire('moving');
    canvas.renderAll();
    expect(serializeCanvasObjects(canvas)).toBe(accepted);
    expect(leaveCompoundEdit(canvas)).toBe(true);
    expect(canvas.getActiveObject()).toBe(owner);
    expect(serializeCanvasObjects(canvas)).toBe(accepted);
    expect(leaveCompoundEdit(canvas)).toBe(false);
    expect(nudgeCompoundPart(canvas, { deltaX: 5, deltaY: 0 })).toBeNull();
  } finally {
    await canvas.dispose();
  }
});

it('routes layer selection and keyboard nudges to the chosen part through the public controller', async () => {
  const { canvas, owner } = setup();
  const controller = createMockController();
  controller.canvas = canvas;
  const adapter = createEditorControllerPublicApiAdapter(controller);
  try {
    expect(getEditorControllerCompoundActions(adapter)?.operation).toBe('union');
    selectEditorControllerLayer(adapter, 'lower', { preserveActiveTool: true });
    expect(controller.switchToSelectTool).not.toHaveBeenCalled();
    expect(canvas.getActiveObject()?.sniptaleId).toBe('lower');
    selectEditorControllerLayer(adapter, 'upper');
    expect(controller.switchToSelectTool).toHaveBeenCalledOnce();
    expect(controller.lastLayerSelectionAnchorId).toBeNull();
    expect(getEditorControllerCompoundActions(adapter)).toBeNull();
    const delta = { deltaX: 2, deltaY: 1 };
    expect(nudgeEditorControllerSelection(adapter, delta)).toBe(true);
    expect(owner.sniptaleCompoundShape!.parts.map((part) => part.matrix.slice(4))).toEqual([
      [0, 0],
      [22, 1],
    ]);
    expect(controller.syncRuntimeState).toHaveBeenCalledTimes(3);
    owner.sniptaleLocked = true;
    const previous = serializeCanvasObjects(canvas);
    expect(nudgeEditorControllerSelection(adapter, delta)).toBe(false);
    expect(serializeCanvasObjects(canvas)).toBe(previous);
    owner.sniptaleLocked = false;
    controller.canvas = null;
    const detached = serializeCanvasObjects(canvas);
    expect(getEditorControllerCompoundActions(adapter)).toBeNull();
    expect(nudgeEditorControllerSelection(adapter, delta)).toBe(false);
    expect(serializeCanvasObjects(canvas)).toBe(detached);
    expect(controller.syncRuntimeState).toHaveBeenCalledTimes(3);
  } finally {
    await canvas.dispose();
  }
});

it('skips the transparent corner of an upper triangle when entering its sibling', async () => {
  const { canvas, owner } = setup();
  try {
    owner.sniptaleCompoundShape!.parts[1]!.kind = 'triangle';
    expect(editCompoundAtPoint(canvas, owner, new Point(112, 68))).toBe(true);
    expect(canvas.getActiveObject()?.sniptaleId).toBe('lower');
  } finally {
    await canvas.dispose();
  }
});

it('discards a draft when the same layer id is replaced', async () => {
  const { canvas, owner } = setup();
  try {
    expect(editCompoundAtPoint(canvas, owner, new Point(126, 80))).toBe(true);
    const handle = canvas.getActiveObject()!;
    handle.left += 10;
    const copy = await owner.clone(['sniptaleType', 'sniptaleId', 'sniptaleCompoundShape']);
    canvas.remove(owner);
    canvas.add(copy);
    const accepted = serializeCanvasObjects(canvas);
    expect(finishCompoundGesture(canvas, handle)).toBe(false);
    expect(nudgeCompoundPart(canvas, { deltaX: 5, deltaY: 0 })).toBe(false);
    leaveCompoundEdit(canvas);
    expect(serializeCanvasObjects(canvas)).toBe(accepted);
  } finally {
    await canvas.dispose();
  }
});
