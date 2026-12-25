import { readLibraryAudioBindingSource } from '../../../composition/persistence/projects/library-asset-binding';
import { formatDurationLabel } from '../../../composition/audio-recording/format';
import type { GalleryMediaItem } from '../items';

const lengths = new WeakMap<GalleryMediaItem, string>();

function createProbeScheduler(limit: number) {
  const waiting: Array<() => Promise<void>> = [];
  let active = 0;
  const pump = () => {
    if (active >= limit) return;
    const next = waiting.shift();
    if (!next) return;
    active += 1;
    void next().finally(() => {
      active -= 1;
      pump();
    });
  };
  return {
    add(task: () => Promise<void>) {
      waiting.push(task);
      pump();
      return () => {
        const index = waiting.indexOf(task);
        if (index >= 0) waiting.splice(index, 1);
      };
    },
  };
}

const probeScheduler = createProbeScheduler(2);

function measure(file: File, signal: AbortSignal) {
  return new Promise<number>((resolve) => {
    const audio = new Audio();
    const url = URL.createObjectURL(file);
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      audio.onloadedmetadata = audio.onerror = null;
      resolve(signal.aborted || audio.error ? 0 : audio.duration);
      audio.removeAttribute('src');
      URL.revokeObjectURL(url);
    };
    const timer = setTimeout(finish, 8000);
    signal.addEventListener('abort', finish);
    audio.preload = 'metadata';
    audio.onloadedmetadata = audio.onerror = finish;
    audio.src = url;
  });
}

/** Only mounted local cards need a probe. Never retain the file or a player in the cache. */
export function observeAudioLength(item: GalleryMediaItem, publish: (length: string) => void) {
  if (
    Reflect.get(globalThis, 'sniptaleConnectedGallery') ||
    item.lifecycle?.trashedAt !== undefined
  )
    return;
  const cached = lengths.get(item);
  if (cached) {
    publish(cached);
    return;
  }
  const controller = new AbortController();
  const { signal } = controller;
  const run = async () => {
    try {
      const { file } = await readLibraryAudioBindingSource(item.entityId ?? item.id);
      if (signal.aborted) return;
      const duration = await measure(file, signal);
      if (!signal.aborted && Number.isFinite(duration) && duration > 0) {
        const label = formatDurationLabel(duration);
        lengths.set(item, label);
        publish(label);
      }
    } catch {
      // Unavailable metadata must not prevent opening the original or retrying playback.
    }
  };
  const cancel = probeScheduler.add(run);
  return () => {
    cancel();
    controller.abort();
  };
}
