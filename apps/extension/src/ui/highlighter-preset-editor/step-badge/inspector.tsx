import type {
  StepBadgeColorSource,
  StepBadgeOutlineColorSource,
  StepBadgeSettings,
  StepBadgeVisualStyle,
} from '@sniptale/runtime-contracts/highlighter/step-badge';
import { ContentPopoverSection } from '@sniptale/ui/content-popover-adapter';
import { Braces, Hash, Palette } from 'lucide-react';
import { translate } from '../../../platform/i18n';
import { NumericRow, SegmentedRow } from '../../compact-inspector-controls';
import { BoundColorSourceField } from '../bound-color-source-field';
import { CompactInlineSpoiler } from '../compact-spoiler';
import {
  getEffectiveStepBadgeVisualStyle,
  getLinkedStepBadgeDiameter,
  resolveStepBadgeVisualStyle,
} from '../../../features/highlighter/step-badge-presets/style';

const PALETTE = ['#ffffff', '#111827', '#2563eb', '#f97316', '#ef4444', '#22c55e', '#a855f7'];

export type StepBadgeInspectorSection = 'numbering' | 'appearance' | 'css';

type FrameVisuals = {
  borderColor: string;
  borderWidth: number;
  fillColor?: string;
};

function getSourceLabel(source: StepBadgeColorSource | StepBadgeOutlineColorSource) {
  return translate(
    source === 'frame-border'
      ? 'content.stepBadge.colorSource.frameBorder'
      : source === 'frame-fill'
        ? 'content.stepBadge.colorSource.frameFill'
        : source === 'surface'
          ? 'content.stepBadge.colorSource.surface'
          : 'content.stepBadge.colorSource.custom'
  );
}

function ColorEditor(props: {
  colorRole: 'background' | 'outline' | 'text';
  customColor: string;
  frame: FrameVisuals;
  label: string;
  onColorChange: (color: string) => void;
  onOpenChange?: ((open: boolean) => void) | undefined;
  onSourceChange: (source: StepBadgeColorSource | StepBadgeOutlineColorSource) => void;
  outline?: boolean;
  settings: StepBadgeSettings;
  source: StepBadgeColorSource | StepBadgeOutlineColorSource;
}) {
  const resolved = resolveStepBadgeVisualStyle(props.settings, props.frame);
  const resolvedColor =
    props.colorRole === 'background'
      ? resolved.backgroundColor
      : props.colorRole === 'text'
        ? resolved.textColor
        : resolved.outlineColor;
  const sourceValues: readonly (StepBadgeColorSource | StepBadgeOutlineColorSource)[] =
    props.outline
      ? (['custom', 'frame-border', 'frame-fill', 'surface'] as const)
      : (['custom', 'frame-border', 'frame-fill'] as const);
  const options = sourceValues.map((value) => ({
    label: getSourceLabel(value),
    value,
  }));

  return (
    <BoundColorSourceField<StepBadgeColorSource | StepBadgeOutlineColorSource>
      customColor={props.customColor}
      dataRole={props.colorRole}
      label={props.label}
      onColorChange={props.onColorChange}
      {...(props.onOpenChange ? { onOpenChange: props.onOpenChange } : {})}
      onSourceChange={props.onSourceChange}
      options={options}
      palette={PALETTE}
      resolvedColor={resolvedColor}
      source={props.source}
      sourceAriaLabel={`${props.label} — ${translate('content.stepBadge.colorSourceLabel')}`}
    />
  );
}

type StepBadgeAppearanceProps = {
  frame: FrameVisuals;
  onChange: (patch: Partial<StepBadgeSettings>) => void;
  onFloatingInteractionChange?: ((open: boolean) => void) | undefined;
  settings: StepBadgeSettings;
};

function StepBadgeSizeSection(props: StepBadgeAppearanceProps & { embedded?: boolean }) {
  const style = getEffectiveStepBadgeVisualStyle(props.settings);
  const updateStyle = (patch: Partial<StepBadgeVisualStyle>) =>
    props.onChange({ style: { ...style, ...patch } });
  const linkedDiameter = getLinkedStepBadgeDiameter(props.frame.borderWidth);
  const content = (
    <div className="sniptale-parameter-stack">
      <SegmentedRow
        label={translate('content.stepBadge.sizeSource')}
        ariaLabel={translate('content.stepBadge.sizeSource')}
        options={[
          { label: translate('content.stepBadge.sizeFromFrame'), value: 'frame-border' },
          { label: translate('content.stepBadge.sizeCustom'), value: 'custom' },
        ]}
        value={style.sizeSource}
        onChange={(sizeSource) =>
          updateStyle({
            sizeSource,
            ...(sizeSource === 'custom' && style.sizeSource === 'frame-border'
              ? { diameter: linkedDiameter }
              : {}),
          })
        }
      />
      <NumericRow
        appearance="plain"
        disabled={style.sizeSource !== 'custom'}
        label={translate('content.stepBadge.diameter')}
        min={16}
        max={160}
        step={1}
        unit="px"
        value={style.sizeSource === 'frame-border' ? linkedDiameter : style.diameter}
        onPreviewValue={(diameter) => updateStyle({ diameter: Math.round(diameter) })}
        onCommitValue={(diameter) => updateStyle({ diameter: Math.round(diameter) })}
      />
    </div>
  );
  return props.embedded ? (
    content
  ) : (
    <ContentPopoverSection title={translate('content.stepBadge.sizeSection')}>
      {content}
    </ContentPopoverSection>
  );
}

function StepBadgeColorSection(props: StepBadgeAppearanceProps & { embedded?: boolean }) {
  const style = getEffectiveStepBadgeVisualStyle(props.settings);
  const updateStyle = (patch: Partial<StepBadgeVisualStyle>) =>
    props.onChange({ style: { ...style, ...patch } });
  const outlineWidth = style.outlineWidth ?? 2;
  const outlineSummary =
    outlineWidth > 0 ? `${outlineWidth} px · ${getSourceLabel(style.outlineColorSource)}` : '0 px';
  const content = (
    <div className="min-w-0">
      <div className="sniptale-parameter-stack">
        <ColorEditor
          colorRole="background"
          customColor={style.backgroundColor}
          frame={props.frame}
          label={translate('content.stepBadge.background')}
          onColorChange={(backgroundColor) => updateStyle({ backgroundColor })}
          onOpenChange={props.onFloatingInteractionChange}
          onSourceChange={(backgroundColorSource) =>
            updateStyle({ backgroundColorSource: backgroundColorSource as StepBadgeColorSource })
          }
          settings={{ ...props.settings, style }}
          source={style.backgroundColorSource}
        />
        <ColorEditor
          colorRole="text"
          customColor={style.textColor}
          frame={props.frame}
          label={translate('content.stepBadge.textColor')}
          onColorChange={(textColor) => updateStyle({ textColor })}
          onOpenChange={props.onFloatingInteractionChange}
          onSourceChange={(textColorSource) =>
            updateStyle({ textColorSource: textColorSource as StepBadgeColorSource })
          }
          settings={{ ...props.settings, style }}
          source={style.textColorSource}
        />
      </div>
      <CompactInlineSpoiler
        dataUi="shared.step-badge-appearance.outline-spoiler"
        label={translate('content.stepBadge.outline')}
        separated
        summary={outlineSummary}
      >
        <div className="sniptale-parameter-stack">
          <ColorEditor
            colorRole="outline"
            customColor={style.outlineColor}
            frame={props.frame}
            label={translate('content.stepBadge.outline')}
            onColorChange={(outlineColor) => updateStyle({ outlineColor })}
            onOpenChange={props.onFloatingInteractionChange}
            onSourceChange={(outlineColorSource) => updateStyle({ outlineColorSource })}
            outline
            settings={{ ...props.settings, style }}
            source={style.outlineColorSource}
          />
          <NumericRow
            appearance="plain"
            label={translate('content.stepBadge.outlineWidth')}
            min={0}
            max={20}
            step={1}
            unit="px"
            value={outlineWidth}
            onPreviewValue={(nextOutlineWidth) => updateStyle({ outlineWidth: nextOutlineWidth })}
            onCommitValue={(nextOutlineWidth) => updateStyle({ outlineWidth: nextOutlineWidth })}
          />
        </div>
      </CompactInlineSpoiler>
    </div>
  );
  return props.embedded ? (
    content
  ) : (
    <ContentPopoverSection title={translate('content.stepBadge.colorsSection')}>
      {content}
    </ContentPopoverSection>
  );
}

export function StepBadgeAppearanceSection(
  props: StepBadgeAppearanceProps & { embedded?: boolean }
) {
  const content = (
    <div className="grid gap-2">
      <StepBadgeSizeSection {...props} embedded />
      <div className="border-t border-solid border-[var(--sniptale-color-border-soft)] pt-2">
        <StepBadgeColorSection {...props} embedded />
      </div>
    </div>
  );
  return props.embedded ? (
    content
  ) : (
    <ContentPopoverSection title={translate('content.stepBadge.appearanceSection')}>
      {content}
    </ContentPopoverSection>
  );
}

/** Read current localized section names when the inspector renders. */
export function getStepBadgeInspectorSections() {
  return [
    {
      icon: Hash,
      id: 'numbering' as const,
      label: translate('content.stepBadge.numberingSection'),
    },
    {
      icon: Palette,
      id: 'appearance' as const,
      label: translate('content.stepBadge.appearanceTab'),
    },
    { icon: Braces, id: 'css' as const, label: translate('content.stepBadge.cssSection') },
  ] as const;
}
