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
import { ColorField, NumericRow, SelectField, ToggleField } from './compact-inspector-controls';
import type { ComponentType } from 'react';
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
  const { minWeight, maxWeight } = reviewTextTypefaces[style.family];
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
      <ToggleField
        presentation="segments"
        label={label('gallery.videoReview.annotationEnabled')}
        value={clip.enabled}
        disabled={disabled}
        onChange={(enabled) => change((item) => ({ ...item, enabled }))}
      />
      <div className="sniptale-inspector-columns">
        <Details
          label={label('gallery.videoReview.annotationTextFont')}
          preferenceId="text-font"
          initiallyOpen
        >
          <SelectField
            className={selectClassName}
            label={label('gallery.videoReview.annotationTextFamily')}
            disabled={disabled}
            value={style.family}
            options={REVIEW_TEXT_FONT_FAMILIES.map((value) => ({
              value,
              label: translate(`gallery.videoReview.annotationTextTypeface_${value}`),
            }))}
            onChange={(family) => {
              const { minWeight, maxWeight } = reviewTextTypefaces[family];
              update((current) => ({
                ...current,
                family,
                weight: Math.min(maxWeight, Math.max(minWeight, current.weight)),
              }));
            }}
          />
          <SelectField
            className={selectClassName}
            label={label('gallery.videoReview.annotationTextWeight')}
            disabled={disabled}
            value={String(style.weight)}
            options={Array.from(
              new Set([
                ...Array.from(
                  { length: (maxWeight - minWeight) / 100 + 1 },
                  (_, index) => minWeight + index * 100
                ),
                style.weight,
              ])
            )
              .sort((a, b) => a - b)
              .map((weight) => ({ value: String(weight), label: String(weight) }))}
            onChange={(value) => patch({ weight: Number(value) })}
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
          <SelectField
            className={selectClassName}
            label={label('gallery.videoReview.annotationTextAlign')}
            disabled={disabled}
            value={style.align}
            options={[
              { value: 'left', label: label('gallery.videoReview.annotationTextAlignLeft') },
              { value: 'center', label: label('gallery.videoReview.annotationTextAlignCenter') },
              { value: 'right', label: label('gallery.videoReview.annotationTextAlignRight') },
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
        <div className="sniptale-parameter-stack">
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
                {number(
                  'gallery.videoReview.annotationTextShadowOpacity',
                  style.shadow.opacity,
                  textAppearanceRanges['shadow.opacity'],
                  (opacity) => shadow({ opacity })
                )}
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
        </div>
      </div>
    </>
  );
}
