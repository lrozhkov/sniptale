import type { EditorLayerEffectsTarget } from './shared';
import React from 'react';
import { FlipHorizontal2, FlipVertical2, RotateCcw, RotateCw } from 'lucide-react';
import type { EditorSelectionState } from '../../../features/editor/document/types';
import type { EditorLayerTransformationId } from '../../controller/layer-effects/registry';
import { ToggleGrid } from '../../chrome/ui';
import { INSPECTOR_SECTION_LABEL_CLASS_NAME } from '../chrome';
import { translateLayerEffectName, translateLayerEffects } from './helpers';
import { ResizeTransformationControls } from './resize-controls';
import type { EditorInspectorLayerEffectsProps } from './types';

const TRANSFORMATION_ACTIONS: Array<{
  icon: React.ReactNode;
  id: EditorLayerTransformationId;
  titleKey: `editor.layerEffects.${string}`;
}> = [
  {
    icon: <FlipHorizontal2 size={15} strokeWidth={2} />,
    id: 'flip-horizontal',
    titleKey: 'editor.layerEffects.flipHorizontal',
  },
  {
    icon: <FlipVertical2 size={15} strokeWidth={2} />,
    id: 'flip-vertical',
    titleKey: 'editor.layerEffects.flipVertical',
  },
  {
    icon: <RotateCcw size={15} strokeWidth={2} />,
    id: 'rotate-left',
    titleKey: 'editor.layerEffects.rotateLeft',
  },
  {
    icon: <RotateCw size={15} strokeWidth={2} />,
    id: 'rotate-right',
    titleKey: 'editor.layerEffects.rotateRight',
  },
];

const EDITOR_INSPECTOR_SECTION_CLASS_NAME = 'sniptale-parameter-stack focus:outline-none';

function LayerTransformationActions(props: {
  applyLayerTransformation: EditorInspectorLayerEffectsProps['applyLayerTransformation'];
  layerId: string;
}) {
  return (
    <ToggleGrid
      ariaLabel={translateLayerEffects('editor.layerEffects.flipAndRotate')}
      columns={4}
      optionClassName="h-8! w-8 px-0!"
      options={TRANSFORMATION_ACTIONS.map((action) => ({
        active: false,
        icon: action.icon,
        label: translateLayerEffectName(action.titleKey),
        onToggle: () => void props.applyLayerTransformation(props.layerId, action.id),
      }))}
    />
  );
}

function TransformationEditor(
  props: Pick<
    EditorInspectorLayerEffectsProps,
    | 'applyLayerTransformation'
    | 'layerAspectRatio'
    | 'layerSizeDraft'
    | 'layerSizeLocked'
    | 'layerSizeText'
    | 'onResizeLayer'
    | 'setLayerSizeDraft'
    | 'setLayerSizeLocked'
    | 'updateLockedDraft'
  > & {
    layerId: string;
    showResizeControls: boolean;
  }
) {
  return (
    <section
      aria-label={translateLayerEffects('editor.toolbar.layerEffectsTransformations')}
      className={EDITOR_INSPECTOR_SECTION_CLASS_NAME}
      data-section="transformations"
      tabIndex={-1}
    >
      {props.showResizeControls ? (
        <ResizeTransformationControls
          layerId={props.layerId}
          layerSizeText={props.layerSizeText}
          layerSizeDraft={props.layerSizeDraft}
          layerSizeLocked={props.layerSizeLocked}
          layerAspectRatio={props.layerAspectRatio}
          setLayerSizeDraft={props.setLayerSizeDraft}
          setLayerSizeLocked={props.setLayerSizeLocked}
          updateLockedDraft={props.updateLockedDraft}
          onResizeLayer={props.onResizeLayer}
        />
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <span className={INSPECTOR_SECTION_LABEL_CLASS_NAME}>
          {translateLayerEffects('editor.layerEffects.flipAndRotate')}
        </span>
        <LayerTransformationActions
          applyLayerTransformation={props.applyLayerTransformation}
          layerId={props.layerId}
        />
      </div>
    </section>
  );
}

export function LayerEffectsEditor(
  props: Omit<Parameters<typeof TransformationEditor>[0], 'layerId' | 'showResizeControls'> & {
    layer: EditorLayerEffectsTarget;
    selection: EditorSelectionState;
  }
) {
  const { layer, selection, ...controls } = props;
  return (
    <TransformationEditor
      {...controls}
      layerId={layer.id}
      showResizeControls={
        selection.selectedObjectCount === 1 &&
        selection.selectedObjectId === layer.id &&
        (selection.selectedObjectWidth ?? 0) > 0 &&
        (selection.selectedObjectHeight ?? 0) > 0
      }
    />
  );
}
