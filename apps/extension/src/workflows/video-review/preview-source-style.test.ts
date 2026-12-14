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
import { createGlTransitionSelection } from '../../features/video/project/transition/gl-catalog';
import {
  reviewPreviewSceneKey,
  sameReviewPreviewSceneKey,
  type PreviewScene,
} from './preview-scene';
import * as windowHeader from './window-header';
import {
  hasLocalStyleOnVideoTransitionSides,
  hasReviewPreviewSourceFilters,
  resolveReviewPreviewAppearance,
  resolveReviewPreviewAppearanceForSlice,
  resolveReviewPreviewBackgroundImage,
  resolveReviewPreviewHeaderImage,
  resolveReviewPreviewSceneAtTime,
  resolveReviewPreviewSceneForSlice,
  resolveReviewPreviewStyleTransitionAtTime,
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

it('detects a custom filter family on either sampled side of a video-only Cut', () => {
  const baseFilters = {
    version: 1 as const,
    filters: [createSourceImageFilter('blur', 'base-blur')],
  };
  const unstyled: PreviewScene = { ...baseScene(), sourceFilters: baseFilters };
  const styled = styledScene(); // legacy v38-shaped local style (no inherit) with custom filters on [2, 5)
  const segments = buildReviewTimeMap(10, []);

  const allInherited = createQuickEditSourceStyle({
    id: 'style-all-inherited',
    placement: { start: 2, end: 5, visualAnchor: anchorReviewVisualSource({ start: 2, end: 5 }) },
    inherit: { background: true, windowHeader: true, sourceFilters: true },
  })!;
  const customBgInheritFilters = createQuickEditSourceStyle({
    id: 'style-custom-bg-inherit-filters',
    placement: { start: 2, end: 5, visualAnchor: anchorReviewVisualSource({ start: 2, end: 5 }) },
    inherit: { sourceFilters: true },
    appearance: {
      background: {
        enabled: true,
        type: 'solid',
        color: '#223344ff',
        layout: { padding: 48, cornerRadius: 16 },
      },
    },
  })!;
  const customOff = createQuickEditSourceStyle({
    id: 'style-custom-off',
    placement: { start: 2, end: 5, visualAnchor: anchorReviewVisualSource({ start: 2, end: 5 }) },
    inherit: { background: true, windowHeader: true },
  })!;
  const legacyV38CustomOff = createQuickEditSourceStyle({
    id: 'style-legacy-v38-off',
    placement: { start: 2, end: 5, visualAnchor: anchorReviewVisualSource({ start: 2, end: 5 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'solid',
        color: '#112233ff',
        layout: { padding: 32, cornerRadius: 12 },
      },
    },
  })!;
  const project = (styles: Parameters<typeof projectQuickEditSourceStyles>[0]): PreviewScene => ({
    ...unstyled,
    sourceStyles: projectQuickEditSourceStyles(styles, segments, {
      background: unstyled.background,
      windowHeader: unstyled.windowHeader,
      sourceFilters: baseFilters,
    }),
  });

  const allInheritedScene = project([allInherited]);
  const customBgInheritFiltersScene = project([customBgInheritFilters]);
  const customOffScene = project([customOff]);
  const legacyV38CustomOffScene = project([legacyV38CustomOff]);

  // Unstyled scene keeps raw join + single base post-filter (including single-side color-fade).
  expect(hasLocalStyleOnVideoTransitionSides(unstyled, [1.8, 2.0])).toBe(false);
  expect(hasLocalStyleOnVideoTransitionSides(unstyled, [2.5])).toBe(false);

  // Distant local custom style [2, 5) does not cover transition sides at [0.8, 1.0] or [5.0, 5.2].
  expect(hasLocalStyleOnVideoTransitionSides(styled, [0.8, 1.0])).toBe(false);
  expect(hasLocalStyleOnVideoTransitionSides(styled, [5.0, 5.2])).toBe(false);

  // Inherited sourceFilters (all-inherited or custom background/header with inherited filters)
  // keeps raw video-only Cut join + global post-filter, including retained color-fade.
  expect(hasLocalStyleOnVideoTransitionSides(allInheritedScene, [1.8, 2.0])).toBe(false);
  expect(hasLocalStyleOnVideoTransitionSides(allInheritedScene, [2.5])).toBe(false);
  expect(hasLocalStyleOnVideoTransitionSides(allInheritedScene, [4.9, 5.0])).toBe(false);
  expect(hasLocalStyleOnVideoTransitionSides(customBgInheritFiltersScene, [1.8, 2.0])).toBe(false);
  expect(hasLocalStyleOnVideoTransitionSides(customBgInheritFiltersScene, [2.5])).toBe(false);
  expect(hasLocalStyleOnVideoTransitionSides(customBgInheritFiltersScene, [4.9, 5.0])).toBe(false);

  // Local custom filters, custom Off (absent sourceFilters), and legacy v38 styles enable per-endpoint behavior.
  expect(hasLocalStyleOnVideoTransitionSides(styled, [1.8, 2.0])).toBe(true);
  expect(hasLocalStyleOnVideoTransitionSides(styled, [2.5])).toBe(true);
  expect(hasLocalStyleOnVideoTransitionSides(styled, [4.9, 5.0])).toBe(true);
  expect(hasLocalStyleOnVideoTransitionSides(customOffScene, [1.8, 2.0])).toBe(true);
  expect(hasLocalStyleOnVideoTransitionSides(customOffScene, [2.5])).toBe(true);
  expect(hasLocalStyleOnVideoTransitionSides(customOffScene, [0.8, 1.0])).toBe(false);
  expect(hasLocalStyleOnVideoTransitionSides(legacyV38CustomOffScene, [1.8, 2.0])).toBe(true);
  expect(hasLocalStyleOnVideoTransitionSides(legacyV38CustomOffScene, [2.5])).toBe(true);

  // Only sides in the adjacent custom Off interval trigger pre-filtering.
  const adjacentInherited = createQuickEditSourceStyle({
    id: 'style-adjacent-inherited',
    placement: {
      start: 0.5,
      end: 2,
      visualAnchor: anchorReviewVisualSource({ start: 0.5, end: 2 }),
    },
    inherit: { sourceFilters: true },
    appearance: {
      background: {
        enabled: true,
        type: 'solid',
        color: '#334455ff',
        layout: { padding: 24, cornerRadius: 8 },
      },
    },
  })!;
  const mixedScene = project([adjacentInherited, customOff]);
  expect(hasLocalStyleOnVideoTransitionSides(mixedScene, [0.2, 1.5])).toBe(false);
  expect(hasLocalStyleOnVideoTransitionSides(mixedScene, [1.5, 2.0])).toBe(true);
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

it('reuses prepared base background fallback for inherited local slices while keeping custom same-ID strict', () => {
  const base = baseScene();
  const segments = buildReviewTimeMap(10, []);
  const inheritedStyle = createQuickEditSourceStyle({
    id: 'style-inherited-bg',
    placement: { start: 1, end: 3, visualAnchor: anchorReviewVisualSource({ start: 1, end: 3 }) },
    inherit: { background: true },
    appearance: {
      windowHeader: { ...DEFAULT_WINDOW_HEADER, style: 'macos', title: 'Inherited BG' },
    },
  })!;
  const customSameIdStyle = createQuickEditSourceStyle({
    id: 'style-custom-same-id',
    placement: { start: 5, end: 7, visualAnchor: anchorReviewVisualSource({ start: 5, end: 7 }) },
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
    sourceStyles: projectQuickEditSourceStyles([inheritedStyle, customSameIdStyle], segments, {
      background: base.background,
      windowHeader: base.windowHeader,
    }),
  };
  const baseImage = { width: 640, height: 360 } as ImageBitmap;
  const validatedStyleImage = { width: 640, height: 360 } as ImageBitmap;
  const emptyResources = { backgrounds: new Map<string, ImageBitmap>(), headers: new Map() };

  const inheritedAppearance = resolveReviewPreviewAppearance(scene, 2);
  const inheritedScene = resolveReviewPreviewSceneAtTime(scene, 2);
  const customAppearance = resolveReviewPreviewAppearance(scene, 6);
  const customScene = resolveReviewPreviewSceneAtTime(scene, 6);

  // Inherited background slice reuses the prepared base bitmap without requiring a duplicate decode.
  expect(
    resolveReviewPreviewBackgroundImage(inheritedAppearance, scene, emptyResources, baseImage)
  ).toBe(baseImage);
  expect(
    resolveReviewPreviewBackgroundImage(inheritedScene, scene, emptyResources, baseImage)
  ).toBe(baseImage);

  // Custom local style with the exact same assetId remains strictly isolated from base fallback.
  expect(
    resolveReviewPreviewBackgroundImage(customAppearance, scene, emptyResources, baseImage)
  ).toBeNull();
  expect(
    resolveReviewPreviewBackgroundImage(customScene, scene, emptyResources, baseImage)
  ).toBeNull();

  const loadedResources = {
    backgrounds: new Map<string, ImageBitmap>([['asset:base', validatedStyleImage]]),
    headers: new Map(),
  };
  expect(
    resolveReviewPreviewBackgroundImage(customAppearance, scene, loadedResources, baseImage)
  ).toBe(validatedStyleImage);
});

it('caches Style endpoint views and refreshes the scene key after edits', () => {
  const base = baseScene();
  const segments = buildReviewTimeMap(10, []);
  const makeScene = (opts: {
    enter?: Parameters<typeof createQuickEditSourceStyle>[0]['enter'];
    exit?: Parameters<typeof createQuickEditSourceStyle>[0]['exit'];
    inheritBg?: boolean;
  }): PreviewScene => {
    const style = createQuickEditSourceStyle({
      id: 'edge-style',
      placement: { start: 2, end: 6, visualAnchor: anchorReviewVisualSource({ start: 2, end: 6 }) },
      ...(opts.inheritBg
        ? { inherit: { background: true } }
        : {
            appearance: {
              background: {
                enabled: true,
                type: 'image',
                assetId: 'asset:base',
                imageFit: 'cover',
                layout: { padding: 24, cornerRadius: 12 },
              },
            },
          }),
      ...(opts.enter ? { enter: opts.enter } : {}),
      ...(opts.exit ? { exit: opts.exit } : {}),
    })!;
    return {
      ...base,
      sourceStyles: projectQuickEditSourceStyles([style], segments, {
        background: base.background,
        windowHeader: base.windowHeader,
      }),
    };
  };

  const dissolveScene = makeScene({ enter: { type: 'dissolve', duration: 1 } });
  const evalAtStart = resolveReviewPreviewStyleTransitionAtTime(dissolveScene, 2.25);
  expect(evalAtStart).not.toBeNull();
  expect(evalAtStart!.fromSlice).toBeNull();
  expect(evalAtStart!.toSlice?.styleId).toBe('edge-style');
  expect(evalAtStart!.progress).toBeCloseTo(0.25, 6);
  expect(resolveReviewPreviewAppearanceForSlice(dissolveScene, evalAtStart!.fromSlice)).toBe(
    resolveReviewPreviewAppearance(dissolveScene, 1)
  );
  expect(resolveReviewPreviewSceneForSlice(dissolveScene, evalAtStart!.fromSlice)).toBe(
    resolveReviewPreviewSceneAtTime(dissolveScene, 1)
  );
  expect(resolveReviewPreviewSceneForSlice(dissolveScene, evalAtStart!.toSlice)).toBe(
    resolveReviewPreviewSceneAtTime(dissolveScene, 3)
  );

  // Scene key must invalidate on enter/exit edits and inherit-vs-custom background switches.
  const noEdgeKey = reviewPreviewSceneKey(makeScene({}), dimensions);
  const dissolveKey = reviewPreviewSceneKey(dissolveScene, dimensions);
  const longerDissolveKey = reviewPreviewSceneKey(
    makeScene({ enter: { type: 'dissolve', duration: 1.5 } }),
    dimensions
  );
  const glKey = reviewPreviewSceneKey(
    makeScene({
      enter: {
        type: 'gl',
        duration: 1,
        selection: createGlTransitionSelection('BowTie')!,
        easing: 'EASE_IN_OUT',
      },
    }),
    dimensions
  );
  const exitKey = reviewPreviewSceneKey(
    makeScene({ exit: { type: 'fade-black', duration: 0.8, color: '#112233' } }),
    dimensions
  );
  const inheritedKey = reviewPreviewSceneKey(makeScene({ inheritBg: true }), dimensions);

  expect(sameReviewPreviewSceneKey(noEdgeKey, dissolveKey)).toBe(false);
  expect(sameReviewPreviewSceneKey(dissolveKey, longerDissolveKey)).toBe(false);
  expect(sameReviewPreviewSceneKey(dissolveKey, glKey)).toBe(false);
  expect(sameReviewPreviewSceneKey(noEdgeKey, exitKey)).toBe(false);
  expect(sameReviewPreviewSceneKey(noEdgeKey, inheritedKey)).toBe(false);
  expect(
    sameReviewPreviewSceneKey(
      dissolveKey,
      reviewPreviewSceneKey(makeScene({ enter: { type: 'dissolve', duration: 1 } }), dimensions)
    )
  ).toBe(true);
});

it('distinguishes filter inheritance modes with the same effective appearance', () => {
  const segments = buildReviewTimeMap(10, []);
  const baseFilters = {
    version: 1 as const,
    filters: [createSourceImageFilter('blur', 'shared-blur')],
  };

  const makeFilterModeScene = (
    withBaseFilters: boolean,
    inheritSourceFilters: boolean
  ): PreviewScene => {
    const base: PreviewScene = {
      ...baseScene(),
      ...(withBaseFilters ? { sourceFilters: structuredClone(baseFilters) } : {}),
    };
    const style = createQuickEditSourceStyle({
      id: 'filter-routing-style',
      placement: { start: 2, end: 5, visualAnchor: anchorReviewVisualSource({ start: 2, end: 5 }) },
      inherit: inheritSourceFilters
        ? { background: true, windowHeader: true, sourceFilters: true }
        : { background: true, windowHeader: true },
      ...(!inheritSourceFilters && withBaseFilters
        ? { appearance: { sourceFilters: structuredClone(baseFilters) } }
        : {}),
    })!;
    return {
      ...base,
      sourceStyles: projectQuickEditSourceStyles([style], segments, {
        background: base.background,
        windowHeader: base.windowHeader,
        sourceFilters: base.sourceFilters,
      }),
    };
  };

  // Active base filters: inherited filters vs local custom copy with identical effective appearance.
  const inheritedActive = makeFilterModeScene(true, true);
  const customSameActive = makeFilterModeScene(true, false);
  expect(resolveReviewPreviewAppearance(inheritedActive, 3)).toEqual(
    resolveReviewPreviewAppearance(customSameActive, 3)
  );
  const inheritedActiveKey = reviewPreviewSceneKey(inheritedActive, dimensions);
  const customSameActiveKey = reviewPreviewSceneKey(customSameActive, dimensions);
  expect(sameReviewPreviewSceneKey(inheritedActiveKey, customSameActiveKey)).toBe(false);
  expect(
    sameReviewPreviewSceneKey(
      inheritedActiveKey,
      reviewPreviewSceneKey(makeFilterModeScene(true, true), dimensions)
    )
  ).toBe(true);
  expect(
    sameReviewPreviewSceneKey(
      customSameActiveKey,
      reviewPreviewSceneKey(makeFilterModeScene(true, false), dimensions)
    )
  ).toBe(true);

  // Absent base filters: inherited absent vs custom Off with identical effective appearance.
  const inheritedAbsent = makeFilterModeScene(false, true);
  const customOffSame = makeFilterModeScene(false, false);
  expect(resolveReviewPreviewAppearance(inheritedAbsent, 3)).toEqual(
    resolveReviewPreviewAppearance(customOffSame, 3)
  );
  const inheritedAbsentKey = reviewPreviewSceneKey(inheritedAbsent, dimensions);
  const customOffSameKey = reviewPreviewSceneKey(customOffSame, dimensions);
  expect(sameReviewPreviewSceneKey(inheritedAbsentKey, customOffSameKey)).toBe(false);
  expect(
    sameReviewPreviewSceneKey(
      customOffSameKey,
      reviewPreviewSceneKey(makeFilterModeScene(false, false), dimensions)
    )
  ).toBe(true);
});

it('samples window keys without changing the header cache or local style', async () => {
  const scene = styledScene();
  const { editBackgroundKeys } = await import('../../features/video/project/scene/background-keys');
  if (!scene.background.enabled) throw new Error('image expected');
  scene.background.motion = editBackgroundKeys(scene.background, [
    { property: 'padding', at: 0, value: 100 },
    { property: 'cornerRadius', at: 0, value: 20 },
    { property: 'cornerRadius', at: 2, value: 40 },
  ]);
  const first = resolveReviewPreviewSceneAtTime(scene, 1);
  expect(first.background).toMatchObject({ layout: { cornerRadius: 30 } });
  expect(resolveReviewPreviewSceneAtTime(scene, 1)).toBe(first);
  expect(resolveReviewPreviewSceneAtTime(scene, 3).background).toMatchObject({
    assetId: 'asset:style',
    layout: { cornerRadius: 24 },
  });
  expect(resolveReviewPreviewSceneAtTime(scene, 6).background).toMatchObject({
    layout: { cornerRadius: 40 },
  });
  expect(resolveReviewPreviewSceneForSlice(scene, null, 1).background).toEqual(first.background);
  expect(reviewPreviewHeaderKeyForAppearance(scene, first, dimensions)).toBe(
    reviewPreviewHeaderKeyForAppearance(scene, scene, dimensions)
  );
  expect(scene.background.layout.cornerRadius).toBe(12);
});
