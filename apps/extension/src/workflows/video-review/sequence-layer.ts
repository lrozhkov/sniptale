import type { ReviewSpatialRenderer } from '../../features/video/composition/canvas/spatial-renderer';
import type { RenderResources } from '../../features/video/composition/canvas/render-resources';
import type { VideoCompositionFrameSource } from '../../features/video/composition/draw/media-source';
import { createSceneSpotlightMaterialOwner } from '../../features/video/composition/draw/spotlight-material';
import { createQuickEditAdvancedContent } from '../../features/video/review/advanced/defaults';
import { resolveQuickEditEffectiveState } from '../../features/video/review/advanced/effective';
import { quickEditMotionBlurCameras } from '../../features/video/review/advanced/motion-blur';
import type { QuickEditWindowHeader } from '../../features/video/review/advanced/types';
import {
  computeQuickEditSceneLayout,
  computeQuickEditSpatialRasterLayout,
  computeCompositionLayout,
  evaluateQuickEditCameraAtTime,
} from '../../features/video/review/advanced/scene';
import { drawReviewKeys } from './render-key-animation';
import { sourceSamplingDensity } from './preview-effect-quality';
import { drawReviewSceneOverlays } from './render-scene-overlays';
import { drawReviewSceneFrame } from './scene-frame';
import { hasSequenceCursorOverlays, sequenceCursorOverlays } from './sequence-cursor';
import { createSequenceEvents, sequenceEventClock } from './sequence-events';
import type { SequenceLayerContext, SequenceLayerSample } from './sequence-frame-types';
import { createSequenceAnnotations, sequenceFocus, sequenceGraphics } from './sequence-graphics';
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
  projection?: ((renderer: ReviewSpatialRenderer) => ReviewSpatialRenderer) | undefined;
  direct?:
    | ((layout: ReturnType<typeof computeQuickEditSceneLayout>) => CanvasRenderingContext2D)
    | undefined;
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

type Masks = ReturnType<typeof createSceneSpotlightMaterialOwner>;
// Only the matching mounted execution can offer a ready material. The player
// retains the allocation and revokes this lookup when it leaves detailed mode.
type PausedLayerMaterials = {
  spatial: boolean;
  borrow: (
    size: Parameters<Masks['borrowStock']>[0],
    frames: Parameters<Masks['borrowStock']>[1]
  ) => ReturnType<Masks['borrowStock']>;
};
const pausedLayers = new WeakMap<SequenceLayerContext, PausedLayerMaterials>();

/** Borrow a single spatial session. No GPU context is created for flat frames. */
export function createSequenceLayers(
  resources: RenderResources,
  readAsset: (id: string, signal: AbortSignal) => Promise<Blob | null>,
  preview?: 'player' | 'advisory'
) {
  const annotations = createSequenceAnnotations(resources, readAsset);
  // A plain track needs no recording history. Keep one reader per layer owner
  // if an event-dependent effect does need that history.
  let events: ReturnType<typeof createSequenceEvents> | null | undefined;
  function eventReader() {
    if (events === null) throw new DOMException('Layer renderer is disposed.', 'AbortError');
    events ??= createSequenceEvents();
    return events;
  }
  let masks: Masks | undefined;
  let detailed: SequenceLayerContext | undefined;
  let spatial: ReturnType<typeof createReviewSpatialSession> | undefined;
  const ready: PausedLayerMaterials = {
    spatial: false,
    borrow: (size, frames) => masks?.borrowStock(size, frames, resources),
  };

  function releaseMasks() {
    if (detailed && pausedLayers.get(detailed) === ready) pausedLayers.delete(detailed);
    detailed = undefined;
    masks?.dispose();
    masks = undefined;
  }

  function beginFrame(context: SequenceLayerContext | undefined, playback: boolean) {
    const next = preview && !playback ? context : undefined;
    if (detailed !== next || (!playback && !next)) releaseMasks();
    detailed = next;
    ready.spatial = false;
  }

  const acquireStock: Masks['acquire'] = (size, frames) => {
    const shared = preview === 'advisory' && detailed && pausedLayers.get(detailed);
    if (shared) {
      const lease = shared.borrow(size, frames);
      if (lease) return lease;
    }
    masks ??= createSceneSpotlightMaterialOwner();
    return masks.acquire(size, frames, resources);
  };

  function reset() {
    spatial?.dispose();
    spatial = undefined;
  }

  // Bind quality to this draw, never to the session shared with paused frames.
  function spatialRenderer(playback: boolean): ReviewSpatialRenderer {
    const session = (spatial ??= createReviewSpatialSession(reset));
    if (!playback) return session;
    return {
      surface: session.surface,
      validateSizes: session.validateSizes,
      dispose: session.dispose,
      draw: (ctx, request) => session.draw(ctx, { ...request, playback: true }),
    };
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
    filter: (paint: Paint, density?: number) => void | Promise<void>,
    paint: (source: Drawable, layout?: ReturnType<typeof computeQuickEditSceneLayout>) => void,
    fps = 30,
    decoration?: Decoration,
    playback = false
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
      ? await sequenceCursorOverlays(sample, time, context, signal, eventReader())
      : undefined;
    // Project-wide event settings make a plan possible on every track. Resolve
    // the actual cues before allocating a material surface for this timestamp.
    if (
      playback &&
      decoration?.framing &&
      !decoration.windowHeader &&
      !background.enabled &&
      !regions.length &&
      !layerVisuals(sample) &&
      !cursor?.clicks.length &&
      !cursor?.keys.length &&
      !cursor?.cursorMotions?.length &&
      !cursor?.recordedCursor
    ) {
      signal.throwIfAborted();
      return 'plain' as const;
    }
    const { content, ui } = context;
    const follow = regions.some((region) =>
      region.effect === '3d'
        ? (region.cursorComposition?.mode ?? 'off') !== 'off'
        : (region.followCursor ?? content?.cursorFocusPath?.mode === 'follow')
    );
    const laneSample = sample.laneSample ?? sample;
    if (follow && ui && content && sample.laneSample !== null) {
      const at = laneSample.address.sourceTime;
      const facts = await eventReader().read(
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
    if (layout.windowRect.width <= 0 || layout.windowRect.height <= 0) return;
    const { lane, clips } = context.eventsOnly
      ? { lane: { enabled: true, instances: [] }, clips: [] }
      : sequenceGraphics(sample, size);
    const live = clips.some((item) => 'kind' in item && item.frame.sourceX !== undefined);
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
      // A single source-over paint needs no isolated layer. Keep masks and opacity
      // outside a group whenever several independent draws contribute to its pixels.
      const projectTogether =
        playback &&
        !!layout.spatial &&
        !cursor?.clicks.length &&
        !batch &&
        regions.every((region) => !region.spotlight);
      const pose = motionBlur[0]?.camera.spatial ?? layout.spatial;
      const singlePaint = layout.spatial
        ? projectTogether && !pose?.focus.some((f) => f.weight * f.settings.strength > 0)
        : !batch &&
          !cursor?.clicks.length &&
          !cursor?.cursorMotions?.length &&
          !cursor?.recordedCursor &&
          !clips.length &&
          !regions.some((region) => region.spotlight || region.border);
      const direct =
        playback &&
        !background.enabled &&
        !cursor?.keys.length &&
        motionBlur.length <= 1 &&
        singlePaint &&
        decoration?.direct;
      const raster = direct ? undefined : resources.canvas('sequence-layer', size, { alpha: true });
      const target = direct ? direct(layout) : raster!.context;
      const canvas = raster?.canvas ?? target.canvas;
      try {
        if (raster) target.clearRect(0, 0, size.width, size.height);
        await filter(
          (input) => {
            signal.throwIfAborted();
            const renderer = layout.spatial ? spatialRenderer(playback) : undefined;
            const exact = !playback && context === detailed;
            if (exact && preview === 'player') {
              ready.spatial ||= !!renderer;
              pausedLayers.set(context, ready);
            }
            if (playback && regions.some((region) => region.spotlight))
              masks ??= createSceneSpotlightMaterialOwner();
            const scene = {
              layout,
              resources,
              canvas: size,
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
              spatialRenderer:
                direct && renderer && decoration?.projection
                  ? decoration.projection(renderer)
                  : renderer,
              spatialWorkingOutput: renderer && playback ? size : undefined,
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
              projectOverlaysWithPlane: projectTogether,
              drawOverlays: (windowRaster, plane) =>
                drawReviewSceneOverlays({
                  projectTrackGraphics: true,
                  scene: plane
                    ? {
                        ...scene,
                        layout: computeQuickEditSpatialRasterLayout(layout, background),
                        background: { ...background, zoomBehavior: 'fixed' as const },
                      }
                    : scene,
                  context: plane ?? target,
                  canvas,
                  spotlightScratch: null,
                  acquirePlaybackMasks: playback ? masks?.acquirePlayback : undefined,
                  acquireStockMasks: exact ? acquireStock : undefined,
                  regions,
                  windowRaster,
                  renderer: plane ? undefined : renderer,
                  globalResultTime: time,
                  cameraScale: camera.scale,
                  sourceWidth: source.width,
                  clicks: context.clickPreview
                    ? cursor?.clicks.map((cue) => {
                        const point = cue.id && !cue.gesture && context.clickPreview?.[cue.id];
                        return point ? { ...cue, point } : cue;
                      })
                    : cursor?.clicks,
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
                            crop: layout.sourceCrop,
                            width: source.width,
                            height: source.height,
                            resources,
                            time,
                          },
                        }
                      : {}),
                  },
                }),
            });
            if (cursor?.keys.length) drawReviewKeys(target, cursor.keys, time, size);
          },
          playback
            ? sourceSamplingDensity({ zoomRegions: regions, clicks: cursor?.clicks ?? [] })
            : undefined
        );
        signal.throwIfAborted();
        if (raster)
          paint(
            { draw: (ctx, x, y, width, height) => ctx.drawImage(canvas, x, y, width, height) },
            layout
          );
      } catch (error) {
        if (layout.spatial && !signal.aborted) reset();
        throw error;
      } finally {
        raster?.release();
      }
    } finally {
      batch?.release();
    }
  }

  return {
    plan,
    draw,
    beginFrame,
    prepareSpatial(context: SequenceLayerContext) {
      if (preview !== 'advisory' || !pausedLayers.get(context)?.spatial || spatial) return;
      try {
        spatialRenderer(false);
      } catch {
        // A speculative WebGL open cannot fail the session. Retry on actual demand.
        reset();
      }
    },
    releaseMasks,
    releaseIdleMasks: () => masks?.releaseIdle() ?? false,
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
      releaseMasks();
      reset();
      events?.dispose();
      events = null;
      annotations.dispose();
    },
  };
}
