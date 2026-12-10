import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { SizeControlsRow } from '../size-controls';
import { INSPECTOR_PRIMARY_BUTTON_CLASS_NAME } from '../chrome';
import { PanelSection } from '../tools/sections';
import { translateLayerEffects } from './helpers';
import type { EditorInspectorLayerEffectsProps } from './types';

function ResizeApplyButton(props: {
  className: string;
  layerId: string;
  layerSizeDraft: { width: number; height: number };
  onResizeLayer: EditorInspectorLayerEffectsProps['onResizeLayer'];
}) {
  return (
    <ProductActionButton
      type="button"
      className={props.className}
      onClick={() =>
        props.onResizeLayer(props.layerId, props.layerSizeDraft.width, props.layerSizeDraft.height)
      }
    >
      {translateLayerEffects('editor.toolbar.layerEffectsApplyResize')}
    </ProductActionButton>
  );
}

export function ResizeTransformationControls(
  props: Pick<
    EditorInspectorLayerEffectsProps,
    | 'layerAspectRatio'
    | 'layerSizeDraft'
    | 'layerSizeLocked'
    | 'layerSizeText'
    | 'onResizeLayer'
    | 'setLayerSizeDraft'
    | 'setLayerSizeLocked'
    | 'updateLockedDraft'
  > & { layerId: string }
) {
  const updateSize = (field: 'width' | 'height', value: number) => {
    props.setLayerSizeDraft((draft) =>
      props.updateLockedDraft(draft, field, value, props.layerSizeLocked, props.layerAspectRatio)
    );
  };
  return (
    <PanelSection
      label={translateLayerEffects('editor.toolbar.layerEffectsResize')}
      value={props.layerSizeText}
    >
      <div className="sniptale-parameter-stack">
        <SizeControlsRow
          width={props.layerSizeDraft.width}
          height={props.layerSizeDraft.height}
          locked={props.layerSizeLocked}
          onWidthChange={(value) => updateSize('width', value)}
          onHeightChange={(value) => updateSize('height', value)}
          onToggleLock={() => props.setLayerSizeLocked((locked) => !locked)}
        />
        <ResizeApplyButton
          className={INSPECTOR_PRIMARY_BUTTON_CLASS_NAME}
          layerId={props.layerId}
          layerSizeDraft={props.layerSizeDraft}
          onResizeLayer={props.onResizeLayer}
        />
      </div>
    </PanelSection>
  );
}
