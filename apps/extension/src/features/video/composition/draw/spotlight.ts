import { getCanvasPointsBounds } from '@sniptale/runtime-contracts/canvas-interactions';
import { rectCorners } from '../motion/math';
import {
  sceneSpotlightPath,
  sceneSpotlightOpeningPath,
  type SceneSpotlightFrame,
} from '../scene-spotlight';
import type { RenderCanvasLease, RenderResources } from '../canvas/render-resources';
import { buildSpotlightCoverageTable } from '../canvas/gpu-preview-spotlight';
import type {
  GpuPreviewSpotlightApertureCrop,
  GpuPreviewSpotlightDimSource,
} from '../canvas/gpu-preview-types';
import { projectQuickEditPoint, type QuickEditHomography } from '../motion/spatial-geometry';
import { drawEdgePaddedBlur } from '../canvas/edge-padded-blur';
import { drawSceneLens } from './scene-lens';
type SceneSpotlightRect = SceneSpotlightFrame['opening'];

/** Visible video-window clip in output pixels. */
export type SceneSpotlightClip = {
  rect: SceneSpotlightRect;
  radius: number;
  /** Optional silhouette in unit-window coordinates, supplied by the attachment owner. */
  outline?: readonly { x: number; y: number }[];
};

/** Each opening retains its own decorated-window clip and output projection. */
export interface SceneSpotlightLayer extends SceneSpotlightFrame {
  sharpPaint?: (context: CanvasRenderingContext2D) => void;
  /** Mutually exclusive source appearances blend coverage. Independent masks retain union coverage. */
  blend?: { groupId: string; weight: number };
  clip?: SceneSpotlightClip | undefined;
  projection?: QuickEditHomography | undefined;
}

/** Snapshot before filtering prevents feedback and includes both video and scene background. */
export function drawSceneSpotlight(
  context: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement | OffscreenCanvas,
  scratch: HTMLCanvasElement | OffscreenCanvas | null,
  frame: SceneSpotlightFrame | null,
  resources?: RenderResources,
  sharpPaint?: (context: CanvasRenderingContext2D) => void
) {
  if (!frame) return;
  if (frame.lens)
    drawSpotlightLenses(context, canvas, sharpPaint ? [{ ...frame, sharpPaint }] : [frame]);
  if (frame.dim <= 0 && frame.blur <= 0) return;
  context.save();
  try {
    context.clip(new Path2D(sceneSpotlightPath(canvas, frame)), 'evenodd');
    if (frame.blur > 0 && (scratch || resources)) {
      drawEdgePaddedBlur(context, canvas, scratch, frame.blur, resources);
    }
    if (frame.dim > 0) {
      context.fillStyle = `rgba(0,0,0,${frame.dim})`;
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
  } finally {
    context.restore();
  }
}

/** Preserve legacy single-mask composition when its target is fully within the window. */
export function sceneSpotlightNeedsClip(
  frame: SceneSpotlightFrame,
  clip: SceneSpotlightClip | undefined
): boolean {
  if (!clip) return false;
  if (clip.outline) return true;
  const hole = frame.protectionOpening ?? frame.opening;
  return (
    hole.x < clip.rect.x + clip.radius ||
    hole.y < clip.rect.y + clip.radius ||
    hole.x + hole.width > clip.rect.x + clip.rect.width - clip.radius ||
    hole.y + hole.height > clip.rect.y + clip.rect.height - clip.radius
  );
}

/** Opening and window clips expand in parallel; final protection keeps the real window bounds. */
export function sceneSpotlightOpeningClip(
  frame: SceneSpotlightFrame,
  clip: SceneSpotlightClip | undefined
): SceneSpotlightClip | undefined {
  if (!clip) return undefined;
  const target = frame.protectionOpening ?? frame.opening;
  const distance =
    (frame.openingClipProgress ?? 1) < 1
      ? Math.max(0, (frame.opening.width - target.width) / 2)
      : 0;
  return {
    ...clip,
    rect: {
      x: clip.rect.x - distance,
      y: clip.rect.y - distance,
      width: clip.rect.width + 2 * distance,
      height: clip.rect.height + 2 * distance,
    },
    radius: clip.radius + distance,
  };
}

function maskCanvas(
  output: { width: number; height: number },
  role: string,
  resources?: RenderResources,
  willReadFrequently = true
): RenderCanvasLease {
  const size = {
    width: Math.max(1, Math.round(output.width)),
    height: Math.max(1, Math.round(output.height)),
  };
  if (resources) return resources.canvas(role, size, { willReadFrequently });
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext('2d', { willReadFrequently });
  if (!context) {
    canvas.width = canvas.height = 0;
    throw new Error('Spotlight compositor is unavailable.');
  }
  return {
    canvas,
    context,
    release() {
      canvas.width = canvas.height = 0;
    },
  };
}

export type SceneSpotlightMasks = {
  dim: HTMLCanvasElement;
  blur: HTMLCanvasElement;
  radius: number;
  dispose(): void;
  /** Owned immutable contents; omitted for direct, unretained mask producers. */
  cache?: {
    dim: { key: string; revision: object };
    blur: { key: string; revision: object };
  };
};

/** Compositor-only single radius-zero dim aperture material without a blur alias. */
export type SceneSpotlightGpuDimMask = {
  kind: 'gpu-dim';
  dim: GpuPreviewSpotlightDimSource;
  radius: 0;
  dispose(): void;
  cache?: {
    dim: { key: string; revision: object };
  };
};

type SceneSpotlightGpuMasks = {
  kind: 'gpu-masks';
  dim?: GpuPreviewSpotlightDimSource;
  blur: GpuPreviewSpotlightDimSource;
  radius: number;
  dispose(): void;
  cache?: {
    dim?: { key: string; revision: object };
    blur: { key: string; revision: object };
  };
};

export type SceneSpotlightMaterial =
  | SceneSpotlightMasks
  | SceneSpotlightGpuDimMask
  | SceneSpotlightGpuMasks;

type ApertureRole = 'dim-opening' | 'dim-protection' | 'blur-opening' | 'blur-protection';
export type SceneSpotlightApertureBorrow = (
  role: ApertureRole,
  geometry: string,
  allocate: () => { canvas: HTMLCanvasElement; release(): void }
) => {
  canvas: HTMLCanvasElement;
  cache: GpuPreviewSpotlightApertureCrop['cache'];
  release(): void;
};

function gpuBlurFrames(frames: readonly SceneSpotlightLayer[]) {
  if (frames.length !== 1 && frames.length !== 2) return null;
  const blur = frames.find((frame) => frame.dim === 0 && frame.blur > 0);
  if (!blur) return null;
  if (frames.length === 1) return { blur };
  const dim = frames.find((frame) => frame.dim > 0 && frame.blur === 0);
  return dim && !dim.blend && !blur.blend ? { dim, blur } : null;
}

/** Use one exact coverage lookup for each supported mask channel. */
export function supportsSceneSpotlightGpuMaterial(frames: readonly SceneSpotlightLayer[]) {
  return (
    (frames.length === 1 && frames[0]!.dim > 0 && frames[0]!.blur === 0) ||
    gpuBlurFrames(frames) !== null
  );
}

function coverageRegion(
  output: { width: number; height: number },
  frames: readonly SceneSpotlightLayer[]
) {
  const full = { x: 0, y: 0, width: output.width, height: output.height };
  let region: SceneSpotlightRect | undefined;
  for (const frame of frames) {
    const bounds = maskOpeningBounds(frame, output.width, output.height);
    if (!bounds) return full;
    if (!bounds.width || !bounds.height) continue;
    if (!region) {
      region = bounds;
      continue;
    }
    const x = Math.min(region.x, bounds.x);
    const y = Math.min(region.y, bounds.y);
    region = {
      x,
      y,
      width: Math.max(region.x + region.width, bounds.x + bounds.width) - x,
      height: Math.max(region.y + region.height, bounds.y + bounds.height) - y,
    };
  }
  return region ?? { x: 0, y: 0, width: 0, height: 0 };
}

function prepareGpuBlurMasks(
  output: { width: number; height: number },
  { dim, blur }: NonNullable<ReturnType<typeof gpuBlurFrames>>,
  resources?: RenderResources,
  borrowAperture?: SceneSpotlightApertureBorrow
): SceneSpotlightGpuMasks {
  const size = {
    width: Math.max(1, Math.round(output.width)),
    height: Math.max(1, Math.round(output.height)),
  };
  const leases: { release(): void }[] = [];
  const dispose = () => {
    for (const lease of leases.splice(0)) lease.release();
  };
  const aperture = (frame: SceneSpotlightLayer, role: ApertureRole) => {
    const clip = role.endsWith('-protection')
      ? frame.clip
      : sceneSpotlightOpeningClip(frame, frame.clip);
    const clipped = sceneSpotlightNeedsClip(frame, frame.clip);
    const allocate = () => {
      const hole = maskCanvas(size, 'spotlight.hole', resources);
      try {
        rasterizeMaskOpening(hole, frame.opening, frame.radius, clip, clipped, frame.projection);
        return hole;
      } catch (error) {
        hole.release();
        throw error;
      }
    };
    const region = coverageRegion(size, [frame]);
    if (borrowAperture && region.width > 0 && region.height > 0) {
      const geometry = JSON.stringify([
        size,
        frame.opening,
        frame.radius,
        clip,
        clipped,
        frame.projection,
      ]);
      const lease = borrowAperture(role, geometry, allocate);
      leases.push(lease);
      return { canvas: lease.canvas, crop: { region, cache: lease.cache } };
    }
    const lease = allocate();
    leases.push(lease);
    return { canvas: lease.canvas };
  };
  const mask = (
    frame: SceneSpotlightLayer,
    strength: number,
    radius: number,
    channel: 'dim' | 'blur',
    other?: SceneSpotlightLayer
  ): GpuPreviewSpotlightDimSource => {
    const protection = other && {
      ...other,
      opening: other.protectionOpening ?? other.opening,
      radius: other.protectionRadius ?? other.radius,
    };
    const region = coverageRegion(size, protection ? [frame, protection] : [frame]);
    const opening = aperture(frame, `${channel}-opening`);
    const protector = protection
      ? aperture(protection, channel === 'dim' ? 'blur-protection' : 'dim-protection')
      : undefined;
    return {
      kind: 'spotlight-dim',
      ...size,
      aperture: opening.canvas,
      ...(opening.crop ? { apertureCrop: opening.crop } : {}),
      ...(protector ? { protection: protector.canvas } : {}),
      ...(protector?.crop ? { protectionCrop: protector.crop } : {}),
      region,
      ...buildSpotlightCoverageTable(strength, frame.blend?.weight ?? 1, region, {
        radius,
        ...(other ? { protectionPresence: other.presence ?? 1 } : {}),
        ...(opening.crop ? { openingCrop: opening.crop.region } : {}),
        ...(protector?.crop ? { protectionCrop: protector.crop.region } : {}),
      }),
    };
  };
  try {
    const lookupBytes = dim ? 2 * (32 + 2 * 65536) : 32 + 2 * 256;
    const tables = resources?.bytes('spotlight.coverage', lookupBytes);
    if (tables) leases.push(tables);
    return {
      kind: 'gpu-masks',
      ...(dim ? { dim: mask(dim, dim.dim, 1, 'dim', blur) } : {}),
      blur: mask(blur, blur.blur, blur.blur, 'blur', dim),
      radius: blur.blur,
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}

/** Produces GPU aperture coverage for supported scenes and the stock raster for other scenes. */
export function createSceneSpotlightGpuDimMaterial(
  output: { width: number; height: number },
  frames: readonly SceneSpotlightLayer[],
  resources?: RenderResources,
  borrowAperture?: SceneSpotlightApertureBorrow
): SceneSpotlightMaterial {
  const blur = gpuBlurFrames(frames);
  if (blur) {
    try {
      return prepareGpuBlurMasks(output, blur, resources, borrowAperture);
    } catch (error) {
      try {
        return createSceneSpotlightMasks(output, frames, resources);
      } catch {
        throw error;
      }
    }
  }
  const single = frames.length === 1 ? frames[0] : undefined;
  const radius = Math.max(0, ...frames.map((frame) => frame.blur));
  if (!single || single.dim <= 0 || radius !== 0)
    return createSceneSpotlightMasks(output, frames, resources);
  const aperture = maskCanvas(output, 'spotlight.hole', resources);
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    aperture.release();
  };
  try {
    rasterizeMaskOpening(
      aperture,
      single.opening,
      single.radius,
      sceneSpotlightOpeningClip(single, single.clip),
      sceneSpotlightNeedsClip(single, single.clip),
      single.projection
    );
    const width = aperture.canvas.width;
    const height = aperture.canvas.height;
    const bounds = maskOpeningBounds(single, width, height);
    const region =
      bounds && (!bounds.width || !bounds.height)
        ? { x: 0, y: 0, width: 0, height: 0 }
        : (bounds ?? { x: 0, y: 0, width, height });
    const { table, lutBytes, outside } = buildSpotlightCoverageTable(
      single.dim,
      single.blend?.weight ?? 1,
      region
    );
    return {
      kind: 'gpu-dim',
      dim: {
        kind: 'spotlight-dim',
        width,
        height,
        aperture: aperture.canvas,
        region,
        table,
        lutBytes,
        outside,
      },
      radius: 0,
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}

/** Canvas playback can punch a single opening directly. Union coverage uses bounded tiles. */
export function createSceneSpotlightMasks(
  output: { width: number; height: number },
  frames: readonly SceneSpotlightLayer[],
  resources?: RenderResources,
  mode: 'stock' | 'playback' = 'stock'
): SceneSpotlightMasks {
  const leases: RenderCanvasLease[] = [];
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const lease of leases) lease.release();
  };
  try {
    const single = frames.length === 1 ? frames[0] : undefined;
    const composite = mode === 'playback' && !single?.blend ? single : undefined;
    const dim = maskCanvas(output, 'spotlight.dim', resources, !composite);
    leases.push(dim);
    const blur = maskCanvas(output, 'spotlight.blur', resources, !composite);
    leases.push(blur);
    if (composite) {
      // One opening has no other protection region. Destination-out leaves its complement
      // on each channel, including the fractional coverage of the projected window clip.
      const paint = (mask: RenderCanvasLease, alpha: number) =>
        rasterizeMaskOpening(
          mask,
          composite.opening,
          composite.radius,
          sceneSpotlightOpeningClip(composite, composite.clip),
          sceneSpotlightNeedsClip(composite, composite.clip),
          composite.projection,
          alpha
        );
      paint(dim, Math.round(255 * composite.dim));
      paint(blur, composite.blur > 0 ? 255 : 0);
      return { dim: dim.canvas, blur: blur.canvas, radius: composite.blur, dispose };
    }
    const groups: number[][] = [];
    const blends = new Map<string, number[]>();
    if (frames.length > 1)
      frames.forEach((frame, index) => {
        const members = frame.blend ? blends.get(frame.blend.groupId) : undefined;
        if (members) members.push(index);
        else {
          const group = [index];
          groups.push(group);
          if (frame.blend) blends.set(frame.blend.groupId, group);
        }
      });
    blends.clear();
    const width = dim.canvas.width,
      height = dim.canvas.height;
    // Tile readbacks and output ImageData stay within one scene-sized working set.
    const pixels = Math.max(1, Math.floor((width * height) / (2 * frames.length + 3)));
    const tileWidth = Math.min(width, pixels),
      tileHeight = Math.max(1, Math.min(height, Math.floor(pixels / tileWidth)));
    const radius = Math.max(0, ...frames.map((frame) => frame.blur));
    let reservation: ReturnType<RenderResources['bytes']> | undefined;
    // Skia coverage depends on raster clipping bounds; retain the original full-scene raster.
    const hole = maskCanvas({ width, height }, 'spotlight.hole', resources);
    try {
      reservation = resources?.bytes(
        'spotlight.coverage',
        frames.length === 1
          ? 3 * tileWidth * tileHeight * 4
          : (2 * frames.length + 2) * tileWidth * tileHeight * 4 +
              (2 * frames.length + groups.length + 1) * 8
      );
      const prefix = single ? null : new Float64Array(frames.length + 1);
      if (prefix) prefix[0] = 1;
      if (single)
        rasterizeMaskOpening(
          hole,
          single.opening,
          single.radius,
          sceneSpotlightOpeningClip(single, single.clip),
          sceneSpotlightNeedsClip(single, single.clip),
          single.projection
        );
      const openingBounds = single ? maskOpeningBounds(single, width, height) : null;
      if (single && radius === 0) fillMaskAlpha(blur.context, width, height, 0);
      if (single && openingBounds) {
        const weight = single.blend?.weight ?? 1;
        fillMaskAlpha(
          dim.context,
          width,
          height,
          Math.round(255 * Math.max(0, single.dim * weight))
        );
        if (radius !== 0)
          fillMaskAlpha(
            blur.context,
            width,
            height,
            radius ? Math.round((255 * Math.max(0, single.blur * weight)) / radius) : 0
          );
      }
      for (let y = 0; y < height; y += tileHeight)
        for (let x = 0; x < width; x += tileWidth) {
          const tile = {
            x,
            y,
            width: Math.min(tileWidth, width - x),
            height: Math.min(tileHeight, height - y),
          };
          if (single) {
            const region = openingBounds ? intersectMaskTile(tile, openingBounds) : tile;
            if (region.width && region.height) {
              if (radius === 0) paintSingleDimMaskTile(dim.context, hole, single, region);
              else paintSingleMaskTile(dim.context, blur.context, hole, single, radius, region);
            }
          } else if (prefix)
            paintMaskTile(dim.context, blur.context, hole, frames, groups, prefix, radius, tile);
        }
    } finally {
      reservation?.release();
      hole.release();
    }
    return { dim: dim.canvas, blur: blur.canvas, radius, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}

/** Keep Skia's full raster; only the opening can change the constant outside coverage. */
function maskOpeningBounds(frame: SceneSpotlightLayer, width: number, height: number) {
  const corners = rectCorners(frame.opening);
  const projection = frame.projection;
  if (
    projection &&
    corners.some(({ x, y }) => projection[6] * x + projection[7] * y + projection[8] <= 1e-6)
  )
    return null;
  const points = projection
    ? corners.map((point) => projectQuickEditPoint(projection, point))
    : corners;
  if (points.some((point) => !point || !Number.isFinite(point.x) || !Number.isFinite(point.y)))
    return null;
  const bounds = getCanvasPointsBounds(points.map((point) => point!));
  // Skia antialias coverage can touch the pixel adjacent to the geometric opening.
  const x = Math.max(0, Math.floor(bounds.x) - 2),
    y = Math.max(0, Math.floor(bounds.y) - 2);
  return {
    x,
    y,
    width: Math.max(0, Math.min(width, Math.ceil(bounds.x + bounds.width) + 2) - x),
    height: Math.max(0, Math.min(height, Math.ceil(bounds.y + bounds.height) + 2) - y),
  };
}

function intersectMaskTile(tile: SceneSpotlightRect, opening: SceneSpotlightRect) {
  const x = Math.max(tile.x, opening.x),
    y = Math.max(tile.y, opening.y);
  return {
    x,
    y,
    width: Math.max(0, Math.min(tile.x + tile.width, opening.x + opening.width) - x),
    height: Math.max(0, Math.min(tile.y + tile.height, opening.y + opening.height) - y),
  };
}

function fillMaskAlpha(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  value: number
) {
  // ImageData clamps the already rounded alpha; use that same byte for the solid region.
  const alpha = Math.max(0, Math.min(255, value)) || 0;
  context.save();
  try {
    context.resetTransform();
    context.globalAlpha = 1;
    context.globalCompositeOperation = 'copy';
    context.fillStyle = `#000000${alpha.toString(16).padStart(2, '0')}`;
    context.fillRect(0, 0, width, height);
  } finally {
    context.restore();
  }
}

/** Self-protection is excluded from a mask, so one frame needs only opening coverage. */
function paintSingleMaskTile(
  dim: CanvasRenderingContext2D,
  blur: CanvasRenderingContext2D,
  hole: RenderCanvasLease,
  frame: SceneSpotlightLayer,
  radius: number,
  tile: SceneSpotlightRect
) {
  const opening = hole.context.getImageData(tile.x, tile.y, tile.width, tile.height).data;
  const dimPixels = dim.createImageData(tile.width, tile.height);
  const blurPixels = blur.createImageData(tile.width, tile.height);
  for (let pixel = 3; pixel < dimPixels.data.length; pixel += 4) {
    const outside = 1 - opening[pixel]! / 255;
    const dimCoverage = Math.max(0, frame.dim * (frame.blend?.weight ?? 1) * outside);
    const blurCoverage = Math.max(0, frame.blur * (frame.blend?.weight ?? 1) * outside);
    writeSpotlightCoverage(dimPixels, blurPixels, pixel, dimCoverage, blurCoverage, radius);
  }
  publishSpotlightPixels(dim, blur, dimPixels, blurPixels, tile);
}

function paintSingleDimMaskTile(
  dim: CanvasRenderingContext2D,
  hole: RenderCanvasLease,
  frame: SceneSpotlightLayer,
  tile: SceneSpotlightRect
) {
  const opening = hole.context.getImageData(tile.x, tile.y, tile.width, tile.height).data;
  const dimPixels = dim.createImageData(tile.width, tile.height);
  const pixels = dimPixels.data;
  for (let pixel = 3; pixel < pixels.length; pixel += 4) {
    const outside = 1 - opening[pixel]! / 255;
    const dimCoverage = Math.max(0, frame.dim * (frame.blend?.weight ?? 1) * outside);
    pixels[pixel] = Math.round(255 * dimCoverage);
  }
  dim.putImageData(dimPixels, tile.x, tile.y);
}

function rasterizeMaskOpening(
  hole: RenderCanvasLease,
  rect: SceneSpotlightRect,
  corner: number,
  bounds: SceneSpotlightClip | undefined,
  clipped: boolean,
  projection: QuickEditHomography | undefined,
  outsideAlpha?: number
) {
  if (outsideAlpha === undefined) {
    hole.context.clearRect(0, 0, hole.canvas.width, hole.canvas.height);
  } else {
    fillMaskAlpha(hole.context, hole.canvas.width, hole.canvas.height, outsideAlpha);
    if (!outsideAlpha) return;
  }
  hole.context.save();
  try {
    if (outsideAlpha !== undefined) {
      hole.context.globalCompositeOperation = 'destination-out';
      hole.context.fillStyle = '#000';
    }
    if (bounds && clipped) {
      if (bounds.outline) hole.context.clip(spotlightOutlinePath(bounds, projection));
      else if (projection)
        hole.context.clip(projectedOpening(bounds.rect, bounds.radius, projection));
      else {
        hole.context.beginPath();
        hole.context.roundRect(
          bounds.rect.x,
          bounds.rect.y,
          bounds.rect.width,
          bounds.rect.height,
          bounds.radius
        );
        hole.context.clip();
      }
    }
    hole.context.fill(
      projection
        ? projectedOpening(rect, corner, projection)
        : new Path2D(sceneSpotlightOpeningPath({ opening: rect, radius: corner }))
    );
  } finally {
    hole.context.restore();
  }
}

function paintMaskTile(
  dim: CanvasRenderingContext2D,
  blur: CanvasRenderingContext2D,
  hole: RenderCanvasLease,
  frames: readonly SceneSpotlightLayer[],
  groups: readonly number[][],
  prefix: Float64Array,
  radius: number,
  tile: SceneSpotlightRect
) {
  const coverage = (
    rect: SceneSpotlightRect,
    corner: number,
    bounds: SceneSpotlightClip | undefined,
    clipped: boolean,
    projection: QuickEditHomography | undefined
  ) => {
    rasterizeMaskOpening(hole, rect, corner, bounds, clipped, projection);
    return hole.context.getImageData(tile.x, tile.y, tile.width, tile.height).data;
  };
  const openings = frames.map((frame) =>
    coverage(
      frame.opening,
      frame.radius,
      sceneSpotlightOpeningClip(frame, frame.clip),
      sceneSpotlightNeedsClip(frame, frame.clip),
      frame.projection
    )
  );
  const protections = frames.map((frame, index) => {
    const rect = frame.protectionOpening ?? frame.opening;
    const corner = frame.protectionRadius ?? frame.radius;
    // Equal geometry also makes opening-clip expansion zero; projection and clipping are shared.
    if (
      rect.x === frame.opening.x &&
      rect.y === frame.opening.y &&
      rect.width === frame.opening.width &&
      rect.height === frame.opening.height &&
      corner === frame.radius
    )
      return openings[index]!;
    return coverage(
      rect,
      corner,
      frame.clip,
      sceneSpotlightNeedsClip(frame, frame.clip),
      frame.projection
    );
  });
  const dimPixels = dim.createImageData(tile.width, tile.height),
    blurPixels = blur.createImageData(tile.width, tile.height);
  const protection = (members: readonly number[], pixel: number) => {
    let sum = 0;
    for (const i of members) sum += ((frames[i]!.presence ?? 1) * protections[i]![pixel]!) / 255;
    return Math.min(1, sum);
  };
  for (let pixel = 3; pixel < dimPixels.data.length; pixel += 4) {
    for (let group = 0; group < groups.length; group++)
      prefix[group + 1] = prefix[group]! * (1 - protection(groups[group]!, pixel));
    let suffix = 1,
      dimCoverage = 0,
      blurCoverage = 0;
    for (let group = groups.length - 1; group >= 0; group--) {
      let groupDim = 0,
        groupBlur = 0;
      for (const i of groups[group]!) {
        const outside = (1 - openings[i]![pixel]! / 255) * prefix[group]! * suffix;
        const weight = frames[i]!.blend?.weight ?? 1;
        groupDim += frames[i]!.dim * weight * outside;
        groupBlur += frames[i]!.blur * weight * outside;
      }
      dimCoverage = Math.max(dimCoverage, groupDim);
      blurCoverage = Math.max(blurCoverage, groupBlur);
      suffix *= 1 - protection(groups[group]!, pixel);
    }
    writeSpotlightCoverage(dimPixels, blurPixels, pixel, dimCoverage, blurCoverage, radius);
  }
  publishSpotlightPixels(dim, blur, dimPixels, blurPixels, tile);
}

/** Blur reads the original scene once; dim follows blur and borders are painted later. */
export function drawSceneSpotlights(
  context: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement | OffscreenCanvas,
  scratch: HTMLCanvasElement | OffscreenCanvas | null,
  frames: readonly SceneSpotlightLayer[],
  resources?: RenderResources,
  acquirePlaybackMasks?: typeof createSceneSpotlightMasks,
  acquireStockMasks?: typeof createSceneSpotlightMasks
) {
  if (
    frames.length <= 1 &&
    !frames[0]?.blend &&
    (!frames[0] || (!frames[0].projection && !sceneSpotlightNeedsClip(frames[0], frames[0].clip)))
  ) {
    drawSceneSpotlight(
      context,
      canvas,
      scratch,
      frames[0] ?? null,
      resources,
      frames[0]?.sharpPaint
    );
    return;
  }
  if (!frames.length) return;
  drawSpotlightLenses(context, canvas, frames, resources);
  const maskFrames = frames.filter((frame) => frame.dim > 0 || frame.blur > 0);
  if (!maskFrames.length) return;
  const acquire = acquirePlaybackMasks ?? acquireStockMasks ?? createSceneSpotlightMasks;
  const masks = acquire(canvas, maskFrames, resources);
  try {
    if (masks.radius > 0) {
      const layer = maskCanvas(canvas, 'spotlight.layer', resources, !acquirePlaybackMasks);
      try {
        drawEdgePaddedBlur(layer.context, canvas, scratch, masks.radius, resources);
        layer.context.globalCompositeOperation = 'destination-in';
        layer.context.drawImage(masks.blur, 0, 0);
        context.drawImage(layer.canvas, 0, 0);
      } finally {
        layer.release();
      }
    }
    context.drawImage(masks.dim, 0, 0);
  } finally {
    masks.dispose();
  }
}

function drawSpotlightLenses(
  context: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement | OffscreenCanvas,
  frames: readonly SceneSpotlightLayer[],
  resources?: RenderResources
) {
  const lenses = frames.filter((frame) => frame.lens && frame.lens.scale > 1);
  if (!lenses.length) return;
  const snapshot =
    lenses.length > 1 ? maskCanvas(canvas, 'spotlight.lens-source', resources) : null;
  try {
    if (snapshot) snapshot.context.drawImage(canvas, 0, 0);
    const source = snapshot?.canvas ?? canvas;
    for (const frame of lenses) {
      const opening = frame.projection
        ? projectedOpening(frame.opening, frame.radius, frame.projection)
        : new Path2D(sceneSpotlightOpeningPath(frame));
      const bounds = frame.projection
        ? projectedLensBounds(frame.opening, frame.projection)
        : frame.opening;
      if (!bounds) continue;
      context.save();
      try {
        if (frame.clip) {
          const clip = frame.clip.outline
            ? spotlightOutlinePath(frame.clip, frame.projection)
            : frame.projection
              ? projectedOpening(frame.clip.rect, frame.clip.radius, frame.projection)
              : new Path2D(
                  sceneSpotlightOpeningPath({
                    opening: frame.clip.rect,
                    radius: frame.clip.radius,
                  })
                );
          context.clip(clip);
        }
        context.clip(opening);
        if (frame.sharpPaint)
          drawSceneLens(context, source, bounds, frame.lens!, frame.radius, frame.sharpPaint);
        else drawSceneLens(context, source, bounds, frame.lens!, frame.radius);
      } finally {
        context.restore();
      }
    }
  } finally {
    snapshot?.release();
  }
}

function projectedLensBounds(rect: SceneSpotlightRect, projection: QuickEditHomography) {
  const points = rectCorners(rect).map((point) => projectQuickEditPoint(projection, point));
  if (points.some((point) => !point)) return null;
  return getCanvasPointsBounds(points.map((point) => point!));
}

/** Rounded openings become a bounded polygon in the same projected space as the window. */
export function projectedOpening(
  rect: SceneSpotlightRect,
  radius: number,
  matrix?: QuickEditHomography
) {
  const path = new Path2D();
  const r = Math.max(0, Math.min(radius, rect.width / 2, rect.height / 2));
  const corners = [
    [rect.x + rect.width - r, rect.y + r],
    [rect.x + rect.width - r, rect.y + rect.height - r],
    [rect.x + r, rect.y + rect.height - r],
    [rect.x + r, rect.y + r],
  ];
  let first = true;
  for (let corner = 0; corner < 4; corner++)
    for (let step = 0; step <= 12; step++) {
      const angle = ((corner - 1 + step / 12) * Math.PI) / 2;
      const local = {
        x: corners[corner]![0]! + r * Math.cos(angle),
        y: corners[corner]![1]! + r * Math.sin(angle),
      };
      const point = matrix ? projectQuickEditPoint(matrix, local) : local;
      if (!point) continue;
      if (first) {
        path.moveTo(point.x, point.y);
        first = false;
      } else path.lineTo(point.x, point.y);
    }
  path.closePath();
  return path;
}

function writeSpotlightCoverage(
  dim: ImageData,
  blur: ImageData,
  pixel: number,
  dimCoverage: number,
  blurCoverage: number,
  radius: number
) {
  dim.data[pixel] = Math.round(255 * dimCoverage);
  blur.data[pixel] = radius ? Math.round((255 * blurCoverage) / radius) : 0;
}
function publishSpotlightPixels(
  dim: CanvasRenderingContext2D,
  blur: CanvasRenderingContext2D,
  dimPixels: ImageData,
  blurPixels: ImageData,
  tile: { x: number; y: number }
) {
  dim.putImageData(dimPixels, tile.x, tile.y);
  blur.putImageData(blurPixels, tile.x, tile.y);
}

function spotlightOutlinePath(
  clip: SceneSpotlightClip,
  projection: QuickEditHomography | undefined
) {
  const path = new Path2D();
  let first = true;
  for (const normalized of clip.outline ?? []) {
    const local = {
      x: clip.rect.x + normalized.x * clip.rect.width,
      y: clip.rect.y + normalized.y * clip.rect.height,
    };
    const point = projection ? projectQuickEditPoint(projection, local) : local;
    if (!point) continue;
    if (first) {
      path.moveTo(point.x, point.y);
      first = false;
    } else path.lineTo(point.x, point.y);
  }
  path.closePath();
  return path;
}
