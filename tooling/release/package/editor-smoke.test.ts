import { expect, it } from 'vitest';
import { assertPaletteProjection, assertRecoveredPalette } from './editor-smoke-palette.mjs';

it('detects a lost draft, a changed color base and an unsolicited palette write on reconnect', () => {
  const recovered = { input: '#12', panel: '#F8FCF8', selected: 'true', attempts: 0 };
  assertRecoveredPalette(recovered);
  for (const change of [
    { input: '' },
    { panel: '#FFFFFF' },
    { selected: 'false' },
    { attempts: 1 },
  ])
    expect(() => assertRecoveredPalette({ ...recovered, ...change })).toThrow();
});

it('detects a lost legacy marker or private data in the shared appearance', () => {
  const nature = { accent: '#17654C', legacy: true };
  const light = { selected: 'nature', overrides: { nature } };
  const appearance = { schemaVersion: 2, light, dark: { selected: 'sniptale', overrides: {} } };
  assertPaletteProjection(appearance);
  const warning = { nature: { ...nature, accent: '#2A765A' } };
  const accepted = { ...appearance, light: { ...light, overrides: warning } };
  assertPaletteProjection(accepted, '#2A765A');
  expect(() => assertPaletteProjection(appearance, '#2A765A')).toThrow();
  const leaked = { ...accepted, contrastAcceptance: true };
  expect(() => assertPaletteProjection(leaked, '#2A765A')).toThrow();
  for (const change of [
    { schemaVersion: 1 },
    { revision: 1 },
    { light: { ...light, overrides: { nature: { accent: nature.accent } } } },
    { light: { ...light, overrides: { nature, warm: { panel: '#FFFFFF' } } } },
  ])
    expect(() => assertPaletteProjection({ ...appearance, ...change })).toThrow();
});
