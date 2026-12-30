import { beginImageMove } from '../../../../document/canvas-surface/layer-mask-transform';
import { Point, type Canvas, type FabricObject } from 'fabric';

import { syncSourceStateFromObject } from '../../../document/source';

import type { SourceState } from '../../../../document/model/source-state';
import { getMutableEditorSelection } from './active-selection';
import { normalizeFrameAnnotationProxyGeometry } from '../../../../frame-annotation/proxy';
import {
  readEditorDrawingObject,
  translateEditorDrawingObject,
  writeEditorDrawingObject,
} from '../../../../drawing/object/metadata';

export function nudgeEditorSelection(options: {
  canvas: Canvas | null;
  deltaX: number;
  deltaY: number;
  source: SourceState | null;
  setSource: (source: SourceState | null) => void;
  ensureObjectReachable: (object: FabricObject) => boolean;
  syncRuntimeState: () => void;
}): boolean {
  const { canvas, deltaX, deltaY, source, setSource, ensureObjectReachable, syncRuntimeState } =
    options;
  const activeObjects = getMutableEditorSelection(canvas);
  if (!canvas || !activeObjects) {
    return false;
  }

  const finishMove = beginImageMove(activeObjects);
  activeObjects.forEach((object) => {
    if (object.parent) {
      const position = object.getXY();
      object.setXY(new Point(position.x + deltaX, position.y + deltaY));
    } else {
      object.set({
        left: (object.left ?? 0) + deltaX,
        top: (object.top ?? 0) + deltaY,
      });
    }
    ensureObjectReachable(object);
    object.setCoords();
  });

  // The pinned mask can reject the move for every member, including drawings and frames.
  if (!finishMove()) return false;
  activeObjects[0]?.parent?.triggerLayout();
  let nextSource = source;
  activeObjects.forEach((object) => {
    normalizeFrameAnnotationProxyGeometry(object);
    const drawing = readEditorDrawingObject(object);
    if (drawing) {
      writeEditorDrawingObject(
        object,
        translateEditorDrawingObject(drawing, { x: deltaX, y: deltaY })
      );
    }
    nextSource = syncSourceStateFromObject(nextSource, object);
  });

  setSource(nextSource);
  canvas.getActiveObject?.()?.setCoords?.();
  canvas.requestRenderAll();
  syncRuntimeState();
  return true;
}
