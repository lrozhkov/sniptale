import { BorderHoldFields, BorderRevealFields } from '../../ui/focus-appearance/border';
import { PreviewNumericRow } from '../../ui/compact-inspector-controls/numeric-preview';
import { translate } from '../../platform/i18n';
import type { QuickEditZoomRegion } from '../../features/video/review/advanced/types';
import type { QuickEditZoomRegionPatch } from '../../features/video/review/advanced/zoom';
import { ReviewDetails } from './controls';
import { ReviewInspectorColumn, ReviewInspectorColumns } from './inspector-sections';

export type BorderAnimationPhase = 'enter' | 'hold' | 'exit';

type BorderAnimationProps = {
  region: QuickEditZoomRegion;
  previewRegion?: QuickEditZoomRegion | undefined;
  phases?: readonly BorderAnimationPhase[] | undefined;
  standalone?: boolean | undefined;
  grouped?: boolean | undefined;
  onPreview?: ((patch: QuickEditZoomRegionPatch | null) => void) | undefined;
  onChange(patch: QuickEditZoomRegionPatch): void;
};
const PHASE_LABELS = {
  enter: 'gallery.videoReview.zoomTransitionIn',
  hold: 'gallery.videoReview.borderHold',
  exit: 'gallery.videoReview.zoomTransitionOut',
} as const;

/** Gallery retains coupled source durations while the fields share border appearance. */
export function ReviewBorderAnimation(props: BorderAnimationProps) {
  const border = props.region.border!;
  const phases = props.phases ?? (['enter', 'hold', 'exit'] as const);
  if (phases.length === 0) return null;
  const standalone = Boolean(props.standalone && !props.grouped);
  const animationLabel = standalone
    ? translate('videoEditor.sidebar.inspectorGroupAnimation')
    : null;
  const sections = phases.map((phase) => {
    const phaseLabel = translate(PHASE_LABELS[phase]);
    const disclosureLabel = animationLabel ? `${animationLabel} · ${phaseLabel}` : phaseLabel;
    return (
      <ReviewDetails
        key={phase}
        level={standalone ? 'section' : 'group'}
        preferenceId={`gallery.videoReview.border.${phase}`}
        label={disclosureLabel}
        initiallyOpen
      >
        <fieldset
          aria-label={phaseLabel}
          className="review-inspector-phase sniptale-parameter-stack m-0 min-w-0 border-0 p-0"
        >
          {phase === 'hold' ? (
            <BorderHoldFields
              border={border}
              onChange={(patch) =>
                props.onChange({
                  border: { ...border, ...patch, area: { ...border.area, ...patch.area } },
                })
              }
              onPreview={(patch) =>
                props.onPreview?.(
                  patch
                    ? {
                        border: {
                          ...border,
                          ...patch,
                          area: { ...border.area, ...patch.area },
                        },
                      }
                    : null
                )
              }
            />
          ) : (
            <ReviewBorderPhaseFields {...props} phase={phase} />
          )}
        </fieldset>
      </ReviewDetails>
    );
  });
  if (standalone || props.grouped || sections.length === 1) return <>{sections}</>;
  const boundary = Math.ceil(sections.length / 2);
  return (
    <ReviewInspectorColumns>
      <ReviewInspectorColumn>{sections.slice(0, boundary)}</ReviewInspectorColumn>
      <ReviewInspectorColumn>{sections.slice(boundary)}</ReviewInspectorColumn>
    </ReviewInspectorColumns>
  );
}

function ReviewBorderPhaseFields({
  region,
  previewRegion,
  phase,
  onChange,
  onPreview,
}: BorderAnimationProps & { phase: 'enter' | 'exit' }) {
  const border = region.border!;
  const interval = region.sourceAnchor ?? region;
  const clock = region[phase];
  const preview = previewRegion ?? region;
  const otherPhase = phase === 'enter' ? 'exit' : 'enter';
  const key = phase === 'enter' ? 'reveal' : 'exitReveal';
  const reveal = border[key];
  return (
    <>
      <BorderRevealFields
        phase={phase}
        value={reveal}
        enabled={clock.type !== 'none'}
        onChange={(value) =>
          onChange({
            [phase]: { ...clock, type: value === 'none' ? 'none' : 'ease-in-out' },
            border: { ...border, [key]: value === 'none' ? reveal : value },
          })
        }
      />
      {clock.type !== 'none' ? (
        <PreviewNumericRow
          label={translate('gallery.videoReview.zoomTransitionDuration')}
          min={0}
          max={Math.min(
            60,
            Math.max(0, interval.end - interval.start - preview[otherPhase].duration)
          )}
          unit="s"
          step={0.1}
          precision={2}
          enterBehavior="blur"
          scrubEnabled={false}
          stepperPlacement="sides"
          value={clock.duration}
          previewValue={previewRegion?.[phase].duration}
          onPreview={(duration) =>
            onPreview?.(duration === null ? null : { [phase]: { ...clock, duration } })
          }
          onChange={(duration) => onChange({ [phase]: { ...clock, duration } })}
        />
      ) : null}
    </>
  );
}
