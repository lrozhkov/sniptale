import type { GuideStyle, GuideStep } from '@sniptale/runtime-contracts/scenario/types/guide';
import { SegmentedRow, SelectField } from '../../ui/compact-inspector-controls';
import { WorkspaceColorField } from '../../ui/workspace-color-field';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { RotateCcw, Palette, LayoutTemplate, ScanLine } from 'lucide-react';
import { GuideInspectorGroup } from './inspector';
import type { Translate } from '../../platform/i18n';
import { guideDocumentStyle, type GuideFontSample } from './document-appearance';
import { ScenarioFontField } from './fonts';

const choices = {
  theme: [
    ['paper', 'appearancePaper'],
    ['warm', 'appearanceWarm'],
    ['graphite', 'appearanceGraphite'],
  ],
  density: [
    ['compact', 'appearanceCompact'],
    ['comfortable', 'appearanceComfortable'],
    ['spacious', 'appearanceSpacious'],
  ],
  contentWidth: [
    ['narrow', 'appearanceNarrow'],
    ['standard', 'appearanceStandard'],
    ['wide', 'appearanceWide'],
  ],
  imageBorder: [
    ['none', 'appearanceNone'],
    ['subtle', 'appearanceSubtle'],
    ['strong', 'appearanceStrong'],
  ],
  numberStyle: [
    ['plain', 'appearancePlain'],
    ['badge', 'appearanceBadge'],
  ],
  layout: [
    ['stacked', 'appearanceStacked'],
    ['side-by-side', 'appearanceSideBySide'],
    ['comparison', 'appearanceComparison'],
    ['text', 'appearanceText'],
  ],
} as const;
type ChoiceLabel = (typeof choices)[keyof typeof choices][number][1];

function StyleChoice<T extends string>({
  label,
  value,
  options,
  onChange,
  t,
  segmented = false,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, ChoiceLabel])[];
  onChange: (value: T) => void;
  t: Translate;
  segmented?: boolean;
}) {
  return segmented ? (
    <SegmentedRow
      label={label}
      ariaLabel={label}
      value={value}
      options={options.map(([value, key]) => ({ value, label: t(`scenario.editor.${key}`) }))}
      onChange={onChange}
    />
  ) : (
    <SelectField
      label={label}
      value={value}
      options={options.map(([value, key]) => ({ value, label: t(`scenario.editor.${key}`) }))}
      onChange={onChange}
    />
  );
}

/** Compact fields emit only the edited key, so unmodified values keep inheriting. */
export function GuideStyleFields({
  style,
  sample = { text: '' },
  nested = false,
  disabled,
  onChange,
  t,
}: {
  style: GuideStyle;
  sample?: GuideFontSample | undefined;
  nested?: boolean;
  disabled: boolean;
  onChange: (patch: Partial<GuideStyle>) => void;
  t: Translate;
}) {
  return (
    <fieldset className="guide-style-fields" disabled={disabled}>
      <GuideInspectorGroup
        id="style"
        level={nested ? 'group' : 'section'}
        icon={Palette}
        title={t('scenario.editor.guideStyleGroup')}
      >
        <StyleChoice
          label={t('scenario.editor.appearanceTheme')}
          value={style.theme}
          options={choices.theme}
          onChange={(theme) => onChange({ theme })}
          t={t}
          segmented
        />
        <ScenarioFontField
          editor="guide"
          {...sample}
          disabled={disabled}
          value={style.font}
          onChange={(font) => onChange({ font })}
          t={t}
        />
        <div className="guide-style-accent" title={t('scenario.editor.appearanceAccentHint')}>
          <WorkspaceColorField
            label={t('scenario.editor.appearanceAccentElements')}
            title={t('scenario.editor.appearanceAccentElements')}
            value={guideDocumentStyle(style)['--guide-accent']!}
            disabled={disabled}
            allowAlpha={false}
            allowTransparent={false}
            onChange={(accentColor) => onChange({ accentColor })}
            labelAccessory={
              <ContentToolbarButton
                title={t('scenario.editor.appearanceAccentReset')}
                disabled={disabled || style.accentColor === null}
                onClick={() => onChange({ accentColor: null })}
              >
                <RotateCcw size={15} aria-hidden="true" />
              </ContentToolbarButton>
            }
          />
        </div>
      </GuideInspectorGroup>
      <GuideInspectorGroup
        id="layout"
        level={nested ? 'group' : 'section'}
        icon={LayoutTemplate}
        title={t('scenario.editor.guideLayoutGroup')}
      >
        <StyleChoice
          label={t('scenario.editor.appearanceDensity')}
          value={style.density}
          options={choices.density}
          segmented
          onChange={(density) => onChange({ density })}
          t={t}
        />
        <StyleChoice
          label={t('scenario.editor.appearanceWidth')}
          value={style.contentWidth}
          options={choices.contentWidth}
          segmented
          onChange={(contentWidth) => onChange({ contentWidth })}
          t={t}
        />
      </GuideInspectorGroup>
      <GuideInspectorGroup
        id="details"
        level={nested ? 'group' : 'section'}
        icon={ScanLine}
        title={t('scenario.editor.guideDetailsGroup')}
      >
        <StyleChoice
          label={t('scenario.editor.appearanceBorder')}
          value={style.imageBorder}
          options={choices.imageBorder}
          segmented
          onChange={(imageBorder) => onChange({ imageBorder })}
          t={t}
        />
        <StyleChoice
          label={t('scenario.editor.appearanceNumber')}
          value={style.numberStyle}
          options={choices.numberStyle}
          onChange={(numberStyle) => onChange({ numberStyle })}
          t={t}
          segmented
        />
      </GuideInspectorGroup>
    </fieldset>
  );
}

export function GuideLayoutFields({
  layout,
  disabled,
  onChange,
  t,
}: {
  layout: GuideStep['layout'];
  disabled: boolean;
  onChange: (layout: GuideStep['layout']) => void;
  t: Translate;
}) {
  return (
    <fieldset className="guide-style-fields" disabled={disabled}>
      <SelectField
        label={t('scenario.editor.appearanceLayout')}
        value={layout}
        disabled={disabled}
        options={choices.layout.map(([value, key]) => ({
          value,
          label: t(`scenario.editor.${key}`),
        }))}
        onChange={onChange}
      />
    </fieldset>
  );
}
