import { useCallback, useLayoutEffect, useRef, useState, type ComponentProps } from 'react';
import {
  ArrowDownRight,
  ArrowDownToLine,
  ArrowUpRight,
  AudioLines,
  Flame,
  Mic,
  Minimize2,
  Phone,
  Pause,
  Play,
  Repeat2,
  SlidersHorizontal,
  Waves,
  type LucideIcon,
} from 'lucide-react';
import type { AudioProcessing } from '@sniptale/runtime-contracts/audio-effects';
import { createAudioEffectInstance } from '../../features/video/audio/effects/catalog';
import { materializeAudioProcessingPreset } from '../../features/video/audio/effects/presets';
import { CANONICAL_AUDIO_RATE } from '../../features/video/audio/effects/source';
import { createAudioProcessingWorklet } from '../../features/video/audio/effects/worklet-node';
import { translate } from '../../platform/i18n';
import { AudioPresetControls } from '../../ui/audio/preset-controls';
import type { AudioProcessingFields } from '../../ui/audio/processing-fields';
import type { useAudioPresets } from '../../composition/audio-preset-resources/use-audio-presets';
import type { ReviewPresetOption } from './preset-drawer-list';
import { ReviewPresetField } from './preset-drawer';

import { openReviewAudioClipSource } from '../../workflows/video-review/audio-clip-source';
import { createReviewAudioClipCanonicalSource } from '../../workflows/video-review/audio-clip-processing';
import { resolveReviewAssetBytes } from '../../workflows/video-review/asset-bytes';

type ReviewAudioAuditionSource = {
  asset: Blob | string;
  start(): number;
  end?: number;
};

async function playAudioExample(
  audition: ReviewAudioAuditionSource,
  processing: AudioProcessing | undefined,
  signal: AbortSignal,
  ended: () => void,
  failed: () => void
) {
  const requested = audition.start();
  const context = new AudioContext({ sampleRate: CANONICAL_AUDIO_RATE });
  const release = () => {
    void context.close().catch(() => undefined);
  };
  signal.addEventListener('abort', release, { once: true });
  await context.resume();
  signal.throwIfAborted();
  const asset =
    typeof audition.asset === 'string'
      ? await resolveReviewAssetBytes(audition.asset)
      : audition.asset;
  if (!asset) throw new Error('Audio example unavailable.');
  const clip = await openReviewAudioClipSource(asset, signal);
  const end = Math.min(clip.length / clip.sampleRate, audition.end ?? Infinity);
  const start = Math.max(0, audition.end === undefined && requested >= end ? end - 4 : requested);
  const duration = Math.min(4, end - start);
  if (duration <= 0) throw new Error('Audio example has no frames.');
  const gain = context.createGain();
  gain.gain.value = 0.6;
  gain.connect(context.destination);
  const canonical = createReviewAudioClipCanonicalSource(
    { sourceOffset: start, duration },
    clip,
    signal
  );
  const lengthFrames = canonical.lengthFrames;
  if (!lengthFrames) throw new Error('Audio example has no frames.');
  if (!processing) {
    try {
      const planes = await canonical.read(0, lengthFrames);
      signal.throwIfAborted();
      const buffer = context.createBuffer(canonical.channels, lengthFrames, CANONICAL_AUDIO_RATE);
      planes.forEach((plane, index) => buffer.getChannelData(index).set(plane));
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.onended = ended;
      source.connect(gain);
      source.start();
    } finally {
      canonical.dispose();
      clip.dispose();
    }
    return;
  }
  const worklet = await createAudioProcessingWorklet({
    context,
    source: canonical,
    processing,
    rate: 1,
    durationFrames: lengthFrames,
    generation: 1,
    signal,
    onEnded: ended,
    onError: failed,
  });
  await worklet.prime(0);
  signal.throwIfAborted();
  worklet.output.connect(gain);
  worklet.start(context.currentTime + 0.04);
}

function AudioPresetField<T extends ReviewPresetOption>(props: {
  label: string;
  value: string | null;
  disabled: boolean;
  options: readonly T[];
  action?: boolean;
  reapply?: boolean;
  choose(option: T): void;
  prepare(option: T): AudioProcessing | null;
  icon(option: T): LucideIcon;
  audition?: ReviewAudioAuditionSource | undefined;
}) {
  const session = useRef<{ id: string; controller: AbortController } | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  const stop = useCallback(() => {
    const previous = session.current;
    session.current = null;
    previous?.controller.abort();
    setActive(null);
    setReady(false);
    setFailed(false);
  }, []);

  useLayoutEffect(
    () => () => {
      const previous = session.current;
      session.current = null;
      previous?.controller.abort();
    },
    []
  );

  const listen = (option?: T) => {
    const id = option?.value ?? '';
    const wasActive = session.current?.id === id;
    stop();
    if (wasActive) return;
    const processing = option ? props.prepare(option) : undefined;
    if (processing === null || !props.audition) {
      setFailed(true);
      return;
    }
    const controller = new AbortController();
    session.current = { id, controller };
    setActive(id);
    const finish = (error: boolean) => {
      if (session.current?.controller !== controller) return;
      stop();
      if (error) setFailed(true);
    };
    void playAudioExample(
      props.audition,
      processing,
      controller.signal,
      () => finish(false),
      () => finish(true)
    )
      .then(() => {
        if (session.current?.controller === controller) setReady(true);
      })
      .catch(() => finish(true));
  };

  return (
    <ReviewPresetField
      label={props.label}
      disabled={props.disabled}
      value={props.value}
      options={props.options}
      action={props.action ?? false}
      reapply={props.reapply ?? false}
      onChange={props.choose}
      renderPreview={(option) => {
        const Icon = props.icon(option);
        return <Icon className="review-preset-audio-icon" size={16} aria-hidden />;
      }}
      accessories={{
        stop,
        footerStart: (
          <button
            type="button"
            className="review-preset-audio-reference"
            onClick={() => listen()}
            data-audio-preview={active === '' ? (ready ? 'playing' : 'loading') : undefined}
          >
            {active === '' ? <Pause size={13} aria-hidden /> : <Play size={13} aria-hidden />}
            {translate(
              active === ''
                ? 'gallery.videoReview.presetDrawerStopReference'
                : 'gallery.videoReview.presetDrawerReference'
            )}
          </button>
        ),
        notice: failed ? translate('gallery.videoReview.presetDrawerAudioUnavailable') : null,
        render: (option) => {
          if (option.disabled) return null;
          const playing = active === option.value;
          const label = translate(
            playing
              ? 'gallery.videoReview.presetDrawerStopListening'
              : 'gallery.videoReview.presetDrawerListen'
          ).replace('{name}', () => option.label);
          return (
            <button
              aria-label={label}
              title={label}
              type="button"
              className="review-preset-listen"
              data-audio-preview={playing ? (ready ? 'playing' : 'loading') : undefined}
              onClick={() => listen(option)}
            >
              {playing ? <Pause size={13} aria-hidden /> : <Play size={13} aria-hidden />}
            </button>
          );
        },
      }}
    />
  );
}

const effectIcons = {
  eq: SlidersHorizontal,
  highpass: ArrowUpRight,
  lowpass: ArrowDownRight,
  compressor: Minimize2,
  limiter: ArrowDownToLine,
  saturation: Flame,
  delay: Repeat2,
  reverb: Waves,
};
const presetIcons = new Map<string, LucideIcon>([
  ['builtin:speech', Mic],
  ['builtin:telephone', Phone],
  ['builtin:echo', Repeat2],
  ['builtin:room', Waves],
]);

const effectGroups = {
  eq: 'Frequency',
  highpass: 'Frequency',
  lowpass: 'Frequency',
  compressor: 'Dynamics',
  limiter: 'Dynamics',
  saturation: 'Dynamics',
  delay: 'Space',
  reverb: 'Space',
} as const;

export function renderReviewAudioEffectAdd(
  {
    options,
    disabled,
    add,
  }: Parameters<NonNullable<ComponentProps<typeof AudioProcessingFields>['renderAdd']>>[0],
  audition?: ReviewAudioAuditionSource,
  current?: AudioProcessing
) {
  return (
    <AudioPresetField
      action
      audition={audition}
      label={translate('audioProcessing.addEffect')}
      value={null}
      disabled={disabled}
      options={options.map((option) => ({
        ...option,
        categories: [
          translate(`gallery.videoReview.presetDrawerGroup${effectGroups[option.value]}`),
        ],
      }))}
      icon={({ value }) => effectIcons[value]}
      choose={({ value }) => add(value)}
      prepare={({ value }) => ({
        ...current,
        version: 1,
        bypassed: false,
        effects: [
          ...(current?.effects ?? []),
          createAudioEffectInstance(value, crypto.randomUUID()),
        ],
      })}
    />
  );
}

export function ReviewAudioPresetControls(
  props: ReturnType<typeof useAudioPresets> & {
    hasValue: boolean;
    audition?: ReviewAudioAuditionSource | undefined;
    disabled: boolean;
    onApply(value: AudioProcessing): void;
  }
) {
  return (
    <AudioPresetControls
      {...props}
      renderSelect={({ options, value, disabled, choose }) => (
        <AudioPresetField
          audition={props.audition}
          label={translate('audioProcessing.presets.title')}
          value={value || null}
          reapply={props.modified}
          disabled={disabled}
          options={options.map((option) => ({
            ...option,
            categories: [
              translate(
                option.value.startsWith('builtin:')
                  ? 'audioProcessing.presets.builtin'
                  : 'audioProcessing.presets.user'
              ),
            ],
          }))}
          icon={({ value: id }) => presetIcons.get(id) ?? AudioLines}
          choose={({ value: id }) => choose(id)}
          prepare={({ value: id }) =>
            materializeAudioProcessingPreset(
              props.records.find((record) => record.id === id)?.preset
            )
          }
        />
      )}
    />
  );
}
