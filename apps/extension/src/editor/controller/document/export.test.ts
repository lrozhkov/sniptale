// @vitest-environment jsdom
import { prepareAppliedDocument } from './prepare-applied';
import { createCompoundObjectFixture } from '../../../composition/persistence/document-assets/test-support';
import { createCompoundPath } from '../../objects/compound-shape';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultRichShapeObject } from '../../../features/editor/document/rich-shape';
import {
  buildEditorCanvasDocument,
  copyEditorRenderedImage,
  renderEditorCanvasToDataUrl,
  renderEditorCanvasToBlob,
} from './export';

it('exports version five only while there is an editable contour', () => {
  const { canvas, options } = createEditorCanvasDocumentOptions();
  const path = createCompoundPath(
    createCompoundObjectFixture().sniptaleCompoundShape,
    'owner',
    'Outline'
  );
  if (!path || path === 'empty') throw new Error('Empty path');
  canvas.getObjects.mockReturnValue([path] as never);
  const doc = buildEditorCanvasDocument(options);
  expect(doc.version).toBe(5);
  expect(doc.canvasJson).toContain('"sniptaleCompoundShape"');
  expect(doc.canvasJson).not.toContain('"path"');
  canvas.getObjects.mockReturnValue([]);
  expect(buildEditorCanvasDocument(options).version).toBe(2);
  path.dispose();
});

it('encodes async output without synchronous data URLs and releases the detached render', async () => {
  const canvas = createExportCanvas();
  let finish: BlobCallback = () => undefined;
  const encode = vi.spyOn(canvas.renderedCanvas, 'toBlob').mockImplementation((callback) => {
    finish = callback;
  });
  const promise = renderEditorCanvasToBlob(canvas as never, { format: 'png', quality: 1 });
  expect(encode).toHaveBeenCalledOnce();
  expect(canvas.toDataUrlMock).not.toHaveBeenCalled();
  const output = new Blob(['pixels'], { type: 'image/png' });
  finish(output);
  await expect(promise).resolves.toBe(output);
  expect(canvas.renderedCanvas.width).toBe(0);
  expect(canvas.renderedCanvas.height).toBe(0);
});

it('defers canvas JSON encoding while detaching nested data from later canvas mutations', () => {
  const { canvas, options } = createEditorCanvasDocumentOptions();
  const serialized = {
    type: 'Rect',
    left: 12,
    custom: { value: 3 },
    sniptaleRasterState: undefined,
  };
  canvas.getObjects.mockReturnValue([{ toObject: () => serialized }] as never);
  const stringify = vi.spyOn(JSON, 'stringify');
  const document = buildEditorCanvasDocument(options);
  expect(stringify).not.toHaveBeenCalled();
  serialized.left = 90;
  serialized.custom.value = 99;
  const snapshot = JSON.parse(document.canvasJson);
  expect(snapshot.objects[0]).toMatchObject({ left: 12, custom: { value: 3 } });
  expect(snapshot.objects[0]).not.toHaveProperty('sniptaleRasterState');
  const calls = stringify.mock.calls.length;
  expect(document.canvasJson).toBe(document.canvasJson);
  expect(stringify.mock.calls).toHaveLength(calls);
});

it('rejects an aborted async render and ignores a late encoder completion', async () => {
  const canvas = createExportCanvas();
  const abort = new AbortController();
  let finish: BlobCallback = () => undefined;
  vi.spyOn(canvas.renderedCanvas, 'toBlob').mockImplementation((callback) => {
    finish = callback;
  });
  const promise = renderEditorCanvasToBlob(canvas as never, {
    format: 'png',
    quality: 1,
    signal: abort.signal,
  });
  abort.abort();
  await expect(promise).rejects.toBe(abort.signal.reason);
  finish(new Blob(['obsolete'], { type: 'image/png' }));
  expect(canvas.renderedCanvas.width).toBe(0);
});
import { createFabricCanvasFixture } from '../../testing/fabric-canvas.test-support';
import { Canvas } from 'fabric';
import { EditorCanvas } from '../../document/canvas-surface/render-region';
import {
  getEditorWorkspaceMargin,
  setEditorEditingSurfaceDimensions,
} from '../../document/canvas-surface/editing-surface';

const writeMock = vi.fn();

class MockClipboardItem {
  readonly items: Record<string, Blob>;

  constructor(items: Record<string, Blob>) {
    this.items = items;
  }
}

function createExportCanvas() {
  const activeObject = { id: 'active-object' };
  const interactionState: { currentTransform: { action: string } | null } = {
    currentTransform: { action: 'drag' },
  };
  const renderedCanvas = document.createElement('canvas');
  renderedCanvas.width = 200;
  renderedCanvas.height = 100;
  const toDataUrlMock = vi.fn(() => 'data:image/jpeg;base64,encoded');
  renderedCanvas.toDataURL = toDataUrlMock as typeof renderedCanvas.toDataURL;

  return {
    get _currentTransform() {
      return interactionState.currentTransform;
    },
    set _currentTransform(value: { action: string } | null) {
      interactionState.currentTransform = value;
    },
    activeObject,
    discardActiveObject: vi.fn(),
    getActiveObject: vi.fn(() => activeObject),
    getObjects: vi.fn(() => [
      {
        sniptaleType: 'rectangle',
        toObject: vi.fn(() => ({ id: 'shape-1' })),
      },
      {
        height: 80,
        left: 12,
        sniptaleId: 'rich-1',
        sniptaleRichShape: createDefaultRichShapeObject({
          id: 'rich-1',
          shapeKind: 'rectangle',
        }),
        sniptaleType: 'rich-shape',
        scaleX: 1,
        scaleY: 1,
        top: 16,
        visible: true,
        width: 120,
      },
    ]),
    renderAll: vi.fn(),
    requestRenderAll: vi.fn(),
    setActiveObject: vi.fn(),
    toCanvasElement: vi.fn(() => renderedCanvas),
    renderedCanvas,
    toDataUrlMock,
  };
}

function createEditorCanvasDocumentOptions() {
  const canvas = createExportCanvas();

  return {
    canvas,
    options: {
      browserFrame: {
        enabled: true,
        title: 'Browser frame',
      } as never,
      canvas: canvas as never,
      canvasDocumentSize: { width: 200, height: 100 },
      frame: {
        paddingTop: 12,
      } as never,
      source: {
        dataUrl: 'data:image/png;base64,source',
        displayHeight: 100,
        displayWidth: 200,
        intrinsicHeight: 100,
        intrinsicWidth: 200,
        left: 4,
        name: 'source.png',
        top: 8,
      } as never,
    },
  };
}

function expectBuiltEditorDocument(document: ReturnType<typeof buildEditorCanvasDocument>) {
  expect(document.browserFrame).not.toHaveProperty('enabled');
  expect(document).toMatchObject({
    browserFrame: {
      title: 'Browser frame',
    },
    canvasHeight: 100,
    canvasWidth: 200,
    frame: expect.objectContaining({
      backgroundBlurAmount: 0,
      backgroundGradientAngle: 145,
      backgroundGradientFrom: '#7c2d12',
      backgroundGradientTo: '#f59e0b',
      backgroundMode: 'gradient',
      paddingBottom: 32,
      paddingLeft: 32,
      paddingTop: 12,
      paddingRight: 32,
    }),
    sourceImageData: 'data:image/png;base64,source',
    sourceName: 'source.png',
    sourceTop: 8,
  });
  expect(document.canvasJson).toBe(
    JSON.stringify({ version: '7.2.0', objects: [{ id: 'shape-1' }] })
  );
  expect(document.richShapes).toEqual([
    expect.objectContaining({
      frame: { height: 80, left: 12, top: 16, width: 120 },
      id: 'rich-1',
      shapeKind: 'rectangle',
    }),
  ]);
}

function expectMockCallArgs<T>(calls: T[][], index: number, label: string): T[] {
  const call = calls[index];
  if (!call) {
    throw new Error(`Expected ${label}`);
  }

  return call;
}

describe('copyEditorRenderedImage', () => {
  beforeEach(() => {
    vi.stubGlobal('ClipboardItem', MockClipboardItem);
    vi.stubGlobal('navigator', {
      clipboard: {
        write: writeMock,
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('writes only the selected jpeg mime type to the clipboard', async () => {
    await copyEditorRenderedImage({
      dataUrl: 'data:image/jpeg;base64,encoded',
      mimeType: 'image/jpeg',
    });

    expect(writeMock).toHaveBeenCalledTimes(1);

    const clipboardArgs = expectMockCallArgs(
      writeMock.mock.calls as [MockClipboardItem[]][],
      0,
      'clipboard write args'
    );
    const items = clipboardArgs[0];
    if (!items) {
      throw new Error('Expected clipboard items');
    }
    const [item] = items;
    if (!item) {
      throw new Error('Expected clipboard item');
    }

    expect(items).toHaveLength(1);
    expect(Object.keys(item.items)).toEqual(['image/jpeg']);
    const imageItem = item.items['image/jpeg'];
    expect(imageItem).toBeInstanceOf(Blob);
    expect(imageItem?.type).toBe('image/jpeg');
  }, 10000);
});

describe('buildEditorCanvasDocument', () => {
  it('throws when the editor canvas or source is unavailable', () => {
    expect(() =>
      buildEditorCanvasDocument({
        browserFrame: { enabled: false } as never,
        canvas: null,
        canvasDocumentSize: { width: 200, height: 100 },
        frame: null as never,
        source: null,
      })
    ).toThrow();
  });

  it('serializes the current canvas scene with normalized frame settings', () => {
    const { options } = createEditorCanvasDocumentOptions();
    const document = buildEditorCanvasDocument(options);

    expectBuiltEditorDocument(document);
  });
});

describe('renderEditorCanvasToDataUrl', () => {
  it('throws when the canvas is unavailable', () => {
    expect(() => renderEditorCanvasToDataUrl(null, { format: 'png', quality: 100 })).toThrow();
  });

  it('omits crop guides from the rendered image and restores their visibility', () => {
    const canvas = createExportCanvas();
    const cropGuide = { sniptaleRole: 'crop-guide', visible: true };
    const shape = { sniptaleRole: 'drawing', visible: true };
    canvas.getObjects.mockReturnValue([cropGuide, shape] as never);
    canvas.toCanvasElement.mockImplementation(() => {
      expect(cropGuide.visible).toBe(false);
      expect(shape.visible).toBe(true);
      return canvas.renderedCanvas;
    });

    renderEditorCanvasToDataUrl(canvas as never, { format: 'png', quality: 100 });

    expect(cropGuide.visible).toBe(true);
  });

  it('restores crop guides when raster rendering fails', () => {
    const canvas = createExportCanvas();
    const cropGuide = { sniptaleRole: 'crop-guide', visible: true };
    canvas.getObjects.mockReturnValue([cropGuide] as never);
    canvas.toCanvasElement.mockImplementation(() => {
      expect(cropGuide.visible).toBe(false);
      throw new Error('allocation failed');
    });

    expect(() =>
      renderEditorCanvasToDataUrl(canvas as never, { format: 'png', quality: 100 })
    ).toThrow('allocation failed');
    expect(cropGuide.visible).toBe(true);
  });

  it('renders without finalizing the active pointer transform', () => {
    const canvas = createExportCanvas();
    const currentTransform = canvas._currentTransform;
    canvas.discardActiveObject.mockImplementation(() => {
      canvas._currentTransform = null;
    });

    const dataUrl = renderEditorCanvasToDataUrl(canvas as never, {
      format: 'jpeg',
      quality: 75,
    });

    expect(dataUrl).toBe('data:image/jpeg;base64,encoded');
    expect(canvas.discardActiveObject).not.toHaveBeenCalled();
    expect(canvas._currentTransform).toBe(currentTransform);
    expect(canvas.renderAll).not.toHaveBeenCalled();
    expect(canvas.requestRenderAll).not.toHaveBeenCalled();
    expect(canvas.toCanvasElement).toHaveBeenCalledWith(1);
    expect(canvas.toDataUrlMock).toHaveBeenCalledWith('image/jpeg', 0.75);
    expect(canvas.setActiveObject).not.toHaveBeenCalled();
  });

  it('exports the image rectangle with an adaptive workspace margin', () => {
    const canvas = new Canvas(document.createElement('canvas'));
    const documentSize = { width: 4000, height: 3000 };
    setEditorEditingSurfaceDimensions(canvas, documentSize);
    const output = document.createElement('canvas');
    output.toDataURL = vi.fn(() => 'data:image/png;base64,cropped');
    const render = vi.spyOn(canvas, 'toCanvasElement').mockReturnValue(output);

    expect(renderEditorCanvasToDataUrl(canvas, { format: 'png', quality: 1 })).toBe(
      'data:image/png;base64,cropped'
    );
    expect(render).toHaveBeenCalledWith(1, {
      left: getEditorWorkspaceMargin(documentSize),
      top: getEditorWorkspaceMargin(documentSize),
      width: documentSize.width,
      height: documentSize.height,
    });
  });

  it('renders a bounded virtual canvas directly at the requested preview scale', () => {
    const element = document.createElement('canvas');
    const surface = document.createElement('div');
    const viewport = document.createElement('div');
    surface.append(element);
    const canvas = new EditorCanvas(element);
    canvas.setRenderViewport(viewport, document.createElement('div'));
    setEditorEditingSurfaceDimensions(canvas, { width: 8000, height: 7000 });
    const output = document.createElement('canvas');
    output.width = 2048;
    output.height = 1792;
    output.toDataURL = vi.fn(() => 'data:image/png;base64,preview');
    const render = vi.spyOn(canvas, 'renderDocumentCanvas').mockReturnValue(output);

    expect(
      renderEditorCanvasToDataUrl(canvas, {
        format: 'png',
        quality: 1,
        outputSize: { width: 2048, height: 1792 },
      })
    ).toBe('data:image/png;base64,preview');
    expect(render).toHaveBeenCalledWith(2048 / 8000);
  });

  it('resamples the rendered image to an explicit output size', () => {
    const canvas = createExportCanvas();
    const drawImage = vi.fn();
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue({ drawImage } as never);

    renderEditorCanvasToDataUrl(canvas as never, {
      format: 'png',
      quality: 100,
      outputSize: { width: 640, height: 360 },
    });

    expect(getContextSpy).toHaveBeenCalledWith('2d');
    expect(drawImage).toHaveBeenCalledWith(canvas.renderedCanvas, 0, 0, 640, 360);
  });

  it('does not disturb the active interaction when rendering fails', () => {
    const canvas = createExportCanvas();
    const currentTransform = canvas._currentTransform;
    canvas.toCanvasElement.mockImplementation(() => {
      throw new Error('allocation failed');
    });

    expect(() =>
      renderEditorCanvasToDataUrl(createFabricCanvasFixture(canvas), {
        format: 'png',
        quality: 100,
      })
    ).toThrow('allocation failed');
    expect(canvas.discardActiveObject).not.toHaveBeenCalled();
    expect(canvas.setActiveObject).not.toHaveBeenCalled();
    expect(canvas._currentTransform).toBe(currentTransform);
    expect(canvas.renderAll).not.toHaveBeenCalled();
  });
});

it('serializes the editable caption separately from the source name', () => {
  const { options } = createEditorCanvasDocumentOptions();
  const before = buildEditorCanvasDocument(options);
  const renamed = buildEditorCanvasDocument({ ...options, displayName: 'Renamed image' });
  expect(renamed).toEqual({ ...before, displayName: 'Renamed image' });
  expect(renamed.sourceName).toBe(before.sourceName);
});

it('retains the shared composition baseline through export and document preparation', () => {
  const { options } = createEditorCanvasDocumentOptions();
  const base = { sourceWidth: 800, sourceHeight: 600, canvasWidth: 800, canvasHeight: 600 };
  const document = buildEditorCanvasDocument({
    ...options,
    source: {
      id: 'source',
      dataUrl: 'data:image/png;base64,source',
      name: null,
      intrinsicWidth: 800,
      intrinsicHeight: 600,
      displayWidth: 640,
      displayHeight: 480,
      left: 60,
      top: 60,
      visible: true,
      locked: true,
      compositionBase: base,
    },
  });
  expect(document.compositionBase).toEqual(base);
  expect(document.compositionBase).not.toBe(base);
  const restored = prepareAppliedDocument(document);
  expect(restored.source.compositionBase).toEqual(base);
  expect(restored.source.compositionBase).not.toBe(document.compositionBase);
});

it('exports logical 3 with full original dimensions and native source crop', () => {
  const { canvas, options } = createEditorCanvasDocumentOptions();
  const image = 'data:image/png;base64,QUJDRA==';
  const serialized = {
    type: 'Image',
    sniptaleType: 'source-image',
    sniptaleRole: 'source',
    src: image,
    width: 8,
    height: 6,
    cropX: 2,
    cropY: 1,
    sniptaleRasterState: {
      version: 1,
      width: 12,
      height: 8,
      crop: { x: 2, y: 1, width: 8, height: 6 },
    },
    sniptaleRasterOriginalData: image,
    sniptaleRasterColorData: image,
    sniptaleRasterVisibilityData: image,
    sniptaleRasterKeyData: image,
  };
  canvas.getObjects.mockReturnValue([
    { ...serialized, toObject: vi.fn(() => serialized) },
  ] as never);
  const exported = buildEditorCanvasDocument(options);
  expect(exported.version).toBe(3);
  expect(JSON.parse(exported.canvasJson).objects).toEqual([serialized]);
  serialized.sniptaleRasterOriginalData = 'https://example.com/source.png';
  expect(() => buildEditorCanvasDocument(options)).toThrow('Invalid editor raster metadata');
});
