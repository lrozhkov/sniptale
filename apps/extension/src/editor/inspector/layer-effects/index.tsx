import React from 'react';
import { Contrast, Move, Sparkles } from 'lucide-react';
import { ToggleGrid } from '../../chrome/ui';
import type { EditorLayerEffectCategory } from '../../../features/editor/document/effects';
import type { EditorLayerEffectsTarget } from './shared';
import { translate } from '../../../platform/i18n';
import { EmptyState, StatusRow } from '../../../ui/compact-inspector-controls';
import { EditorInspectorGroupSection } from '../grouped';
import { PresetDrawerHost } from '../../../ui/preset-drawer/drawer';
import './layer-effects.css';
import { LayerEffectsFilters } from './catalog';
import { LayerEffectsAdjustments } from './adjustments';
import { useLayerEffectControls } from './controls';
import { LayerEffectsEditor } from './effect-editor';
import {
  getLayerEffectCategoryLabel,
  resolveLayerEffectsActiveLayer,
  translateLayerEffects,
} from './helpers';
import { pickLayerEffectEditorControlProps } from './props';
import type { EditorInspectorLayerEffectsProps } from './types';

const LAYER_EFFECT_CATEGORIES = [
  { category: 'adjustments', icon: Contrast },
  { category: 'transformations', icon: Move },
  { category: 'filters', icon: Sparkles },
] satisfies ReadonlyArray<{ category: EditorLayerEffectCategory; icon: typeof Contrast }>;

const EDITOR_INSPECTOR_SECTION_CLASS_NAME = 'py-2 first:pt-0 last:pb-0 focus:outline-none';

function LayerEffectsCategoryRow(props: {
  activeLayer: EditorLayerEffectsTarget;
  layerEffectsState: EditorInspectorLayerEffectsProps['layerEffectsState'];
  onOpenLayerEffects: EditorInspectorLayerEffectsProps['onOpenLayerEffects'];
}) {
  return (
    <ToggleGrid
      columns={3}
      showLabelsWithIcons
      ariaLabel={translate('editor.toolbar.layerEffectsTitle')}
      options={LAYER_EFFECT_CATEGORIES.map(({ category, icon: Icon }) => ({
        active: category === props.layerEffectsState.category,
        icon: <Icon size={16} />,
        label: getLayerEffectCategoryLabel(category),
        onToggle: () =>
          props.onOpenLayerEffects(props.activeLayer.id, category, null, { focusViewport: false }),
      }))}
    />
  );
}

function LayerEffectsLayerSection(
  props: Pick<EditorInspectorLayerEffectsProps, 'layerEffectsState' | 'onOpenLayerEffects'> & {
    activeLayer: EditorLayerEffectsTarget;
  }
) {
  return (
    <section
      aria-label={translateLayerEffects('editor.layerEffects.selectedLayer')}
      className="layer-effects-header"
      data-section="layer"
      tabIndex={-1}
    >
      <EditorInspectorGroupSection>
        <StatusRow
          label={translateLayerEffects('editor.layerEffects.selectedLayer')}
          value={props.activeLayer.name}
        />
        <LayerEffectsCategoryRow
          activeLayer={props.activeLayer}
          layerEffectsState={props.layerEffectsState}
          onOpenLayerEffects={props.onOpenLayerEffects}
        />
      </EditorInspectorGroupSection>
    </section>
  );
}

function LayerEffectsEmptyState() {
  return (
    <div data-ui="editor.inspector.sections">
      <section
        aria-label={translateLayerEffects('editor.toolbar.layerEffectsSelectLayer')}
        className={EDITOR_INSPECTOR_SECTION_CLASS_NAME}
        data-section="empty"
        tabIndex={-1}
      >
        <EmptyState>{translateLayerEffects('editor.toolbar.layerEffectsSelectLayer')}</EmptyState>
      </section>
    </div>
  );
}

function LayerEffectsBody(
  props: EditorInspectorLayerEffectsProps & { activeLayer: EditorLayerEffectsTarget }
) {
  const actions = pickLayerEffectEditorControlProps(props);
  const category = props.layerEffectsState.category;
  const controls = useLayerEffectControls({ layer: props.activeLayer, ...actions });
  const { stopPreview } = controls;
  React.useEffect(() => stopPreview, [category, stopPreview]);

  return (
    <div className="layer-effects-inspector" data-ui="editor.inspector.sections">
      <PresetDrawerHost scope={props.activeLayer.id} inline>
        <LayerEffectsLayerSection
          activeLayer={props.activeLayer}
          layerEffectsState={props.layerEffectsState}
          onOpenLayerEffects={props.onOpenLayerEffects}
        />
        <div className="layer-effects-content">
          {category === 'adjustments' ? (
            <LayerEffectsAdjustments layer={props.activeLayer} controls={controls} />
          ) : null}
          {category === 'filters' ? (
            <LayerEffectsFilters layer={props.activeLayer} controls={controls} {...actions} />
          ) : null}
          {category === 'transformations' ? (
            <LayerEffectsEditor
              {...actions}
              layer={props.activeLayer}
              selection={props.selection}
            />
          ) : null}
        </div>
      </PresetDrawerHost>
    </div>
  );
}

export const EditorInspectorLayerEffectsPanel: React.FC<EditorInspectorLayerEffectsProps> = (
  props
) => {
  const activeLayer = resolveLayerEffectsActiveLayer(
    props.layers,
    props.selection,
    props.layerEffectsState.layerId
  );

  return activeLayer ? (
    <LayerEffectsBody key={activeLayer.id} {...props} activeLayer={activeLayer} />
  ) : (
    <LayerEffectsEmptyState />
  );
};
