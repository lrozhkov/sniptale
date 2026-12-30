import { EditorBackButton } from '@sniptale/ui/editor-chrome';
import { useId, useLayoutEffect, useRef } from 'react';
import { ReviewInteractionProperties, type ReviewInteractionEditor } from './interaction-editor';
import {
  reviewInformationSections,
  reviewInspectorActions,
  ReviewInspectorSections,
} from './inspector-sections';
import { ActionAudioFields } from '../../ui/action-audio/fields';
import { reviewActionAudioSection } from './action-audio-section';
import { reviewActionAudioTarget } from '../../features/video/review/action-audio';
import type {
  ReviewActionAudioSetting,
  ReviewActionAudioTarget,
  ReviewActionAudioPatch,
} from '../../features/video/review/advanced/action-audio';
import { isReviewKey } from '../../features/video/review/key-animation';
import {
  REVIEW_KEY_DEFAULT,
  type ReviewKeyAnimation,
  type ReviewKeyPatch,
} from '../../features/video/project/action-feedback/key-animation';
import { ReviewKeyFields } from './key-animation-fields';
import { KeyboardShortcutSampleContext } from '../../ui/keyboard-feedback/fields';
import { isReviewClick } from '../../features/video/review/click-animation';
import {
  REVIEW_CLICK_DEFAULT,
  type ReviewClickAnimation,
  type ReviewClickStyle,
} from '../../features/video/review/advanced/click-animation';
import { ReviewClickFields } from './click-animation-fields';
import { ReviewIntervalHintContext } from './interval-timing';
import { reviewTimeLabel, reviewEventLabel } from './controls';
import { Focus, Gauge, Scissors } from 'lucide-react';
import { translate } from '../../platform/i18n';
import type { ReviewTelemetryMarker } from '../../features/video/review/telemetry';
import type { planReviewActionEdits } from '../../features/video/review/action-edits';
import { ReviewButton, ReviewInterval, reviewTextButtonClassName } from './controls';

type Plan = ReturnType<typeof planReviewActionEdits>;
const reasonKeys = {
  loading: 'gallery.videoReview.actionIndexPending',
  overlap: 'gallery.videoReview.actionEditOverlap',
  range: 'gallery.videoReview.actionRangeUnavailable',
  removed: 'gallery.videoReview.actionCutOverlap',
  'focus-overlap': 'gallery.videoReview.actionFocusOverlap',
} as const;

function directSummary(details: Element | null | undefined): HTMLElement | null {
  if (!details) return null;
  for (const child of details.children) {
    if (child.tagName === 'SUMMARY' && child instanceof HTMLElement) return child;
  }
  return null;
}

function isFocusableElement(element: HTMLElement | null): element is HTMLElement {
  if (!element || !element.isConnected) return false;
  if (element.closest('[hidden],[inert],fieldset:disabled')) return false;
  if ('disabled' in element && (element as HTMLButtonElement | HTMLInputElement).disabled)
    return false;
  const closedDetails = element.closest('details:not([open])');
  if (
    closedDetails &&
    (element !== directSummary(closedDetails) ||
      closedDetails.parentElement?.closest('details:not([open])'))
  )
    return false;
  return true;
}

function focusCommittedKeyTarget(root: HTMLElement) {
  const combobox = root.querySelector<HTMLElement>(
    '[data-ui="gallery.videoReview.keyboardChord"] [role="combobox"]'
  );
  if (isFocusableElement(combobox)) {
    combobox.focus({ preventScroll: true });
    return;
  }
  const closedDisplaySummary = directSummary(
    root.querySelector('[data-section="display"]')?.closest('details:not([open])')
  );
  if (isFocusableElement(closedDisplaySummary)) {
    closedDisplaySummary.focus({ preventScroll: true });
    return;
  }
  const activeTab = root.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
  if (isFocusableElement(activeTab)) {
    activeTab.focus({ preventScroll: true });
    return;
  }
  const fallback = [
    ...root.querySelectorAll<HTMLElement>(
      'summary,button,input,select,textarea,[tabindex]:not([tabindex="-1"])'
    ),
  ].find(isFocusableElement);
  fallback?.focus({ preventScroll: true });
}

/** Recorded facts stay immutable; shortcuts create separately selected authored elements. */
export function ReviewActionProperties(props: {
  interactionEditor?: ReviewInteractionEditor | undefined;
  marker: ReviewTelemetryMarker | undefined;
  plan: Plan | null;
  busy: boolean;
  actionAudio?: readonly ReviewActionAudioSetting[] | undefined;
  onActionAudio?:
    | ((targets: readonly ReviewActionAudioTarget[], patch: ReviewActionAudioPatch | null) => void)
    | undefined;
  onAudition?: Parameters<typeof ActionAudioFields>[0]['onAudition'];
  onStopAudition?: (() => void) | undefined;
  keyAnimations?: readonly ReviewKeyAnimation[] | undefined;
  onKeyAnimation?: ((ids: readonly string[], patch: ReviewKeyPatch | null) => void) | undefined;
  animations?: readonly ReviewClickAnimation[] | undefined;
  onOpenHistory?: (() => void) | undefined;
  onClickAnimation?:
    | ((ids: readonly string[], patch: Partial<ReviewClickStyle> | null) => void)
    | undefined;
  onEdit(kind: 'cut' | 'speed'): void;
  onFocus(): void;
}) {
  const { marker, plan } = props;
  const pendingKey =
    !!marker &&
    marker.ref.kind === 'action' &&
    props.interactionEditor?.pendingKeyPress?.id === marker.ref.id;
  const markerId = marker?.ref.kind === 'action' ? marker.ref.id : null;
  const committedKeyId = marker && plan && !pendingKey && isReviewKey(marker) ? markerId : null;
  const keyFieldsRef = useRef<HTMLDivElement>(null);
  const pendingCommitFocusId = useRef<string | null>(null);
  useLayoutEffect(() => {
    const handoffId = pendingCommitFocusId.current;
    if (!handoffId) return;
    if (pendingKey && markerId === handoffId) return;
    pendingCommitFocusId.current = null;
    if (committedKeyId !== handoffId) return;
    const root = keyFieldsRef.current;
    if (!root) return;
    const active = root.ownerDocument.activeElement;
    if (
      active &&
      active !== root.ownerDocument.body &&
      active !== root.ownerDocument.documentElement &&
      !root.contains(active)
    )
      return;
    focusCommittedKeyTarget(root);
  }, [pendingKey, markerId, committedKeyId]);
  if (!marker || !plan) return null;
  const click = isReviewClick(marker);
  const information = <RecordedInformation marker={marker} />;
  const gestureFeedback =
    !!marker.gesture &&
    (marker.gesture.type !== 'click' || marker.gesture.completion !== 'released');
  const target = reviewActionAudioTarget(marker);
  const audioSections =
    target && props.onActionAudio
      ? [
          reviewActionAudioSection(
            <ActionAudioFields
              targets={[target]}
              settings={props.actionAudio ?? []}
              busy={props.busy || pendingKey}
              onChange={pendingKey ? () => {} : props.onActionAudio}
              onAudition={plan.removed || pendingKey ? undefined : props.onAudition}
              onStopAudition={props.onStopAudition}
            />
          ),
        ]
      : [];
  return (
    <div className="sniptale-parameter-stack" data-ui="gallery.videoReview.actionProperties">
      {props.onOpenHistory ? (
        <EditorBackButton
          className="mx-2"
          label={translate('gallery.videoReview.historyBack')}
          showLabel
          onBack={props.onOpenHistory}
        />
      ) : null}
      {props.interactionEditor ? (
        <ReviewInteractionProperties
          part="actions"
          editor={props.interactionEditor}
          marker={marker}
        />
      ) : null}
      {click && (marker.focusPoint || (gestureFeedback && marker.gesture?.path?.length)) ? (
        <ReviewClickFields
          content={
            props.interactionEditor ? (
              <ReviewInteractionProperties
                part="fields"
                editor={props.interactionEditor}
                marker={marker}
              />
            ) : null
          }
          gesture={gestureFeedback}
          extraSections={audioSections}
          information={information}
          values={[
            props.animations?.find((item) => item.id === marker.ref.id) ?? REVIEW_CLICK_DEFAULT,
          ]}
          onChange={(patch) => props.onClickAnimation?.([marker.ref.id], patch)}
        />
      ) : isReviewKey(marker) ? (
        <KeyboardShortcutSampleContext.Provider value={marker.target || undefined}>
          <ReviewKeyFields
            containerRef={keyFieldsRef}
            disabled={pendingKey}
            rememberSection={!pendingKey}
            sectionResetKey={pendingKey ? marker.ref.id : undefined}
            content={
              props.interactionEditor ? (
                <ReviewInteractionProperties
                  part="fields"
                  editor={props.interactionEditor}
                  marker={marker}
                  onKeyboardDraftCommitted={(id, ownedFocus) => {
                    pendingCommitFocusId.current = ownedFocus ? id : null;
                  }}
                />
              ) : null
            }
            extraSections={audioSections}
            information={information}
            values={[
              pendingKey
                ? { ...REVIEW_KEY_DEFAULT, enabled: false }
                : (props.keyAnimations?.find((item) => item.id === marker.ref.id) ??
                  REVIEW_KEY_DEFAULT),
            ]}
            onChange={(patch) => {
              if (!pendingKey) props.onKeyAnimation?.([marker.ref.id], patch);
            }}
          />
        </KeyboardShortcutSampleContext.Provider>
      ) : (
        <ReviewInspectorSections
          beforeContent={
            plan.removed || click ? (
              <>
                {plan.removed ? (
                  <p role="status" className="review-inspector-notice">
                    {translate('gallery.videoReview.actionRemoved')}
                  </p>
                ) : null}
                {click ? (
                  <p role="status" className="review-inspector-notice">
                    {translate('gallery.videoReview.clickNoPoint')}
                  </p>
                ) : null}
              </>
            ) : null
          }
          sections={[
            ...audioSections,
            ...reviewInformationSections(information),
            ...(!click && marker.end > marker.start && !plan.removed
              ? [
                  reviewInspectorActions(
                    <ReviewActionShortcuts
                      plan={plan}
                      busy={props.busy}
                      onEdit={props.onEdit}
                      onFocus={props.onFocus}
                    />
                  ),
                ]
              : []),
          ]}
        />
      )}
    </div>
  );
}

/** Only existing, display-authorized recorded metadata is exposed; no editable field chrome. */
function RecordedInformation({ marker }: { marker: ReviewTelemetryMarker }) {
  const recorded = marker.sequenceEvent;
  const timing = (start: number, end: number) =>
    isReviewClick(marker) || isReviewKey(marker) || end <= start
      ? reviewTimeLabel(start)
      : `${reviewTimeLabel(start)}–${reviewTimeLabel(end)}`;
  const facts = [
    {
      label: translate('gallery.videoReview.actionEventType'),
      value: reviewEventLabel(marker.eventType),
    },
    ...(isReviewClick(marker)
      ? [
          {
            label: translate('gallery.videoReview.targetType'),
            value: translate(
              `gallery.videoReview.target_${marker.targetSemantics?.kind ?? 'unknown'}`
            ),
          },
        ]
      : []),
    ...(marker.target
      ? [
          {
            label: translate(
              isReviewClick(marker)
                ? 'gallery.videoReview.clickTarget'
                : isReviewKey(marker)
                  ? 'gallery.videoReview.actionKey'
                  : 'gallery.videoReview.actionTarget'
            ),
            value: marker.target,
          },
        ]
      : []),
    {
      label: translate('gallery.videoReview.clickRecordedAt'),
      value: timing(recorded?.sourceStart ?? marker.start, recorded?.sourceEnd ?? marker.end),
    },
    ...(recorded
      ? [
          {
            label: translate('gallery.videoReview.actionResultAt'),
            value: recorded.excluded
              ? translate('gallery.videoReview.reportExcluded')
              : timing(marker.start, marker.end),
          },
        ]
      : []),
  ];
  return (
    <dl className="review-action-info">
      {facts.map(({ label, value }) => (
        <div key={label} className="review-action-info-row sniptale-parameter-columns">
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Interval editing stays separate from point-action presentation. */
function ReviewActionShortcuts(props: {
  plan: Plan;
  busy: boolean;
  onEdit(kind: 'cut' | 'speed'): void;
  onFocus(): void;
}) {
  const { plan } = props;
  const reasonId = useId();
  return (
    <div className="sniptale-parameter-stack">
      {plan.contextual ? (
        <ReviewIntervalHintContext value={null}>
          <p className="px-2 text-xs leading-4 text-[var(--sniptale-color-text-secondary)]">
            {translate('gallery.videoReview.actionContextInterval')}
          </p>
          <ReviewInterval start={plan.range.start} end={plan.range.end} />
        </ReviewIntervalHintContext>
      ) : null}
      {(
        [
          {
            kind: 'cut',
            label: 'gallery.videoReview.actionCut',
            icon: Scissors,
            ready: !!plan.cut,
            reason: plan.editReason,
            run: () => props.onEdit('cut'),
          },
          {
            kind: 'speed',
            label: 'gallery.videoReview.actionSpeed',
            icon: Gauge,
            ready: !!plan.speed,
            reason: plan.editReason,
            run: () => props.onEdit('speed'),
          },
          {
            kind: 'focus',
            label: 'gallery.videoReview.actionFocus',
            icon: Focus,
            ready: !!plan.focus,
            reason: plan.focusReason,
            run: props.onFocus,
          },
        ] as const
      ).map(({ kind, label, icon: Icon, ready, reason, run }, _, commands) => (
        <div key={kind}>
          <ReviewButton
            label={translate(label)}
            disabled={props.busy || !ready}
            aria-describedby={ready ? undefined : `${reasonId}-${reason}`}
            className={`${reviewTextButtonClassName} !w-full justify-start`}
            onClick={run}
          >
            <Icon size={15} aria-hidden="true" />
            <span>{translate(label)}</span>
          </ReviewButton>
          {commands.findLast((item) => !item.ready && item.reason === reason)?.kind === kind ? (
            <p
              id={`${reasonId}-${reason}`}
              className="px-2 text-xs leading-4 text-[var(--sniptale-color-text-secondary)]"
            >
              {translate(reasonKeys[reason])}
            </p>
          ) : null}
        </div>
      ))}
    </div>
  );
}
