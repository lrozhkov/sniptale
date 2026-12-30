import { expect, it } from 'vitest';
import {
  defaultInterfacePalette,
  paletteWarnings,
  parseInterfacePalette,
  parsePaletteProfile,
} from './interface-palette';
import { resolvePalette } from './palette-colors';

it('migrates only edited v1 scales and preserves dormant colors without a write', () => {
  const input = {
    schemaVersion: 1,
    light: { selected: 'warm', overrides: { warm: {}, neutral: { accent: '#30343B' } } },
    dark: {
      selected: 'nature',
      overrides: { nature: { accent: '#8deec2' }, warm: { panel: '#2A2522' } },
    },
  };
  const parsed = parseInterfacePalette(input);
  expect(parsed).toEqual({
    schemaVersion: 2,
    light: { selected: 'warm', overrides: { neutral: { accent: '#30343B' } } },
    dark: {
      selected: 'nature',
      overrides: {
        nature: { accent: '#8DEEC2', legacy: true },
        warm: { panel: '#2A2522', legacy: true },
      },
    },
  });
  expect(parseInterfacePalette(parsed)).toEqual(parsed);
  expect(input.dark.overrides.nature).toEqual({ accent: '#8deec2' });
  expect(resolvePalette('light', 'warm', parsed?.light.overrides.warm).panel).toBe('#FFFFFF');
  expect(resolvePalette('dark', 'nature', parsed?.dark.overrides.nature)).toMatchObject({
    accent: '#8DEEC2',
    canvas: '#11191B',
    panel: '#1C2526',
  });
  expect(resolvePalette('dark', 'warm', parsed?.dark.overrides.warm).canvas).toBe('#1E1A18');
});

it('keeps mode and family independent and returns canonical sparse colors', () => {
  const value = defaultInterfacePalette();
  value.dark.selected = 'nature';
  value.dark.overrides = { neutral: {}, nature: { accent: '#8deec2' } };
  value.light.overrides = { warm: { accent: '#8f381a' } };
  const parsed = parseInterfacePalette(value);
  expect(parsed).toEqual({
    schemaVersion: 2,
    dark: { selected: 'nature', overrides: { nature: { accent: '#8DEEC2' } } },
    light: { selected: 'sniptale', overrides: { warm: { accent: '#8F381A' } } },
  });
  expect(parseInterfacePalette(parsed)).toEqual(parsed);
  expect(value.dark.overrides.nature?.accent).toBe('#8deec2');
  expect(defaultInterfacePalette().dark.overrides).toEqual({});
});

it('checks each profile independently for display without accepting an invalid pair', () => {
  const pair = defaultInterfacePalette();
  const invalid = { ...pair.light, overrides: { neutral: { accent: '#FFFFFF' } } };
  expect(parsePaletteProfile(invalid, 'light')).toBeNull();
  expect(parsePaletteProfile(pair.dark, 'dark')).toEqual(pair.dark);
  expect(parseInterfacePalette({ ...pair, light: invalid })).toBeNull();
});

it('retains accepted overrides across clients and checks inactive edits without reclassifying v1', () => {
  const pair = defaultInterfacePalette();
  pair.light.overrides = {
    warm: { secondary: '#737373' },
    sniptale: { secondary: '#666666' },
    nature: { accent: '#17654C' },
  };
  pair.dark.overrides.nature = { secondary: '#909090' };
  expect(parseInterfacePalette(pair)).toEqual(pair);
  expect(paletteWarnings(pair)).toEqual([
    { mode: 'light', family: 'sniptale' },
    { mode: 'light', family: 'warm' },
    { mode: 'dark', family: 'nature' },
  ]);
  expect(parseInterfacePalette({ ...pair, schemaVersion: 1 })).toBeNull();
  pair.dark.overrides.warm = { focus: '#242527' };
  expect(parseInterfacePalette(pair)).toBeNull();
});

it('rejects unknown shapes, versions, modes, local metadata, inherited keys and invalid color input', () => {
  const pair = defaultInterfacePalette();
  const invalid: unknown[] = [
    undefined,
    [],
    null,
    {},
    'light',
    { ...pair, schemaVersion: 3 },
    { ...pair, revision: 0 },
    { ...pair, light: undefined },
    { ...pair, dark: { ...pair.dark, selected: 'unknown' } },
    { ...pair, dark: { ...pair.dark, other: true } },
    { ...pair, light: { ...pair.light, overrides: { missing: {} } } },
    { ...pair, light: Object.create(pair.light) },
    { ...pair, light: { ...pair.light, overrides: [] } },
  ];
  for (const sample of invalid) expect(parseInterfacePalette(sample)).toBeNull();
  const badValues: unknown[] = [
    null,
    [],
    { foo: '#FFFFFF' },
    { legacy: true },
    { legacy: false, accent: '#17654C' },
    JSON.parse('{"__proto__":{}}'),
    { [Symbol('color')]: '#ffffff' },
    ...[
      undefined,
      null,
      false,
      1,
      {},
      '#000',
      '#12345678',
      '#FFFFFF\n',
      ' #ffffff',
      'transparent',
      'url(https://example.invalid)',
      'var(--sniptale-color-accent)',
      '#FFFFFF',
      '#FFFFFE',
    ].map((accent) => ({ accent })),
  ];
  for (const patch of badValues) {
    const value = { ...pair, light: { selected: 'neutral', overrides: { warm: patch } } };
    expect(parseInterfacePalette(value)).toBeNull();
  }
});

it('rejects a damaged old focus color even when it passes on the new selection', () => {
  const light = { selected: 'nature', overrides: { nature: { focus: '#838383' } } };
  const pair = { ...defaultInterfacePalette(), light };
  expect(parseInterfacePalette(pair)).toEqual(pair);
  expect(parseInterfacePalette({ ...pair, schemaVersion: 1 })).toBeNull();
});

it('keeps the previous base exclusive to nonempty Nature and Warm edits', () => {
  const pair = defaultInterfacePalette();
  for (const family of ['nature', 'warm', 'sniptale', 'neutral']) {
    const overrides = { [family]: { border: '#123456', legacy: true } };
    const edited = { ...pair, light: { ...pair.light, overrides } };
    expect(parseInterfacePalette({ ...edited, schemaVersion: 1 })).toBeNull();
    if (family === 'warm' || family === 'nature') {
      expect(parseInterfacePalette(edited)).toEqual(edited);
    } else {
      expect(parseInterfacePalette(edited)).toBeNull();
    }
  }
  for (const nature of [{ legacy: true }, { legacy: 1, border: '#123456' }]) {
    const light = { ...pair.light, overrides: { nature } };
    expect(parseInterfacePalette({ ...pair, light })).toBeNull();
  }
});
