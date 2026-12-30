import { expect, it } from 'vitest';

import { createEditorDocumentFixture } from '../../../editor/document/page-session/document.test-support';
import { DEFAULT_EDITOR_IMAGE_SETTINGS } from '../../../features/editor/document/image-types';
import { createPersistedEditorDocumentFixture } from './test-support';
import { parsePersistedEditorDocument } from './parser';

function createPersistedDocument() {
  const document = createPersistedEditorDocumentFixture(createEditorDocumentFixture());
  return {
    ...document,
    frame: {
      ...document.frame,
      backgroundGradientColorStops: [{ color: '#fff', offset: 0, opacity: 1 }],
      backgroundGradientStops: ['#fff', '#000'],
      sourceImage: DEFAULT_EDITOR_IMAGE_SETTINGS,
    },
    browserFrame: {
      appearance: 'window' as const,
      canvasMode: 'resize' as const,
      contentMode: 'push-down' as const,
      enabled: true,
      favicon: null,
      title: 'Page',
      url: 'https://example.test',
    },
  };
}

it.each(['data: описание URL', 'blob: пример ссылки', 'Qk ordinary text'])(
  'preserves authored Canvas text %s independently of resource fields',
  (text) => {
    const document = createPersistedDocument();
    const canvasJson = JSON.stringify({ objects: [{ type: 'textbox', text }] });
    expect(parsePersistedEditorDocument({ ...document, canvasJson })?.canvasJson).toBe(canvasJson);
    expect(
      parsePersistedEditorDocument({
        ...document,
        canvasJson: JSON.stringify({ objects: [{ type: 'image', src: text }] }),
      })
    ).toBeNull();
  }
);

it('preserves older image blends and rejects malformed composition on persisted images', () => {
  const document = createPersistedDocument();
  const read = (globalCompositeOperation: unknown) => {
    const image = { type: 'Image', sniptaleType: 'image', globalCompositeOperation };
    const canvasJson = JSON.stringify({ objects: [{ objects: [image] }] });
    return parsePersistedEditorDocument({ ...document, canvasJson });
  };
  for (const mode of ['screen', 'difference', 'color-burn', 'destination-out']) {
    expect(read(mode)?.canvasJson).toContain(mode);
  }
  expect(read('unsupported')).toBeNull();
  expect(read({})).toBeNull();
});

it('constructs a fresh exact projection and strips unknown nested keys', () => {
  const expected = createPersistedDocument();
  const candidate = {
    ...expected,
    ignoredTopLevel: 'strip-me',
    sourceImage: { ...expected.sourceImage, ignoredPointerField: true },
    assets: expected.assets.map((asset) => ({ ...asset, ignoredAssetField: true })),
    frame: {
      ...expected.frame,
      ignoredFrameField: true,
      backgroundGradientColorStops: expected.frame.backgroundGradientColorStops?.map((stop) => ({
        ...stop,
        ignoredStopField: true,
      })),
      sourceImage: { ...expected.frame.sourceImage, ignoredImageField: true },
    },
    browserFrame: {
      ...expected.browserFrame,
      ignoredBrowserField: true,
      favicon: null,
    },
  };

  const parsed = parsePersistedEditorDocument(candidate);

  expect(parsed).toEqual(expected);
  expect(parsed).not.toBe(candidate);
  expect(parsed?.frame).not.toBe(candidate.frame);
  expect(parsed?.browserFrame).not.toBe(candidate.browserFrame);
  expect(parsed?.assets[0]).not.toBe(candidate.assets[0]);
});

const invalidNestedOverrides: ReadonlyArray<
  [string, { browserFrame?: Record<string, unknown>; frame?: Record<string, unknown> }]
> = [
  ['coerced background fit', { frame: { backgroundImageFit: { toString: () => 'cover' } } }],
  ['malformed source image settings', { frame: { sourceImage: { opacity: 1 } } }],
  ['malformed browser enabled flag', { browserFrame: { enabled: 'yes' } }],
  ['malformed browser appearance', { browserFrame: { appearance: 'dialog' } }],
  ['malformed browser kind', { browserFrame: { kind: 'popup' } }],
  ['malformed browser style', { browserFrame: { style: 'classic' } }],
  ['malformed browser theme', { browserFrame: { theme: 'auto' } }],
  ['malformed browser scale mode', { browserFrame: { scaleMode: 'fit' } }],
  ['malformed browser favicon enabled', { browserFrame: { faviconEnabled: 'yes' } }],
  ['malformed browser favicon source', { browserFrame: { faviconSource: 'remote' } }],
];

it.each(invalidNestedOverrides)('rejects %s', (_label, override) => {
  const document = createPersistedDocument();
  const candidate = {
    ...document,
    ...(override.frame ? { frame: { ...document.frame, ...override.frame } } : {}),
    ...(override.browserFrame
      ? { browserFrame: { ...document.browserFrame, ...override.browserFrame } }
      : {}),
  };

  expect(parsePersistedEditorDocument(candidate)).toBeNull();
});

it('rejects malformed canvas JSON and undeclared nested canvas assets', () => {
  const document = createPersistedDocument();
  expect(parsePersistedEditorDocument({ ...document, canvasJson: '{' })).toBeNull();
  expect(
    parsePersistedEditorDocument({
      ...document,
      canvasJson: JSON.stringify({ objects: [{ src: 'sniptale-asset:undeclared' }] }),
    })
  ).toBeNull();
});

it('defaults omitted legacy blur metadata and rejects values outside the editor range', () => {
  const document = createPersistedDocument();
  const { backgroundBlurAmount: _backgroundBlurAmount, ...legacyFrame } = document.frame;

  expect(
    parsePersistedEditorDocument({ ...document, frame: legacyFrame })?.frame.backgroundBlurAmount
  ).toBe(0);
  expect(
    parsePersistedEditorDocument({
      ...document,
      frame: { ...document.frame, backgroundBlurAmount: -1 },
    })
  ).toBeNull();
  expect(
    parsePersistedEditorDocument({
      ...document,
      frame: { ...document.frame, backgroundBlurAmount: 26 },
    })
  ).toBeNull();
});

it('accepts legacy captions and validates an optional editable caption', () => {
  const document = createPersistedDocument();
  expect(parsePersistedEditorDocument(document)).toEqual(document);
  expect(parsePersistedEditorDocument({ ...document, displayName: 'Схема.png' })?.displayName).toBe(
    'Схема.png'
  );
  for (const displayName of [null, 42, {}, []])
    expect(parsePersistedEditorDocument({ ...document, displayName })).toBeNull();
});

it('retains explicit decoration metadata and the selected favicon across persisted parsing', () => {
  const document = createPersistedDocument();
  const expected = {
    ...document,
    browserFrame: {
      ...document.browserFrame,
      kind: 'application',
      style: 'macos',
      theme: 'dark',
      scaleMode: 'original',
      faviconEnabled: true,
      faviconSource: 'file',
      favicon: { assetId: 'favicon' },
    },
    assets: [...document.assets, { assetId: 'favicon', role: 'browser-favicon' }],
  };
  expect(parsePersistedEditorDocument(expected)).toEqual(expected);
  expect(parsePersistedEditorDocument(parsePersistedEditorDocument(expected))).toEqual(expected);
  const legacy = parsePersistedEditorDocument(document);
  expect(legacy?.browserFrame).not.toHaveProperty('kind');
  expect(legacy?.browserFrame).not.toHaveProperty('faviconEnabled');
  expect(legacy?.browserFrame).not.toHaveProperty('scaleMode');
});

it('preserves legacy null favicon source without adding or coercing decoration defaults', () => {
  const document = createPersistedDocument();
  const expected = { ...document, browserFrame: { ...document.browserFrame, faviconSource: null } };
  expect(parsePersistedEditorDocument(expected)).toEqual(expected);
});

it('retains complete linear gradients through persisted document parsing and JSON reload', () => {
  const backgroundGradient = {
    type: 'linear',
    angle: 37,
    interpolation: 'oklch',
    repeat: { enabled: true, span: 0.3 },
    stops: [
      { id: 'start', color: '#ff000080', position: 0, midpoint: 0.2 },
      { id: 'end', color: '#0000ffff', position: 1, midpoint: 0.5 },
    ],
  };
  const source = createPersistedDocument();
  const document = { ...source, frame: { ...source.frame, backgroundGradient } };
  const parsed = parsePersistedEditorDocument(JSON.parse(JSON.stringify(document)));
  expect(parsed?.frame.backgroundGradient).toEqual(backgroundGradient);
  expect(
    parsePersistedEditorDocument({
      ...document,
      frame: {
        ...document.frame,
        backgroundGradient: { ...backgroundGradient, interpolation: 'invalid' },
      },
    })
  ).toBeNull();
});

it('admits bounded shared composition geometry and rejects malformed or oversized baselines', () => {
  const base = { sourceWidth: 800, sourceHeight: 600, canvasWidth: 800, canvasHeight: 600 };
  const document = createPersistedDocument();
  expect(
    parsePersistedEditorDocument({ ...document, compositionBase: { ...base, ignored: true } })
      ?.compositionBase
  ).toEqual(base);
  for (const compositionBase of [
    null,
    {},
    { ...base, sourceWidth: NaN },
    { ...base, sourceHeight: Infinity },
    { ...base, sourceWidth: 32769 },
    { ...base, sourceWidth: 10001, sourceHeight: 10000 },
    { ...base, canvasWidth: 10001, canvasHeight: 10000 },
  ]) {
    expect(parsePersistedEditorDocument({ ...document, compositionBase })).toBeNull();
  }
});

it('retains finite signed reference extents and rejects unbounded signed extents', () => {
  const document = createPersistedDocument();
  for (const extent of [-20, 0, 100]) {
    const compositionBase = {
      sourceWidth: 800,
      sourceHeight: 600,
      canvasWidth: extent,
      canvasHeight: extent,
    };
    expect(parsePersistedEditorDocument({ ...document, compositionBase })?.compositionBase).toEqual(
      compositionBase
    );
  }
  for (const compositionBase of [
    { sourceWidth: 800, sourceHeight: 600, canvasWidth: -32769, canvasHeight: 1 },
    { sourceWidth: 800, sourceHeight: 600, canvasWidth: -10001, canvasHeight: 10000 },
  ])
    expect(parsePersistedEditorDocument({ ...document, compositionBase })).toBeNull();
});

function retainedStoredDocument() {
  const document = createPersistedDocument();
  return {
    ...document,
    version: 4 as const,
    canvasJson: JSON.stringify({
      objects: [
        {
          sniptaleRasterOriginalData: 'sniptale-asset:editor-source',
          sniptaleRasterColorData: 'sniptale-asset:editor-source',
          sniptaleRasterVisibilityData: 'sniptale-asset:editor-source',
          sniptaleRasterKeyData: 'sniptale-asset:editor-source',
          sniptaleRasterState: {
            version: 1,
            width: 8,
            height: 6,
            crop: { x: 2, y: 1, width: 4, height: 3 },
          },
        },
      ],
    }),
  };
}

it('admits retained stored 4 and refuses metadata mislabeled as stored 3', () => {
  const document = retainedStoredDocument();
  expect(parsePersistedEditorDocument(document)).toEqual(document);
  expect(parsePersistedEditorDocument({ ...document, version: 3 })).toBeNull();
  expect(parsePersistedEditorDocument({ ...document, version: 5 })).toBeNull();
});

it.each(['missing', 'inline', 'partial', 'crop'])(
  'refuses %s retained stored resources or metadata',
  (kind) => {
    const document = retainedStoredDocument();
    const canvas = JSON.parse(document.canvasJson);
    if (kind === 'missing') canvas.objects[0].sniptaleRasterKeyData = 'sniptale-asset:undeclared';
    if (kind === 'inline')
      canvas.objects[0].sniptaleRasterVisibilityData = 'data:image/png;base64,AA==';
    if (kind === 'partial') delete canvas.objects[0].sniptaleRasterOriginalData;
    if (kind === 'crop') canvas.objects[0].sniptaleRasterState.crop.width = 20;
    expect(
      parsePersistedEditorDocument({ ...document, canvasJson: JSON.stringify(canvas) })
    ).toBeNull();
  }
);
