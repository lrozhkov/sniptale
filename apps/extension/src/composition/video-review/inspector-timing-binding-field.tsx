import { ClipOwnerField } from './clip-owner-field';
import type { ComponentProps } from 'react';
import { useCommandPress } from '@sniptale/ui/control-language/press';
import { Link2, Unlink2, type LucideIcon } from 'lucide-react';
import { bindReviewGraphic } from '../../features/video/review/annotation-effects/shape';
import type { ReviewTimeSegment } from '../../features/video/review/time-segment';
import { translate } from '../../platform/i18n';
import { SegmentedRow } from '../../ui/compact-inspector-controls';

type ReviewTimingBinding = 'timeline' | 'recording';

/** Shared graphic-track timing binding field for shape and text annotation inspectors. */
export function ReviewGraphicBindingField<
  T extends Parameters<typeof bindReviewGraphic>[0] & {
    id: string;
    graphicTrack?: string | null | undefined;
  },
>({
  kind,
  clip,
  disabled,
  segments,
  change,
}: {
  kind: 'shape' | 'label';
  clip: T;
  disabled?: boolean | undefined;
  segments?: readonly ReviewTimeSegment[] | undefined;
  change(edit: (current: T) => T): void;
}) {
  return (
    <InspectorTimingBindingField
      kind={kind}
      itemId={clip.id}
      disabled={disabled || !segments?.length || clip.graphicTrack === null}
      value={clip.graphicTrack === null ? 'timeline' : clip.binding}
      onChange={(binding) =>
        change((current) => bindReviewGraphic(current, binding, segments ?? []))
      }
    />
  );
}

/** Adaptive timeline/recording ownership switch shared by Gallery inspectors. */
export function InspectorTimingBindingField(
  props: Pick<ComponentProps<typeof ClipOwnerField>, 'kind' | 'itemId'> & {
    value?: ReviewTimingBinding | undefined;
    disabled?: boolean | undefined;
    onChange(binding: ReviewTimingBinding): void;
  }
) {
  const fallback = <TimingChoice {...props} />;
  return props.kind && props.itemId ? (
    <ClipOwnerField
      kind={props.kind}
      itemId={props.itemId}
      disabled={props.disabled}
      fallback={fallback}
    />
  ) : (
    fallback
  );
}
function TimingChoice(props: ComponentProps<typeof InspectorTimingBindingField>) {
  const disabled = Boolean(props.disabled);
  const value: ReviewTimingBinding = props.value ?? 'recording';
  const label = translate('gallery.videoReview.audioBinding');
  return (
    <fieldset
      disabled={disabled}
      className={[
        'm-0 min-w-0 border-0 p-0 disabled:opacity-60',
        'disabled:[&_button.sniptale-inspector-select]:cursor-not-allowed',
        'disabled:[&_button.sniptale-inspector-select]:opacity-55',
      ].join(' ')}
    >
      <SegmentedRow<ReviewTimingBinding>
        columns={2}
        label={label}
        ariaLabel={label}
        value={value}
        options={[
          {
            value: 'timeline',
            label: translate('gallery.videoReview.bindTimeline'),
            disabled,
          },
          {
            value: 'recording',
            label: translate('gallery.videoReview.bindRecording'),
            disabled,
          },
        ]}
        onChange={(next) => {
          if (!disabled && next !== value) props.onChange(next);
        }}
      />
    </fieldset>
  );
}

export function ClipLinkState({ linked, group }: { linked: boolean; group: boolean }) {
  const Status = linked ? Link2 : Unlink2;
  const together = translate(
    group ? 'gallery.videoReview.followGroup' : 'gallery.videoReview.followClip'
  );
  const fixed = translate('gallery.videoReview.timingIndependent');
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs leading-5 ${
        linked
          ? 'font-medium text-[var(--sniptale-color-text-primary)]'
          : 'font-normal text-[var(--sniptale-color-text-secondary)]'
      }`}
    >
      <span className="grid text-right">
        <span className={`col-start-1 row-start-1 ${linked ? '' : 'invisible'}`}>{together}</span>
        <span className={`col-start-1 row-start-1 ${linked ? 'invisible' : ''}`}>{fixed}</span>
      </span>
      <Status
        size={15}
        aria-hidden
        className={
          linked
            ? 'shrink-0 text-[var(--sniptale-color-accent)]'
            : 'shrink-0 text-[var(--sniptale-color-text-secondary)]'
        }
      />
    </span>
  );
}

/** Keep the hit area and row order stable while the session commits a timing change. */
export function ClipLinkRow({
  icon: Icon,
  name,
  detail,
  group = false,
  linked,
  disabled,
  reason,
  onChange,
}: {
  icon: LucideIcon;
  name: string;
  detail: string;
  group?: boolean;
  linked: boolean;
  disabled: boolean;
  reason?: string | undefined;
  onChange(): void;
}) {
  const together = translate(
    group ? 'gallery.videoReview.followGroup' : 'gallery.videoReview.followClip'
  );
  const action = translate(
    linked
      ? 'gallery.videoReview.timingUnlink'
      : group
        ? 'gallery.videoReview.timingLinkGroup'
        : 'gallery.videoReview.timingLinkClip'
  );
  const blocked = disabled || !!reason;
  const nameToneClassName = blocked
    ? 'text-[color:color-mix(in_srgb,var(--sniptale-color-text-primary)_58%,var(--sniptale-color-surface-panel))]'
    : 'text-[var(--sniptale-color-text-primary)]';
  const press = useCommandPress({
    disabled: blocked,
    onClick: () => {
      if (!blocked) onChange();
    },
  });
  return (
    <button
      type="button"
      {...press.props}
      data-command-press=""
      data-pressing={press.pressed ? 'true' : undefined}
      aria-label={[name, detail, together, reason || action].join(' · ')}
      aria-pressed={linked}
      aria-disabled={blocked}
      title={[name, detail, reason || action].join(' · ')}
      className={[
        'grid min-h-11 w-full min-w-0 grid-cols-[16px_minmax(0,1fr)_auto] items-center gap-x-2',
        'rounded-[var(--sniptale-editor-radius,var(--sniptale-radius-sm))] px-2 py-1.5 text-left text-xs',
        'transition-colors duration-[var(--sniptale-duration-fast,120ms)] motion-reduce:transition-none',
        linked && !blocked
          ? 'bg-[color:color-mix(in_srgb,var(--sniptale-color-surface-panel)_66%,transparent)]'
          : 'bg-transparent',
        'aria-[disabled=false]:cursor-pointer',
        'aria-[disabled=false]:hover:bg-[var(--sniptale-color-surface-hover)]',
        'aria-disabled:cursor-default',
        'focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--sniptale-color-field-focus)]',
      ].join(' ')}
    >
      <Icon
        aria-hidden
        size={15}
        className={
          blocked
            ? 'text-[color:color-mix(in_srgb,var(--sniptale-color-text-secondary)_70%,transparent)]'
            : linked
              ? 'text-[var(--sniptale-color-text-primary)]'
              : 'text-[var(--sniptale-color-text-secondary)]'
        }
      />
      <span className="min-w-0">
        <span className={`block truncate text-[13px] leading-[18px] ${nameToneClassName}`}>
          {name}
        </span>
        <span
          className={[
            'block truncate text-[11px] leading-[15px]',
            'tabular-nums text-[var(--sniptale-color-text-secondary)]',
          ].join(' ')}
        >
          {detail}
        </span>
        {reason && (
          <span className="block text-[11px] leading-[15px] text-[var(--sniptale-color-text-secondary)]">
            {reason}
          </span>
        )}
      </span>
      <ClipLinkState linked={linked} group={group} />
    </button>
  );
}
