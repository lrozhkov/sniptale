import type { PreviewScene } from './preview-scene';

/** Live presentation reserve, sampled when a submitted composition completes. */
export interface PreviewEffectPlaybackPressure {
  resultTime: number;
  readyFrames: number;
}

interface QualityInput {
  scene: object;
  scope: object;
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
  pressureMs: number;
  trialReferenceMs: number;
  recovery: number;
}

interface QualityScope {
  fps: number;
  pixels: number;
  confirmedLevel: number;
  run?: QualityRun;
}

// Each step keeps the aspect ratio and reduces the linear raster by a quarter.
const AREA_STEP = 0.75 ** 2;
const MAX_LEVEL = 2;
const PRESSURE_SAMPLES = 3;
const RECOVERY_SAMPLES = 4;

type SourceSamplingScene = Pick<PreviewScene, 'zoomRegions' | 'clicks'>;

/** Stable source density retains reconstruction headroom and authored magnification. */
function sourceSamplingDensity(scene: SourceSamplingScene) {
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

/** Owns working-raster trials for scalable composition passes, not the display or its inputs. */
export function createPreviewEffectQuality() {
  const scenes = new WeakMap<object, WeakMap<object, QualityScope>>();
  const sourceDensities = new WeakMap<SourceSamplingScene, number>();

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
      let scopes = scenes.get(input.scene);
      if (!scopes) {
        scopes = new WeakMap();
        scenes.set(input.scene, scopes);
      }
      let scope = scopes.get(input.scope);
      if (!scope || scope.fps !== input.fps || scope.pixels !== pixels) {
        scope = { fps: input.fps, pixels, confirmedLevel: 0 };
        scopes.set(input.scope, scope);
      }
      let run = scope.run;
      if (!run || run.signal !== input.signal) {
        run = {
          signal: input.signal,
          level: scope.confirmedLevel,
          lastResultTime: -Infinity,
          lastReserve: 0,
          pressure: 0,
          pressureMs: 0,
          trialReferenceMs: 0,
          recovery: 0,
        };
        scope.run = run;
      }
      const level = run.level;
      const period = 1000 / input.fps;
      return {
        pixelLimit: Math.max(1, Math.floor(pixels * AREA_STEP ** level)),
        sampleGpuWork: level > scope.confirmedLevel || run.lastReserve <= 2,
        observe(
          durationMs: number,
          playback: PreviewEffectPlaybackPressure,
          gpuMs?: number | null
        ) {
          if (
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
            run.pressure = 0;
            run.pressureMs = 0;
            run.recovery = 0;
            return;
          }
          const directCost = gpuMs !== undefined;
          if (run.directCost !== undefined && run.directCost !== directCost) {
            run.pressure = 0;
            run.pressureMs = 0;
            run.trialReferenceMs = 0;
            run.recovery = 0;
          }
          run.directCost = directCost;
          // Queue completion includes earlier submissions. Treat it as pressure only
          // when the consumer actually needs this sample and lacks a ready reserve.
          const nearDeadline = input.resultTime <= playback.resultTime + 1 / input.fps;
          const cost = gpuMs ?? durationMs;
          const budget = gpuMs === undefined ? period : period * 0.8;
          const pressured =
            durationMs > period && cost > budget && nearDeadline && playback.readyFrames <= 1;
          run.pressure = pressured ? run.pressure + 1 : 0;
          run.pressureMs = pressured ? run.pressureMs + cost : 0;
          // Two overlapping submissions can recover throughput without each fence
          // fitting one frame period. Require both a reserve and a material cost decrease.
          const recovered =
            playback.readyFrames >= 2 && cost <= Math.max(budget, run.trialReferenceMs * 0.8);
          run.recovery = recovered ? run.recovery + 1 : 0;
          if (level > scope.confirmedLevel && run.recovery >= RECOVERY_SAMPLES) {
            scope.confirmedLevel = level;
          }
          if (run.pressure >= PRESSURE_SAMPLES && level < MAX_LEVEL) {
            run.trialReferenceMs = run.pressureMs / run.pressure;
            run.level++;
            run.pressure = 0;
            run.pressureMs = 0;
            run.recovery = 0;
          }
        },
      };
    },
  };
}
