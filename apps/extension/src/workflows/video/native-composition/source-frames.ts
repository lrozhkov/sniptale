import { resolveVideoClipSourceSample } from '../../../features/video/project/timeline/rate';
import type { PreviewSourceDemand } from '../preview-source';
import type {
  VideoCompositionFrame,
  VideoCompositionVisualLayer,
} from '../../../features/video/composition/types';
import type { VideoCompositionFrameSource } from '../../../features/video/composition/draw/media-source';
import { getVideoClipSourceTime } from '../../../features/video/project/timeline';
import type { PreviewSceneRenderInput, PreviewSceneSourceFrames } from './types';
export type { PreviewSceneSourceFrames } from './types';
import type { resolveVideoCompositionRenderPasses } from '../../../features/video/composition/timeline/render';

type Passes = ReturnType<typeof resolveVideoCompositionRenderPasses>;
type VideoLayer = Extract<VideoCompositionVisualLayer, { kind: 'video' }>;
function videoLayers(layers: readonly VideoCompositionVisualLayer[]): VideoLayer[] {
  return layers
    .flatMap((layer) =>
      layer.kind === 'video'
        ? [layer]
        : layer.kind === 'effect' && layer.sourceAttachment
          ? [layer.sourceAttachment.owner]
          : []
    )
    .filter((layer): layer is VideoLayer => layer.kind === 'video');
}
/** The clip's physical source intent is identical for actual composition and readiness. */
export function createNativePreviewSourceDemand(
  clip: VideoLayer['clip'],
  time: number,
  id: string,
  url: string,
  rangeFallback?: 'first' | 'last',
  projectFps?: number,
  fixedPose?: number
): PreviewSourceDemand {
  const {
    time: sourceTime,
    held,
    rangeStart,
    rangeEnd,
  } = resolveVideoClipSourceSample(clip, time, projectFps);
  return {
    id,
    url,
    cursor: fixedPose === undefined ? 'clip:' + clip.id : 'pose:' + fixedPose + ':' + clip.id,
    time: sourceTime,
    rangeStart,
    rangeEnd,
    ...(rangeFallback
      ? { rangeFallback: held ? 'last' : rangeFallback }
      : held && sourceTime === rangeEnd
        ? { endpoint: 'retained-end' }
        : { holdEnd: true }),
  };
}

export { samePreviewSourceSample as sameNativePreviewSourceDemand } from '../preview-source';

/** Each leaf belongs to a concrete output and exposes the same resolved frame objects to drawing. */
interface NativeSourceExposure {
  fixed?: boolean;
  time: number;
  passes: Passes;
  fallback?: 'first' | 'last' | undefined;
}

/** Only a placement sampled at multiple poses needs a separate stationary read head. */
function overlappingExposureClips(exposures: readonly NativeSourceExposure[]) {
  const multiple = new Set<string>();
  if (!exposures.some((exposure) => exposure.fixed)) return multiple;
  const first = new Map<string, number>();
  for (const { passes, time } of exposures) {
    for (const frame of [passes.overlayFrame, ...passes.visualPasses.map((pass) => pass.frame)]) {
      for (const { clipId } of videoLayers([...frame.visualLayers, ...frame.effectInputLayers])) {
        if (!first.has(clipId)) first.set(clipId, time);
        else if (first.get(clipId) !== time) multiple.add(clipId);
      }
    }
  }
  return multiple;
}

/** Describe the exact decoder positions and bind each rendered leaf to its requested samples. */
export function declareNativeSourceExposures(
  input: PreviewSceneRenderInput,
  exposures: readonly NativeSourceExposure[]
) {
  const timelineFps = input.sourceRuntime?.timelineFps ?? input.project.fps;
  const demands: PreviewSourceDemand[] = [];
  const declared = new Map<string, string>();
  type Keys = Map<Pick<VideoCompositionFrame, 'visualLayers'>, Map<string, string>>;
  const keysForExposure: Keys[] = [];
  const keyFor = (layer: VideoLayer, time: number) =>
    JSON.stringify([
      layer.clipId,
      layer.clip.assetId,
      getVideoClipSourceTime(layer.clip, time, timelineFps),
    ]);
  const multiple = overlappingExposureClips(exposures);
  for (const { passes, time, fallback, fixed } of exposures) {
    const keys: Keys = new Map();
    keysForExposure.push(keys);
    const contexts = [{ frame: passes.overlayFrame, time }, ...passes.visualPasses];
    for (const context of contexts) {
      let frameKeys = keys.get(context.frame);
      if (!frameKeys) {
        frameKeys = new Map();
        keys.set(context.frame, frameKeys);
      }
      for (const layer of videoLayers([
        ...context.frame.visualLayers,
        ...context.frame.effectInputLayers,
      ])) {
        const key = keyFor(layer, context.time);
        if (frameKeys.has(key)) continue;
        const url = input.assetUrls?.[layer.clip.assetId];
        if (!url) return undefined;
        const fixedPose = fixed && multiple.has(layer.clipId) ? time : undefined;
        const demand = createNativePreviewSourceDemand(
          layer.clip,
          context.time,
          '',
          url,
          fallback,
          timelineFps,
          fixedPose
        );
        const identity = JSON.stringify(demand);
        let id = declared.get(identity);
        if (id === undefined) {
          id = String(demands.length);
          declared.set(identity, id);
          demands.push({ ...demand, id });
        }
        frameKeys.set(key, id);
      }
    }
  }
  return { demands, keysForExposure, keyFor };
}

/** Acquire every exposure needed by the output in one transaction. The caller owns the lease. */
export async function acquireNativeSourceExposures(
  input: PreviewSceneRenderInput,
  exposures: readonly NativeSourceExposure[],
  outputTime: number
) {
  const runtime = input.sourceRuntime;
  if (!runtime?.selected) return undefined;
  const declaration = declareNativeSourceExposures(input, exposures);
  if (!declaration) return undefined;
  const { demands, keysForExposure, keyFor } = declaration;
  const lease = await runtime.acquire(demands, input.signal ?? new AbortController().signal, {
    discontinuity: input.isPlaybackFrame !== true,
    outputTime,
  });
  if (!lease) return undefined;
  try {
    input.signal?.throwIfAborted();
    const frames = exposures.map(({ passes, time }, index): PreviewSceneSourceFrames => {
      const keys = keysForExposure[index]!;
      const media = (
        frame: Pick<VideoCompositionFrame, 'visualLayers'>,
        time: number,
        layers: readonly VideoCompositionVisualLayer[] = frame.visualLayers
      ) => {
        const selected = new Map<string, VideoCompositionFrameSource>();
        for (const layer of videoLayers(layers)) {
          const id = keys.get(frame)?.get(keyFor(layer, time));
          const binding = id === undefined ? undefined : lease.bindings.get(id);
          if (!binding) throw new Error('GPU decoded source frame is unavailable.');
          selected.set(layer.clipId, binding.source);
        }
        return selected;
      };
      const ids = new Set([...keys.values()].flatMap((frame) => [...frame.values()]));
      const bindings = new Map([...lease.bindings].filter(([id]) => ids.has(id)));
      return { nominal: media(passes.overlayFrame, time), bindings, media, release() {} };
    });
    return { frames, release: lease.release };
  } catch (error) {
    lease.release();
    throw error;
  }
}

/** Ordinary frames are a single exposure of the same acquisition contract used at a cut. */
export async function preparePreviewSourceFrames(
  input: PreviewSceneRenderInput,
  passes: Passes,
  rangeFallback?: 'first' | 'last',
  outputTime = input.currentTime
): Promise<PreviewSceneSourceFrames | undefined> {
  const prepared = await acquireNativeSourceExposures(
    input,
    [{ time: input.currentTime, passes, fallback: rangeFallback }],
    outputTime
  );
  if (prepared) return { ...prepared.frames[0]!, release: prepared.release };
  return undefined;
}
/** Existing manually prepared inputs retain their established isolation contract. */
export function isPreviewFrameGpuIsolated(input: PreviewSceneRenderInput): boolean {
  if (input.preparedMaterialization) return input.preparedMaterialization.gpuIsolated === true;
  return Boolean(
    input.preparedFrame &&
    (input.preparedFrame.sourceFrames ? input.preparedFrame.gpuIsolated : true)
  );
}
