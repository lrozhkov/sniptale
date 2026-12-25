import { useCallback, useEffect, useRef, useState } from 'react';
import { readLibraryAudioBindingSource } from '../persistence/projects/library-asset-binding';
import type { MediaLibraryItem } from '../persistence/media-library/contracts';
import { reviewAudioRestriction } from '../../workflows/video-review/audio-import';
import { translate } from '../../platform/i18n';

/** A selected row retains its auditioned immutable bytes until preparation. */
export type AudioLibrarySelectionValue =
  | { kind: 'file'; file: File }
  | {
      kind: 'library';
      id: string;
      auditionedSource?: Awaited<ReturnType<typeof readLibraryAudioBindingSource>>;
    };

export function audioLibraryRestrictionLabel(item: Pick<MediaLibraryItem, 'mimeType' | 'size'>) {
  const restriction = reviewAudioRestriction(item);
  if (!restriction) return null;
  return translate(
    restriction === 'size'
      ? 'gallery.videoReview.musicTooLarge'
      : 'gallery.videoReview.musicUnsupported'
  );
}

const IDLE = { playingId: null, loadingId: null };

export function useAudioLibraryAudition() {
  const [playback, setPlayback] = useState<{ playingId: string | null; loadingId: string | null }>(
    IDLE
  );
  const lifetime = useRef({
    mounted: true,
    generation: 0,
    audio: null as HTMLAudioElement | null,
    url: '',
    auditioned: new Map<string, Awaited<ReturnType<typeof readLibraryAudioBindingSource>>>(),
  });
  const getPreviewAudio = useCallback(() => lifetime.current.audio, []);
  const stop = useCallback(() => {
    const owner = lifetime.current;
    owner.generation += 1;
    owner.audio?.pause();
    owner.audio = null;
    if (owner.url) URL.revokeObjectURL(owner.url);
    owner.url = '';
    if (owner.mounted) setPlayback(IDLE);
  }, []);
  useEffect(() => {
    const owner = lifetime.current;
    owner.mounted = true;
    return () => {
      owner.mounted = false;
      stop();
      owner.auditioned.clear();
    };
  }, [stop]);
  const audition = async (id: string, beforePlay?: () => void) => {
    stop();
    beforePlay?.();
    const owner = lifetime.current;
    const generation = owner.generation;
    setPlayback({ playingId: null, loadingId: id });
    try {
      const connection = Reflect.get(globalThis, 'sniptaleConnectedGallery') as
        | { read(input: unknown): Promise<{ url: string }> }
        | undefined;
      const source = connection
        ? await connection.read({ kind: 'audio-preview', id })
        : await readLibraryAudioBindingSource(id);
      if (!owner.mounted || generation !== owner.generation) return;
      if ('url' in source) owner.url = source.url;
      else {
        owner.auditioned.set(id, source);
        owner.url = URL.createObjectURL(source.file);
      }
      const audio = new Audio(owner.url);
      owner.audio = audio;
      audio.onended = stop;
      await audio.play();
      if (!owner.mounted || generation !== owner.generation) return;
      setPlayback({ playingId: id, loadingId: null });
    } catch (error) {
      if (owner.mounted && generation === owner.generation) stop();
      throw error;
    }
  };
  return {
    stop,
    audition,
    playback,
    getPreviewAudio,
    clear: () => lifetime.current.auditioned.clear(),
    capture(selection: AudioLibrarySelectionValue): AudioLibrarySelectionValue {
      if (selection.kind !== 'library') return selection;
      const auditionedSource = lifetime.current.auditioned.get(selection.id);
      return auditionedSource ? { ...selection, auditionedSource } : selection;
    },
  };
}
