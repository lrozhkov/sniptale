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
import { createMaterializedJoinPreparation } from '../../../../workflows/video/native-composition/materializer-join-plan';

type Input = Parameters<typeof renderPreviewScene>[0];
/** Reuses the existing renderer for composition joins and bounded content clocks. */
export function createVideoPreviewCompositionJoinRenderer(
  renderCurrent: typeof renderPreviewScene,
  prepareCurrent?: (input: Input) => Promise<PreviewScenePreparedFrame | undefined> | undefined
) {
  let disposed = false;
  const joinPreparation = createMaterializedJoinPreparation();
  let projection: {
    project: VideoProject;
    plans: ReturnType<typeof resolveVideoProjectCompositionJoinPlans>;
  } | null = null;
  let sampler: {
    document: Document;
    key: string;
    controller: AbortController;
    materializer: VideoPreviewFrameMaterializer;
    gpuPreview: Input['gpuPreview'];
    runtime: Input['sourceRuntime'];
    project: VideoProject;
  } | null = null;
  const releaseSampler = () => {
    const previous = sampler;
    sampler = null;
    previous?.controller.abort();
    previous?.materializer.dispose();
  };
  const clear = () => {
    joinPreparation.clear();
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
  const sessionFor = (input: Input) => {
    const rasterSize = resolvePreviewCompositionFrameSize(input);
    if (!rasterSize) return null;
    const assetUrls = input.assetUrls ?? {};
    const runtime = input.sourceRuntime?.selected ? input.sourceRuntime : undefined;
    const key = JSON.stringify({
      rasterSize,
      assetUrls,
      sourceTimelineFps: runtime?.timelineFps,
      renderer: input.previewRenderer ?? 'gpu',
      sceneOutput: input.sceneOutput,
    });
    if (
      sampler &&
      sampler.runtime === runtime &&
      sampler.gpuPreview === input.gpuPreview &&
      sampler.document === input.canvas.ownerDocument &&
      sampler.key === key &&
      sampler.materializer.updateProject(input.project)
    ) {
      sampler.project = input.project;
      return sampler;
    }
    releaseSampler();
    sampler = {
      document: input.canvas.ownerDocument,
      key,
      runtime,
      project: input.project,
      gpuPreview: input.gpuPreview,
      controller: new AbortController(),
      materializer: createVideoPreviewFrameMaterializer({
        previewRenderer: input.previewRenderer ?? 'gpu',
        assetUrls,
        ownerDocument: input.canvas.ownerDocument,
        project: input.project,
        sourceTimelineFps: runtime?.timelineFps,
        effectRuntimeExecutor: input.effectRuntimeExecutor,
        gpuPreview: input.gpuPreview,
        ...(input.sceneOutput ? { sceneOutput: input.sceneOutput } : {}),
        rasterSize,
      }),
    };
    return sampler;
  };
  const frameSignal = (input: Input, session: NonNullable<typeof sampler>) =>
    input.signal
      ? AbortSignal.any([input.signal, session.controller.signal])
      : session.controller.signal;
  return {
    clear,
    prepare(input: Input) {
      input.signal?.throwIfAborted();
      if (disposed) throw new Error('Preview composition owner is disposed.');
      const materialized = usesMaterializedScene(input);
      joinPreparation.observe(input, projection!.plans);
      if (!materialized) return prepareCurrent?.(input);
      if (!input.sourceRuntime?.selected) return undefined;
      const session = sessionFor(input);
      if (!session) return undefined;
      const signal = frameSignal(input, session);
      return session.materializer.prepareFrame({ ...input, signal }).then((frame) => {
        if (!frame) return undefined;
        if (signal.aborted) {
          frame.release();
          signal.throwIfAborted();
        }
        return {
          input: { ...input, preparedMaterialization: frame },
          release: () => frame.release(),
        };
      });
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
        if (
          sampler &&
          (!sampler.runtime ||
            sampler.runtime !== input.sourceRuntime ||
            sampler.project !== input.project)
        )
          releaseSampler();
        return renderCurrent(input);
      }
      const current = sessionFor(input);
      if (!current) return false;
      const signal = frameSignal(input, current);
      let untransferredOutput: GpuPreviewOutput | undefined;
      let directCapture: Input['preparedMaterialization'];
      try {
        if (current.runtime && !input.preparedMaterialization) {
          directCapture = await current.materializer.prepareFrame({ ...input, signal });
          if (!directCapture) return false;
        }
        const prepared = input.preparedMaterialization ?? directCapture;
        const frame = prepared
          ? await prepared.draw(input, signal)
          : await current.materializer.renderFrameWithPresentation(
              input.currentTime,
              signal,
              input.cameraOverride,
              input.acquireGpuOutput,
              input.effectPreparation,
              ...(input.onGpuSubmitted ? ([input.onGpuSubmitted] as const) : [])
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
        // A later isolated draw can fail while an earlier output still owns this session.
        if (sampler === current && !(input.preparedMaterialization ?? directCapture)?.gpuIsolated)
          releaseSampler();
        throw error;
      } finally {
        try {
          untransferredOutput?.release();
        } finally {
          directCapture?.release();
        }
      }
    },
  };
}
