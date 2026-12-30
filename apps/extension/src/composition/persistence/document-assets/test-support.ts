import type { VectorLayerMask } from '../../../features/editor/document/layer-mask';
import type { EditorDocument } from '../../../features/editor/document/types';
import type { PersistedEditorDocument } from './contracts';
import type { CompoundPart, CompoundShape } from '../../../features/editor/document/compound-shape';

export function createCompoundObjectFixture() {
  const style = { stroke: '#002299', fill: '#cc0011', opacity: 0.8, strokeWidth: 0, shadow: null };
  const parts: CompoundPart[] = ['lower', 'upper'].map((id, i) => ({
    id,
    name: id,
    kind: 'rectangle',
    width: 40,
    height: 30,
    skewX: 0,
    matrix: [i === 0 ? 1 : -1, 0, 0, 1, 20 * i, 0],
    style: { ...style },
  }));
  return {
    type: 'Path',
    sniptaleType: 'compound-shape',
    sniptaleRole: 'annotation',
    sniptaleId: 'contour',
    sniptaleLabel: 'Contour',
    left: 50,
    top: 40,
    scaleX: 1,
    scaleY: 1,
    flipX: false,
    flipY: false,
    angle: 0,
    originX: 'center',
    originY: 'center',
    skewX: 0,
    skewY: 0,
    visible: true,
    sniptaleCompoundShape: { version: 1, operation: 'union', parts, style } satisfies CompoundShape,
  };
}

export function createLayerMaskFixture(): VectorLayerMask {
  return {
    version: 1,
    kind: 'vector',
    enabled: true,
    inverted: false,
    linked: true,
    feather: 0,
    shape: {
      id: 'part',
      name: 'Part',
      kind: 'rectangle',
      width: 10,
      height: 20,
      skewX: 0,
      matrix: [1, 0, 0, 1, 5, 10],
      style: { stroke: '#000', strokeWidth: 6, fill: null, opacity: 0, shadow: null },
    },
  };
}

export function createMaskedImageFixture(src: string) {
  return {
    type: 'Image',
    sniptaleType: 'image',
    sniptaleRole: 'annotation',
    sniptaleId: 'masked',
    src,
    width: 40,
    height: 30,
    sniptaleLayerMask: {
      version: 1 as const,
      kind: 'vector' as const,
      enabled: false,
      linked: false,
      inverted: true,
      feather: 8,
      shape: createCompoundObjectFixture().sniptaleCompoundShape.parts[0]!,
    },
  };
}

export function createPersistedEditorDocumentFixture(
  document: EditorDocument,
  assetId = 'editor-source'
): PersistedEditorDocument {
  if (document.frame.backgroundImageData || document.browserFrame?.faviconDataUrl) {
    throw new Error('Fixture helper requires explicit assets for optional editor images.');
  }
  const { backgroundImageData: _backgroundImageData, ...frame } = document.frame;
  const browserFrame = document.browserFrame
    ? (() => {
        const { faviconDataUrl: _faviconDataUrl, ...metadata } = document.browserFrame;
        return { ...metadata, favicon: null };
      })()
    : undefined;
  return {
    ...(document.version === 7 ||
    document.version === 6 ||
    document.version === 5 ||
    document.version === 4
      ? {
          version: ({ 4: 5, 5: 6, 6: 7, 7: 8 } as const)[document.version],
          vectorDefinitions: {},
        }
      : { version: document.version === 3 ? (4 as const) : (3 as const) }),
    sourceImage: { assetId },
    sourceName: document.sourceName,
    sourceWidth: document.sourceWidth,
    sourceHeight: document.sourceHeight,
    canvasWidth: document.canvasWidth,
    canvasHeight: document.canvasHeight,
    sourceLeft: document.sourceLeft,
    sourceTop: document.sourceTop,
    sourceDisplayWidth: document.sourceDisplayWidth,
    sourceDisplayHeight: document.sourceDisplayHeight,
    frame: { ...frame, backgroundImage: null },
    ...(browserFrame ? { browserFrame } : {}),
    canvasJson: document.canvasJson,
    ...(document.richShapes === undefined ? {} : { richShapes: document.richShapes }),
    assets: [{ assetId, role: 'source-image' }],
  };
}

export function createPixelMaskedImageFixture(src: string, coverage = src) {
  const image = createMaskedImageFixture(src);
  return {
    ...image,
    sniptaleLayerMask: {
      ...image.sniptaleLayerMask,
      kind: 'pixel' as const,
      shape: {
        matrix: [1, 0, 0, 1, 0, 0],
        bitmap: { width: 40, height: 30, sniptaleLayerMaskData: coverage },
      },
    },
  };
}

export function createFilterMaskedImageFixture(src: string) {
  const { sniptaleLayerMask, ...image } = createPixelMaskedImageFixture(src);
  return { ...image, sniptaleFilterMask: { ...sniptaleLayerMask, linked: true } };
}

/** Keep the disabled mask addressable even when it leaves every pixel visible. */
export function withDisabledLayerMask(
  document: PersistedEditorDocument,
  pixel = false
): PersistedEditorDocument {
  const assetId = document.sourceImage.assetId;
  return {
    ...document,
    version: pixel ? 8 : 7,
    vectorDefinitions: {},
    canvasJson: JSON.stringify({
      objects: [
        (pixel ? createPixelMaskedImageFixture : createMaskedImageFixture)(
          'sniptale-asset:' + assetId
        ),
      ],
    }),
    assets: [
      ...document.assets,
      { assetId, role: 'canvas:$.objects[0].src' },
      ...(pixel
        ? [
            {
              assetId,
              role: 'canvas:$.objects[0].sniptaleLayerMask.shape.bitmap.sniptaleLayerMaskData',
            },
          ]
        : []),
    ],
  };
}
