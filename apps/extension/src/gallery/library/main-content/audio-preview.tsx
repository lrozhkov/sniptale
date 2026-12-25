import { observeAudioLength } from './audio-duration';
import type { GalleryMediaItem } from '../items';
import { AudioTransport } from '../audio-transport';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { LoaderCircle, Play, Square } from 'lucide-react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { useAudioLibraryAudition } from '../../../composition/audio-library/audition';
import { translate } from '../../../platform/i18n';
import { formatDurationLabel } from '../../../composition/audio-recording/format';
import type { GalleryItem } from '../items';

interface Audition {
  getAudio: () => HTMLAudioElement | null;
  active: string | null;
  pending: boolean;
  failed: string | null;
  toggle: (id: string) => void;
}

const Playback = createContext<Audition | null>(null);

/** One player for the mounted results. A hidden or removed track must not keep playing. */
export function GalleryAudioPreview(props: {
  children: ReactNode;
  items: readonly GalleryItem[];
  disabled: boolean;
  navigationContext?: string | undefined;
}) {
  const { playback, stop, audition, clear, getPreviewAudio } = useAudioLibraryAudition();
  const active = playback.playingId ?? playback.loadingId;
  const [failed, setFailed] = useState<string | null>(null);
  const request = useRef(0);
  useEffect(() => {
    request.current++;
    stop();
    setFailed(null);
  }, [stop, props.disabled, props.navigationContext]);
  const track = active ? props.items.find((item) => (item.entityId ?? item.id) === active) : null;
  const audio = playback.playingId ? getPreviewAudio() : null;
  useEffect(() => {
    if (active && !track) {
      request.current++;
      stop();
    }
  }, [active, track, stop]);
  function toggle(id: string) {
    const current = ++request.current;
    setFailed(null);
    if (active === id) return stop();
    // Library playback never needs to retain an attachment for a later project import.
    void audition(id)
      .catch(() => {
        if (current === request.current) setFailed(id);
      })
      .finally(clear);
  }
  return (
    <Playback.Provider
      value={
        props.disabled
          ? null
          : { getAudio: getPreviewAudio, active, pending: !!playback.loadingId, failed, toggle }
      }
    >
      {props.children}
      {!props.disabled && audio && track && (
        <AudioTransport key={track.id} audio={audio} name={track.filename} onClose={stop} />
      )}
    </Playback.Provider>
  );
}

function AudioTime({
  audio,
  duration,
  compact,
}: {
  audio: HTMLAudioElement | null;
  duration: string | null;
  compact: boolean;
}) {
  const [time, setTime] = useState(0);
  useEffect(() => {
    if (!audio) return;
    const update = () => setTime(audio.currentTime);
    update();
    audio.addEventListener('timeupdate', update);
    return () => audio.removeEventListener('timeupdate', update);
  }, [audio]);
  const total =
    audio && Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : null;
  const length = total ? formatDurationLabel(total) : duration;
  return (
    <>
      {!compact && (
        <span className="h-1 min-w-5 flex-1 overflow-hidden rounded-full bg-[var(--sniptale-color-border-soft)]">
          {total && (
            <span
              className="block h-full bg-[var(--sniptale-color-accent)]"
              style={{ width: Math.min(100, (time / total) * 100) + '%' }}
            />
          )}
        </span>
      )}
      <span className="text-xs tabular-nums text-[var(--sniptale-color-text-secondary)]">
        {audio ? formatDurationLabel(time) + (length && !compact ? ' / ' + length : '') : length}
      </span>
    </>
  );
}

export function GalleryAudioButton({
  item,
  id,
  name,
  compact,
  duration,
}: {
  item?: GalleryMediaItem;
  id: string;
  name: string;
  compact: boolean;
  duration: string | null;
}) {
  const player = useContext(Playback);
  const [metadata, setMetadata] = useState<{ item: GalleryMediaItem; length: string }>();
  useEffect(() => {
    if (duration || !item) return;
    return observeAudioLength(item, (length) => setMetadata({ item, length }));
  }, [duration, item]);
  const length = duration ?? (metadata && metadata.item === item ? metadata.length : null);
  if (!player) return <span className="text-xs">{length}</span>;
  const active = player.active === id;
  const Icon = active ? (player.pending ? LoaderCircle : Square) : Play;
  const label = translate(
    active ? 'gallery.videoReview.musicStop' : 'gallery.videoReview.musicPlay'
  );
  return (
    <>
      <ProductActionButton
        type="button"
        tone="secondary"
        compact
        aria-label={label + ' · ' + name}
        title={label}
        aria-pressed={active}
        data-ui="gallery.audio.toggle"
        className="pointer-events-auto relative z-10 h-8 w-8 shrink-0 !p-0"
        onClick={(event) => {
          event.stopPropagation();
          player.toggle(id);
        }}
      >
        <Icon
          size={16}
          aria-hidden="true"
          className={active && player.pending ? 'motion-safe:animate-spin' : ''}
        />
      </ProductActionButton>
      {player.failed !== id && (
        <AudioTime
          compact={compact}
          duration={length}
          audio={active && !player.pending ? player.getAudio() : null}
        />
      )}
      {player.failed === id ? (
        <span
          role="alert"
          className="relative z-10 truncate text-xs text-[var(--sniptale-color-danger)]"
          title={translate('gallery.videoReview.speechAuditionFailed')}
        >
          {translate('gallery.videoReview.speechAuditionFailed')}
        </span>
      ) : null}
    </>
  );
}
