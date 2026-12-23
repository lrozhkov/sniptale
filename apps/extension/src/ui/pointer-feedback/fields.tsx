import { Ban, Check, MousePointer2 } from 'lucide-react';
import { normalizePaintColor } from '@sniptale/foundation/paint';
import { useEffect, useState, type CSSProperties, type ComponentType, type ReactNode } from 'react';
import {
  ColorField,
  NumericRow,
  CheckboxField,
  ToggleField,
  type NumericRowProps,
} from '../compact-inspector-controls';
import { InspectorParameterRow } from '../compact-inspector-controls/layout';
import { CompactSegmentedSelector } from '../compact-inspector-controls/control-renderers';
import type { InspectorDisclosureProps } from '../compact-inspector-controls/shared';
import { translate, useAppLocale } from '../../platform/i18n';
import { reviewGestureAreaBounds } from '../../features/video/project/action-feedback/validation';
import {
  REVIEW_CLICK_BOUNDS,
  type ReviewClickStyle,
} from '../../features/video/review/advanced/click-animation';
import './fields.css';

/** Controlled pointer fields leave section composition, commands and disclosure preferences with each runtime. */
interface PointerFeedbackFieldsProps {
  values: readonly ReviewClickStyle[];
  gesture?: boolean | undefined;
  part: 'animation' | 'appearance' | 'timing' | 'position';
  disabled?: boolean | undefined;
  Details: ComponentType<InspectorDisclosureProps>;
  disclosurePreferenceId?: string | undefined;
  onChange(patch: Partial<ReviewClickStyle> | null): void;
}

/** One body serves single and batch authoring without project or persistence authority. */
export function PointerFeedbackFields(props: PointerFeedbackFieldsProps) {
  useAppLocale();
  if (!props.values.length) return null;
  const { magnify: inferredMagnify, common, color } = clickFieldValues(props.values);
  const magnify = !props.gesture && inferredMagnify;
  const onChange: PointerFeedbackFieldsProps['onChange'] = (patch) => {
    if (!props.disabled) props.onChange(patch);
  };
  const number = (
    key: keyof typeof CLICK_BOUNDS,
    label: Parameters<typeof translate>[0],
    factor = 1,
    unit: '%' | 'px' | 'x' | '' = ''
  ) => (
    <ClickSettingNumber
      field={key}
      value={common(key)}
      label={label}
      factor={factor}
      unit={unit}
      onChange={onChange}
    />
  );
  let content: ReactNode;
  switch (props.part) {
    case 'animation':
      content = (
        <ClickAnimation props={{ ...props, onChange }} common={common} sampleColor={color} />
      );
      break;
    case 'appearance':
      content = (
        <ClickAppearance
          magnify={magnify}
          color={color}
          lensShape={common('lensShape')}
          lensOptics={common('lensOptics')}
          stroke={
            props.gesture
              ? common('gestureAppearance') === 'path' || common('gestureAppearance') === 'area'
              : props.values.some(
                  (value) => value.effect === 'ripple' || value.effect === 'magnify'
                )
          }
          number={number}
          onChange={onChange}
        />
      );
      break;
    case 'timing':
      content = props.gesture ? null : (
        <ClickTiming
          magnify={magnify}
          easing={common('easing')}
          number={number}
          onChange={onChange}
        />
      );
      break;
    case 'position':
      content = props.gesture ? null : (
        <>
          {number('x', 'gallery.videoReview.clickX', 100, '%')}
          {number('y', 'gallery.videoReview.clickY', 100, '%')}
        </>
      );
      break;
  }
  return (
    <fieldset
      disabled={props.disabled}
      className="sniptale-parameter-stack min-w-0"
      data-ui="shared.ui.pointer-feedback.fields"
      data-part={props.part}
    >
      {content}
    </fieldset>
  );
}

function PointerChoice<T extends string>(props: {
  label: string;
  value: T | '';
  options: { value: T; label: string }[];
  onChange(value: T): void;
}) {
  return (
    <InspectorParameterRow label={props.label}>
      <CompactSegmentedSelector
        ariaLabel={props.label}
        value={props.value}
        columns={props.options.length > 3 ? 5 : props.options.length > 2 ? 3 : 2}
        options={props.options}
        onChange={(value) => {
          const selected = props.options.find((option) => option.value === value);
          if (selected) props.onChange(selected.value);
        }}
      />
    </InspectorParameterRow>
  );
}

// Slider limits are deliberately narrower than the persisted/manual-input bounds.
const CLICK_BOUNDS = {
  ...REVIEW_CLICK_BOUNDS,
  magnification: [1, 3],
  lensShadow: [0, 100],
  lensEdgeWidth: [1, 30],
} as const;
/** Keep a drag local until release. Batch editing must not write history for every tick. */
function ClickNumberRow(props: Omit<NumericRowProps, 'onPreviewValue'>) {
  const [draft, setDraft] = useState<number>();
  useEffect(() => setDraft(undefined), [props.value]);
  return (
    <NumericRow
      {...props}
      enterBehavior="blur"
      value={draft ?? props.value}
      onPreviewValue={setDraft}
      onCancelValue={() => setDraft(undefined)}
      onCommitValue={(value) => {
        setDraft(undefined);
        props.onCommitValue(value);
      }}
    />
  );
}

/** Temporal fields retain their source-time units and per-property commit behavior. */
function ClickTiming({
  magnify,
  easing,
  number,
  onChange,
}: {
  magnify: boolean;
  easing: ReviewClickStyle['easing'] | null;
  onChange: PointerFeedbackFieldsProps['onChange'];
  number: Parameters<typeof ClickAppearance>[0]['number'];
}) {
  return (
    <>
      {number('before', 'gallery.videoReview.clickBefore', 1000)}
      {number('after', 'gallery.videoReview.clickAfter', 1000)}
      {!magnify ? number('pulses', 'gallery.videoReview.clickPulses') : null}
      <PointerChoice
        label={translate('gallery.videoReview.clickEasing')}
        value={easing ?? ''}

        options={(['linear', 'ease-out', 'ease-in-out'] as const).map((value) => ({
          value,
          label: translate(`gallery.videoReview.click_${value}`),
        }))}
        onChange={(easing: ReviewClickStyle['easing']) => onChange({ easing })}
      />
      {easing === null ? (
        <p className="text-right text-xs text-[var(--sniptale-color-text-muted)]">
          {translate('gallery.videoReview.clickMixed')}
        </p>
      ) : null}
      {number('offset', 'gallery.videoReview.clickOffset', 1000)}
    </>
  );
}

/** Mixed state and legacy opacity resolve once for both single-event and batch surfaces. */
function clickFieldValues(styles: readonly ReviewClickStyle[]) {
  const values = styles.map((value) => ({
    magnification: 1.6,
    lensShadow: 20,
    lensEdgeWidth: 8,
    lensShape: 'circle' as const,
    lensOptics: 'flat' as const,
    ...value,
  }));
  const magnify = values.every((value) => value.effect === 'magnify');
  const common = <K extends keyof ReviewClickStyle>(key: K): ReviewClickStyle[K] | null => {
    const first = values[0]?.[key];
    return first !== undefined && values.every((value) => value[key] === first) ? first : null;
  };
  // Legacy projects keep their multiplier until the color is explicitly edited.
  const colors = styles.map((style) => {
    const color = normalizePaintColor(style.color)!;
    const alpha = Math.round(parseInt(color.slice(7, 9), 16) * style.opacity);
    return `${color.slice(0, 7)}${alpha.toString(16).padStart(2, '0')}`;
  });
  const color = colors.every((value) => value === colors[0]) ? colors[0] : undefined;
  return { magnify, common, color };
}

/** Lens and cue appearance change independently of section navigation and timing. */
function ClickAppearance({
  magnify,
  color,
  lensShape,
  lensOptics,
  stroke,
  number,
  onChange,
}: {
  magnify: boolean;
  color: string | undefined;
  lensShape: ReviewClickStyle['lensShape'] | null;
  lensOptics: ReviewClickStyle['lensOptics'] | null;
  stroke: boolean;
  onChange: PointerFeedbackFieldsProps['onChange'];
  number(
    key: keyof typeof CLICK_BOUNDS,
    label: Parameters<typeof translate>[0],
    factor?: number,
    unit?: '%' | 'px' | 'x' | ''
  ): ReactNode;
}) {
  return (
    <>
      {magnify ? (
        <>
          {number('magnification', 'gallery.videoReview.clickMagnification', 1, 'x')}
          <PointerChoice
            label={translate('gallery.videoReview.clickLensOptics')}
            value={lensOptics ?? ''}
            options={(['flat', 'optical'] as const).map((value) => ({
              value,
              label: translate(`gallery.videoReview.clickLensOptics_${value}`),
            }))}
            onChange={(lensOptics: 'flat' | 'optical') => onChange({ lensOptics })}
          />
          {lensOptics === 'optical'
            ? number('lensEdgeWidth', 'gallery.videoReview.clickLensEdgeWidth', 1, '%')
            : null}
          <PointerChoice
            label={translate('gallery.videoReview.clickLensShape')}
            value={lensShape ?? ''}

            options={(['circle', 'rounded'] as const).map((value) => ({
              value,
              label: translate(`gallery.videoReview.clickLens_${value}`),
            }))}
            onChange={(lensShape: 'circle' | 'rounded') => onChange({ lensShape })}
          />
          {lensShape === null ? (
            <p className="text-right text-xs text-[var(--sniptale-color-text-muted)]">
              {translate('gallery.videoReview.clickMixed')}
            </p>
          ) : null}
          {number('lensShadow', 'gallery.videoReview.clickLensShadow', 1, '%')}
        </>
      ) : null}
      {color === undefined ? (
        <p className="text-xs text-[var(--sniptale-color-text-muted)]">
          {translate('gallery.videoReview.clickMixed')}
        </p>
      ) : null}
      <ColorField
        label={translate(
          magnify ? 'gallery.videoReview.clickLensBorder' : 'gallery.videoReview.clickColor'
        )}
        title={translate(
          magnify ? 'gallery.videoReview.clickLensBorder' : 'gallery.videoReview.clickColor'
        )}
        value={color ?? '#ffffff'}
        onChange={(color) => onChange({ color, opacity: 1 })}
      />
      {number('radius', 'gallery.videoReview.clickRadius', 1, 'px')}
      {stroke ? number('stroke', 'gallery.videoReview.clickStroke', 1, 'px') : null}
    </>
  );
}

/** Numeric policy is shared by single and batch click editing, including lens-only fields. */
function ClickSettingNumber(props: {
  field: keyof typeof CLICK_BOUNDS;
  value: number | null | undefined;
  label: Parameters<typeof translate>[0];
  factor: number;
  unit: '%' | 'px' | 'x' | '';
  onChange(patch: Partial<ReviewClickStyle> | null): void;
}) {
  const { field: key, value, label, factor, unit } = props;
  const min = CLICK_BOUNDS[key][0] * factor;
  const max = CLICK_BOUNDS[key][1] * factor;
  const dial =
    typeof value === 'number' &&
    (key === 'magnification' || key === 'lensShadow' || key === 'x' || key === 'y');
  return (
    <>
      <ClickNumberRow
        key={key}
        appearance="plain"
        focusAppearance="accent-box"
        label={translate(label)}
        value={value === null || value === undefined ? null : value * factor}
        min={min}
        max={max}
        step={
          key === 'magnification'
            ? 0.1
            : key === 'stroke'
              ? 0.5
              : key === 'x' || key === 'y'
                ? 0.1
                : 1
        }
        precision={
          key === 'magnification' || key === 'stroke' || key === 'x' || key === 'y' ? 1 : 0
        }
        unit={unit}
        scrub={
          dial
            ? {
                min,
                max,
                step: key === 'magnification' ? 0.1 : 1,
              }
            : undefined
        }
        rangePresentation={dial ? 'field' : undefined}
        onCommitValue={(next) => props.onChange({ [key]: next / factor })}
      />
      {value === null || value === undefined ? (
        <p className="text-right text-xs text-[var(--sniptale-color-text-muted)]">
          {translate('gallery.videoReview.clickMixed')}
        </p>
      ) : null}
    </>
  );
}

function ClickEffectChoice({
  props,
  value,
  sampleColor,
}: {
  props: PointerFeedbackFieldsProps;
  value: ReviewClickStyle['effect'] | '';
  sampleColor: string | undefined;
}) {
  const label = translate('gallery.videoReview.clickEffect');
  const options = (['ripple', 'press', 'glow', 'magnify', 'off'] as const).map((effect) => ({
    value: effect,
    label: translate(`gallery.videoReview.click_${effect}`),
  }));
  function select(effect: ReviewClickStyle['effect']) {
    props.onChange(
      effect === 'magnify'
        ? { effect, radius: 100, before: 0.45, after: 0.6, easing: 'ease-in-out' }
        : { effect }
    );
  }
  if (props.values.length > 1)
    return <PointerChoice label={label} options={options} value={value} onChange={select} />;

  const demoStyle = {
    '--sample-color': sampleColor ?? props.values[0]?.color ?? '#ffffff',
  } as CSSProperties;

  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-orientation="vertical"
      className="sniptale-example-choices"
      data-ui="shared.ui.pointer-feedback.examples"
    >
      {options.map((option, index) => {
        const selected = value === option.value;
        const tabbable = selected || (!value && index === 0);
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            data-effect={option.value}
            tabIndex={tabbable ? 0 : -1}
            className="sniptale-example-choice"
            onClick={() => {
              if (!selected) select(option.value);
            }}
            onKeyDown={(event) => {
              if (props.disabled) return;
              const next = {
                Home: 0,
                End: options.length - 1,
                ArrowDown: (index + 1) % options.length,
                ArrowUp: (index + options.length - 1) % options.length,
              }[event.key];
              if (next === undefined) return;
              event.preventDefault();
              const target = event.currentTarget.parentElement?.children[next];
              if (target instanceof HTMLElement) target.focus();
              const nextOption = options[next];
              if (nextOption && nextOption.value !== value) select(nextOption.value);
            }}
          >
            <span className="sniptale-example-choice-demo" aria-hidden="true" style={demoStyle}>
              {option.value === 'off' ? (
                <Ban size={16} aria-hidden="true" />
              ) : (
                <>
                  <i />
                  <MousePointer2 size={16} aria-hidden="true" />
                </>
              )}
            </span>
            <span className="sniptale-example-choice-label">{option.label}</span>
            <Check size={16} aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}

function ClickAnimation({
  props,
  common,
  sampleColor,
}: {
  props: PointerFeedbackFieldsProps;
  common: ReturnType<typeof clickFieldValues>['common'];
  sampleColor: string | undefined;
}) {
  return (
    <>
      {props.gesture ? (
        props.values.length > 1 ? (
          <CheckboxField
            label={translate('gallery.videoReview.gestureFeedback')}
            value={common('effect') !== null && common('effect') !== 'off'}
            indeterminate={common('effect') === null}
            onChange={(enabled) => props.onChange({ effect: enabled ? 'press' : 'off' })}
          />
        ) : (
          <ToggleField
            presentation="segments"
            label={translate('gallery.videoReview.gestureFeedback')}
            value={common('effect') !== 'off'}
            onChange={(enabled) => props.onChange({ effect: enabled ? 'press' : 'off' })}
          />
        )
      ) : (
        <ClickEffectChoice props={props} value={common('effect') ?? ''} sampleColor={sampleColor} />
      )}
      {props.gesture ? (
        <>
          <PointerChoice
            label={translate('gallery.videoReview.gestureAppearance')}
            value={common('gestureAppearance') ?? 'halo'}
            options={(['halo', 'path', 'area'] as const).map((value) => ({
              value,
              label: translate(`gallery.videoReview.gesture_${value}`),
            }))}
            onChange={(gestureAppearance: NonNullable<ReviewClickStyle['gestureAppearance']>) =>
              props.onChange({ gestureAppearance })
            }
          />
          {props.values.length === 1 &&
          common('gestureAppearance') === 'area' &&
          props.values[0]?.gestureArea ? (
            <props.Details
              preferenceId={props.disclosurePreferenceId ?? 'review-click:gesture-area'}
              label={translate('gallery.videoReview.gestureAreaDetails')}
            >
              {(['x', 'y', 'width', 'height'] as const).map((key) => {
                const area = props.values[0]!.gestureArea!;
                const { min, max } = reviewGestureAreaBounds(area, key);
                return (
                  <ClickNumberRow
                    key={key}
                    appearance="plain"
                    focusAppearance="accent-box"
                    label={translate(`gallery.videoReview.gestureArea_${key}`)}
                    value={area[key] * 100}
                    min={min}
                    max={max}
                    step={0.1}
                    precision={1}
                    unit="%"
                    scrub={{ min, max, step: 0.1 }}
                    rangePresentation="field"
                    onCommitValue={(value) =>
                      props.onChange({ gestureArea: { ...area, [key]: value / 100 } })
                    }
                  />
                );
              })}
            </props.Details>
          ) : null}
        </>
      ) : null}
      {common('effect') === null ? (
        <p className="text-right text-xs text-[var(--sniptale-color-text-muted)]">
          {translate('gallery.videoReview.clickMixed')}
        </p>
      ) : null}
    </>
  );
}
