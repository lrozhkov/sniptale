import { useState } from 'react';
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { EditorIconButton } from '../../chrome/ui';
import { CompactStateButton } from '../../../ui/compact-inspector-controls';
import { InspectorDisclosureView } from '../../../ui/compact-inspector-controls/disclosure';
import { PresetDrawerField } from '../../../ui/preset-drawer/drawer';
import {
  createDefaultEditorRasterEffect,
  getEditorLayerEffectDefinitionsByCategory,
  isEditorRasterEffectId,
} from '../../controller/layer-effects/registry';
import type { EditorRasterEffectId } from '../../../features/editor/document/effects';
import { translate } from '../../../platform/i18n';
import { EditorRasterEffectForm } from './form';
import { translateLayerEffectName } from './helpers';
import type { LayerEffectControls, LayerEffectControlsProps } from './controls';

const definitions = getEditorLayerEffectDefinitionsByCategory('filters');
const titles = new Map(definitions.map((entry) => [entry.id, entry.titleKey]));
const configurable = new Set<EditorRasterEffectId>([
  'colorize',
  'blur',
  'noise',
  'pixelate',
  'vignette',
  'grain',
  'bloom',
]);

export function LayerEffectsFilters(
  props: Pick<LayerEffectControlsProps, 'layer' | 'updateLayerEffect' | 'removeLayerEffect'> & {
    controls: LayerEffectControls;
    bakeLayerEffects?: ((layerId: string) => Promise<void>) | undefined;
    canBakeLayerEffects?: ((layerId: string) => boolean) | undefined;
  }
) {
  const { controls } = props;
  const [openFilter, setOpenFilter] = useState<EditorRasterEffectId | null>(null);
  const added = props.layer.effects.filter((entry) => titles.has(entry.id));
  const options = definitions.flatMap((entry) =>
    isEditorRasterEffectId(entry.id) && !added.some((effect) => effect.id === entry.id)
      ? [{ value: entry.id, label: translateLayerEffectName(entry.titleKey) }]
      : []
  );
  const bake = props.bakeLayerEffects;
  const canBake =
    (props.layer.type === 'image' || props.layer.type === 'source-image') &&
    props.layer.effects.some((effect) => effect.enabled) &&
    props.canBakeLayerEffects?.(props.layer.id) !== false;

  return (
    <section
      aria-label={translate('editor.toolbar.layerEffectsFilters')}
      className="min-w-0"
      data-section="filters"
    >
      <div className="sniptale-parameter-stack">
        <PresetDrawerField
          action
          layout="list"
          applyLabel={translate('common.actions.add')}
          backCloses
          label={translate('videoEditor.sidebar.sourceFiltersAdd')}
          value={null}
          options={options}
          disabled={options.length === 0}
          onDismiss={controls.stopPreview}
          onPreviewChoice={(option) =>
            controls.onPreview(createDefaultEditorRasterEffect(option.value))
          }
          onChange={(option) => {
            controls.onChange(createDefaultEditorRasterEffect(option.value));
            setOpenFilter(option.value);
          }}
          renderPreview={(option) => (
            <span className="review-preset-sample" aria-hidden>
              <img
                src={`/gallery-preset-previews/posters/review-filter-${
                  option.value === 'grayscale' ? 'monochrome' : option.value
                }.webp`}
                className="review-preset-poster"
                alt=""
                loading="lazy"
              />
            </span>
          )}
        />
        {added.length === 0 ? (
          <p className="px-1 text-xs text-[var(--sniptale-color-text-secondary)]">
            {translate('editor.layerEffects.filtersEmpty')}
          </p>
        ) : null}
        {added.map((effect, index) => {
          const titleKey = titles.get(effect.id);
          if (!titleKey) return null;
          const label = translateLayerEffectName(titleKey);
          const isConfigurable = configurable.has(effect.id);
          const isOpen = isConfigurable && openFilter === effect.id;
          const actions = (
            <div className="flex shrink-0 items-center gap-1" role="group" aria-label={label}>
              <CompactStateButton
                aria-label={translate('videoEditor.sidebar.sourceFiltersEnabled')}
                value={effect.enabled}
                disabled={controls.pending}
                onChange={(enabled) => controls.onChange({ ...effect, enabled })}
              />
              <EditorIconButton
                title={translate('videoEditor.sidebar.sourceFiltersUp')}
                variant="utility"
                disabled={controls.pending || index === 0}
                onClick={() =>
                  void controls.run(() => props.updateLayerEffect(props.layer.id, effect, -1))
                }
              >
                <ArrowUp size={16} aria-hidden />
              </EditorIconButton>
              <EditorIconButton
                title={translate('videoEditor.sidebar.sourceFiltersDown')}
                variant="utility"
                disabled={controls.pending || index === added.length - 1}
                onClick={() =>
                  void controls.run(() => props.updateLayerEffect(props.layer.id, effect, 1))
                }
              >
                <ArrowDown size={16} aria-hidden />
              </EditorIconButton>
              <EditorIconButton
                title={translate('editor.toolbar.layerEffectsRemove')}
                variant="utility"
                danger
                disabled={controls.pending}
                onClick={() => {
                  void controls.run(() => props.removeLayerEffect(props.layer.id, effect.id));
                  if (openFilter === effect.id) setOpenFilter(null);
                }}
              >
                <Trash2 size={16} aria-hidden />
              </EditorIconButton>
            </div>
          );
          return (
            <div
              key={effect.id}
              className="min-w-0 border-t border-[var(--sniptale-color-border-subtle)] pt-2"
              data-layer-filter={effect.id}
            >
              {isConfigurable ? (
                <InspectorDisclosureView
                  dataUi="editor.layer-effects.filter-stage"
                  variant="structural"
                  label={label}
                  atomicToggle
                  localSpaceActivation
                  open={isOpen}
                  onOpenChange={(nextOpen) => {
                    controls.stopPreview();
                    setOpenFilter(
                      nextOpen ? effect.id : openFilter === effect.id ? null : openFilter
                    );
                  }}
                  bodyClassName="sniptale-parameter-stack"
                  actions={actions}
                >
                  {isOpen ? (
                    <fieldset
                      disabled={!effect.enabled || controls.pending}
                      className="sniptale-parameter-stack sniptale-parameter-dependents"
                    >
                      <EditorRasterEffectForm
                        key={controls.failedEdit}
                        effect={effect}
                        disabled={!effect.enabled || controls.pending}
                        {...controls}
                      />
                    </fieldset>
                  ) : null}
                </InspectorDisclosureView>
              ) : (
                <div className="sniptale-disclosure-header">
                  <span
                    className={
                      'min-w-0 flex-1 px-3 py-1.5 text-[13px] font-semibold leading-5 ' +
                      'text-[var(--sniptale-color-text-primary)]'
                    }
                  >
                    {label}
                  </span>
                  <div className="sniptale-disclosure-actions">{actions}</div>
                </div>
              )}
            </div>
          );
        })}
        {canBake && bake ? (
          <ProductActionButton
            type="button"
            tone="secondary"
            className="w-full"
            title={translate('editor.layerEffects.bakeEffectsHint')}
            disabled={controls.pending}
            onClick={() => void controls.run(() => bake(props.layer.id))}
          >
            {translate('editor.layerEffects.bakeEffects')}
          </ProductActionButton>
        ) : null}
      </div>
    </section>
  );
}
