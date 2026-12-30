import { browserStorage } from '../../../../composition/persistence/infrastructure/browser-storage';
import type {
  ScenarioRecorderSurfaceState,
  ScenarioSessionState,
} from '@sniptale/runtime-contracts/scenario/types/session';
import { isPlainRecord } from '@sniptale/runtime-contracts/validation/primitives';
import type { ScenarioStoredTabState } from './contracts';
import {
  parseStoredPendingScenarioCapture,
  parseStoredScenarioSessionState,
  parseStoredScenarioSurfaceState,
} from './guards';

const SCENARIO_SESSION_STORAGE_KEY = 'scenario-tab-sessions';

function normalizeStoredSession(session: ScenarioSessionState): ScenarioSessionState {
  return {
    ...session,
    sidebarVisible: session.sidebarVisible ?? true,
  };
}

function normalizeStoredSurface(
  surface: Partial<ScenarioRecorderSurfaceState> | null | undefined
): ScenarioRecorderSurfaceState {
  return {
    screenshotMode: surface?.screenshotMode ?? false,
    toolbarVisible: surface?.toolbarVisible ?? false,
    captureAction: surface?.captureAction ?? 'download_default',
  };
}

function parseStoredTab(entry: unknown): ScenarioStoredTabState | null {
  if (!isPlainRecord(entry)) return null;
  const legacy = !('session' in entry);
  const session = parseStoredScenarioSessionState(legacy ? entry : entry['session']);
  if (!session) return null;
  return {
    session: normalizeStoredSession(session),
    pendingCapture: legacy ? null : parseStoredPendingScenarioCapture(entry['pendingCapture']),
    surface: normalizeStoredSurface(
      legacy ? null : parseStoredScenarioSurfaceState(entry['surface'])
    ),
  };
}

function hasCompleteOwnership(entry: unknown, tab: ScenarioStoredTabState): boolean {
  if (!isPlainRecord(entry)) return false;
  if (entry['pendingCapture'] == null) return !tab.session.pendingProjectSelection;
  return Boolean(tab.pendingCapture?.pendingAssetId);
}

/** Restore readable sessions. Cleanup requires complete evidence of pending asset ownership. */
export async function readStoredScenarioSessions(
  options: { requireCompleteOwnership?: boolean } = {}
): Promise<Map<number, ScenarioStoredTabState>> {
  const stored = await browserStorage.session.get(SCENARIO_SESSION_STORAGE_KEY);
  const rawSessions = stored[SCENARIO_SESSION_STORAGE_KEY];
  const sessionMap = new Map<number, ScenarioStoredTabState>();
  if (rawSessions === undefined) return sessionMap;
  if (!isPlainRecord(rawSessions)) {
    if (options.requireCompleteOwnership) throw new Error('Invalid Scenario session inventory');
    return sessionMap;
  }

  for (const [tabId, entry] of Object.entries(rawSessions)) {
    const numericTabId = Number(tabId);
    const tab = parseStoredTab(entry);
    if (
      options.requireCompleteOwnership &&
      (!Number.isSafeInteger(numericTabId) ||
        String(numericTabId) !== tabId ||
        !tab ||
        !hasCompleteOwnership(entry, tab))
    )
      throw new Error('Incomplete Scenario pending asset ownership');
    if (Number.isFinite(numericTabId) && tab) sessionMap.set(numericTabId, tab);
  }
  return sessionMap;
}

/**
 * Persists the current per-tab scenario session map to chrome.storage.session.
 */
export async function writeStoredScenarioSessions(
  sessions: ReadonlyMap<number, ScenarioStoredTabState>
): Promise<void> {
  if (sessions.size === 0) {
    await browserStorage.session.remove(SCENARIO_SESSION_STORAGE_KEY);
    return;
  }

  const serialized: Record<string, ScenarioStoredTabState> = {};
  for (const [tabId, state] of sessions.entries()) {
    serialized[String(tabId)] = state;
  }

  await browserStorage.session.set({
    [SCENARIO_SESSION_STORAGE_KEY]: serialized,
  });
}
