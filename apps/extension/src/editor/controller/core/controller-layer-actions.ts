import { flushEditorFreehandCompletion } from '../draw-workflow/released';
import type {
  EditorRasterEffect,
  EditorRasterEffectId,
} from '../../../features/editor/document/effects';
import {
  applyLayerEffectForController,
  applyLayerTransformationForController,
  mergeSelectedLayersForController,
  rasterizeLayerForController,
  groupSelectedLayersForController,
  ungroupSelectedLayersForController,
  previewLayerEffectForController,
  removeLayerEffectForController,
  renameLayerForController,
  reorderLayerForController,
  reorderLayerBlockForController,
  resetLayerEffectPreviewForController,
  resizeLayerForController,
  selectLayerForController,
  toggleLayerLockForController,
  toggleLayerVisibilityForController,
  updateLayerEffectForController,
} from '../instance/actions/selection';
import type { EditorLayerTransformationId } from '../layer-effects/registry';
import { ImageEditorControllerCropActions } from './controller-crop-actions';
import { bakeEditorControllerLayerEffects } from '../public-api/layer-raster-actions/effects';
import { createControllerLayerMutationContext } from '../public-api/layer-raster-actions/context';
import { createEditorSceneStoreBridge } from '../public-api/scene-actions/store';
import { beginEditorImageComposition } from '../layer-effects/image-composition';
import {
  getLayerMaskActions,
  getCreateMaskAction,
  getFilterMaskActions,
} from '../layer-actions/layer-mask';
import { getEditorControllerCompoundActions } from '../public-api/layer-selection-actions';

export abstract class ImageEditorControllerLayerActions extends ImageEditorControllerCropActions {
  getCreateMaskAction(target: 'layer' | 'filters' = 'layer') {
    return getCreateMaskAction(this.getControllerInstance().getPublicApiAdapter(), target);
  }

  getFilterMaskActions(id: string) {
    return getFilterMaskActions(this.getControllerInstance().getPublicApiAdapter(), id);
  }

  getLayerMaskActions(id?: string) {
    const adapter = this.getControllerInstance().getPublicApiAdapter();
    return getLayerMaskActions(
      adapter,
      (target, options) => bakeEditorControllerLayerEffects(adapter, target, options),
      id
    );
  }

  getCompoundActions() {
    return getEditorControllerCompoundActions(this.getControllerInstance().getPublicApiAdapter());
  }

  reorderLayer(draggedId: string, targetId: string) {
    flushEditorFreehandCompletion(this.canvas);
    reorderLayerForController(this.getControllerInstance(), draggedId, targetId);
  }

  reorderLayerBlock(ids: readonly string[], beforeId: string | null) {
    flushEditorFreehandCompletion(this.canvas);
    reorderLayerBlockForController(this.getControllerInstance(), ids, beforeId);
  }

  selectLayer(
    id: string,
    options: {
      additive?: boolean;
      focusViewport?: boolean;
      preserveActiveTool?: boolean;
      range?: boolean;
      toggle?: boolean;
    } = {}
  ) {
    flushEditorFreehandCompletion(this.canvas);
    selectLayerForController(this.getControllerInstance(), id, options);
  }

  renameLayer(id: string, name: string) {
    flushEditorFreehandCompletion(this.canvas);
    renameLayerForController(this.getControllerInstance(), id, name);
  }

  toggleLayerVisibility(id: string) {
    flushEditorFreehandCompletion(this.canvas);
    toggleLayerVisibilityForController(this.getControllerInstance(), id);
  }

  toggleLayerLock(id: string) {
    flushEditorFreehandCompletion(this.canvas);
    toggleLayerLockForController(this.getControllerInstance(), id);
  }

  resizeLayer(id: string, width: number, height: number) {
    flushEditorFreehandCompletion(this.canvas);
    resizeLayerForController(this.getControllerInstance(), id, width, height);
  }

  async rasterizeLayer(id: string): Promise<boolean> {
    flushEditorFreehandCompletion(this.canvas);
    return rasterizeLayerForController(this.getControllerInstance(), id);
  }

  async mergeSelectedLayers() {
    flushEditorFreehandCompletion(this.canvas);
    await mergeSelectedLayersForController(this.getControllerInstance());
  }

  groupSelectedLayers() {
    flushEditorFreehandCompletion(this.canvas);
    return groupSelectedLayersForController(this.getControllerInstance());
  }

  ungroupSelectedLayers() {
    flushEditorFreehandCompletion(this.canvas);
    return ungroupSelectedLayersForController(this.getControllerInstance());
  }

  beginImageComposition(id: string) {
    flushEditorFreehandCompletion(this.canvas);
    const adapter = this.getControllerInstance().getPublicApiAdapter();
    return beginEditorImageComposition(
      createControllerLayerMutationContext(adapter),
      id,
      createEditorSceneStoreBridge(),
      (canvas) => this.canvas === canvas
    );
  }

  async applyLayerEffect(id: string, effect: EditorRasterEffect) {
    flushEditorFreehandCompletion(this.canvas);
    await applyLayerEffectForController(this.getControllerInstance(), id, effect);
  }

  async bakeLayerEffects(id: string) {
    flushEditorFreehandCompletion(this.canvas);
    await bakeEditorControllerLayerEffects(this.getControllerInstance().getPublicApiAdapter(), id);
  }

  async updateLayerEffect(id: string, effect: EditorRasterEffect, moveBy?: -1 | 1) {
    flushEditorFreehandCompletion(this.canvas);
    await updateLayerEffectForController(
      this.getControllerInstance(),
      id,
      effect,
      ...(moveBy === undefined ? [] : ([moveBy] as const))
    );
  }

  previewLayerEffect(id: string, effect: EditorRasterEffect) {
    flushEditorFreehandCompletion(this.canvas);
    previewLayerEffectForController(this.getControllerInstance(), id, effect);
  }

  resetLayerEffectPreview(id: string) {
    flushEditorFreehandCompletion(this.canvas);
    resetLayerEffectPreviewForController(this.getControllerInstance(), id);
  }

  removeLayerEffect(id: string, effectId: EditorRasterEffectId) {
    flushEditorFreehandCompletion(this.canvas);
    return removeLayerEffectForController(this.getControllerInstance(), id, effectId);
  }

  async applyLayerTransformation(id: string, transformationId: EditorLayerTransformationId) {
    flushEditorFreehandCompletion(this.canvas);
    await applyLayerTransformationForController(this.getControllerInstance(), id, transformationId);
  }
}
