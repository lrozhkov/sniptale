import { getDocumentAssetCodecMocks } from './codec.test-support';
import { expect, it, vi } from 'vitest';
import { createEditorDocumentFixture } from '../../../editor/document/page-session/document.test-support';

import {
  hydratePersistedEditorDocument,
  materializePersistedEditorDocumentForLegacyTransfer,
  preparePersistedEditorDocument,
} from './codec';
import { parsePersistedEditorDocument } from './parser';
import {
  createCompoundObjectFixture,
  createMaskedImageFixture,
  createPixelMaskedImageFixture,
  createPersistedEditorDocumentFixture,
} from './test-support';

const mocks = getDocumentAssetCodecMocks();

it('preserves the storage format of each supported document across a mixed history', async () => {
  for (const version of [2, 3, 4, 5, 4] as const) {
    const document = createEditorDocumentFixture();
    document.version = version;
    document.browserFrame = {
      canvasMode: 'resize',
      contentMode: 'push-down',
      title: 'Page',
      url: 'https://example.test',
    };
    if (version === 5) {
      document.canvasJson = JSON.stringify({ objects: [createCompoundObjectFixture()] });
    }
    const prepared = await preparePersistedEditorDocument(document);
    const stored = createPersistedEditorDocumentFixture(
      document,
      prepared.document.sourceImage.assetId
    );
    expect(prepared.document.version).toBe(version + 1);
    expect(prepared.document).toEqual(stored);
    expect(parsePersistedEditorDocument(stored)).toEqual(stored);
  }
});

it('retains independent pixel coverage and refuses unsafe masks before staging the source', async () => {
  const document = createEditorDocumentFixture();
  document.version = 7;
  const image = createPixelMaskedImageFixture(
    document.sourceImageData,
    'data:image/png;base64,QUJDRA=='
  );
  const bitmap = image.sniptaleLayerMask.shape.bitmap;
  const canvasJson = JSON.stringify({ objects: [image] });
  for (const invalid of [
    { ...document, version: 6 as const, canvasJson },
    ...[
      { width: 32769 },
      { height: 0 },
      { width: 20000, height: 20000 },
      { sniptaleLayerMaskData: 'data:image/jpeg;base64,QUJDRA==' },
    ].map((value) => ({
      ...document,
      canvasJson: canvasJson.replace(
        JSON.stringify(bitmap),
        JSON.stringify({ ...bitmap, ...value })
      ),
    })),
  ])
    await expect(preparePersistedEditorDocument(invalid)).rejects.toThrow();
  expect(mocks.writeBlobToAsset).not.toHaveBeenCalled();
  const { document: stored } = await preparePersistedEditorDocument({ ...document, canvasJson });
  expect(stored.version).toBe(8);
  expect(stored.canvasJson).not.toContain('data:image');
  expect(stored.assets.map((entry) => entry.role)).toContain(
    'canvas:$.objects[0].sniptaleLayerMask.shape.bitmap.sniptaleLayerMaskData'
  );
  expect(parsePersistedEditorDocument(stored)).toEqual(stored);
  expect(parsePersistedEditorDocument({ ...stored, version: 7 })).toBeNull();
});

it('keeps coverage for both masks and declines down-level storage before writing', async () => {
  const source = createEditorDocumentFixture();
  const image = createPixelMaskedImageFixture(source.sourceImageData);
  const object = { ...image, sniptaleFilterMask: { ...image.sniptaleLayerMask, linked: true } };
  const canvasJson = JSON.stringify({ objects: [object] });
  await expect(
    preparePersistedEditorDocument({ ...source, version: 7, canvasJson })
  ).rejects.toThrow();
  expect(mocks.writeBlobToAsset).not.toHaveBeenCalled();
  const { document } = await preparePersistedEditorDocument({ ...source, version: 8, canvasJson });
  expect(document.version).toBe(9);
  expect(document.assets.map((item) => item.role)).toContain(
    'canvas:$.objects[0].sniptaleFilterMask.shape.bitmap.sniptaleLayerMaskData'
  );
  expect(parsePersistedEditorDocument(document)).toEqual(document);
  expect(parsePersistedEditorDocument({ ...document, version: 8 })).toBeNull();
});

it('retains mask geometry and contours in format seven without staging a mask resource', async () => {
  const document = createEditorDocumentFixture();
  document.version = 6;
  const image = createMaskedImageFixture(document.sourceImageData);
  image.sniptaleLayerMask.shape.id = 'mask-shape';
  document.canvasJson = JSON.stringify({ objects: [image, createCompoundObjectFixture()] });
  for (const version of [2, 3, 4, 5] as const)
    await expect(preparePersistedEditorDocument({ ...document, version })).rejects.toThrow();
  expect(mocks.writeBlobToAsset).not.toHaveBeenCalled();
  const prepared = await preparePersistedEditorDocument(document);
  const stored = prepared.document;
  expect(stored.version).toBe(7);
  expect(stored.assets.map((entry) => entry.role)).toEqual([
    'source-image',
    'canvas:$.objects[0].src',
  ]);
  expect(parsePersistedEditorDocument(stored)).toEqual(stored);
  for (const version of [3, 4, 5, 6, 8])
    expect(parsePersistedEditorDocument({ ...stored, version })).toBeNull();
  expect(
    parsePersistedEditorDocument({
      ...stored,
      canvasJson: stored.canvasJson.replace('"feather":8', '"feather":65'),
    })
  ).toBeNull();
});

it('rejects unknown versions and misplaced or incomplete contours before writing any asset', async () => {
  const document = createEditorDocumentFixture();
  const contour = { type: 'Path', sniptaleType: 'compound-shape', sniptaleCompoundShape: {} };
  for (const [version, objects] of [
    [6, []],
    [5, []],
    [5, [contour]],
    [2, [contour]],
    [4, [{ type: 'Group', objects: [contour] }]],
    [3, [{ type: 'Rect', clipPath: contour }]],
  ] as const) {
    const invalid = Object.assign({}, document, {
      version,
      canvasJson: JSON.stringify({ objects }),
    });
    await expect(preparePersistedEditorDocument(invalid)).rejects.toThrow();
    expect(mocks.writeBlobToAsset).not.toHaveBeenCalled();
  }
});

it('extracts all supported editor raster fields into immutable asset slots', async () => {
  const document = createEditorDocumentFixture();
  document.frame.backgroundImageData = 'data:image/png;base64,Ymc=';
  document.browserFrame = {
    canvasMode: 'resize',
    contentMode: 'push-down',
    faviconDataUrl: 'data:image/png;base64,aWNvbg==',
    title: 'Page',
    url: 'https://example.test',
  };
  document.canvasJson = JSON.stringify({
    objects: [
      { type: 'image', src: 'data:image/png;base64,aW1hZ2U=' },
      { sniptaleBlurSourceData: 'data:image/png;base64,Ymx1cg==', type: 'rect' },
    ],
    version: '7.2.0',
  });

  const prepared = await preparePersistedEditorDocument(document);

  expect(prepared.objects).toHaveLength(5);
  expect(prepared.document.assets.map((asset) => asset.role)).toEqual([
    'source-image',
    'frame-background',
    'browser-favicon',
    'canvas:$.objects[0].src',
    'canvas:$.objects[1].sniptaleBlurSourceData',
  ]);
  expect(JSON.stringify(prepared.document)).not.toMatch(/data:|blob:|base64/i);
  expect(parsePersistedEditorDocument(prepared.document)).toEqual(prepared.document);
});

it('hydrates the source into a stable URL without a temporary object URL', async () => {
  const prepared = await preparePersistedEditorDocument(createEditorDocumentFixture());
  mocks.readAssetFile.mockResolvedValue(new File(['source'], 'source', { type: 'image/png' }));
  const createObjectUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:source');
  const revokeObjectUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

  const hydrated = await hydratePersistedEditorDocument({
    document: prepared.document,
    refs: prepared.objects.map(({ ref }) => ref),
  });

  expect(hydrated.document.sourceImageData).toBe('data:image/png;base64,c291cmNl');
  hydrated.release();
  hydrated.release();
  expect(createObjectUrl).not.toHaveBeenCalled();
  expect(revokeObjectUrl).not.toHaveBeenCalled();
});

it.each(['auto', 'original'] as const)(
  'restores the %s header scale from storage',
  async (mode) => {
    const document = createEditorDocumentFixture();
    document.browserFrame = {
      canvasMode: 'resize',
      contentMode: 'push-down',
      scaleMode: mode,
      title: 'Page',
      url: 'https://example.test',
    };
    const prepared = await preparePersistedEditorDocument(document);
    const persisted = parsePersistedEditorDocument(JSON.parse(JSON.stringify(prepared.document)))!;
    expect(persisted.browserFrame?.scaleMode).toBe(mode);

    mocks.readAssetFile.mockResolvedValue(new File(['source'], 'source', { type: 'image/png' }));
    const hydrated = await hydratePersistedEditorDocument({
      document: persisted,
      refs: prepared.refs,
    });
    expect(hydrated.document.browserFrame?.scaleMode).toBe(mode);
    hydrated.release();
  }
);

it('reuses hydrated immutable assets without staging their OPFS files again', async () => {
  const prepared = await preparePersistedEditorDocument(createEditorDocumentFixture());
  mocks.readAssetFile.mockResolvedValue(new File(['source'], 'source', { type: 'image/png' }));
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:hydrated-source');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  const hydrated = await hydratePersistedEditorDocument({
    document: prepared.document,
    refs: prepared.refs,
  });
  mocks.writeBlobToAsset.mockClear();

  const next = await preparePersistedEditorDocument(hydrated.document, {
    reusableAssetsByRuntimeUrl: hydrated.assetsByRuntimeUrl,
  });

  expect(mocks.writeBlobToAsset).not.toHaveBeenCalled();
  expect(next.objects).toEqual([]);
  expect(next.refs).toEqual(prepared.refs);
  expect(next.document.sourceImage).toEqual(prepared.document.sourceImage);
  hydrated.release();
});

it('hydrates a shared immutable asset once and clears every runtime capability on release', async () => {
  const prepared = await preparePersistedEditorDocument(createEditorDocumentFixture());
  const sourceRef = prepared.refs[0]!;
  const sharedDocument = {
    ...prepared.document,
    assets: [
      { assetId: sourceRef.assetId, role: 'source-image' },
      { assetId: sourceRef.assetId, role: 'canvas:$.objects[0].src' },
    ],
    canvasJson: JSON.stringify({
      objects: [{ src: `sniptale-asset:${sourceRef.assetId}`, type: 'image' }],
    }),
  };
  mocks.readAssetFile.mockResolvedValue(new File(['shared'], 'shared', { type: 'image/png' }));
  const createObjectUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:shared');
  const revokeObjectUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

  const hydrated = await hydratePersistedEditorDocument({
    document: sharedDocument,
    refs: [sourceRef],
  });

  expect(createObjectUrl).not.toHaveBeenCalled();
  expect(hydrated.document.sourceImageData).toBe('data:image/png;base64,c2hhcmVk');
  expect(hydrated.document.canvasJson).toContain(hydrated.document.sourceImageData);
  expect(hydrated.assetsByRuntimeUrl.size).toBe(1);
  hydrated.release();
  hydrated.release();
  expect(revokeObjectUrl).not.toHaveBeenCalled();
  expect(hydrated.assetsByRuntimeUrl.size).toBe(0);
});

it('keeps the source image in an undo snapshot loadable after runtime asset release', async () => {
  const prepared = await preparePersistedEditorDocument(createEditorDocumentFixture());
  const sourceRef = prepared.refs[0]!;
  const document = {
    ...prepared.document,
    assets: [
      { assetId: sourceRef.assetId, role: 'source-image' },
      { assetId: sourceRef.assetId, role: 'canvas:$.objects[0].src' },
    ],
    canvasJson: JSON.stringify({
      objects: [{ src: `sniptale-asset:${sourceRef.assetId}`, type: 'image' }],
    }),
  };
  mocks.readAssetFile.mockResolvedValue(new File(['source'], 'source', { type: 'image/png' }));
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  const hydrated = await hydratePersistedEditorDocument({ document, refs: [sourceRef] });
  const undoSnapshot = JSON.parse(JSON.stringify(hydrated.document)) as typeof hydrated.document;

  hydrated.release();

  expect(undoSnapshot.sourceImageData).toMatch(/^data:image\/png;base64,/);
  expect(JSON.parse(undoSnapshot.canvasJson).objects[0].src).toBe(undoSnapshot.sourceImageData);
  expect(revoke).not.toHaveBeenCalledWith(undoSnapshot.sourceImageData);
});

it('reuses unchanged slots while staging changed runtime binaries', async () => {
  const prepared = await preparePersistedEditorDocument(createEditorDocumentFixture());
  mocks.readAssetFile.mockResolvedValue(new File(['source'], 'source', { type: 'image/png' }));
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:hydrated-source');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  const hydrated = await hydratePersistedEditorDocument({
    document: prepared.document,
    refs: prepared.refs,
  });
  const changed = {
    ...hydrated.document,
    frame: {
      ...hydrated.document.frame,
      backgroundImageData: 'data:image/png;base64,Y2hhbmdlZA==',
    },
  };
  mocks.writeBlobToAsset.mockClear();

  const next = await preparePersistedEditorDocument(changed, {
    reusableAssetsByRuntimeUrl: hydrated.assetsByRuntimeUrl,
  });

  expect(mocks.writeBlobToAsset).toHaveBeenCalledOnce();
  expect(next.objects).toHaveLength(1);
  expect(next.refs).toHaveLength(2);
  expect(next.document.sourceImage).toEqual(prepared.document.sourceImage);
  expect(next.document.frame.backgroundImage).toEqual({ assetId: 'asset-2' });
  hydrated.release();
});

it('rejects embedded, remote, undeclared, and duplicate-role persisted asset metadata', async () => {
  const prepared = await preparePersistedEditorDocument(createEditorDocumentFixture());
  expect(
    parsePersistedEditorDocument({
      ...prepared.document,
      canvasJson: JSON.stringify({ objects: [{ src: 'https://attacker.test/pixel.png' }] }),
    })
  ).toBeNull();
  expect(
    parsePersistedEditorDocument({
      ...prepared.document,
      sourceName: 'data:image/png;base64,AA==',
    })
  ).toBeNull();
  expect(
    parsePersistedEditorDocument({
      ...prepared.document,
      assets: [...prepared.document.assets, { ...prepared.document.assets[0]! }],
    })
  ).toBeNull();
});

it('keeps persisted metadata bounded for a realistic editor document above 10 MiB', async () => {
  const document = createEditorDocumentFixture();
  document.sourceImageData = `data:image/png;base64,${'A'.repeat(15 * 1024 * 1024)}`;

  expect(new TextEncoder().encode(JSON.stringify(document)).byteLength).toBeGreaterThan(
    10 * 1024 * 1024
  );

  const prepared = await preparePersistedEditorDocument(document);
  const persistedBytes = new TextEncoder().encode(JSON.stringify(prepared.document)).byteLength;

  expect(prepared.objects[0]?.ref.size).toBeGreaterThan(10 * 1024 * 1024);
  expect(persistedBytes).toBeLessThan(16 * 1024);
  expect(JSON.stringify(prepared.document)).not.toMatch(/data:|blob:|base64/i);
});

it('discards every staged object when a later editor asset write fails', async () => {
  const document = createEditorDocumentFixture();
  document.frame.backgroundImageData = 'data:image/png;base64,Ymc=';
  const failure = new Error('quota exhausted');
  mocks.writeBlobToAsset
    .mockImplementationOnce(async (blob: Blob) => ({
      ref: {
        assetId: 'staged-source',
        createdAt: 1,
        location: { kind: 'opfs', objectKey: 'objects/staged-source' },
        mimeType: blob.type,
        sha256: null,
        size: blob.size,
      },
    }))
    .mockRejectedValueOnce(failure);

  await expect(preparePersistedEditorDocument(document)).rejects.toBe(failure);
  expect(mocks.discardPreparedAsset).toHaveBeenCalledOnce();
  expect(mocks.discardPreparedAsset).toHaveBeenCalledWith('staged-source');
});

it('hydrates every optional asset slot and nested canvas reference', async () => {
  const document = createEditorDocumentFixture();
  document.frame.backgroundImageData = 'data:image/png;base64,Ymc=';
  document.browserFrame = {
    canvasMode: 'resize',
    contentMode: 'push-down',
    faviconDataUrl: 'data:image/png;base64,aWNvbg==',
    title: 'Page',
    url: 'https://example.test',
  };
  document.canvasJson = JSON.stringify({
    objects: [{ src: 'data:image/png;base64,aW1hZ2U=' }],
  });
  const prepared = await preparePersistedEditorDocument(document);
  mocks.readAssetFile.mockImplementation(
    async (_ref, role: string) => new File([role], role, { type: 'image/png' })
  );
  const createObjectUrl = vi
    .spyOn(URL, 'createObjectURL')
    .mockImplementation((file) => `blob:${(file as File).name}`);
  const revokeObjectUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

  const hydrated = await hydratePersistedEditorDocument({
    document: prepared.document,
    refs: prepared.objects.map(({ ref }) => ref),
  });

  expect(hydrated.document.frame.backgroundImageData).toMatch(/^data:image\/png;base64,/);
  expect(hydrated.document.browserFrame?.faviconDataUrl).toMatch(/^data:image\/png;base64,/);
  expect(JSON.parse(hydrated.document.canvasJson).objects[0].src).toMatch(
    /^data:image\/png;base64,/
  );
  hydrated.release();
  expect(createObjectUrl).not.toHaveBeenCalled();
  expect(revokeObjectUrl).not.toHaveBeenCalled();
});

it('rejects a missing ref after reading another asset without creating object URLs', async () => {
  const document = createEditorDocumentFixture();
  document.frame.backgroundImageData = 'data:image/png;base64,Ymc=';
  document.browserFrame = {
    canvasMode: 'resize',
    contentMode: 'push-down',
    faviconDataUrl: 'data:image/png;base64,aWNvbg==',
    title: 'Page',
    url: 'https://example.test',
  };
  const prepared = await preparePersistedEditorDocument(document);
  mocks.readAssetFile.mockResolvedValue(new File(['source'], 'source', { type: 'image/png' }));
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:background');
  const revokeObjectUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

  await expect(
    hydratePersistedEditorDocument({
      document: prepared.document,
      refs: prepared.objects.slice(0, 2).map(({ ref }) => ref),
    })
  ).rejects.toThrow('Editor document asset ref is missing');
  expect(revokeObjectUrl).not.toHaveBeenCalled();
});

it('materializes file-backed slots for the retiring legacy transfer boundary', async () => {
  const document = createEditorDocumentFixture();
  document.frame.backgroundImageData = 'data:image/png;base64,Ymc=';
  document.browserFrame = {
    canvasMode: 'resize',
    contentMode: 'push-down',
    faviconDataUrl: 'data:image/png;base64,aWNvbg==',
    title: 'Page',
    url: 'https://example.test',
  };
  document.canvasJson = JSON.stringify({ src: 'data:image/png;base64,aW1hZ2U=' });
  const prepared = await preparePersistedEditorDocument(document);
  mocks.readAssetFile.mockResolvedValue(new File(['asset'], 'asset', { type: 'image/png' }));

  const materialized = await materializePersistedEditorDocumentForLegacyTransfer({
    document: prepared.document,
    refs: prepared.objects.map(({ ref }) => ref),
  });

  expect(materialized.sourceImageData).toMatch(/^data:image\/png;base64,/);
  expect(materialized.frame.backgroundImageData).toMatch(/^data:image\/png;base64,/);
  expect(materialized.browserFrame?.faviconDataUrl).toMatch(/^data:image\/png;base64,/);
  expect(materialized.canvasJson).not.toContain('sniptale-asset:');
});

it('reports cleanup failures together with the original preparation error', async () => {
  const document = createEditorDocumentFixture();
  document.frame.backgroundImageData = 'data:image/png;base64,Ymc=';
  mocks.writeBlobToAsset
    .mockImplementationOnce(mocks.writeBlobToAsset.getMockImplementation()!)
    .mockRejectedValueOnce(new Error('write failed'));
  const cleanupFailure = new Error('cleanup failed');
  mocks.discardPreparedAsset.mockRejectedValueOnce(cleanupFailure);

  await expect(preparePersistedEditorDocument(document)).rejects.toMatchObject({
    name: 'AggregateError',
    errors: expect.arrayContaining([cleanupFailure]),
  });
});

it.each(['Схема.png', 'data: diagram', 'blob: sketch'])(
  'preserves caption %s through storage, hydration and legacy transfer',
  async (displayName) => {
    const document = { ...createEditorDocumentFixture(), displayName };
    const prepared = await preparePersistedEditorDocument(document);
    const parsed = parsePersistedEditorDocument(prepared.document)!;
    expect(parsed).not.toBeNull();
    expect(parsed.displayName).toBe(document.displayName);
    mocks.readAssetFile.mockResolvedValue(new File(['source'], 'source', { type: 'image/png' }));
    const args = { document: parsed, refs: prepared.refs };
    const hydrated = await hydratePersistedEditorDocument(args);
    const transferred = await materializePersistedEditorDocumentForLegacyTransfer(args);
    for (const result of [hydrated.document, transferred]) {
      expect(result.displayName).toBe(document.displayName);
      expect(result.sourceName).toBe(document.sourceName);
    }
    hydrated.release();
  }
);

it.each([undefined, 'Displayed caption'])(
  'preserves image metadata across codec boundaries with caption %s',
  async (displayName) => {
    const document = createEditorDocumentFixture();
    if (displayName !== undefined) document.displayName = displayName;
    else delete document.displayName;
    Object.assign(document, {
      sourceName: 'source.png',
      sourceWidth: 1200,
      sourceHeight: 800,
      canvasWidth: 900,
      canvasHeight: 600,
      sourceLeft: 12,
      sourceTop: 24,
      sourceDisplayWidth: 450,
      sourceDisplayHeight: 300,
    });
    const metadata = {
      sourceName: document.sourceName,
      sourceWidth: 1200,
      sourceHeight: 800,
      canvasWidth: 900,
      canvasHeight: 600,
      sourceLeft: 12,
      sourceTop: 24,
      sourceDisplayWidth: 450,
      sourceDisplayHeight: 300,
    };
    const prepared = await preparePersistedEditorDocument(document);
    mocks.readAssetFile.mockResolvedValue(new File(['source'], 'source', { type: 'image/png' }));
    const hydrated = await hydratePersistedEditorDocument({
      document: prepared.document,
      refs: prepared.refs,
    });
    const legacy = await materializePersistedEditorDocumentForLegacyTransfer({
      document: prepared.document,
      refs: prepared.refs,
    });
    for (const result of [prepared.document, hydrated.document, legacy]) {
      expect(result).toMatchObject(metadata);
      expect(Object.hasOwn(result, 'displayName')).toBe(displayName !== undefined);
      expect(result.displayName).toBe(displayName);
    }
    expect(prepared.document.version).toBe(3);
    expect(hydrated.document.version).toBe(2);
    expect(legacy.version).toBe(2);
    hydrated.release();
  }
);

it('roundtrips an advanced gradient background through raster assets and legacy document transfer', async () => {
  const document = createEditorDocumentFixture();
  const backgroundGradient = {
    type: 'linear' as const,
    angle: 61,
    interpolation: 'oklab' as const,
    repeat: { enabled: true, span: 0.25 },
    stops: [
      { id: 'a', color: '#ff000080', position: 0, midpoint: 0.2 },
      { id: 'b', color: '#0000ffff', position: 1, midpoint: 0.5 },
    ],
  };
  document.frame.backgroundGradient = backgroundGradient;
  document.frame.backgroundMode = 'gradient';
  // FabricImage is the established resource slot for generated background rasters.
  document.canvasJson = JSON.stringify({
    version: '7.2.0',
    objects: [
      {
        type: 'image',
        src: 'data:image/png;base64,YmFja2dyb3VuZA==',
        sniptaleRole: 'background',
        sniptaleType: 'background',
        sniptaleBackgroundGradient: backgroundGradient,
      },
    ],
  });
  const prepared = await preparePersistedEditorDocument(document);
  expect(prepared.document.frame.backgroundGradient).toEqual(backgroundGradient);
  expect(prepared.document.assets.map((asset) => asset.role)).toEqual([
    'source-image',
    'canvas:$.objects[0].src',
  ]);
  expect(JSON.stringify(prepared.document)).not.toMatch(/data:|blob:|base64/i);
  expect(parsePersistedEditorDocument(prepared.document)?.frame.backgroundGradient).toEqual(
    backgroundGradient
  );
  mocks.readAssetFile.mockResolvedValue(new File(['raster'], 'raster.png', { type: 'image/png' }));
  const restored = await materializePersistedEditorDocumentForLegacyTransfer({
    document: prepared.document,
    refs: prepared.refs,
  });
  expect(restored.frame.backgroundGradient).toEqual(backgroundGradient);
  expect(restored.canvasJson).toContain('data:image/png;base64,');
  expect(restored.canvasJson).toContain('sniptaleBackgroundGradient');
});

it('writes a repeated runtime source once while preserving all document roles', async () => {
  const document = createEditorDocumentFixture();
  document.frame.backgroundImageData = document.sourceImageData;
  document.canvasJson = JSON.stringify({
    objects: [{ type: 'image', src: document.sourceImageData }],
  });
  const prepared = await preparePersistedEditorDocument(document);
  expect(mocks.writeBlobToAsset).toHaveBeenCalledTimes(1);
  expect(prepared.objects).toHaveLength(1);
  expect(prepared.refs).toHaveLength(1);
  expect(prepared.document.assets.map((asset) => asset.role)).toEqual([
    'source-image',
    'frame-background',
    'canvas:$.objects[0].src',
  ]);
  expect(new Set(prepared.document.assets.map((asset) => asset.assetId)).size).toBe(1);
  expect(parsePersistedEditorDocument(prepared.document)).toEqual(prepared.document);
});

it('discards a shared staged source once after a later slot fails and permits retry', async () => {
  const document = createEditorDocumentFixture();
  document.frame.backgroundImageData = document.sourceImageData;
  document.canvasJson = JSON.stringify({
    objects: [{ type: 'image', src: 'data:image/png;base64,b3RoZXI=' }],
  });
  const write = mocks.writeBlobToAsset.getMockImplementation()!;
  const failure = new Error('quota exhausted');
  mocks.writeBlobToAsset.mockImplementationOnce(write).mockRejectedValueOnce(failure);
  await expect(preparePersistedEditorDocument(document)).rejects.toBe(failure);
  expect(mocks.discardPreparedAsset).toHaveBeenCalledExactlyOnceWith('asset-1');
  const retried = await preparePersistedEditorDocument(document);
  expect(retried.objects).toHaveLength(2);
  expect(retried.document.sourceImage.assetId).toBe(
    retried.document.frame.backgroundImage!.assetId
  );
  expect(retried.refs.every((ref) => ref.assetId !== 'asset-1')).toBe(true);
});

it('externalizes Simplify source and result and restores both for document transfer', async () => {
  const document = createEditorDocumentFixture();
  document.canvasJson = JSON.stringify({
    objects: [
      {
        type: 'image',
        src: 'data:image/png;base64,cmVzdWx0',
        sniptaleSimplifySourceData: 'data:image/png;base64,c291cmNl',
      },
    ],
  });
  const prepared = await preparePersistedEditorDocument(document);
  expect(prepared.document.assets.map((asset) => asset.role)).toContain(
    'canvas:$.objects[0].sniptaleSimplifySourceData'
  );
  expect(prepared.document.canvasJson).not.toContain('data:');
  expect(parsePersistedEditorDocument(prepared.document)).toEqual(prepared.document);
  mocks.readAssetFile.mockImplementation(
    async (_ref, role: string) =>
      new File([role.endsWith('.src') ? 'result' : 'source'], 'raster', { type: 'image/png' })
  );
  const materialized = await materializePersistedEditorDocumentForLegacyTransfer({
    document: prepared.document,
    refs: prepared.refs,
  });
  expect(JSON.parse(materialized.canvasJson).objects[0]).toMatchObject({
    src: 'data:image/png;base64,cmVzdWx0',
    sniptaleSimplifySourceData: 'data:image/png;base64,c291cmNl',
  });
});

it.each([800, 0, -20])(
  'preserves composition extents %s through asset persistence, hydration and portable transfer',
  async (extent) => {
    const base = { sourceWidth: 800, sourceHeight: 600, canvasWidth: extent, canvasHeight: extent };
    const document = { ...createEditorDocumentFixture(), compositionBase: base };
    const prepared = await preparePersistedEditorDocument(document);
    expect(prepared.document.compositionBase).toEqual(base);
    const parsed = parsePersistedEditorDocument(prepared.document)!;
    expect(parsed.compositionBase).toEqual(base);
    mocks.readAssetFile.mockResolvedValue(new File(['source'], 'source', { type: 'image/png' }));
    const hydrated = await hydratePersistedEditorDocument({
      document: parsed,
      refs: prepared.refs,
    });
    try {
      expect(hydrated.document.compositionBase).toEqual(base);
    } finally {
      hydrated.release();
    }
    const transferred = await materializePersistedEditorDocumentForLegacyTransfer({
      document: parsed,
      refs: prepared.refs,
    });
    expect(transferred.compositionBase).toEqual(base);
  }
);

function retainedDocument() {
  return {
    ...createEditorDocumentFixture(),
    version: 3 as const,
    sourceImageData: 'data:image/png;base64,c291cmNl',
    canvasJson: JSON.stringify({
      objects: [
        {
          type: 'image',
          src: 'data:image/png;base64,cHJldmlldw==',
          sniptaleRasterOriginalData: 'data:image/png;base64,b3JpZ2luYWw=',
          sniptaleRasterColorData: 'data:image/png;base64,Y29sb3I=',
          sniptaleRasterVisibilityData: 'data:image/png;base64,dmlzaWJpbGl0eQ==',
          sniptaleRasterKeyData: 'data:image/png;base64,a2V5',
          sniptaleRasterState: {
            version: 1,
            width: 8,
            height: 6,
            crop: { x: 2, y: 1, width: 4, height: 3 },
          },
          cropX: 2,
          cropY: 1,
          width: 4,
          height: 3,
        },
      ],
    }),
  };
}

it('roundtrips all retained bytes and source crop through stored 4, hydration and transfer', async () => {
  const document = retainedDocument();
  const blobs = new Map<string, Blob>();
  const write = mocks.writeBlobToAsset.getMockImplementation()!;
  mocks.writeBlobToAsset.mockImplementation(async (blob: Blob) => {
    const object = await write(blob);
    blobs.set(object.ref.assetId, blob);
    return object;
  });
  mocks.readAssetFile.mockImplementation(async (ref) => blobs.get(ref.assetId));
  const prepared = await preparePersistedEditorDocument(document);
  expect(prepared.document.version).toBe(4);
  expect(prepared.objects).toHaveLength(6);
  expect(prepared.document.assets.map(({ role }) => role)).toEqual([
    'source-image',
    'canvas:$.objects[0].src',
    'canvas:$.objects[0].sniptaleRasterOriginalData',
    'canvas:$.objects[0].sniptaleRasterColorData',
    'canvas:$.objects[0].sniptaleRasterVisibilityData',
    'canvas:$.objects[0].sniptaleRasterKeyData',
  ]);
  expect(JSON.stringify(prepared.document)).not.toMatch(/data:|blob:/);
  expect(parsePersistedEditorDocument(prepared.document)).toEqual(prepared.document);
  const hydrated = await hydratePersistedEditorDocument({
    document: prepared.document,
    refs: prepared.refs,
  });
  expect(hydrated.document.version).toBe(3);
  expect(JSON.parse(hydrated.document.canvasJson)).toEqual(JSON.parse(document.canvasJson));
  const transferred = await materializePersistedEditorDocumentForLegacyTransfer({
    document: prepared.document,
    refs: prepared.refs,
  });
  expect(transferred.version).toBe(3);
  expect(JSON.parse(transferred.canvasJson)).toEqual(JSON.parse(document.canvasJson));
  mocks.writeBlobToAsset.mockClear();
  const reused = await preparePersistedEditorDocument(hydrated.document, {
    reusableAssetsByRuntimeUrl: hydrated.assetsByRuntimeUrl,
  });
  expect(reused.objects).toEqual([]);
  expect(reused.refs).toEqual(prepared.refs);
  expect(mocks.writeBlobToAsset).not.toHaveBeenCalled();
  hydrated.release();
});

it.each(['partial', 'legacy', 'remote', 'mask'])(
  'refuses %s retained metadata before staging',
  async (kind) => {
    const document = retainedDocument();
    const canvas = JSON.parse(document.canvasJson);
    if (kind === 'partial') delete canvas.objects[0].sniptaleRasterState;
    if (kind === 'remote')
      canvas.objects[0].sniptaleRasterOriginalData = 'https://example.test/original.png';
    if (kind === 'mask') canvas.objects[0].sniptaleRasterKeyData = 'data:image/jpeg;base64,a2V5';
    const candidate = {
      ...document,
      version: kind === 'legacy' ? (2 as const) : (3 as const),
      canvasJson: JSON.stringify(canvas),
    };
    await expect(preparePersistedEditorDocument(candidate)).rejects.toThrow('raster metadata');
    expect(mocks.writeBlobToAsset).not.toHaveBeenCalled();
  }
);

it('cleans only newly staged retained slots after a late failure and retries the complete closure', async () => {
  const original = await preparePersistedEditorDocument({
    ...createEditorDocumentFixture(),
    sourceImageData: 'data:image/png;base64,c291cmNl',
  });
  const reusable = original.runtimeAssetsByUrl;
  const document = retainedDocument();
  const write = mocks.writeBlobToAsset.getMockImplementation()!;
  let writes = 0;
  mocks.writeBlobToAsset.mockImplementation(async (blob: Blob) => {
    if (++writes === 5) throw new Error('key write refused');
    return write(blob);
  });
  await expect(
    preparePersistedEditorDocument(document, { reusableAssetsByRuntimeUrl: reusable })
  ).rejects.toThrow('key write refused');
  expect(mocks.discardPreparedAsset.mock.calls.flat()).toEqual([
    'asset-2',
    'asset-3',
    'asset-4',
    'asset-5',
  ]);
  expect(mocks.discardPreparedAsset).not.toHaveBeenCalledWith(
    original.document.sourceImage.assetId
  );
  mocks.writeBlobToAsset.mockImplementation(write);
  const retried = await preparePersistedEditorDocument(document, {
    reusableAssetsByRuntimeUrl: reusable,
  });
  expect(retried.refs).toHaveLength(6);
  expect(parsePersistedEditorDocument(retried.document)).toEqual(retried.document);
});
