import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import type { StepBadgePreset } from '@sniptale/runtime-contracts/highlighter/step-badge';
import { useState, type CSSProperties } from 'react';

import { ContentPopoverSection } from '@sniptale/ui/content-popover-adapter';
import {
  ProductGlassPresetItem,
  ProductGlassPresetList,
  ProductGlassPresetMeta,
} from '@sniptale/ui/product-glass-controls';
import { RotateCcw } from 'lucide-react';
import { getStepBadgePresetDisplayName } from '../../../features/highlighter/step-badge-presets/display-name';
import { translate, useAppLocale } from '../../../platform/i18n';
import { PresetNameWithOverflowHint } from '../../../ui/compact-inspector-controls/overflow-hint';
import { StepBadgePresetPreview } from '../../../ui/highlighter-preset-editor/step-badge/thumbnail';
import { useOpeningPresetSelection } from '../popover/preset-order';
import {
  AnnotationTemplatePresetMetaLine,
  AnnotationTemplateQuerySurface,
  queryAnnotationTemplateValues,
  resolveAnnotationTemplateTags,
  useAnnotationTemplateTagState,
} from '../../../ui/annotation-template-query';

const COMPACT_PRESET_ROW_STYLE: CSSProperties = { minHeight: 34 };
const COMPACT_PRESET_ITEM_STYLE: CSSProperties = {
  minHeight: 34,
  padding: '2px 34px 2px 8px',
};
const COMPACT_PRESET_ITEM_WITH_ACTION_STYLE: CSSProperties = {
  minHeight: 34,
  padding: '2px 40px 2px 8px',
};
const COMPACT_PRESET_ACTIONS_STYLE: CSSProperties = { gap: 2 };
const COMPACT_PRESET_ACTION_STYLE: CSSProperties = { height: 26, width: 26 };

export function StepBadgePresetSection(props: {
  activePresetId?: string;
  error: string | null;
  onApply: (preset: StepBadgePreset) => void;
  onFork?: (preset: StepBadgePreset) => void;
  onFloatingInteractionChange?: (open: boolean) => void;
  onReset: (preset: StepBadgePreset) => void;
  onToggle?: (preset: StepBadgePreset) => void;
  pending: ReadonlySet<string>;
  presets: StepBadgePreset[];
}) {
  const locale = useAppLocale();
  const [query, setQuery] = useState('');
  const tagState = useAnnotationTemplateTagState();
  const presets = props.presets ?? [];
  const opening = useOpeningPresetSelection(presets, props.activePresetId);
  const orderedPresets = queryAnnotationTemplateValues({
    activeFilterTagIds: tagState.state.activeFilterTagIds,
    ...(opening.openingActivePresetId ? { activeTemplateId: opening.openingActivePresetId } : {}),
    getDisplayName: (preset) => getStepBadgePresetDisplayName(preset, locale),
    getTagIds: (preset) => preset.tagIds,
    query,
    tags: tagState.state.tags,
    values: opening.orderedPresets,
  });
  return (
    <ContentPopoverSection>
      <AnnotationTemplateQuerySurface
        activeFilterTagIds={tagState.state.activeFilterTagIds}
        disabled={tagState.isLoading || tagState.error}
        hasResults={orderedPresets.length > 0}
        loading={tagState.isLoading}
        onActiveFilterTagIdsChange={tagState.setActiveFilterTagIds}
        {...(props.onFloatingInteractionChange
          ? { onFloatingInteractionChange: props.onFloatingInteractionChange }
          : {})}
        onQueryChange={setQuery}
        query={query}
        tags={tagState.state.tags}
      >
        <ProductGlassPresetList className="sniptale-callout-preset-list" variant="menu">
          {orderedPresets.map((preset) => {
            const disabled = preset.enabled === false;
            const pending = props.pending.has(preset.id);
            const hasResetAction = preset.origin === 'system' && preset.customized === true;
            return (
              <div
                className="sniptale-callout-preset-row"
                data-disabled={disabled ? 'true' : undefined}
                data-has-actions={hasResetAction ? 'true' : undefined}
                key={preset.id}
                style={COMPACT_PRESET_ROW_STYLE}
              >
                <ProductGlassPresetItem
                  active={props.activePresetId === preset.id}
                  disabled={disabled}
                  onClick={() => props.onApply(preset)}
                  showActiveIndicator
                  style={
                    hasResetAction
                      ? COMPACT_PRESET_ITEM_WITH_ACTION_STYLE
                      : COMPACT_PRESET_ITEM_STYLE
                  }
                >
                  <span className="sniptale-content-annotation-preview">
                    <StepBadgePresetPreview compact settings={preset.settings} />
                  </span>
                  <ProductGlassPresetMeta>
                    <AnnotationTemplatePresetMetaLine
                      name={
                        <PresetNameWithOverflowHint
                          name={getStepBadgePresetDisplayName(preset, locale)}
                        />
                      }
                      tags={resolveAnnotationTemplateTags(preset.tagIds, tagState.state.tags)}
                    />
                  </ProductGlassPresetMeta>
                </ProductGlassPresetItem>
                {hasResetAction ? (
                  <span
                    className="sniptale-callout-preset-actions"
                    style={COMPACT_PRESET_ACTIONS_STYLE}
                  >
                    <ProductActionButton
                      compact
                      tone="secondary"
                      className="sniptale-callout-preset-action"
                      disabled={pending}
                      onClick={() => props.onReset(preset)}
                      style={COMPACT_PRESET_ACTION_STYLE}
                      title={translate('highlighter.stepBadgePresets.reset')}
                      type="button"
                    >
                      <RotateCcw size={14} />
                    </ProductActionButton>
                  </span>
                ) : null}
              </div>
            );
          })}
        </ProductGlassPresetList>
      </AnnotationTemplateQuerySurface>
      {props.error ? <div role="alert">{props.error}</div> : null}
    </ContentPopoverSection>
  );
}
