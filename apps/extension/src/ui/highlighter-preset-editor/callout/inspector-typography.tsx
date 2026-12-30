import { createContext, useContext, useMemo, useRef, useState, type ComponentProps } from 'react';
import { createPortal } from 'react-dom';
import { isLibraryFont } from '@sniptale/runtime-contracts/validation/text';
import type { FontField } from '../../font-field';
import { selectedFontEmphasis } from '../../font-field/emphasis';
import { sanitizeCalloutHtml } from '../../../features/highlighter/frame-annotation/callout/html';
import type {
  CalloutBadgeColorSource,
  CalloutFontFamily,
  CalloutTextDirection,
} from '@sniptale/runtime-contracts/highlighter/callout';
import { AlignCenter, AlignJustify, AlignLeft, AlignRight } from 'lucide-react';
import { ProductInput } from '@sniptale/ui/product-form-controls';
import { ProductGlassBoldButton } from '@sniptale/ui/product-glass-controls';
import { CompactPaintSelector } from '../../paint-selector';
import { translate } from '../../../platform/i18n';
import { SegmentedRow } from '../../compact-inspector-controls';
import { InspectorFieldClear } from '../../compact-inspector-controls/text-field';
import { BoundColorSourceField } from '../bound-color-source-field';
import { CompactMetricPair } from '../compact-metric-pair';
import { CompactInlineSpoiler } from '../compact-spoiler';
import { CALLOUT_BACKGROUND_PRESETS, CALLOUT_TEXT_PRESETS } from './inspector-palettes';
import { resolveCalloutColorBindings } from '../../../features/highlighter/callout-color-bindings';
import {
  AdditionalSettings,
  ColorField,
  CompactNumericControl,
  NumericProperty,
  PropertyField,
  SettingsStack,
  type ManualContentProps,
} from './inspector-fields';

function CalloutTextInput({
  clearLabel,
  ...props
}: ComponentProps<typeof ProductInput> & { clearLabel: string }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="sniptale-text-value" data-framed="">
      <ProductInput {...props} ref={input} aria-label={props['aria-label'] ?? clearLabel} />
      {!props.disabled && !props.readOnly && String(props.value ?? '').length > 0 ? (
        <InspectorFieldClear label={clearLabel} target={input} />
      ) : null}
    </div>
  );
}

const FONT_FAMILIES = ['sans', 'serif', 'mono', 'cursive'] as const;
/** Only extension editors provide this field. Site tools keep the preset buttons. */
export const CalloutFontFieldContext = createContext<typeof FontField | null>(null);
const DIRECTIONS: CalloutTextDirection[] = ['auto', 'ltr', 'rtl'];

type TypographyValues = {
  fontStyle: 'normal' | 'italic';
  fontWeight: 'normal' | 'bold';
  textAlign: 'left' | 'center' | 'right' | 'justify';
  textDecoration: 'none' | 'underline';
};

function TypographyButtons(props: {
  onChange: (patch: Partial<TypographyValues>) => void;
  value: TypographyValues;
}) {
  const alignments = [
    ['left', AlignLeft, 'content.callout.alignLeft'],
    ['center', AlignCenter, 'content.callout.alignCenter'],
    ['right', AlignRight, 'content.callout.alignRight'],
    ['justify', AlignJustify, 'content.callout.alignJustify'],
  ] as const;
  return (
    <div
      className="grid min-w-0 grid-cols-[auto_1fr] items-center gap-3"
      data-ui="shared.callout-typography-controls"
    >
      <div className="flex items-center justify-start gap-1" data-ui="shared.callout-emphasis">
        <ProductGlassBoldButton
          active={props.value.fontWeight === 'bold'}
          aria-label={translate('content.callout.boldTitle')}
          onClick={() =>
            props.onChange({ fontWeight: props.value.fontWeight === 'bold' ? 'normal' : 'bold' })
          }
        >
          <span className="text-[14px] font-bold">B</span>
        </ProductGlassBoldButton>
        <ProductGlassBoldButton
          active={props.value.fontStyle === 'italic'}
          aria-label={translate('content.callout.italicTitle')}
          onClick={() =>
            props.onChange({ fontStyle: props.value.fontStyle === 'italic' ? 'normal' : 'italic' })
          }
        >
          <span className="text-[14px] italic">I</span>
        </ProductGlassBoldButton>
        <ProductGlassBoldButton
          active={props.value.textDecoration === 'underline'}
          aria-label={translate('content.callout.underlineTitle')}
          onClick={() =>
            props.onChange({
              textDecoration: props.value.textDecoration === 'underline' ? 'none' : 'underline',
            })
          }
        >
          <span className="text-[14px] underline">U</span>
        </ProductGlassBoldButton>
      </div>
      <div className="flex items-center justify-end gap-1" data-ui="shared.callout-alignment">
        {alignments.map(([alignment, Icon, labelKey]) => (
          <ProductGlassBoldButton
            key={alignment}
            active={props.value.textAlign === alignment}
            aria-label={translate(labelKey)}
            onClick={() => props.onChange({ textAlign: alignment })}
          >
            <Icon size={15} />
          </ProductGlassBoldButton>
        ))}
      </div>
    </div>
  );
}

function FontFamilyField(props: {
  onChange: (patch: { fontFamily: CalloutFontFamily } & Partial<TypographyValues>) => void;
  onNestedLayerChange: ManualContentProps['onNestedLayerChange'];
  value: CalloutFontFamily;
  style: TypographyValues;
  content: { html: string } | { text: string };
}) {
  const Picker = useContext(CalloutFontFieldContext);
  const [nameSlot, setNameSlot] = useState<HTMLSpanElement | null>(null);
  const custom = isLibraryFont(props.value);
  const label = translate('content.callout.fontFamilyLabel');
  const html = 'html' in props.content ? props.content.html : '';
  const body = useMemo(() => {
    if (!Picker || !html || typeof DOMParser === 'undefined') return '';
    const parsed = new DOMParser().parseFromString(sanitizeCalloutHtml(html), 'text/html');
    return parsed.body.textContent ?? '';
  }, [Picker, html]);
  const quick = (name?: string) => (
    <SegmentedRow<CalloutFontFamily>
      label={Picker ? undefined : label}
      ariaLabel={custom && name ? `${label} · ${name}` : label}
      options={FONT_FAMILIES.map((value) => ({
        label: translate(`content.callout.font.${value}`),
        value,
      }))}
      value={props.value}
      onChange={(fontFamily) => props.onChange({ fontFamily })}
    />
  );
  if (!Picker) return quick();
  return (
    <PropertyField
      label={label}
      labelAccessory={custom ? <span ref={setNameSlot} className="inline-flex" /> : null}
    >
      <Picker
        editor="image"
        callout
        label={label}
        value={props.value}
        text={'text' in props.content ? props.content.text : body}
        weight={props.style.fontWeight}
        italic={props.style.fontStyle === 'italic'}
        onChange={(fontFamily, info) =>
          props.onChange({ fontFamily, ...selectedFontEmphasis(props.style, info) })
        }
        {...(props.onNestedLayerChange ? { onOpenChange: props.onNestedLayerChange } : {})}
      >
        {(name) => (
          <>
            {custom &&
              nameSlot &&
              createPortal(
                <span className="max-w-14 truncate" title={name}>
                  {name}
                </span>,
                nameSlot
              )}
            {quick(name)}
          </>
        )}
      </Picker>
    </PropertyField>
  );
}

function DirectionField(props: {
  onChange: (direction: CalloutTextDirection) => void;
  value: CalloutTextDirection;
}) {
  return (
    <SegmentedRow
      label={translate('content.callout.directionLabel')}
      ariaLabel={translate('content.callout.directionLabel')}
      options={DIRECTIONS.map((value) => ({
        label: translate(`content.callout.direction.${value}`),
        value,
      }))}
      value={props.value}
      onChange={props.onChange}
    />
  );
}

export function CalloutTextSettings(props: ManualContentProps) {
  const typography = props.settings.style.typography;
  const changeTypography = (patch: Partial<typeof typography>) =>
    props.onChange({ style: { typography: patch } });
  return (
    <SettingsStack>
      <ColorField
        {...(props.onNestedLayerChange ? { onOpenChange: props.onNestedLayerChange } : {})}
        label={translate('content.callout.textColorLabel')}
        onChange={(textColor) => props.onChange({ style: { surface: { textColor } } })}
        palette={CALLOUT_TEXT_PRESETS}
        value={props.settings.style.surface.textColor}
      />
      <FontFamilyField
        content={{ html: props.settings.content.bodyHtml }}
        style={typography}
        onNestedLayerChange={props.onNestedLayerChange}
        value={typography.fontFamily}
        onChange={changeTypography}
      />
      <TypographyButtons value={typography} onChange={changeTypography} />
      <NumericProperty
        label={translate('content.callout.fontSizeLabelPrefix')}
        max={72}
        min={10}
        value={typography.fontSize}
        onChange={(fontSize) => changeTypography({ fontSize })}
      />
      <AdditionalSettings
        section="callout-text"
        separated
        summary={`${typography.lineHeight} · ${typography.letterSpacing} px`}
      >
        <NumericProperty
          label={translate('content.callout.lineHeightLabel')}
          max={3}
          min={0.8}
          step={0.05}
          unit=""
          value={typography.lineHeight}
          onChange={(lineHeight) => changeTypography({ lineHeight })}
        />
        <NumericProperty
          label={translate('content.callout.letterSpacingLabel')}
          max={20}
          min={-5}
          step={0.1}
          value={typography.letterSpacing}
          onChange={(letterSpacing) => changeTypography({ letterSpacing })}
        />
        <DirectionField
          value={typography.direction}
          onChange={(direction) => changeTypography({ direction })}
        />
        <SegmentedRow
          label={translate('content.callout.wordBreakLabel')}
          ariaLabel={translate('content.callout.wordBreakLabel')}
          options={(['normal', 'break-word'] as const).map((value) => ({
            label: translate(`content.callout.wordBreak.${value}`),
            value,
          }))}
          value={typography.wordBreak}
          onChange={(wordBreak) => changeTypography({ wordBreak })}
        />
        <SegmentedRow
          label={translate('content.callout.hyphensLabel')}
          ariaLabel={translate('content.callout.hyphensLabel')}
          options={(['none', 'auto'] as const).map((value) => ({
            label: translate(`content.callout.hyphens.${value}`),
            value,
          }))}
          value={typography.hyphens}
          onChange={(hyphens) => changeTypography({ hyphens })}
        />
      </AdditionalSettings>
    </SettingsStack>
  );
}

const BADGE_COLOR_SOURCES: readonly CalloutBadgeColorSource[] = [
  'custom',
  'frame-border',
  'frame-fill',
  'accent',
];

function BadgeColorField(props: {
  customColor: string;
  dataRole: string;
  label: string;
  onColorChange: (color: string) => void;
  onNestedLayerChange?: ((open: boolean) => void) | undefined;
  onSourceChange: (source: CalloutBadgeColorSource) => void;
  palette: readonly string[];
  resolvedColor: string;
  source: CalloutBadgeColorSource;
  sourceLabel: string;
}) {
  const options = BADGE_COLOR_SOURCES.map((value) => ({
    label: translate(`content.callout.badgeColorSource.${value}`),
    value,
  }));
  return (
    <BoundColorSourceField<CalloutBadgeColorSource>
      customColor={props.customColor}
      dataRole={props.dataRole}
      label={props.label}
      onColorChange={props.onColorChange}
      {...(props.onNestedLayerChange ? { onOpenChange: props.onNestedLayerChange } : {})}
      onSourceChange={props.onSourceChange}
      options={options}
      palette={props.palette}
      resolvedColor={props.resolvedColor}
      source={props.source}
      sourceAriaLabel={props.sourceLabel}
    />
  );
}

export function CalloutBadgeSettings(props: ManualContentProps) {
  const badge = props.settings.style.badge;
  const resolvedBadge = resolveCalloutColorBindings(
    props.settings.style,
    props.frameColors ?? {}
  ).badge;
  const changeBadge = (patch: Partial<typeof badge>) => props.onChange({ style: { badge: patch } });
  return (
    <SettingsStack>
      {badge.enabled ? (
        <>
          <PropertyField label={translate('content.callout.badgeTextLabel')}>
            <CalloutTextInput
              clearLabel={translate('content.callout.badgeTextLabel')}
              className="sniptale-input-compact cursor-text"
              maxLength={64}
              placeholder={translate('content.callout.badgeTextPlaceholder')}
              type="text"
              value={badge.text}
              onChange={(event) => changeBadge({ text: event.target.value })}
            />
          </PropertyField>
          <SegmentedRow
            label={translate('content.callout.badgePlacementLabel')}
            ariaLabel={translate('content.callout.badgePlacementLabel')}
            options={(props.settings.style.title.enabled
              ? (['title-start', 'title-end', 'body-start'] as const)
              : (['body-start'] as const)
            ).map((value) => ({
              label: translate(`content.callout.badgePlacement.${value}`),
              value,
            }))}
            value={badge.placement}
            onChange={(placement) => changeBadge({ placement })}
          />
          <SegmentedRow
            label={translate('content.callout.badgeShapeLabel')}
            ariaLabel={translate('content.callout.badgeShapeLabel')}
            options={(['circle', 'rounded', 'square'] as const).map((value) => ({
              label: translate(`content.callout.badgeShape.${value}`),
              value,
            }))}
            value={badge.shape}
            onChange={(shape) => changeBadge({ shape })}
          />
          <CompactMetricPair
            ariaLabel={translate('content.callout.badgeSizeLabel')}
            dataUi="shared.callout-inspector.badge-size-pair"
            first={{
              control: (
                <CompactNumericControl
                  ariaLabel={translate('content.callout.badgeSizeLabel')}
                  max={64}
                  min={12}
                  value={badge.size}
                  onChange={(size) => changeBadge({ size })}
                />
              ),
              label: translate('content.callout.badgeSizeShort'),
            }}
            second={{
              control: (
                <CompactNumericControl
                  ariaLabel={translate('content.callout.badgeFontSize')}
                  max={32}
                  min={8}
                  value={badge.fontSize}
                  onChange={(fontSize) => changeBadge({ fontSize })}
                />
              ),
              label: translate('content.callout.badgeFontSizeShort'),
            }}
          />
          <SegmentedRow
            label={translate('content.callout.badgeFontWeight')}
            ariaLabel={translate('content.callout.badgeFontWeight')}
            options={(['normal', 'bold'] as const).map((value) => ({
              label: translate(
                value === 'normal'
                  ? 'content.callout.badgeFontWeightNormal'
                  : 'content.callout.badgeFontWeightBold'
              ),
              value,
            }))}
            value={badge.fontWeight}
            onChange={(fontWeight) => changeBadge({ fontWeight })}
          />
          <BadgeColorField
            onNestedLayerChange={props.onNestedLayerChange}
            customColor={badge.backgroundColor}
            dataRole="badge-background"
            label={translate('content.callout.badgeBackgroundColor')}
            onColorChange={(backgroundColor) => changeBadge({ backgroundColor })}
            onSourceChange={(backgroundColorSource) => changeBadge({ backgroundColorSource })}
            palette={CALLOUT_BACKGROUND_PRESETS}
            resolvedColor={resolvedBadge.backgroundColor}
            source={badge.backgroundColorSource}
            sourceLabel={translate('content.callout.badgeBackgroundSource')}
          />
          <BadgeColorField
            onNestedLayerChange={props.onNestedLayerChange}
            customColor={badge.textColor}
            dataRole="badge-text"
            label={translate('content.callout.badgeTextColor')}
            onColorChange={(textColor) => changeBadge({ textColor })}
            onSourceChange={(textColorSource) => changeBadge({ textColorSource })}
            palette={CALLOUT_TEXT_PRESETS}
            resolvedColor={resolvedBadge.textColor}
            source={badge.textColorSource}
            sourceLabel={translate('content.callout.badgeTextSource')}
          />
          <CompactInlineSpoiler
            dataUi="shared.callout-inspector.badge-border-spoiler"
            label={translate('content.callout.badgeOutlineSection')}
            separated
            summary={
              badge.borderWidth > 0
                ? `${badge.borderWidth} px`
                : translate('shared.ui.stateChoice.shortOff')
            }
          >
            <NumericProperty
              label={translate('content.callout.badgeBorderWidth')}
              max={12}
              min={0}
              value={badge.borderWidth}
              onChange={(borderWidth) => changeBadge({ borderWidth })}
            />
            {badge.borderWidth > 0 ? (
              <BadgeColorField
                onNestedLayerChange={props.onNestedLayerChange}
                customColor={badge.borderColor}
                dataRole="badge-border"
                label={translate('content.callout.badgeBorderColor')}
                onColorChange={(borderColor) => changeBadge({ borderColor })}
                onSourceChange={(borderColorSource) => changeBadge({ borderColorSource })}
                palette={CALLOUT_TEXT_PRESETS}
                resolvedColor={resolvedBadge.borderColor}
                source={badge.borderColorSource}
                sourceLabel={translate('content.callout.badgeBorderSource')}
              />
            ) : null}
          </CompactInlineSpoiler>
        </>
      ) : null}
    </SettingsStack>
  );
}

export function CalloutTitleSettings(props: ManualContentProps) {
  const title = props.settings.style.title;
  const changeTitle = (patch: Partial<typeof title>) => props.onChange({ style: { title: patch } });
  return (
    <SettingsStack>
      {title.enabled ? (
        <>
          <PropertyField label={translate('content.callout.titleTextLabel')}>
            <CalloutTextInput
              clearLabel={translate('content.callout.titleTextLabel')}
              className="sniptale-input-compact cursor-text"
              maxLength={256}
              placeholder={translate('content.callout.titleTextPlaceholder')}
              type="text"
              value={props.settings.content.titleText}
              onChange={(event) =>
                props.onChange({ content: { titleText: event.currentTarget.value } })
              }
            />
          </PropertyField>
          <FontFamilyField
            content={{ text: props.settings.content.titleText }}
            style={title}
            onNestedLayerChange={props.onNestedLayerChange}
            value={title.fontFamily}
            onChange={changeTitle}
          />
          <TypographyButtons value={title} onChange={changeTitle} />
          <NumericProperty
            label={translate('content.callout.titleFontSizeLabel')}
            max={144}
            min={10}
            value={title.fontSize}
            onChange={(fontSize) => changeTitle({ fontSize })}
          />
          <ColorField
            {...(props.onNestedLayerChange ? { onOpenChange: props.onNestedLayerChange } : {})}
            label={translate('content.callout.titleTextColorLabel')}
            value={title.textColor}
            palette={CALLOUT_TEXT_PRESETS}
            onChange={(textColor) => changeTitle({ textColor })}
          />
          <SegmentedRow
            label={translate('content.callout.titleFillModeLabel')}
            ariaLabel={translate('content.callout.titleFillModeLabel')}
            options={(['separate', 'unified'] as const).map((value) => ({
              label: translate(`content.callout.titleFillMode.${value}`),
              value,
            }))}
            value={title.fillMode}
            onChange={(fillMode) => changeTitle({ fillMode })}
          />
          {title.fillMode === 'separate' ? (
            <CompactPaintSelector
              {...(props.onNestedLayerChange ? { onOpenChange: props.onNestedLayerChange } : {})}
              label={translate('content.callout.titleBackgroundLabel')}
              palette={CALLOUT_BACKGROUND_PRESETS}
              title={translate('content.callout.titleBackgroundLabel')}
              value={title.fillPaint}
              onChange={(fillPaint) => changeTitle({ fillPaint })}
            />
          ) : null}
          <AdditionalSettings
            section="callout-title"
            separated
            summary={`${title.lineHeight} · ${title.letterSpacing} px`}
          >
            <NumericProperty
              label={translate('content.callout.lineHeightLabel')}
              max={3}
              min={0.8}
              step={0.05}
              unit=""
              value={title.lineHeight}
              onChange={(lineHeight) => changeTitle({ lineHeight })}
            />
            <NumericProperty
              label={translate('content.callout.letterSpacingLabel')}
              max={20}
              min={-5}
              step={0.1}
              value={title.letterSpacing}
              onChange={(letterSpacing) => changeTitle({ letterSpacing })}
            />
            <DirectionField
              value={title.direction}
              onChange={(direction) => changeTitle({ direction })}
            />
          </AdditionalSettings>
        </>
      ) : null}
    </SettingsStack>
  );
}
