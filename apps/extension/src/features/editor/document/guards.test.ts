import { describe, expect, it } from 'vitest';

import { isEditorDocument } from './guards';
import { normalizeBrowserFrameState } from './constants';
import { createDefaultRichShapeObject } from './rich-shape';

const TEST_IMAGE_DATA_URL =
  'data:image/png;base64,' +
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9WlH0H8AAAAASUVORK5CYII=';

function createEditorDocumentFixture() {
  return {
    version: 2 as const,
    sourceImageData: TEST_IMAGE_DATA_URL,
    sourceName: 'capture.png',
    sourceWidth: 1280,
    sourceHeight: 720,
    canvasWidth: 1280,
    canvasHeight: 720,
    sourceLeft: 0,
    sourceTop: 0,
    sourceDisplayWidth: 1280,
    sourceDisplayHeight: 720,
    frame: {
      browserMode: false,
      paddingTop: 0,
      paddingRight: 0,
      paddingBottom: 0,
      paddingLeft: 0,
      backgroundMode: 'color' as const,
      backgroundBlurAmount: 0,
      backgroundColor: '#ffffff',
      backgroundGradientFrom: '#ffffff',
      backgroundGradientTo: '#000000',
      backgroundGradientAngle: 90,
      backgroundImageData: null,
      backgroundImageFit: 'cover' as const,
      layoutMode: 'fit-image' as const,
      browserTitle: '',
      browserUrl: '',
    },
    browserFrame: {
      title: 'Example',
      url: 'https://example.com',
      faviconEnabled: true,
      faviconDataUrl: TEST_IMAGE_DATA_URL,
      canvasMode: 'resize' as const,
      contentMode: 'fit-content' as const,
    },
    canvasJson: '{}',
  };
}

function registerAcceptedDocumentTests() {
  registerBasicAcceptedDocumentTests();
  registerRichShapeAcceptedDocumentTests();
}

function registerBasicAcceptedDocumentTests() {
  it('round-trips an original header scale and admits legacy documents without a scale', () => {
    const document = createEditorDocumentFixture();
    const saved: unknown = JSON.parse(
      JSON.stringify({
        ...document,
        browserFrame: { ...document.browserFrame, scaleMode: 'original' },
      })
    );
    if (!isEditorDocument(saved)) throw new Error('Rejected stored frame mode');
    expect(normalizeBrowserFrameState(saved.browserFrame).scaleMode).toBe('original');
    expect(normalizeBrowserFrameState(document.browserFrame).scaleMode).toBeUndefined();
    expect(
      isEditorDocument({
        ...document,
        browserFrame: { ...document.browserFrame, scaleMode: 'fit' },
      })
    ).toBe(false);
  });
  it('accepts a fully shaped editor document', () => {
    expect(isEditorDocument(createEditorDocumentFixture())).toBe(true);
    expect(
      isEditorDocument({
        ...createEditorDocumentFixture(),
        sourceName: null,
      })
    ).toBe(true);
    expect(
      isEditorDocument({
        ...createEditorDocumentFixture(),
        browserFrame: {
          ...createEditorDocumentFixture().browserFrame,
          enabled: true,
          appearance: 'header',
        },
      })
    ).toBe(true);
  });

  it('accepts every background image fit mode used by the editor UI', () => {
    const modes = ['cover', 'contain', 'stretch', 'tile', 'fit-width', 'fit-height'] as const;

    modes.forEach((backgroundImageFit) => {
      expect(
        isEditorDocument({
          ...createEditorDocumentFixture(),
          frame: {
            ...createEditorDocumentFixture().frame,
            backgroundImageFit,
          },
        })
      ).toBe(true);
    });
  });

  it('accepts legacy documents without blur and rejects explicitly invalid blur values', () => {
    const legacy = createEditorDocumentFixture();
    Reflect.deleteProperty(legacy.frame, 'backgroundBlurAmount');
    expect(isEditorDocument(legacy)).toBe(true);

    for (const backgroundBlurAmount of [-1, 26, Number.NaN, Number.POSITIVE_INFINITY, '4']) {
      expect(
        isEditorDocument({
          ...createEditorDocumentFixture(),
          frame: { ...createEditorDocumentFixture().frame, backgroundBlurAmount },
        })
      ).toBe(false);
    }
  });

  it('rejects the unsupported alpha document version explicitly', () => {
    expect(isEditorDocument({ ...createEditorDocumentFixture(), version: 1 })).toBe(false);
  });
}

function registerRichShapeAcceptedDocumentTests() {
  it('accepts additive rich shape document objects in the current document version', () => {
    expect(isEditorDocument(createEditorDocumentFixture())).toBe(true);
    expect(
      isEditorDocument({
        ...createEditorDocumentFixture(),
        frame: {
          ...createEditorDocumentFixture().frame,
          backgroundGradientColorStops: [
            { color: '#ffffff', offset: 0 },
            { color: '#000000', offset: 0.4, opacity: 0.5 },
            { color: '#f97316', offset: 1 },
          ],
          backgroundGradientStops: ['#ffffff', '#000000', '#f97316'],
        },
        richShapes: [createDefaultRichShapeObject({ id: 'shape-1' })],
      })
    ).toBe(true);
  });
}

function registerRejectedDocumentTests() {
  registerRejectedFrameDocumentTests();
  registerRejectedBrowserFrameDocumentTests();
  registerRejectedGradientDocumentTests();
  registerRejectedRichShapeDocumentTests();
}

function registerRejectedFrameDocumentTests() {
  it('rejects malformed nested frame payloads', () => {
    expect(
      isEditorDocument({
        ...createEditorDocumentFixture(),
        frame: {
          ...createEditorDocumentFixture().frame,
          paddingTop: '12px',
        },
      })
    ).toBe(false);

    expect(
      isEditorDocument({
        ...createEditorDocumentFixture(),
        frame: {
          ...createEditorDocumentFixture().frame,
          backgroundImageFit: { toString: () => 'cover' },
        },
      })
    ).toBe(false);

    expect(
      isEditorDocument({
        ...createEditorDocumentFixture(),
        frame: {
          ...createEditorDocumentFixture().frame,
          sourceImage: { opacity: 1 },
        },
      })
    ).toBe(false);
  });
}

function registerRejectedBrowserFrameDocumentTests() {
  it('rejects malformed nested browser-frame payloads', () => {
    expect(
      isEditorDocument({
        ...createEditorDocumentFixture(),
        browserFrame: {
          ...createEditorDocumentFixture().browserFrame,
          title: 12,
        },
      })
    ).toBe(false);
    expect(
      isEditorDocument({
        ...createEditorDocumentFixture(),
        browserFrame: {
          ...createEditorDocumentFixture().browserFrame,
          canvasMode: 'stretch',
        },
      })
    ).toBe(false);
    expect(
      isEditorDocument({
        ...createEditorDocumentFixture(),
        browserFrame: {
          title: 'Page',
          url: 'https://example.test',
          canvasMode: 'resize',
          contentMode: 'push-down',
          enabled: 'yes',
        },
      })
    ).toBe(false);
    expect(
      isEditorDocument({
        ...createEditorDocumentFixture(),
        browserFrame: {
          title: 'Page',
          url: 'https://example.test',
          canvasMode: 'resize',
          contentMode: 'push-down',
          appearance: 'dialog',
        },
      })
    ).toBe(false);
  });
}

function registerRejectedGradientDocumentTests() {
  it('rejects malformed gradient payloads', () => {
    expect(
      isEditorDocument({
        ...createEditorDocumentFixture(),
        browserFrame: {
          ...createEditorDocumentFixture().browserFrame,
          faviconDataUrl: 12,
        },
      })
    ).toBe(false);
  });
}

function registerRejectedRichShapeDocumentTests() {
  it('rejects malformed rich-shape payloads', () => {
    expect(
      isEditorDocument({
        ...createEditorDocumentFixture(),
        frame: {
          ...createEditorDocumentFixture().frame,
          backgroundGradientStops: ['#ffffff', 12],
        },
      })
    ).toBe(false);

    expect(
      isEditorDocument({
        ...createEditorDocumentFixture(),
        frame: {
          ...createEditorDocumentFixture().frame,
          backgroundGradientColorStops: [{ color: '#ffffff', offset: 'bad' }],
        },
      })
    ).toBe(false);

    expect(
      isEditorDocument({
        ...createEditorDocumentFixture(),
        frame: {
          ...createEditorDocumentFixture().frame,
          backgroundGradientColorStops: [{ color: '#ffffff', offset: 0, opacity: 'bad' }],
        },
      })
    ).toBe(false);

    expect(
      isEditorDocument({
        ...createEditorDocumentFixture(),
        richShapes: [{ objectType: 'rich-shape', shapeKind: 12 }],
      })
    ).toBe(false);
  });
}

describe('editor-document guards', () => {
  registerAcceptedDocumentTests();
  registerRejectedDocumentTests();
});

it('accepts legacy captions and validates the optional editable display name', () => {
  const document = createEditorDocumentFixture();
  expect(isEditorDocument(document)).toBe(true);
  expect(isEditorDocument({ ...document, displayName: 'Схема.png' })).toBe(true);
  for (const displayName of [null, 42, {}, []])
    expect(isEditorDocument({ ...document, displayName })).toBe(false);
});

it('admits all shared window header kinds and rejects unsafe or disabled favicon bytes', () => {
  const document = createEditorDocumentFixture();
  for (const kind of ['browser', 'application'])
    for (const style of ['windows', 'macos', 'linux']) {
      expect(
        isEditorDocument({
          ...document,
          browserFrame: { ...document.browserFrame, kind, style, theme: 'dark' },
        })
      ).toBe(true);
    }
  expect(
    isEditorDocument({
      ...document,
      browserFrame: { ...document.browserFrame, faviconSource: 'file' },
    })
  ).toBe(true);
  for (const patch of [
    { faviconSource: 'other' },
    { faviconSource: 'file', faviconDataUrl: null },
    { style: 'unknown' },
    { kind: 'dialog' },
    { theme: 'automatic' },
    { faviconDataUrl: 'https://example.com/favicon.png' },
    { faviconDataUrl: 'data:image/svg+xml,<svg/>' },
    { faviconEnabled: false, faviconDataUrl: TEST_IMAGE_DATA_URL },
  ])
    expect(
      isEditorDocument({ ...document, browserFrame: { ...document.browserFrame, ...patch } })
    ).toBe(false);
});

it('retains image provenance strings even when they exceed window header display limits', () => {
  const document = createEditorDocumentFixture();
  expect(
    isEditorDocument({
      ...document,
      browserFrame: {
        ...document.browserFrame,
        title: 'a'.repeat(600),
        url: 'https://example.com/' + 'q'.repeat(2100),
      },
    })
  ).toBe(true);
});

it('accepts additive complete linear frame gradients and rejects invalid imported gradient contracts', () => {
  const source = createEditorDocumentFixture();
  const backgroundGradient = {
    type: 'linear',
    angle: 45,
    interpolation: 'oklab',
    repeat: { enabled: true, span: 0.5 },
    stops: [
      { id: 'a', color: '#ff000080', position: 0, midpoint: 0.2 },
      { id: 'b', color: '#0000ffff', position: 1, midpoint: 0.5 },
    ],
  };
  expect(isEditorDocument({ ...source, frame: { ...source.frame, backgroundGradient } })).toBe(
    true
  );
  for (const invalid of [
    null,
    {},
    { ...backgroundGradient, interpolation: 'other' },
    { ...backgroundGradient, stops: [{ id: 'only', color: '#fff', position: 0 }] },
  ]) {
    expect(
      isEditorDocument({ ...source, frame: { ...source.frame, backgroundGradient: invalid } })
    ).toBe(false);
  }
});

it('validates optional header composition dimensions and retains legacy documents', () => {
  const document = createEditorDocumentFixture();
  expect(isEditorDocument(document)).toBe(true);
  const base = { sourceWidth: 801, sourceHeight: 601, canvasWidth: 801, canvasHeight: 601 };
  expect(
    isEditorDocument({
      ...document,
      browserFrame: { ...document.browserFrame, compositionBase: base },
    })
  ).toBe(true);
  for (const invalid of [
    null,
    {},
    { ...base, sourceWidth: 0 },
    { ...base, sourceHeight: Infinity },
    { ...base, canvasWidth: '801' },
    { ...base, canvasHeight: NaN },
  ]) {
    expect(
      isEditorDocument({
        ...document,
        browserFrame: { ...document.browserFrame, compositionBase: invalid },
      })
    ).toBe(false);
  }
});

it('admits logical 3 retained raster state and refuses malformed or mislabeled state', () => {
  const object = {
    sniptaleRasterState: {
      version: 1,
      width: 12,
      height: 8,
      crop: { x: 2, y: 1, width: 8, height: 6 },
    },
    sniptaleRasterOriginalData: TEST_IMAGE_DATA_URL,
    sniptaleRasterVisibilityData: TEST_IMAGE_DATA_URL,
  };
  const document = {
    ...createEditorDocumentFixture(),
    canvasJson: JSON.stringify({ objects: [object] }),
  };
  expect(isEditorDocument({ ...document, version: 3 })).toBe(true);
  expect(isEditorDocument(document)).toBe(false);
  expect(
    isEditorDocument({
      ...document,
      version: 3,
      canvasJson: JSON.stringify({ objects: [{ ...object, sniptaleRasterOriginalData: null }] }),
    })
  ).toBe(false);
});
