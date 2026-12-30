import { useEffect, useState, type ReactNode } from 'react';
import { Minus } from 'lucide-react';
import { useGlTransitionCatalog } from '../gl-transition-presets/catalog';
import { useInspectorDisclosure } from '../inspector-disclosures/state';
import { formatPreciseTime } from '../library-preview/time-format';
import {
  GL_TRANSITIONS,
  type GlTransitionSelection,
} from '../../features/video/project/transition/gl-catalog';
import {
  MAX_QUICK_EDIT_SOURCE_STYLE_TRANSITION_DURATION,
  type QuickEditSourceStyleTransitionEdge,
} from '../../features/video/review/advanced/source-style-transitions';
import type { QuickEditSourceStyleTransition } from '../../features/video/review/advanced/types';
import { translate } from '../../platform/i18n';
import { ColorField, NumericRow } from '../../ui/compact-inspector-controls';
import { InspectorDisclosureView } from '../../ui/compact-inspector-controls/disclosure';
import {
  glTransitionChoiceValue,
  resolveGlTransitionChoice,
  sceneJoinTransitionChoices,
} from '../../ui/gl-transition-choices';
import { GlTransitionFields } from '../../ui/gl-transition-fields';
import { ReviewButton, reviewIconButtonClassName, reviewSelectFieldClassName } from './controls';
import { ReviewPresetField } from './preset-drawer';
import {
  ReviewMediaPresetPreview,
  resolveGlTransitionPreviewSample,
} from '../../ui/preset-drawer/media-preview';

const DEFAULT_STYLE_TRANSITION_DURATION = 0.5;
const MIN_STYLE_TRANSITION_DURATION = 0.05;

type TransitionEffectChoice =
  | { type: 'dissolve' | 'fade-black'; color?: string }
  | {
      type: 'gl';
      selection: GlTransitionSelection;
      easing: 'LINEAR' | 'EASE_IN_OUT';
      color?: never;
    };

const transitionGroups = [
  ['Blend', 'dissolve fade blend crossfade grayscale'],
  ['Wipe', 'wipe reveal iris shape radial clock'],
  ['Motion', 'directional slide push zoom rotate camera swipe'],
  ['Depth', '3d perspective cube fold flip page reflection'],
  ['Light', 'light glow bloom lens flash fire burn bokeh'],
  ['Distort', 'distort warp glitch pixelate noise displace'],
] as const;

const transitionDescriptors = Object.freeze(
  Object.fromEntries(GL_TRANSITIONS.map((entry) => [entry.name, entry]))
);

/** Shared preset drawer metadata (preview sample, groups, search keywords) for Cut and Style transitions. */
function transitionPresetDetails(value: string, transitionName?: string) {
  const lookup = transitionName ?? value;
  const descriptor = Object.hasOwn(transitionDescriptors, lookup)
    ? transitionDescriptors[lookup]
    : undefined;
  const sample =
    value === 'dissolve'
      ? 'Dissolve'
      : value === 'fade-black'
        ? 'FadeThroughBlack'
        : resolveGlTransitionPreviewSample(descriptor?.name);
  const tags = descriptor?.tags ?? (sample ? ['fade'] : []);
  return {
    sample,
    categories: transitionGroups
      .filter(([, keywords]) => keywords.split(' ').some((tag) => tags.includes(tag)))
      .map(([group]) => translate(`gallery.videoReview.presetDrawerGroup${group}`)),
    keywords: [value, lookup, ...tags, ...Object.keys(descriptor?.params ?? {})].join(' '),
  };
}

/** Shared transition preset chooser using the canonical Cut/Join GL catalogue and live hover previews. */
export function ReviewTransitionPresetField(props: {
  label: string;
  value: TransitionEffectChoice | null;
  allowNone?: boolean | undefined;
  disabled?: boolean | undefined;
  onChange(next: TransitionEffectChoice | null): void;
}) {
  const glCatalog = useGlTransitionCatalog();
  const allowNone = props.allowNone ?? true;
  const current = props.value;
  const field = (
    <ReviewPresetField
      label={props.label}
      emptyValue="none"
      emptyLabel={translate('gallery.videoReview.presetDrawerChoose')}
      value={
        current?.type === 'gl'
          ? glTransitionChoiceValue(glCatalog, current.selection)
          : (current?.type ?? 'none')
      }
      options={sceneJoinTransitionChoices(
        glCatalog,
        current?.type === 'gl' ? current.selection : undefined
      )
        .filter(({ value }) => allowNone || value !== 'none')
        .map((option) => ({
          ...option,
          ...transitionPresetDetails(
            option.value,
            resolveGlTransitionChoice(glCatalog, option.value)?.name
          ),
        }))}
      disabled={props.disabled}
      renderPreview={({ sample }, playing) => (
        <ReviewMediaPresetPreview sample={sample} playing={playing} />
      )}
      onChange={({ value: type }) => {
        if (type === 'none') {
          props.onChange(null);
          return;
        }
        if (type === 'dissolve' || type === 'fade-black') {
          props.onChange({
            type,
            ...(current?.color ? { color: current.color } : {}),
          });
          return;
        }
        const selection = resolveGlTransitionChoice(glCatalog, type);
        if (selection) {
          props.onChange({
            type: 'gl',
            selection,
            easing: current?.type === 'gl' ? current.easing : 'LINEAR',
          });
        }
      }}
    />
  );
  if (!allowNone) return field;
  const clearLabel = translate('videoEditor.sidebar.transitionNone');
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <div className="min-w-0 flex-1">{field}</div>
      {current && (
        <ReviewButton
          label={clearLabel}
          title={clearLabel}
          className={[
            reviewIconButtonClassName,
            'shrink-0 !px-[0px] enabled:hover:!bg-[var(--sniptale-color-surface-hover)]',
          ].join(' ')}
          disabled={props.disabled}
          onClick={() => props.onChange(null)}
        >
          <Minus size={16} aria-hidden />
        </ReviewButton>
      )}
    </div>
  );
}

/** Shared fade-color and GL shader parameter fields for an active Cut or Style transition. */
export function ReviewTransitionEffectParameters(props: {
  value: TransitionEffectChoice;
  disabled?: boolean | undefined;
  timing?: ReactNode;
  onChange(next: TransitionEffectChoice): void;
}) {
  const { value, disabled, timing, onChange } = props;
  return (
    <>
      {value.type === 'fade-black' ? (
        <ColorField
          className={reviewSelectFieldClassName}
          label={translate('gallery.videoReview.cutTransitionColor')}
          title={translate('gallery.videoReview.cutTransitionColor')}
          value={value.color ?? '#000000'}
          allowAlpha={false}
          allowTransparent={false}
          disabled={Boolean(disabled)}
          onChange={(color) => onChange({ ...value, color })}
        />
      ) : null}
      {timing}
      {value.type === 'gl' ? (
        <GlTransitionFields
          selection={value.selection}
          easing={value.easing}
          disabled={disabled}
          onChangeSelection={(selection) => onChange({ ...value, selection })}
          onChangeEasing={(easing) => onChange({ ...value, easing })}
        />
      ) : null}
    </>
  );
}

function buildSourceStyleTransition(
  choice: TransitionEffectChoice,
  duration: number
): QuickEditSourceStyleTransition {
  if (choice.type === 'gl') {
    return {
      type: 'gl',
      duration,
      selection: choice.selection,
      easing: choice.easing,
    };
  }
  return {
    type: choice.type,
    duration,
    ...(choice.color ? { color: choice.color } : {}),
  };
}

function hasValidStyleTransitionDuration(
  value: QuickEditSourceStyleTransition | undefined
): value is QuickEditSourceStyleTransition {
  return (
    value !== undefined &&
    Number.isFinite(value.duration) &&
    value.duration > 0 &&
    value.duration <= MAX_QUICK_EDIT_SOURCE_STYLE_TRANSITION_DURATION
  );
}

/** Independent Entry or Exit transition controls for a selected Gallery Style interval. */
export function ReviewSourceStyleTransitionEdge(props: {
  edge: QuickEditSourceStyleTransitionEdge;
  value: QuickEditSourceStyleTransition | undefined;
  disabled?: boolean | undefined;
  onChange(value: QuickEditSourceStyleTransition | null): void;
}) {
  const { edge, value, onChange } = props;
  const disabled = Boolean(props.disabled);
  const [open, setOpen] = useInspectorDisclosure(`sourceStyle.${edge}`, true);
  const validDuration = hasValidStyleTransitionDuration(value);
  const [durationDraft, setDurationDraft] = useState(
    validDuration ? value.duration : DEFAULT_STYLE_TRANSITION_DURATION
  );
  useEffect(() => {
    setDurationDraft(
      hasValidStyleTransitionDuration(value) ? value.duration : DEFAULT_STYLE_TRANSITION_DURATION
    );
  }, [value]);

  const heading = translate(
    edge === 'enter'
      ? 'gallery.videoReview.styleTransitionEnter'
      : 'gallery.videoReview.styleTransitionExit'
  );

  return (
    <section aria-label={heading}>
      <InspectorDisclosureView
        dataUi="gallery.videoReview.disclosure"
        label={heading}
        summary={!open && validDuration ? formatPreciseTime(value.duration) : undefined}
        open={open}
        onOpenChange={setOpen}
        bodyClassName="review-inspector-section-body"
      >
        <fieldset
          disabled={disabled}
          className="min-w-0 sniptale-parameter-stack"
          data-ui={`gallery.videoReview.styleTransition.${edge}`}
        >
          <ReviewTransitionPresetField
            label={heading}
            value={value ?? null}
            allowNone
            disabled={disabled}
            onChange={(choice) => {
              if (disabled) return;
              if (!choice) {
                onChange(null);
                return;
              }
              const duration = validDuration ? value.duration : DEFAULT_STYLE_TRANSITION_DURATION;
              onChange(buildSourceStyleTransition(choice, duration));
            }}
          />
          {validDuration ? (
            <ReviewTransitionEffectParameters
              value={value}
              disabled={disabled}
              onChange={(choice) => {
                if (!disabled) onChange(buildSourceStyleTransition(choice, value.duration));
              }}
              timing={
                <NumericRow
                  appearance="plain"
                  className="w-full"
                  enterBehavior="blur"
                  stepperPlacement="sides"
                  label={translate('gallery.videoReview.zoomTransitionDuration')}
                  value={durationDraft}
                  min={MIN_STYLE_TRANSITION_DURATION}
                  max={MAX_QUICK_EDIT_SOURCE_STYLE_TRANSITION_DURATION}
                  unit="s"
                  step={0.05}
                  precision={3}
                  disabled={disabled}
                  onPreviewValue={(next) => setDurationDraft(next)}
                  onCommitValue={(next) => {
                    if (
                      !disabled &&
                      Number.isFinite(next) &&
                      next > 0 &&
                      next <= MAX_QUICK_EDIT_SOURCE_STYLE_TRANSITION_DURATION
                    ) {
                      setDurationDraft(next);
                      onChange({ ...value, duration: next });
                    } else {
                      setDurationDraft(value.duration);
                    }
                  }}
                />
              }
            />
          ) : null}
        </fieldset>
      </InspectorDisclosureView>
    </section>
  );
}
