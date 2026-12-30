import { isPlainRecord } from '@sniptale/runtime-contracts/validation/primitives';

export const INTERACTION_EDITORS = ['image', 'video', 'scenario'] as const;
export type InteractionEditor = (typeof INTERACTION_EDITORS)[number];

interface InteractionFlags {
  hand: boolean;
  details: boolean;
  keys: boolean;
}

type EditorHints = Partial<Pick<InteractionFlags, 'details' | 'keys'>>;

export type InteractionPreferences = InteractionFlags &
  Partial<Record<InteractionEditor, EditorHints>>;

/** Null removes both overrides for the specified editor. Missing fields keep their values. */
export type InteractionPatch = Partial<InteractionFlags> &
  Partial<Record<InteractionEditor, EditorHints | null>>;

export const DEFAULT_INTERACTION_PREFERENCES: Readonly<InteractionPreferences> = {
  hand: true,
  details: false,
  keys: true,
};

function parseEditorHints(value: unknown): EditorHints | null {
  if (!isPlainRecord(value)) return null;
  const hints: EditorHints = {};
  for (const name of ['details', 'keys'] as const) {
    if (!Object.hasOwn(value, name)) continue;
    const field = value[name];
    if (typeof field !== 'boolean') return null;
    hints[name] = field;
  }
  const count = Object.keys(hints).length;
  return count > 0 && count === Object.keys(value).length ? hints : null;
}

export function parseInteractionPatch(value: unknown): InteractionPatch | null {
  if (!isPlainRecord(value)) return null;
  const patch: InteractionPatch = {};
  for (const [name, field] of Object.entries(value)) {
    if (name === 'hand' || name === 'details' || name === 'keys') {
      if (typeof field !== 'boolean') return null;
      patch[name] = field;
    } else if (name === 'image' || name === 'video' || name === 'scenario') {
      const hints = parseEditorHints(field);
      if (field !== null && !hints) return null;
      patch[name] = hints;
    } else return null;
  }
  return Object.keys(patch).length ? patch : null;
}

/** Stored and transferable values require all global flags and cannot contain reset commands. */
export function parseInteractionPreferences(value: unknown): InteractionPreferences | null {
  const patch = parseInteractionPatch(value);
  if (!patch || patch.hand === undefined || patch.details === undefined || patch.keys === undefined)
    return null;
  const { hand, details, keys } = patch;
  const preferences: InteractionPreferences = { hand, details, keys };
  for (const editor of INTERACTION_EDITORS) {
    const hints = patch[editor];
    if (hints === null) return null;
    if (hints) preferences[editor] = hints;
  }
  return preferences;
}
