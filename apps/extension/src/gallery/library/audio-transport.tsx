import { useEffect, useState } from 'react';
import { Pause, Play, Volume2, VolumeX, X } from 'lucide-react';
import { ProductRange } from '@sniptale/ui/product-form-controls';
import { PreviewFloatingControl } from '../../composition/library-preview/preview-floating-control';
import { formatDurationLabel } from '../../composition/audio-recording/format';
import { translate } from '../../platform/i18n';

function snapshot(audio: HTMLAudioElement) {
  return {
    playing: !audio.paused && !audio.ended,
    duration: Number.isFinite(audio.duration) ? audio.duration : 0,
    time: audio.currentTime,
    volume: audio.muted ? 0 : audio.volume,
    rate: audio.playbackRate,
  };
}

export function AudioTransport({
  audio,
  name,
  onClose,
}: {
  audio: HTMLAudioElement;
  name: string;
  onClose?: () => void;
}) {
  const [state, setState] = useState(() => snapshot(audio));
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const update = () => setState(snapshot(audio));
    const error = () => setFailed(true);
    const events = [
      'loadedmetadata',
      'durationchange',
      'play',
      'pause',
      'ended',
      'timeupdate',
      'seeking',
      'ratechange',
      'volumechange',
    ];
    events.forEach((event) => audio.addEventListener(event, update));
    audio.addEventListener('error', error);
    update();
    return () => {
      events.forEach((event) => audio.removeEventListener(event, update));
      audio.removeEventListener('error', error);
    };
  }, [audio]);
  const toggle = () => {
    setFailed(false);
    if (!audio.paused) audio.pause();
    else
      void audio.play().catch((error: unknown) => {
        if (!(error instanceof DOMException && error.name === 'AbortError')) setFailed(true);
      });
  };
  const PlayIcon = state.playing ? Pause : Play;
  const VolumeIcon = state.volume ? Volume2 : VolumeX;
  const position = formatDurationLabel(state.time);
  const length = state.duration ? formatDurationLabel(state.duration) : '−−:−−';
  const rates = [1, 1.25, 1.5, 2, 0.5, 0.75];
  return (
    <section
      data-ui="gallery.audio.transport"
      aria-label={name}
      className={`@container flex w-full min-w-0 flex-col gap-1 rounded-[6px]
        bg-[var(--sniptale-color-surface-panel)] text-[var(--sniptale-color-text-primary)]
        ${onClose ? 'mt-2 px-2 py-1' : 'max-w-xl p-4'}`}
    >
      {!onClose && <div className="truncate text-sm font-medium">{name}</div>}
      <div className="flex items-center gap-1">
        <PreviewFloatingControl
          ariaLabel={translate(
            state.playing ? 'gallery.preview.audioPause' : 'gallery.preview.audioPlay'
          )}
          onClick={toggle}
        >
          <PlayIcon size={18} fill="currentColor" />
        </PreviewFloatingControl>
        {onClose && (
          <span className="hidden max-w-[24%] truncate px-1 text-[13px] @lg:block">{name}</span>
        )}
        <span className="text-xs tabular-nums">{position}</span>
        <ProductRange
          aria-label={translate('gallery.preview.audioSeek')}
          aria-valuetext={position + ' / ' + length}
          className="mx-1 min-w-0 flex-1"
          min={0}
          max={state.duration || 1}
          step="any"
          disabled={!state.duration}
          value={Math.min(state.time, state.duration)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
              event.preventDefault();
              audio.currentTime = Math.max(
                0,
                Math.min(state.duration, audio.currentTime + (event.key === 'ArrowRight' ? 5 : -5))
              );
            }
          }}
          onChange={(event) => {
            audio.currentTime = event.currentTarget.valueAsNumber;
          }}
        />
        <span className="text-xs tabular-nums">{length}</span>
        <PreviewFloatingControl
          ariaLabel={translate('gallery.preview.audioRate') + ' · ' + state.rate + '×'}
          onClick={() => {
            audio.playbackRate = rates[(rates.indexOf(state.rate) + 1) % rates.length] ?? 1;
          }}
        >
          <span className="text-xs tabular-nums">{state.rate}×</span>
        </PreviewFloatingControl>
        <PreviewFloatingControl
          ariaLabel={translate(
            state.volume ? 'gallery.preview.audioMute' : 'gallery.preview.audioUnmute'
          )}
          onClick={() => {
            audio.muted = Boolean(state.volume);
            if (!audio.volume) audio.volume = 1;
          }}
        >
          <VolumeIcon size={16} />
        </PreviewFloatingControl>
        <ProductRange
          aria-label={translate('gallery.preview.audioVolume')}
          min={0}
          max={1}
          step={0.01}
          value={state.volume}
          className="hidden !w-20 @md:block"
          onChange={(event) => {
            audio.volume = event.currentTarget.valueAsNumber;
            audio.muted = false;
          }}
        />
        {onClose && (
          <PreviewFloatingControl ariaLabel={translate('common.actions.close')} onClick={onClose}>
            <X size={16} />
          </PreviewFloatingControl>
        )}
      </div>
      {failed && (
        <span role="alert" className="text-xs text-[var(--sniptale-color-danger)]">
          {translate('gallery.videoReview.speechAuditionFailed')}
        </span>
      )}
    </section>
  );
}

export function AudioPreviewPlayer({
  src,
  name,
  trashMode,
  onError,
  onDuration,
}: {
  src: string;
  name: string;
  trashMode: boolean;
  onError: () => void;
  onDuration: ((duration: number) => void) | undefined;
}) {
  const [audio, setAudio] = useState<HTMLAudioElement | null>(null);
  return (
    <>
      <audio
        ref={setAudio}
        src={src}
        preload="metadata"
        onDurationChange={(event) => onDuration?.(event.currentTarget.duration)}
        onError={onError}
        controlsList={trashMode ? 'nodownload' : undefined}
        onContextMenu={trashMode ? (event) => event.preventDefault() : undefined}
      />
      {audio && <AudioTransport audio={audio} name={name} />}
    </>
  );
}
