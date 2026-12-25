import { EditorInspectorDetails } from '../grouped';
import { EditorRasterEffectForm } from './form';
import { translateLayerEffects } from './helpers';
import { createDefaultEditorRasterEffect } from '../../controller/layer-effects/registry';
import type { EditorRasterEffectId } from '../../../features/editor/document/effects';
import { getAppliedRasterEffect, type EditorLayerEffectsTarget } from './shared';
import type { LayerEffectControls } from './controls';

const tone = ['brightness', 'contrast', 'saturation', 'vibrance', 'hue'] as const;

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
