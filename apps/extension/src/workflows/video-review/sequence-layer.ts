import type { RenderResources } from '../../features/video/composition/canvas/render-resources';
import {
  needsLabelIsolation,
  reviewRegionBlocked,
} from '../../features/video/composition/draw/annotation-graphics';
import type { VideoCompositionFrameSource } from '../../features/video/composition/draw/media-source';
import { createQuickEditAdvancedContent } from '../../features/video/review/advanced/defaults';
import { resolveQuickEditEffectiveState } from '../../features/video/review/advanced/effective';
import { quickEditMotionBlurCameras } from '../../features/video/review/advanced/motion-blur';
import type { QuickEditWindowHeader } from '../../features/video/review/advanced/types';
import {
  computeQuickEditSceneLayout,
  computeCompositionLayout,
  evaluateQuickEditCameraAtTime,
} from '../../features/video/review/advanced/scene';
import { drawReviewKeys } from './render-key-animation';
import { drawReviewSceneOverlays } from './render-scene-overlays';
import { drawReviewSceneFrame } from './scene-frame';
import { hasSequenceCursorOverlays, sequenceCursorOverlays } from './sequence-cursor';
import { createSequenceEvents, sequenceEventClock } from './sequence-events';
import type { SequenceLayerContext, SequenceLayerSample } from './sequence-frame-types';
import {
  createSequenceAnnotations,
  sequenceCanvasMasked,
  sequenceFocus,
  sequenceGraphics,
} from './sequence-graphics';
import { createReviewSpatialSession } from './spatial-render-session';

type Drawable = Pick<VideoCompositionFrameSource, 'draw'>;
type Paint = (source: Drawable) => void;
type Decoration = Pick<
  Parameters<typeof drawReviewSceneFrame>[1],
  'background' | 'image' | 'headerImage' | 'backgroundPainter'
> & {
  output: { width: number; height: number };
  windowHeader?: QuickEditWindowHeader | undefined;
  framing?: Parameters<typeof computeCompositionLayout>[1] | undefined;
  crop: (input: Drawable) => Drawable;
};

function layerVisuals(sample: SequenceLayerSample) {
  return sample.bindings.some(
    ({ binding }) =>
      binding.kind === 'focus' ||
      binding.kind === 'effect' ||
      binding.kind === 'shape' ||
      binding.kind === 'label'
  );
}

/** Borrow a single spatial session. No GPU context is created for flat frames. */
export function createSequenceLayers(
  resources: RenderResources,
  readAsset: (id: string, signal: AbortSignal) => Promise<Blob | null>
) {
  const annotations = createSequenceAnnotations(resources, readAsset);
  const events = createSequenceEvents();
  let spatial: ReturnType<typeof createReviewSpatialSession> | undefined;
  function reset() {
    spatial?.dispose();
    spatial = undefined;
  }

  function plan(sample: SequenceLayerSample, time: number, context?: SequenceLayerContext) {
    if (!context) return;
    const regions = context.eventsOnly ? [] : sequenceFocus(sample, time, context);
    const cursor = hasSequenceCursorOverlays(sample, context);
    if (!cursor && !regions.length && (context.eventsOnly || !layerVisuals(sample))) return;
    return { regions, context, cursor };
  }

  /** Material graphics use their own raster before a camera mask, a join or a track placement. */
  async function draw(
    sample: SequenceLayerSample,
    time: number,
    prepared: ReturnType<typeof plan>,
    signal: AbortSignal,
    filter: (paint: Paint) => void,
    paint: (source: Drawable, layout?: ReturnType<typeof computeQuickEditSceneLayout>) => void,
    fps = 30,
    decoration?: Decoration
  ) {
    if (!prepared) return filter(paint);
    signal.throwIfAborted();
    const { context } = prepared;
    let { regions } = prepared;
    const { source } = sample;
    const output = decoration?.output ?? source;
    const size = {
      width: Math.max(1, Math.round(output.width)),
      height: Math.max(1, Math.round(output.height)),
    };
    const background = decoration?.background ?? { enabled: false as const };
    const geometry = {
      source,
      canvas: size,
      output: size,
      background,
      windowHeader: decoration?.windowHeader,
    };
    const cursor = prepared.cursor
      ? await sequenceCursorOverlays(sample, time, context, signal, events)
      : undefined;
    const { content, ui } = context;
    const follow = regions.some((region) =>
      region.effect === '3d'
        ? (region.cursorComposition?.mode ?? 'off') !== 'off'
        : (region.followCursor ?? content?.cursorFocusPath?.mode === 'follow')
    );
    const laneSample = sample.laneSample ?? sample;
    if (follow && ui && content && sample.laneSample !== null) {
      const at = laneSample.address.sourceTime;
      const facts = await events.read(
        context,
        laneSample.source.id,
        at,
        {
          start: Math.max(0, at - 1),
          end: Math.min(laneSample.source.duration, at + 1),
        },
        true,
        signal
      );
      const run = sequenceEventClock(context.sequence).byClip.get(laneSample.clip.id);
      const shift = time - laneSample.time;
      const focusTimeline = shift
        ? run?.segments.map((part) => ({
            ...part,
            resultStart: part.resultStart + shift,
            resultEnd: part.resultEnd + shift,
          }))
        : run?.segments;
      const path = content.cursorFocusPath;
      regions = [
        ...resolveQuickEditEffectiveState(
          {
            ...createQuickEditAdvancedContent(),
            ui,
            background,
            canvas: size,
            ...(focusTimeline ? { focusTimeline } : {}),
            zoom: { enabled: true, regions },
            ...(content.cameraFollowDefaults
              ? { cameraFollowDefaults: content.cameraFollowDefaults }
              : {}),
            ...(path
              ? {
                  cursorFocusPath:
                    laneSample.clip.occurrenceId === 'initial-occurrence'
                      ? path
                      : { ...path, segments: [] },
                }
              : {}),
            ...(cursor?.cursorMotions?.length ? { cursorMotions: cursor.cursorMotions } : {}),
            ...(geometry.windowHeader ? { windowHeader: geometry.windowHeader } : {}),
          },
          { source: laneSample.source, facts: facts ?? null }
        ).zoomRegions,
      ];
    }
    signal.throwIfAborted();
    const motionBlur = quickEditMotionBlurCameras(regions, time, geometry);
    const camera =
      motionBlur.length === 1
        ? motionBlur[0]!.camera
        : evaluateQuickEditCameraAtTime(regions, time, geometry);
    const layout = decoration?.framing
      ? computeCompositionLayout({ ...geometry, camera }, decoration.framing)
      : computeQuickEditSceneLayout({ ...geometry, camera });
    const { lane, clips } = context.eventsOnly
      ? { lane: { enabled: true, instances: [] }, clips: [] }
      : sequenceGraphics(sample, size);
    const live =
      clips.some((item) => 'kind' in item && item.frame.sourceX !== undefined) &&
      !sequenceCanvasMasked(context, time) &&
      !reviewRegionBlocked(
        clips,
        regions.map((region) => ({
          ...region,
          start: region.start - time,
          end: region.end - time,
        })),
        0,
        lane,
        undefined,
        layout.spatial || regions.length || sample.appearance.sourceFilters
          ? undefined
          : { plane: size, source, video: layout.videoTransform }
      );
    const batch = lane.instances.length
      ? await annotations.acquire(
          lane.instances,
          context.snapshots,
          size,
          source,
          layout.videoTransform,
          signal,
          fps
        )
      : undefined;
    try {
      signal.throwIfAborted();
      const raster = resources.canvas('sequence-layer', size, { alpha: true });
      const { context: target, canvas } = raster;
      try {
        target.clearRect(0, 0, size.width, size.height);
        if (layout.spatial) spatial ??= createReviewSpatialSession(reset);
        const renderer = layout.spatial ? spatial : undefined;
        filter((input) => {
          const scene = {
            layout,
            resources,
            canvas,
            sample: decoration?.crop(input) ?? input,
            background,
            image: decoration?.image ?? null,
            planeOnly: !background.enabled,
            headerImage: decoration?.headerImage,
            backgroundPainter: decoration?.backgroundPainter,
            sourceTime: laneSample.address.sourceTime,
            currentTime: time,
            cameraScale: camera.scale,
            ...(cursor?.cursorMotions ? { cursorMotions: cursor.cursorMotions } : {}),
            cursorAppearance: cursor?.cursorAppearance,
            recordedCursor: cursor?.recordedCursor,
          };
          drawReviewSceneFrame(target, {
            ...scene,
            spatialRenderer: renderer,
            motionBlur: layout.spatial?.fitWindow
              ? motionBlur.map((pass) => ({
                  ...pass,
                  camera: {
                    ...pass.camera,
                    ...(pass.camera.spatial
                      ? {
                          spatial: {
                            ...pass.camera.spatial,
                            fitWindow: true as const,
                            windowMotion: 0,
                          },
                        }
                      : {}),
                  },
                }))
              : motionBlur,
            drawOverlays: (windowRaster) =>
              drawReviewSceneOverlays({
                scene,
                context: target,
                canvas,
                spotlightScratch: null,
                regions,
                windowRaster,
                renderer,
                globalResultTime: time,
                cameraScale: camera.scale,
                sourceWidth: source.width,
                clicks: cursor?.clicks,
                ...(batch ? { annotationFrames: batch.entries } : {}),
                annotationText: {
                  clips,
                  viewport: size,
                  content: source,
                  resultTime: 0,
                  includeViewport: true,
                  ...(live
                    ? {
                        live: {
                          sample: input,
                          width: source.width,
                          height: source.height,
                          resources,
                          time,
                          isolateSample: needsLabelIsolation(clips, 0),
                        },
                      }
                    : {}),
                },
              }),
          });
          if (cursor?.keys.length) drawReviewKeys(target, cursor.keys, time, size);
        });
        signal.throwIfAborted();
        paint(
          { draw: (ctx, x, y, width, height) => ctx.drawImage(canvas, x, y, width, height) },
          layout
        );
      } catch (error) {
        if (layout.spatial) reset();
        throw error;
      } finally {
        raster.release();
      }
    } finally {
      batch?.release();
    }
  }

  return {
    plan,
    draw,
    projectCard(...args: Parameters<ReturnType<typeof createReviewSpatialSession>['draw']>) {
      spatial ??= createReviewSpatialSession(reset);
      try {
        spatial.draw(...args);
      } catch (error) {
        reset();
        throw error;
      }
    },
    dispose() {
      reset();
      events.dispose();
      annotations.dispose();
    },
  };
}
