import { cache, Group, Textbox, type Canvas, type FabricObject } from 'fabric';
import { isLibraryFont, type LibraryFont } from '@sniptale/runtime-contracts/validation/text';
import {
  getPreparedFont,
  prepareLibraryFonts,
  subscribeFontReady,
} from '../../../workflows/fonts/prepare';
import { showToast } from '@sniptale/ui/product-feedback/toast-service';
import { translate } from '../../../platform/i18n';
import { resolveDrawingTextFontFamily } from '../../../features/drawing/public';
import { readEditorDrawingObject } from '../../drawing/object/metadata';
import { isRichShapeObject } from '../../objects/rich-shape/guards';
import { createRichShapeObject } from '../../objects/rich-shape/object';
import type { RichShapeGroup } from '../../objects/rich-shape/types';
import { readFrameAnnotationSnapshot } from '../../frame-annotation/proxy';
import { getFrameCalloutLibraryFonts } from '../../../features/highlighter/frame-annotation/callout/font-readiness';

/** Prepare before Fabric measures text, including Undo and projects reopened after a missing font. */
export async function prepareEditorDocumentFonts(
  families: ReadonlySet<string>
): Promise<LibraryFont[]> {
  const ids = [...families].filter(isLibraryFont);
  if (!ids.length) return [];
  await prepareLibraryFonts(ids);
  for (const id of ids) cache.clearFontCache(resolveDrawingTextFontFamily(id));
  const missing = ids.filter((id) => !getPreparedFont(id));
  if (missing.length) {
    showToast(translate('fonts.unavailable'), 'warning', 5_000);
  }
  return missing;
}

function refreshShapeText(group: RichShapeGroup) {
  // The initial Fabric layout centers all children together, including overflowing text.
  // Reuse its positions while keeping the selected group and its current transform.
  const fresh = createRichShapeObject(group.sniptaleRichShape);
  if (!fresh) return;
  try {
    group.getObjects().forEach((child, index) => {
      const position = fresh.item(index);
      if (child instanceof Textbox) {
        child.set({ width: position.width });
        child.initDimensions();
      }
      child.set({ left: position.left, top: position.top, dirty: true });
      child.setCoords();
    });
    group.set({ dirty: true });
    group.setCoords();
  } finally {
    fresh.dispose();
  }
}

function refreshCanvasText(canvas: Canvas, ready: ReadonlySet<LibraryFont>) {
  for (const id of ready) cache.clearFontCache(resolveDrawingTextFontFamily(id));
  const pending = [...canvas.getObjects()];
  const parents = new Set<Group>();
  while (pending.length) {
    const object = pending.pop()!;
    if (isRichShapeObject(object)) {
      const family = object.sniptaleRichShape.text.fontFamily;
      if (isLibraryFont(family) && ready.has(family)) refreshShapeText(object);
    } else if (object instanceof Group) {
      pending.push(...object.getObjects());
    } else if (object instanceof Textbox && object.sniptaleType === 'text') {
      const drawing = readEditorDrawingObject(object);
      if (
        drawing?.kind !== 'text' ||
        !isLibraryFont(drawing.fontFamily) ||
        !ready.has(drawing.fontFamily)
      )
        continue;
      const { left, top } = object;
      object.initDimensions();
      object.set({ left, top, dirty: true });
      object.setCoords();
      if (object.group) parents.add(object.group);
      if (object.isEditing) object.updateTextareaPosition();
    }
  }
  for (const group of parents) group.triggerLayout();
  canvas.requestRenderAll();
}

type FontRecovery = { deferred: boolean; refresh(): void; dispose(): void };
const recovery = new WeakMap<Canvas, FontRecovery>();

export function stopEditorFontRecovery(canvas: Canvas) {
  recovery.get(canvas)?.dispose();
  recovery.delete(canvas);
}

/** Only documents opened with unresolved fonts need a listener or a focus retry. */
export function watchEditorMissingFonts(canvas: Canvas, missing: readonly LibraryFont[]) {
  stopEditorFontRecovery(canvas);
  if (!missing.length) return;
  const waiting = new Set(missing);
  const retry = () => {
    void prepareLibraryFonts([...waiting]);
  };
  const unsubscribe = subscribeFontReady((id) => {
    if (waiting.has(id)) state.refresh();
  });
  const state: FontRecovery = {
    deferred: false,
    refresh() {
      if (state.deferred || recovery.get(canvas) !== state) return;
      const ready = new Set([...waiting].filter((id) => getPreparedFont(id)));
      if (!ready.size) return;
      refreshCanvasText(canvas, ready);
      for (const id of ready) waiting.delete(id);
      if (!waiting.size) stopEditorFontRecovery(canvas);
    },
    dispose() {
      unsubscribe();
      window.removeEventListener('focus', retry);
    },
  };
  recovery.set(canvas, state);
  window.addEventListener('focus', retry);
  // A field may have prepared the font while the document was being hydrated.
  state.refresh();
}

/** Let export check for concurrent edits before applying its own layout changes. */
export function deferEditorFontRecovery(canvas: Canvas) {
  const state = recovery.get(canvas);
  if (!state) return;
  state.deferred = true;
  return () => {
    state.deferred = false;
    state.refresh();
  };
}

/** Only visible text can prevent publishing an image. Hidden layers keep their references. */
export function getEditorExportFonts(objects: readonly FabricObject[]): LibraryFont[] {
  const ids = new Set<LibraryFont>();
  const pending = [...objects];
  while (pending.length) {
    const object = pending.pop()!;
    if (object.visible === false || object.opacity === 0) continue;
    if (isRichShapeObject(object)) {
      const { content, fontFamily } = object.sniptaleRichShape.text;
      if (content.trim() && isLibraryFont(fontFamily)) ids.add(fontFamily);
    } else if (object instanceof Group) {
      pending.push(...object.getObjects());
    } else if (object.sniptaleType === 'text') {
      const drawing = readEditorDrawingObject(object);
      if (drawing?.kind === 'text' && drawing.text && isLibraryFont(drawing.fontFamily)) {
        ids.add(drawing.fontFamily);
      }
    } else if (object.sniptaleType === 'frame-annotation') {
      const frame = readFrameAnnotationSnapshot(object);
      if (frame) for (const id of getFrameCalloutLibraryFonts(frame)) ids.add(id);
    }
  }
  return [...ids];
}
