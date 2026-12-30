import { expect, it } from 'vitest';
import { defaultInterfacePalette, type PaletteProfile } from './interface-palette';
import {
  acceptedPaletteProfile,
  paletteAcceptance,
  paletteEditProfile,
  parsePaletteChange,
  type PaletteEdit,
} from './palette-change';

const expected = { generation: crypto.randomUUID(), revision: 3 };
const warning = { accent: '#2A765A', legacy: true } as const;
const hidden = { secondary: '#737373' };
const profile: PaletteProfile = {
  selected: 'neutral',
  overrides: { nature: warning, warm: hidden },
};
const apply = {
  action: 'apply',
  mode: 'light',
  family: 'nature',
  overrides: { accent: '#2a765a', legacy: true },
} as const;
const undo = {
  action: 'undo',
  mode: 'light',
  family: 'neutral',
  selected: 'nature',
  overrides: {},
} as const;

function accepted(raw: unknown, current = profile) {
  const change = parsePaletteChange(expected, raw);
  if (!change || change.action === 'reset') return null;
  return acceptedPaletteProfile(expected, current, change);
}

it('binds only the touched bases and canonical edits to a warning', () => {
  const consent = paletteAcceptance(expected, profile, apply);
  expect(consent).toEqual({
    expected,
    action: 'apply',
    mode: 'light',
    family: 'nature',
    selected: 'nature',
    overrides: { nature: warning },
  });
  const command = { ...apply, contrastAcceptance: consent };
  expect(accepted(apply)).toBeNull();
  expect(accepted(command)).toEqual({ ...profile, selected: 'nature' });
  expect(accepted({ ...command, overrides: { accent: '#2A765A' } })).toBeNull();
  expect(accepted({ ...command, overrides: { ...warning, border: '#AABBCC' } })).toBeNull();
  expect(accepted({ ...command, overrides: { focus: '#FFFFFF' } })).toBeNull();
  const select = { ...apply, family: 'sniptale', overrides: {} } as const;
  expect(paletteAcceptance(expected, profile, select)).toBeUndefined();
  expect(accepted(select)).toEqual({ ...profile, selected: 'sniptale' });
  expect(accepted({ ...select, contrastAcceptance: consent })).toBeNull();
  expect(
    paletteAcceptance(expected, profile, { ...apply, overrides: { text: '#FFFFFF' } })
  ).toBeUndefined();
  expect(accepted({ ...apply, overrides: { text: '#FFFFFF' } })).toBeNull();
});

it('requires consent when undo restores a selected or a hidden warning', () => {
  const restored: PaletteProfile = { ...profile, selected: 'nature' };
  const reverse = { ...undo, family: 'nature', selected: 'neutral', overrides: warning } as const;
  for (const [edit, before, after] of [
    [undo, profile, restored],
    [reverse, restored, profile],
  ] as const) {
    const consent = paletteAcceptance(expected, before, edit);
    expect(consent).toEqual({
      expected,
      action: 'undo',
      mode: 'light',
      family: edit.family,
      selected: edit.selected,
      overrides: { neutral: {}, nature: warning },
    });
    expect(accepted(edit, before)).toBeNull();
    expect(accepted({ ...edit, contrastAcceptance: consent }, before)).toEqual(after);
    expect(accepted({ ...edit, contrastAcceptance: consent }, after)).toBeNull();
    const wrongPatch = { ...consent, overrides: { neutral: {}, nature: hidden } };
    expect(accepted({ ...edit, contrastAcceptance: wrongPatch }, before)).toBeNull();
  }
  const changed: PaletteProfile = {
    ...profile,
    overrides: { ...profile.overrides, nature: { ...warning, border: '#DDDDDD' } },
  };
  const contrastAcceptance = paletteAcceptance(expected, profile, undo);
  expect(accepted({ ...undo, contrastAcceptance }, changed)).toBeNull();
  expect(accepted({ ...undo, selected: 'neutral', contrastAcceptance })).toBeNull();
  expect(accepted({ ...undo, selected: 'neutral' })).toEqual(profile);
});

it('clears only the edited family and refuses a redundant confirmation on a passing profile', () => {
  const source: PaletteProfile = {
    selected: 'nature',
    overrides: { ...profile.overrides, nature: { ...warning, border: '#AABBCC' } },
  };
  const confirmation = paletteAcceptance(expected, source, apply);
  expect(accepted({ ...apply, contrastAcceptance: confirmation }, source)).toEqual({
    ...profile,
    selected: 'nature',
  });
  const edit: PaletteEdit = { ...apply, overrides: {} };
  const before = structuredClone(profile);
  const next = { selected: 'nature', overrides: { warm: hidden } };
  expect(paletteEditProfile(profile, edit)).toEqual(next);
  expect(accepted(edit)).toEqual(next);
  expect(profile).toEqual(before);
  const redundant = {
    ...paletteAcceptance(expected, profile, apply),
    overrides: { nature: {} },
  };
  expect(accepted({ ...edit, contrastAcceptance: redundant })).toBeNull();
  expect(accepted({ ...undo, family: 'nature' })).toBeNull();
});

it('refuses open commands, inherited fields and malformed or unbound confirmations', () => {
  const reset = { action: 'reset' };
  expect(parsePaletteChange(expected, reset)).toEqual(reset);
  const consent = paletteAcceptance(expected, profile, apply);
  const invalid = [
    null,
    [],
    Object.create(apply),
    { ...apply, action: 'other' },
    { ...apply, mode: 'system' },
    { ...apply, family: 'unknown' },
    { ...apply, overrides: { accent: 'var(--bad)' } },
    { ...apply, overrides: { legacy: true } },
    { ...apply, selected: 'warm' },
    { ...apply, profile: defaultInterfacePalette().light },
    { ...apply, [Symbol('extra')]: true },
    { ...undo, selected: 'missing' },
    { ...undo, overrides: undefined },
    { ...reset, contrastAcceptance: consent },
    { ...reset, mode: 'light' },
  ];
  for (const raw of invalid) expect(parsePaletteChange(expected, raw)).toBeNull();
  for (const contrastAcceptance of [
    undefined,
    true,
    { ...consent, expected: null },
    { ...consent, expected: { ...expected, extra: true } },
    { ...consent, expected: { ...expected, generation: crypto.randomUUID() } },
    { ...consent, expected: { ...expected, revision: 1 } },
    { ...consent, action: 'undo' },
    { ...consent, mode: 'dark' },
    { ...consent, family: 'warm' },
    { ...consent, selected: 'neutral' },
    { ...consent, overrides: { nature: warning, warm: {} } },
    { ...consent, overrides: { nature: { ...warning, accent: '#12' } } },
    { ...consent, extra: true },
  ])
    expect(parsePaletteChange(expected, { ...apply, contrastAcceptance })).toBeNull();
});
