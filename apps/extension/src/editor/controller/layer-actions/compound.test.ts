// @vitest-environment jsdom
import { ActiveSelection, Path, Rect } from 'fabric';
import { expect, it, vi } from 'vitest';
import { createEditorDocumentFixture } from '../../document/page-session/document.test-support';
import { EditorCanvas } from '../../document/canvas-surface/render-region';
import { createEditorDrawingFabricObject } from '../../drawing/object/vector';
import { serializeCanvasObjects } from '../document/serialization';
import * as historyApi from '../history';
import {
  createEditorSnapshotHistory,
  pushEditorSnapshotHistory,
  undoEditorSnapshot,
  redoEditorSnapshot,
} from '../history';
import { getCompoundActions } from './compound';

vi.mock('../../../platform/i18n', () => ({ translate: (key: string) => key }));
vi.mock('@sniptale/ui/product-feedback/toast-service', () => ({ showToast: vi.fn() }));

function setup(x = 60) {
  const shape = (id: string, left: number, color: string) =>
    createEditorDrawingFabricObject(
      {
        id,
        kind: 'rectangle',
        bounds: { x: left, y: 30, width: 70, height: 60 },
        color,
        fillColor: null,
        width: 4,
      },
      1
    );
  const a = shape('a', 20, '#b00'),
    b = shape('b', x, '#048');
  const canvas = new EditorCanvas(undefined, {
    width: 240,
    height: 130,
    renderOnAddRemove: false,
    preserveObjectStacking: true,
  });
  const mid = new Rect(),
    last = new Rect();
  mid.sniptaleId = 'x';
  last.sniptaleId = 'y';
  canvas.add(a, mid, b, last);
  const snapshot = () => ({
    ...createEditorDocumentFixture(),
    version: canvas.getObjects().some((o) => o.sniptaleCompoundShape) ? (5 as const) : (2 as const),
    canvasJson: serializeCanvasObjects(canvas),
  });
  const history = createEditorSnapshotHistory(snapshot());
  const controller = {
    canvas,
    source: null,
    history,
    layerMutationToken: 0,
    activeTool: 'select' as const,
    prepareObject: vi.fn(),
    commitHistory: vi.fn(() =>
      pushEditorSnapshotHistory({ history, muted: false, exportDocument: snapshot })
    ),
    syncRuntimeState: vi.fn(),
    withHistoryMuted: <T>(fn: () => T) => fn(),
  };
  canvas.setActiveObject(new ActiveSelection([b, a], { canvas }));
  return { a, b, canvas, controller, history, snapshot };
}

it('previews without export leaks and keeps the lower style, upper slot and exact Undo order', async () => {
  const { canvas, controller, history, snapshot } = setup();
  try {
    const original = snapshot();
    const menu = getCompoundActions(controller)!;
    const png = canvas.toCanvasElement().toDataURL();
    expect(menu.preview('union')).toBe('ready');
    canvas.renderAll();
    expect(canvas.getContext().getImageData(90, 60, 1, 1).data[3]).toBe(0);
    expect(canvas.toCanvasElement().toDataURL()).toBe(png);
    expect(snapshot()).toEqual(original);
    menu.cancel();
    canvas.renderAll();
    expect(canvas.getContext().getImageData(90, 60, 1, 1).data[3]).toBe(255);
    expect(menu.apply('union')).toBe(true);
    expect(menu.apply('union')).toBe(false);
    const path = canvas.getObjects()[1]!;
    expect(path).toBeInstanceOf(Path);
    expect(path.stroke).toBe('#b00');
    const created = snapshot();
    expect(created.version).toBe(5);
    expect(canvas.getObjects().map((o) => o.sniptaleId)).toEqual(['x', path.sniptaleId, 'y']);
    expect(undoEditorSnapshot(history)?.canvasJson).toBe(original.canvasJson);
    expect(redoEditorSnapshot(history)?.canvasJson).toBe(created.canvasJson);
    const edit = getCompoundActions(controller)!;
    expect(edit.apply('union')).toBe(false);
    expect(edit.apply('intersect')).toBe(true);
    expect(getCompoundActions(controller)?.separate()).toBe(true);
    expect(controller.commitHistory).toHaveBeenCalledTimes(3);
    expect(canvas.getObjects().map((o) => o.sniptaleId)).toEqual(['x', 'a', 'b', 'y']);
    expect(canvas.getObjects()[2]?.stroke).toBe('#048');
    expect(snapshot().version).toBe(2);
  } finally {
    await canvas.dispose();
  }
});

it('admits the same version on separate as the committed snapshot after opening a v5 with an empty vector dictionary', async () => {
  const { canvas, controller, history, snapshot } = setup();
  try {
    expect(getCompoundActions(controller)?.apply('union')).toBe(true);
    const opened = { ...snapshot(), vectorDefinitions: {} };
    pushEditorSnapshotHistory({ history, muted: false, exportDocument: () => opened });
    expect(historyApi.readCurrentEditorSnapshot(history)?.vectorDefinitions).toEqual({});
    const capture = vi.spyOn(historyApi, 'captureEditorHistoryCheckpoint');
    try {
      expect(getCompoundActions(controller)?.separate()).toBe(true);
      const proposed = capture.mock.calls[0]?.[1];
      expect(proposed?.version).toBe(2);
      expect(proposed).not.toHaveProperty('vectorDefinitions');
      expect(proposed).toEqual(historyApi.readCurrentEditorSnapshot(history));
    } finally {
      capture.mockRestore();
    }
  } finally {
    await canvas.dispose();
  }
});

it('refuses empty and stale proposals without mutating original objects or history', async () => {
  const { a, b, canvas, controller, snapshot } = setup(20);
  try {
    const original = snapshot();
    const menu = getCompoundActions(controller)!;
    expect(menu.preview('subtract')).toBe('empty');
    expect(menu.apply('xor')).toBe(false);
    expect(snapshot()).toEqual(original);
    controller.layerMutationToken++;
    expect(menu.preview('union')).toBe('unavailable');
    expect(menu.apply('union')).toBe(false);
    a.sniptaleContentLocked = true;
    expect(getCompoundActions(controller)).toBeNull();
    a.sniptaleContentLocked = false;
    b.visible = false;
    expect(getCompoundActions(controller)).toBeNull();
    b.visible = true;
    const fresh = getCompoundActions(controller)!;
    canvas.moveObjectTo(a, 2);
    expect(fresh.apply('subtract')).toBe(false);
    expect(controller.commitHistory).not.toHaveBeenCalled();
  } finally {
    await canvas.dispose();
  }
});
