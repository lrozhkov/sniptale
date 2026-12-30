import { resultAtVisualPhase } from '../visual-anchor';
import { fitQuickEditZoomTransitions } from './zoom';
import { motionBlurSamples } from '../../composition/motion/blur';
import { quickEditFocusType, resolveQuickEditFocusLink } from './focus-layout';
import { evaluateQuickEditCameraAtTime, sampleQuickEditFocusAtTime } from './scene';
import type {
  QuickEditCameraSceneInput,
  QuickEditCameraTransform,
  QuickEditZoomRegion,
} from './types';

function sampleCameraExposure(
  regions: readonly QuickEditZoomRegion[],
  time: number,
  camera: QuickEditCameraTransform,
  single: Array<{ camera: QuickEditCameraTransform; alpha: number }>,
  strength: number,
  start: number,
  end: number,
  scene?: QuickEditCameraSceneInput
) {
  // Stay on the represented side of a hard boundary; never blur a jump into another focus or point.
  const samples = motionBlurSamples(time, strength, start, Math.max(start, end - 1e-9));
  const frames = samples.map((sample) => ({
    camera: evaluateQuickEditCameraAtTime(regions, sample.time, scene),
    alpha: sample.alpha,
  }));
  return frames.some((frame) => !sameQuickEditCamera(frame.camera, camera)) ? frames : single;
}

function keyMotionBlurStrength(key: NonNullable<QuickEditZoomRegion['keys']>[number]): number {
  return key.family === 'zoom' &&
    key.transition !== 'hold' &&
    key.motionBlur?.enabled &&
    key.motionBlur.strength > 0
    ? key.motionBlur.strength
    : 0;
}

function* authoredKeyBlurSpans(
  regions: readonly QuickEditZoomRegion[],
  region: QuickEditZoomRegion
): Generator<{ start: number; end: number; strength: number }> {
  if (region.dormant || quickEditFocusType(region) !== 'zoom') return;
  const keys = region.keys;
  if (!keys || keys.length < 2) return;
  let firstEligible = -1;
  for (let index = 0; index < keys.length - 1; index++) {
    if (keyMotionBlurStrength(keys[index]!) > 0) {
      firstEligible = index;
      break;
    }
  }
  if (firstEligible < 0) return;

  const clock = region.phaseClock;
  let duration: number;
  let enter: QuickEditZoomRegion['enter'];
  let exit: QuickEditZoomRegion['exit'];
  if (clock) {
    if (!(clock.duration > 0) || !(clock.rate > 0)) return;
    duration = clock.duration;
    enter = clock.enter;
    exit = clock.exit;
  } else {
    duration = region.end - region.start;
    if (!(duration > 0)) return;
    const timed = fitQuickEditZoomTransitions(region, duration);
    enter = timed.enter;
    exit = timed.exit;
  }

  const at = (phase: number) =>
    clock
      ? resultAtVisualPhase({ start: region.start, end: region.end, ...clock }, phase)
      : region.start + phase;
  const hasEnter =
    enter.type !== 'none' &&
    enter.duration > 0 &&
    !regions.some(
      (item) =>
        !item.dormant &&
        item.linkTo === region.id &&
        resolveQuickEditFocusLink(regions, item.id)?.target.id === region.id
    );
  const hasExit =
    exit.type !== 'none' && exit.duration > 0 && !resolveQuickEditFocusLink(regions, region.id);
  const interiorStart = hasEnter
    ? Math.max(region.start, Math.min(region.end, at(enter.duration)))
    : region.start;
  const interiorEnd = hasExit
    ? Math.max(region.start, Math.min(region.end, at(duration - exit.duration)))
    : region.end;
  if (!(interiorEnd > interiorStart)) return;

  for (let index = firstEligible; index < keys.length - 1; index++) {
    const from = keys[index]!;
    const strength = keyMotionBlurStrength(from);
    if (!(strength > 0)) continue;
    const to = keys[index + 1]!;
    const start = Math.max(interiorStart, at(from.at * duration));
    const end = Math.min(interiorEnd, at(to.at * duration));
    if (end > start) yield { start, end, strength };
  }
}

/** Active authored outgoing Zoom key blur ranges in global result time, clipped to slice and interior edges. */
export function quickEditMotionBlurKeyRanges(
  regions: readonly QuickEditZoomRegion[]
): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = [];
  for (const region of regions) {
    for (const span of authoredKeyBlurSpans(regions, region)) {
      ranges.push({ start: span.start, end: span.end });
    }
  }
  return ranges;
}

/** One source raster, sampled camera exposure. Outgoing Zoom owns blur across its link and key spans. */
export function quickEditMotionBlurCameras(
  regions: readonly QuickEditZoomRegion[],
  time: number,
  scene?: QuickEditCameraSceneInput
) {
  const camera = evaluateQuickEditCameraAtTime(regions, time, scene);
  const single = [{ camera, alpha: 1 }];
  const phase = sampleQuickEditFocusAtTime(
    regions.filter((region) => quickEditFocusType(region) === 'zoom'),
    time,
    regions
  );
  if (!phase) return single;
  const owner = phase.from ?? phase.to;
  if (!phase.from) {
    for (const span of authoredKeyBlurSpans(regions, owner)) {
      if (time < span.start) break;
      if (time < span.end) {
        return sampleCameraExposure(
          regions,
          time,
          camera,
          single,
          span.strength,
          span.start,
          span.end,
          scene
        );
      }
    }
  }
  const setting = owner.motionBlur?.[phase.phase];
  if (setting?.enabled && setting.strength > 0) {
    const timed = fitQuickEditZoomTransitions(owner, owner.end - owner.start);
    const clock = owner.phaseClock;
    const edge = (phase: number) =>
      resultAtVisualPhase({ start: owner.start, end: owner.end, offset: 0, ...clock }, phase);
    const start = phase.from
      ? phase.from.end
      : phase.phase === 'exit'
        ? clock
          ? Math.max(owner.start, edge(clock.duration - clock.exit.duration))
          : owner.end - timed.exit.duration
        : owner.start;
    const end = phase.from
      ? phase.to.start
      : phase.phase === 'exit'
        ? owner.end
        : clock
          ? Math.min(owner.end, edge(clock.enter.duration))
          : owner.start + timed.enter.duration;
    if (time >= start && time < end) {
      return sampleCameraExposure(
        regions,
        time,
        camera,
        single,
        setting.strength,
        start,
        end,
        scene
      );
    }
  }
  return single;
}

/** Suppresses the exposure during explicit target/gesture overrides as well as static holds. */
export function sameQuickEditCamera(a: QuickEditCameraTransform, b: QuickEditCameraTransform) {
  return (
    JSON.stringify(a.spatial) === JSON.stringify(b.spatial) &&
    Math.abs(a.scale - b.scale) < 1e-7 &&
    Math.abs(a.centerX - b.centerX) < 1e-7 &&
    Math.abs(a.centerY - b.centerY) < 1e-7
  );
}

/** Fast admission for the optional raster path; disabled workspaces retain native rendering. */
export function hasQuickEditMotionBlur(regions: readonly QuickEditZoomRegion[]) {
  for (const region of regions) {
    if (region.dormant || quickEditFocusType(region) !== 'zoom') continue;
    if (
      Object.values(region.motionBlur ?? {}).some(
        (setting) => setting.enabled && setting.strength > 0
      )
    )
      return true;
    if (!authoredKeyBlurSpans(regions, region).next().done) return true;
  }
  return false;
}
