import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Rect } from 'fabric';
import { createFrameAnnotationProxy } from './proxy';
import { createFabricCanvasFixture } from '../testing/fabric-canvas.test-support';
import { EditorCanvas } from '../document/canvas-surface/render-region';
import { createDefaultRichShapeObject } from '../../features/editor/document/rich-shape';
import { LibraryFontUnavailable } from '../../workflows/fonts/prepare';
import { translate } from '../../platform/i18n';

const mocks = vi.hoisted(() => ({
  prepareFonts: vi.fn<() => Promise<void>>(async () => undefined),
  blobToDataUrl: vi.fn(async () => 'data:image/png;base64,final'),
  dataUrlToBlob: vi.fn(async () => new Blob(['base'], { type: 'image/png' })),
  rasterize: vi.fn(),
  renderCanvas: vi.fn(async () => new Blob(['base'], { type: 'image/png' })),
  showToast: vi.fn(),
}));
vi.mock('../../workflows/fonts/prepare', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../workflows/fonts/prepare')>()),
  prepareLibraryFonts: mocks.prepareFonts,
}));

vi.mock('../controller/document/export', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../controller/document/export')>()),
  renderEditorCanvasToBlob: mocks.renderCanvas,
}));
vi.mock('../../composition/frame-annotation-raster-client', () => ({
  rasterizeFrameAnnotations: mocks.rasterize,
}));
vi.mock('../../platform/media-utils/data-url', () => ({
  blobToDataUrl: mocks.blobToDataUrl,
  dataUrlToBlob: mocks.dataUrlToBlob,
}));
vi.mock('@sniptale/ui/product-feedback/toast-service', () => ({ showToast: mocks.showToast }));

import { renderEditorWithFrameAnnotations } from '../controller/public-api/document/frame-annotation-export';
import { registerFrameAnnotationDraftFlusher } from './draft-coordinator';

function createCanvas() {
  const proxy = createFrameAnnotationProxy({
    frame: { id: 'frame-1', x: 10, y: 20, width: 100, height: 80 },
    label: 'Frame 1',
    ordering: 0,
  });
  const object = new Rect({ left: 0, top: 0, width: 20, height: 20 });
  object.sniptaleId = 'ordinary-1';
  object.sniptaleType = 'shape';
  const objects = [object, proxy];
  const canvas = {
    getObjects: vi.fn(() => objects),
    requestRenderAll: vi.fn(),
  };
  return { canvas, object, proxy };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.rasterize.mockResolvedValue({
    blob: new Blob(['output'], { type: 'image/png' }),
    metadata: { downscaled: false, outputHeight: 100, outputScale: 1, outputWidth: 200 },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it('delegates directly when the Fabric canvas is unavailable', async () => {
  await expect(
    renderEditorWithFrameAnnotations({
      canvas: null,
      canvasDocumentSize: { width: 200, height: 100 },
      renderOptions: { format: 'png', quality: 100 },
    })
  ).resolves.toBe('data:image/png;base64,final');
  expect(mocks.renderCanvas).toHaveBeenCalledWith(null, { format: 'png', quality: 100 });
});

it('blocks missing visible fonts before encoding and allows a retry after the layer is hidden', async () => {
  const { canvas, object } = createCanvas();
  const shape = createDefaultRichShapeObject();
  object.sniptaleType = 'rich-shape';
  object.sniptaleRichShape = {
    ...shape,
    text: { ...shape.text, fontFamily: 'face-jetbrains', content: 'Aa' },
  };
  mocks.prepareFonts.mockRejectedValueOnce(new LibraryFontUnavailable());
  const options = {
    canvas: createFabricCanvasFixture(canvas),
    canvasDocumentSize: { width: 200, height: 100 },
    renderOptions: { format: 'png' as const, quality: 100 },
  };
  await expect(renderEditorWithFrameAnnotations(options)).rejects.toThrow(
    translate('fonts.unavailable')
  );
  expect(mocks.prepareFonts).toHaveBeenCalledWith(['face-jetbrains'], { strict: true });
  expect(mocks.renderCanvas).not.toHaveBeenCalled();
  expect(mocks.rasterize).not.toHaveBeenCalled();
  object.visible = false;
  await expect(renderEditorWithFrameAnnotations(options)).resolves.toBe(
    'data:image/png;base64,final'
  );
  expect(mocks.prepareFonts).toHaveBeenCalledOnce();
  expect(mocks.rasterize).toHaveBeenCalledOnce();
});

it('refuses to publish a different document after deferred font preparation', async () => {
  const { canvas, object } = createCanvas();
  const shape = createDefaultRichShapeObject();
  object.sniptaleType = 'rich-shape';
  object.sniptaleRichShape = {
    ...shape,
    text: { ...shape.text, fontFamily: 'face-golos', content: 'Aa' },
  };
  const delay = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  mocks.prepareFonts.mockImplementationOnce(() => {
    started.resolve();
    return delay.promise;
  });
  const operation = renderEditorWithFrameAnnotations({
    canvas: createFabricCanvasFixture(canvas),
    canvasDocumentSize: { width: 200, height: 100 },
    renderOptions: { format: 'png', quality: 100 },
  });
  await started.promise;
  object.left += 2;
  delay.resolve();
  await expect(operation).rejects.toThrow('changed while loading fonts');
  expect(mocks.renderCanvas).not.toHaveBeenCalled();
});

it('keeps the active frame draft during presentation rendering and finalizes it for export', async () => {
  const { canvas } = createCanvas();
  const flushDraft = vi.fn();
  const unregister = registerFrameAnnotationDraftFlusher(flushDraft);
  const options = {
    canvas: createFabricCanvasFixture(canvas),
    canvasDocumentSize: { width: 200, height: 100 },
    renderOptions: { format: 'png' as const, quality: 100 },
  };

  try {
    await renderEditorWithFrameAnnotations({ ...options, draftPolicy: 'committed' });
    expect(flushDraft).not.toHaveBeenCalled();

    await renderEditorWithFrameAnnotations(options);
    expect(flushDraft).toHaveBeenCalledTimes(1);
  } finally {
    unregister();
  }
});

it('renders the Fabric base without proxies and restores proxy visibility after success', async () => {
  const { canvas, proxy } = createCanvas();
  await expect(
    renderEditorWithFrameAnnotations({
      canvas: createFabricCanvasFixture(canvas),
      canvasDocumentSize: { width: 200, height: 100 },
      renderOptions: { format: 'png', outputSize: { width: 100, height: 50 }, quality: 100 },
    })
  ).resolves.toBe('data:image/png;base64,final');
  expect(mocks.renderCanvas).toHaveBeenCalledWith(canvas, {
    format: 'png',
    quality: 1,
    outputSize: { width: 100, height: 50 },
  });
  expect(proxy.visible).toBe(true);
  expect(mocks.rasterize).toHaveBeenCalledWith(
    expect.objectContaining({
      input: expect.objectContaining({ snapshots: [expect.objectContaining({ id: 'frame-1' })] }),
      isCurrent: expect.any(Function),
    })
  );
});

it('serializes concurrent exports for the same canvas before preparing another raster job', async () => {
  const { canvas } = createCanvas();
  const rasterOutput = {
    blob: new Blob(['output'], { type: 'image/png' }),
    metadata: { downscaled: false, outputHeight: 100, outputScale: 1, outputWidth: 200 },
  };
  let finishFirstRaster: (value: typeof rasterOutput) => void = () => undefined;
  const firstRaster = new Promise<typeof rasterOutput>((resolve) => {
    finishFirstRaster = resolve;
  });
  mocks.rasterize.mockImplementationOnce(() => firstRaster).mockResolvedValueOnce(rasterOutput);
  const options = {
    canvas: createFabricCanvasFixture(canvas),
    canvasDocumentSize: { width: 200, height: 100 },
    renderOptions: { format: 'png' as const, quality: 100 },
  };

  const first = renderEditorWithFrameAnnotations(options);
  await vi.waitFor(() => expect(mocks.rasterize).toHaveBeenCalledTimes(1));
  const second = renderEditorWithFrameAnnotations(options);
  await Promise.resolve();
  expect(mocks.rasterize).toHaveBeenCalledTimes(1);

  finishFirstRaster(rasterOutput);
  await expect(first).resolves.toBe('data:image/png;base64,final');
  await expect(second).resolves.toBe('data:image/png;base64,final');
  expect(mocks.rasterize).toHaveBeenCalledTimes(2);
});

it('rejects a stale frame projection even if the raster adapter returns it', async () => {
  const { canvas, proxy } = createCanvas();
  mocks.rasterize.mockImplementationOnce(async (options) => {
    proxy.sniptaleFrameAnnotationRevision = 2;
    expect(options.isCurrent()).toBe(false);
    return {
      blob: new Blob(['output'], { type: 'image/png' }),
      metadata: { downscaled: false, outputHeight: 100, outputScale: 1, outputWidth: 200 },
    };
  });
  await expect(
    renderEditorWithFrameAnnotations({
      canvas: createFabricCanvasFixture(canvas),
      canvasDocumentSize: { width: 200, height: 100 },
      renderOptions: { format: 'png', quality: 100 },
    })
  ).rejects.toThrow('Frame annotation raster result is stale');
});

it('keeps a virtual canvas export current when only scroll and viewport size change', async () => {
  const { canvas } = createCanvas();
  Object.setPrototypeOf(canvas, EditorCanvas.prototype);
  Reflect.set(canvas, 'virtualStage', {});
  Reflect.set(canvas, 'documentSize', { width: 200, height: 100 });
  Reflect.set(canvas, 'width', 800);
  Reflect.set(canvas, 'height', 600);
  Reflect.set(canvas, 'viewportTransform', [1, 0, 0, 1, 100, 100]);
  mocks.rasterize.mockImplementationOnce(async (options) => {
    Reflect.set(canvas, 'width', 900);
    Reflect.set(canvas, 'height', 650);
    Reflect.set(canvas, 'viewportTransform', [1, 0, 0, 1, -400, -200]);
    expect(options.isCurrent()).toBe(true);
    return {
      blob: new Blob(['output'], { type: 'image/png' }),
      metadata: { downscaled: false, outputHeight: 100, outputScale: 1, outputWidth: 200 },
    };
  });
  await expect(
    renderEditorWithFrameAnnotations({
      canvas: createFabricCanvasFixture(canvas),
      canvasDocumentSize: { width: 200, height: 100 },
      renderOptions: { format: 'png', quality: 100 },
    })
  ).resolves.toBe('data:image/png;base64,final');
});

it('rejects a raster result after an ordinary Fabric layer changes', async () => {
  const { canvas, object } = createCanvas();
  mocks.rasterize.mockImplementationOnce(async (options) => {
    object.set({ left: 32 });
    expect(options.isCurrent()).toBe(false);
    return {
      blob: new Blob(['output'], { type: 'image/png' }),
      metadata: { downscaled: false, outputHeight: 100, outputScale: 1, outputWidth: 200 },
    };
  });
  await expect(
    renderEditorWithFrameAnnotations({
      canvas: createFabricCanvasFixture(canvas),
      canvasDocumentSize: { width: 200, height: 100 },
      renderOptions: { format: 'png', quality: 100 },
    })
  ).rejects.toThrow('Frame annotation raster result is stale');
});

it('rejects a raster result after excluded rich-shape state changes', async () => {
  const { canvas, object } = createCanvas();
  object.sniptaleType = 'rich-shape';
  object.sniptaleRichShape = createDefaultRichShapeObject({
    id: 'rich-1',
    frame: { height: 20, left: 0, top: 0, width: 20 },
  });
  mocks.rasterize.mockImplementationOnce(async (options) => {
    object.sniptaleRichShape = {
      ...object.sniptaleRichShape!,
      frame: { height: 20, left: 12, top: 0, width: 20 },
    };
    expect(options.isCurrent()).toBe(false);
    return {
      blob: new Blob(['output'], { type: 'image/png' }),
      metadata: { downscaled: false, outputHeight: 100, outputScale: 1, outputWidth: 200 },
    };
  });
  await expect(
    renderEditorWithFrameAnnotations({
      canvas: createFabricCanvasFixture(canvas),
      canvasDocumentSize: { width: 200, height: 100 },
      renderOptions: { format: 'png', quality: 100 },
    })
  ).rejects.toThrow('Frame annotation raster result is stale');
});

it('rejects a raster result after a visible excludeFromExport object changes', async () => {
  const { canvas, object } = createCanvas();
  object.excludeFromExport = true;
  mocks.rasterize.mockImplementationOnce(async (options) => {
    object.set({ top: 48 });
    expect(options.isCurrent()).toBe(false);
    return {
      blob: new Blob(['output'], { type: 'image/png' }),
      metadata: { downscaled: false, outputHeight: 100, outputScale: 1, outputWidth: 200 },
    };
  });
  await expect(
    renderEditorWithFrameAnnotations({
      canvas: createFabricCanvasFixture(canvas),
      canvasDocumentSize: { width: 200, height: 100 },
      renderOptions: { format: 'png', quality: 100 },
    })
  ).rejects.toThrow('Frame annotation raster result is stale');
});

it('rejects a raster result when the canvas changes during final format conversion', async () => {
  const { canvas, object } = createCanvas();
  let resolveConversion: ((value: string) => void) | undefined;
  mocks.blobToDataUrl.mockImplementationOnce(
    () =>
      new Promise<string>((resolve) => {
        resolveConversion = resolve;
      })
  );

  const result = renderEditorWithFrameAnnotations({
    canvas: createFabricCanvasFixture(canvas),
    canvasDocumentSize: { width: 200, height: 100 },
    renderOptions: { format: 'png', quality: 100 },
  });
  await vi.waitFor(() => expect(resolveConversion).toBeTypeOf('function'));
  object.set({ left: 64 });
  resolveConversion?.('data:image/png;base64,stale');

  await expect(result).rejects.toThrow('Frame annotation raster result is stale');
  expect(mocks.showToast).not.toHaveBeenCalled();
});

it('restores proxy visibility and leaves the document unchanged when base rendering fails', async () => {
  const { canvas, proxy } = createCanvas();
  mocks.renderCanvas.mockImplementationOnce(() => {
    throw new Error('base render failed');
  });
  await expect(
    renderEditorWithFrameAnnotations({
      canvas: createFabricCanvasFixture(canvas),
      canvasDocumentSize: { width: 200, height: 100 },
      renderOptions: { format: 'png', quality: 100 },
    })
  ).rejects.toThrow('base render failed');
  expect(proxy.visible).toBe(true);
  expect(mocks.rasterize).not.toHaveBeenCalled();
});

it('omits a hidden frame annotation from the DOM raster export', async () => {
  const { canvas, proxy } = createCanvas();
  proxy.visible = false;
  await expect(
    renderEditorWithFrameAnnotations({
      canvas: createFabricCanvasFixture(canvas),
      canvasDocumentSize: { width: 200, height: 100 },
      renderOptions: { format: 'png', quality: 100 },
    })
  ).resolves.toBe('data:image/png;base64,final');
  expect(mocks.rasterize).not.toHaveBeenCalled();
  expect(proxy.visible).toBe(false);
});

it('keeps downscaled frame export silent', async () => {
  const { canvas } = createCanvas();
  mocks.rasterize.mockResolvedValueOnce({
    blob: new Blob(['output'], { type: 'image/png' }),
    metadata: { downscaled: true, outputHeight: 50, outputScale: 0.5, outputWidth: 100 },
  });
  await renderEditorWithFrameAnnotations({
    canvas: createFabricCanvasFixture(canvas),
    canvasDocumentSize: { width: 200, height: 100 },
    renderOptions: { format: 'png', quality: 100 },
  });
  expect(mocks.showToast).not.toHaveBeenCalled();
});

it('keeps repeated downscaled autosave presentation renders silent', async () => {
  const { canvas } = createCanvas();
  mocks.rasterize.mockResolvedValue({
    blob: new Blob(['output'], { type: 'image/png' }),
    metadata: { downscaled: true, outputHeight: 7000, outputScale: 0.875, outputWidth: 8000 },
  });
  const options = {
    canvas: createFabricCanvasFixture(canvas),
    canvasDocumentSize: { width: 9000, height: 8000 },
    draftPolicy: 'committed' as const,
    renderOptions: { format: 'png' as const, quality: 1 },
  };

  await renderEditorWithFrameAnnotations(options);
  await renderEditorWithFrameAnnotations(options);

  expect(mocks.showToast).not.toHaveBeenCalled();
});

it.each([
  { format: 'jpeg' as const, mime: 'image/jpeg', quality: 80, encodedQuality: 0.8 },
  { format: 'webp' as const, mime: 'image/webp', quality: 0.5, encodedQuality: 0.5 },
])('converts the raster PNG to $format with normalized quality', async (fixture) => {
  const { canvas } = createCanvas();
  const drawImage = vi.fn();
  const toBlob = vi.fn((callback: BlobCallback) =>
    callback(new Blob(['converted'], { type: fixture.mime }))
  );
  const outputCanvas = { getContext: vi.fn(() => ({ drawImage })), height: 0, toBlob, width: 0 };
  mocks.blobToDataUrl.mockResolvedValueOnce(`data:${fixture.mime};base64,converted`);
  const revokeObjectURL = vi.fn();
  vi.stubGlobal(
    'Image',
    class {
      decode = vi.fn(async () => undefined);
      naturalHeight = 100;
      naturalWidth = 200;
      src = '';
    }
  );
  vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:raster'), revokeObjectURL });
  vi.stubGlobal('document', { createElement: vi.fn(() => outputCanvas) });

  await expect(
    renderEditorWithFrameAnnotations({
      canvas: createFabricCanvasFixture(canvas),
      canvasDocumentSize: { width: 200, height: 100 },
      renderOptions: { format: fixture.format, quality: fixture.quality },
    })
  ).resolves.toBe(`data:${fixture.mime};base64,converted`);
  expect(outputCanvas).toMatchObject({ height: 100, width: 200 });
  expect(drawImage).toHaveBeenCalledOnce();
  expect(toBlob).toHaveBeenCalledWith(expect.any(Function), fixture.mime, fixture.encodedQuality);
  expect(revokeObjectURL).toHaveBeenCalledWith('blob:raster');
});

it('discards a cancelled raster result and skips a cancelled export waiting in the canvas queue', async () => {
  const { canvas, proxy } = createCanvas();
  const output = {
    blob: new Blob(['output']),
    metadata: { downscaled: false, outputHeight: 100, outputScale: 1, outputWidth: 200 },
  };
  let finish: (value: typeof output) => void = () => undefined;
  mocks.rasterize.mockImplementationOnce(
    () =>
      new Promise<typeof output>((resolve) => {
        finish = resolve;
      })
  );
  const active = new AbortController();
  const queued = new AbortController();
  const options = {
    canvas: createFabricCanvasFixture(canvas),
    canvasDocumentSize: { width: 200, height: 100 },
    draftPolicy: 'committed' as const,
  };
  const rendering = renderEditorWithFrameAnnotations({
    ...options,
    renderOptions: { format: 'png', quality: 1, signal: active.signal },
  });
  const waiting = renderEditorWithFrameAnnotations({
    ...options,
    renderOptions: { format: 'png', quality: 1, signal: queued.signal },
  });
  const abortedRendering = expect(rendering).rejects.toMatchObject({ name: 'AbortError' });
  const abortedWaiting = expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
  await vi.waitFor(() => expect(mocks.rasterize).toHaveBeenCalledOnce());
  expect(mocks.rasterize).toHaveBeenCalledWith(expect.objectContaining({ signal: active.signal }));
  active.abort();
  queued.abort();
  finish(output);
  await Promise.all([abortedRendering, abortedWaiting]);
  expect(mocks.rasterize).toHaveBeenCalledOnce();
  expect(mocks.blobToDataUrl).not.toHaveBeenCalled();
  expect(proxy.visible).toBe(true);
});
