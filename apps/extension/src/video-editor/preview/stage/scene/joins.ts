import type { GpuPreviewOutput } from '../../../../features/video/composition/canvas/preview-presentation';
import { isClipActiveAtTime } from '../../../../features/video/project/timeline/basics';
import {
  resolveVideoProjectCompositionJoinPlans,
  resolveActiveVideoProjectCompositionJoinPlan,
} from '../../../../features/video/project/scene/joins';
import type { VideoProject } from '../../../../features/video/project/types/model';
import {
  createVideoPreviewFrameMaterializer,
  type VideoPreviewFrameMaterializer,
} from '../../cache/materializer';
import {
  resolvePreviewCompositionFrameSize,
  publishPreviewCompositionFrame,
} from '../../../../workflows/video/native-composition/canvas';
import type { renderPreviewScene } from './render-preview';
import type { PreviewScenePreparedFrame } from './types';
import { preparePreviewSourceFrames } from '../../../../workflows/video/native-composition/source-frames';

type Input = Parameters<typeof renderPreviewScene>[0];
/** Reuses the existing renderer for composition joins and bounded content clocks. */
export function createVideoPreviewCompositionJoinRenderer(
  renderCurrent: typeof renderPreviewScene,
  prepareCurrent?: (input: Input) => Promise<PreviewScenePreparedFrame | undefined> | undefined
) {
  let disposed = false;
  let projection: {
    project: VideoProject;
    plans: ReturnType<typeof resolveVideoProjectCompositionJoinPlans>;
  } | null = null;
  let sampler: {
    document: Document;
    key: string;
    controller: AbortController;
    materializer: VideoPreviewFrameMaterializer;
    source?: { runtime: NonNullable<Input['sourceRuntime']>; playing: boolean; outputTime: number };
  } | null = null;
  const releaseSampler = () => {
    const previous = sampler;
    sampler = null;
    previous?.controller.abort();
    previous?.materializer.dispose();
  };
  const clear = () => {
    projection = null;
    releaseSampler();
  };
  const usesMaterializedScene = (input: Input) => {
    if (projection?.project !== input.project) {
      projection = {
        project: input.project,
        plans: resolveVideoProjectCompositionJoinPlans(input.project),
      };
    }
    return (
      !!resolveActiveVideoProjectCompositionJoinPlan(projection.plans, input.currentTime) ||
      (!input.sourceRuntime?.selected &&
        input.project.clips.some(
          (clip) =>
            clip.type === 'VIDEO' &&
            clip.playbackWindow &&
            isClipActiveAtTime(clip, input.currentTime)
        ))
    );
  };
  return {
    clear,
    prepare(input: Input) {
      input.signal?.throwIfAborted();
      if (disposed) throw new Error('Preview composition owner is disposed.');
      if (usesMaterializedScene(input))
        return input.sourceRuntime?.selected ? Promise.resolve({ input, release() {} }) : undefined;
      return prepareCurrent?.(input);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      clear();
    },
    async render(input: Input): ReturnType<typeof renderPreviewScene> {
      input.signal?.throwIfAborted();
      if (disposed) throw new Error('Preview composition owner is disposed.');
      if (!usesMaterializedScene(input)) {
        releaseSampler();
        return renderCurrent(input);
      }
      const rasterSize = resolvePreviewCompositionFrameSize(input);
      if (!rasterSize) return false;
      const assetUrls = input.assetUrls ?? {};
      const key = JSON.stringify({
        rasterSize,
        assetUrls,
        sourceTimelineFps: input.sourceRuntime?.timelineFps,
        renderer: input.previewRenderer ?? 'gpu',
      });
      const runtime = input.sourceRuntime?.selected ? input.sourceRuntime : undefined;
      if (
        !sampler ||
        sampler.source?.runtime !== runtime ||
        sampler.document !== input.canvas.ownerDocument ||
        sampler.key !== key ||
        !sampler.materializer.updateProject(input.project)
      ) {
        releaseSampler();
        const source = runtime
          ? { runtime, playing: input.isPlaybackFrame === true, outputTime: input.currentTime }
          : undefined;
        sampler = {
          ...(source ? { source } : {}),
          document: input.canvas.ownerDocument,
          key,
          controller: new AbortController(),
          materializer: createVideoPreviewFrameMaterializer({
            previewRenderer: input.previewRenderer ?? 'gpu',
            assetUrls,
            ownerDocument: input.canvas.ownerDocument,
            project: input.project,
            sourceTimelineFps: input.sourceRuntime?.timelineFps,
            rasterSize,
            ...(source
              ? {
                  prepareSources: async (scene, passes, fallback) => {
                    const frames = await preparePreviewSourceFrames(
                      {
                        ...scene,
                        sourceRuntime: source.runtime,
                        isPlaybackFrame: source.playing,
                      },
                      passes,
                      fallback,
                      source.outputTime
                    );
                    if (!frames) throw new Error('Preview source preparation is unavailable.');
                    return frames;
                  },
                }
              : {}),
          }),
        };
      }
      const current = sampler;
      if (current.source) {
        current.source.playing = input.isPlaybackFrame === true;
        current.source.outputTime = input.currentTime;
      }
      const signal = input.signal
        ? AbortSignal.any([input.signal, current.controller.signal])
        : current.controller.signal;
      let untransferredOutput: GpuPreviewOutput | undefined;
      try {
        const frame = await current.materializer.renderFrameWithPresentation(
          input.currentTime,
          signal,
          input.cameraOverride,
          input.acquireGpuOutput,
          input.effectPreparation
        );
        untransferredOutput = frame.presentation.output;
        signal.throwIfAborted();
        if (untransferredOutput) {
          untransferredOutput = undefined;
          return frame.presentation;
        }
        const published = publishPreviewCompositionFrame({ ...input, signal }, frame.canvas);
        return published === false ? false : frame.presentation;
      } catch (error) {
        if (signal.aborted) return false;
        releaseSampler();
        throw error;
      } finally {
        untransferredOutput?.release();
      }
    },
  };
}
