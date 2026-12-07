import type {
  BorderVisualStyle,
  BorderVisualStylePatch,
} from '../../../features/highlighter/contracts';
import { Braces, Palette, Settings2, Sparkles } from 'lucide-react';
import { ProductTextarea } from '@sniptale/ui/product-form-controls';
import type { MouseEvent } from 'react';
import { translate } from '../../../platform/i18n';
import { CompactColorSelector } from '../../color-selector';
import { WorkspaceInspectorTabs } from '../../workspace-inspector-categories';
import { HighlighterPresetPropertyField as PropertyField } from '../inspector-field';
import { EditorCompactRangeField } from './sections/compact-range-field';
import {
  CompactSelect,
  SegmentedRow,
  NumericValueField,
  ToggleField,
} from '../../compact-inspector-controls';
import { OpacityField } from '../../compact-inspector-controls/inspector-numeric-fields';
import { editorResizeHandleClassName } from '../constants';
import { cloneBorderPresetEffects } from '@sniptale/runtime-contracts/highlighter/border-preset';
import { AVAILABLE_HIGHLIGHTER_BLUR_TYPES } from '../../../features/highlighter/blur-types';
import { CompactMetricPair } from '../compact-metric-pair';
import { CompactInlineSpoiler } from '../compact-spoiler';
import { CompactBorderPaddingSpoiler } from './compact-padding-field';
import { HighlighterFillSurfaceField } from './fill-paint-field';

export type LinkedAnnotationTemplateOptions = {
  callouts: Array<{ label: string; value: string }>;
  stepBadges: Array<{ label: string; value: string }>;
};

const BORDER_PALETTE = [
  '#f97316',
  '#2563eb',
  '#16a34a',
  '#ef4444',
  '#8b5cf6',
  '#facc15',
  '#111827',
  '#f8fafc',
] as const;

type BorderInspectorSection = 'appearance' | 'effects' | 'behavior' | 'css';
type BorderInspectorMode = 'popover' | 'preset-editor';

type BorderStyleInspectorProps = {
  cssDraft: string;
  cssError: string | null;
  cssTextareaHeight?: number;
  mode?: BorderInspectorMode;
  onChange: (patch: BorderVisualStylePatch) => void;
  onCssDraftChange: (value: string) => void;
  onFloatingInteractionChange?: (open: boolean) => void;
  onCssResizeStart?: (event: MouseEvent<HTMLDivElement>) => void;
  style: BorderVisualStyle;
  linkedTemplateOptions?: LinkedAnnotationTemplateOptions;
};

function BorderColorField(props: {
  label: string;
  onChange: (color: string) => void;
  onOpenChange?: ((open: boolean) => void) | undefined;
  value: string;
}) {
  return (
    <PropertyField label={props.label}>
      <CompactColorSelector
        label={props.label}
        onChange={props.onChange}
        {...(props.onOpenChange ? { onOpenChange: props.onOpenChange } : {})}
        palette={BORDER_PALETTE}
        recentColors={[props.value]}
        title={props.label}
        value={props.value}
      />
    </PropertyField>
  );
}

function SectionSubheading(props: { children: string }) {
  return (
    <div className="text-[12px] leading-4 font-medium text-[var(--sniptale-color-text-secondary)]">
      {props.children}
    </div>
  );
}

function formatBorderShadowSummary(shadow: number): string {
  const rounded = Math.max(0, Math.round(shadow));
  return rounded <= 0 ? translate('highlighter.editor.shadowNone') : `${rounded}%`;
}

function formatLinkedTemplatesSummary(
  linkedTemplates: { calloutPresetId: string | null; stepBadgePresetId: string | null } | undefined,
  options: LinkedAnnotationTemplateOptions | undefined
): string {
  const names: string[] = [];
  if (linkedTemplates?.calloutPresetId) {
    const match = options?.callouts.find((item) => item.value === linkedTemplates.calloutPresetId);
    names.push(match?.label ?? translate('highlighter.editor.linkedCalloutTemplateLabel'));
  }
  if (linkedTemplates?.stepBadgePresetId) {
    const match = options?.stepBadges.find(
      (item) => item.value === linkedTemplates.stepBadgePresetId
    );
    names.push(match?.label ?? translate('highlighter.editor.linkedStepBadgeTemplateLabel'));
  }
  return names.length > 0 ? names.join(' · ') : translate('highlighter.editor.linkedTemplateNone');
}

function CompactFocusMetricScrub(props: {
  label: string;
  max: number;
  min: number;
  onChange: (value: number) => void;
  unit: '%' | 'px';
  value: number;
}) {
  return (
    <OpacityField
      copy={{
        apply: translate('common.actions.save'),
        editOpacity: props.label,
        invalid: (max, min) => `${props.label} (${min}–${max})`,
      }}
      label={props.label}
      max={props.max}
      min={props.min}
      onChange={props.onChange}
      onPreview={props.onChange}
      step={1}
      unit={props.unit}
      value={props.value}
    />
  );
}

function BorderAppearanceSection(props: BorderStyleInspectorProps) {
  const widthLabel = translate('highlighter.editor.widthLabel');
  const radiusLabel = translate('highlighter.editor.radiusLabel');
  return (
    <div className="grid gap-1.5">
      <div className="sniptale-parameter-stack">
        <BorderColorField
          onOpenChange={props.onFloatingInteractionChange}
          label={translate('highlighter.editor.borderColorLabel')}
          onChange={(color) => props.onChange({ color })}
          value={props.style.color}
        />
        <SegmentedRow
          label={translate('highlighter.editor.styleLabel')}
          ariaLabel={translate('highlighter.editor.styleLabel')}
          onChange={(style) => props.onChange({ style })}
          options={[
            { label: translate('highlighter.editor.styleSolid'), value: 'solid' },
            { label: translate('highlighter.editor.styleDashed'), value: 'dashed' },
            { label: translate('highlighter.editor.styleDotted'), value: 'dotted' },
          ]}
          value={props.style.style}
        />
        <CompactMetricPair
          dataUi="highlighter.editor.width-radius-pair"
          first={{
            control: (
              <NumericValueField
                className="!w-full"
                label={widthLabel}
                max={20}
                min={1}
                onCommitValue={(width) => props.onChange({ width })}
                onPreviewValue={(width) => props.onChange({ width })}
                step={1}
                unit="px"
                value={props.style.width}
              />
            ),
            label: widthLabel,
          }}
          second={{
            control: (
              <NumericValueField
                className="!w-full"
                label={radiusLabel}
                max={50}
                min={0}
                onCommitValue={(radius) => props.onChange({ radius })}
                onPreviewValue={(radius) => props.onChange({ radius })}
                step={1}
                unit="px"
                value={props.style.radius}
              />
            ),
            label: radiusLabel,
          }}
        />
        <HighlighterFillSurfaceField
          customCss={props.style.customCss}
          inheritCustomCss={props.style.inheritCustomCss}
          label={translate('highlighter.editor.surfaceLabel')}
          onChange={props.onChange}
          {...(props.onFloatingInteractionChange
            ? { onOpenChange: props.onFloatingInteractionChange }
            : {})}
          value={props.style.fillPaint}
        />
      </div>
      <div className="flex flex-col gap-1">
        <CompactBorderPaddingSpoiler
          onChange={(padding) => props.onChange({ padding })}
          padding={props.style.padding}
          separated
        />
        <CompactInlineSpoiler
          dataUi="highlighter.editor.shadow-spoiler"
          label={translate('highlighter.editor.shadowLabel')}
          summary={formatBorderShadowSummary(props.style.shadow)}
        >
          <EditorCompactRangeField
            displaySuffix="%"
            label={translate('highlighter.editor.shadowLabel')}
            scale
            max={100}
            min={0}
            onChange={(shadow) => props.onChange({ shadow })}
            value={props.style.shadow}
          />
        </CompactInlineSpoiler>
      </div>
    </div>
  );
}

function BorderEffectsSection(props: BorderStyleInspectorProps) {
  const effects = cloneBorderPresetEffects(props.style.effects);
  const blurTypeLabels = {
    gaussian: translate('highlighter.editor.blurTypeGaussian'),
    distortion: translate('highlighter.editor.blurTypeDistortion'),
    solid: translate('highlighter.editor.blurTypeSolid'),
  } satisfies Record<(typeof AVAILABLE_HIGHLIGHTER_BLUR_TYPES)[number], string>;
  const dimmingLabel = translate('highlighter.editor.focusDimmingLabel');
  const focusBlurLabel = translate('highlighter.editor.focusBlurLabel');
  return (
    <div className="grid gap-2">
      <div className="sniptale-parameter-stack">
        <SectionSubheading>{translate('highlighter.editor.blurSection')}</SectionSubheading>
        <EditorCompactRangeField
          label={translate('highlighter.editor.blurStrengthLabel')}
          displaySuffix="px"
          scale
          max={25}
          min={1}
          onChange={(amount) =>
            props.onChange({ effects: { ...effects, blur: { ...effects.blur, amount } } })
          }
          value={effects.blur.amount}
        />
        <SegmentedRow
          label={translate('highlighter.editor.blurTypeLabel')}
          ariaLabel={translate('highlighter.editor.blurTypeLabel')}
          onChange={(blurType) =>
            props.onChange({ effects: { ...effects, blur: { ...effects.blur, blurType } } })
          }
          options={AVAILABLE_HIGHLIGHTER_BLUR_TYPES.map((value) => ({
            label: blurTypeLabels[value],
            value,
          }))}
          value={effects.blur.blurType}
        />
      </div>
      <div className="sniptale-parameter-stack border-t border-solid border-[var(--sniptale-color-border-soft)] pt-2">
        <SectionSubheading>{translate('highlighter.editor.focusSection')}</SectionSubheading>
        <CompactMetricPair
          dataUi="highlighter.editor.focus-metrics-pair"
          first={{
            control: (
              <CompactFocusMetricScrub
                label={dimmingLabel}
                max={100}
                min={0}
                onChange={(opacity) =>
                  props.onChange({
                    effects: { ...effects, focus: { ...effects.focus, opacity: opacity / 100 } },
                  })
                }
                unit="%"
                value={Math.round(effects.focus.opacity * 100)}
              />
            ),
            label: dimmingLabel,
          }}
          second={{
            control: (
              <CompactFocusMetricScrub
                label={focusBlurLabel}
                max={25}
                min={0}
                onChange={(blurAmount) =>
                  props.onChange({
                    effects: { ...effects, focus: { ...effects.focus, blurAmount } },
                  })
                }
                unit="px"
                value={effects.focus.blurAmount}
              />
            ),
            label: focusBlurLabel,
          }}
        />
      </div>
    </div>
  );
}

function BorderBehaviorSection(props: BorderStyleInspectorProps) {
  const effects = cloneBorderPresetEffects(props.style.effects);
  return (
    <div className="grid gap-1.5">
      <div className="sniptale-parameter-stack" data-ui="highlighter.editor.capture-hide-frame">
        <ToggleField
          label={translate('highlighter.editor.hideFrameDuringCaptureLabel')}
          value={effects.capture.hideFrame}
          onChange={(hideFrame) =>
            props.onChange({ effects: { ...effects, capture: { hideFrame } } })
          }
        />
      </div>
      <CompactInlineSpoiler
        dataUi="highlighter.editor.linked-templates-spoiler"
        label={translate('highlighter.editor.linkedTemplatesTitle')}
        separated
        summary={formatLinkedTemplatesSummary(effects.linkedTemplates, props.linkedTemplateOptions)}
      >
        <div className="sniptale-parameter-stack">
          <PropertyField label={translate('highlighter.editor.linkedCalloutTemplateLabel')}>
            <CompactSelect
              appearance="plain"
              aria-label={translate('highlighter.editor.linkedCalloutTemplateLabel')}
              onChange={(calloutPresetId) =>
                props.onChange({
                  effects: {
                    ...effects,
                    linkedTemplates: {
                      calloutPresetId: calloutPresetId || null,
                      stepBadgePresetId: effects.linkedTemplates?.stepBadgePresetId ?? null,
                    },
                  },
                })
              }
              {...(props.onFloatingInteractionChange
                ? { onOpenChange: props.onFloatingInteractionChange }
                : {})}
              options={[
                { label: translate('highlighter.editor.linkedTemplateNone'), value: '' },
                ...(props.linkedTemplateOptions?.callouts ?? []),
              ]}
              value={effects.linkedTemplates?.calloutPresetId ?? ''}
            />
          </PropertyField>
          <PropertyField label={translate('highlighter.editor.linkedStepBadgeTemplateLabel')}>
            <CompactSelect
              appearance="plain"
              aria-label={translate('highlighter.editor.linkedStepBadgeTemplateLabel')}
              onChange={(stepBadgePresetId) =>
                props.onChange({
                  effects: {
                    ...effects,
                    linkedTemplates: {
                      calloutPresetId: effects.linkedTemplates?.calloutPresetId ?? null,
                      stepBadgePresetId: stepBadgePresetId || null,
                    },
                  },
                })
              }
              {...(props.onFloatingInteractionChange
                ? { onOpenChange: props.onFloatingInteractionChange }
                : {})}
              options={[
                { label: translate('highlighter.editor.linkedTemplateNone'), value: '' },
                ...(props.linkedTemplateOptions?.stepBadges ?? []),
              ]}
              value={effects.linkedTemplates?.stepBadgePresetId ?? ''}
            />
          </PropertyField>
        </div>
      </CompactInlineSpoiler>
    </div>
  );
}

function BorderCssSection(props: BorderStyleInspectorProps) {
  const defaultRows = props.mode === 'popover' ? 4 : 5;
  return (
    <div className="grid gap-2">
      <div className="relative">
        <ProductTextarea
          aria-label={translate('highlighter.editor.customCssLabel')}
          title={translate('highlighter.editor.customCssHint')}
          invalid={Boolean(props.cssError)}
          aria-invalid={props.cssError ? 'true' : undefined}
          className={
            props.onCssResizeStart
              ? 'resize-none font-mono'
              : 'min-h-20 max-h-[300px] resize-y font-mono'
          }
          onChange={(event) => props.onCssDraftChange(event.currentTarget.value)}
          placeholder={translate('highlighter.editor.customCssPlaceholder')}
          rows={props.cssTextareaHeight === undefined ? defaultRows : undefined}
          style={
            props.cssTextareaHeight === undefined
              ? undefined
              : { height: `${props.cssTextareaHeight}px` }
          }
          value={props.cssDraft}
        />
        {props.onCssResizeStart ? (
          <div
            className={editorResizeHandleClassName}
            onMouseDown={props.onCssResizeStart}
            style={{ cursor: 'ns-resize' }}
          />
        ) : null}
      </div>
      <div className="sr-only">{translate('highlighter.editor.customCssHint')}</div>
      {props.cssError ? (
        <div
          className="text-[13px] leading-[18px] text-[var(--sniptale-color-danger)]"
          role="alert"
        >
          {props.cssError}
        </div>
      ) : null}
    </div>
  );
}

function renderBorderSection(section: BorderInspectorSection, props: BorderStyleInspectorProps) {
  if (section === 'appearance') return <BorderAppearanceSection {...props} />;
  if (section === 'effects') return <BorderEffectsSection {...props} />;
  if (section === 'behavior') return <BorderBehaviorSection {...props} />;
  return <BorderCssSection {...props} />;
}

export function BorderStyleInspector(props: BorderStyleInspectorProps) {
  const mode = props.mode ?? 'preset-editor';
  const sections: Array<{ icon: typeof Palette; id: BorderInspectorSection; label: string }> = [
    {
      icon: Palette,
      id: 'appearance',
      label: translate('highlighter.editor.appearanceSection'),
    },
    ...(mode === 'preset-editor'
      ? [
          {
            icon: Sparkles,
            id: 'effects' as const,
            label: translate('highlighter.editor.effectsSection'),
          },
        ]
      : []),
    {
      icon: Settings2,
      id: 'behavior',
      label: translate('highlighter.editor.behaviorSection'),
    },
    {
      icon: Braces,
      id: 'css',
      label: translate('highlighter.editor.cssSection'),
    },
  ];
  return (
    <WorkspaceInspectorTabs
      ariaLabel={translate('highlighter.editor.manualNavigation')}
      dataUi="shared.border-style-inspector"
      hideSectionHeading
      initialSection="appearance"
      renderSection={(section) => renderBorderSection(section, props)}
      sectionFamily={`annotation-border-${mode}`}
      sections={sections}
    />
  );
}
