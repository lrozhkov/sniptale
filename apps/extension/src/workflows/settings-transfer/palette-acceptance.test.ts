import { expect, it } from 'vitest';
import type { SettingsTransferPackageV1 } from '../../contracts/settings-transfer';
import {
  INTERFACE_PALETTE_NODE_ID as id,
  fingerprintPaletteAcceptance,
  replacesImportedPalettes,
  reviewImportedPalettes,
} from './palette-acceptance';
import { buildSettingsTransferTree } from './tree';
import { flattenSettingsTransferTree } from './selection';

const pair = {
  schemaVersion: 2,
  light: {
    selected: 'neutral',
    overrides: { neutral: { secondary: '#737373' }, warm: { secondary: '#737373' } },
  },
  dark: { selected: 'nature', overrides: {} },
};
const domains = { 'interface.preferences': { schemaVersion: 1, data: { palettes: pair } } };
const choice = {
  strategy: 'safe-merge',
  selectedNodeIds: [id],
  decisions: {},
  conflicts: [{ id }],
} as const;

it('lists active and hidden warnings and never trusts an embedded choice', () => {
  expect(reviewImportedPalettes({})).toBeNull();
  expect(reviewImportedPalettes(domains)).toEqual({
    palettes: pair,
    warnings: [
      { mode: 'light', family: 'neutral' },
      { mode: 'light', family: 'warm' },
    ],
  });
  for (const invalid of [
    { ...pair, schemaVersion: 1 },
    { ...pair, contrastAcceptance: 'a'.repeat(64) },
    { ...pair, light: { ...pair.light, overrides: { warm: { focus: '#FFFFFF' } } } },
  ]) {
    expect(() =>
      reviewImportedPalettes({
        'interface.preferences': { schemaVersion: 1, data: { palettes: invalid } },
      })
    ).toThrow('Invalid interface palettes');
  }
});

it('checks acceptance only for effective replacement', () => {
  const keep = { [id]: 'keep-local' } as const;
  expect(replacesImportedPalettes(choice)).toBe(true);
  expect(replacesImportedPalettes({ ...choice, selectedNodeIds: [] })).toBe(true);
  expect(replacesImportedPalettes({ ...choice, conflicts: [] })).toBe(false);
  expect(replacesImportedPalettes({ ...choice, decisions: keep })).toBe(false);
  const overwrite = { ...choice, strategy: 'overwrite-matching' } as const;
  expect(replacesImportedPalettes({ ...overwrite, conflicts: [] })).toBe(true);
  expect(replacesImportedPalettes({ ...overwrite, decisions: keep })).toBe(false);
  const restore = { ...choice, strategy: 'exact-restore', decisions: keep } as const;
  expect(replacesImportedPalettes(restore)).toBe(true);
  expect(
    replacesImportedPalettes({ ...restore, selectedNodeIds: ['interface.preferences.theme'] })
  ).toBe(false);
});

it('binds the reviewed file and decisions to the effective selection and current fingerprint', async () => {
  const file: SettingsTransferPackageV1 = {
    format: 'sniptale-settings',
    formatVersion: 1,
    exportKind: 'selective',
    exportedAt: '2026-08-16T12:00:00.000Z',
    source: { appVersion: '1.0.0' },
    domains,
  };
  const tree = buildSettingsTransferTree([], {}, domains);
  const args = { ...choice, package: file, tree, fingerprint: 'a'.repeat(64) };
  const approved = await fingerprintPaletteAcceptance(args);
  expect(approved).toMatch(/^[a-f0-9]{64}$/u);
  expect(
    await fingerprintPaletteAcceptance({
      ...args,
      selectedNodeIds: [id, 'interface.preferences', id],
    })
  ).toBe(approved);
  const all = flattenSettingsTransferTree(tree).map((node) => node.id);
  expect(await fingerprintPaletteAcceptance({ ...args, selectedNodeIds: [] })).toBe(
    await fingerprintPaletteAcceptance({ ...args, selectedNodeIds: all.reverse() })
  );
  for (const change of [
    { package: { ...file, exportedAt: '2026-08-16T13:00:00.000Z' } },
    { strategy: 'exact-restore' as const },
    { selectedNodeIds: [] },
    { decisions: { [id]: 'keep-local' as const } },
    { fingerprint: 'b'.repeat(64) },
  ]) {
    expect(await fingerprintPaletteAcceptance({ ...args, ...change })).not.toBe(approved);
  }
});
