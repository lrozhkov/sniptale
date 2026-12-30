import { isPlainRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  isRecordWithKeys,
  parsePaletteOverrides,
  parsePaletteProfile,
  type PaletteProfile,
} from './interface-palette';
import {
  PALETTE_FAMILIES,
  paletteDecision,
  resolvePalette,
  type PaletteFamily,
  type PaletteMode,
  type PaletteOverrides,
} from './palette-colors';

export interface PaletteVersion {
  generation: string;
  revision: number;
}

/** Apply selects the edited family. Undo restores that family's patch and the previous selection. */
export type PaletteEdit = {
  mode: PaletteMode;
  family: PaletteFamily;
  overrides: PaletteOverrides;
} & ({ action: 'apply' } | { action: 'undo'; selected: PaletteFamily });

interface PaletteAcceptance {
  action: PaletteEdit['action'];
  expected: PaletteVersion;
  mode: PaletteMode;
  family: PaletteFamily;
  selected: PaletteFamily;
  overrides: PaletteProfile['overrides'];
}

type EditCommand = PaletteEdit & { contrastAcceptance?: PaletteAcceptance };
export type PaletteChange = { action: 'reset' } | EditCommand;

function exact(value: unknown, keys: string[]): value is Record<string, unknown> {
  return isRecordWithKeys(value, keys) && Object.keys(value).length === keys.length;
}

function selectedFamily(edit: PaletteEdit) {
  return edit.action === 'undo' ? edit.selected : edit.family;
}

function affectedFamilies(edit: PaletteEdit) {
  const selected = selectedFamily(edit);
  return selected === edit.family ? [selected] : [edit.family, selected];
}

function acceptance(
  { generation, revision }: PaletteVersion,
  edit: PaletteEdit,
  overrides: PaletteProfile['overrides']
): PaletteAcceptance {
  return {
    action: edit.action,
    expected: { generation, revision },
    mode: edit.mode,
    family: edit.family,
    selected: selectedFamily(edit),
    overrides,
  };
}

function parseAcceptance(value: unknown, expected: PaletteVersion, edit: PaletteEdit) {
  if (!exact(value, ['action', 'expected', 'mode', 'family', 'selected', 'overrides'])) return null;
  const version = value['expected'];
  const patches = value['overrides'];
  const families = affectedFamilies(edit);
  if (
    !exact(version, ['generation', 'revision']) ||
    version['generation'] !== expected.generation ||
    version['revision'] !== expected.revision ||
    value['action'] !== edit.action ||
    value['mode'] !== edit.mode ||
    value['family'] !== edit.family ||
    value['selected'] !== selectedFamily(edit) ||
    !exact(patches, families)
  )
    return null;
  const overrides: PaletteProfile['overrides'] = {};
  for (const family of families) {
    const patch = parsePaletteOverrides(patches[family], family);
    if (!patch) return null;
    overrides[family] = patch;
  }
  return acceptance(expected, edit, overrides);
}

function parseEdit(
  value: Record<string, unknown>,
  action: PaletteEdit['action']
): PaletteEdit | null {
  const mode = value['mode'];
  const family = PALETTE_FAMILIES.find((name) => value['family'] === name);
  if ((mode !== 'light' && mode !== 'dark') || !family) return null;
  const overrides = parsePaletteOverrides(value['overrides'], family);
  if (!overrides) return null;
  if (action === 'apply') return { action, mode, family, overrides };
  const selected = PALETTE_FAMILIES.find((name) => value['selected'] === name);
  return selected ? { action, mode, family, overrides, selected } : null;
}

/** Snapshot a closed command before any wait. Only the writer can verify the resulting colors. */
export function parsePaletteChange(expected: PaletteVersion, raw: unknown): PaletteChange | null {
  if (!isPlainRecord(raw)) return null;
  const action = raw['action'];
  if (action === 'reset') return exact(raw, ['action']) ? { action } : null;
  if (action !== 'apply' && action !== 'undo') return null;
  const keys = ['action', 'mode', 'family', 'overrides'];
  if (action === 'undo') keys.push('selected');
  const confirmed = Object.hasOwn(raw, 'contrastAcceptance');
  if (confirmed) keys.push('contrastAcceptance');
  if (!exact(raw, keys)) return null;
  const edit = parseEdit(raw, action);
  if (!edit || !confirmed) return edit;
  const contrastAcceptance = parseAcceptance(raw['contrastAcceptance'], expected, edit);
  return contrastAcceptance ? { ...edit, contrastAcceptance } : null;
}

/** Build the expected profile from one edit. A reset removes only that family's saved patch. */
export function paletteEditProfile(profile: PaletteProfile, edit: PaletteEdit): PaletteProfile {
  const overrides = { ...profile.overrides };
  if (Object.keys(edit.overrides).length) overrides[edit.family] = edit.overrides;
  else delete overrides[edit.family];
  return { selected: selectedFamily(edit), overrides };
}

function proposal(expected: PaletteVersion, profile: PaletteProfile, edit: PaletteEdit) {
  if (edit.action === 'undo' && edit.family !== profile.selected) return null;
  const next = parsePaletteProfile(paletteEditProfile(profile, edit), edit.mode);
  if (!next) return null;
  const overrides: PaletteProfile['overrides'] = {};
  let warning = false;
  for (const family of affectedFamilies(edit)) {
    const patch = next.overrides[family] ?? {};
    overrides[family] = patch;
    const colors = resolvePalette(edit.mode, family, patch);
    if (paletteDecision(edit.mode, colors) === 'warning') warning = true;
  }
  const contrastAcceptance = warning ? acceptance(expected, edit, overrides) : undefined;
  return { profile: next, contrastAcceptance };
}

/** Bind an explicit warning choice to the affected colors, their bases and the displayed version. */
export function paletteAcceptance(
  expected: PaletteVersion,
  profile: PaletteProfile,
  edit: PaletteEdit
): PaletteAcceptance | undefined {
  return proposal(expected, profile, edit)?.contrastAcceptance;
}

/** Repeat validation against the locked profile, including a patch that Undo will hide. */
export function acceptedPaletteProfile(
  expected: PaletteVersion,
  profile: PaletteProfile,
  command: EditCommand
): PaletteProfile | null {
  const next = proposal(expected, profile, command);
  // Both objects use the same fixed field, family and color order after parsing.
  if (
    !next ||
    JSON.stringify(command.contrastAcceptance) !== JSON.stringify(next.contrastAcceptance)
  )
    return null;
  return next.profile;
}
