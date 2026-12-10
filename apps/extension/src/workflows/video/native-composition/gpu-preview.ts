import { createEffectRuntimeGpuFrameReuse } from '../../../features/video/composition/effect-runtime/runtime/gpu-frame-reuse';
import {
  createSceneSpotlightMaterialOwner,
  type SceneSpotlightMaterialSource,
} from '../../../features/video/composition/draw/spotlight-material';
import { hasSourceImageFilters } from '../../../features/image-filters/contract';
import { resolveProjectOutputTransform } from '../../../features/video/project/export/output-dimensions';
import type { EffectRuntimeInputComposition } from '../../../features/video/composition/effect-runtime/frame/inputs';
import { isPreviewFrameGpuIsolated } from './source-frames';
import type { GpuPreviewTarget } from '../../../features/video/composition/canvas/preview-presentation';
import { createNativeEffectPreparation } from './effect-preparation';
import type { EffectRuntimeSandboxExecutor } from '../../../contracts/effect-runtime/types';
import { prepareEffectRuntimeGpuScene } from '../../../features/video/composition/effect-runtime/render/gpu-plan';
import { createNativeGpuPreviewMaterials } from './gpu-preview-materials';
import { nativeGpuBorderLayer } from './gpu-preview-video';
import type { PreviewRendererStatus } from '../../../features/video/preview/preferences';
import {
  createGpuPreviewRenderer,
  GpuPreviewDeviceError,
  type GpuPreviewRenderer,
  type GpuPreviewLayer,
} from '../../../features/video/composition/canvas/gpu-preview';

import { captureNativePreviewSources, nativeCameraUsesDepth } from './frame-plan';

import { buildNativeGpuPreviewLayers } from './gpu-preview-layers';
import {
  getFittedMediaContentFrame,
  getFittedMediaWindowFrame,
} from '../../../features/video/composition/draw/fitted-media';
import { admittedVisualWindowHeader } from '../../../features/video/composition/draw/window-header';
import { roundedWindowRadius } from '../../../features/video/project/window-geometry';
import { motionCameraProjection } from '../../../features/video/composition/motion/spatial';
import {
  invertQuickEditProjection,
  multiplyQuickEditProjections,
  type QuickEditHomography,
} from '../../../features/video/composition/motion/spatial-geometry';

import type { resolveVideoCompositionRenderPasses } from '../../../features/video/composition/timeline/render';
import type { VideoCompositionVisualLayer } from '../../../features/video/composition/types';
import type { PreviewSceneRenderInput as Input, NativeGpuPreviewRenderer } from './types';
import {
  publishCompletedPreviewFrame,
  resolvePreparedPreviewSceneCanvas,
  resolvePreviewSceneCanvasLayout,
  resolvePreviewCompositionFrameSize,
} from './canvas';

type Passes = ReturnType<typeof resolveVideoCompositionRenderPasses>;
type VideoLayer = Extract<VideoCompositionVisualLayer, { kind: 'video' }>;
const IDENTITY: QuickEditHomography = [1, 0, 0, 0, 1, 0, 0, 0, 1];

function admittedLayer(input: Input, passes: Passes, depth = false): VideoLayer | null {
  if (input.preparedFrame?.sourceFrames?.sampling) return null;
  const frame = passes.overlayFrame;
  const pass = passes.visualPasses[0];
  const layer = frame.visualLayers[0];
  if (
    passes.visualPasses.length !== 1 ||
    !pass ||
    pass.alpha !== 1 ||
    pass.transitionOverlays.length ||
    frame.visualLayers.length !== 1 ||
    !layer ||
    layer.kind !== 'video' ||
    layer.trackRole === 'CAMERA' ||
    !!(layer.clip.sourceFilters && hasSourceImageFilters(layer.clip.sourceFilters)) ||
    layer.opacity !== 1 ||
    layer.effectViewportRaster ||
    layer.effectActionsOnly ||
    layer.actions?.length ||
    layer.borders?.length ||
    layer.spotlights?.length ||
    (!depth &&
      (layer.sourceContentTransform ||
        layer.clip.sourceCrop ||
        frame.camera.sourceContentTransform)) ||
    frame.effectRuntimePlans.length ||
    frame.effectInputLayers.length ||
    frame.sceneSpotlights?.length ||
    frame.actions.length ||
    frame.cursor ||
    (frame.camera.sourceClipId && frame.camera.sourceClipId !== layer.clipId)
  )
    return null;
  const activeDepth = nativeCameraUsesDepth(frame.camera);
  if (depth ? !activeDepth || layer.rotation !== 0 : activeDepth) return null;
  const orientation = input.decodedVideoFrames?.get(layer.clipId)?.orientation;
  if (orientation && (orientation.rotation !== 0 || orientation.flip)) return null;
  const state = layer.renderState;
  if (
    state.blurAmount !== 0 ||
    state.opacityMultiplier !== 1 ||
    state.scaleX !== 1 ||
    state.scaleY !== 1 ||
    state.translateX !== 0 ||
    state.translateY !== 0
  )
    return null;
  return layer;
}

function layerInverse(layer: VideoLayer, passes: Passes): QuickEditHomography | null {
  const camera = passes.overlayFrame.camera;
  const projection: QuickEditHomography = motionCameraProjection(camera) ?? [
    camera.scale,
    0,
    -camera.viewportX * camera.scale,
    0,
    camera.scale,
    -camera.viewportY * camera.scale,
    0,
    0,
    1,
  ];
  const angle = (layer.rotation * Math.PI) / 180;
  const c = Math.cos(angle),
    s = Math.sin(angle);
  const x = layer.x + layer.width / 2,
    y = layer.y + layer.height / 2;
  const rotation: QuickEditHomography = [
    c,
    -s,
    x - c * x + s * y,
    s,
    c,
    y - s * x - c * y,
    0,
    0,
    1,
  ];
  return invertQuickEditProjection(multiplyQuickEditProjections(projection, rotation));
}

/** A preview session owns the backend, its immutable raster revisions and captured raw frames. */
export function createNativeGpuPreviewRenderer(
  createBackend: typeof createGpuPreviewRenderer = createGpuPreviewRenderer,
  options: {
    maximumInFlight?: 1 | 2;
    preparedScene?: boolean;
    /** Optional retained destination limit; does not change frame concurrency. */
    maximumPresentationSurfaces?: number;
    /** Optional retained destination storage limit; does not change the texture budget. */
    maximumPresentationBytes?: number;
    createPreparationExecutor?: (ownerDocument: Document) => EffectRuntimeSandboxExecutor;
  } = {}
): NativeGpuPreviewRenderer {
  let backend: GpuPreviewRenderer | null = null;
  let preparation: Promise<GpuPreviewRenderer | null> | null = null;
  let unavailable = false;
  let fallbackReason: PreviewRendererStatus['fallback'];
  let disposed = false;
  let active = 0;
  let publicationHolds = 0;
  let materialsReleased = false;
  const lifetime = new AbortController();
  const effectPreparation = createNativeEffectPreparation(options.createPreparationExecutor);
  const effectFrameReuse = createEffectRuntimeGpuFrameReuse();
  const spotlightMaterials = createSceneSpotlightMaterialOwner();
  const maximumInFlight = options.maximumInFlight ?? 1;
  const slots = Array.from({ length: maximumInFlight }, () => ({
    materials: createNativeGpuPreviewMaterials(),
    busy: false,
    submitted: false,
    exclusive: false,
  }));
  const settleRetirement = () => {
    if (active) return;
    if ((disposed || unavailable) && !materialsReleased) {
      materialsReleased = true;
      spotlightMaterials.dispose();
      effectFrameReuse.dispose();
      for (const slot of slots) slot.materials.dispose();
    }
    if ((disposed || unavailable) && !publicationHolds) {
      const provider = backend;
      backend = null;
      provider?.dispose();
    }
  };
  const prepareBackend = () => {
    if (!preparation) {
      const opening =
        options.maximumPresentationSurfaces !== undefined ||
        options.maximumPresentationBytes !== undefined
          ? createBackend({
              maximumInFlight,
              ...(options.maximumPresentationSurfaces === undefined
                ? {}
                : { maximumPresentationSurfaces: options.maximumPresentationSurfaces }),
              ...(options.maximumPresentationBytes === undefined
                ? {}
                : { maximumPresentationBytes: options.maximumPresentationBytes }),
            })
          : maximumInFlight === 1
            ? createBackend()
            : createBackend({ maximumInFlight });
      preparation = opening.then((provider) => {
        backend = provider;
        if (!provider) {
          unavailable = true;
          fallbackReason = 'unavailable';
        }
        settleRetirement();
        return provider;
      });
    }
    return preparation;
  };
  const reportDeviceFailure = () => {
    unavailable = true;
    effectPreparation.dispose();
    fallbackReason = 'device-failed';
    settleRetirement();
  };
  return {
    prepareAnnotation: effectPreparation.start,
    async acquireCompositionBackend(signal) {
      signal.throwIfAborted();
      lifetime.signal.throwIfAborted();
      if (unavailable || typeof VideoFrame === 'undefined') return null;
      let renderer: GpuPreviewRenderer | null;
      try {
        if (backend) renderer = backend;
        else {
          const interest = AbortSignal.any([signal, lifetime.signal]);
          const cancelled = Promise.withResolvers<never>();
          const cancel = () => cancelled.reject(interest.reason);
          interest.addEventListener('abort', cancel, { once: true });
          try {
            renderer = await Promise.race([prepareBackend(), cancelled.promise]);
          } finally {
            interest.removeEventListener('abort', cancel);
          }
        }
      } catch (error) {
        if (!(error instanceof GpuPreviewDeviceError)) throw error;
        reportDeviceFailure();
        return null;
      }
      signal.throwIfAborted();
      lifetime.signal.throwIfAborted();
      if (!renderer || unavailable) return null;
      publicationHolds++;
      let released = false;
      return {
        renderer,
        reportDeviceFailure,
        release() {
          if (released) return;
          released = true;
          publicationHolds--;
          settleRetirement();
        },
      };
    },
    get prepareEffectFrames() {
      return unavailable ? undefined : effectFrameReuse.prepare;
    },
    get fallbackReason() {
      return fallbackReason;
    },
    get acceptsNativeFrames() {
      return backend !== null && !unavailable && !disposed;
    },
    dispose() {
      disposed = true;
      effectPreparation.dispose();
      effectFrameReuse.dispose();
      lifetime.abort();
      settleRetirement();
    },
    async render(input, passes, finish, isInvalidated, effects, finalArtworkRequired = true) {
      const layer = admittedLayer(input, passes);
      const depthLayer = admittedLayer(input, passes, true);
      if (disposed || unavailable || typeof VideoFrame === 'undefined') return undefined;
      const exclusive = Boolean(
        isPreviewFrameGpuIsolated(input) && (input.acquireGpuOutput || input.consumeGpuFrame)
      );
      if (
        active &&
        (!exclusive || slots.some((slot) => slot.busy && (!slot.exclusive || !slot.submitted)))
      )
        throw new Error('Native GPU preview overlap is unavailable.');
      const slot = slots.find((candidate) => !candidate.busy);
      if (!slot) throw new Error('Native GPU preview overlap is unavailable.');
      const materials = slot.materials;
      input = {
        ...input,
        signal: AbortSignal.any(input.signal ? [input.signal, lifetime.signal] : [lifetime.signal]),
      };
      const inverse = layer || depthLayer ? layerInverse((layer ?? depthLayer)!, passes) : null;
      const output = resolvePreviewCompositionFrameSize(input);
      if (!output) return false;
      active++;
      slot.busy = true;
      slot.submitted = false;
      slot.exclusive = exclusive;
      let capturedSources: ReturnType<typeof captureNativePreviewSources> = null;
      let inputDeviceFailure: GpuPreviewDeviceError | undefined;
      let plan: Awaited<ReturnType<typeof buildNativeGpuPreviewLayers>> | undefined;
      let decoration: ReturnType<typeof materials.decoration> | undefined;
      let artwork: HTMLCanvasElement | undefined;
      let bordersArtwork: HTMLCanvasElement | undefined;
      const inks = new Map<string, ReturnType<typeof materials.borderInk>>();
      const borderInk = options.preparedScene
        ? (color: string) => {
            let ink = inks.get(color);
            if (!ink) {
              ink = materials.borderInk(input.canvas.ownerDocument, color);
              inks.set(color, ink);
            }
            return ink.layer;
          }
        : undefined;
      let bitmap: ImageBitmap | undefined;
      let staging: HTMLCanvasElement | undefined;
      let acquiredOutput: GpuPreviewTarget | undefined;
      let consuming = false;
      let preparedEffects: Awaited<ReturnType<typeof prepareEffectRuntimeGpuScene>> | undefined;
      try {
        const provider = await prepareBackend();
        if (disposed) return false;
        if (!provider || unavailable) return undefined;
        if (input.acquireGpuOutput && !provider.createSurface) {
          unavailable = true;
          fallbackReason = 'unavailable';
          return undefined;
        }
        if (input.signal?.aborted || isInvalidated()) return false;
        capturedSources = captureNativePreviewSources(input, passes);
        if (!capturedSources) return false;
        const { frames: captured, media, forFrame } = capturedSources;
        if (typeof effects === 'function') {
          effects = await effects((request) =>
            composeNativeGpuEffectInput({
              spotlightMaterial: spotlightMaterials.acquire,
              input,
              passes,
              request,
              materials,
              provider,
              captured,
              media,
              forFrame,
              isInvalidated: () => disposed || isInvalidated(),
              onDeviceFailure: (error) => {
                inputDeviceFailure = error;
              },
            })
          );
        }
        const backdrop = materials.background(input, passes);
        const createArtwork = (phase: 'borders' | 'final') => {
          const canvas = input.canvas.ownerDocument.createElement('canvas');
          const size = phase === 'final' && input.sceneOutput ? input.sceneOutput : input.project;
          canvas.width = size.width;
          canvas.height = size.height;
          const transform =
            phase === 'final' && input.sceneOutput
              ? resolveProjectOutputTransform(input.project, input.sceneOutput)
              : { offsetX: 0, offsetY: 0, scale: 1 };
          const context = canvas.getContext('2d');
          if (!context) throw new Error('Preview artwork is unavailable.');
          finish(
            {
              context,
              bounds: { width: canvas.width, height: canvas.height },
              dpr: 1,
              viewport: {
                ...transform,
                width: input.project.width * transform.scale,
                height: input.project.height * transform.scale,
              },
            },
            phase
          );
          return canvas;
        };
        let viewportBorders: GpuPreviewLayer[] = [];
        if (passes.overlayFrame.viewportBorders?.length) {
          const size = { width: input.project.width, height: input.project.height };
          const rect = { x: 0, y: 0, ...size };
          const stroke =
            borderInk && nativeGpuBorderLayer(borderInk, passes.overlayFrame.viewportBorders, rect);
          if (!stroke) {
            bordersArtwork = createArtwork('borders');
            viewportBorders = [{ source: bordersArtwork, rect, inverse: IDENTITY }];
          } else viewportBorders = [stroke];
        }
        let layers: GpuPreviewLayer[];
        const selectedLayer = layer ?? depthLayer;
        const source = selectedLayer && captured.get(selectedLayer.clipId);
        const decoded = selectedLayer && input.decodedVideoFrames?.get(selectedLayer.clipId);
        const directDimensions =
          !decoded ||
          (source &&
            decoded.sourceWidth === source.displayWidth &&
            decoded.sourceHeight === source.displayHeight);
        if (layer && inverse && source && directDimensions) {
          const fitted = {
            frame: { x: layer.x, y: layer.y, width: layer.width, height: layer.height },
            fitMode: layer.clip.fitMode,
            sourceWidth: source.displayWidth,
            sourceHeight: source.displayHeight,
            displayScale: 1,
            ...admittedVisualWindowHeader(layer.clip, input.imageBank, false),
          };
          const window = getFittedMediaWindowFrame(fitted);
          decoration = materials.decoration(input, layer, source, inverse);
          layers = [
            ...(backdrop ? [backdrop] : []),
            ...decoration.layers,
            {
              source,
              rect: getFittedMediaContentFrame(fitted),
              inverse,
              clip: {
                rect: window,
                radius: roundedWindowRadius(
                  window.width,
                  window.height,
                  layer.clip.windowCornerRadius ?? 0
                ),
              },
            },
          ];
        } else if (depthLayer && inverse && source && directDimensions) {
          const retained = await materials.depth(
            {
              input,
              passes,
              sources: captured,
              media,
              sourceForFrame: forFrame,
              background: backdrop,
            },
            depthLayer,
            source,
            inverse,
            () => disposed
          );
          if (!retained) return false;
          layers = retained;
        } else {
          plan = await buildNativeGpuPreviewLayers({
            preparedScene: options.preparedScene === true,
            ...(borderInk ? { borderInk } : {}),
            spotlightMaterial: spotlightMaterials.acquire,
            sourceMask: materials.sourceMask,
            sourceDecoration: materials.sourceDecoration,
            sourceHeader: materials.sourceHeader,
            annotationMask: materials.annotationMask,
            input,
            passes,
            sources: captured,
            sourceForFrame: forFrame,
            media,
            snapshotGroup: async (group) => {
              const bitmap = await provider.render({
                output: group.output,
                logical: group.logical,
                layers: group.layers,
                signal: input.signal ?? new AbortController().signal,
              });
              if (disposed || input.signal?.aborted || isInvalidated()) {
                bitmap.close();
                throw new DOMException('Exposure snapshot was cancelled', 'AbortError');
              }
              return bitmap;
            },
            ...(effects ? { effects } : {}),
            background: backdrop,
            viewportBorders,
          });
          layers = plan.layers;
        }
        if (layer || depthLayer) layers.push(...viewportBorders);
        if (finalArtworkRequired) {
          artwork = createArtwork('final');
          if (!input.sceneOutput)
            layers.push({
              source: artwork,
              rect: { x: 0, y: 0, width: artwork.width, height: artwork.height },
              inverse: IDENTITY,
            });
        }
        let prepared: ReturnType<typeof resolvePreparedPreviewSceneCanvas> = null;
        let layout: ReturnType<typeof resolvePreviewSceneCanvasLayout>;
        if (input.acquireGpuOutput || input.consumeGpuFrame) {
          layout = resolvePreviewSceneCanvasLayout(input);
          if (
            layout.bounds.width <= 0 ||
            layout.bounds.height <= 0 ||
            layout.viewport.width <= 0 ||
            layout.viewport.height <= 0
          )
            return false;
        } else {
          staging = input.stagingCanvas?.() ?? input.canvas.ownerDocument.createElement('canvas');
          prepared = resolvePreparedPreviewSceneCanvas({
            ...input,
            canvas: staging,
            viewportCanvas: input.canvas,
            shouldClearCanvas: false,
          });
          if (!prepared) return false;
          layout = { ...prepared, backing: { width: staging.width, height: staging.height } };
        }
        const viewport = layout.viewport;
        let presentationLayers = layers;
        let logical = { width: input.project.width, height: input.project.height };
        if (
          Math.abs(viewport.offsetX) > 1e-6 ||
          Math.abs(viewport.offsetY) > 1e-6 ||
          Math.abs(viewport.width - layout.bounds.width) > 1e-6 ||
          Math.abs(viewport.height - layout.bounds.height) > 1e-6
        ) {
          logical = { width: layout.bounds.width, height: layout.bounds.height };
          const presentationBackdrop = materials.background(
            input,
            passes,
            logical,
            'native-presentation-background'
          );
          presentationLayers = [
            ...(presentationBackdrop ? [presentationBackdrop] : []),
            {
              source: { kind: 'group', output, logical: input.project, layers },
              rect: {
                x: viewport.offsetX,
                y: viewport.offsetY,
                width: viewport.width,
                height: viewport.height,
              },
              inverse: IDENTITY,
            },
          ];
        }
        if (artwork && input.sceneOutput) {
          presentationLayers = [
            ...presentationLayers,
            {
              source: artwork,
              rect: { x: 0, y: 0, width: logical.width, height: logical.height },
              inverse: IDENTITY,
            },
          ];
        }
        preparedEffects = await prepareEffectRuntimeGpuScene({
          boundTextures: !!input.preparedFrame?.sourceFrames?.sampling,
          layers: presentationLayers,
          gpu: provider,
          signal: input.signal ?? new AbortController().signal,
        });
        const request = {
          output: layout.backing,
          logical,
          layers: preparedEffects.layers,
          ...(options.preparedScene ? { retainDraws: true as const } : {}),
          signal: input.signal ?? new AbortController().signal,
          onSubmitted() {
            slot.submitted = true;
            input.onGpuSubmitted?.();
          },
        };
        if (input.consumeGpuFrame) {
          consuming = true;
          await input.consumeGpuFrame(
            provider,
            {
              kind: 'group',
              output: request.output,
              logical: request.logical,
              layers: request.layers,
            },
            request.onSubmitted
          );
          consuming = false;
          if (input.signal?.aborted || disposed || isInvalidated()) return false;
          return true;
        }
        if (input.acquireGpuOutput) {
          const target = input.acquireGpuOutput(layout.backing, provider);
          acquiredOutput = target;
          await target.surface.present(request);
          if (input.signal?.aborted || disposed || isInvalidated()) return false;
          publicationHolds++;
          acquiredOutput = undefined;
          let released = false;
          return {
            canvas: target.canvas,
            release() {
              if (released) return;
              released = true;
              try {
                target.release();
              } finally {
                publicationHolds--;
                settleRetirement();
              }
            },
          };
        }
        if (!prepared || !staging) return false;
        bitmap = await provider.render(request);
        if (input.signal?.aborted || disposed || isInvalidated()) return false;
        prepared.context.save();
        try {
          prepared.context.setTransform(1, 0, 0, 1, 0, 0);
          prepared.context.globalAlpha = 1;
          prepared.context.globalCompositeOperation = 'copy';
          prepared.context.filter = 'none';
          prepared.context.shadowColor = 'transparent';
          prepared.context.shadowBlur =
            prepared.context.shadowOffsetX =
            prepared.context.shadowOffsetY =
              0;
          prepared.context.drawImage(bitmap, 0, 0, staging.width, staging.height);
          if (input.signal?.aborted || disposed || isInvalidated()) return false;
          publishCompletedPreviewFrame(input.canvas, staging, !input.deferFrameEvent);
          return true;
        } finally {
          prepared.context.restore();
        }
      } catch (error) {
        if (consuming) throw error;
        if (input.signal?.aborted || disposed || isInvalidated()) return false;
        if (error instanceof GpuPreviewDeviceError || inputDeviceFailure) {
          reportDeviceFailure();
          return undefined;
        }
        throw error;
      } finally {
        try {
          acquiredOutput?.release();
        } finally {
          try {
            bitmap?.close();
            capturedSources?.release();
            preparedEffects?.release();
            plan?.release();
            decoration?.release();
            for (const ink of inks.values()) ink.release();
            if (artwork) artwork.width = artwork.height = 0;
            if (bordersArtwork) bordersArtwork.width = bordersArtwork.height = 0;
            if (staging && !input.stagingCanvas) staging.width = staging.height = 0;
          } finally {
            slot.busy = false;
            active--;
            settleRetirement();
          }
        }
      }
    },
  };
}

/** A dependent GPU input owns its temporary graph and readback independently of scene output. */
async function composeNativeGpuEffectInput(args: {
  spotlightMaterial: SceneSpotlightMaterialSource;
  input: Input;
  passes: Passes;
  request: EffectRuntimeInputComposition;
  materials: ReturnType<typeof createNativeGpuPreviewMaterials>;
  provider: GpuPreviewRenderer;
  captured: ReadonlyMap<string, VideoFrame>;
  media: NonNullable<ReturnType<typeof captureNativePreviewSources>>['media'];
  forFrame: NonNullable<ReturnType<typeof captureNativePreviewSources>>['forFrame'];
  isInvalidated(): boolean;
  onDeviceFailure(error: GpuPreviewDeviceError): void;
}) {
  const {
    input,
    passes,
    request,
    materials,
    provider,
    captured,
    media,
    forFrame,
    isInvalidated,
    onDeviceFailure,
  } = args;
  let graph: Awaited<ReturnType<typeof buildNativeGpuPreviewLayers>> | undefined;
  let completed: ImageBitmap | undefined;
  try {
    const effectFrame = {
      ...passes.overlayFrame,
      visualLayers: [...request.layers],
      effectInputLayers: [],
      effectRuntimePlans: [],
      actions: [],
      cursor: null,
      sceneSpotlights: request.scene?.frame.sceneSpotlights ?? [],
    };
    const backdrop = materials.background(
      { ...input, currentTime: request.time ?? input.currentTime },
      {
        ...passes,
        overlayFrame: {
          ...passes.overlayFrame,
          camera: request.camera ?? passes.overlayFrame.camera,
        },
      }
    );
    graph = await buildNativeGpuPreviewLayers({
      spotlightMaterial: args.spotlightMaterial,
      sourceMask: materials.sourceMask,
      sourceDecoration: materials.sourceDecoration,
      sourceHeader: materials.sourceHeader,
      annotationMask: materials.annotationMask,
      input: { ...input, currentTime: request.time ?? input.currentTime },
      passes: {
        overlayFrame: effectFrame,
        visualPasses: [
          {
            alpha: 1,
            time: input.currentTime,
            frame: effectFrame,
            transitionOverlays: [],
          },
        ],
      },
      sources: captured,
      sourceForFrame: (_frame, time, layers) =>
        forFrame(
          request.scene?.frame ?? passes.overlayFrame,
          request.time ?? time,
          layers,
          'effectInput'
        ),
      media,
      background: backdrop,
      inputComposition: request,
    });
    completed = await provider.render({
      output: request.renderDimensions,
      logical: request.dimensions,
      layers: graph.layers,
      signal: input.signal ?? new AbortController().signal,
    });
    if (isInvalidated() || input.signal?.aborted)
      throw new DOMException('Effect input was cancelled', 'AbortError');
    const result = completed;
    completed = undefined;
    return result;
  } catch (error) {
    if (error instanceof GpuPreviewDeviceError) onDeviceFailure(error);
    throw error;
  } finally {
    completed?.close();
    graph?.release();
  }
}
