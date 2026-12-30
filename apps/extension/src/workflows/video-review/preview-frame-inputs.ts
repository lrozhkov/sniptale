import type { GpuPreviewRasterProgram } from '../../features/video/composition/canvas/gpu-preview-types';
import {
  reviewCutTransitionAt,
  type ReviewCutTransitionPlan,
} from '../../features/video/review/cuts';
import {
  quickEditWebcamFrameAt,
  type QuickEditWebcam,
} from '../../features/video/review/advanced/webcam';
import {
  reviewCutTransitionResultTimes,
  supportsPreparedReviewCutSide,
} from './cut-transition-frames';
import { compileSourceImageFilters } from '../../features/image-filters/plan';
import type { ReviewSequence } from '../../features/video/review/montage/model';
import { overrideAppearance } from '../../features/video/review/montage/appearance';
import { resolveQuickEditSourceStyleSliceAtTime } from '../../features/video/review/advanced/source-style';
import { planQuickEditSourceStyleTransitions } from '../../features/video/review/advanced/source-style-transitions';
import {
  resolveGlTransition,
  type GlTransitionSelection,
} from '../../features/video/project/transition/gl-catalog';
import type { PreviewScene } from './preview-scene';
import type { QuickPreviewPreferences } from '../../features/video/preview/quick-preferences';
import {
  evaluateQuickEditBorderKeyAtPhase,
  evaluateQuickEditFocusPhase,
  evaluateQuickEditSpatialKeyAtPhase,
  evaluateQuickEditSpotlightKeyAtPhase,
} from '../../features/video/review/advanced/focus-keyframes';
import type { QuickEditZoomRegion } from '../../features/video/review/advanced/types';

import {
  hasReviewPreviewSourceFilters,
  resolveReviewPreviewSceneForSlice,
  resolveReviewPreviewStyleTransitionAtTime,
} from './preview-source-style';

/** Cut and style endpoints sample a finished source instead of a playback group. */
export function canPresentReviewPlaybackGroup(
  scene: Pick<PreviewScene, 'sourceStyles'>,
  hasTransition: boolean
) {
  return !hasTransition && !scene.sourceStyles?.length;
}

/** Optional immutable output range. Current quality must use the live composition. */
export function planReviewFixedRangeUse(args: {
  scene: PreviewScene;
  cuts: readonly ReviewCutTransitionPlan[];
  rasterPreset: QuickPreviewPreferences['rasterPreset'];
  pausedResultTime: number;
  interactiveCamera: boolean;
}) {
  const { scene, cuts, rasterPreset, pausedResultTime, interactiveCamera } = args;
  if (
    rasterPreset === 'current' ||
    interactiveCamera ||
    scene.outerFadePlan?.segments.some((segment) => segment.name !== 'main') ||
    scene.comments.some((comment) => !comment.renderToVideo)
  )
    return;
  const transition = cuts.find(
    (plan) =>
      plan.type === 'gl' &&
      plan.seam + plan.after > pausedResultTime &&
      plan.seam - plan.before < pausedResultTime + 4
  );
  if (transition) return { transition, firstUse: transition.seam - transition.before };
}

export type ReviewPreviewCameraSample = NonNullable<ReturnType<typeof quickEditWebcamFrameAt>>;

type CameraInput =
  | { readonly kind: 'metadata'; readonly assetId: string }
  | {
      readonly kind: 'sample';
      readonly assetId: string;
      readonly sample: ReviewPreviewCameraSample;
      readonly program?: ReviewPreviewGpuProgramUse;
    };

export interface ReviewPreviewFrameInputs {
  readonly sourceTime: number;
  readonly resultTime: number;
  readonly camera: CameraInput | null;
  readonly transition: ReturnType<typeof reviewCutTransitionAt>;
}

/** Declare the exact media inputs to the composition before any decoder can advance. */
export function planReviewPreviewFrameInputs(
  sourceTime: number,
  resultTime: number,
  webcam: { settings: QuickEditWebcam; duration: number | undefined } | undefined,
  transition: ReviewPreviewFrameInputs['transition']
): ReviewPreviewFrameInputs {
  let camera: CameraInput | null = null;
  if (webcam?.settings.enabled) {
    const { settings, duration } = webcam;
    if (duration === undefined) camera = { kind: 'metadata', assetId: settings.assetId };
    else {
      const sample = quickEditWebcamFrameAt(settings, sourceTime, duration, resultTime);
      if (sample)
        camera = {
          kind: 'sample',
          assetId: settings.assetId,
          ...(!settings.mirrored ? { program: rasterProgramUse('masked-video', resultTime) } : {}),
          sample: {
            time: sample.time,
            placement: { ...sample.placement },
            ...(sample.crop ? { crop: { ...sample.crop } } : {}),
          },
        };
    }
  }
  return { sourceTime, resultTime, camera, transition };
}

/** Fixed endpoint preparation can use the accepted samples without another source pass. */
export function canPrepareReviewFrameJoin(inputs: ReviewPreviewFrameInputs, scene: PreviewScene) {
  return (
    inputs.transition !== null &&
    !inputs.camera &&
    !scene.webcam?.enabled &&
    supportsPreparedReviewCutSide(inputs.transition.plan, scene) &&
    !hasReviewPreviewSourceFilters(scene)
  );
}

interface ConfigurationBoundary {
  readonly kind:
    | 'cut'
    | 'speed-exit'
    | ReviewCutTransitionPlan['type']
    | 'effect-entry'
    | 'effect-exit';
  readonly time: number;
}

/** A retained source sample can warm configuration, but cannot stand in for a new media input. */
export function planReviewPreviewConfiguration<T extends ConfigurationBoundary>(
  boundaries: readonly T[],
  scene: Pick<PreviewScene, 'annotationEffects'>,
  resultTime: number,
  fps: number,
  lead: number,
  claimed: (boundary: T) => boolean
) {
  if (scene.annotationEffects?.lane.enabled) return;
  const period = 1 / fps;
  const key = boundaries.find(
    (boundary) =>
      boundary.kind !== 'gl' &&
      boundary.kind !== 'speed-exit' &&
      boundary.time >= resultTime + period * 2 &&
      boundary.time <= resultTime + lead &&
      !claimed(boundary)
  );
  return key ? { key, firstUse: key.time, resultTime: key.time + period / 2 } : undefined;
}

/** Program-only inputs have their own declaration; full configuration needs accepted media. */
export function canPrepareReviewPreviewConfigurationTransition(
  plan: ReviewCutTransitionPlan | undefined,
  endpointsReady: boolean
) {
  return !plan || (plan.type !== 'gl' && endpointsReady);
}

/** Start program-only work within the same lead on the shared device. */
export const REVIEW_GPU_PROGRAM_PREPARATION_LEAD = 3;

const SOURCE_FILTER_PROGRAM_KEY = Object.freeze({});
const SOURCE_FILTER_BLOOM_PROGRAM_KEY = Object.freeze({});
export type ReviewPreviewGpuProgramUse = {
  readonly key: object;
  readonly firstUse: number;
} & (
  | {
      readonly kind: 'source-filter';
      readonly includeBloom: boolean;
      readonly playbackPlane?: true;
    }
  | { readonly kind: 'transition'; readonly selection: GlTransitionSelection }
  | { readonly kind: 'raster-pipeline'; readonly variant: GpuPreviewRasterProgram }
);

const rasterProgramKeys: Record<GpuPreviewRasterProgram, object> = {
  border: Object.freeze({}),
  'masked-video': Object.freeze({}),
  'raster-effects': Object.freeze({}),
  'masked-raster-effects': Object.freeze({}),
};

function rasterProgramUse(
  variant: GpuPreviewRasterProgram,
  firstUse: number
): ReviewPreviewGpuProgramUse {
  return { kind: 'raster-pipeline', variant, key: rasterProgramKeys[variant], firstUse };
}

/** Optional program readiness can start at the first eligible key span, before any raster exists. */
function firstRasterProgramUse(region: QuickEditZoomRegion, uses: (phase: number) => boolean) {
  const clock = region.phaseClock ?? region.spatialClock ?? region.borderClock;
  const duration = clock?.duration ?? region.end - region.start;
  const points = [region.start, region.end];
  for (const key of region.keys ?? []) {
    const time = region.start + (key.at * duration - (clock?.offset ?? 0)) / (clock?.rate ?? 1);
    if (time > region.start && time < region.end) points.push(time);
  }
  points.sort((a, b) => a - b);
  for (let index = 0; index < points.length - 1; index++) {
    const start = points[index]!;
    const end = points[index + 1]!;
    if (
      [start, (start + end) / 2, end - Math.min(1e-6, (end - start) / 2)].some((time) =>
        uses(evaluateQuickEditFocusPhase(region, time))
      )
    )
      return start;
  }
}

function planReviewRasterProgramUses(scene: PreviewScene): ReviewPreviewGpuProgramUse[] {
  const result: ReviewPreviewGpuProgramUse[] = [];
  const offer = (variant: GpuPreviewRasterProgram, firstUse: number | undefined) => {
    if (firstUse !== undefined && Number.isFinite(firstUse) && firstUse >= 0)
      result.push(rasterProgramUse(variant, firstUse));
  };
  for (const region of scene.zoomRegions) {
    if (region.dormant || region.end <= region.start) continue;
    if (region.border)
      offer(
        'border',
        firstRasterProgramUse(
          region,
          (phase) => evaluateQuickEditBorderKeyAtPhase(region, phase).style !== 'dotted'
        )
      );
    if (region.spotlight)
      offer(
        'masked-raster-effects',
        firstRasterProgramUse(region, (phase) => {
          const value = evaluateQuickEditSpotlightKeyAtPhase(region, phase);
          const samples = !value
            ? []
            : value.kind === 'single'
              ? [value.spotlight]
              : [value.from, value.to];
          return samples.some(
            (sample) => sample.effect === 'magnify' && (sample.magnification ?? 2) > 1
          );
        })
      );
    if (region.depthOfField || region.keys?.some((key) => key.family === '3d' && key.depthOfField))
      offer(
        'raster-effects',
        firstRasterProgramUse(region, (phase) => {
          const depth = evaluateQuickEditSpatialKeyAtPhase(region, phase).depthOfField;
          return depth?.enabled === true && depth.strength > 0;
        })
      );
  }
  for (const cue of scene.clicks) {
    if (
      !cue.gesture &&
      cue.settings.effect === 'magnify' &&
      cue.end > cue.start &&
      Number.isFinite(cue.settings.magnification ?? 1.6) &&
      (cue.settings.magnification ?? 1.6) > 1
    )
      offer('raster-effects', cue.start);
  }
  return result.sort((a, b) => a.firstUse - b.firstUse);
}

export interface ReviewPreviewStyleMaterialUse {
  readonly sliceIndex: number;
  readonly firstUse: number;
}

export interface ReviewPreviewSceneResourceUses {
  readonly gpuPrograms: readonly ReviewPreviewGpuProgramUse[];
  readonly styleMaterials: readonly ReviewPreviewStyleMaterialUse[];
}

function filterPrograms(scene: PreviewScene) {
  const programs = new WeakMap<
    NonNullable<PreviewScene['sourceFilters']>,
    'base' | 'bloom' | 'none'
  >();
  return (stack: PreviewScene['sourceFilters']) => {
    if (!stack) return 'none';
    let kind = programs.get(stack);
    if (!kind) {
      const program = compileSourceImageFilters(stack, scene.source, 0, { fuseBloom: true });
      kind = program.steps.some((step) => step.kind === 'kawase-bloom')
        ? 'bloom'
        : program.steps.length
          ? 'base'
          : 'none';
      programs.set(stack, kind);
    }
    return kind;
  };
}

/** Layer programs are advisory. A join can need its incoming source before the clip starts. */
function sequencePrograms(
  sequence: ReviewSequence,
  programs: ReviewPreviewGpuProgramUse[],
  programFor: ReturnType<typeof filterPrograms>
) {
  const starts = new Map<boolean, number>();
  const offer = (stack: PreviewScene['sourceFilters'], time: number) => {
    const kind = programFor(stack);
    if (kind === 'none') return;
    const bloom = kind === 'bloom';
    starts.set(bloom, Math.min(starts.get(bloom) ?? Infinity, Math.max(0, time)));
  };
  for (const track of sequence.tracks) {
    if (!track.visible || track.styleHidden) continue;
    const lead = new Map(track.joins.map((join) => [join.rightId, join.settings.before]));
    for (const clip of track.clips) {
      if (clip.cut) continue;
      const base = overrideAppearance(track.appearance, clip.appearance);
      offer(base.sourceFilters, clip.start - (lead.get(clip.id) ?? 0));
    }
    for (const style of track.styles)
      offer(style.appearance.sourceFilters ?? undefined, style.start);
  }
  for (const [includeBloom, firstUse] of starts) {
    programs.push({
      kind: 'source-filter',
      key: includeBloom ? SOURCE_FILTER_BLOOM_PROGRAM_KEY : SOURCE_FILTER_PROGRAM_KEY,
      firstUse,
      includeBloom,
      playbackPlane: true,
    });
  }
}

/** The actual composition clock determines each device or artwork resource's first use. */
export function planReviewSceneResourceUses(
  scene: PreviewScene,
  cuts: readonly ReviewCutTransitionPlan[],
  sequence?: ReviewSequence
): ReviewPreviewSceneResourceUses {
  const hasFilters = hasReviewPreviewSourceFilters(scene);
  const styles = scene.sourceStyles;
  const styleWindows = planQuickEditSourceStyleTransitions(styles ?? []);
  const hasGl =
    cuts.some((cut) => cut.type === 'gl') ||
    styleWindows.some((window) => window.transition.type === 'gl');
  const rasterPrograms = planReviewRasterProgramUses(scene);
  const programFor = filterPrograms(scene);
  if (sequence) {
    sequencePrograms(sequence, rasterPrograms, programFor);
    rasterPrograms.sort((a, b) => a.firstUse - b.firstUse);
  }
  if (!hasFilters && !hasGl && !styles?.length)
    return { gpuPrograms: rasterPrograms, styleMaterials: [] };
  const times = new Set([0]);
  if (styles?.length) {
    for (const slice of styles) {
      times.add(slice.start);
      times.add(slice.end);
    }
    for (const window of styleWindows) {
      times.add(window.start);
      times.add(window.end);
      if (window.transition.type === 'fade-black') times.add(window.start + window.duration / 2);
    }
  }
  for (const cut of cuts) {
    times.add(cut.seam - cut.before);
    times.add(cut.seam);
    times.add(cut.seam + cut.after);
  }
  const sliceAt = (time: number) => resolveQuickEditSourceStyleSliceAtTime(styles ?? [], time);
  const sliceIndices = new Map((styles ?? []).map((slice, index) => [slice, index]));
  const gpuPrograms: ReviewPreviewGpuProgramUse[] = rasterPrograms;
  const styleMaterials: ReviewPreviewStyleMaterialUse[] = [];
  let previousMaterials = new Set<number>();
  let previous: 'base' | 'bloom' | 'none' = 'none';
  let previousTransition: ReturnType<typeof resolveGlTransition> | undefined;
  for (const firstUse of [...times].sort((a, b) => a - b)) {
    if (!Number.isFinite(firstUse) || firstUse < 0) continue;
    const cut = reviewCutTransitionAt(firstUse, cuts);
    const style = !cut ? resolveReviewPreviewStyleTransitionAtTime(scene, firstUse) : null;
    const endpointTimes = cut
      ? (reviewCutTransitionResultTimes(cut, firstUse) ?? [firstUse])
      : undefined;
    const slices = endpointTimes
      ? endpointTimes.map(sliceAt)
      : style
        ? style.transition.type === 'fade-black'
          ? [style.beforeMidpoint ? style.fromSlice : style.toSlice]
          : [style.fromSlice, style.toSlice]
        : [sliceAt(firstUse)];
    // Video-only joins use both raw filter inputs but only the current decorated scene.
    const materialSlices = cut
      ? cut.plan.scope !== 'video' && cut.plan.type !== 'fade-black'
        ? [sliceAt(firstUse), ...slices]
        : [sliceAt(firstUse)]
      : slices;
    const currentMaterials = new Set<number>();
    for (const slice of materialSlices) {
      const sliceIndex = slice ? sliceIndices.get(slice) : undefined;
      if (sliceIndex === undefined || currentMaterials.has(sliceIndex)) continue;
      currentMaterials.add(sliceIndex);
      if (!previousMaterials.has(sliceIndex)) styleMaterials.push({ sliceIndex, firstUse });
    }
    previousMaterials = currentMaterials;
    const active = hasFilters
      ? slices.map((slice) =>
          programFor(resolveReviewPreviewSceneForSlice(scene, slice).sourceFilters)
        )
      : [];
    const kind = active.includes('bloom') ? 'bloom' : active.includes('base') ? 'base' : 'none';
    if (kind !== previous && kind !== 'none')
      gpuPrograms.push({
        kind: 'source-filter',
        key: kind === 'bloom' ? SOURCE_FILTER_BLOOM_PROGRAM_KEY : SOURCE_FILTER_PROGRAM_KEY,
        firstUse,
        includeBloom: kind === 'bloom',
      });
    previous = kind;
    const selection =
      cut?.plan.type === 'gl'
        ? cut.plan.selection
        : style?.transition.type === 'gl'
          ? style.transition.selection
          : undefined;
    const descriptor = selection ? resolveGlTransition(selection) : undefined;
    if (descriptor && selection && descriptor !== previousTransition)
      gpuPrograms.push({ kind: 'transition', key: descriptor, firstUse, selection });
    previousTransition = descriptor;
  }
  return { gpuPrograms: gpuPrograms.sort((a, b) => a.firstUse - b.firstUse), styleMaterials };
}
