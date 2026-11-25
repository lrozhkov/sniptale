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
import type { useAudioPresets } from '../../composition/audio-preset-resources/use-audio-presets';
import type { ReviewPresetOption } from './preset-drawer-list';
import { ReviewPresetField } from './preset-drawer';

const sampleUrl = '/gallery-preset-previews/audio-example.mp3';

async function playAudioExample(
  processing: AudioProcessing | undefined,
  signal: AbortSignal,
  ended: () => void,
  failed: () => void
) {
  const context = new AudioContext({ sampleRate: CANONICAL_AUDIO_RATE });
  const release = () => {
    void context.close().catch(() => undefined);
  };
  signal.addEventListener('abort', release, { once: true });
  const [, bytes] = await Promise.all([
    context.resume(),
    fetch(sampleUrl, { signal }).then((response) => {
      if (!response.ok) throw new Error('Audio example unavailable.');
      return response.arrayBuffer();
    }),
  ]);
  const clip = await context.decodeAudioData(bytes);
  signal.throwIfAborted();
  const gain = context.createGain();
  gain.gain.value = 0.6;
  gain.connect(context.destination);
  if (!processing) {
    const source = context.createBufferSource();
    source.buffer = clip;
    source.onended = ended;
    source.connect(gain);
    source.start();
    return;
  }
  const speech = clip.getChannelData(0);
  const lengthFrames = Math.min(speech.length, 4 * CANONICAL_AUDIO_RATE);
  const worklet = await createAudioProcessingWorklet({
    context,
    source: {
      channels: 1,
      lengthFrames,
      async read(start, end) {
        const samples = new Float32Array(end - start);
        samples.set(speech.subarray(start, Math.min(end, lengthFrames)));
        return [samples];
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
    if (processing === null) {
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
        toolbar: (
          <div className="review-preset-audio-toolbar">
            <button
              type="button"
              className="review-preset-audio-reference"
              onClick={() => listen()}
              data-audio-preview={active === '' ? (ready ? 'playing' : 'loading') : undefined}
            >
              {active === '' ? <Square size={13} aria-hidden /> : <Play size={13} aria-hidden />}
              {translate(
                active === ''
                  ? 'gallery.videoReview.presetDrawerStopReference'
                  : 'gallery.videoReview.presetDrawerReference'
              )}
            </button>
          </div>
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
              {playing ? <Square size={13} aria-hidden /> : <Play size={13} aria-hidden />}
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

export const renderReviewAudioEffectAdd: NonNullable<
  ComponentProps<typeof AudioProcessingFields>['renderAdd']
> = ({ options, disabled, add }) => (
  <AudioPresetField
    action
    label={translate('audioProcessing.addEffect')}
    value={null}
    disabled={disabled}
    options={options.map((option) => ({
      ...option,
      categories: [translate(`gallery.videoReview.presetDrawerGroup${effectGroups[option.value]}`)],
    }))}
    icon={({ value }) => effectIcons[value]}
    choose={({ value }) => add(value)}
    prepare={({ value }) => ({
      version: 1,
      bypassed: false,
      effects: [createAudioEffectInstance(value, crypto.randomUUID())],
    })}
  />
);

export function ReviewAudioPresetControls(
  props: ReturnType<typeof useAudioPresets> & {
    hasValue: boolean;
    disabled: boolean;
    onApply(value: AudioProcessing): void;
  }
) {
  return (
    <AudioPresetControls
      {...props}
      renderSelect={({ options, value, disabled, choose }) => (
        <AudioPresetField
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
