import { useEffect, useRef, useState } from 'react';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { subscribeToMediaHubEvents } from '../../features/media-hub/events';
import {
  emptyFolderSnapshot,
  parseFolderSnapshot,
  type FolderSnapshot,
} from '../../features/media-hub/folders/model';
import type { PickerFolderSource } from '../../ui/library-folders';

export function connectedPicker() {
  const host: unknown = Reflect.get(globalThis, 'sniptaleConnectedGallery');
  if (host === undefined) return null;
  if (!isRecord(host) || typeof host['read'] !== 'function') throw Error('Unavailable host');
  const read = host['read'];
  return {
    async read(input: unknown): Promise<unknown> {
      const result: unknown = Reflect.apply(read, host, [input]);
      return result;
    },
  };
}

async function readFolders(surface: string, change?: boolean) {
  const connection = connectedPicker();
  if (connection) {
    const response = await connection.read({
      kind: 'library-folders',
      surface,
      ...(change !== undefined && { enabled: change }),
    });
    if (isRecord(response) && typeof response['enabled'] === 'boolean') {
      const snapshot = parseFolderSnapshot(response['snapshot']);
      if (snapshot) return { snapshot, enabled: response['enabled'] };
    }
    throw new Error('Invalid folder response');
  }
  const { readLibraryFolders, readFolderMode, saveFolderMode } =
    await import('../persistence/library-folders/commands');
  if (change !== undefined) await saveFolderMode(surface, change);
  const [snapshot, enabled] = await Promise.all([readLibraryFolders(), readFolderMode(surface)]);
  return { snapshot, enabled };
}

type FolderRead = {
  surface: string;
  snapshot: FolderSnapshot;
  enabled: boolean;
  failed: boolean;
};

/** One view preference per picker. A late read cannot undo a newer selection or navigation. */
export function usePickerFolders(surface: string): PickerFolderSource | undefined {
  const [state, setState] = useState<FolderRead>();
  const [attempt, setAttempt] = useState(0);
  const change = useRef<(enabled: boolean) => void>(() => {});
  useEffect(() => {
    if (!Reflect.has(globalThis, 'sniptaleConnectedGallery') && typeof indexedDB === 'undefined')
      return;
    let turn = 0;
    let mounted = true;
    let writes = Promise.resolve();
    function load(enabled?: boolean) {
      const request = ++turn;
      const read =
        enabled === undefined
          ? readFolders(surface)
          : writes.then(() => readFolders(surface, enabled));
      if (enabled !== undefined) {
        setState((previous) => previous && { ...previous, enabled });
        writes = read.then(
          () => undefined,
          () => undefined
        );
      }
      void read.then(
        (result) => {
          if (mounted && turn === request)
            setState({ ...result, surface, failed: result.snapshot.incomplete });
        },
        () => {
          if (!mounted || turn !== request) return;
          setState((previous) =>
            previous?.surface === surface
              ? { ...previous, failed: true }
              : { surface, failed: true, snapshot: emptyFolderSnapshot(), enabled: false }
          );
        }
      );
    }
    const refresh = () => {
      void writes.then(() => {
        if (mounted) load();
      });
    };
    change.current = load;
    load();
    const unsubscribe = subscribeToMediaHubEvents((event) => {
      if (event.type === 'library-changed') refresh();
    });
    window.addEventListener('sniptale-library-changed', refresh);
    return () => {
      mounted = false;
      unsubscribe();
      window.removeEventListener('sniptale-library-changed', refresh);
    };
  }, [surface, attempt]);
  if (!state || state.surface !== surface) return undefined;
  return {
    ...state,
    retry: () => setAttempt((value) => value + 1),
    change: (enabled) => change.current(enabled),
  };
}
