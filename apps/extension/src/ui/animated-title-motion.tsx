import { useState, type ComponentType } from 'react';
import {
  textLoopFields,
  textTransitionFields,
  textMotionActive,
  REVIEW_TEXT_DIRECTIONS,
  REVIEW_TEXT_LOOPS,
  REVIEW_TEXT_TRANSITIONS,
  type ReviewAnnotationTextClip,
} from '../features/video/review/annotation-effects/types';
import { translate } from '../platform/i18n';
import { NumericRow, SelectField } from './compact-inspector-controls';
import { TextWithOverflowHint } from './compact-inspector-controls/overflow-hint';
import { PresetDrawerField } from './preset-drawer/drawer';
const textMotionGroups = {
  none: null,
  fade: 'Blend',
  slide: 'Motion',
  pop: 'Motion',
  zoom: 'Motion',
  bounce: 'Motion',
  wipe: 'Wipe',
  words: 'Text',
  letters: 'Text',
  tracking: 'Text',
  typewriter: 'Text',
  blur: 'Blend',
  cascade: 'Text',
  rise: 'Motion',
  squeeze: 'Motion',
} as const;

type MotionPhase = 'entrance' | 'hold' | 'exit';
type MotionProps = PhaseFields & {
  phaseClassName: string;
  selection?: { id: MotionPhase; onChange(id: MotionPhase): void };
};

export function AnimatedTitleMotion(props: MotionProps) {
  return <MotionPhases key={props.clip.id} {...props} />;
}

function MotionPhases({ phaseClassName, selection, ...fields }: MotionProps) {
  const { clip } = fields;
  const phases = [
    {
      id: 'entrance',
      label: translate('gallery.videoReview.annotationTextEntrance'),
      preset: clip.entrance.preset,
    },
    {
      id: 'hold',
      label: translate('gallery.videoReview.annotationTextHold'),
      preset: clip.loop.preset,
    },
    {
      id: 'exit',
      label: translate('gallery.videoReview.annotationTextExit'),
      preset: clip.exit.preset,
    },
  ] as const;
  const [local, setLocal] = useState<MotionPhase>('entrance');
  const active = selection?.id ?? local;
  const setActive = selection?.onChange ?? setLocal;
  const phase = phases.find((item) => item.id === active)!;
  return (
    <div className="grid min-w-0 gap-2">
      <div
        role="group"
        aria-label={translate('gallery.videoReview.annotationTextMotion')}
        data-property-segments=""
        className="grid min-w-0 grid-cols-3 rounded-[6px] border border-[var(--sniptale-color-border-soft)]"
      >
        {phases.map(({ id, label, preset }) => (
          <button
            key={id}
            type="button"
            data-segment-face=""
            aria-pressed={active === id}
            data-local-space-activation="true"
            onClick={() => setActive(id)}
            className="min-w-0 px-1 py-1 text-[13px] leading-[18px] cursor-pointer"
          >
            <TextWithOverflowHint
              className={active === id ? 'block truncate font-semibold' : 'block truncate'}
              text={label}
            />
            <TextWithOverflowHint
              className="block truncate text-[11px] leading-4 text-[var(--sniptale-color-text-secondary)]"
              text={translate(`gallery.videoReview.annotationTextPreset_${preset}`)}
            />
          </button>
        ))}
      </div>
      <fieldset key={phase.id} aria-label={phase.label} className={phaseClassName}>
        {phase.id === 'hold' ? (
          <ReviewTextLoopFields {...fields} label={phase.label} />
        ) : (
          <ReviewTextTransitionFields {...fields} phase={phase.id} label={phase.label} />
        )}
      </fieldset>
    </div>
  );
}

type PhaseFields = {
  Preview:
    | ComponentType<
        (
          | { phase: 'hold'; preset: ReviewAnnotationTextClip['loop']['preset'] }
          | { phase: 'entrance' | 'exit'; preset: ReviewAnnotationTextClip['entrance']['preset'] }
        ) & { playing: boolean }
      >
    | undefined;
  dependentClassName: string;
  selectClassName: string;
  clip: ReviewAnnotationTextClip;
  disabled: boolean;
  change(edit: (current: ReviewAnnotationTextClip) => ReviewAnnotationTextClip): void;
};

function ReviewTextTransitionFields({
  clip,
  disabled,
  change,
  Preview,
  dependentClassName,
  selectClassName,
  phase,
  label,
}: PhaseFields & {
  phase: 'entrance' | 'exit';
  label: string;
}) {
  const current = clip[phase];
  const update = (patch: Partial<typeof current>) =>
    change((item) => ({ ...item, [phase]: { ...item[phase], ...patch } }));
  return (
    <>
      {Preview ? (
        <PresetDrawerField
          label={label}
          disabled={disabled}
          value={current.preset}
          options={REVIEW_TEXT_TRANSITIONS.map((value) => {
            const group = textMotionGroups[value];
            return {
              value,
              label: translate(`gallery.videoReview.annotationTextPreset_${value}`),
              categories: group ? [translate(`gallery.videoReview.presetDrawerGroup${group}`)] : [],
            };
          })}
          onChange={({ value: preset }) => update({ preset })}
          renderPreview={({ value: preset }, playing) => (
            <Preview phase={phase} preset={preset} playing={playing} />
          )}
        />
      ) : (
        <SelectField
          className={selectClassName}
          label={label}
          disabled={disabled}
          value={current.preset}
          options={REVIEW_TEXT_TRANSITIONS.map((value) => ({
            value,
            label: translate(`gallery.videoReview.annotationTextPreset_${value}`),
          }))}
          onChange={(preset) => update({ preset })}
        />
      )}
      {textMotionActive(textTransitionFields.duration, current.preset) && (
        <div className={dependentClassName}>
          <NumericRow
            appearance="plain"
            label={translate('gallery.videoReview.annotationTextPhaseTime')}
            disabled={disabled}
            value={current.duration}
            min={textTransitionFields.duration.min}
            max={textTransitionFields.duration.max}
            step={textTransitionFields.duration.step}
            precision={2}
            unit="s"
            onPreviewValue={() => undefined}
            onCommitValue={(duration) => update({ duration })}
          />
          {textMotionActive(textTransitionFields.direction, current.preset) && (
            <SelectField
              className={selectClassName}
              label={translate('gallery.videoReview.annotationTextDirection')}
              disabled={disabled}
              value={current.direction}
              options={REVIEW_TEXT_DIRECTIONS.map((value) => ({
                value,
                label: translate(`gallery.videoReview.annotationTextDirection_${value}`),
              }))}
              onChange={(direction) => update({ direction })}
            />
          )}
          {textMotionActive(textTransitionFields.distance, current.preset) && (
            <NumericRow
              appearance="plain"
              label={translate('gallery.videoReview.annotationTextDistance')}
              disabled={disabled}
              value={current.distance * 100}
              min={textTransitionFields.distance.min * 100}
              max={textTransitionFields.distance.max * 100}
              step={textTransitionFields.distance.step * 100}
              unit="%"
              onPreviewValue={() => undefined}
              onCommitValue={(value) => update({ distance: value / 100 })}
            />
          )}
          {textMotionActive(textTransitionFields.stagger, current.preset) && (
            <NumericRow
              appearance="plain"
              label={translate('gallery.videoReview.annotationTextStagger')}
              disabled={disabled}
              value={current.stagger * 100}
              min={textTransitionFields.stagger.min * 100}
              max={textTransitionFields.stagger.max * 100}
              step={textTransitionFields.stagger.step * 100}
              unit="%"
              onPreviewValue={() => undefined}
              onCommitValue={(value) => update({ stagger: value / 100 })}
            />
          )}
        </div>
      )}
    </>
  );
}

function ReviewTextLoopFields({
  clip,
  disabled,
  change,
  Preview,
  dependentClassName,
  selectClassName,
  label,
}: PhaseFields & {
  label: string;
}) {
  const update = (patch: Partial<ReviewAnnotationTextClip['loop']>) =>
    change((item) => ({ ...item, loop: { ...item.loop, ...patch } }));
  return (
    <>
      {Preview ? (
        <PresetDrawerField
          label={label}
          disabled={disabled}
          value={clip.loop.preset}
          options={REVIEW_TEXT_LOOPS.map((value) => ({
            value,
            label: translate(`gallery.videoReview.annotationTextPreset_${value}`),
          }))}
          onChange={({ value: preset }) => update({ preset })}
          renderPreview={({ value: preset }, playing) => (
            <Preview phase="hold" preset={preset} playing={playing} />
          )}
        />
      ) : (
        <SelectField
          className={selectClassName}
          label={label}
          disabled={disabled}
          value={clip.loop.preset}
          options={REVIEW_TEXT_LOOPS.map((value) => ({
            value,
            label: translate(`gallery.videoReview.annotationTextPreset_${value}`),
          }))}
          onChange={(preset) => update({ preset })}
        />
      )}
      {textMotionActive(textLoopFields.period, clip.loop.preset) && (
        <div className={dependentClassName}>
          <NumericRow
            appearance="plain"
            label={translate('gallery.videoReview.annotationTextPeriod')}
            disabled={disabled}
            value={clip.loop.period}
            min={textLoopFields.period.min}
            max={textLoopFields.period.max}
            step={textLoopFields.period.step}
            precision={2}
            unit="s"
            onPreviewValue={() => undefined}
            onCommitValue={(period) => update({ period })}
          />
          <NumericRow
            appearance="plain"
            label={translate('gallery.videoReview.annotationTextAmount')}
            disabled={disabled}
            value={clip.loop.amount * 100}
            min={textLoopFields.amount.min * 100}
            max={textLoopFields.amount.max * 100}
            step={textLoopFields.amount.step * 100}
            unit="%"
            onPreviewValue={() => undefined}
            onCommitValue={(value) => update({ amount: value / 100 })}
          />
        </div>
      )}
    </>
  );
}
