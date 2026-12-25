import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { ProductRange } from '@sniptale/ui/product-form-controls';
import {
  PlaybackButton,
  PlaybackSpeedSelect,
  VolumeControls,
} from '../../composition/library-preview/video-controls';
import { PreviewFloatingControl } from '../../composition/library-preview/preview-floating-control';
import { formatDurationLabel } from '../../composition/audio-recording/format';
import { translate } from '../../platform/i18n';

// Keep the element's native decoder and pitch correction. Ramp down before pausing
// so a pointer drag cannot cut an audible sample at full volume.
function quietForSeek(audio: HTMLAudioElement) {
  const volume = audio.volume;
  const resume = !audio.paused && !audio.ended;
  let timer: number | undefined;
  let step = 8;
  if (resume && volume && !audio.muted) {
    timer = window.setInterval(() => {
      step--;
      audio.volume = volume * (step / 8) ** 2;
      if (step === 0) {
        window.clearInterval(timer);
        audio.pause();
      }
    }, 4);
  } else if (resume) audio.pause();
  return {
    audio,
    resume,
    restore() {
      window.clearInterval(timer);
      if (audio.volume !== volume) audio.volume = volume;
    },
  };
}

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
  const drag = useRef<({ id: number } & ReturnType<typeof quietForSeek>) | null>(null);
  const [draft, setDraft] = useState<number | null>(null);
  useEffect(() => {
    drag.current = null;
    setDraft(null);
    setFailed(false);
    const update = () => {
      if (!drag.current) setState(snapshot(audio));
    };
    const settled = () => {
      if (drag.current || audio.seeking) return;
      update();
      setDraft(null);
    };
    const error = () => {
      drag.current?.restore();
      drag.current = null;
      setDraft(null);
      setFailed(true);
    };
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
    audio.addEventListener('seeked', settled);
    update();
    return () => {
      events.forEach((event) => audio.removeEventListener(event, update));
      audio.removeEventListener('error', error);
      audio.removeEventListener('seeked', settled);
      drag.current?.restore();
      drag.current = null;
    };
  }, [audio]);
  const play = () => {
    setFailed(false);
    void audio.play().catch((error: unknown) => {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setFailed(true);
    });
  };
  const finishSeek = (id: number, next?: number) => {
    const session = drag.current;
    if (!session || session.id !== id || session.audio !== audio) return;
    const target =
      next !== undefined && Number.isFinite(audio.duration)
        ? Math.min(next, audio.duration)
        : undefined;
    if (target === audio.duration && !audio.paused) audio.pause();
    if (target !== undefined) audio.currentTime = target;
    session.restore();
    drag.current = null;
    if (session.resume && audio.paused && (target ?? audio.currentTime) < audio.duration) play();
    setState(snapshot(audio));
    setDraft(audio.seeking ? (target ?? null) : null);
  };
  const time = draft ?? state.time;
  const position = formatDurationLabel(time);
  const length = state.duration ? formatDurationLabel(state.duration) : '−−:−−';
  return (
    <section
      data-ui="gallery.audio.transport"
      aria-label={name}
      className={`@container/player flex w-full min-w-0 flex-col gap-1 rounded-[6px]
        bg-[var(--sniptale-color-surface-panel)] text-[var(--sniptale-color-text-primary)]
        ${onClose ? 'mt-2 px-2 py-1' : 'max-w-xl p-4'}`}
    >
      {!onClose && <div className="truncate text-sm font-medium">{name}</div>}
      <div
        data-ui="gallery.preview.player.controls"
        data-surface="audio"
        className="flex items-center gap-1"
      >
        <PlaybackButton
          playing={state.playing}
          label={translate(
            state.playing ? 'gallery.preview.audioPause' : 'gallery.preview.audioPlay'
          )}
          onClick={() => (audio.paused ? play() : audio.pause())}
        />
        {onClose && (
          <span className="hidden max-w-[24%] truncate px-1 text-[13px] @lg/player:block">
            {name}
          </span>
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
          value={Math.min(time, state.duration)}
          onPointerDown={(event) => {
            if (event.button !== 0 || drag.current || !state.duration) return;
            event.currentTarget.setPointerCapture?.(event.pointerId);
            drag.current = { id: event.pointerId, ...quietForSeek(audio) };
            setDraft(audio.currentTime);
          }}
          onPointerUp={(event) => finishSeek(event.pointerId, event.currentTarget.valueAsNumber)}
          onPointerCancel={(event) => finishSeek(event.pointerId)}
          onLostPointerCapture={(event) => finishSeek(event.pointerId)}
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
            if (drag.current) setDraft(event.currentTarget.valueAsNumber);
            else audio.currentTime = event.currentTarget.valueAsNumber;
          }}
        />
        <span className="text-xs tabular-nums">{length}</span>
        <PlaybackSpeedSelect
          speed={{
            rate: state.rate,
            onChange: (rate) => {
              audio.preservesPitch = true;
              audio.playbackRate = rate;
            },
          }}
        />
        <VolumeControls
          audio={{
            muted: state.volume === 0,
            volume: state.volume,
            onToggleMute: () => {
              audio.muted = Boolean(state.volume);
              if (!audio.volume) audio.volume = 1;
            },
            onVolumeChange: (value) => {
              audio.volume = value;
              audio.muted = false;
            },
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
