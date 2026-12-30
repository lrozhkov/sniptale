import { THEME_PREFERENCE_CHANGE_EVENT } from '@sniptale/ui/branding';
import type { AppTheme, AppThemePreference } from '@sniptale/ui/theme/types';
import {
  defaultInterfacePalette,
  parseInterfacePalette,
  type InterfacePalette,
} from '../../contracts/settings/interface-palette';
import {
  decodeInterfacePalette,
  INTERFACE_PALETTE_KEY,
  writeBrowserThemePreference,
} from '../../composition/persistence/interface-palette';
import { browserStorage } from '../../composition/persistence/infrastructure/browser-storage';
import { configureConnectedTheme } from '../../composition/persistence/infrastructure/browser-storage/standalone';
import {
  runWithPersistenceMutationPermit,
  tryRunWithAtomicPersistenceMutationBeforeErasure,
} from '../../composition/persistence/infrastructure/mutation-barrier';
import {
  canCacheThemeColors,
  decodePalettePaintHint,
  encodePalettePaintHint,
  normalizeStoredThemePreference,
  PALETTE_PAINT_KEY,
  resolveAppTheme,
  resolveThemeColors,
  THEME_STORAGE_KEY,
  type ThemeColors,
} from './paint-hint';

interface Appearance {
  preference: AppThemePreference | null;
  palettes: InterfacePalette;
  colors: ThemeColors;
  // A connected appearance omits the record status and can include a server fallback.
  paletteFallback: 'invalid' | 'unavailable' | 'projected' | null;
}

/** Display state only. Saving a draft requires a separate edit version from the storage owner. */
export interface AppThemeSnapshot extends Appearance {
  hydrated: boolean;
  theme: AppTheme;
  changeId: number;
}

function connectedGallery(): boolean {
  return Reflect.has(globalThis, 'sniptaleConnectedGallery');
}

function usesBrowserThemeStorage(): boolean {
  return browserStorage.local?.isAvailable?.() === true;
}

function readPageHint(key: string): string | null {
  if (typeof window === 'undefined' || connectedGallery()) return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function readThemePaintHint(): AppThemePreference | null {
  return normalizeStoredThemePreference(readPageHint(THEME_STORAGE_KEY));
}

function defaults(): Appearance {
  const palettes = defaultInterfacePalette();
  return {
    preference: null,
    palettes,
    colors: resolveThemeColors(palettes),
    paletteFallback: null,
  };
}

export function readPageThemeHint(): Appearance {
  const palettes = defaultInterfacePalette();
  return {
    preference: readThemePaintHint(),
    palettes,
    colors: decodePalettePaintHint(readPageHint(PALETTE_PAINT_KEY)) ?? resolveThemeColors(palettes),
    paletteFallback: 'unavailable',
  };
}

function updateHint(key: string, value: string | null): void {
  try {
    if (window.localStorage.getItem(key) === value) return;
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // A failed advisory write cannot undo a committed preference.
  }
}

async function browserAppearance(connected = false) {
  const values = await browserStorage.local.get([THEME_STORAGE_KEY, INTERFACE_PALETTE_KEY]);
  const preference = normalizeStoredThemePreference(values[THEME_STORAGE_KEY]);
  const data = values[INTERFACE_PALETTE_KEY];
  const local = connected ? null : decodeInterfacePalette(data);
  const parsed = local?.palettes ?? parseInterfacePalette(data);
  const palettes = parsed ?? defaultInterfacePalette();
  const colors = resolveThemeColors(palettes);
  const invalid = local?.status === 'invalid' || (!parsed && data !== undefined);
  const appearance: Appearance = {
    preference,
    palettes,
    colors,
    paletteFallback: invalid ? 'invalid' : connected ? 'projected' : null,
  };
  return { appearance, cacheable: local?.status === 'ready' && canCacheThemeColors(colors) };
}

/** Re-read both keys under the same admission as the mirror, including after erasure or restore. */
export async function reconcileThemePaintHint(
  current: () => boolean = () => true
): Promise<Appearance> {
  if (!usesBrowserThemeStorage()) return readPageThemeHint();
  if (connectedGallery() || typeof window === 'undefined') {
    return (await browserAppearance(connectedGallery())).appearance;
  }

  let admitted = false;
  try {
    return await runWithPersistenceMutationPermit(async () => {
      admitted = true;
      const { appearance, cacheable } = await browserAppearance();
      if (current() && !connectedGallery()) {
        updateHint(THEME_STORAGE_KEY, appearance.preference);
        updateHint(PALETTE_PAINT_KEY, cacheable ? encodePalettePaintHint(appearance.colors) : null);
      }
      return appearance;
    });
  } catch (error) {
    if (admitted) throw error;
    // Without coordination the browser value is still readable. Never update the hint here.
    return (await browserAppearance()).appearance;
  }
}

async function persistPreference(preference: AppThemePreference, browser: boolean): Promise<void> {
  if (connectedGallery()) {
    const command = configureConnectedTheme(preference);
    if (!command) throw new Error('Editor appearance is unavailable.');
    return command;
  }

  const saved = await tryRunWithAtomicPersistenceMutationBeforeErasure(async (permit) => {
    if (browser) {
      await writeBrowserThemePreference(preference, permit);
    } else {
      window.localStorage.setItem(THEME_STORAGE_KEY, preference);
    }
    return true;
  });
  if (!saved) throw new Error('Theme preferences are busy.');
}

function observeBrowserStorage(refresh: () => void): () => void {
  if (browserStorage.canObserveChanges?.() === false) return () => {};
  return browserStorage.subscribeToChanges((changes, area) => {
    if (area === 'local' && (changes[THEME_STORAGE_KEY] || changes[INTERFACE_PALETTE_KEY])) {
      refresh();
    }
  });
}

function observePageStorage(refresh: () => void): () => void {
  const receive = (event: StorageEvent) => {
    if (event.key === null || event.key === THEME_STORAGE_KEY || event.key === PALETTE_PAINT_KEY) {
      refresh();
    }
  };
  window.addEventListener('storage', receive);
  return () => window.removeEventListener('storage', receive);
}

function initialSnapshot(changeId: number): AppThemeSnapshot {
  return { ...defaults(), hydrated: false, theme: resolveAppTheme(), changeId };
}

export function createThemePreferenceService() {
  // Never downgrade an unavailable browser backend into an authoritative page hint.
  const browser = usesBrowserThemeStorage();
  const roots = new Set<() => void>();
  const listeners = new Set<() => void>();
  const idle = () => !roots.size && !listeners.size;
  let snapshot = initialSnapshot(0);
  let pageReaders = 0;
  let revision = 0;
  let lifetime = 0;
  let stopObserving: (() => void) | undefined;
  let stopFallback: (() => void) | undefined;

  function publish(value: Appearance, hydrated = true) {
    const { preference, palettes, colors, paletteFallback } = value;
    const theme = resolveAppTheme(preference ?? 'system');
    const changedMode = snapshot.theme !== theme || snapshot.preference !== preference;
    if (
      !changedMode &&
      snapshot.hydrated === hydrated &&
      snapshot.paletteFallback === paletteFallback &&
      JSON.stringify(snapshot.palettes) === JSON.stringify(palettes) &&
      JSON.stringify(snapshot.colors) === JSON.stringify(colors)
    ) {
      return;
    }

    snapshot = { ...value, theme, hydrated, changeId: snapshot.changeId + 1 };
    for (const apply of roots) apply();
    for (const listener of listeners) listener();
    if (changedMode && pageReaders) {
      window.dispatchEvent(
        new CustomEvent(THEME_PREFERENCE_CHANGE_EVENT, {
          detail: { preference: preference ?? 'system', theme },
        })
      );
    }
  }

  async function refresh(page = pageReaders > 0) {
    const intent = ++revision;
    const current = () => intent === revision;
    if (!browser) {
      publish(page ? readPageThemeHint() : defaults());
      return;
    }

    try {
      if (!usesBrowserThemeStorage()) throw new Error('Theme storage is unavailable.');
      const value = page
        ? await reconcileThemePaintHint(current)
        : (await browserAppearance(import.meta.env.MODE === 'standalone' && connectedGallery()))
            .appearance;
      if (current()) publish(value);
    } catch (error) {
      if (!current()) return;
      if (page && !snapshot.hydrated)
        publish({ ...snapshot, paletteFallback: 'unavailable' }, false);
      throw error;
    }
  }

  function synchronize() {
    // Keep the last accepted appearance on failure. A new notification or explicit retry re-reads it.
    void refresh().catch(() => undefined);
  }

  function observe() {
    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    const onMediaChange = () => {
      if (!snapshot.preference || snapshot.preference === 'system') {
        publish(snapshot, snapshot.hydrated);
      }
    };
    media?.addEventListener?.('change', onMediaChange);
    const stopBrowser = browser ? observeBrowserStorage(synchronize) : undefined;
    return () => {
      media?.removeEventListener?.('change', onMediaChange);
      stopBrowser?.();
    };
  }

  function subscribe(listener: () => void, root?: 'page' | 'surface') {
    const first = idle();
    const page = root === 'page';
    const subscriptions = root ? roots : listeners;
    const firstPage = page && pageReaders === 0;
    if (page) pageReaders += 1;
    subscriptions.add(listener);
    if (first) stopObserving = observe();
    if (firstPage && !browser && !connectedGallery()) {
      stopFallback = observePageStorage(synchronize);
    }
    if (first || firstPage) synchronize();

    return () => {
      if (!subscriptions.delete(listener)) return;
      if (page && --pageReaders === 0) {
        stopFallback?.();
        stopFallback = undefined;
        if (!idle()) synchronize();
      }
      if (idle()) {
        lifetime += 1;
        revision += 1;
        stopObserving?.();
        stopObserving = undefined;
        snapshot = initialSnapshot(snapshot.changeId + 1);
      }
    };
  }

  return {
    getSnapshot: () => snapshot,
    getStoredPreference: () => (idle() && !browser ? readThemePaintHint() : snapshot.preference),
    refresh,
    async setPreference(preference: AppThemePreference) {
      const owner = lifetime;
      const page = pageReaders > 0 || idle();
      if (browser ? !usesBrowserThemeStorage() : !page) {
        throw new Error('Theme storage is unavailable.');
      }
      await persistPreference(preference, browser);
      if (owner === lifetime) await refresh(page && (pageReaders > 0 || idle()));
    },
    subscribe,
  };
}
