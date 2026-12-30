import { serializeEditorCanvasObject } from '../../document/serialization';
import type { Canvas, FabricObject } from 'fabric';
import { blobToDataUrl } from '../../../../platform/media-utils/data-url';
import { renderEditorCanvasToBlob } from '../../document/export';
import { deferEditorFontRecovery, getEditorExportFonts } from '../../document/fonts';
import { LibraryFontUnavailable, prepareLibraryFonts } from '../../../../workflows/fonts/prepare';
import { translate } from '../../../../platform/i18n';
import { CUSTOM_JSON_PROPS } from '../../../document/model';
import type { EditorRenderToDataUrlOptions } from '../../../document/model/render-options';
import { flushActiveFrameAnnotationDraft } from '../../../frame-annotation/draft-coordinator';
import { collectFrameAnnotationProxies } from '../../../frame-annotation/proxy';
import { rasterizeFrameAnnotations } from '../../../../composition/frame-annotation-raster-client';
import { createRuntimeMessagingTransport } from '../../../../platform/runtime-messaging';
import { EditorCanvas } from '../../../document/canvas-surface/render-region';

const frameAnnotationRasterTransport = createRuntimeMessagingTransport();
const frameAnnotationExportQueues = new WeakMap<Canvas, Promise<void>>();

export type FrameAnnotationDraftRenderPolicy = 'finalize' | 'committed';

export async function renderEditorWithFrameAnnotations(options: {
  canvas: Canvas | null;
  canvasDocumentSize: { width: number; height: number };
  draftPolicy?: FrameAnnotationDraftRenderPolicy;
  renderOptions: EditorRenderToDataUrlOptions;
}): Promise<string> {
  options.renderOptions.signal?.throwIfAborted();
  const canvas = options.canvas;
  if (!canvas) {
    if (options.draftPolicy !== 'committed') flushActiveFrameAnnotationDraft();
    return blobToDataUrl(await renderEditorCanvasToBlob(canvas, options.renderOptions));
  }
  return enqueueFrameAnnotationExport(canvas, () =>
    renderEditorWithFrameAnnotationsInTurn({ ...options, canvas })
  );
}

async function renderEditorWithFrameAnnotationsInTurn(options: {
  canvas: Canvas;
  canvasDocumentSize: { width: number; height: number };
  draftPolicy?: FrameAnnotationDraftRenderPolicy;
  renderOptions: EditorRenderToDataUrlOptions;
}): Promise<string> {
  options.renderOptions.signal?.throwIfAborted();
  if (options.draftPolicy !== 'committed') flushActiveFrameAnnotationDraft();
  const { canvas } = options;
  const objects = canvas.getObjects();
  const fonts = getEditorExportFonts(objects);
  const entries = collectFrameAnnotationProxies(objects);
  if (!fonts.length && !entries.length) {
    return blobToDataUrl(await renderEditorCanvasToBlob(canvas, options.renderOptions));
  }
  let signature = createCanvasVisualSignature(canvas);
  if (fonts.length) {
    const { signal } = options.renderOptions;
    const resumeLayout = deferEditorFontRecovery(canvas);
    try {
      await prepareLibraryFonts(fonts, { strict: true, ...(signal ? { signal } : {}) });
      signal?.throwIfAborted();
      if (createCanvasVisualSignature(canvas) !== signature) {
        throw new Error('Editor image changed while loading fonts');
      }
    } catch (error) {
      if (error instanceof LibraryFontUnavailable) {
        throw new Error(translate('fonts.unavailable'), { cause: error });
      }
      throw error;
    } finally {
      resumeLayout?.();
    }
    if (resumeLayout && entries.length) signature = createCanvasVisualSignature(canvas);
  }
  if (entries.length === 0)
    return blobToDataUrl(await renderEditorCanvasToBlob(canvas, options.renderOptions));

  const output = await rasterizeFrameAnnotations({
    transport: frameAnnotationRasterTransport,
    ...(options.renderOptions.signal ? { signal: options.renderOptions.signal } : {}),
    input: {
      baseImage: await renderBaseImage(
        canvas,
        entries.map((entry) => entry.object),
        options.renderOptions.outputSize
      ),
      width: options.canvasDocumentSize.width,
      height: options.canvasDocumentSize.height,
      snapshots: entries.map((entry) => entry.snapshot),
      ...(options.renderOptions.outputSize
        ? {
            requestedWidth: options.renderOptions.outputSize.width,
            requestedHeight: options.renderOptions.outputSize.height,
          }
        : {}),
    },
    isCurrent: () => createCanvasVisualSignature(canvas) === signature,
  });
  options.renderOptions.signal?.throwIfAborted();
  const result = await convertRasterBlob(output.blob, options.renderOptions);
  options.renderOptions.signal?.throwIfAborted();
  if (createCanvasVisualSignature(canvas) !== signature) {
    throw new Error('Frame annotation raster result is stale');
  }
  return result;
}

function enqueueFrameAnnotationExport<T>(canvas: Canvas, operation: () => Promise<T>): Promise<T> {
  const predecessor = frameAnnotationExportQueues.get(canvas) ?? Promise.resolve();
  const work = predecessor.then(operation);
  const settled = work.then(
    () => undefined,
    () => undefined
  );
  frameAnnotationExportQueues.set(canvas, settled);
  return work.finally(() => {
    if (frameAnnotationExportQueues.get(canvas) === settled) {
      frameAnnotationExportQueues.delete(canvas);
    }
  });
}

async function renderBaseImage(
  canvas: Canvas,
  proxies: FabricObject[],
  outputSize?: EditorRenderToDataUrlOptions['outputSize']
): Promise<Blob> {
  const visibility = proxies.map((object) => ({ object, visible: object.visible !== false }));
  for (const entry of visibility) entry.object.set({ visible: false });
  try {
    return renderEditorCanvasToBlob(canvas, {
      format: 'png',
      quality: 1,
      ...(outputSize ? { outputSize } : {}),
    });
  } finally {
    for (const entry of visibility) entry.object.set({ visible: entry.visible });
    canvas.requestRenderAll();
  }
}

const VISUAL_SIGNATURE_PROPS = [
  ...CUSTOM_JSON_PROPS,
  'sniptaleBlurStrokeColor',
  'sniptaleBlurStrokeWidth',
  'sniptaleRichShape',
  'sniptaleRichShapeCatalogId',
] as const;

function createCanvasVisualSignature(canvas: Canvas): string {
  const virtualDocumentSize =
    canvas instanceof EditorCanvas && canvas.hasVirtualViewport ? canvas.getDocumentSize() : null;
  return JSON.stringify({
    backgroundColor: serializeCanvasVisualValue(canvas.backgroundColor),
    backgroundImage: serializeCanvasVisualObject(canvas.backgroundImage),
    clipPath: serializeCanvasVisualObject(canvas.clipPath),
    height: virtualDocumentSize?.height ?? canvas.height,
    objects: canvas.getObjects().map(serializeCanvasVisualObject),
    overlayColor: serializeCanvasVisualValue(canvas.overlayColor),
    overlayImage: serializeCanvasVisualObject(canvas.overlayImage),
    viewportTransform: virtualDocumentSize ? null : canvas.viewportTransform,
    width: virtualDocumentSize?.width ?? canvas.width,
  });
}

function serializeCanvasVisualObject(object: FabricObject | undefined): unknown {
  return object ? serializeEditorCanvasObject(object, VISUAL_SIGNATURE_PROPS) : null;
}

function serializeCanvasVisualValue(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || !('toObject' in value)) return value ?? null;
  const toObject = value.toObject;
  return typeof toObject === 'function' ? toObject.call(value) : value;
}

async function convertRasterBlob(
  blob: Blob,
  options: EditorRenderToDataUrlOptions
): Promise<string> {
  if (options.format === 'png') return blobToDataUrl(blob);
  const image = new Image();
  const url = URL.createObjectURL(blob);
  try {
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    canvas.getContext('2d')?.drawImage(image, 0, 0);
    const mime = options.format === 'jpeg' ? 'image/jpeg' : 'image/webp';
    const quality = options.quality > 1 ? options.quality / 100 : options.quality;
    const encoded = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (result) => (result ? resolve(result) : reject(new Error('Editor image encoding failed'))),
        mime,
        Math.max(0, Math.min(1, quality))
      );
    });
    options.signal?.throwIfAborted();
    return blobToDataUrl(encoded);
  } finally {
    URL.revokeObjectURL(url);
  }
}
