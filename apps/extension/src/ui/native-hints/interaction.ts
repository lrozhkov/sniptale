import { createContext, useContext, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_INTERACTION_PREFERENCES,
  type InteractionEditor,
  type InteractionPreferences,
  type InteractionPatch,
} from '../../contracts/settings/interaction';
import {
  loadSettings,
  patchSettings,
  subscribeToInteractionPreferencesChanges,
} from '../../composition/persistence/settings';

export type InteractionMode = InteractionEditor | 'all';
type Status = 'loading' | 'ready' | 'saving' | 'failed' | 'unavailable';

interface InteractionState {
  preferences: InteractionPreferences;
  status: Status;
  readOnly: boolean;
  retry: () => void;
  change: (patch: InteractionPatch) => void;
}

export const InteractionContext = createContext<InteractionState>({
  preferences: DEFAULT_INTERACTION_PREFERENCES,
  status: 'loading',
  readOnly: false,
  retry: () => undefined,
  change: () => undefined,
});

export function useInteractionMode(mode: InteractionMode) {
  const state = useContext(InteractionContext);
  const overrides = mode === 'all' ? undefined : state.preferences[mode];
  const disabled = state.readOnly || (state.status !== 'ready' && state.status !== 'failed');
  return {
    ...state,
    overrides,
    disabled,
    value: { ...state.preferences, ...overrides },
    setFlag(flag: 'keys' | 'details', enabled: boolean) {
      const flags = { [flag]: enabled };
      state.change(mode === 'all' ? flags : { [mode]: flags });
    },
  };
}

/** Subscribe before reading. An accepted broadcast supersedes any older open or save response. */
export function usePageInteraction(settingsPage: boolean): InteractionState {
  const [preferences, setPreferences] = useState<InteractionPreferences>(
    DEFAULT_INTERACTION_PREFERENCES
  );
  const [status, setStatus] = useState<Status>('loading');
  const [attempt, setAttempt] = useState(0);
  const revision = useRef(0);
  const pending = useRef(false);
  const readOnly = !settingsPage && Reflect.has(globalThis, 'sniptaleConnectedGallery');

  useEffect(() => {
    let active = true;
    const version = ++revision.current;
    const unsubscribe = subscribeToInteractionPreferencesChanges((value) => {
      if (!active) return;
      revision.current++;
      setPreferences(value);
      if (!pending.current) setStatus('ready');
    });
    void loadSettings().then(
      (settings) => {
        if (!active || version !== revision.current) return;
        setPreferences(settings.interaction);
        setStatus('ready');
      },
      () => {
        if (active && version === revision.current) setStatus('unavailable');
      }
    );
    return () => {
      active = false;
      unsubscribe();
    };
  }, [attempt]);

  return {
    preferences,
    status,
    readOnly,
    retry() {
      setStatus('loading');
      setAttempt((value) => value + 1);
    },
    change(interaction) {
      if (readOnly || pending.current || (status !== 'ready' && status !== 'failed')) return;
      pending.current = true;
      const version = revision.current;
      setStatus('saving');
      void patchSettings({ interaction }).then(
        (saved) => {
          pending.current = false;
          if (revision.current === version) setPreferences(saved.interaction);
          setStatus('ready');
        },
        () => {
          pending.current = false;
          setStatus('failed');
        }
      );
    },
  };
}
