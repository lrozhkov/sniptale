import { useId, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, Trash2 } from 'lucide-react';
import { ProductGlassSwitch } from '@sniptale/ui/product-glass-controls';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { EditorIconButton } from '../../chrome/ui';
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
import '../../../ui/compact-inspector-controls/disclosure.css';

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
  const fieldsId = useId();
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
          return (
            <div
              key={effect.id}
              className="min-w-0 border-t border-[var(--sniptale-color-border-subtle)] pt-2"
              data-layer-filter={effect.id}
            >
              <div className="flex min-w-0 flex-wrap items-center gap-1">
                {configurable.has(effect.id) ? (
                  <button
                    type="button"
                    className="sniptale-disclosure-trigger min-w-0 basis-24 flex-1"
                    data-local-space-activation="true"
                    aria-expanded={openFilter === effect.id}
                    aria-controls={`${fieldsId}-${effect.id}`}
                    onClick={() => {
                      controls.stopPreview();
                      setOpenFilter(openFilter === effect.id ? null : effect.id);
                    }}
                  >
                    <span>{label}</span>
                    <ChevronDown size={14} aria-hidden />
                  </button>
                ) : (
                  <span className="min-w-0 basis-24 flex-1 text-xs">{label}</span>
                )}
                <div className="flex shrink-0 items-center gap-1" role="group" aria-label={label}>
                  <ProductGlassSwitch
                    role="switch"
                    aria-label={translate('videoEditor.sidebar.sourceFiltersEnabled')}
                    aria-checked={effect.enabled}
                    on={effect.enabled}
                    disabled={controls.pending}
                    onClick={() => controls.onChange({ ...effect, enabled: !effect.enabled })}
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
              </div>
              {openFilter === effect.id && configurable.has(effect.id) ? (
                <fieldset
                  id={`${fieldsId}-${effect.id}`}
                  disabled={!effect.enabled || controls.pending}
                  className="sniptale-parameter-stack sniptale-parameter-dependents pt-2"
                >
                  <EditorRasterEffectForm
                    key={controls.failedEdit}
                    effect={effect}
                    disabled={!effect.enabled || controls.pending}
                    {...controls}
                  />
                </fieldset>
              ) : null}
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
