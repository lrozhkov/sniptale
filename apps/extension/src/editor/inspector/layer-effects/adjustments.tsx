import { useCallback, useLayoutEffect, useRef } from 'react';
import {
  EDITOR_IMAGE_BLEND_MODES,
  isEditorImageBlendMode,
  type EditorImageComposition,
} from '../../../features/editor/document/image-composition';
import { CompactSelect, NumericValueField } from '../../../ui/compact-inspector-controls';
import { useEditorController } from '../../application/controller-context';
import { EditorInspectorDetails } from '../grouped';
import { EditorRasterEffectForm } from './form';
import { translateLayerEffects } from './helpers';
import { createDefaultEditorRasterEffect } from '../../controller/layer-effects/registry';
import type { EditorRasterEffectId } from '../../../features/editor/document/effects';
import { getAppliedRasterEffect, type EditorLayerEffectsTarget } from './shared';
import type { LayerEffectControls } from './controls';

const tone = ['brightness', 'contrast', 'saturation', 'vibrance', 'hue'] as const;

function ImageCompositionRow(props: {
  id: string;
  composition: EditorImageComposition;
  controls: LayerEffectControls;
}) {
  const { id, composition, controls } = props;
  const controller = useEditorController();
  const gesture = useRef<ReturnType<typeof controller.beginImageComposition> | undefined>(
    undefined
  );
  const cancel = useCallback(() => {
    gesture.current?.cancel();
    gesture.current = undefined;
  }, []);
  useLayoutEffect(() => cancel, [cancel, controller, id]);
  function begin() {
    if (gesture.current === undefined) {
      controls.stopPreview();
      gesture.current = controller.beginImageComposition(id);
    }
    return gesture.current;
  }
  function commit(value: number | string) {
    begin()?.commit(value);
    gesture.current = undefined;
  }
  return (
    <div className="flex min-w-0 items-center gap-2">
      <CompactSelect
        appearance="plain"
        containerClassName="min-w-0 flex-1"
        disabled={controls.pending}
        aria-label={translateLayerEffects('editor.layerEffects.blendMode')}
        value={isEditorImageBlendMode(composition.mode) ? composition.mode : ''}
        placeholder={translateLayerEffects('editor.layerEffects.customBlend')}
        options={EDITOR_IMAGE_BLEND_MODES.map((value) => ({
          value,
          label: translateLayerEffects(`editor.layerEffects.blend.${value}`),
        }))}
        onChange={commit}
      />
      <NumericValueField
        label={translateLayerEffects('editor.raster.opacity')}
        disabled={controls.pending}
        value={Math.round(composition.opacity * 100)}
        min={0}
        max={100}
        step={5}
        unit="%"
        precision={0}
        enterBehavior="blur"
        onPreviewValue={(value) => begin()?.preview(value / 100)}
        onCommitValue={(value) => commit(value / 100)}
        onCancelValue={cancel}
      />
    </div>
  );
}

export function LayerEffectsAdjustments(props: {
  layer: EditorLayerEffectsTarget;
  controls: LayerEffectControls;
}) {
  const { controls } = props;
  const renderAdjustment = (id: EditorRasterEffectId) => {
    const accepted = getAppliedRasterEffect(props.layer, id);
    const effect = accepted?.enabled
      ? accepted
      : createDefaultEditorRasterEffect(id, { neutral: true });
    return (
      <EditorRasterEffectForm
        key={`${id}:${controls.failedEdit}`}
        effect={effect}
        disabled={controls.pending}
        {...controls}
      />
    );
  };

  return (
    <section
      aria-label={translateLayerEffects('editor.toolbar.layerEffectsAdjustments')}
      className="sniptale-parameter-stack"
      data-section="adjustments"
    >
      {props.layer.composition && (
        <ImageCompositionRow
          key={props.layer.id}
          id={props.layer.id}
          composition={props.layer.composition}
          controls={controls}
        />
      )}
      <EditorInspectorDetails
        initiallyOpen
        label={translateLayerEffects('editor.layerEffects.toneAndColor')}
        level="section"
        preferenceId="layer-effects:color"
      >
        {tone.map(renderAdjustment)}
      </EditorInspectorDetails>
      <EditorInspectorDetails
        label={translateLayerEffects('editor.layerEffects.gamma')}
        level="section"
        preferenceId="layer-effects:gamma"
      >
        {renderAdjustment('gamma')}
      </EditorInspectorDetails>
    </section>
  );
}
