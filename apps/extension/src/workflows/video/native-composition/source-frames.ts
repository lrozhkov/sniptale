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
  projectFps?: number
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

export function sameNativePreviewSourceDemand(a: PreviewSourceDemand, b: PreviewSourceDemand) {
  return (
    a.url === b.url &&
    a.time === b.time &&
    a.rangeStart === b.rangeStart &&
    a.rangeEnd === b.rangeEnd &&
    Boolean(a.holdEnd) === Boolean(b.holdEnd) &&
    Boolean(a.holdSourceEnd) === Boolean(b.holdSourceEnd) &&
    a.endpoint === b.endpoint &&
    a.rangeFallback === b.rangeFallback &&
    a.sourceTimeGrid?.start === b.sourceTimeGrid?.start &&
    a.sourceTimeGrid?.end === b.sourceTimeGrid?.end
  );
}

/** Source time uses the actual exposure clip and physical pass time supplied by the resolver. */
export async function preparePreviewSourceFrames(
  input: PreviewSceneRenderInput,
  passes: Passes,
  rangeFallback?: 'first' | 'last',
  outputTime = input.currentTime
): Promise<PreviewSceneSourceFrames | undefined> {
  const runtime = input.sourceRuntime;
  if (!runtime?.selected) return undefined;
  const timelineFps = runtime.timelineFps ?? input.project.fps;
  const contexts = [
    { frame: passes.overlayFrame, time: input.currentTime },
    ...passes.visualPasses.map((pass) => ({ frame: pass.frame, time: pass.time })),
  ];
  const keys = new Map<Pick<VideoCompositionFrame, 'visualLayers'>, Map<string, string>>();
  const demands: PreviewSourceDemand[] = [];
  const keyFor = (layer: VideoLayer, time: number) =>
    JSON.stringify([
      layer.clipId,
      layer.clip.assetId,
      getVideoClipSourceTime(layer.clip, time, timelineFps),
    ]);
  for (const { frame, time } of contexts) {
    if (keys.has(frame)) continue;
    const frameKeys = new Map<string, string>();
    keys.set(frame, frameKeys);
    for (const layer of videoLayers([...frame.visualLayers, ...frame.effectInputLayers])) {
      const key = keyFor(layer, time);
      if (frameKeys.has(key)) continue;
      const url = input.assetUrls?.[layer.clip.assetId];
      if (!url) return undefined;
      const id = String(demands.length);
      frameKeys.set(key, id);
      demands.push(
        createNativePreviewSourceDemand(layer.clip, time, id, url, rangeFallback, timelineFps)
      );
    }
  }
  const lease = await runtime.acquire(demands, input.signal ?? new AbortController().signal, {
    discontinuity: input.isPlaybackFrame !== true,
    outputTime,
  });
  if (!lease) return undefined;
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
  try {
    input.signal?.throwIfAborted();
    return {
      nominal: media(passes.overlayFrame, input.currentTime),
      bindings: lease.bindings,
      media,
      release: lease.release,
    };
  } catch (error) {
    lease.release();
    throw error;
  }
}
/** Existing manually prepared inputs retain their established isolation contract. */
export function isPreviewFrameGpuIsolated(input: PreviewSceneRenderInput): boolean {
  return Boolean(
    input.preparedFrame &&
    (input.preparedFrame.sourceFrames ? input.preparedFrame.gpuIsolated : true)
  );
}
