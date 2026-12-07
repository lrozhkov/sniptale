import { preparePreviewSourceFrames } from './source-frames';
import { capturePreviewImageResources, arePreviewImageResourcesReady } from './image-resources';
import type { EffectRuntimeFramePlan } from '../../../features/video/composition/effect-runtime/runtime/types';
import type { VideoCompositionVisualLayer } from '../../../features/video/composition/types';
import { scaleEffectRuntimeFramePlan } from '../../../features/video/composition/effect-runtime/render/wave';
import type { EffectRuntimeSandboxExecutor } from '../../../contracts/effect-runtime/types';
import {
  canPrepareEffectRuntimeGpuComposition,
  prepareEffectRuntimeGpuComposition,
} from '../../../features/video/composition/effect-runtime/render/gpu-wave';
import {
  isVideoCompositionFrameSource,
  type VideoCompositionFrameSource,
  type VideoCompositionMediaSource,
} from '../../../features/video/composition/draw/media-source';
import { resolveVideoCompositionRenderPasses } from '../../../features/video/composition/timeline/render';
import {
  resolvePreviewEffectRuntimeRasterScale,
  resolvePreviewCompositionFrameSize,
} from './canvas';
import type { PreviewSceneRenderInput, PreviewScenePreparedFrame } from './types';

type Passes = ReturnType<typeof resolveVideoCompositionRenderPasses>;

/** Source acquisition and drawing resolve the same output-specific camera and text rules. */
export function resolveNativeSceneRenderPasses(input: PreviewSceneRenderInput) {
  return resolveVideoCompositionRenderPasses(
    input.project,
    input.currentTime,
    input.sceneOutput
      ? { cameraViewport: input.sceneOutput, includeSubtitles: input.sceneOutput.includeSubtitles }
      : undefined
  );
}

/** Own captured sources independently of the moving media elements and their callers. */
export function captureNativePreviewSources(input: PreviewSceneRenderInput, passes: Passes) {
  const precise = input.preparedFrame?.sourceFrames;
  const owned = new Map<VideoCompositionFrameSource, VideoFrame>();
  const select = (media: ReadonlyMap<string, VideoCompositionMediaSource>) => {
    const frames = new Map<string, VideoFrame>();
    for (const [id, source] of media) {
      if (!isVideoCompositionFrameSource(source) || !source.toVideoFrame)
        throw new Error('GPU decoded source frame is unavailable.');
      let frame = owned.get(source);
      if (!frame) {
        frame = source.toVideoFrame();
        owned.set(source, frame);
      }
      frames.set(id, frame);
    }
    return { frames, media };
  };
  if (precise) {
    const demandMedia = new Map<
      object,
      Map<string, ReadonlyMap<string, VideoCompositionMediaSource>>
    >();
    const scopedMedia = (
      frame: Pick<Passes['overlayFrame'], 'visualLayers'>,
      time: number,
      demand: string
    ) => {
      let contexts = demandMedia.get(frame);
      if (!contexts) {
        contexts = new Map();
        demandMedia.set(frame, contexts);
      }
      const key = JSON.stringify([time, demand]);
      let media = contexts.get(key);
      if (!media) {
        media = new Map(
          [
            ...(precise.sampling?.(frame, time).forDemand(demand) ?? precise.media(frame, time)),
          ].filter(([, source]) => isVideoCompositionFrameSource(source) && source.toVideoFrame)
        );
        contexts.set(key, media);
      }
      return media;
    };
    try {
      const nominal = select(precise.nominal);
      return {
        ...nominal,
        forFrame: (
          frame: Pick<Passes['overlayFrame'], 'visualLayers'>,
          time: number,
          layers?: readonly VideoCompositionVisualLayer[],
          demand = 'body'
        ) => ({
          ...select(
            demand === 'body' || !precise.sampling
              ? precise.media(frame, time, layers)
              : scopedMedia(frame, time, demand)
          ),
          sourceRasterScale: (clipId: string) =>
            precise.sampling?.(frame, time).sourceRasterScaleForDemand(clipId, demand),
        }),
        release() {
          for (const frame of owned.values()) frame.close();
          owned.clear();
        },
      };
    } catch (error) {
      for (const frame of owned.values()) frame.close();
      throw error;
    }
  }
  const frames = new Map<string, VideoFrame>();
  const media = new Map<string, VideoCompositionMediaSource>();
  for (const [id, source] of Object.entries(input.videoRefs.current))
    if (source) media.set(id, source);
  for (const [id, source] of input.decodedVideoFrames ?? []) media.set(id, source);
  const release = () => {
    for (const frame of frames.values()) frame.close();
    frames.clear();
  };
  try {
    const needed = new Set(
      [passes.overlayFrame, ...passes.visualPasses.map((pass) => pass.frame)].flatMap((frame) =>
        [...frame.visualLayers, ...frame.effectInputLayers]
          .filter((layer) => layer.kind === 'video')
          .map((layer) => layer.clipId)
      )
    );
    for (const id of needed) {
      const source = media.get(id);
      if (source instanceof HTMLVideoElement) {
        if (source.seeking || source.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
          release();
          return null;
        }
        frames.set(id, new VideoFrame(source));
      } else if (isVideoCompositionFrameSource(source) && source.toVideoFrame)
        frames.set(id, source.toVideoFrame());
      else throw new Error('GPU decoded source frame is unavailable.');
    }
    return {
      frames,
      media,
      release,
      forFrame: (
        _frame: Pick<Passes['overlayFrame'], 'visualLayers'>,
        _time: number,
        _layers?: readonly VideoCompositionVisualLayer[],
        _demand?: string
      ) => ({
        frames,
        media,
        sourceRasterScale: (_clipId: string): number | undefined => undefined,
      }),
    };
  } catch (error) {
    release();
    throw error;
  }
}

/** Assemble the same standalone effect request for serial and reserved frames. */
export function prepareNativePreviewGpuComposition(
  input: PreviewSceneRenderInput,
  passes: Passes,
  executor: EffectRuntimeSandboxExecutor,
  rasterScale = resolvePreviewEffectRuntimeRasterScale({
    canvas: input.canvas,
    ...(input.sceneOutput ? { sceneOutput: input.sceneOutput } : {}),
    ...(input.previewRasterSize ? { previewRasterSize: input.previewRasterSize } : {}),
    project: input.project,
    stage: input.stage,
  })
) {
  for (const { frame, time } of [
    { frame: passes.overlayFrame, time: input.currentTime },
    ...passes.visualPasses,
  ]) {
    const sampling = input.preparedFrame?.sourceFrames?.sampling?.(frame, time);
    if (!sampling) continue;
    for (const plan of frame.effectRuntimePlans) {
      const size = sampling.renderDimensions(plan);
      rasterScale = Math.max(
        rasterScale,
        size.width / plan.dimensions.width,
        size.height / plan.dimensions.height
      );
    }
  }
  return prepareEffectRuntimeGpuComposition({
    executor,
    overlayFrame: passes.overlayFrame,
    overlayTime: input.currentTime,
    visualPasses: passes.visualPasses,
    rasterScale,
    ...(input.gpuPreview?.prepareEffectFrames
      ? { prepareFrames: input.gpuPreview.prepareEffectFrames }
      : {}),
    ...(input.signal ? { signal: input.signal } : {}),
  });
}

/** The same isolation check governs a single scene and each leaf of a composed output. */
export function nativeSceneGpuSupport(
  input: PreviewSceneRenderInput,
  frames: readonly Passes['overlayFrame'][]
) {
  const gpuIsolated =
    input.previewRenderer !== 'legacy' && canPrepareEffectRuntimeGpuComposition(frames);
  const hasPlans = frames.some((frame) => (frame.effectRuntimePlans ?? []).length > 0);
  const executor =
    hasPlans && gpuIsolated
      ? typeof input.effectRuntimeExecutor === 'function'
        ? input.effectRuntimeExecutor()
        : input.effectRuntimeExecutor
      : undefined;
  return {
    gpuIsolated,
    hasPlans,
    executor,
    independent: gpuIsolated && (!hasPlans || Boolean(executor?.prepareGpuFrame)),
  };
}

/** Prepare CPU-side scene work without acquiring an output or changing GPU materials. */
export function prepareNativePreviewSceneFrame(
  input: PreviewSceneRenderInput,
  options: { deferEffectRendering?: boolean; passes?: Passes } = {}
): Promise<PreviewScenePreparedFrame | undefined> | undefined {
  if (
    (input.previewRenderer === 'legacy' &&
      !input.sourceRuntime?.selected &&
      !input.prepareSourceFrames) ||
    typeof VideoFrame === 'undefined'
  )
    return undefined;
  input.signal?.throwIfAborted();
  const passes =
    options.passes ?? input.preparedFrame?.passes ?? resolveNativeSceneRenderPasses(input);
  if (input.cameraOverride) {
    passes.overlayFrame.camera = input.cameraOverride;
    for (const pass of passes.visualPasses) pass.frame.camera = input.cameraOverride;
  }
  const frames = [passes.overlayFrame, ...passes.visualPasses.map((pass) => pass.frame)];
  const { gpuIsolated, hasPlans, executor, independent } = nativeSceneGpuSupport(input, frames);
  if (!gpuIsolated && !input.sourceRuntime?.selected && !input.prepareSourceFrames)
    return undefined;
  if (
    hasPlans &&
    !executor?.prepareGpuFrame &&
    !input.sourceRuntime?.selected &&
    !input.prepareSourceFrames
  )
    return undefined;
  const rasterScale = resolvePreviewEffectRuntimeRasterScale({
    canvas: input.canvas,
    ...(input.sceneOutput ? { sceneOutput: input.sceneOutput } : {}),
    ...(input.previewRasterSize ? { previewRasterSize: input.previewRasterSize } : {}),
    project: input.project,
    stage: input.stage,
  });
  const managed = Boolean(input.sourceRuntime?.selected || input.prepareSourceFrames);
  const immediate = managed ? undefined : captureNativePreviewSources(input, passes);
  if (!managed && !immediate) return undefined;
  return (async () => {
    const sourceFrames = input.prepareSourceFrames
      ? await input.prepareSourceFrames(passes)
      : input.sourceRuntime?.selected
        ? await preparePreviewSourceFrames(input, passes)
        : undefined;
    if (managed && !sourceFrames) return undefined;
    if (sourceFrames)
      input = {
        ...input,
        decodedVideoFrames: sourceFrames.nominal,
        preparedFrame: {
          passes,
          sourceFrames,
          gpuIsolated: independent,
          rasterScale,
          compositionTime: input.currentTime,
          sourcePresentation: new Map(),
        },
      };
    let captured: ReturnType<typeof captureNativePreviewSources>;
    try {
      captured = immediate ?? captureNativePreviewSources(input, passes);
    } catch (error) {
      sourceFrames?.release();
      throw error;
    }
    if (!captured) {
      sourceFrames?.release();
      return undefined;
    }
    let effects: Awaited<ReturnType<typeof prepareNativePreviewGpuComposition>> | undefined;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      try {
        effects?.dispose();
      } finally {
        try {
          captured.release();
        } finally {
          sourceFrames?.release();
        }
      }
    };
    try {
      const media = new Map<string, VideoCompositionFrameSource>();
      const sourcePresentation = new Map<
        string,
        { timestampUs: number; durationUs: number | null }
      >();
      for (const [id, frame] of captured.frames) {
        const original = captured.media.get(id);
        const decoded = isVideoCompositionFrameSource(original) ? original : undefined;
        sourcePresentation.set(id, { timestampUs: frame.timestamp, durationUs: frame.duration });
        media.set(id, {
          sourceWidth: decoded?.sourceWidth ?? frame.displayWidth,
          sourceHeight: decoded?.sourceHeight ?? frame.displayHeight,
          ...(decoded?.orientation ? { orientation: decoded.orientation } : {}),
          toVideoFrame: () => frame.clone(),
          draw: (context, x, y, width, height) => context.drawImage(frame, x, y, width, height),
        });
      }
      await input.prepareImages?.(frames, input.signal);
      input.signal?.throwIfAborted();
      const imageResources = capturePreviewImageResources(input, passes);
      input.onImageResourcesPrepared?.(imageResources);
      if (!arePreviewImageResourcesReady(imageResources)) {
        release();
        return undefined;
      }
      if (executor?.prepareGpuFrame && gpuIsolated && !options.deferEffectRendering)
        effects = await prepareNativePreviewGpuComposition(input, passes, executor, rasterScale);
      input.signal?.throwIfAborted();
      return {
        input: {
          ...input,
          imageBank: imageResources.images,
          decodedVideoFrames: media,
          preparedFrame: {
            passes,
            ...(sourceFrames
              ? {
                  sourceFrames,
                  gpuIsolated: independent,
                }
              : {}),
            imageResources,
            ...(effects ? { effects } : {}),
            rasterScale,
            compositionTime: input.currentTime,
            sourcePresentation,
          },
        },
        release,
      };
    } catch (error) {
      release();
      throw error;
    }
  })();
}

interface UpcomingNativeEffectOnset {
  clipId: string;
  effectInstanceId: string;
  onset: number;
  time: number;
}

/** Select eligibility and one positive tick before resolving future composition geometry. */
export function resolveUpcomingNativeEffectOnset(
  project: PreviewSceneRenderInput['project'],
  currentTime: number
): UpcomingNativeEffectOnset | null {
  if (!Number.isFinite(currentTime) || !Number.isFinite(project.fps) || project.fps <= 0)
    return null;
  const hosts = project.clips
    .filter(
      (clip) =>
        clip.type === 'EFFECT' &&
        clip.startTime > currentTime &&
        clip.startTime <= currentTime + 1 &&
        clip.duration > 0 &&
        project.tracks.some((track) => track.id === clip.trackId && track.visible) &&
        project.effectInstances?.some(
          (instance) =>
            instance.id === clip.effectInstanceId &&
            instance.kind === 'standalone' &&
            instance.enabled
        )
    )
    .sort((a, b) => a.startTime - b.startTime);
  const host = hosts[0];
  if (!host || host.type !== 'EFFECT') return null;
  const first = Math.ceil(host.startTime * project.fps) / project.fps;
  const end = host.startTime + host.duration;
  const time = first + 1 / project.fps < end ? first + 1 / project.fps : first;
  return time < end
    ? { clipId: host.id, effectInstanceId: host.effectInstanceId, onset: host.startTime, time }
    : null;
}

type UpcomingNativeEffectFrame = {
  onset: number;
  time: number;
  plan: EffectRuntimeFramePlan;
  layer: VideoCompositionVisualLayer;
  fullFrame: false;
  logical: { width: number; height: number };
  output: { width: number; height: number };
};

/** Resolve a bounded future onset cohort from one composition sample without reading media. */
export function resolveUpcomingNativeEffect(
  input: Pick<
    PreviewSceneRenderInput,
    'project' | 'currentTime' | 'canvas' | 'stage' | 'previewRasterSize'
  >
): (UpcomingNativeEffectFrame & { startupBatch: readonly UpcomingNativeEffectFrame[] }) | null {
  const { project, currentTime } = input;
  const next = resolveUpcomingNativeEffectOnset(project, currentTime);
  if (!next) return null;
  const passes = resolveVideoCompositionRenderPasses(project, next.time);
  const plan = passes.overlayFrame.effectRuntimePlans?.find(
    (plan) =>
      plan.effectInstanceId === next.effectInstanceId &&
      plan.kind === 'standalone' &&
      plan.target.kind === 'scene' &&
      plan.target.clipId === next.clipId
  );
  const layer = passes.overlayFrame.visualLayers.find(
    (layer) => layer.clipId === next.clipId && layer.kind === 'effect'
  );
  if (!plan || !layer) return null;
  const logical = { width: project.width, height: project.height };
  const first: UpcomingNativeEffectFrame = {
    onset: next.onset,
    time: next.time,
    fullFrame: false,
    layer,
    logical,
    output: resolvePreviewCompositionFrameSize(input) ?? logical,
    plan: scaleEffectRuntimeFramePlan(plan, resolvePreviewEffectRuntimeRasterScale(input)),
  };
  const startupBatch = [first];
  const seen = new Set([first.plan.effectInstanceId]);
  const scale = resolvePreviewEffectRuntimeRasterScale(input);
  for (const companion of passes.overlayFrame.effectRuntimePlans ?? []) {
    if (startupBatch.length === 4) break;
    if (
      seen.has(companion.effectInstanceId) ||
      companion.kind !== 'standalone' ||
      companion.target.kind !== 'scene'
    )
      continue;
    const clipId = companion.target.clipId;
    const host = project.clips.find((clip) => clip.id === clipId && clip.type === 'EFFECT');
    if (!host || host.startTime < next.onset || host.startTime > next.time) continue;
    const companionLayer = passes.overlayFrame.visualLayers.find(
      (candidate) => candidate.clipId === clipId && candidate.kind === 'effect'
    );
    if (!companionLayer) continue;
    seen.add(companion.effectInstanceId);
    startupBatch.push({
      ...first,
      onset: host.startTime,
      layer: companionLayer,
      plan: scaleEffectRuntimeFramePlan(companion, scale),
    });
  }
  return { ...first, startupBatch };
}
