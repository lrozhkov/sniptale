import type { AppThemePreference } from '@sniptale/ui/theme/types';
import {
  THEME_STORAGE_KEY,
  defaultInterfacePalette,
  isRecordWithKeys,
  parseInterfacePalette,
  parsePaletteOverrides,
  readPaletteMode,
  type InterfacePalette,
} from '../../contracts/settings/interface-palette';
import {
  acceptedPaletteProfile,
  parsePaletteChange,
  type PaletteChange,
  type PaletteVersion,
} from '../../contracts/settings/palette-change';
import {
  PALETTE_FAMILIES,
  PALETTE_FIELDS,
  type PaletteFamily,
  type PaletteField,
  type PaletteMode,
  type PaletteOverrides,
} from '../../contracts/settings/palette-colors';
import { browserStorage } from './infrastructure/browser-storage';
import {
  configureConnectedPalette,
  connectedPaletteDraft,
} from './infrastructure/browser-storage/standalone';
import {
  waitForPersistenceStartup,
  tryRunWithPersistenceDomainMutationLock,
  type PersistenceMutationPermit,
} from './infrastructure/mutation-barrier';

export const INTERFACE_PALETTE_KEY = 'sniptale-interface-palettes';
export const PALETTE_IMPORT_SESSION_KEY = 'sniptale-interface-palettes-import-session';

export interface PaletteDraft {
  mode: PaletteMode;
  family: PaletteFamily;
  overrides: PaletteOverrides;
  version: PaletteVersion;
  input?: { field: PaletteField; value: string };
  reset?: true;
}

interface StoredPalette extends PaletteVersion {
  palettes: InterfacePalette;
}

type Ready = { status: 'ready'; version: PaletteVersion; palettes: InterfacePalette };
type Snapshot = Ready | { status: 'invalid' | 'missing'; palettes: InterfacePalette };
type EditResult = Ready | { status: 'busy' | 'conflict' | 'invalid' | 'unavailable' | 'uncertain' };

function validGeneration(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value)
  );
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function parseVersion(raw: unknown): PaletteVersion | null {
  const value = asRecord(raw);
  const generation = value?.['generation'];
  const revision = value?.['revision'];
  if (
    !validGeneration(generation) ||
    typeof revision !== 'number' ||
    !Number.isSafeInteger(revision) ||
    revision < 0
  )
    return null;
  return { generation, revision };
}

function editVersion(raw: unknown): PaletteVersion | null {
  if (!isRecordWithKeys(raw, ['generation', 'revision']) || Object.keys(raw).length !== 2)
    return null;
  return parseVersion(raw);
}

function parseDraft(raw: unknown): PaletteDraft | null {
  const value = asRecord(raw);
  const mode = value?.['mode'];
  const family = PALETTE_FAMILIES.find((key) => key === value?.['family']);
  const version = editVersion(value?.['version']);
  if (!value || (mode !== 'light' && mode !== 'dark') || !family || !version) return null;
  const overrides = parsePaletteOverrides(value['overrides'], family);
  if (!overrides) return null;
  const draft: PaletteDraft = { mode, family, version, overrides };
  if (value['reset'] === true) draft.reset = true;
  const input = asRecord(value['input']);
  const field = PALETTE_FIELDS.find((key) => key === input?.['field']);
  const text = input?.['value'];
  if (field && typeof text === 'string' && /^#?[a-fA-F0-9]{0,6}$/.test(text))
    draft.input = { field, value: text };
  return draft;
}

/** Capture only the active pair when its own Settings iframe is about to be replaced. */
export function bindPaletteDraft(read: () => PaletteDraft | null): () => void {
  return connectedPaletteDraft()?.bind(() => parseDraft(read())) ?? (() => {});
}

export function hasPaletteDraft(): boolean {
  return connectedPaletteDraft()?.has() === true;
}

export function takePaletteDraft(): PaletteDraft | null {
  // The host copied only the allowed fields. Validate them in this frame's own realm.
  const draft = connectedPaletteDraft()?.take();
  return draft ? parseDraft(structuredClone(draft)) : null;
}

function ready({ generation, revision, palettes }: StoredPalette): Ready {
  return { status: 'ready', version: { generation, revision }, palettes };
}

/** Only display can recover a valid sibling. Never export or write the repaired pair. */
export function decodeInterfacePalette(value: unknown): Snapshot {
  const fallback = defaultInterfacePalette();
  if (value === undefined) return { status: 'missing', palettes: fallback };
  const record = asRecord(value);
  const version = parseVersion(record);
  const data = record?.['palettes'];
  const palettes = parseInterfacePalette(data);
  if (record && Object.keys(record).length === 3 && version && palettes)
    return ready({ ...version, palettes });
  fallback.light = readPaletteMode(data, 'light') ?? fallback.light;
  fallback.dark = readPaletteMode(data, 'dark') ?? fallback.dark;
  return { status: 'invalid', palettes: fallback };
}

export function writeBrowserThemePreference(
  preference: AppThemePreference,
  permit: PersistenceMutationPermit
): Promise<void> {
  return browserStorage.local.set({ [THEME_STORAGE_KEY]: preference }, permit);
}

export async function readInterfacePalette(): Promise<Snapshot> {
  const values = await browserStorage.local.get(INTERFACE_PALETTE_KEY);
  return decodeInterfacePalette(values[INTERFACE_PALETTE_KEY]);
}

/** Restore replaces the entire portable pair. Local identity never comes from the file. */
export function createPaletteRecord(value: unknown): StoredPalette {
  const palettes = parseInterfacePalette(value);
  if (!palettes) throw new TypeError('Invalid interface palettes');
  return { generation: crypto.randomUUID(), revision: 0, palettes };
}

async function edit(
  operation: (permit: PersistenceMutationPermit) => Promise<EditResult>,
  opening?: AbortSignal
): Promise<EditResult> {
  try {
    if (import.meta.env.MODE === 'standalone' && !navigator.locks) return { status: 'unavailable' };
    // Hold the same domain as import preparation, inside the admission shared with other readers.
    // Erasure and commit-import retain their exclusive barrier across validation and publication.
    const result = await tryRunWithPersistenceDomainMutationLock(
      'interface-palette-import',
      operation,
      opening ? { waitForPermit: opening } : 'immediate'
    );
    return result ?? { status: 'busy' };
  } catch {
    return { status: 'unavailable' };
  }
}

async function write(
  record: StoredPalette,
  permit: PersistenceMutationPermit
): Promise<EditResult> {
  const next = ready(record);
  try {
    await browserStorage.local.set({ [INTERFACE_PALETTE_KEY]: record }, permit);
    return next;
  } catch {
    // A reply can be lost after storage committed. Compare the canonical value under the same permit.
    try {
      const current = await readInterfacePalette();
      if (JSON.stringify(current) === JSON.stringify(next)) return next;
      return { status: 'unavailable' };
    } catch {
      return { status: 'uncertain' };
    }
  }
}

async function remoteResult(request: Promise<unknown>, changing = false): Promise<EditResult> {
  try {
    const response = asRecord(await request);
    const status = response?.['status'];
    if (status === 'ready' && isRecordWithKeys(response, ['status', 'version', 'palettes'])) {
      const version = editVersion(response['version']);
      const palettes = parseInterfacePalette(response['palettes']);
      if (version && palettes) return { status, version, palettes };
    }
    if (
      isRecordWithKeys(response, ['status']) &&
      (status === 'conflict' ||
        status === 'invalid' ||
        status === 'busy' ||
        status === 'unavailable' ||
        status === 'uncertain')
    )
      return { status };
  } catch {
    // The Settings document can disappear after the server committed.
  }
  return { status: changing ? 'uncertain' : 'unavailable' };
}

/** A read for recovery cannot initialize or replace a missing profile. */
export async function readInterfacePaletteEdit(): Promise<EditResult> {
  const remote = configureConnectedPalette({ action: 'palette-read' });
  if (remote) return remoteResult(remote);
  try {
    const current = await readInterfacePalette();
    if (current.status === 'ready') return current;
    return { status: current.status === 'missing' ? 'conflict' : 'invalid' };
  } catch {
    return { status: 'unavailable' };
  }
}

type Authorize = () => Promise<boolean>;

const openingLimitMs = 3000;

/**
 * Database startup can briefly hold the same exclusive barrier as erasure. Only a
 * no-op may wait across that barrier. Enable the controls before accepting any
 * draft or file. On timeout or failure the action still needs its own admission.
 */
export function onPaletteStartupSettled(notify: () => void): () => void {
  const controller = new AbortController();
  let pending: (() => void) | null = notify;
  const finish = () => {
    const callback = pending;
    dispose();
    callback?.();
  };
  const timer = setTimeout(finish, openingLimitMs);
  function dispose() {
    pending = null;
    controller.abort();
    clearTimeout(timer);
  }
  void waitForPersistenceStartup(controller.signal).then(finish, finish);
  return dispose;
}

export function prepareInterfacePaletteEdit(authorize?: Authorize): Promise<EditResult> {
  const remote = configureConnectedPalette({ action: 'palette-prepare' });
  if (remote) return remoteResult(remote);
  // Match the slow storage startup threshold. Only the wait for admission can expire.
  const opening = AbortSignal.timeout(openingLimitMs);
  return edit(async (permit) => {
    const current = await readInterfacePalette();
    if (authorize && !(await authorize())) return { status: 'unavailable' };
    if (current.status === 'ready') return current;
    if (current.status === 'invalid') return { status: 'invalid' };
    return write(createPaletteRecord(current.palettes), permit);
  }, opening);
}

export function changeInterfacePalette(
  expected: PaletteVersion,
  change: PaletteChange,
  authorize?: Authorize
): Promise<EditResult> {
  const version = editVersion(expected);
  const command = version && parsePaletteChange(version, change);
  if (!version || !command) return Promise.resolve({ status: 'invalid' });
  const remote = configureConnectedPalette({
    action: 'palette-change',
    expected: version,
    change: command,
  });
  if (remote) return remoteResult(remote, true);
  const { generation, revision } = version;
  return edit(async (permit) => {
    const current = await readInterfacePalette();
    if (current.status === 'invalid') return { status: 'invalid' };
    if (
      current.status !== 'ready' ||
      current.version.generation !== generation ||
      current.version.revision !== revision
    )
      return { status: 'conflict' };
    let record: StoredPalette;
    if (command.action === 'reset') {
      record = createPaletteRecord(defaultInterfacePalette());
    } else {
      const { mode } = command;
      const profile = acceptedPaletteProfile(current.version, current.palettes[mode], command);
      if (!profile || !Number.isSafeInteger(revision + 1)) return { status: 'invalid' };
      const palettes = { ...current.palettes, [mode]: profile };
      record = { generation, revision: revision + 1, palettes };
    }
    // Use the connected client's one-use check immediately before publication.
    if (authorize && !(await authorize())) return { status: 'unavailable' };
    return write(record, permit);
  });
}

/** Only a missing marker (undefined) permits creation. Invalid data (null) blocks import. */
async function importIdentity(snapshot: Snapshot): Promise<string | null | undefined> {
  if (snapshot.status === 'ready')
    return `${snapshot.version.generation}:${snapshot.version.revision}`;
  if (snapshot.status === 'invalid') return null;
  const session = await browserStorage.session.get(PALETTE_IMPORT_SESSION_KEY);
  const marker = session[PALETTE_IMPORT_SESSION_KEY];
  if (marker === undefined) return undefined;
  return validGeneration(marker) ? `missing:${marker}` : null;
}

/** Called only on file selection. Inspection and commit cannot re-create an erased marker. */
export async function preparePaletteImport(): Promise<string | null> {
  try {
    // The domain serializes the marker with palette edits. The shared admission excludes erasure.
    return await tryRunWithPersistenceDomainMutationLock(
      'interface-palette-import',
      async (permit) => {
        const identity = await importIdentity(await readInterfacePalette());
        if (identity !== undefined) return identity;
        const marker = crypto.randomUUID();
        await browserStorage.session.set({ [PALETTE_IMPORT_SESSION_KEY]: marker }, permit);
        return `missing:${marker}`;
      }
    );
  } catch {
    return null;
  }
}

export async function readPaletteImportIdentity(snapshot?: Snapshot): Promise<string | null> {
  try {
    return (await importIdentity(snapshot ?? (await readInterfacePalette()))) ?? null;
  } catch {
    return null;
  }
}
