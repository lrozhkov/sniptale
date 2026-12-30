import type { Canvas } from 'fabric';
import type { FrameAnnotationSnapshotV1 } from '../../../../features/highlighter/frame-annotation';
import { getFrameCallouts } from '../../../../features/highlighter/frame-annotation/callout/collection';
import { parseResolvedCalloutBoxShadow } from '../../../../features/highlighter/surface-style/card-projection';
import {
  getEditorDocumentClientRect,
  getEditorEditingDocumentSize,
} from '../../../document/canvas-surface/editing-surface';

// Keep antialiased edges and preset decorations clear of the render surface boundary.
const FRAME_PAINT_MARGIN = 64;

function getFrameParts(canvas: Canvas, id: string, selector: string) {
  const document = canvas.getElement().ownerDocument;
  return Array.from(document.querySelectorAll(selector)).flatMap((element) => {
    const frameId = element.getAttribute('data-frame-id');
    if (frameId !== id && !frameId?.startsWith(`${id}:callout:`)) return [];
    return [element, ...element.querySelectorAll('*')];
  });
}

function getFilterPadding(element: Element, cache: WeakMap<Element, number>): number {
  const cached = cache.get(element);
  if (cached !== undefined) return cached;
  const style = element.ownerDocument.defaultView?.getComputedStyle(element);
  const ownPadding = (style?.filter ?? '')
    .split(/[\s(),]+/u)
    .filter((token) => token.endsWith('px'))
    .reduce((padding, length) => padding + 2 * Math.abs(Number.parseFloat(length)), 0);
  const padding =
    ownPadding + (element.parentElement ? getFilterPadding(element.parentElement, cache) : 0);
  cache.set(element, padding);
  return padding;
}

function getClientPaintExtent(
  part: Element,
  scale: number,
  filterPadding: WeakMap<Element, number>
) {
  let rect = part.getBoundingClientRect();
  let paintNode = part;
  const style = part.ownerDocument.defaultView?.getComputedStyle(part);
  const outlineWidth = Number.parseFloat(style?.outlineWidth ?? '');
  const outline =
    style && style.outlineStyle !== 'none' && outlineWidth > 0
      ? Math.max(0, outlineWidth + (Number.parseFloat(style.outlineOffset) || 0))
      : 0;
  let padX = outline;
  let padY = outline;
  for (const value of [style?.boxShadow, style?.textShadow]) {
    for (const shadow of parseResolvedCalloutBoxShadow(value || 'none') ?? []) {
      if (shadow.inset) continue;
      const softEdge = shadow.blur * 2 + Math.max(0, shadow.spread);
      padX = Math.max(padX, Math.abs(shadow.offsetX) + softEdge);
      padY = Math.max(padY, Math.abs(shadow.offsetY) + softEdge);
    }
  }
  if (rect.width === 0 && rect.height === 0) {
    // Callout CSS probes resolve effects that are painted around the card by its SVG compositor.
    const owner = Math.max(padX, padY) > 0 ? part.closest('.sniptale-callout') : null;
    if (!owner) return null;
    paintNode = owner.querySelector('[data-ui="content.callout.surface-contour"]') ?? owner;
    rect = paintNode.getBoundingClientRect();
  }
  const filterPad = getFilterPadding(paintNode, filterPadding);
  // The callout shadow SVG's filter paints up to one layout box beyond each edge.
  const elevation = part.matches('svg[data-ui="content.callout.surface-elevation"]');
  const x = (elevation ? rect.width : 0) + (padX + filterPad) * scale;
  const y = (elevation ? rect.height : 0) + (padY + filterPad) * scale;
  return { left: rect.left - x, right: rect.right + x, top: rect.top - y, bottom: rect.bottom + y };
}

/** Match the live projection's bounds rather than clipping the layer to the document. */
export function resolveFrameRasterBounds(canvas: Canvas, frame: FrameAnnotationSnapshotV1) {
  let left = frame.x;
  let top = frame.y;
  let right = frame.x + frame.width;
  let bottom = frame.y + frame.height;
  const attachments = getFrameParts(
    canvas,
    frame.id,
    '.sniptale-callout[data-frame-id], .sniptale-step-badge-layer[data-frame-id]'
  );
  const decoration = getFrameParts(
    canvas,
    frame.id,
    '.sniptale-interactive-frame-fill[data-frame-id], .sniptale-interactive-frame-stroke[data-frame-id]'
  );
  const hasAttachments =
    frame.stepBadge?.enabled || getFrameCallouts(frame).some((callout) => callout.enabled);
  const hasCustomDecoration =
    frame.borderSettings?.inheritCustomCss && frame.borderSettings.customCss;
  if (
    (hasAttachments && attachments.length === 0) ||
    (hasCustomDecoration && decoration.length === 0)
  )
    return null;
  if (decoration.length || attachments.length) {
    const size = getEditorEditingDocumentSize(canvas) ?? {
      width: canvas.getWidth(),
      height: canvas.getHeight(),
    };
    const rect = getEditorDocumentClientRect(canvas.upperCanvasEl, size, canvas);
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    const scaleX = size.width / rect.width;
    const scaleY = size.height / rect.height;
    const paintScale = Math.max(1, rect.width / size.width, rect.height / size.height);
    const filterPadding = new WeakMap<Element, number>();
    for (const part of [...decoration, ...attachments]) {
      const paint = getClientPaintExtent(part, paintScale, filterPadding);
      if (!paint) continue;
      left = Math.min(left, (paint.left - rect.left) * scaleX);
      top = Math.min(top, (paint.top - rect.top) * scaleY);
      right = Math.max(right, (paint.right - rect.left) * scaleX);
      bottom = Math.max(bottom, (paint.bottom - rect.top) * scaleY);
    }
  }
  const x = Math.floor(left - FRAME_PAINT_MARGIN);
  const y = Math.floor(top - FRAME_PAINT_MARGIN);
  return {
    left: x,
    top: y,
    width: Math.ceil(right + FRAME_PAINT_MARGIN) - x,
    height: Math.ceil(bottom + FRAME_PAINT_MARGIN) - y,
  };
}
