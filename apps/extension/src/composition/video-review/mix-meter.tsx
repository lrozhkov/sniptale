import { useSyncExternalStore } from 'react';
import { AudioLines, CircleAlert, LocateFixed, RotateCcw, Volume2, VolumeX } from 'lucide-react';
import { CANONICAL_AUDIO_RATE } from '../../features/video/audio/effects/source';
import type { ReviewMixMeasurement } from '../../features/video/audio/loudness';
import { formatNumber, getCurrentLocale, translate } from '../../platform/i18n';
import { InspectorParameterRow } from '../../ui/compact-inspector-controls/layout';
import type { ReviewMaster, ReviewMasterSnapshot } from '../../workflows/video-review/audio-master';
import { formatPreciseTime } from '../library-preview/time-format';
import { ReviewButton, reviewIconButtonClassName } from './controls';

export interface MeterActions {
  master: ReviewMaster;
  disabled: boolean;
  onOpen(trigger: HTMLButtonElement): void;
  onSeek(time: number): void;
  onBookend(edge: 'intro' | 'outro', target: 'fade' | 'join'): void;
}

function scale(value: number) {
  return Math.max(0, Math.min(1, 1 + (20 * Math.log10(Math.max(value, 0.0001))) / 48));
}

function Bars({ snapshot }: { snapshot: ReviewMasterSnapshot }) {
  const bar = (value: number, hold: number, key: number | string) => (
    <span key={key} className="review-mix-channel" data-folded={key === 'folded' || undefined}>
      <span
        className="review-mix-level"
        style={{ clipPath: `inset(0 ${(1 - scale(value)) * 100}% 0 0)` }}
      />
      {/* Adding a child at each peak invalidates :has() rules up to the editor root. */}
      <span
        className="review-mix-hold"
        style={{ left: `${scale(hold) * 100}%`, visibility: hold > 0 ? undefined : 'hidden' }}
      />
    </span>
  );
  return (
    <span aria-hidden="true" className="review-mix-channels">
      {snapshot.levels.map((value, i) => bar(value, snapshot.holds[i] ?? 0, i))}
      {bar(Math.max(0, ...snapshot.levels), Math.max(0, ...snapshot.holds), 'folded')}
    </span>
  );
}

function meterNotice(snapshot: ReviewMasterSnapshot) {
  if (snapshot.unavailable)
    return { hint: translate('gallery.videoReview.mixMeterMissing'), icon: <VolumeX size={16} /> };
  if (snapshot.audition)
    return { hint: translate('gallery.videoReview.mixAudition'), icon: <AudioLines size={16} /> };
  const overload = snapshot.overload;
  if (!overload) return null;
  const hint = [
    translate('gallery.videoReview.mixOverloadAt').replace(
      '{time}',
      formatPreciseTime(overload.time)
    ),
    snapshot.levels.length > 1 ? channelName(overload.channel) : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return { hint, icon: <CircleAlert size={16} className="text-[var(--sniptale-color-danger)]" /> };
}

export function MeterButton({ sound }: { sound: MeterActions }) {
  const { master } = sound;
  const snapshot = useSyncExternalStore(master.subscribe, master.getSnapshot);
  const name = translate('gallery.videoReview.mixProject');
  const overload = !snapshot.audition && snapshot.overload;
  const notice = meterNotice(snapshot);
  const hint = notice?.hint;
  return (
    <ReviewButton
      label={name}
      title={hint ? `${name} · ${hint}` : name}
      data-ui="gallery.videoReview.mixMeter"
      data-toolbar-priority="1"
      data-review-toolbar-button=""
      data-overload={overload ? 'true' : undefined}
      disabled={sound.disabled}
      onClick={(event) => sound.onOpen(event.currentTarget)}
    >
      <span className="review-mix-mini" aria-hidden="true">
        {notice?.icon ?? (
          <Volume2 className="shrink-0 [[data-caption-hidden]_&]:hidden" size={16} />
        )}
        <Bars snapshot={snapshot} />
      </span>
      <span className="sr-only" aria-live="polite">
        {hint}
      </span>
    </ReviewButton>
  );
}

export function formatMixNumber(value: number | null, signed = false) {
  return value === null
    ? '—'
    : formatNumber(
        value,
        {
          minimumFractionDigits: 1,
          maximumFractionDigits: 1,
          signDisplay: signed ? 'exceptZero' : 'auto',
        },
        getCurrentLocale()
      );
}

function channelName(index: number) {
  return translate('gallery.videoReview.mixChannel').replace('{number}', String(index + 1));
}

export function MixPeakTime({
  time,
  sound,
  report,
  channel,
  excluded,
}: {
  time: number;
  sound: MeterActions;
  report?: ReviewMixMeasurement;
  channel?: number | undefined;
  excluded?: readonly { start: number; end: number }[] | undefined;
}) {
  const offset = time - (report?.mainStart ?? 0);
  const frame = (value: number) => Math.round(value * CANONICAL_AUDIO_RATE);
  const slot =
    offset < 0 ? 'intro' : report && frame(offset) >= frame(report.mainDuration) ? 'outro' : null;
  const label = slot
    ? translate(
        slot === 'intro'
          ? 'gallery.videoReview.presentationIntro'
          : 'gallery.videoReview.presentationOutro'
      )
    : translate('gallery.videoReview.mixJump');
  const stamp = formatPreciseTime(time);
  function seek() {
    if (slot) return sound.onBookend(slot, 'fade');
    let position = offset;
    let earliest = 0;
    for (const gap of excluded ?? []) {
      if (frame(gap.start) > frame(position)) break;
      position += gap.end - gap.start;
      earliest = gap.end;
    }
    // Keep the lead-in on the same side of an excluded scene as the measured peak.
    sound.onSeek(Math.max(earliest, position - 0.6));
  }
  const name = [label, stamp, channel !== undefined && channelName(channel)]
    .filter(Boolean)
    .join(' · ');
  return (
    <ReviewButton
      className="ml-auto tabular-nums"
      label={name}
      title={name}
      disabled={sound.disabled}
      onClick={seek}
    >
      <LocateFixed size={16} aria-hidden="true" />
      {slot && `${label} · `}
      {stamp}
    </ReviewButton>
  );
}

export function CurrentLevel({ sound }: { sound: MeterActions }) {
  const { master } = sound;
  const current = useSyncExternalStore(master.subscribe, master.getSnapshot);
  const { peak, overload, audition } = current;
  return (
    <>
      <InspectorParameterRow
        label={translate(
          audition ? 'gallery.videoReview.mixAudition' : 'gallery.videoReview.mixNow'
        )}
      >
        <div className="flex items-center gap-2 min-w-0 w-full">
          <Bars snapshot={current} />
          <ReviewButton
            label={translate('gallery.videoReview.mixReset')}
            className={reviewIconButtonClassName}
            disabled={!peak || audition}
            onClick={master.reset}
          >
            <RotateCcw size={16} aria-hidden="true" />
          </ReviewButton>
        </div>
      </InspectorParameterRow>
      {current.unavailable && <p>{translate('gallery.videoReview.mixMeterMissing')}</p>}
      {!audition && overload && (
        <InspectorParameterRow label={translate('gallery.videoReview.mixOverload')}>
          <MixPeakTime
            time={overload.time}
            sound={sound}
            channel={current.levels.length > 1 ? overload.channel : undefined}
          />
        </InspectorParameterRow>
      )}
      {!audition && peak && peak.value > 0 && (
        <InspectorParameterRow label={translate('gallery.videoReview.mixPlaybackPeak')}>
          <div className="flex flex-wrap gap-1 items-center tabular-nums">
            <span>
              {formatMixNumber(20 * Math.log10(peak.value))}{' '}
              {translate('gallery.videoReview.mixDbfs')}
            </span>
            <MixPeakTime
              time={peak.time}
              sound={sound}
              channel={current.levels.length > 1 ? peak.channel : undefined}
            />
          </div>
        </InspectorParameterRow>
      )}
    </>
  );
}
