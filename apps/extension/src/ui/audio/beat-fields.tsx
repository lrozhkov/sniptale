import { useState } from 'react';
import { EditorIconButton } from '@sniptale/ui/editor-chrome';
import { ChevronLeft, ChevronRight, Plus, Trash2 } from 'lucide-react';
import { MAX_BEAT_MARKERS, MAX_BEAT_SECONDS } from '../../features/video/audio/rhythm';
import { translate } from '../../platform/i18n';
import { DraftNumericRow } from '../compact-inspector-controls/numeric-preview';

export function BeatFields({
  markers = [],
  position,
  start,
  end,
  disabled,
  onChange,
}: {
  markers?: readonly number[] | undefined;
  position: number | undefined;
  start: number;
  end: number;
  disabled: boolean;
  onChange(markers: number[]): void;
}) {
  const [selected, select] = useState(0);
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
        <span className="mr-auto text-xs">{translate('gallery.videoReview.beats')}</span>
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
          onClick={() => {
            if (!canAdd || at === undefined) return;
            const next = [...markers, at].sort((a, b) => a - b);
            select(next.indexOf(at));
            onChange(next);
          }}
        >
          <Plus size={15} />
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
