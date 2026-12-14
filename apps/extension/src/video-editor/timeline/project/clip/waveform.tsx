import { useMemo } from 'react';
import type { AudioClipWaveformProps } from '../types';
import { buildAudioClipWaveformPath } from '../canvas/render-data';

function buildEnvelopePath(startValue: number, endValue: number) {
  const startY = 88 - startValue * 38;
  const endY = 88 - endValue * 38;
  return `M 0 ${startY} L 100 ${endY}`;
}

function EmptyAudioClipWaveform({ envelopePath, muted }: { envelopePath: string; muted: boolean }) {
  const mutedClassName = 'absolute inset-x-1 top-1/2 h-px -translate-y-1/2 rounded-full';
  const quietLineClassName =
    'bg-[color:color-mix(in_srgb,var(--sniptale-color-text-primary)_20%,transparent)]';
  const activeLineClassName = [
    'bg-[color:color-mix(in_srgb,var(--sniptale-color-text-primary)_42%,transparent)]',
  ].join(' ');

  return (
    <>
      <div
        className={
          muted
            ? `${mutedClassName} ${quietLineClassName}`
            : `${mutedClassName} ${activeLineClassName}`
        }
      />
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="absolute inset-0 h-full w-full"
      >
        <path
          d={envelopePath}
          fill="none"
          stroke="var(--sniptale-color-text-primary-strong)"
          vectorEffect="non-scaling-stroke"
          strokeWidth="1"
          strokeLinecap="round"
          opacity={muted ? 0.28 : 0.64}
        />
      </svg>
    </>
  );
}

function WaveformShape({ muted, path }: { muted: boolean; path: string }) {
  const waveformClassName = muted
    ? 'h-full w-full text-[color:color-mix(in_srgb,var(--sniptale-color-text-primary)_24%,transparent)]'
    : 'h-full w-full text-[color:color-mix(in_srgb,var(--sniptale-color-text-primary)_66%,transparent)]';

  return (
    <svg
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      className={waveformClassName}
      aria-hidden="true"
    >
      <path
        d="M 0 50 H 100"
        fill="none"
        stroke="currentColor"
        strokeWidth="0.5"
        vectorEffect="non-scaling-stroke"
        opacity="0.35"
      />
      <path d={path} fill="currentColor" />
    </svg>
  );
}

function EnvelopeOverlay({ envelopePath, muted }: { envelopePath: string; muted: boolean }) {
  return (
    <svg
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      className="pointer-events-none absolute inset-0 h-full w-full"
    >
      <path
        d={envelopePath}
        fill="none"
        stroke="var(--sniptale-color-text-primary-strong)"
        vectorEffect="non-scaling-stroke"
        strokeWidth="1"
        strokeLinecap="round"
        opacity={muted ? 0.3 : 0.82}
      />
    </svg>
  );
}

export function AudioClipWaveform({
  envelopeEnd,
  envelopeStart,
  peaks,
  gainContour,
  muted,
}: AudioClipWaveformProps) {
  const envelopePath = useMemo(
    () =>
      gainContour?.length
        ? gainContour
            .map(
              ([t, g], i) =>
                (i ? 'L ' : 'M ') +
                Number((t * 100).toFixed(2)) +
                ' ' +
                Number((88 - g * 38).toFixed(2))
            )
            .join(' ')
        : buildEnvelopePath(envelopeStart, envelopeEnd),
    [gainContour, envelopeStart, envelopeEnd]
  );
  const waveformPath = useMemo(
    () => (peaks.length ? buildAudioClipWaveformPath(peaks) : ''),
    [peaks]
  );
  if (peaks.length === 0) {
    return <EmptyAudioClipWaveform envelopePath={envelopePath} muted={muted} />;
  }

  return (
    <div className="relative h-full w-full">
      <WaveformShape muted={muted} path={waveformPath} />
      <EnvelopeOverlay envelopePath={envelopePath} muted={muted} />
    </div>
  );
}
