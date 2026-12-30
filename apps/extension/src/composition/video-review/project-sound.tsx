import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AudioLines, AudioWaveform, RefreshCw, RotateCcw, Volume1, X } from 'lucide-react';
import type { ReviewMixMeasurement } from '../../features/video/audio/loudness';
import type { ReviewFragmentSelection } from '../../features/video/review/fragment';
import { translate, useAppLocale } from '../../platform/i18n';
import { StatusRow, ToggleField } from '../../ui/compact-inspector-controls';
import { InspectorParameterRow } from '../../ui/compact-inspector-controls/layout';
import { activeReviewPeakDips } from '../../workflows/video-review/mix-cache';
import { AudioComparisonTrigger } from './audio-comparison';
import { PeakEditor, peakTitle, type PeakActions, type PeakDraft } from './peak-editor';
import { peakChoices } from './peak-comparison';
import {
  MeterButton,
  CurrentLevel,
  MixPeakTime,
  formatMixNumber,
  type MeterActions,
} from './mix-meter';
import { formatPreciseTime } from '../library-preview/time-format';
import { ReviewButton, ReviewDetails } from './controls';
import { useMixMeasurement, useProjectSound, type MixSource } from './use-project-sound';

interface SoundActions extends MeterActions {
  peaks?: PeakActions;
  source: MixSource;
  enabled: boolean;
  pending: boolean;
  onEnabled(enabled: boolean): void;
}

type Scan = ReturnType<typeof useMixMeasurement>;
type Sound = SoundActions & { scan: Scan };
const SoundContext = createContext<Sound | null>(null);

/** Audition needs the output meter without subscribing to its high-frequency readings. */
export function useProjectMaster() {
  return useContext(SoundContext)?.master;
}

/** Keep the scan mounted when the user leaves settings. Only the meter subscribes to audio ticks. */
export function ReviewProjectSoundProvider({
  children,
  ...actions
}: SoundActions & { children: ReactNode }) {
  const scan = useProjectSound(actions.source, actions.enabled, actions.master);
  const focus = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (focus.current !== null) cancelAnimationFrame(focus.current);
    },
    []
  );
  const onOpen = (trigger: HTMLButtonElement) => {
    actions.onOpen(trigger);
    const dialog = trigger.closest('[role="dialog"], dialog') ?? trigger.ownerDocument;
    if (focus.current !== null) cancelAnimationFrame(focus.current);
    focus.current = requestAnimationFrame(() => {
      focus.current = null;
      const panel = dialog.querySelector<HTMLElement>(
        '[data-ui="gallery.videoReview.projectSound"]'
      );
      const details = panel?.closest('details');
      if (details && !details.open) details.open = true;
      panel?.focus({ preventScroll: true });
      panel?.scrollIntoView?.({ block: 'nearest' });
    });
  };
  return <SoundContext value={{ ...actions, onOpen, scan }}>{children}</SoundContext>;
}

/** Live peaks and temporary audition are independent of the full-output measurement. */
export function ReviewMixMeter() {
  const sound = useContext(SoundContext);
  return sound ? <MeterButton sound={sound} /> : null;
}

function resultStatus(result: ReviewMixMeasurement, enabled: boolean) {
  if (!enabled && result.overloadTime !== null) return translate('gallery.videoReview.mixOverload');
  if (!enabled && result.truePeak !== null && result.truePeak >= 0)
    return translate('gallery.videoReview.mixRisk');
  if (result.status === 'no-audio') return translate('gallery.videoReview.mixEmpty');
  if (result.status === 'silent') return translate('gallery.videoReview.mixSilent');
  if (result.status === 'too-short') return translate('gallery.videoReview.mixShort');
  if (enabled && result.limited) return translate('gallery.videoReview.mixLimited');
  const peak = enabled ? result.normalizedTruePeak : result.truePeak;
  if (peak !== null && peak > -1) return translate('gallery.videoReview.mixLowHeadroom');
  return loudnessStatus(enabled ? result.normalizedLoudness : result.loudness);
}

function loudnessStatus(loudness: number | null) {
  if (loudness === null) return translate('gallery.videoReview.mixNoReading');
  if (loudness < -18.5) return translate('gallery.videoReview.mixQuiet');
  if (loudness > -17.5) return translate('gallery.videoReview.mixLoud');
  return translate('gallery.videoReview.mixGood');
}

function status(scan: Scan, enabled: boolean) {
  if (scan.report) return resultStatus(scan.report, enabled);
  switch (scan.phase) {
    case 'running':
      return translate('gallery.videoReview.mixProgress').replace(
        '{percent}',
        String(scan.progress)
      );
    case 'cancelled':
      return translate('gallery.videoReview.mixCancelled');
    case 'failed':
      return translate('gallery.videoReview.mixFailed');
    case 'stale':
      return translate('gallery.videoReview.mixStale');
    case 'unavailable':
      return translate('gallery.videoReview.mixUnavailable');
    default:
      return translate('gallery.videoReview.mixNotMeasured');
  }
}

function ScanAction({
  scan,
  disabled,
  fragment = false,
}: {
  scan: Scan;
  disabled: boolean;
  fragment?: boolean;
}) {
  const running = scan.phase === 'running';
  const Icon = running ? X : scan.phase === 'failed' ? RefreshCw : AudioWaveform;
  const label = running
    ? translate('gallery.videoReview.mixCancel')
    : scan.phase === 'failed'
      ? translate('gallery.videoReview.retry')
      : fragment
        ? translate('gallery.videoReview.mixMeasureFragment')
        : translate('gallery.videoReview.mixMeasure');
  return (
    <ReviewButton
      label={label}
      className={fragment ? undefined : 'review-inspector-parameter-command'}
      disabled={!running && (disabled || scan.phase === 'unavailable')}
      onClick={running ? scan.cancel : scan.start}
    >
      <Icon size={16} aria-hidden="true" />
      <span>{label}</span>
    </ReviewButton>
  );
}

function Details({ report, enabled }: { report: ReviewMixMeasurement; enabled: boolean }) {
  function pair(before: number | null, after: number | null) {
    return enabled && before !== null && after !== null
      ? `${formatMixNumber(before)} → ${formatMixNumber(after)}`
      : formatMixNumber(before);
  }
  return (
    <ReviewDetails preferenceId="project-mix" label={translate('gallery.videoReview.mixDetails')}>
      <StatusRow
        label={translate('gallery.videoReview.mixLoudness')}
        value={
          <span className="tabular-nums">
            {pair(report.loudness, report.normalizedLoudness)} LUFS
          </span>
        }
      />
      <StatusRow
        label={translate('gallery.videoReview.mixTruePeak')}
        value={
          <span className="tabular-nums">
            {pair(report.truePeak, report.normalizedTruePeak)}{' '}
            {translate('gallery.videoReview.mixDbtp')}
          </span>
        }
      />
      <StatusRow
        label={translate('gallery.videoReview.mixGain')}
        value={
          <span className="tabular-nums">
            {formatMixNumber(enabled ? report.gainDb : 0, true)} {translate('common.units.db')}
          </span>
        }
      />
      <p className={hint}>{translate('gallery.videoReview.mixTarget')}</p>
    </ReviewDetails>
  );
}

function MeasuredPeaks({ sound, report }: { sound: Sound; report: ReviewMixMeasurement }) {
  const { enabled } = sound;
  const { document, snapshot } = sound.source.snapshot;
  // Only a full advanced publication closes gaps left by excluded scenes.
  const excluded =
    snapshot.workspace.advanced.ui.mode === 'advanced' && report.fragmentOffset === undefined
      ? document.sequence?.structure?.scenes.filter((scene) => scene.excluded)
      : undefined;
  return (
    <>
      {!enabled && report.overloadTime !== null && report.overloadTime !== report.peakTime && (
        <InspectorParameterRow label={translate('gallery.videoReview.mixFirstOverload')}>
          <MixPeakTime
            sound={sound}
            excluded={excluded}
            report={report}
            time={report.overloadTime}
          />
        </InspectorParameterRow>
      )}
      {report.peakTime !== null && (
        <InspectorParameterRow
          label={translate(
            enabled && report.limited
              ? 'gallery.videoReview.mixLimitingPeak'
              : 'gallery.videoReview.mixPeak'
          )}
        >
          <MixPeakTime sound={sound} excluded={excluded} report={report} time={report.peakTime} />
        </InspectorParameterRow>
      )}
    </>
  );
}

const hint = 'text-xs leading-4 text-[var(--sniptale-color-text-secondary)]';

/** Full-project inspection lives alongside the existing preview and canvas settings. */
export function ReviewProjectSound() {
  useAppLocale();
  const sound = useContext(SoundContext);
  return sound && <ProjectPanel sound={sound} />;
}

function ProjectPanel({ sound }: { sound: Sound }) {
  const { scan, enabled, source, peaks } = sound;
  const target = translate('gallery.videoReview.mixTarget');
  const report = scan.report;
  const running = scan.phase === 'running';
  const [draft, setDraft] = useState<PeakDraft>();
  const panel = useRef<HTMLDivElement>(null);
  const { document, snapshot } = source.snapshot;
  const ui = snapshot.workspace.advanced.ui;
  const applied = document.advancedContent.audio.peakReduction;
  const active = useMemo(() => activeReviewPeakDips(document, ui), [document, ui]);
  const limited = report && (report.limited || (report.truePeak ?? -1) >= 0);
  const choices =
    peaks && limited && !active && !report.peakOverflow
      ? peakChoices(source, report, peaks.duration)
      : [];
  const blocked = sound.disabled || sound.pending;
  const open =
    draft &&
    !blocked &&
    peaks &&
    !peaks.playing &&
    draft.enabled === enabled &&
    draft.source.cache === source.cache &&
    draft.report === report;
  useLayoutEffect(() => {
    if (!open && draft) setDraft(undefined);
  }, [open, draft]);
  return (
    <div
      ref={panel}
      data-ui="gallery.videoReview.projectSound"
      role="region"
      aria-label={translate('gallery.videoReview.mixProject')}
      tabIndex={-1}
      className="review-inspector-section-body min-w-0 text-[13px] leading-[18px]
        focus-visible:outline-offset-[-2px]"
    >
      <div title={target}>
        <ToggleField
          presentation="segments"
          allowSwitchFallback={false}
          label={translate('gallery.videoReview.mixAutomatic')}
          description={target}
          value={enabled}
          disabled={sound.disabled}
          onChange={sound.onEnabled}
        />
      </div>
      <CurrentLevel sound={sound} />
      <StatusRow
        label={translate('gallery.videoReview.mixWhole')}
        value={
          <span role="status" aria-live={running ? 'off' : 'polite'}>
            {status(scan, enabled)}
          </span>
        }
      />
      {!report && <ScanAction scan={scan} disabled={sound.disabled || sound.pending} />}
      {report && <MeasuredPeaks sound={sound} report={report} />}
      {peaks && applied && (
        <>
          <p className={hint}>
            {active
              ? translate('gallery.videoReview.peakApplied').replace(
                  '{count}',
                  String(applied.count)
                )
              : translate('gallery.videoReview.peakStale')}
          </p>
          <ReviewButton
            data-peak-action
            className="review-inspector-parameter-command"
            label={translate('gallery.videoReview.peakRemove')}
            disabled={blocked}
            onClick={() => peaks.change(undefined)}
          >
            <RotateCcw size={16} aria-hidden="true" />
            {translate('gallery.videoReview.peakRemove')}
          </ReviewButton>
        </>
      )}
      {peaks &&
        limited &&
        !active &&
        (choices.length ? (
          <AudioComparisonTrigger
            label={peakTitle(choices.length)}
            icon={<Volume1 size={16} aria-hidden="true" />}
            disabled={blocked}
            onOpen={() => {
              peaks.pause();
              setDraft({ choices, source, report, enabled });
            }}
          />
        ) : (
          <p className={hint}>
            {translate(
              report.peakOverflow
                ? 'gallery.videoReview.peakOverflow'
                : 'gallery.videoReview.peakManual'
            )}
          </p>
        ))}

      {enabled && running && (
        <p className={hint}>{translate('gallery.videoReview.mixPreviewPending')}</p>
      )}
      {enabled && (scan.phase === 'cancelled' || scan.phase === 'failed') && (
        <p className={hint}>{translate('gallery.videoReview.mixRecovery')}</p>
      )}
      {report && report.truePeak !== null && <Details report={report} enabled={enabled} />}
      {open && peaks && (
        <PeakEditor
          draft={draft}
          master={sound.master}
          close={() => setDraft(undefined)}
          change={peaks.change}
          restoreFocus={() =>
            panel.current?.querySelector<HTMLButtonElement>('.review-preset-trigger:enabled') ??
            panel.current?.querySelector<HTMLButtonElement>('[data-peak-action]:enabled') ??
            panel.current
          }
        />
      )}
    </div>
  );
}

function FragmentSummary({
  sound,
  selection,
  disabled,
  audioOnly,
}: {
  sound: Sound;
  selection: ReviewFragmentSelection;
  disabled: boolean;
  audioOnly: boolean;
}) {
  const scan = useMixMeasurement(sound.source, false, selection, audioOnly);
  const start = scan.report?.fragmentOffset ?? selection.result?.start ?? selection.start;
  const end = scan.report
    ? start + scan.report.mainDuration
    : (selection.result?.end ?? selection.end);
  return (
    <div className="flex flex-wrap items-center justify-between gap-1">
      <span>
        {translate('gallery.videoReview.mixFragment')} · {formatPreciseTime(start)}–
        {formatPreciseTime(end)} · {status(scan, sound.enabled)}
      </span>
      {scan.report ? (
        scan.report.status === 'measured' && (
          <span className="tabular-nums">
            {formatMixNumber(sound.enabled ? scan.report.normalizedLoudness : scan.report.loudness)}{' '}
            LUFS
          </span>
        )
      ) : (
        <ScanAction scan={scan} fragment disabled={disabled || sound.pending} />
      )}
    </div>
  );
}

/** Export links to the same settings. A transient selection can never change the master. */
export function ReviewMixExport({
  selection,
  disabled,
  audioOnly = false,
}: {
  selection?: ReviewFragmentSelection | undefined;
  disabled: boolean;
  audioOnly?: boolean;
}) {
  const sound = useContext(SoundContext);
  if (!sound) return null;
  return (
    <div
      className="min-w-0 text-xs"
      data-ui="gallery.videoReview.mixExport"
      data-inspector-layout="parameters"
    >
      <div className="flex flex-wrap items-center gap-2">
        <ReviewButton
          label={translate('gallery.videoReview.mixProject')}
          leadingIcon={AudioLines}
          disabled={disabled}
          onClick={(event) => sound.onOpen(event.currentTarget)}
        />
        <span className="text-[var(--sniptale-color-text-secondary)]">
          {status(sound.scan, sound.enabled)}
        </span>
      </div>
      {selection && (
        <FragmentSummary
          sound={sound}
          selection={selection}
          disabled={disabled}
          audioOnly={audioOnly}
        />
      )}
    </div>
  );
}
