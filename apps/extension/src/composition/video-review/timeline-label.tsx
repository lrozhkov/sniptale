import { Mic, Music, Trees, VolumeX, Zap } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

type LabelMode = 'full' | 'compact' | 'value' | 'ellipsis';

/** Whole-value fitting shared by source, focus, audio and action timeline objects. */
export function ReviewTimelineLabel(props: {
  icon: ReactNode;
  name?: string | undefined;
  value?: string | undefined;
}) {
  const root = useRef<HTMLSpanElement>(null);
  const icon = useRef<HTMLSpanElement>(null);
  const name = useRef<HTMLSpanElement>(null);
  const value = useRef<HTMLSpanElement>(null);
  const [mode, setMode] = useState<LabelMode>('full');
  useLayoutEffect(() => {
    const node = root.current;
    if (!node) return;
    const measure = () => {
      const available = node.clientWidth;
      if (available <= 0) return;
      const iconWidth = icon.current?.getBoundingClientRect().width ?? 0;
      const nameWidth = name.current?.getBoundingClientRect().width ?? 0;
      const valueWidth = value.current?.getBoundingClientRect().width ?? 0;
      const gap = Number.parseFloat(getComputedStyle(node).columnGap) || 0;
      const widths = [iconWidth, nameWidth, valueWidth].filter((width) => width > 0);
      const full =
        widths.reduce((sum, width) => sum + width, 0) + Math.max(0, widths.length - 1) * gap;
      const compact = iconWidth + valueWidth + (iconWidth && valueWidth ? gap : 0);
      setMode(
        full <= available
          ? 'full'
          : compact <= available
            ? 'compact'
            : valueWidth > 0 && valueWidth <= available
              ? 'value'
              : 'ellipsis'
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    // Observing each part also covers later font metric changes.
    const observer = new ResizeObserver(measure);
    for (const part of [node, icon.current, name.current, value.current])
      if (part) observer.observe(part);
    return () => observer.disconnect();
  }, [props.name, props.value]);
  const hidden = 'absolute invisible';
  return (
    <span
      ref={root}
      aria-hidden="true"
      data-ui="gallery.videoReview.timelineLabel"
      data-mode={mode}
      className="pointer-events-none relative flex h-full w-full min-w-0
        items-center justify-center gap-1 overflow-hidden
        text-[color:var(--review-item-foreground,var(--sniptale-color-text-secondary))]
        font-[number:var(--review-label-weight,400)]"
    >
      <span
        ref={icon}
        data-label-part="icon"
        className={`inline-flex w-max shrink-0 items-center gap-1
          ${mode === 'full' || mode === 'compact' ? '' : hidden}`}
      >
        {props.icon}
      </span>
      {props.name ? (
        <span
          ref={name}
          data-label-part="name"
          className={`w-max shrink-0 whitespace-nowrap ${mode === 'full' ? '' : hidden}`}
        >
          {props.name}
        </span>
      ) : null}
      {props.value ? (
        <span
          ref={value}
          data-label-part="value"
          className={`w-max shrink-0 whitespace-nowrap tabular-nums ${mode !== 'ellipsis' ? '' : hidden}`}
        >
          {props.value}
        </span>
      ) : null}
      {mode === 'ellipsis' ? <span className="shrink-0">…</span> : null}
    </span>
  );
}

/** Keep dotted titles and version numbers. Strip only a final media suffix. */
export function timelineMediaName(name: string) {
  return (
    name.replace(
      /\.(?:webm|mp4|mov|m4v|mkv|avi|ogv|mp3|wav|flac|aac|ogg|opus|m4a|weba|png|jpe?g|gif|webp|avif|bmp|svg)$/i,
      ''
    ) || name
  );
}

/** One non-interactive caption above the waveform for both clip owners. */
export function ReviewAudioCaption({
  label,
  lane,
  role,
  silent,
}: {
  label: string;
  lane: 'music' | 'voiceover';
  role?: 'music' | 'sfx' | 'ambience' | undefined;
  silent: boolean;
}) {
  const Icon = silent
    ? VolumeX
    : lane === 'voiceover'
      ? Mic
      : role === 'sfx'
        ? Zap
        : role === 'ambience'
          ? Trees
          : Music;
  return (
    <span
      aria-hidden="true"
      className={[
        'pointer-events-none absolute left-2.5 top-1/2 z-[1] flex h-[19px]',
        'max-w-[70%] -translate-y-1/2 items-center gap-1.5 rounded-[4px]',
        'bg-[var(--review-item-surface)] px-1.5 text-[11px] text-[color:var(--review-item-foreground)]',
        'font-[number:var(--review-label-weight,500)]',
        ...(silent
          ? [
              '@max-[114px]/audio:gap-1 @max-[86px]/audio:left-1/2',
              '@max-[86px]/audio:-translate-x-1/2 @max-[86px]/audio:px-1',
              '@max-[28px]/audio:hidden',
            ]
          : ['@max-[114px]/audio:hidden']),
      ].join(' ')}
    >
      <Icon aria-hidden size={14} className="shrink-0" />
      <span className={silent ? 'truncate @max-[86px]/audio:hidden' : 'truncate'}>
        {timelineMediaName(label)}
      </span>
    </span>
  );
}
