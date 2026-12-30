import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, Volume2 } from 'lucide-react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import type { ReviewMixMeasurement } from '../../features/video/audio/loudness';
import type { QuickEditAudioState } from '../../features/video/review/advanced/types';
import { translate } from '../../platform/i18n';
import { CheckboxField, StatusRow, ToggleField } from '../../ui/compact-inspector-controls';
import type { ReviewMaster } from '../../workflows/video-review/audio-master';
import { createReviewMixCache } from '../../workflows/video-review/mix-cache';
import { formatPreciseTime } from '../library-preview/time-format';
import { ReviewButton } from './controls';
import { AudioComparisonDrawer, AudioComparisonPlayer } from './audio-comparison';
import { formatMixNumber } from './mix-meter';
import { peakAudition, peakTrial, readPeakSample, type PeakChoice } from './peak-comparison';
import { startComparison } from './speech-comparison';
import { useMixMeasurement, type MixSource } from './use-project-sound';

export interface PeakActions {
  duration: number;
  pause(): void;
  playing: boolean;
  change(reduction: QuickEditAudioState['peakReduction']): void;
}

export interface PeakDraft {
  choices: PeakChoice[];
  source: MixSource;
  report: ReviewMixMeasurement;
  enabled: boolean;
}

export function peakTitle(count: number) {
  return count === 1
    ? translate('gallery.videoReview.peakReduce')
    : translate('gallery.videoReview.peakReduceMany').replace('{count}', String(count));
}

function depth(choice: PeakChoice) {
  return formatMixNumber(-choice.db) + ' ' + translate('common.units.db');
}

type Variant = 'before' | 'after';

function Sample({
  draft,
  choice,
  reduction,
  result,
  master,
  included,
}: {
  draft: PeakDraft;
  choice: PeakChoice;
  reduction: NonNullable<QuickEditAudioState['peakReduction']>;
  result: ReviewMixMeasurement | undefined;
  master: ReviewMaster;
  included: boolean;
}) {
  const [sample, setSample] = useState<Awaited<ReturnType<typeof readPeakSample>>>();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const [normalized, setNormalized] = useState(false);
  const [variant, setVariant] = useState<Variant>('after');
  const current = useRef<ReturnType<typeof startComparison> | undefined>(undefined);
  const [playing, setPlaying] = useState(false);
  useLayoutEffect(() => {
    const job = new AbortController();
    setFailed(false);
    setSample(undefined);
    void readPeakSample(draft.source, choice, job.signal).then(
      (data) => {
        if (!job.signal.aborted) setSample(data);
      },
      () => {
        if (!job.signal.aborted) setFailed(true);
      }
    );
    return () => job.abort();
  }, [choice, draft, attempt]);
  function stop() {
    current.current?.stop();
    current.current = undefined;
    setPlaying(false);
  }
  useLayoutEffect(() => {
    setPlaying(false);
    return () => {
      current.current?.stop();
      current.current = undefined;
    };
  }, [choice, reduction, normalized, master]);
  function play(side: Variant) {
    if (!sample || (normalized && !result)) return;
    stop();
    try {
      const pair = peakAudition(
        sample,
        reduction.dips,
        normalized ? draft.report.gainDb : 0,
        normalized ? result!.gainDb : 0
      );
      const player = startComparison(pair, side, stop, master);
      current.current = player;
      setPlaying(true);
      void player.start().catch(() => {
        if (player !== current.current) return;
        stop();
        setFailed(true);
      });
    } catch {
      setFailed(true);
    }
  }
  return (
    <>
      <AudioComparisonPlayer<Variant>
        label={translate('gallery.videoReview.peakPlay')}
        playing={playing}
        disabled={!sample || failed || (normalized && !result)}
        play={() => (playing ? stop() : play(variant))}
        variant={variant}
        select={(next) => {
          setVariant(next);
          if (playing && next !== variant) play(next);
        }}
        options={[
          { value: 'before', label: translate('gallery.videoReview.enhanceSpeechBefore') },
          { value: 'after', label: translate('gallery.videoReview.enhanceSpeechAfter') },
        ]}
      />
      {!included && <p className={hint}>{translate('gallery.videoReview.peakSkipped')}</p>}
      {draft.enabled && (
        <ToggleField
          presentation="segments"
          allowSwitchFallback={false}
          label={translate('gallery.videoReview.peakResult')}
          value={normalized}
          onChange={setNormalized}
        />
      )}
      {failed ? (
        <div role="status" className={hint}>
          {translate('gallery.videoReview.peakSampleFailed')}
          <ReviewButton
            leadingIcon={RefreshCw}
            label={translate('gallery.videoReview.enhanceSpeechRetry')}
            onClick={() => retry(attempt + 1)}
          />
        </div>
      ) : (
        !sample && <p className={hint}>{translate('gallery.videoReview.enhanceSpeechPreparing')}</p>
      )}
    </>
  );
}

function Result({ draft, result }: { draft: PeakDraft; result: ReviewMixMeasurement }) {
  const { report, enabled } = draft;
  const loudness = enabled && result.normalizedLoudness !== null;
  const before = loudness ? report.normalizedLoudness : report.truePeak;
  const after = loudness ? result.normalizedLoudness : result.truePeak;
  const good = loudness && after !== null && Math.abs(after + 18) <= 0.5;
  const message = good
    ? translate('gallery.videoReview.mixGood')
    : enabled && result.limited
      ? translate('gallery.videoReview.peakLimit')
      : !enabled && (result.truePeak ?? -1) >= 0
        ? translate('gallery.videoReview.peakRemaining')
        : null;
  return (
    <div role="status" className="border-t border-[var(--sniptale-color-border-soft)] pt-1">
      <StatusRow
        label={translate(
          loudness ? 'gallery.videoReview.mixLoudness' : 'gallery.videoReview.mixTruePeak'
        )}
        value={
          <span className="tabular-nums">
            {formatMixNumber(before)} → {formatMixNumber(after)}{' '}
            {loudness ? 'LUFS' : translate('gallery.videoReview.mixDbtp')}
          </span>
        }
      />
      {message && <p className={hint}>{message}</p>}
    </div>
  );
}

const hint = 'text-xs leading-4 text-[var(--sniptale-color-text-secondary)]';

function PeakList({
  choices,
  selected,
  choice,
  focus,
  select,
}: {
  choices: PeakChoice[];
  selected: PeakChoice[];
  choice: PeakChoice;
  focus(item: PeakChoice): void;
  select(items: PeakChoice[]): void;
}) {
  const list = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    const current = list.current?.querySelector<HTMLElement>('[aria-pressed=true]');
    if (list.current && current)
      list.current.scrollTop = Math.max(
        0,
        current.offsetTop - list.current.clientHeight + current.clientHeight
      );
  }, []);
  return (
    <div className="min-w-0">
      <div className="flex items-center justify-between gap-2 pr-2">
        <label className="flex min-h-8 items-center gap-2">
          <CheckboxField
            standalone
            className="review-history-checkbox"
            label={translate('gallery.videoReview.peakAll')}
            value={selected.length === choices.length}
            indeterminate={!!selected.length && selected.length < choices.length}
            onChange={(checked) => select(checked ? choices : [])}
          />
          {translate('gallery.videoReview.peakAll')}
        </label>
        <span
          className="text-xs tabular-nums text-[var(--sniptale-color-text-secondary)]"
          role="status"
        >
          {translate('gallery.videoReview.peakSelected')
            .replace('{count}', String(selected.length))
            .replace('{total}', String(choices.length))}
        </span>
      </div>
      <ul ref={list} className="relative m-0 max-h-32 list-none overflow-y-auto p-0">
        {choices.map((item) => {
          const time = formatPreciseTime(item.time);
          const active = choice === item;
          const included = selected.includes(item);
          const label = translate('gallery.videoReview.peakFocus').replace('{time}', time);
          const amount = included ? depth(item) : undefined;
          const description = amount ?? translate('gallery.videoReview.peakSkipped');
          return (
            <li className="flex items-center gap-2" key={time}>
              <CheckboxField
                standalone
                className="review-history-checkbox"
                label={translate('gallery.videoReview.peakChoose').replace('{time}', time)}
                value={included}
                onChange={(checked) =>
                  select(choices.filter((c) => (c === item ? checked : selected.includes(c))))
                }
              />
              <ProductActionButton
                tone={active ? 'toggle' : 'secondary'}
                active={active}
                compact
                className="min-w-0 flex-1 [&>.sniptale-command-content]:w-full"
                aria-pressed={active}
                aria-label={label}
                aria-description={description}
                title={`${label} · ${description}`}
                onClick={() => focus(item)}
              >
                <span className="flex w-full min-w-0 items-center gap-2 tabular-nums">
                  {time}
                  {active && <Volume2 size={16} aria-hidden="true" />}
                  <span className="ml-auto text-[var(--sniptale-color-text-secondary)]">
                    {amount ?? '—'}
                  </span>
                </span>
              </ProductActionButton>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** A local scan can populate the project cache only after the user accepts this exact selection. */
export function PeakEditor({
  draft,
  close,
  restoreFocus,
  change,
  master,
}: {
  draft: PeakDraft;
  close(): void;
  restoreFocus(): HTMLElement | null;
  change: PeakActions['change'];
  master: ReviewMaster;
}) {
  const { choices, source } = draft;
  const [choice, focus] = useState(
    () =>
      choices.find((item) => item.time === draft.report.peakTime) ??
      choices.reduce((best, item) => (item.db > best.db ? item : best))
  );
  const [selected, select] = useState(choices);
  const [cache] = useState(createReviewMixCache);
  const document = useMemo(() => peakTrial(source, selected), [source, selected]);
  const reduction = document.advancedContent.audio.peakReduction;
  const scan = useMixMeasurement(
    {
      ...source,
      cache,
      index: selected.length ? source.index : null,
      snapshot: { ...source.snapshot, document },
    },
    true
  );
  const { report, key, phase } = scan;
  const worse =
    report &&
    report.truePeak !== null &&
    report.truePeak >= 0 &&
    report.truePeak > (draft.report.truePeak ?? -Infinity);
  const canApply = selected.length > 0 && key && report && report.truePeak !== null && !worse;
  function apply() {
    if (!canApply || !report || !key) return;
    source.cache.set(key, report);
    close();
    change(reduction);
  }
  return (
    <AudioComparisonDrawer
      title={peakTitle(choices.length)}
      parentTitle={translate('gallery.videoReview.mixSound')}
      dataUi="gallery.videoReview.peakEditor"
      restoreFocus={restoreFocus}
      cancel={close}
      apply={apply}
      disabled={!canApply}
    >
      {choices.length === 1 && (
        <StatusRow
          label={translate('gallery.videoReview.mixPeak')}
          value={
            <span className="tabular-nums">
              {formatPreciseTime(choice.time)} · {depth(choice)}
            </span>
          }
        />
      )}
      <p className={hint}>{translate('gallery.videoReview.peakEffect')}</p>
      {choices.length > 1 && (
        <PeakList
          choices={choices}
          selected={selected}
          choice={choice}
          focus={focus}
          select={select}
        />
      )}
      <Sample
        draft={draft}
        choice={choice}
        reduction={reduction}
        result={report}
        master={master}
        included={selected.includes(choice)}
      />
      {phase === 'failed' || (report && report.truePeak === null) ? (
        <div role="status">
          {translate('gallery.videoReview.mixFailed')}
          <ReviewButton
            leadingIcon={RefreshCw}
            label={translate('gallery.videoReview.retry')}
            onClick={scan.start}
          />
        </div>
      ) : worse ? (
        <p role="status" className={hint}>
          {translate('gallery.videoReview.enhanceSpeechPeak')}
        </p>
      ) : report ? (
        <Result draft={draft} result={report} />
      ) : (
        phase === 'running' && (
          <p className={hint}>
            {translate('gallery.videoReview.mixProgress').replace(
              '{percent}',
              String(scan.progress)
            )}
          </p>
        )
      )}
    </AudioComparisonDrawer>
  );
}
