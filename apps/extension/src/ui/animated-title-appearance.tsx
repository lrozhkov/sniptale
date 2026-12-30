import { AlignCenter, AlignLeft, AlignRight } from 'lucide-react';
import { isLibraryFont } from '@sniptale/runtime-contracts/validation/text';
import { getPreparedFont, prepareLibraryFonts } from '../workflows/fonts/prepare';
import {
  textFontSize,
  textAppearanceRanges,
  REVIEW_TEXT_FONT_FAMILIES,
  legacyReviewTextAppearance,
  reviewTextTypefaces,
  type ReviewTextAppearance,
} from '../features/video/review/annotation-effects/text-appearance';
import type { ReviewAnnotationTextClip } from '../features/video/review/annotation-effects/types';
import { translate } from '../platform/i18n';
import {
  ColorField,
  CompactSelect,
  NumericRow,
  SegmentedRow,
  SelectField,
  ToggleField,
} from './compact-inspector-controls';
import { InspectorColumn, InspectorParameterRow } from './compact-inspector-controls/layout';
import { FontField } from './font-field';
import { useEffect, useState, type ComponentType } from 'react';
import type { InspectorDisclosureProps } from './compact-inspector-controls/shared';

type Props = {
  Details: ComponentType<InspectorDisclosureProps>;
  dependentClassName: string;
  selectClassName: string;
  clip: ReviewAnnotationTextClip;
  disabled: boolean;
  change(edit: (clip: ReviewAnnotationTextClip) => ReviewAnnotationTextClip): void;
};

function TextNumber(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled: boolean;
  onChange(value: number): void;
}) {
  const { onChange, step = 1, ...field } = props;
  return (
    <NumericRow
      {...field}
      appearance="plain"
      unit="%"
      step={step}
      precision={1}
      onPreviewValue={() => undefined}
      onCommitValue={onChange}
    />
  );
}

function TextColor(props: {
  label: string;
  value: string;
  disabled: boolean;
  onChange(value: string): void;
}) {
  return (
    <ColorField
      {...props}
      title={props.label}
      allowAlpha={false}
      allowTransparent={false}
      onChange={(value) => props.onChange(value.slice(0, 7))}
    />
  );
}

const titlePresets = {
  golos: 'face-golos',
  literata: 'face-literata',
  'jetbrains-mono': 'face-jetbrains',
  oswald: 'face-oswald',
  legacy: 'legacy',
} as const;

function TitleFontFields({
  style,
  text,
  disabled,
  selectClassName,
  update,
}: {
  style: ReviewTextAppearance;
  text: string;
  disabled: boolean;
  selectClassName: string;
  update(edit: (style: ReviewTextAppearance) => ReviewTextAppearance): void;
}) {
  const { family, weight } = style;
  const [, refresh] = useState(0);
  useEffect(() => {
    if (!isLibraryFont(family) || getPreparedFont(family)) return;
    const controller = new AbortController();
    void prepareLibraryFonts([family], { signal: controller.signal }).then(
      () => {
        if (!controller.signal.aborted && getPreparedFont(family)) refresh((value) => value + 1);
      },
      () => undefined
    );
    return () => controller.abort();
  }, [family]);
  const selected = isLibraryFont(family) ? family : titlePresets[family];
  const preset = REVIEW_TEXT_FONT_FAMILIES.find((key) => titlePresets[key] === selected);
  const range = isLibraryFont(family) ? getPreparedFont(family) : reviewTextTypefaces[family];
  const weights = new Set([weight]);
  if (range) {
    weights.add(range.minWeight).add(range.maxWeight);
    for (let value = 100; value <= range.maxWeight; value += 100)
      if (value >= range.minWeight) weights.add(value);
  }
  const choose = (
    next: ReviewTextAppearance['family'],
    { minWeight, maxWeight }: { minWeight: number; maxWeight: number }
  ) =>
    update((current) => ({
      ...current,
      family: next,
      weight: Math.min(maxWeight, Math.max(minWeight, current.weight)),
    }));
  const label = translate('gallery.videoReview.annotationTextFamily');
  return (
    <>
      <InspectorParameterRow label={label} className={selectClassName}>
        <FontField
          editor="video"
          label={label}
          value={selected}
          text={text}
          weight={weight}
          disabled={disabled}
          onChange={choose}
        >
          {(name: string) => (
            <CompactSelect
              aria-label={label}
              appearance="plain"
              disabled={disabled}
              value={preset ?? ''}
              placeholder={name}
              options={REVIEW_TEXT_FONT_FAMILIES.map((value) => ({
                value,
                label: translate(`gallery.videoReview.annotationTextTypeface_${value}`),
              }))}
              onChange={(value) => choose(value, reviewTextTypefaces[value])}
            />
          )}
        </FontField>
      </InspectorParameterRow>
      <SelectField
        className={selectClassName}
        label={translate('gallery.videoReview.annotationTextWeight')}
        disabled={disabled || weights.size === 1}
        value={String(weight)}
        options={[...weights]
          .sort((a, b) => a - b)
          .map((value) => ({ value: String(value), label: String(value) }))}
        onChange={(value) => update((current) => ({ ...current, weight: Number(value) }))}
      />
    </>
  );
}

/** Uses the same versioned appearance model as the video frame renderer. */
export function ReviewAnnotationTextAppearance({
  clip,
  disabled,
  change,
  Details,
  dependentClassName,
  selectClassName,
}: Props) {
  const style = clip.appearance ?? legacyReviewTextAppearance;
  const update = (edit: (appearance: ReviewTextAppearance) => ReviewTextAppearance) =>
    change((item) => ({
      ...item,
      appearance: edit(item.appearance ?? legacyReviewTextAppearance),
    }));
  const patch = (values: Partial<ReviewTextAppearance>) =>
    update((appearance) => ({ ...appearance, ...values }));
  const background = (values: Partial<ReviewTextAppearance['background']>) =>
    update((appearance) => ({
      ...appearance,
      background: { ...appearance.background, ...values },
    }));
  const outline = (values: Partial<ReviewTextAppearance['outline']>) =>
    update((appearance) => ({ ...appearance, outline: { ...appearance.outline, ...values } }));
  const shadow = (values: Partial<ReviewTextAppearance['shadow']>) =>
    update((appearance) => ({ ...appearance, shadow: { ...appearance.shadow, ...values } }));
  const label = (key: Parameters<typeof translate>[0]) => translate(key);
  const number = (
    key: Parameters<typeof translate>[0],
    value: number,
    range: { min: number; max: number; step: number },
    onChange: (value: number) => void
  ) => (
    <TextNumber
      label={label(key)}
      value={value * 100}
      min={range.min * 100}
      max={range.max * 100}
      disabled={disabled}
      step={range.step * 100}
      onChange={(value) => onChange(value / 100)}
    />
  );
  return (
    <>
      {!clip.enabled && (
        <ToggleField
          presentation="segments"
          label={label('gallery.videoReview.annotationEnabled')}
          value={clip.enabled}
          disabled={disabled}
          onChange={(enabled) => change((item) => ({ ...item, enabled }))}
        />
      )}
      <div className="sniptale-inspector-columns">
        <Details
          label={label('gallery.videoReview.annotationTextFont')}
          preferenceId="text-font"
          initiallyOpen
        >
          <TitleFontFields
            style={style}
            text={clip.text}
            disabled={disabled}
            selectClassName={selectClassName}
            update={update}
          />
          {number(
            'gallery.videoReview.annotationTextFontSize',
            clip.fontSize,
            textFontSize,
            (fontSize) => change((item) => ({ ...item, fontSize }))
          )}
          <TextColor
            label={label('gallery.videoReview.annotationTextColor')}
            value={clip.color}
            disabled={disabled}
            onChange={(color) => change((item) => ({ ...item, color }))}
          />
          <SegmentedRow<ReviewTextAppearance['align']>
            label={label('gallery.videoReview.annotationTextAlign')}
            ariaLabel={label('gallery.videoReview.annotationTextAlign')}
            value={style.align}
            options={[
              {
                value: 'left',
                disabled,
                label: label('gallery.videoReview.annotationTextAlignLeft'),
                icon: <AlignLeft size={15} aria-hidden />,
              },
              {
                value: 'center',
                disabled,
                label: label('gallery.videoReview.annotationTextAlignCenter'),
                icon: <AlignCenter size={15} aria-hidden />,
              },
              {
                value: 'right',
                disabled,
                label: label('gallery.videoReview.annotationTextAlignRight'),
                icon: <AlignRight size={15} aria-hidden />,
              },
            ]}
            onChange={(align) => patch({ align })}
          />
          {number(
            'gallery.videoReview.annotationTextLineHeight',
            style.lineHeight,
            textAppearanceRanges['lineHeight'],
            (lineHeight) => patch({ lineHeight })
          )}
          {number(
            'gallery.videoReview.annotationTextLetterSpacing',
            style.letterSpacing,
            textAppearanceRanges['letterSpacing'],
            (letterSpacing) => patch({ letterSpacing })
          )}
        </Details>
        <InspectorColumn>
          <Details
            label={label('gallery.videoReview.annotationTextBackground')}
            preferenceId="text-background"
            initiallyOpen={style.background.mode !== 'none'}
          >
            <SelectField
              className={selectClassName}
              label={label('gallery.videoReview.annotationTextBackgroundMode')}
              disabled={disabled}
              value={style.background.mode}
              options={[
                { value: 'none', label: label('gallery.videoReview.annotationTextBackgroundNone') },
                {
                  value: 'block',
                  label: label('gallery.videoReview.annotationTextTemplate_block'),
                },
                {
                  value: 'marker',
                  label: label('gallery.videoReview.annotationTextTemplate_marker'),
                },
              ]}
              onChange={(mode) => background({ mode })}
            />
            {style.background.mode !== 'none' && (
              <div className={dependentClassName}>
                <TextColor
                  label={label('gallery.videoReview.annotationTextBackgroundColor')}
                  value={style.background.color}
                  disabled={disabled}
                  onChange={(color) => background({ color })}
                />
                {number(
                  'gallery.videoReview.annotationTextOpacity',
                  style.background.opacity,
                  textAppearanceRanges['background.opacity'],
                  (opacity) => background({ opacity })
                )}
                {number(
                  'gallery.videoReview.annotationTextPaddingX',
                  style.background.paddingX,
                  textAppearanceRanges['background.paddingX'],
                  (paddingX) => background({ paddingX })
                )}
                {number(
                  'gallery.videoReview.annotationTextPaddingY',
                  style.background.paddingY,
                  textAppearanceRanges['background.paddingY'],
                  (paddingY) => background({ paddingY })
                )}
                {style.background.mode === 'block' &&
                  number(
                    'gallery.videoReview.annotationTextRadius',
                    style.background.radius,
                    textAppearanceRanges['background.radius'],
                    (radius) => background({ radius })
                  )}
              </div>
            )}
          </Details>
          <Details
            label={label('gallery.videoReview.annotationTextEffects')}
            preferenceId="text-effects"
            initiallyOpen={style.outline.enabled || style.shadow.enabled}
          >
            <ToggleField
              presentation="segments"
              label={label('gallery.videoReview.annotationTextOutline')}
              value={style.outline.enabled}
              disabled={disabled}
              onChange={(enabled) => outline({ enabled })}
            />
            {style.outline.enabled && (
              <div className={dependentClassName}>
                {number(
                  'gallery.videoReview.annotationTextOutlineWidth',
                  style.outline.width,
                  textAppearanceRanges['outline.width'],
                  (width) => outline({ width })
                )}
                <TextColor
                  label={label('gallery.videoReview.annotationTextOutlineColor')}
                  value={style.outline.color}
                  disabled={disabled}
                  onChange={(color) => outline({ color })}
                />
                {number(
                  'gallery.videoReview.annotationTextOutlineOpacity',
                  style.outline.opacity,
                  textAppearanceRanges['outline.opacity'],
                  (opacity) => outline({ opacity })
                )}
              </div>
            )}
            <ToggleField
              presentation="segments"
              label={label('gallery.videoReview.annotationTextShadow')}
              value={style.shadow.enabled}
              disabled={disabled}
              onChange={(enabled) => shadow({ enabled })}
            />
            {style.shadow.enabled && (
              <div className={dependentClassName}>
                <Details
                  label={label('gallery.videoReview.annotationTextShadowDetails')}
                  preferenceId="text-shadow-details"
                >
                  <TextColor
                    label={label('gallery.videoReview.annotationTextShadowColor')}
                    value={style.shadow.color}
                    disabled={disabled}
                    onChange={(color) => shadow({ color })}
                  />
                  {number(
                    'gallery.videoReview.annotationTextShadowOpacity',
                    style.shadow.opacity,
                    textAppearanceRanges['shadow.opacity'],
                    (opacity) => shadow({ opacity })
                  )}
                  {number(
                    'gallery.videoReview.annotationTextShadowBlur',
                    style.shadow.blur,
                    textAppearanceRanges['shadow.blur'],
                    (blur) => shadow({ blur })
                  )}
                  {number(
                    'gallery.videoReview.annotationTextShadowX',
                    style.shadow.x,
                    textAppearanceRanges['shadow.x'],
                    (x) => shadow({ x })
                  )}
                  {number(
                    'gallery.videoReview.annotationTextShadowY',
                    style.shadow.y,
                    textAppearanceRanges['shadow.y'],
                    (y) => shadow({ y })
                  )}
                </Details>
              </div>
            )}
          </Details>
        </InspectorColumn>
      </div>
    </>
  );
}
