import {
  createContext,
  useContext,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';
import {
  ArrowDownRight,
  ArrowDownToLine,
  ArrowUpRight,
  AudioLines,
  Flame,
  LoaderCircle,
  Mic,
  Minimize2,
  Phone,
  Play,
  Repeat2,
  SlidersHorizontal,
  Square,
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
import type { useAudioPresets } from '../audio-preset-resources/use-audio-presets';
import type { ReviewPresetOption } from '../../ui/preset-drawer/list';
import { ReviewPresetField } from './preset-drawer';

import type { ReviewOriginal } from '../../workflows/video-review/original-source';
import { openReviewAudioClipSource } from '../../workflows/video-review/audio-clip-source';
import { createReviewAudioClipCanonicalSource } from '../../workflows/video-review/audio-clip-processing';
import { resolveReviewAssetBytes } from '../../workflows/video-review/asset-bytes';

export const AudioTemplateHeader = createContext<{
  setOriginal(value: ReviewAudioAuditionSource | undefined): void;
  setRole(role: import('../../features/video/review/advanced/types').ReviewAudioRole): void;
} | null>(null);

export type ReviewAudioAuditionSource = {
  asset: ReviewOriginal<Blob> | string | ((signal: AbortSignal) => Promise<ReviewOriginal<Blob>>);
  start(): number;
  end?: number;
  windowId?: string;
};

/** The speech panel owns the chosen insertion and translates project time to its source. */
export function useTemplateOriginal(
  audition: ReviewAudioAuditionSource | undefined,
  windowId: string
) {
  const header = useContext(AudioTemplateHeader);
  const latest = useRef(audition);
  useLayoutEffect(() => {
    latest.current = audition;
  });
  const asset = audition?.asset;
  const end = audition?.end;
  useLayoutEffect(() => {
    if (!header || !latest.current) return;
    header.setOriginal({
      ...latest.current,
      windowId,
      start: () => latest.current!.start(),
    });
    return () => header.setOriginal(undefined);
  }, [header, asset, end, windowId]);
}

type AudioExample = {
  asset: ReviewAudioAuditionSource['asset'];
  requested: number;
  end: number | undefined;
  channels: 1 | 2;
  lengthFrames: number;
  planes: Float32Array[];
};

async function prepareAudioExample(
  audition: ReviewAudioAuditionSource,
  requested: number,
  signal: AbortSignal
): Promise<AudioExample> {
  const asset =
    typeof audition.asset === 'function'
      ? await audition.asset(signal)
      : typeof audition.asset === 'string'
        ? await resolveReviewAssetBytes(audition.asset)
        : audition.asset;
  signal.throwIfAborted();
  if (!asset) throw new Error('Audio example unavailable.');
  const clip = await openReviewAudioClipSource(asset, signal);
  try {
    signal.throwIfAborted();
    const end = Math.min(clip.length / clip.sampleRate, audition.end ?? Infinity);
    const start = Math.max(
      0,
      audition.end === undefined && end - requested < 0.5 ? end - 4 : requested
    );
    const duration = Math.min(4, end - start);
    if (duration <= 0) throw new Error('Audio example has no frames.');
    const canonical = createReviewAudioClipCanonicalSource(
      { sourceOffset: start, duration },
      clip,
      signal
    );
    try {
      const { channels, lengthFrames } = canonical;
      if (!lengthFrames) throw new Error('Audio example has no frames.');
      const planes = await canonical.read(0, lengthFrames);
      signal.throwIfAborted();
      return {
        asset: audition.asset,
        requested,
        end: audition.end,
        channels,
        lengthFrames,
        planes,
      };
    } finally {
      canonical.dispose();
    }
  } finally {
    clip.dispose();
  }
}

async function playAudioExample(
  context: AudioContext,
  example: () => Promise<AudioExample>,
  processing: AudioProcessing | undefined,
  signal: AbortSignal,
  ended: () => void,
  failed: () => void
) {
  const [, { channels, lengthFrames, planes }] = await Promise.all([context.resume(), example()]);
  signal.throwIfAborted();
  const gain = context.createGain();
  gain.gain.value = 0.6;
  gain.connect(context.destination);
  signal.addEventListener('abort', () => gain.disconnect(), { once: true });
  if (!processing) {
    const buffer = context.createBuffer(channels, lengthFrames, CANONICAL_AUDIO_RATE);
    planes.forEach((plane, index) => buffer.getChannelData(index).set(plane));
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.onended = ended;
    source.connect(gain);
    source.start();
    signal.addEventListener(
      'abort',
      () => {
        source.onended = null;
        source.stop();
        source.disconnect();
      },
      { once: true }
    );
    return;
  }
  const worklet = await createAudioProcessingWorklet({
    context,
    source: {
      channels,
      lengthFrames,
      async read(start, end) {
        signal.throwIfAborted();
        return planes.map((plane) => plane.subarray(start, end));
      },
      dispose() {},
    },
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
  worklet.start(context.currentTime + 0.08);
}

function AudioPresetField<T extends ReviewPresetOption>(props: {
  label: string;
  emptyLabel?: string | undefined;
  emptyIcon?: ReactNode;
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
  const accessories = useReviewAudioExamples<T>(props);
  return (
    <ReviewPresetField
      label={props.label}
      emptyLabel={props.emptyLabel}
      emptyIcon={props.emptyIcon}
      disabled={props.disabled}
      value={props.value}
      options={props.options}
      layout="list"
      action={props.action ?? false}
      reapply={props.reapply ?? false}
      onChange={props.choose}
      renderPreview={(option) => {
        const Icon = props.icon(option);
        return <Icon className="review-preset-audio-icon" size={16} aria-hidden />;
      }}
      renderTriggerPreview={(option) => {
        const Icon = option ? props.icon(option) : AudioLines;
        return (
          <span
            className="review-preset-audio-sample"
            data-audio-sample={option ? 'selected' : 'empty'}
          >
            <span className="review-preset-audio-bars">
              {audioSampleBars.map((height, index) => (
                <span key={index} style={{ blockSize: `${height}%` }} />
              ))}
            </span>
            <span className="review-preset-audio-badge">
              <Icon size={22} aria-hidden />
            </span>
          </span>
        );
      }}
      accessories={accessories}
    />
  );
}

export function useReviewAudioExamples<T extends ReviewPresetOption>(props: {
  audition?: ReviewAudioAuditionSource | undefined;
  prepare(option: T): AudioProcessing | null;
}) {
  const session = useRef<{ id: string; controller: AbortController; playing: boolean } | null>(
    null
  );
  const cached = useRef<AudioExample | null>(null);
  const audioContext = useRef<AudioContext | null>(null);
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

  const closeContext = useCallback(() => {
    const context = audioContext.current;
    audioContext.current = null;
    if (context) void context.close().catch(() => undefined);
  }, []);
  const release = useCallback(() => {
    cached.current = null;
    stop();
    closeContext();
  }, [closeContext, stop]);
  useLayoutEffect(release, [
    props.audition?.asset,
    props.audition?.end,
    props.audition?.windowId,
    release,
  ]);

  useLayoutEffect(
    () => () => {
      cached.current = null;
      const previous = session.current;
      session.current = null;
      previous?.controller.abort();
      closeContext();
    },
    [closeContext]
  );

  const listen = (option?: T) => {
    const id = option?.value ?? '';
    const previous = session.current;
    if (previous?.id === id && !previous.playing) return;
    stop();
    if (previous?.id === id) return;
    const processing = option ? props.prepare(option) : undefined;
    const audition = props.audition;
    if (processing === null || !audition) {
      setFailed(true);
      return;
    }
    const controller = new AbortController();
    const current = { id, controller, playing: false };
    session.current = current;
    setActive(id);
    const finish = (error: boolean) => {
      if (session.current?.controller !== controller) return;
      stop();
      if (error) {
        closeContext();
        setFailed(true);
      }
    };
    const play = async () => {
      audioContext.current ??= new AudioContext({ sampleRate: CANONICAL_AUDIO_RATE });
      await playAudioExample(
        audioContext.current,
        async () => {
          const requested = audition.start();
          const sample = cached.current;
          if (
            sample &&
            sample.asset === audition.asset &&
            sample.requested === requested &&
            sample.end === audition.end
          )
            return sample;
          const prepared = await prepareAudioExample(audition, requested, controller.signal);
          if (session.current === current) cached.current = prepared;
          return prepared;
        },
        processing,
        controller.signal,
        () => finish(false),
        () => finish(true)
      );
    };
    void play()
      .then(() => {
        if (session.current !== current) return;
        current.playing = true;
        setReady(true);
      })
      .catch(() => finish(true));
  };

  const preparing = translate('gallery.videoReview.presetDrawerPreparingAudio');
  const referenceLabel =
    active === '' && !ready
      ? preparing
      : translate(
          active === ''
            ? 'gallery.videoReview.presetDrawerStopReference'
            : 'gallery.videoReview.presetDrawerReference'
        );
  return {
    stop,
    release,
    footerStart: (
      <button
        type="button"
        className={[
          'review-preset-audio-reference',
          active === '' && ready
            ? '!bg-[var(--sniptale-color-accent-soft)] !text-[var(--sniptale-color-accent)]'
            : '',
        ]
          .filter(Boolean)
          .join(' ')}
        disabled={!props.audition}
        aria-label={referenceLabel}
        data-popup-hint={referenceLabel}
        aria-busy={active === '' && !ready}
        aria-disabled={(active === '' && !ready) || undefined}
        onClick={() => listen()}
        data-audio-preview={active === '' ? (ready ? 'playing' : 'loading') : undefined}
      >
        {active === '' && !ready ? (
          <LoaderCircle className="review-preset-audio-loading" size={13} aria-hidden />
        ) : active === '' ? (
          <Square size={13} aria-hidden />
        ) : (
          <Play size={13} aria-hidden />
        )}
        <span className="review-preset-audio-reference-label">{referenceLabel}</span>
      </button>
    ),
    notice: failed ? translate('gallery.videoReview.presetDrawerAudioUnavailable') : null,
    render: (option: T) => {
      if (option.disabled) return null;
      const playing = active === option.value;
      const label =
        playing && !ready
          ? preparing
          : translate(
              playing
                ? 'gallery.videoReview.presetDrawerStopListening'
                : 'gallery.videoReview.presetDrawerListen'
            ).replace('{name}', () => option.label);
      return (
        <button
          aria-label={label}
          title={label}
          type="button"
          className={[
            'review-preset-listen',
            playing && ready
              ? '!bg-[var(--sniptale-color-accent-soft)] !text-[var(--sniptale-color-accent)]'
              : '',
          ]
            .filter(Boolean)
            .join(' ')}
          data-audio-preview={playing ? (ready ? 'playing' : 'loading') : undefined}
          disabled={!props.audition}
          aria-busy={playing && !ready}
          aria-disabled={(playing && !ready) || undefined}
          onClick={() => listen(option)}
        >
          {playing && !ready ? (
            <LoaderCircle className="review-preset-audio-loading" size={13} aria-hidden />
          ) : playing ? (
            <Square size={13} aria-hidden />
          ) : (
            <Play size={13} aria-hidden />
          )}
        </button>
      );
    },
  };
}

const audioSampleBars = [35, 65, 95, 55, 85, 45, 75, 40] as const;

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
const presetIcons: readonly (readonly [string, LucideIcon])[] = [
  ['builtin:speech', Mic],
  ['builtin:telephone', Phone],
  ['builtin:echo', Repeat2],
  ['builtin:room', Waves],
];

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
      filesOnly={!!useContext(AudioTemplateHeader)}
      renderSelect={({ options, value, disabled, choose }) => (
        <AudioPresetField
          audition={props.audition}
          label={translate('audioProcessing.presets.title')}
          emptyLabel={translate('audioProcessing.presets.title')}
          emptyIcon={<AudioLines size={15} aria-hidden />}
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
          icon={({ value: id }) =>
            presetIcons.find(([presetId]) => presetId === id)?.[1] ?? AudioLines
          }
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
