import {
  createLayerMutationBindings,
  createLayerReachableSourceBindings,
  type LayerMutationBindingController,
  type LayerReachableSourceBindingController,
} from '../layer-bindings';
import type { EditorControllerPublicApiAdapter } from '../types';
import { RasterComputeError } from '../../../raster-editing/compute';
import { getEditorRasterRuntime } from '../../../raster-editing/runtime';
import type { LayerMutationContext } from '../../layer-effects/mutation-shared';
import {
  getEditorDocumentTransitionRevision,
  hasPendingEditorDocumentTransition,
} from '../../history/transition-queue';

type LayerRasterCanvasSourceController = Pick<
  EditorControllerPublicApiAdapter,
  'canvas' | 'source'
>;

export type LayerRasterMutationContextController = LayerRasterCanvasSourceController &
  LayerMutationBindingController;

export type LayerRasterReachableSourceContextController = LayerRasterCanvasSourceController &
  LayerReachableSourceBindingController &
  Pick<EditorControllerPublicApiAdapter, 'commitHistory'>;

export type LayerRasterResizeContextController = LayerRasterMutationContextController &
  LayerRasterReachableSourceContextController;

export function createControllerLayerMutationContext(
  controller: LayerRasterMutationContextController
) {
  return {
    canvas: controller.canvas,
    source: controller.source,
    ...createLayerMutationBindings(controller),
  };
}

/** Use the mounted raster session for correction preparation and preview lifetime. */
export function createControllerLayerCorrectionContext(
  controller: LayerRasterMutationContextController
): LayerMutationContext {
  const context = createControllerLayerMutationContext(controller);
  const runtime = controller.canvas ? getEditorRasterRuntime(controller.canvas) : null;
  if (!runtime) return context;
  return {
    ...context,
    rasterCorrections: {
      reset: () => runtime.clearPreparedPreview(),
      apply: async (id, updateEffects, preview) => {
        const { canvas } = context;
        const revision = getEditorDocumentTransitionRevision(canvas);
        const documentIsCurrent = () =>
          controller.canvas === canvas &&
          !hasPendingEditorDocumentTransition(canvas) &&
          getEditorDocumentTransitionRevision(canvas) === revision;
        if (!documentIsCurrent()) {
          if (preview) return;
          throw new RasterComputeError('cancelled');
        }
        let published = false;
        await runtime.runCorrectionPreparation(
          id,
          async (signal, runtimeIsCurrent) => {
            const isCurrent = () => runtimeIsCurrent() && documentIsCurrent();
            await runtime.adapter.hydrateTarget(signal, id);
            const target = runtime.adapter.resolveById(id);
            if (!target || target.permission !== 'allowed' || !isCurrent()) return;
            const effects = updateEffects(
              (target.identity.sniptaleEffects ?? []).map((effect) => ({ ...effect }))
            );
            if (target.kind !== 'background') {
              if (!preview) return;
              const prepared = await runtime.adapter.prepareNativeCorrectionPreview(
                target,
                effects,
                signal
              );
              if (!prepared) return;
              if (!isCurrent() || !runtime.adapter.isCurrent(target)) {
                prepared.dispose();
                return;
              }
              runtime.showPreparedPreview(id, prepared);
              return;
            }
            const candidate = await runtime.adapter.prepareBackgroundCorrection(
              target,
              effects,
              signal,
              preview || runtime.getSnapshot().editing
            );
            if (!isCurrent() || !runtime.adapter.isCurrent(target)) return;
            if (!preview) {
              published = await runtime.publishCorrection(
                target,
                { ...candidate, isCurrent: () => isCurrent() && candidate.isCurrent?.() !== false },
                signal
              );
              if (!published && isCurrent())
                throw new Error('Raster correction publication refused');
              return;
            }
            const prepared = await runtime.adapter.prepareCorrectionPreview(
              target,
              candidate,
              signal
            );
            if (!prepared) return;
            if (!isCurrent() || !runtime.adapter.isCurrent(target)) {
              prepared.dispose();
              return;
            }
            runtime.showPreparedPreview(id, prepared);
          },
          preview ? 'preview' : 'commit'
        );
        if (!preview && !published) throw new RasterComputeError('cancelled');
      },
    },
  };
}

export function createControllerLayerReachableSourceContext(
  controller: LayerRasterReachableSourceContextController
) {
  return {
    canvas: controller.canvas,
    source: controller.source,
    ...createLayerReachableSourceBindings(controller),
    commitHistory: () => controller.commitHistory(),
  };
}
