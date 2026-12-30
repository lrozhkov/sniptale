import { WorkspaceInspectorActionButton } from '../workspace-inspector-action';
import { useState, useRef, useEffect } from 'react';
import { EditorIconButton } from '@sniptale/ui/editor-chrome';
import { AudioLines, ChevronLeft, ChevronRight, Plus, Trash2 } from 'lucide-react';
import {
  applyBeatGrid,
  type BeatEstimate,
  MAX_BEAT_MARKERS,
  MAX_BEAT_SECONDS,
} from '../../features/video/audio/rhythm';
import { translate } from '../../platform/i18n';
import { DraftNumericRow } from '../compact-inspector-controls/numeric-preview';

export function BeatFields({
  selection,
  analyze,
  markers = [],
  position,
  start,
  end,
  disabled,
  onChange,
}: {
  selection?: readonly [number, (index: number) => void];
  analyze?: Analyzer | undefined;
  markers?: readonly number[] | undefined;
  position: number | undefined;
  start: number;
  end: number;
  disabled: boolean;
  onChange(markers: number[]): void;
}) {
  const localSelection = useState(0);
  const [selected, select] = selection ?? localSelection;
  const index = Math.max(0, Math.min(selected, markers.length - 1));
  const marker = markers[index];
  const lower = markers[index - 1],
    upper = markers[index + 1];
  const at = position === undefined ? undefined : Math.round(position * 1000) / 1000;
  const canAdd =
    at !== undefined &&
    at >= start &&
    at < end &&
    at <= MAX_BEAT_SECONDS &&
    markers.length < MAX_BEAT_MARKERS &&
    !markers.includes(at);
  const min = lower === undefined ? start : Math.max(start, lower + 0.001);
  const max = Math.min(MAX_BEAT_SECONDS, end - 0.001, upper === undefined ? end : upper - 0.001);
  return (
    <div data-ui="audio.beat-markers" className="min-w-0 space-y-1">
      <div className="flex items-center gap-1">
        {marker !== undefined && (
          <>
            <EditorIconButton
              variant="utility"
              disabled={disabled || lower === undefined}
              title={translate('gallery.videoReview.beatPrevious')}
              onClick={() => select(index - 1)}
            >
              <ChevronLeft size={15} />
            </EditorIconButton>
            <span className="text-xs tabular-nums">
              {index + 1}/{markers.length}
            </span>
            <EditorIconButton
              variant="utility"
              disabled={disabled || upper === undefined}
              title={translate('gallery.videoReview.beatNext')}
              onClick={() => select(index + 1)}
            >
              <ChevronRight size={15} />
            </EditorIconButton>
          </>
        )}
        <EditorIconButton
          variant="utility"
          disabled={disabled || !canAdd}
          title={translate('gallery.videoReview.beatAdd')}
          className={marker === undefined ? '!w-auto gap-1 px-2' : ''}
          onClick={() => {
            if (!canAdd || at === undefined) return;
            const next = [...markers, at].sort((a, b) => a - b);
            select(next.indexOf(at));
            onChange(next);
          }}
        >
          <Plus size={15} />
          {marker === undefined && <span>{translate('gallery.videoReview.beatAdd')}</span>}
        </EditorIconButton>
        {marker !== undefined && (
          <EditorIconButton
            variant="utility"
            danger
            disabled={disabled}
            title={translate('gallery.videoReview.beatRemove')}
            onClick={() => {
              onChange(markers.filter((_, i) => i !== index));
              select(Math.max(0, index - 1));
            }}
          >
            <Trash2 size={15} />
          </EditorIconButton>
        )}
      </div>
      {marker !== undefined && (
        <DraftNumericRow
          key={index}
          label={translate('gallery.videoReview.beatTime')}
          value={marker}
          min={Math.min(marker, min)}
          max={Math.max(marker, max)}
          precision={3}
          step={0.01}
          unit="s"
          disabled={disabled || min >= max}
          onChange={(time) => onChange(markers.map((m, i) => (i === index ? time : m)))}
        />
      )}
      {analyze && (
        <BeatAnalysis
          key={JSON.stringify([start, end, markers])}
          disabled={disabled}
          from={position !== undefined && position >= start && position < end ? position : start}
          end={end}
          markers={markers}
          analyze={analyze}
          apply={(times, first) => {
            select(
              Math.max(
                0,
                times.findIndex((t) => t >= first)
              )
            );
            onChange(times);
          }}
        />
      )}
      {position === undefined && (
        <p className="text-xs text-[var(--sniptale-color-text-muted)]">
          {translate('gallery.videoReview.beatOutside')}
        </p>
      )}
    </div>
  );
}

export function BeatTicks({ positions }: { positions: readonly number[] | undefined }) {
  if (!positions?.length) return null;
  return (
    <svg
      aria-hidden="true"
      data-ui="audio.beat-ticks"
      className="pointer-events-none absolute inset-0 h-full w-full"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
    >
      <path
        d={positions.map((x) => 'M' + (x * 100).toFixed(4) + ' 0V35').join('')}
        stroke="var(--sniptale-color-text-primary-strong)"
        strokeWidth="1.5"
        vectorEffect="non-scaling-stroke"
        fill="none"
      />
    </svg>
  );
}

type Analyzer = (
  start: number,
  end: number,
  signal: AbortSignal
) => Promise<{ start: number; end: number; estimate: BeatEstimate | null }>;
type Proposal = { start: number; end: number; estimate: BeatEstimate };

function BeatAnalysis({
  analyze,
  from,
  end,
  markers,
  apply,
  disabled,
}: {
  analyze: Analyzer;
  from: number;
  end: number;
  markers: readonly number[];
  apply: (times: number[], first: number) => void;
  disabled: boolean;
}) {
  const [state, set] = useState<'ready' | 'reading' | 'unsteady' | 'failed' | Proposal>('ready');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const cancel = () => {
    pending.current?.abort();
    pending.current = null;
    set('ready');
  };
  const read = async () => {
    if (disabled || pending.current) return;
    const owner = new AbortController();
    pending.current = owner;
    set('reading');
    try {
      const result = await analyze(from, end, owner.signal);
      if (!owner.signal.aborted)
        set(result.estimate ? { ...result, estimate: result.estimate } : 'unsteady');
    } catch {
      if (!owner.signal.aborted) set('failed');
    } finally {
      if (pending.current === owner) pending.current = null;
    }
  };
  if (typeof state === 'string')
    return (
      <>
        <WorkspaceInspectorActionButton
          disabled={disabled}
          onClick={state === 'reading' ? cancel : read}
        >
          <AudioLines size={15} />
          {translate(
            state === 'reading'
              ? 'gallery.videoReview.beatCancel'
              : 'gallery.videoReview.beatDetect'
          )}
        </WorkspaceInspectorActionButton>
        {(state === 'failed' || state === 'unsteady') && (
          <p role="status" className="text-xs">
            {translate(
              state === 'failed'
                ? 'gallery.videoReview.beatFailure'
                : 'gallery.videoReview.beatUnsteady'
            )}
          </p>
        )}
      </>
    );
  const { start, end: limit, estimate } = state;
  const { first, bpm, confidence } = estimate;
  const times = applyBeatGrid(markers, start, limit, first, bpm);
  const replacing = markers.some((t) => t >= start && t < limit);
  const update = (patch: Partial<BeatEstimate>) =>
    set({ ...state, estimate: { ...estimate, ...patch } });
  return (
    <div data-ui="audio.beat-proposal" className="space-y-1">
      <div role="status" className="flex items-center justify-between text-xs tabular-nums">
        <span>
          {translate('gallery.videoReview.intervalSeconds').replace(
            '{value}',
            start.toFixed(1) + '–' + limit.toFixed(1)
          )}
        </span>
        <span>
          {translate('gallery.videoReview.beatConfidence')} {Math.round(confidence * 100)}%
        </span>
      </div>
      <DraftNumericRow
        label={translate('gallery.videoReview.beatTempo')}
        value={bpm}
        step={1}
        precision={2}
        min={30}
        max={300}
        disabled={disabled}
        onChange={(bpm) => update({ bpm })}
      />
      <DraftNumericRow
        label={translate('gallery.videoReview.beatFirst')}
        value={first}
        unit="s"
        step={0.01}
        precision={3}
        min={start}
        max={limit - 0.001}
        disabled={disabled}
        onChange={(first) => update({ first })}
      />
      {!times && (
        <p role="alert" className="text-xs">
          {translate('gallery.videoReview.beatLimit')}
        </p>
      )}
      <div className="flex flex-wrap gap-1">
        <WorkspaceInspectorActionButton
          disabled={disabled || !times}
          onClick={() => {
            if (times) {
              apply(times, first);
              set('ready');
            }
          }}
        >
          {translate(
            replacing ? 'gallery.videoReview.beatReplace' : 'gallery.videoReview.beatApply'
          )}
        </WorkspaceInspectorActionButton>
        <WorkspaceInspectorActionButton onClick={cancel}>
          {translate('gallery.videoReview.beatDismiss')}
        </WorkspaceInspectorActionButton>
      </div>
    </div>
  );
}
