import { prepareProjectTitleFonts } from '../../features/video/composition/draw/annotation-text-fonts';
import { resolveVideoSourceStyleFrame } from '../../features/video/project/scene/source-style-frame';
import { createStyleRenderer } from '../../workflows/video/native-composition/style-render';
import { resolveVideoCompositionRenderPasses } from '../../features/video/composition/timeline/render';
import { hasCursorFollowingCameraAt } from '../../features/video/composition/motion/camera-interval';
import { disposeEffectRuntimeComposition } from '../../features/video/composition/effect-runtime';
import { resolveProjectExportRange } from '../../features/video/project/export/range';
import { createVideoProjectCaptionRenderer } from '../../workflows/video-review/project-captions';
import { createRecordingCursorTrajectoryRenderer } from '../../workflows/video-review/cursor-trajectory';
import { createRecordingEventsRenderer } from '../../workflows/video-review/recording-events';
import { renderOffscreenProjectEffectFrames } from './effect-runtime';
import { drawProjectFrame } from './renderer';
import { getProjectExportSpatialRenderer, getProjectExportWatermarkRenderer } from './runtime';
import type { ProjectCompositionSceneInput } from './types';

/** Media synchronization and final joins/fades belong to the calling render path. */

/** Draws the complete composition, including FX, captions and watermark, without final joins/fades. */
export async function renderProjectCompositionScene(
  args: ProjectCompositionSceneInput
): Promise<void> {
  const style = resolveVideoSourceStyleFrame(args.project, args.currentTime);
  if (!style.edge && style.project === args.project) return renderScene(args);
  // A precomputed index references the base clips and cannot describe local style views.
  const { compositionIndex: _base, ...view } = args;
  if (!style.edge) return renderScene({ ...view, project: style.project });
  const renderer = createStyleRenderer(
    args.ownerDocument ?? args.context.canvas.ownerDocument,
    args.settings
  );
  try {
    await renderer.draw(
      style,
      args.context,
      args.signal ?? new AbortController().signal,
      (project, context) => renderScene({ ...view, project, context })
    );
  } finally {
    renderer.dispose();
  }
}

async function renderScene(args: ProjectCompositionSceneInput) {
  const { context, currentTime, job, project, settings, signal } = args;
  const assertLive = () => {
    if (job.cancelled || signal?.aborted) throw new Error('PROJECT_EXPORT_CANCELLED');
  };
  assertLive();
  const fonts = prepareProjectTitleFonts(project.clips, signal);
  if (fonts) {
    await fonts;
    assertLive();
  }
  let renderProject = project;
  if (hasCursorFollowingCameraAt(project, currentTime)) {
    job.cursorTrajectoryRenderer ??= createRecordingCursorTrajectoryRenderer();
    renderProject = await job.cursorTrajectoryRenderer.prepareCamera(project, settings, signal);
    assertLive();
  }
  if (project.actionFeedback?.some((group) => group.events)) {
    job.recordingEventsRenderer ??= createRecordingEventsRenderer();
    renderProject = await job.recordingEventsRenderer.prepare(
      renderProject,
      { start: currentTime, end: currentTime },
      signal
    );
    assertLive();
  }
  if (project.cursorTrack?.sourceObservations?.some((group) => group.trajectory))
    job.cursorTrajectoryRenderer ??= createRecordingCursorTrajectoryRenderer();
  renderProject = project.cursorTrack?.sourceObservations?.some((group) => group.trajectory)
    ? await job.cursorTrajectoryRenderer!.prepare(renderProject, currentTime)
    : renderProject;
  assertLive();
  job.captionRenderer ??= createVideoProjectCaptionRenderer();
  const captions = await job.captionRenderer.prepare(project, settings, signal);
  captions.assertExportable(
    args.captionSampleTime === undefined
      ? resolveProjectExportRange(project, settings)
      : { time: args.captionSampleTime }
  );
  const watermark =
    project.watermark && project.watermark.mode !== 'none'
      ? await getProjectExportWatermarkRenderer(job, signal).prepare(project, settings, signal)
      : undefined;
  if (!watermark) job.watermarkRenderer?.clear();
  const ownerDocument =
    args.ownerDocument ??
    (typeof HTMLCanvasElement !== 'undefined' && context.canvas instanceof HTMLCanvasElement
      ? context.canvas.ownerDocument
      : undefined);
  const renderPasses = job.sourceSampling?.managesSources
    ? resolveVideoCompositionRenderPasses(renderProject, currentTime, {
        includeSubtitles: settings.burnInSubtitles === true,
        cameraViewport: {
          width: settings.width,
          height: settings.height,
          ...(settings.resolution ? { resolution: settings.resolution } : {}),
        },
        ...(args.compositionIndex ? { timelineIndex: args.compositionIndex } : {}),
      })
    : undefined;
  const sampling = job.sourceSampling;
  const join = args.sourceJoin;
  const sourceSampling: typeof sampling =
    sampling && join
      ? {
          ...sampling,
          prepare: (input) => sampling.prepare({ ...input, sourceJoin: join }),
        }
      : sampling;
  const frameArgs = {
    ...(renderPasses ? { renderPasses } : {}),
    ...(args.compositionIndex ? { compositionIndex: args.compositionIndex } : {}),
    clipMediaElements: args.clipMediaElements,
    currentTime,
    ...(args.sourceSamplingFallback ? { sourceSamplingFallback: args.sourceSamplingFallback } : {}),
    loadedImages: args.loadedImages,
    ...(ownerDocument ? { ownerDocument } : {}),
    project: renderProject,
    ...(signal ? { signal } : {}),
    spatialRenderer: () => getProjectExportSpatialRenderer(job, signal),
    ...(sourceSampling ? { sourceSampling } : {}),
  };
  let frames: Awaited<ReturnType<typeof renderOffscreenProjectEffectFrames>>;
  try {
    frames = await (args.effectRuntime
      ? args.effectRuntime.renderProjectFrames(frameArgs)
      : renderOffscreenProjectEffectFrames(frameArgs));
    assertLive();
    await drawProjectFrame(
      context,
      renderProject,
      settings,
      currentTime,
      args.loadedImages,
      args.clipMediaElements,
      {
        ...(renderPasses ? { renderPasses } : {}),
        spatialRenderer: frameArgs.spatialRenderer,
        ...(args.sourceSamplingFallback
          ? { sourceSamplingFallback: args.sourceSamplingFallback }
          : {}),
        ...(sourceSampling ? { sourceSampling, ...(signal ? { signal } : {}) } : {}),
        ...(args.compositionIndex ? { compositionIndex: args.compositionIndex } : {}),
        ...(frames ? { effectRuntimeFrames: frames } : {}),
        ...(args.backgroundCache ? { backgroundCache: args.backgroundCache } : {}),
      }
    );
    assertLive();
    captions.draw(context, currentTime);
    watermark?.draw(context);
  } finally {
    disposeEffectRuntimeComposition(frames);
    job.sourceSampling?.releasePass();
  }
}
