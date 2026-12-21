import { hasSourceImageFilters } from '../../features/image-filters/contract';
import {
  sampleQuickEditWindow,
  computeQuickEditSceneLayout,
} from '../../features/video/review/advanced/scene';
import {
  isQuickEditSourceStyleFamilyInherited,
  resolveQuickEditSourceAppearanceAtTime,
  resolveQuickEditSourceStyleSliceAtTime,
  type QuickEditSourceAppearance,
  type QuickEditSourceStyleSlice,
} from '../../features/video/review/advanced/source-style';
import {
  resolveQuickEditSourceStyleTransitionAtTime,
  type QuickEditSourceStyleTransitionEvaluation,
} from '../../features/video/review/advanced/source-style-transitions';
import type { QuickEditWindowHeader } from '../../features/video/review/advanced/types';
import { reviewWindowHeaderUrl, reviewWindowRasterBacking } from './window-header';
import type { PreviewScene, PreviewSceneDimensions } from './preview-scene';

type Size = { width: number; height: number };
type AppearanceLike = {
  readonly background: QuickEditSourceAppearance['background'];
  readonly windowHeader?: QuickEditSourceAppearance['windowHeader'] | undefined;
};

const EMPTY_SLICES: readonly QuickEditSourceStyleSlice[] = Object.freeze([]);

const resolvedSceneCache = new WeakMap<
  PreviewScene,
  WeakMap<QuickEditSourceAppearance, PreviewScene>
>();

const resolvedAppearanceCache = new WeakMap<PreviewScene, QuickEditSourceAppearance>();

const customBackgroundAppearanceSetCache = new WeakMap<
  readonly QuickEditSourceStyleSlice[],
  WeakSet<QuickEditSourceAppearance>
>();

function hasCustomLocalBackgroundAppearance(
  baseScene: Pick<PreviewScene, 'sourceStyles'>,
  appearance: Pick<QuickEditSourceAppearance, 'background'>
): boolean {
  const slices = baseScene.sourceStyles;
  if (!slices?.length) return false;
  let set = customBackgroundAppearanceSetCache.get(slices);
  if (!set) {
    set = new WeakSet();
    for (const slice of slices) {
      if (!slice.style.inherit?.background) {
        set.add(slice.appearance);
      }
    }
    customBackgroundAppearanceSetCache.set(slices, set);
  }
  const unwrapped = resolvedAppearanceCache.get(appearance as PreviewScene) ?? appearance;
  return set.has(unwrapped as QuickEditSourceAppearance);
}

type HeaderKeyCacheEntry = {
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly canvasWidth: number | undefined;
  readonly canvasHeight: number | undefined;
  readonly clicks: PreviewScene['clicks'];
  readonly backingWidth: number;
  readonly backingHeight: number;
  readonly background: QuickEditSourceAppearance['background'];
  readonly windowHeader: QuickEditWindowHeader;
  readonly key: string | null;
};

const headerKeyCache = new WeakMap<
  Pick<PreviewScene, 'source' | 'canvas' | 'clicks'>,
  WeakMap<AppearanceLike, HeaderKeyCacheEntry>
>();

function normalizeBaseAppearance(
  scene: Pick<PreviewScene, 'background' | 'windowHeader' | 'sourceFilters'>
): QuickEditSourceAppearance {
  return resolveQuickEditSourceAppearanceAtTime(scene, EMPTY_SLICES, 0);
}

function normalizeHeaderCacheAppearance(
  scene: Pick<PreviewScene, 'source' | 'canvas' | 'clicks'>,
  appearance: AppearanceLike
): AppearanceLike {
  const fromResolved = resolvedAppearanceCache.get(appearance as PreviewScene);
  if (fromResolved) return fromResolved;
  if ((appearance as unknown) === scene && 'background' in scene) {
    return normalizeBaseAppearance(
      scene as Pick<PreviewScene, 'background' | 'windowHeader' | 'sourceFilters'>
    );
  }
  return appearance;
}

/** Preloaded image/header bitmaps owned by one prepared preview scene. */
export interface ReviewPreviewStyleResources {
  readonly backgrounds: ReadonlyMap<string, ImageBitmap>;
  readonly headers: ReadonlyMap<string, ImageBitmap>;
}

/** Resolves the effective appearance at result time using stable frozen references. */
export function resolveReviewPreviewAppearance(
  scene: Pick<PreviewScene, 'background' | 'windowHeader' | 'sourceFilters' | 'sourceStyles'>,
  resultTime: number
): QuickEditSourceAppearance {
  return resolveQuickEditSourceAppearanceAtTime(
    scene,
    scene.sourceStyles ?? EMPTY_SLICES,
    resultTime
  );
}

/** Resolves any active authored Source Style entrance/exit transition at `resultTime`. */
export function resolveReviewPreviewStyleTransitionAtTime(
  scene: Pick<PreviewScene, 'sourceStyles'>,
  resultTime: number
): QuickEditSourceStyleTransitionEvaluation | null {
  const slices = scene.sourceStyles;
  if (!slices?.length) return null;
  return resolveQuickEditSourceStyleTransitionAtTime(slices, resultTime);
}

/** Resolves the effective frozen appearance for one style-transition endpoint (`null` = track base). */
export function resolveReviewPreviewAppearanceForSlice(
  scene: Pick<PreviewScene, 'background' | 'windowHeader' | 'sourceFilters'>,
  slice: QuickEditSourceStyleSlice | null
): QuickEditSourceAppearance {
  return slice ? slice.appearance : normalizeBaseAppearance(scene);
}

/**
 * Returns a cached scene view with the given resolved appearance.
 * Reuses the same scene/appearance WeakMap caches as `resolveReviewPreviewSceneAtTime`.
 */
export function resolveReviewPreviewSceneForAppearance(
  scene: PreviewScene,
  appearance: QuickEditSourceAppearance
): PreviewScene {
  let byAppearance = resolvedSceneCache.get(scene);
  const cached = byAppearance?.get(appearance);
  if (cached) return cached;
  const resolved: PreviewScene = {
    ...scene,
    background: appearance.background,
    windowHeader: appearance.windowHeader,
    sourceFilters: appearance.sourceFilters,
    sourceStyles: undefined,
  };
  if (!byAppearance) {
    byAppearance = new WeakMap();
    resolvedSceneCache.set(scene, byAppearance);
  }
  byAppearance.set(appearance, resolved);
  resolvedAppearanceCache.set(resolved, appearance);
  return resolved;
}

const windows = new WeakMap<PreviewScene, { time: number; frame: PreviewScene }>();
const windowOwners = new WeakMap<PreviewScene, PreviewScene>();

/** One sample per immutable appearance. Time does not change the prepared paint or header identity. */
export function reviewWindowFrame(base: PreviewScene, time: number): PreviewScene {
  if (!base.background.motion?.keys) return base;
  const cached = windows.get(base);
  if (cached?.time === time) return cached.frame;
  const background = sampleQuickEditWindow(base.background, time);
  if (background === base.background) return base;
  const frame = { ...base, background };
  windows.set(base, { time, frame });
  windowOwners.set(frame, base);
  const appearance = resolvedAppearanceCache.get(base);
  if (appearance) resolvedAppearanceCache.set(frame, appearance);
  return frame;
}
export function reviewWindowOwner(scene: PreviewScene) {
  return windowOwners.get(scene) ?? scene;
}

/** Resolves a cached scene view for one style-transition endpoint (`null` = track base). */
export function resolveReviewPreviewSceneForSlice(
  scene: PreviewScene,
  slice: QuickEditSourceStyleSlice | null,
  resultTime?: number
): PreviewScene {
  const resolved =
    !scene.sourceStyles?.length && slice === null
      ? scene
      : resolveReviewPreviewSceneForAppearance(
          scene,
          resolveReviewPreviewAppearanceForSlice(scene, slice)
        );
  return resultTime === undefined ? resolved : reviewWindowFrame(resolved, resultTime);
}

/**
 * Returns a cached scene view with resolved appearance for `resultTime`.
 * Static scenes without local styles keep their exact input reference.
 */
export function resolveReviewPreviewSceneAtTime(
  scene: PreviewScene,
  resultTime: number
): PreviewScene {
  const resolved = !scene.sourceStyles?.length
    ? scene
    : resolveReviewPreviewSceneForAppearance(
        scene,
        resolveReviewPreviewAppearance(scene, resultTime)
      );
  return reviewWindowFrame(resolved, resultTime);
}

/** Backing raster dimensions for one appearance's window header inside fixed composition dimensions. */
export function reviewPreviewHeaderBacking(
  scene: Pick<PreviewScene, 'source' | 'canvas' | 'clicks'>,
  appearance: AppearanceLike,
  dimensions: PreviewSceneDimensions
): Size | null {
  if (!appearance.windowHeader) return null;
  const layout = computeQuickEditSceneLayout({
    source: scene.source,
    canvas: scene.canvas,
    output: dimensions.backing,
    background: appearance.background,
    windowHeader: appearance.windowHeader,
    camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
  });
  const magnify = scene.clicks.some(
    (cue) =>
      !cue.gesture && cue.settings.effect === 'magnify' && (cue.settings.magnification ?? 1.6) > 1
  );
  const joined = reviewWindowRasterBacking({
    windowRect: layout.windowRect,
    sourceWidth: scene.source.width * (layout.sourceCrop?.width ?? 1),
    magnify,
  });
  return {
    width: joined.width,
    height: Math.max(
      1,
      Math.ceil(
        ((layout.visibleVideoRect ?? layout.videoRect).y - layout.windowRect.y) *
          (magnify ? joined.width / layout.windowRect.width : 1)
      )
    ),
  };
}

/** Content key for deduplicating prepared header bitmaps across base and style slices. */
function reviewPreviewWindowHeaderKey(
  header: QuickEditWindowHeader,
  source: Size,
  backing: Size
): string {
  return JSON.stringify([
    reviewWindowHeaderUrl(header, source.width, source.height),
    backing.width,
    backing.height,
  ]);
}

/** Full header lookup key for an appearance, or null when that appearance disables the header. */
export function reviewPreviewHeaderKeyForAppearance(
  scene: Pick<PreviewScene, 'source' | 'canvas' | 'clicks'>,
  appearance: AppearanceLike,
  dimensions: PreviewSceneDimensions
): string | null {
  const cacheAppearance = normalizeHeaderCacheAppearance(
    scene,
    reviewWindowOwner(appearance as PreviewScene)
  );
  appearance = cacheAppearance;
  if (!appearance.windowHeader) return null;
  let byAppearance = headerKeyCache.get(scene);
  const cached = byAppearance?.get(cacheAppearance);
  if (
    cached &&
    cached.sourceWidth === scene.source.width &&
    cached.sourceHeight === scene.source.height &&
    cached.canvasWidth === scene.canvas?.width &&
    cached.canvasHeight === scene.canvas?.height &&
    cached.clicks === scene.clicks &&
    cached.backingWidth === dimensions.backing.width &&
    cached.backingHeight === dimensions.backing.height &&
    cached.background === appearance.background &&
    cached.windowHeader === appearance.windowHeader
  ) {
    return cached.key;
  }
  const backing = reviewPreviewHeaderBacking(scene, appearance, dimensions);
  const key = backing
    ? reviewPreviewWindowHeaderKey(appearance.windowHeader, scene.source, backing)
    : null;
  if (!byAppearance) {
    byAppearance = new WeakMap();
    headerKeyCache.set(scene, byAppearance);
  }
  byAppearance.set(cacheAppearance, {
    sourceWidth: scene.source.width,
    sourceHeight: scene.source.height,
    canvasWidth: scene.canvas?.width,
    canvasHeight: scene.canvas?.height,
    clicks: scene.clicks,
    backingWidth: dimensions.backing.width,
    backingHeight: dimensions.backing.height,
    background: appearance.background,
    windowHeader: appearance.windowHeader,
    key,
  });
  return key;
}

/** Resolves the prepared background bitmap for an appearance without leaking the base bitmap across asset IDs. */
export function resolveReviewPreviewBackgroundImage(
  appearance: Pick<QuickEditSourceAppearance, 'background'>,
  baseScene: Pick<PreviewScene, 'background' | 'sourceStyles'>,
  resources: ReviewPreviewStyleResources | undefined,
  fallback: ImageBitmap | null
): ImageBitmap | null {
  if (!baseScene.sourceStyles?.length) return fallback;
  if (!appearance.background.enabled || appearance.background.type !== 'image') return null;
  const assetId = appearance.background.assetId;
  const loaded = resources?.backgrounds.get(assetId);
  if (loaded) return loaded;
  if (hasCustomLocalBackgroundAppearance(baseScene, appearance)) return null;
  if (
    baseScene.background.enabled &&
    baseScene.background.type === 'image' &&
    baseScene.background.assetId === assetId
  )
    return fallback;
  return null;
}

/** Resolves the prepared header bitmap for an appearance without leaking the base header across intervals. */
export function resolveReviewPreviewHeaderImage(
  baseScene: Pick<
    PreviewScene,
    'source' | 'canvas' | 'clicks' | 'background' | 'windowHeader' | 'sourceStyles'
  >,
  appearance: AppearanceLike,
  dimensions: PreviewSceneDimensions,
  resources: ReviewPreviewStyleResources | undefined,
  fallback: ImageBitmap | null
): ImageBitmap | null {
  if (!baseScene.sourceStyles?.length) return fallback;
  if (!appearance.windowHeader) return null;
  const key = reviewPreviewHeaderKeyForAppearance(baseScene, appearance, dimensions);
  if (!key) return null;
  const loaded = resources?.headers.get(key);
  if (loaded) return loaded;
  const baseKey = reviewPreviewHeaderKeyForAppearance(baseScene, baseScene, dimensions);
  return baseKey === key ? fallback : null;
}

/** Checks the base scene and projected styles for an active source filter. */
export function hasReviewPreviewSourceFilters(
  scene: Pick<PreviewScene, 'sourceFilters' | 'sourceStyles'>,
  hasActiveFilters = hasSourceImageFilters
): boolean {
  if (scene.sourceFilters && hasActiveFilters(scene.sourceFilters)) return true;
  return (
    scene.sourceStyles?.some(
      (slice) => slice.appearance.sourceFilters && hasActiveFilters(slice.appearance.sourceFilters)
    ) ?? false
  );
}

/**
 * True when a video-only transition samples at least one side covered by an active Style
 * whose `sourceFilters` family is locally custom (including custom Off and legacy v38 styles).
 * When false (including distant styles or styles inheriting `sourceFilters`), callers keep
 * raw join + single base post-filter.
 */
export function hasLocalStyleOnVideoTransitionSides(
  scene: Pick<PreviewScene, 'sourceStyles'>,
  sideResultTimes: readonly number[]
): boolean {
  const slices = scene.sourceStyles;
  if (!slices?.length) return false;
  return sideResultTimes.some((time) => {
    const slice = resolveQuickEditSourceStyleSliceAtTime(slices, time);
    return slice !== null && !isQuickEditSourceStyleFamilyInherited(slice.style, 'sourceFilters');
  });
}
