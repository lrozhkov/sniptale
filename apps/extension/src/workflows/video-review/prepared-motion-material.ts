import { isGroup } from '../../features/video/composition/canvas/gpu-preview-plan';
import type {
  GpuPreviewGroup,
  GpuPreviewLayer,
} from '../../features/video/composition/canvas/gpu-preview-types';
import { projectedDensityBound } from '../../features/video/composition/export-enhancement/projection-density';
import {
  invertQuickEditProjection,
  type QuickEditHomography,
} from '../../features/video/composition/motion/spatial-geometry';
import type { PreviewSceneDimensions } from './preview-scene';

const identity: QuickEditHomography = [1, 0, 0, 0, 1, 0, 0, 0, 1];
type Rect = GpuPreviewLayer['rect'];

function cornerDisplacement(a: Rect, b: Rect) {
  const dx = Math.max(Math.abs(a.x - b.x), Math.abs(a.x + a.width - (b.x + b.width)));
  const dy = Math.max(Math.abs(a.y - b.y), Math.abs(a.y + a.height - (b.y + b.height)));
  return Math.hypot(dx, dy);
}

/** The scene builder derives all children from the same artwork, source frame and cursor sample. */
function placementDisplacement(a: GpuPreviewGroup, b: GpuPreviewGroup) {
  if (a.layers.length !== b.layers.length) return Infinity;
  let displacement = 0;
  for (const [index, layer] of a.layers.entries()) {
    const other = b.layers[index]!;
    if (layer.source !== other.source || layer.inverse !== other.inverse) return Infinity;
    displacement = Math.max(displacement, cornerDisplacement(layer.rect, other.rect));
    if (layer.clip && other.clip && layer.clip.shape === other.clip.shape) {
      displacement = Math.max(
        displacement,
        cornerDisplacement(layer.clip.rect, other.clip.rect) +
          Math.abs(layer.clip.radius - other.clip.radius)
      );
    } else if (layer.clip !== other.clip) return Infinity;
  }
  return displacement;
}

function areaFocus(layer: GpuPreviewLayer) {
  const depth = layer.depth;
  if (!depth || depth.planeInverse || depth.frame.focus.length !== 1) return null;
  const focus = depth.frame.focus[0]!;
  return focus.settings.enabled && focus.settings.mode === 'area' ? focus : null;
}

function projectedPlacementFits(
  inverse: QuickEditHomography,
  full: Rect,
  displacement: number,
  physicalScale: number,
  localRaster: boolean
) {
  const forward = invertQuickEditProjection(inverse);
  if (!forward) return false;
  try {
    const materialFits = localRaster
      ? projectedDensityBound(inverse, full) <= 2
      : displacement <= 1;
    return materialFits && displacement * projectedDensityBound(forward, full) * physicalScale <= 1;
  } catch (error) {
    if (error instanceof RangeError) return false;
    throw error;
  }
}

function projectionSamplesBaseLevel(
  inverse: QuickEditHomography,
  { canonical, backing }: PreviewSceneDimensions
) {
  const sx = backing.width / canonical.width;
  const sy = backing.height / canonical.height;
  const [a, b, c, d, e, f, g, h, i] = inverse;
  const pixelInverse: QuickEditHomography = [
    a,
    (b * sx) / sy,
    c * sx,
    (d * sy) / sx,
    e,
    f * sy,
    g / sx,
    h / sy,
    i,
  ];
  // The fragment shader measures the footprint at this pixel and its two neighbors.
  const sampled = { x: 0, y: 0, width: backing.width + 1, height: backing.height + 1 };
  try {
    // log2(1.0001) blends less than 0.04 of an 8-bit channel level from the next mip.
    return projectedDensityBound(pixelInverse, sampled) <= 1.0001;
  } catch (error) {
    if (error instanceof RangeError) return false;
    throw error;
  }
}

function shareRepeatedExposurePlanes(phases: GpuPreviewLayer[]): GpuPreviewLayer[] {
  const planes: GpuPreviewGroup[] = [];
  let shared: GpuPreviewLayer[] | undefined;
  for (const [index, phase] of phases.entries()) {
    const source = phase.source;
    if (!isGroup(source) || source.composition) continue;
    const retained = planes.find(
      (plane) =>
        plane.output.width === source.output.width &&
        plane.output.height === source.output.height &&
        plane.logical.width === source.logical.width &&
        plane.logical.height === source.logical.height &&
        placementDisplacement(plane, source) === 0
    );
    if (!retained) planes.push(source);
    else if (retained !== source) {
      shared ??= [...phases];
      shared[index] = { ...phase, source: retained };
    }
  }
  return shared ?? phases;
}

/** Share stable window material across motion exposures while preserving their projected sampling. */
export function prepareReviewMotionMaterial(
  phases: GpuPreviewLayer[],
  dimensions: PreviewSceneDimensions
): GpuPreviewLayer[] {
  if (phases.length !== 5) return phases;
  const mixed = phases.some((phase) => !phase.depth) && phases.some((phase) => phase.depth);
  const retained = mixed ? shareRepeatedExposurePlanes(phases) : phases;
  const focused = mixed ? retained.filter((phase) => phase.depth) : retained;
  if (focused.length < 2) return retained;
  const centre = focused[Math.floor(focused.length / 2)]!;
  const reference = areaFocus(centre);
  if (!reference || !centre.depth || !isGroup(centre.source)) return retained;
  const { canonical, backing } = dimensions;
  const full = { x: 0, y: 0, ...canonical };
  const raster = centre.source.output;
  const sameRaster = raster.width === backing.width && raster.height === backing.height;
  if (
    !sameRaster &&
    (mixed || raster.width !== canonical.width || raster.height !== canonical.height)
  )
    return retained;
  const physicalScale = Math.max(
    backing.width / canonical.width,
    backing.height / canonical.height
  );
  const materialScale = Math.max(raster.width / canonical.width, raster.height / canonical.height);
  const radiusScale = (24 * canonical.width * materialScale) / 1920;
  let shadeSeparately = !sameRaster;
  for (const phase of focused) {
    const focus = areaFocus(phase);
    if (
      !focus ||
      !isGroup(phase.source) ||
      phase.blend !== 'add' ||
      phase.source.output.width !== raster.width ||
      phase.source.output.height !== raster.height ||
      phase.source.logical.width !== canonical.width ||
      phase.source.logical.height !== canonical.height ||
      cornerDisplacement(phase.rect, full) !== 0 ||
      cornerDisplacement(phase.depth!.window, centre.depth.window) !== 0
    )
      return retained;
    const displacement = placementDisplacement(phase.source, centre.source);
    if (!sameRaster && displacement === 0) continue;
    const a = focus.settings,
      b = reference.settings;
    if (mixed && a.strength * focus.weight * radiusScale >= 1) return retained;
    if (
      sameRaster &&
      (a.x !== b.x ||
        a.y !== b.y ||
        a.width !== b.width ||
        a.softness !== b.softness ||
        Math.abs(a.strength * focus.weight - b.strength * reference.weight) * radiusScale > 0.25)
    ) {
      // A moving focus changes the mip choice, not the window beneath it.
      // Keep full-size and mixed exposures on their original path.
      if (mixed || materialScale >= 1) return retained;
      shadeSeparately = true;
    }

    if (!projectedPlacementFits(phase.inverse, full, displacement, physicalScale, sameRaster))
      return retained;
  }
  if (mixed)
    return retained.map((phase) => {
      if (!phase.depth) return phase;
      if (projectionSamplesBaseLevel(phase.inverse, dimensions)) {
        const { depth: _depth, ...placement } = phase;
        return { ...placement, source: centre.source };
      }
      return phase.source === centre.source ? phase : { ...phase, source: centre.source };
    });
  // The downsampled surface selects its fractional mip from each projected footprint.
  if (shadeSeparately) return phases.map((phase) => ({ ...phase, source: centre.source }));
  // With identity sampling at the same raster, filterLevel() selects the base mip for radii below one texel.
  const radius = reference.settings.strength * reference.weight * radiusScale;
  const material: GpuPreviewGroup =
    radius < 1
      ? centre.source
      : {
          kind: 'group',
          output: raster,
          logical: canonical,
          layers: [{ source: centre.source, rect: full, inverse: identity, depth: centre.depth }],
        };
  return phases.map(({ depth: _depth, ...placement }) => ({ ...placement, source: material }));
}
