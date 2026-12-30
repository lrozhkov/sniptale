import type { PreviewScene } from './preview-scene';

/** Live presentation reserve, sampled when a submitted composition completes. */
export interface PreviewEffectPlaybackPressure {
  resultTime: number;
  readyFrames: number;
  /** Optional test-e2e hold that freezes quality adaptation while preserving the selected tier. */
  holdAdaptation?: boolean;
}

interface QualityInput {
  scene: object;
  scope: object;
  /** Optional stable workload signature so confirmed quality survives timing-only edits. */
  workloadKey?: string;
  /** Optional safe starting level when no confirmed quality exists yet (e.g. heavy GL path). */
  initialLevel?: number;
  signal: AbortSignal;
  resultTime: number;
  fps: number;
  basePixels: number;
  displayPixels: number;
}

interface QualityRun {
  signal: AbortSignal;
  level: number;
  lastResultTime: number;
  lastReserve: number;
  directCost?: boolean;
  pressure: number;
  pressureSustained: boolean;
  pressureDirectMs: number;
  pressureDirectCount: number;
  pressureQueueMs: number;
  trialDirectReferenceMs: number;
  trialQueueReferenceMs: number;
  recovery: number;
  recoveryOutlierSkipped: boolean;
  promotion: number;
  promotionCeiling?: number;
}

interface QualityScope {
  fps: number;
  pixels: number;
  workloadKey?: string;
  confirmedLevel: number | undefined;
  startLevel: number;
  run?: QualityRun;
}

interface ConfirmedWorkload {
  fps: number;
  pixels: number;
  confirmedLevel: number;
}

// Each step keeps the aspect ratio and reduces the linear raster by a quarter.
const AREA_STEP = 0.75 ** 2;
const MAX_LEVEL = 2;
const PRESSURE_SAMPLES = 3;
const RECOVERY_SAMPLES = 4;
const PROMOTION_SAMPLES = 2;
const HEALTHY_RESERVE_FRAMES = 3;
const MAX_CONFIRMED_WORKLOADS = 32;

type SourceSamplingScene = Pick<PreviewScene, 'zoomRegions' | 'clicks'>;

/** Stable source density retains reconstruction headroom and authored magnification. */
export function sourceSamplingDensity(scene: SourceSamplingScene) {
  let density = 1.5;
  for (const region of scene.zoomRegions) {
    if (region.dormant) continue;
    if (!region.border && !region.spotlight) density = Math.max(density, region.transform.scale);
    if (region.spotlight?.effect === 'magnify')
      density = Math.max(density, region.spotlight.magnification ?? 2);
  }
  for (const cue of scene.clicks)
    if (cue.settings.effect === 'magnify')
      density = Math.max(density, cue.settings.magnification ?? 1.6);
  return density;
}

function resetPressure(run: QualityRun) {
  run.pressure = 0;
  run.pressureSustained = false;
  run.pressureDirectMs = 0;
  run.pressureDirectCount = 0;
  run.pressureQueueMs = 0;
}

/** Owns working-raster trials for scalable composition passes, not the display or its inputs. */
export function createPreviewEffectQuality() {
  const scenes = new WeakMap<object, WeakMap<object, QualityScope>>();
  const confirmedWorkloads = new Map<string, ConfirmedWorkload>();
  const sourceDensities = new WeakMap<SourceSamplingScene, number>();
  const rememberWorkload = (
    key: string | undefined,
    fps: number,
    pixels: number,
    confirmedLevel: number
  ) => {
    if (!key) return;
    if (confirmedWorkloads.has(key)) confirmedWorkloads.delete(key);
    else if (confirmedWorkloads.size >= MAX_CONFIRMED_WORKLOADS) {
      const oldest = confirmedWorkloads.keys().next();
      if (!oldest.done) confirmedWorkloads.delete(oldest.value);
    }
    confirmedWorkloads.set(key, { fps, pixels, confirmedLevel });
  };

  return {
    sourceRasterPixelLimit(scene: SourceSamplingScene, basePixels: number | undefined) {
      if (!basePixels || !Number.isFinite(basePixels) || basePixels < 1) return undefined;
      let density = sourceDensities.get(scene);
      if (density === undefined) {
        density = sourceSamplingDensity(scene);
        sourceDensities.set(scene, density);
      }
      return Math.min(Number.MAX_SAFE_INTEGER, Math.ceil(basePixels * density ** 2));
    },
    select(input: QualityInput) {
      const pixels = Math.min(input.basePixels, input.displayPixels);
      if (input.signal.aborted) return { pixelLimit: pixels, sampleGpuWork: false, observe() {} };
      const initialLevel = Math.max(0, Math.min(MAX_LEVEL, Math.floor(input.initialLevel ?? 0)));
      let scopes = scenes.get(input.scene);
      if (!scopes) {
        scopes = new WeakMap();
        scenes.set(input.scene, scopes);
      }
      let scope = scopes.get(input.scope);
      if (
        !scope ||
        scope.fps !== input.fps ||
        scope.pixels !== pixels ||
        scope.workloadKey !== input.workloadKey
      ) {
        const cached = input.workloadKey ? confirmedWorkloads.get(input.workloadKey) : undefined;
        const reusable = cached && cached.fps === input.fps && cached.pixels === pixels;
        const confirmedLevel = reusable ? cached.confirmedLevel : initialLevel > 0 ? undefined : 0;
        scope = {
          fps: input.fps,
          pixels,
          ...(input.workloadKey ? { workloadKey: input.workloadKey } : {}),
          confirmedLevel,
          startLevel: confirmedLevel ?? initialLevel,
        };
        scopes.set(input.scope, scope);
      }
      let run = scope.run;
      if (!run || run.signal !== input.signal) {
        run = {
          signal: input.signal,
          level: scope.confirmedLevel ?? scope.startLevel,
          lastResultTime: -Infinity,
          lastReserve: 0,
          pressure: 0,
          pressureSustained: false,
          pressureDirectMs: 0,
          pressureDirectCount: 0,
          pressureQueueMs: 0,
          trialDirectReferenceMs: 0,
          trialQueueReferenceMs: 0,
          recovery: 0,
          recoveryOutlierSkipped: false,
          promotion: 0,
        };
        scope.run = run;
      }
      const level = run.level;
      const period = 1000 / input.fps;
      const unconfirmed = scope.confirmedLevel === undefined || level > scope.confirmedLevel;
      return {
        pixelLimit: Math.max(1, Math.floor(pixels * AREA_STEP ** level)),
        sampleGpuWork: unconfirmed || run.lastReserve < HEALTHY_RESERVE_FRAMES || run.pressure > 0,
        observe(
          durationMs: number,
          playback: PreviewEffectPlaybackPressure,
          gpuMs?: number | null
        ) {
          if (
            playback.holdAdaptation === true ||
            input.signal.aborted ||
            scopes.get(input.scope) !== scope ||
            scope.run !== run ||
            run.level !== level ||
            input.resultTime <= run.lastResultTime ||
            !Number.isFinite(durationMs) ||
            (gpuMs != null && !Number.isFinite(gpuMs)) ||
            !Number.isFinite(playback.resultTime)
          )
            return;
          run.lastResultTime = input.resultTime;
          run.lastReserve = playback.readyFrames;
          if (gpuMs === null) {
            // A healthy reserve needs no direct timing. A skipped measurement
            // neither advances nor bridges a sequence of measured pressure.
            resetPressure(run);
            run.recovery = 0;
            run.recoveryOutlierSkipped = false;
            run.promotion = 0;
            return;
          }
          const directCost = gpuMs !== undefined;
          const modeChanged = run.directCost !== undefined && run.directCost !== directCost;
          // Queue completion includes earlier submissions. Treat queue-only cost as pressure
          // only when the consumer actually needs this sample and lacks a ready reserve.
          // Direct GPU timing isolates this frame's shader work, so a frame exceeding the
          // frame period counts as pressure before the pre-transition reserve collapses.
          const nearDeadline =
            input.resultTime <= playback.resultTime + (playback.readyFrames + 1.5) / input.fps;
          const cost = gpuMs ?? durationMs;
          const budget = gpuMs === undefined ? period : period * 0.8;
          const reserveLow = nearDeadline && playback.readyFrames <= 1;
          const emptyQueueBacklog =
            nearDeadline && playback.readyFrames === 0 && durationMs > period * 2;
          const sustainedQueuePressure = emptyQueueBacklog && (!directCost || cost > period * 0.45);
          const pressured = directCost
            ? cost > period || (cost > budget && reserveLow) || sustainedQueuePressure
            : durationMs > period && reserveLow;
          if (modeChanged) {
            // Preserve a homogeneous sustained empty-queue backlog streak across
            // direct/fallback alternation while keeping unit-pure cost accumulators
            // and resetting ambiguous or non-sustained pressure switches.
            if (!(run.pressure > 0 && run.pressureSustained && sustainedQueuePressure)) {
              resetPressure(run);
            }
            run.promotion = 0;
          }
          run.directCost = directCost;
          if (pressured) {
            run.pressure++;
            run.pressureSustained =
              run.pressure === 1
                ? sustainedQueuePressure
                : run.pressureSustained && sustainedQueuePressure;
            run.pressureQueueMs += durationMs;
            if (directCost) {
              run.pressureDirectMs += cost;
              run.pressureDirectCount++;
            }
          } else {
            resetPressure(run);
          }
          // An unconfirmed safe start can promote back to full quality on fast GPUs
          // when measured work leaves headroom for the next larger raster (1 / AREA_STEP ~= 1.78x).
          const canPromote =
            scope.confirmedLevel === undefined &&
            level > 0 &&
            (run.promotionCeiling === undefined || level - 1 > run.promotionCeiling);
          const promotable =
            canPromote &&
            !pressured &&
            (directCost
              ? cost <= period * 0.45 && durationMs <= period
              : durationMs <= period * 0.45 && playback.readyFrames >= 2);
          run.promotion = promotable ? run.promotion + 1 : 0;
          if (run.promotion >= PROMOTION_SAMPLES) {
            run.level--;
            resetPressure(run);
            run.trialDirectReferenceMs = 0;
            run.trialQueueReferenceMs = 0;
            run.recovery = 0;
            run.recoveryOutlierSkipped = false;
            run.promotion = 0;
            return;
          }
          // Two overlapping submissions can recover throughput without each fence
          // fitting one frame period. Confirm when reserve and cost recover, or when
          // measured execution drops cleanly inside the frame budget, comparing each
          // signal only against its own unit-pure trial reference.
          const hasTrialReference = run.trialDirectReferenceMs > 0 || run.trialQueueReferenceMs > 0;
          const recovered = hasTrialReference
            ? directCost
              ? run.trialDirectReferenceMs > 0
                ? (playback.readyFrames >= 2 &&
                    cost <= Math.max(budget, run.trialDirectReferenceMs * 0.8)) ||
                  (cost <= budget &&
                    cost <= run.trialDirectReferenceMs * 0.8 &&
                    durationMs <= period)
                : (playback.readyFrames >= 2 &&
                    cost <= budget &&
                    durationMs <= Math.max(period, run.trialQueueReferenceMs * 0.8)) ||
                  (cost <= budget &&
                    durationMs <= period * 0.8 &&
                    durationMs <= run.trialQueueReferenceMs * 0.8)
              : run.trialQueueReferenceMs > 0 &&
                ((playback.readyFrames >= 2 &&
                  durationMs <= Math.max(period, run.trialQueueReferenceMs * 0.8)) ||
                  (playback.readyFrames >= 1 &&
                    durationMs <= period * 0.8 &&
                    durationMs <= run.trialQueueReferenceMs * 0.8))
            : scope.confirmedLevel === undefined &&
              !pressured &&
              (directCost
                ? cost <= period && durationMs <= period
                : durationMs <= period && playback.readyFrames >= 1);
          // During downgrade confirmation, skip at most one overlapping queue-only
          // fence outlier when recovery is already underway and the ready reserve
          // remains healthy; do not count the outlier toward recovery or promotion.
          const skipQueueOutlier =
            !recovered &&
            unconfirmed &&
            hasTrialReference &&
            !directCost &&
            !pressured &&
            run.recovery > 0 &&
            !run.recoveryOutlierSkipped &&
            playback.readyFrames >= HEALTHY_RESERVE_FRAMES;
          if (recovered) {
            run.recovery++;
          } else if (skipQueueOutlier) {
            run.recoveryOutlierSkipped = true;
          } else {
            run.recovery = 0;
            run.recoveryOutlierSkipped = false;
          }
          const requiredRecovery =
            scope.confirmedLevel === undefined && level === 0
              ? PROMOTION_SAMPLES
              : RECOVERY_SAMPLES;
          if (unconfirmed && run.recovery >= requiredRecovery) {
            scope.confirmedLevel = level;
            rememberWorkload(scope.workloadKey, scope.fps, scope.pixels, level);
          }
          if (run.pressure >= PRESSURE_SAMPLES && level < MAX_LEVEL) {
            if (run.promotionCeiling === undefined || level > run.promotionCeiling) {
              run.promotionCeiling = level;
            }
            run.trialDirectReferenceMs =
              run.pressureDirectCount > 0 ? run.pressureDirectMs / run.pressureDirectCount : 0;
            run.trialQueueReferenceMs = run.pressureQueueMs / run.pressure;
            run.level++;
            resetPressure(run);
            run.recovery = 0;
            run.recoveryOutlierSkipped = false;
            run.promotion = 0;
          }
        },
      };
    },
  };
}
