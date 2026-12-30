import { useEffect, useSyncExternalStore } from 'react';
import { readMode, saveMode, type FontEditor } from '../../workflows/fonts/catalog';

function createEditorMode(editor: FontEditor) {
  let enabled = false;
  let revision = 0;
  let saving: Promise<void> | undefined;
  const listeners = new Set<() => void>();

  function publish(value: boolean) {
    enabled = value;
    listeners.forEach((listener) => listener());
  }

  return {
    snapshot: () => enabled,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    observe() {
      if (typeof indexedDB === 'undefined') return;
      let active = true;
      const refresh = () => {
        if (saving) return;
        const started = revision;
        void readMode(editor)
          .then((value) => {
            if (active && started === revision && !saving) publish(value);
          })
          .catch(() => undefined);
      };
      refresh();
      window.addEventListener('focus', refresh);
      return () => {
        active = false;
        window.removeEventListener('focus', refresh);
      };
    },
    set(next: boolean) {
      revision++;
      publish(next);
      const write = saveMode(editor, next, saving)
        .catch(() => undefined)
        .finally(() => {
          if (saving === write) saving = undefined;
        });
      saving = write;
    },
  };
}

const modes = {
  video: createEditorMode('video'),
  image: createEditorMode('image'),
  guide: createEditorMode('guide'),
  tour: createEditorMode('tour'),
} satisfies Record<FontEditor, ReturnType<typeof createEditorMode>>;

export function useFontMode(editor: FontEditor) {
  const mode = modes[editor];
  const value = useSyncExternalStore(mode.subscribe, mode.snapshot, () => false);
  useEffect(() => mode.observe(), [mode]);
  return [value, mode.set] as const;
}
