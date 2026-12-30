import { isPlainRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  PALETTE_FAMILIES,
  PALETTE_FIELDS,
  normalizePaletteHex,
  paletteDecision,
  paletteIssues,
  resolvePalette,
  type PaletteFamily,
  type PaletteMode,
  type PaletteOverrides,
} from './palette-colors';

export const THEME_STORAGE_KEY = 'sniptale-theme-preference';
export const PALETTE_VERSION = 2;

export interface PaletteProfile {
  selected: PaletteFamily;
  overrides: Partial<Record<PaletteFamily, PaletteOverrides>>;
}

export interface InterfacePalette {
  schemaVersion: typeof PALETTE_VERSION;
  light: PaletteProfile;
  dark: PaletteProfile;
}

export function defaultInterfacePalette(): InterfacePalette {
  return {
    schemaVersion: PALETTE_VERSION,
    light: { selected: 'sniptale', overrides: {} },
    dark: { selected: 'sniptale', overrides: {} },
  };
}

/** Allow only a plain value with the declared own keys. Check required fields at the call site. */
export function isRecordWithKeys(
  value: unknown,
  keys: readonly string[]
): value is Record<string, unknown> {
  if (!isPlainRecord(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return (
    (prototype === Object.prototype || prototype === null) &&
    Reflect.ownKeys(value).every((key) => typeof key === 'string' && keys.includes(key))
  );
}

type PaletteVersion = 1 | typeof PALETTE_VERSION;

/** Validate a single edit, including an unfinished draft that can still fail contrast. */
export function parsePaletteOverrides(
  value: unknown,
  family: PaletteFamily,
  version: PaletteVersion = PALETTE_VERSION
): PaletteOverrides | null {
  const changedBase = family === 'nature' || family === 'warm';
  const keys =
    version === PALETTE_VERSION && changedBase ? [...PALETTE_FIELDS, 'legacy'] : PALETTE_FIELDS;
  if (!isRecordWithKeys(value, keys)) return null;
  const result: PaletteOverrides = {};
  for (const field of PALETTE_FIELDS) {
    if (!Object.hasOwn(value, field)) continue;
    const hex = normalizePaletteHex(value[field]);
    if (!hex) return null;
    result[field] = hex;
  }
  const edited = Object.keys(result).length > 0;
  if (Object.hasOwn(value, 'legacy')) {
    if (!edited || value['legacy'] !== true) return null;
    result.legacy = true;
  } else if (version === 1 && changedBase && edited) {
    result.legacy = true;
  }
  return result;
}

/** Parse one mode on its declared base. A profile in a live command uses the current format. */
export function parsePaletteProfile(
  value: unknown,
  mode: PaletteMode,
  version: PaletteVersion = PALETTE_VERSION
): PaletteProfile | null {
  if (!isRecordWithKeys(value, ['selected', 'overrides'])) return null;
  const selected = PALETTE_FAMILIES.find((family) => value['selected'] === family);
  const patches = value['overrides'];
  if (!selected || !isRecordWithKeys(patches, PALETTE_FAMILIES)) return null;
  const overrides: PaletteProfile['overrides'] = {};
  for (const family of PALETTE_FAMILIES) {
    if (!Object.hasOwn(patches, family)) continue;
    const patch = parsePaletteOverrides(patches[family], family, version);
    if (!patch) return null;
    const colors = resolvePalette(mode, family, patch);
    if (
      version === 1
        ? paletteIssues(mode, colors).length > 0
        : paletteDecision(mode, colors) === 'blocked'
    )
      return null;
    if (Object.keys(patch).length) overrides[family] = patch;
  }
  return { selected, overrides };
}

/** Transfer considers inactive edits as well as the two visible palettes. */
export function paletteWarnings(palettes: InterfacePalette) {
  const warnings: { mode: PaletteMode; family: PaletteFamily }[] = [];
  for (const mode of ['light', 'dark'] as const) {
    for (const family of PALETTE_FAMILIES) {
      const patch = palettes[mode].overrides[family];
      if (patch && paletteDecision(mode, resolvePalette(mode, family, patch)) === 'warning') {
        warnings.push({ mode, family });
      }
    }
  }
  return warnings;
}

/** Display can recover a healthy sibling. Never use a partial pair for a write or an export. */
export function readPaletteMode(value: unknown, mode: PaletteMode): PaletteProfile | null {
  if (!isPlainRecord(value)) return null;
  const version = value['schemaVersion'];
  return version === 1 || version === PALETTE_VERSION
    ? parsePaletteProfile(value[mode], mode, version)
    : null;
}

/** Normalize both modes in memory, including dormant overrides. Never write during a read. */
export function parseInterfacePalette(value: unknown): InterfacePalette | null {
  if (!isRecordWithKeys(value, ['schemaVersion', 'light', 'dark'])) return null;
  const light = readPaletteMode(value, 'light');
  const dark = readPaletteMode(value, 'dark');
  return light && dark ? { schemaVersion: PALETTE_VERSION, light, dark } : null;
}
