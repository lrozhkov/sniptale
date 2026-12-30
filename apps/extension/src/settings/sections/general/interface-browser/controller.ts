import {
  normalizePageLaunchPreferences,
  type PageLaunchPreferences,
} from '../../../../contracts/page-launch';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  defaultInterfacePalette,
  type PaletteProfile,
} from '../../../../contracts/settings/interface-palette';
import {
  paletteAcceptance,
  paletteEditProfile,
  type PaletteEdit,
} from '../../../../contracts/settings/palette-change';
import {
  PALETTE_FAMILIES,
  PALETTE_FIELDS,
  paletteDecision,
  resolvePalette,
  type PaletteFamily,
  type PaletteMode,
  type PaletteOverrides,
} from '../../../../contracts/settings/palette-colors';
import {
  bindPaletteDraft,
  changeInterfacePalette,
  INTERFACE_PALETTE_KEY,
  onPaletteStartupSettled,
  prepareInterfacePaletteEdit,
  readInterfacePaletteEdit,
  takePaletteDraft,
  type PaletteDraft,
} from '../../../../composition/persistence/interface-palette';

import { LOCALE_CHANGE_EVENT } from '@sniptale/ui/branding';
import {
  getCurrentLocale,
  getStoredLocalePreference,
  setLocalePreference,
  type AppLocale,
  useAppLocale,
} from '../../../../platform/i18n';
import {
  getAppThemeSnapshot,
  refreshAppTheme,
  subscribeAppTheme,
  setAppThemePreference,
  type AppThemePreference,
} from '../../../../ui/theme';
import { createLogger } from '@sniptale/platform/observability/logger';
import {
  buildAppearanceLocaleOptions,
  buildAppearanceThemeOptions,
  buildAppearanceContextMenuOptions,
  buildPopupStartupOptions,
} from './copy';
import { useSettingsStore } from '../../../runtime/store/useSettingsStore';
import { usePopupStartupPreference } from './popup-startup-preference';
import { browserStorage } from '../../../../composition/persistence/infrastructure/browser-storage';
import { getQuickActions } from '../../../../composition/persistence/quick-actions';
import type { QuickAction } from '../../../../contracts/settings';

const logger = createLogger({ namespace: 'settings:appearance' });

function useStoredAppearancePreferences() {
  const { preference, theme } = useSyncExternalStore(subscribeAppTheme, getAppThemeSnapshot);
  const [languagePreference, setLanguagePreference] = useState<AppLocale>('ru');

  useEffect(() => {
    const syncPreferences = () => {
      setLanguagePreference(getStoredLocalePreference() ?? getCurrentLocale());
    };

    syncPreferences();
    window.addEventListener('storage', syncPreferences);
    window.addEventListener(LOCALE_CHANGE_EVENT, syncPreferences);

    return () => {
      window.removeEventListener('storage', syncPreferences);
      window.removeEventListener(LOCALE_CHANGE_EVENT, syncPreferences);
    };
  }, []);

  return { languagePreference, preference: preference ?? 'system', resolvedTheme: theme };
}

function persistLanguagePreference(value: AppLocale): void {
  void setLocalePreference(value).catch((error) => {
    logger.error('Failed to persist locale preference', error);
  });
}

export function useAppearanceSection() {
  const locale = useAppLocale();
  const { settings, updateSettings, hasLoaded, error, loadSettings } = useSettingsStore();
  const { languagePreference, preference, resolvedTheme } = useStoredAppearancePreferences();
  const [preferenceFailed, setPreferenceFailed] = useState(false);
  const preferenceRequest = useRef(0);
  const setPreference = (value: AppThemePreference) => {
    const id = ++preferenceRequest.current;
    setPreferenceFailed(false);
    void setAppThemePreference(value).catch(() => {
      if (id === preferenceRequest.current) setPreferenceFailed(true);
    });
  };
  const popupStartup = usePopupStartupPreference();
  const [contextMenuQuickActions, setContextMenuQuickActions] = useState<QuickAction[]>([]);
  const [contextMenuCatalogStatus, setContextMenuCatalogStatus] = useState<
    'loading' | 'ready' | 'failed'
  >('loading');
  const [catalogReload, setCatalogReload] = useState(0);
  useEffect(() => {
    let active = true;
    let generation = 0;
    const load = async () => {
      const current = ++generation;
      setContextMenuCatalogStatus('loading');
      try {
        const actions = await getQuickActions();
        if (!active || current !== generation) return;
        setContextMenuQuickActions(actions);
        setContextMenuCatalogStatus('ready');
      } catch (error) {
        if (!active || current !== generation) return;
        logger.warn('Failed to load context menu command catalog', error);
        setContextMenuCatalogStatus('failed');
      }
    };
    const unsubscribe =
      typeof chrome === 'undefined'
        ? () => undefined
        : browserStorage.subscribeToChanges((changes, area) => {
            if (area === 'local' && changes['sniptale_quick_actions']) void load();
          });
    void load();
    return () => {
      active = false;
      generation += 1;
      unsubscribe();
    };
  }, [catalogReload]);
  const contextMenuOptions = useMemo(() => buildAppearanceContextMenuOptions(locale), [locale]);
  const localeOptions = useMemo(() => buildAppearanceLocaleOptions(locale), [locale]);
  const themeOptions = useMemo(() => buildAppearanceThemeOptions(locale), [locale]);
  const popupStartupOptions = useMemo(() => buildPopupStartupOptions(locale), [locale]);
  const contextMenuSettingsStatus: 'ready' | 'loading' | 'failed' = hasLoaded
    ? 'ready'
    : error
      ? 'failed'
      : 'loading';

  return {
    pageLaunch: normalizePageLaunchPreferences(settings.pageLaunch),
    pageLaunchReady: hasLoaded,
    updatePageLaunch: async (patch: Partial<PageLaunchPreferences>) => {
      await updateSettings({ pageLaunch: patch });
    },
    contextMenu: settings.contextMenu,
    contextMenuCatalogStatus,
    contextMenuSettingsStatus,
    contextMenuQuickActions,
    contextMenuViewportPresets: settings.viewportPresets,
    retryContextMenuCatalog: () => setCatalogReload((value) => value + 1),
    retryContextMenuSettings: () => void loadSettings(),
    contextMenuOptions,
    languagePreference,
    locale,
    localeOptions,
    preference,
    popupStartup: {
      loading: popupStartup.popupStartupLoading,
      options: popupStartupOptions,
      selection: popupStartup.popupStartupSelection,
      updateSelection: popupStartup.updatePopupStartupSelection,
    },
    resolvedTheme,
    setLanguagePreference: persistLanguagePreference,
    setPreference,
    ...(preferenceFailed && { preferenceFailed }),
    updateContextMenu: async (patch: Partial<typeof settings.contextMenu>) => {
      await updateSettings({ contextMenu: patch });
    },
    themeOptions,
  };
}

type EditResult = Awaited<ReturnType<typeof prepareInterfacePaletteEdit>>;
type SavedPalette = Extract<EditResult, { status: 'ready' }>;
type Notice = Exclude<EditResult['status'], 'ready'> | 'removed' | 'resume';

type PaletteComparison = { status: 'conflict' } | { status: 'uncertain'; before: SavedPalette };

interface PaletteDialog {
  mode: PaletteMode;
  saved: SavedPalette | null;
  draft: PaletteDraft | null;
  notice: Notice | null;
  checking: boolean;
  comparison?: PaletteComparison | undefined;
}

function editProfile(
  saved: SavedPalette,
  mode: PaletteMode,
  family = saved.palettes[mode].selected
) {
  const overrides = saved.palettes[mode].overrides[family] ?? {};
  return { mode, family, overrides, version: saved.version };
}

function sameOverrides(left: PaletteOverrides, right: PaletteOverrides = {}) {
  return (
    left.legacy === right.legacy && PALETTE_FIELDS.every((field) => left[field] === right[field])
  );
}

function sameProfile(left: PaletteProfile, right: PaletteProfile) {
  return (
    left.selected === right.selected &&
    PALETTE_FAMILIES.every((family) =>
      sameOverrides(left.overrides[family] ?? {}, right.overrides[family])
    )
  );
}

function applyEdit({ mode, family, overrides }: PaletteDraft): PaletteEdit {
  return { action: 'apply', mode, family, overrides };
}

function acceptsDraft(saved: SavedPalette, draft: PaletteDraft, before?: SavedPalette): boolean {
  if (draft.input) return false;
  const { generation, revision } = draft.version;
  if (draft.reset) {
    return (
      saved.version.generation !== generation &&
      saved.version.revision === 0 &&
      JSON.stringify(saved.palettes) === JSON.stringify(defaultInterfacePalette())
    );
  }
  if (saved.version.generation !== generation || saved.version.revision !== revision + 1)
    return false;
  const profile = saved.palettes[draft.mode];
  // An iframe handoff contains only a draft. It never gives ownership of a prior transaction.
  if (!before)
    return (
      profile.selected === draft.family &&
      sameOverrides(draft.overrides, profile.overrides[draft.family])
    );
  const sibling = draft.mode === 'light' ? 'dark' : 'light';
  return (
    sameProfile(saved.palettes[sibling], before.palettes[sibling]) &&
    sameProfile(profile, paletteEditProfile(before.palettes[draft.mode], applyEdit(draft)))
  );
}

interface RestorePoint {
  version: SavedPalette['version'];
  mode: PaletteMode;
  family: PaletteFamily;
  previous: PaletteProfile;
}

function restoreEdit({ previous, family, mode }: RestorePoint): PaletteEdit {
  return {
    action: 'undo',
    mode,
    family,
    selected: previous.selected,
    overrides: previous.overrides[family] ?? {},
  };
}

function sameVersion(left: SavedPalette['version'], right: SavedPalette['version']) {
  return left.generation === right.generation && left.revision === right.revision;
}

/** Recheck the authoritative version, including changes to inactive families absent from the projection. */
function useRestorePoint() {
  const [point, setPoint] = useState<RestorePoint | null>(null);
  useEffect(() => {
    if (!point) return;
    let active = true;
    const clear = () => {
      if (active) setPoint((value) => (value === point ? null : value));
    };
    const verify = () => {
      void readInterfacePaletteEdit().then((result) => {
        if (result.status !== 'ready' || !sameVersion(point.version, result.version)) clear();
      }, clear);
    };
    const unsubscribe = browserStorage.canObserveChanges()
      ? browserStorage.subscribeToChanges((changes, area) => {
          if (area === 'local' && changes[INTERFACE_PALETTE_KEY]) verify();
        })
      : undefined;
    if (unsubscribe) verify();
    window.addEventListener('focus', verify);
    window.addEventListener('pagehide', clear);
    return () => {
      active = false;
      unsubscribe?.();
      window.removeEventListener('focus', verify);
      window.removeEventListener('pagehide', clear);
    };
  }, [point]);
  return [point, setPoint] as const;
}

/** The iframe owner can retain only the edited pair and a bounded, unfinished HEX input. */
function transferableDraft(draft: PaletteDraft | null) {
  if (!draft?.input || /^#?[0-9a-f]{0,6}$/iu.test(draft.input.value)) return draft;
  const copy = { ...draft };
  delete copy.input;
  return copy;
}

/** One permit-backed operation per explicit action. Recovery always starts with a read. */
export function usePaletteEditor() {
  const snapshot = useSyncExternalStore(subscribeAppTheme, getAppThemeSnapshot);
  const [starting, setStarting] = useState(true);
  useEffect(() => onPaletteStartupSettled(() => setStarting(false)), []);
  const [dialog, setDialog] = useState<PaletteDialog | null>(null);
  const [pending, setPending] = useState(false);
  const [savedNotice, setSavedNotice] = useState<
    'saved' | 'undone' | 'undoConflict' | Notice | null
  >(null);
  const [restore, setRestore] = useRestorePoint();
  const running = useRef(false);
  const resetPending = useRef(false);
  const entered = useRef(false);
  const current = useRef<PaletteDraft | null>(null);
  current.current = dialog?.draft ?? null;

  function present(saved: SavedPalette, mode: PaletteMode, family?: PaletteFamily) {
    setDialog({
      mode,
      saved,
      draft: editProfile(saved, mode, family),
      notice: null,
      checking: false,
    });
  }

  const finish = useCallback(() => {
    current.current = null;
    setDialog(null);
    setSavedNotice('saved');
    void refreshAppTheme().catch(() => undefined);
  }, []);

  const check = useCallback(
    async (draft: PaletteDraft, comparison?: PaletteComparison) => {
      const { mode } = draft;
      const saved = await readInterfacePaletteEdit().catch(() => ({
        status: 'unavailable' as const,
      }));
      if (saved.status !== 'ready') {
        const notice = saved.status === 'conflict' ? 'removed' : saved.status;
        setDialog({ mode, draft, saved: null, notice, checking: true, comparison });
        return;
      }
      const conflict = comparison?.status === 'conflict';
      if (!conflict && acceptsDraft(saved, draft, comparison?.before)) {
        finish();
        return;
      }
      const unchanged =
        saved.version.generation === draft.version.generation &&
        saved.version.revision === draft.version.revision;
      const notice = unchanged && !conflict ? 'resume' : 'conflict';
      setDialog({ mode, saved, draft, notice, checking: true });
    },
    [finish]
  );

  const run = useCallback(async (operation: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setPending(true);
    setSavedNotice(null);
    try {
      await operation();
    } finally {
      running.current = false;
      resetPending.current = false;
      setPending(false);
    }
  }, []);

  useLayoutEffect(() => {
    const recovered = entered.current ? null : takePaletteDraft();
    entered.current = true;
    if (recovered) {
      current.current = recovered;
      setDialog({
        mode: recovered.mode,
        saved: null,
        draft: recovered,
        notice: null,
        checking: true,
      });
      void run(() => check(recovered));
    }
    return bindPaletteDraft(() => {
      const draft = transferableDraft(current.current);
      return draft && resetPending.current ? { ...draft, reset: true } : draft;
    });
  }, [check, run]);

  const open = (mode: PaletteMode) =>
    run(async () => {
      const initial = { mode, saved: null, draft: null, notice: null, checking: false };
      setDialog(initial);
      const prepared = await prepareInterfacePaletteEdit().catch(() => ({
        status: 'unavailable' as const,
      }));
      const saved =
        prepared.status === 'uncertain'
          ? await readInterfacePaletteEdit().catch(() => ({ status: 'unavailable' as const }))
          : prepared;
      if (saved.status !== 'ready' || (restore && !sameVersion(restore.version, saved.version)))
        setRestore(null);
      if (saved.status === 'ready') present(saved, mode);
      else
        setDialog({ ...initial, notice: saved.status === 'conflict' ? 'removed' : saved.status });
    });

  const accept = (choice: 'apply' | 'reset' | 'accept-warning', next?: PaletteFamily) =>
    run(async () => {
      if (!dialog?.saved || !dialog.draft || dialog.checking || dialog.draft.input) return;
      const { draft, saved, mode } = dialog;
      const reset = choice === 'reset';
      const previous = saved.palettes[mode];
      const edit = applyEdit(draft);
      const authorization =
        choice === 'accept-warning' ? paletteAcceptance(draft.version, previous, edit) : undefined;
      if (!reset) {
        const decision = paletteDecision(mode, resolvePalette(mode, draft.family, draft.overrides));
        if (decision === 'blocked' || (decision === 'warning') !== !!authorization) return;
      }
      resetPending.current = reset;
      const change = reset
        ? { action: 'reset' as const }
        : { ...edit, ...(authorization && { contrastAcceptance: authorization }) };
      const result = await changeInterfacePalette(draft.version, change).catch(() => ({
        status: 'uncertain' as const,
      }));
      const submitted = reset ? { ...draft, reset: true as const } : draft;
      if (result.status === 'ready') {
        if (!acceptsDraft(result, submitted, saved)) {
          setRestore(null);
          await check(submitted, { status: 'conflict' });
          return;
        }
        setRestore(
          reset ? null : { mode, previous, family: draft.family, version: result.version }
        );
        if (!next) finish();
        else {
          present(result, mode, next);
          void refreshAppTheme().catch(() => undefined);
        }
      } else if (result.status === 'conflict' || result.status === 'uncertain') {
        setRestore(null);
        await check(
          submitted,
          result.status === 'conflict'
            ? { status: 'conflict' }
            : { status: 'uncertain', before: saved }
        );
      } else {
        if (result.status !== 'busy') setRestore(null);
        setDialog({ ...dialog, notice: result.status });
      }
    });

  const reversal = restore && restoreEdit(restore);
  const warning =
    restore &&
    reversal &&
    paletteAcceptance(restore.version, { ...restore.previous, selected: restore.family }, reversal);
  const undo = (confirmed = false) =>
    run(async () => {
      if (!restore || !reversal || dialog || confirmed !== !!warning) return;
      const { version, previous, mode } = restore;
      const result = await changeInterfacePalette(version, {
        ...reversal,
        ...(warning && { contrastAcceptance: warning }),
      }).catch(() => ({ status: 'uncertain' as const }));
      if (result.status === 'busy') {
        setSavedNotice('busy');
        return;
      }
      setRestore(null);
      const current =
        result.status === 'uncertain'
          ? await readInterfacePaletteEdit().catch(() => ({ status: 'uncertain' as const }))
          : result;
      if (
        current.status === 'ready' &&
        sameVersion(current.version, {
          generation: version.generation,
          revision: version.revision + 1,
        }) &&
        sameProfile(current.palettes[mode], previous)
      ) {
        setSavedNotice('undone');
        void refreshAppTheme().catch(() => undefined);
        return;
      }
      setSavedNotice(
        current.status === 'conflict' || current.status === 'ready'
          ? 'undoConflict'
          : current.status
      );
    });

  const update = (
    patch: Partial<Pick<PaletteDraft, 'family' | 'overrides'>> & {
      input?: PaletteDraft['input'] | null;
    }
  ) => {
    if (running.current) return;
    setDialog((old) => {
      if (!old?.draft || old.checking) return old;
      const draft = { ...old.draft };
      if (patch.family) draft.family = patch.family;
      if (patch.overrides) draft.overrides = patch.overrides;
      if (patch.input) draft.input = patch.input;
      else if (patch.input === null) delete draft.input;
      return { ...old, draft, notice: null };
    });
  };

  const review = () => {
    if (!dialog?.draft || !dialog.saved) return;
    const draft = { ...dialog.draft, version: dialog.saved.version };
    delete draft.reset;
    setDialog({ ...dialog, draft, checking: false, notice: null });
  };
  const draft = dialog?.draft;
  const profile = draft && dialog?.saved?.palettes[draft.mode];
  const colorsChanged =
    !!draft && !sameOverrides(draft.overrides, profile?.overrides[draft.family]);
  return {
    snapshot,
    starting,
    dialog,
    pending,
    savedNotice,
    restore,
    undo,
    undoWarning: !!warning,
    open,
    accept,
    update,
    review,
    colorsChanged,
    dirty: !!draft && (colorsChanged || !!draft.input || draft.family !== profile?.selected),
    retry: () => {
      if (draft) void run(() => check(draft, dialog?.comparison));
      else if (dialog) void open(dialog.mode);
    },
    close: () => {
      if (running.current) return;
      current.current = null;
      setDialog(null);
    },
  };
}
