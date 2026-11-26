import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import { expect, it, vi } from 'vitest';
import { createSourceImageFilter } from '../../features/image-filters/contract';
import {
  computeQuickEditSceneLayout,
  computeQuickEditSceneSize,
} from '../../features/video/review/advanced/scene';
import {
  createQuickEditSourceStyle,
  projectQuickEditSourceStyles,
} from '../../features/video/review/advanced/source-style';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { anchorReviewVisualSource } from '../../features/video/review/visual-anchor';
import type { PreviewScene } from './preview-scene';
import * as windowHeader from './window-header';
import {
  hasLocalStyleOnVideoTransitionSides,
  hasReviewPreviewSourceFilters,
  resolveReviewPreviewAppearance,
  resolveReviewPreviewBackgroundImage,
  resolveReviewPreviewHeaderImage,
  resolveReviewPreviewSceneAtTime,
  reviewPreviewHeaderKeyForAppearance,
} from './preview-source-style';

const dimensions = {
  canonical: { width: 1280, height: 720 },
  backing: { width: 640, height: 360 },
};

function baseScene(): PreviewScene {
  return {
    source: { width: 1280, height: 720 },
    background: {
      enabled: true,
      type: 'image',
      assetId: 'asset:base',
      imageFit: 'cover',
      layout: { padding: 24, cornerRadius: 12 },
    },
    windowHeader: { ...DEFAULT_WINDOW_HEADER, style: 'macos', title: 'Base' },
    zoomRegions: [],
    comments: [],
    keys: [],
    clicks: [],
  };
}

function styledScene(): PreviewScene {
  const base = baseScene();
  const segments = buildReviewTimeMap(10, []);
  const style = createQuickEditSourceStyle({
    id: 'style-1',
    placement: { start: 2, end: 5, visualAnchor: anchorReviewVisualSource({ start: 2, end: 5 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'image',
        assetId: 'asset:style',
        imageFit: 'contain',
        layout: { padding: 80, cornerRadius: 24 },
      },
      sourceFilters: {
        version: 1,
        filters: [createSourceImageFilter('blur', 'style-blur')],
      },
    },
  })!;
  return {
    ...base,
    sourceStyles: projectQuickEditSourceStyles([style], segments),
  };
}

it('preserves exact scene identity and borrowed fallback bitmaps when no source styles exist', () => {
  const plain: PreviewScene = {
    source: { width: 1280, height: 720 },
    background: { enabled: false },
    zoomRegions: [],
    comments: [],
    keys: [],
    clicks: [],
  };
  const borrowedImage = { width: 320, height: 180 } as ImageBitmap;
  const borrowedHeader = { width: 320, height: 24 } as ImageBitmap;

  expect(resolveReviewPreviewSceneAtTime(plain, 1.5)).toBe(plain);
  expect(resolveReviewPreviewBackgroundImage(plain, plain, undefined, borrowedImage)).toBe(
    borrowedImage
  );
  expect(resolveReviewPreviewHeaderImage(plain, plain, dimensions, undefined, borrowedHeader)).toBe(
    borrowedHeader
  );
  expect(hasReviewPreviewSourceFilters(plain)).toBe(false);
});

it('resolves half-open style intervals with stable cached scene views and exact boundary fallback', () => {
  const scene = styledScene();

  const before = resolveReviewPreviewSceneAtTime(scene, 1.999);
  const atStart = resolveReviewPreviewSceneAtTime(scene, 2);
  const inside = resolveReviewPreviewSceneAtTime(scene, 3.5);
  const atEnd = resolveReviewPreviewSceneAtTime(scene, 5);

  expect(before.background).toBe(scene.background);
  expect(before.windowHeader).toBe(scene.windowHeader);
  expect(before.sourceFilters).toBeUndefined();

  expect(atStart.background).toMatchObject({ type: 'image', assetId: 'asset:style' });
  expect(atStart.windowHeader).toBeUndefined();
  expect(atStart.sourceFilters?.filters).toHaveLength(1);
  expect(inside).toBe(atStart);

  expect(atEnd).toBe(before);
  expect(atEnd.background).toBe(scene.background);
  expect(hasReviewPreviewSourceFilters(scene)).toBe(true);
});

it('isolates base and style background/header bitmaps without leaking across intervals', () => {
  const scene = styledScene();
  const baseImage = { width: 640, height: 360 } as ImageBitmap;
  const styleImage = { width: 320, height: 180 } as ImageBitmap;
  const baseHeader = { width: 640, height: 28 } as ImageBitmap;
  const baseHeaderKey = reviewPreviewHeaderKeyForAppearance(scene, scene, dimensions)!;
  const resources = {
    backgrounds: new Map<string, ImageBitmap>([
      ['asset:base', baseImage],
      ['asset:style', styleImage],
    ]),
    headers: new Map<string, ImageBitmap>([[baseHeaderKey, baseHeader]]),
  };

  const baseAppearance = resolveReviewPreviewAppearance(scene, 1);
  const styleAppearance = resolveReviewPreviewAppearance(scene, 2.5);

  expect(resolveReviewPreviewBackgroundImage(baseAppearance, scene, resources, baseImage)).toBe(
    baseImage
  );
  expect(resolveReviewPreviewBackgroundImage(styleAppearance, scene, resources, baseImage)).toBe(
    styleImage
  );
  // Missing style asset must not fall back to the base image bitmap.
  expect(
    resolveReviewPreviewBackgroundImage(
      styleAppearance,
      scene,
      { backgrounds: new Map([['asset:base', baseImage]]), headers: new Map() },
      baseImage
    )
  ).toBeNull();

  expect(
    resolveReviewPreviewHeaderImage(scene, baseAppearance, dimensions, resources, baseHeader)
  ).toBe(baseHeader);
  // Style slice disables windowHeader, so base header must never leak into it.
  expect(
    resolveReviewPreviewHeaderImage(scene, styleAppearance, dimensions, resources, baseHeader)
  ).toBeNull();
});

it('keeps canonical scene sizing fixed to base while local window geometry follows resolved style', () => {
  const scene = styledScene();
  const baseSize = computeQuickEditSceneSize({
    source: scene.source,
    background: scene.background,
    windowHeader: scene.windowHeader,
  });
  const baseLayout = computeQuickEditSceneLayout({
    source: scene.source,
    output: baseSize,
    background: scene.background,
    windowHeader: scene.windowHeader,
    camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
  });
  const styled = resolveReviewPreviewSceneAtTime(scene, 3);
  const styledLayout = computeQuickEditSceneLayout({
    source: styled.source,
    output: baseSize,
    background: styled.background,
    windowHeader: styled.windowHeader,
    camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
  });

  // Base sizing owns the output dimensions, while the styled interval's heavier padding shrinks the inner video rect.
  expect(styledLayout.videoRect.width).toBeLessThan(baseLayout.videoRect.width);
  expect(styledLayout.windowRect.y).toBe(styledLayout.videoRect.y);
  expect(baseLayout.windowRect.y).toBeLessThan(baseLayout.videoRect.y);
});

it('caches header keys across styled ticks and invalidates on dimension or scene changes', () => {
  const base = baseScene();
  const segments = buildReviewTimeMap(10, []);
  const styleWithHeader = createQuickEditSourceStyle({
    id: 'style-header',
    placement: { start: 2, end: 5, visualAnchor: anchorReviewVisualSource({ start: 2, end: 5 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'solid',
        color: '#223344ff',
        layout: { padding: 80, cornerRadius: 24 },
      },
      windowHeader: { ...DEFAULT_WINDOW_HEADER, style: 'macos', title: 'Styled' },
    },
  })!;
  const scene: PreviewScene = {
    ...base,
    sourceStyles: projectQuickEditSourceStyles([styleWithHeader], segments),
  };
  const baseHeader = { width: 640, height: 28 } as ImageBitmap;
  const styledHeader = { width: 520, height: 24 } as ImageBitmap;
  const urlSpy = vi.spyOn(windowHeader, 'reviewWindowHeaderUrl');
  const backingSpy = vi.spyOn(windowHeader, 'reviewWindowRasterBacking');
  try {
    const baseKey = reviewPreviewHeaderKeyForAppearance(scene, scene, dimensions)!;
    const styleAppearance = resolveReviewPreviewAppearance(scene, 3);
    const styleKey = reviewPreviewHeaderKeyForAppearance(scene, styleAppearance, dimensions)!;
    expect(styleKey).not.toBe(baseKey);
    expect(urlSpy).toHaveBeenCalledTimes(2);
    expect(backingSpy).toHaveBeenCalledTimes(2);

    const resources = {
      backgrounds: new Map<string, ImageBitmap>(),
      headers: new Map<string, ImageBitmap>([
        [baseKey, baseHeader],
        [styleKey, styledHeader],
      ]),
    };

    // Repeated frame ticks across both resolved appearances and resolved scene views reuse cached keys in O(1).
    for (const time of [0.5, 1.0, 1.5, 5.0, 6.0]) {
      const appearance = resolveReviewPreviewAppearance(scene, time);
      const resolved = resolveReviewPreviewSceneAtTime(scene, time);
      expect(
        resolveReviewPreviewHeaderImage(scene, appearance, dimensions, resources, baseHeader)
      ).toBe(baseHeader);
      expect(
        resolveReviewPreviewHeaderImage(scene, resolved, dimensions, resources, baseHeader)
      ).toBe(baseHeader);
      expect(reviewPreviewHeaderKeyForAppearance(scene, appearance, dimensions)).toBe(baseKey);
    }
    for (const time of [2.0, 2.5, 3.0, 4.0, 4.9]) {
      const appearance = resolveReviewPreviewAppearance(scene, time);
      const resolved = resolveReviewPreviewSceneAtTime(scene, time);
      expect(
        resolveReviewPreviewHeaderImage(scene, appearance, dimensions, resources, baseHeader)
      ).toBe(styledHeader);
      expect(
        resolveReviewPreviewHeaderImage(scene, resolved, dimensions, resources, baseHeader)
      ).toBe(styledHeader);
      expect(reviewPreviewHeaderKeyForAppearance(scene, appearance, dimensions)).toBe(styleKey);
    }
    expect(urlSpy).toHaveBeenCalledTimes(2);
    expect(backingSpy).toHaveBeenCalledTimes(2);

    // Changing output backing dimensions invalidates the cached key once, then caches repeats.
    const resized = { canonical: dimensions.canonical, backing: { width: 960, height: 540 } };
    const resizedStyleKey = reviewPreviewHeaderKeyForAppearance(scene, styleAppearance, resized)!;
    expect(resizedStyleKey).not.toBe(styleKey);
    expect(urlSpy).toHaveBeenCalledTimes(3);
    expect(backingSpy).toHaveBeenCalledTimes(3);
    expect(reviewPreviewHeaderKeyForAppearance(scene, styleAppearance, resized)).toBe(
      resizedStyleKey
    );
    expect(urlSpy).toHaveBeenCalledTimes(3);
    expect(backingSpy).toHaveBeenCalledTimes(3);

    // Distinct base scene instances isolate their cache entries.
    const otherScene: PreviewScene = { ...scene };
    expect(reviewPreviewHeaderKeyForAppearance(otherScene, styleAppearance, dimensions)).toBe(
      styleKey
    );
    expect(urlSpy).toHaveBeenCalledTimes(4);
    expect(backingSpy).toHaveBeenCalledTimes(4);
    expect(reviewPreviewHeaderKeyForAppearance(otherScene, styleAppearance, dimensions)).toBe(
      styleKey
    );
    expect(urlSpy).toHaveBeenCalledTimes(4);
    expect(backingSpy).toHaveBeenCalledTimes(4);

    // Unstyled scenes keep the zero-work fallback path without computing header keys.
    const unstyled = baseScene();
    expect(
      resolveReviewPreviewHeaderImage(unstyled, unstyled, dimensions, undefined, baseHeader)
    ).toBe(baseHeader);
    expect(urlSpy).toHaveBeenCalledTimes(4);
    expect(backingSpy).toHaveBeenCalledTimes(4);
  } finally {
    urlSpy.mockRestore();
    backingSpy.mockRestore();
  }
});

it('detects whether any sampled video-only transition side is covered by an authored local style', () => {
  const unstyled = baseScene();
  const styled = styledScene(); // local style spans [2, 5)

  expect(hasLocalStyleOnVideoTransitionSides(unstyled, [1.8, 2.0])).toBe(false);
  // Distant local style [2, 5) does not cover transition sides at [0.8, 1.0] or [5.0, 5.2].
  expect(hasLocalStyleOnVideoTransitionSides(styled, [0.8, 1.0])).toBe(false);
  expect(hasLocalStyleOnVideoTransitionSides(styled, [5.0, 5.2])).toBe(false);
  // Covering either side enables endpoint-specific pre-filtering.
  expect(hasLocalStyleOnVideoTransitionSides(styled, [1.8, 2.0])).toBe(true);
  expect(hasLocalStyleOnVideoTransitionSides(styled, [4.9, 5.0])).toBe(true);
});

it('does not reuse unvalidated base background bitmap for a local style using same assetId', () => {
  const base = baseScene();
  const segments = buildReviewTimeMap(10, []);
  const sameIdStyle = createQuickEditSourceStyle({
    id: 'style-same-id',
    placement: { start: 2, end: 5, visualAnchor: anchorReviewVisualSource({ start: 2, end: 5 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'image',
        assetId: 'asset:base',
        imageFit: 'cover',
        layout: { padding: 48, cornerRadius: 16 },
      },
    },
  })!;
  const scene: PreviewScene = {
    ...base,
    sourceStyles: projectQuickEditSourceStyles([sameIdStyle], segments),
  };
  const baseImage = { width: 640, height: 360 } as ImageBitmap;
  const validatedStyleImage = { width: 640, height: 360 } as ImageBitmap;
  const emptyResources = { backgrounds: new Map<string, ImageBitmap>(), headers: new Map() };

  const baseAppearance = resolveReviewPreviewAppearance(scene, 1);
  const styleAppearance = resolveReviewPreviewAppearance(scene, 3);
  const styleResolvedScene = resolveReviewPreviewSceneAtTime(scene, 3);

  // Base interval keeps its prepared base bitmap fallback.
  expect(
    resolveReviewPreviewBackgroundImage(baseAppearance, scene, emptyResources, baseImage)
  ).toBe(baseImage);
  // Local style using the same assetId must not fall back to the unvalidated base bitmap.
  expect(
    resolveReviewPreviewBackgroundImage(styleAppearance, scene, emptyResources, baseImage)
  ).toBeNull();
  expect(
    resolveReviewPreviewBackgroundImage(styleResolvedScene, scene, emptyResources, baseImage)
  ).toBeNull();
  // Once validated and loaded into style resources, the local style resolves the validated bitmap.
  const loadedResources = {
    backgrounds: new Map<string, ImageBitmap>([['asset:base', validatedStyleImage]]),
    headers: new Map(),
  };
  expect(
    resolveReviewPreviewBackgroundImage(styleAppearance, scene, loadedResources, baseImage)
  ).toBe(validatedStyleImage);
  expect(
    resolveReviewPreviewBackgroundImage(styleResolvedScene, scene, loadedResources, baseImage)
  ).toBe(validatedStyleImage);
});
