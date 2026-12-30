import { describe, expect, it } from 'vitest';
import {
  PALETTE_FAMILIES,
  PALETTE_FIELDS,
  normalizePaletteHex,
  contrastDecision,
  paletteDecision,
  paletteContrast,
  paletteIssues,
  resolvePalette,
  suggestPaletteColor,
} from './palette-colors';

describe('interface palette scales', () => {
  // Captured from the original scales with only the canvas and panel overridden.
  it.each([
    {
      mode: 'light',
      family: 'nature',
      expected: {
        accent: '#17654C',
        canvas: '#EBEDEF',
        panel: '#FFFFFF',
        text: '#192E25',
        secondary: '#4C5C55',
        field: '#F5F6F5',
        border: '#DBDEDC',
        hover: '#F4F5F4',
        selected: '#E3EDEA',
        focus: '#377B65',
        fieldHover: '#EBEDEC',
        strong: '#11281D',
        muted: '#5A6963',
        dim: '#606E68',
        emphasis: '#0D4C37',
        onAccent: '#FFFFFF',
        danger: '#AF203B',
        warning: '#804500',
      },
    },
    {
      mode: 'light',
      family: 'warm',
      expected: {
        accent: '#934019',
        canvas: '#EBEDEF',
        panel: '#FFFFFF',
        text: '#30271F',
        secondary: '#5E5750',
        field: '#F6F5F5',
        border: '#DEDCDB',
        hover: '#F5F4F4',
        selected: '#F2E8E3',
        focus: '#A25B39',
        fieldHover: '#EDECEB',
        strong: '#221911',
        muted: '#6B645E',
        dim: '#706963',
        emphasis: '#773415',
        onAccent: '#FFFFFF',
        danger: '#AF1937',
        warning: '#814606',
      },
    },
    {
      mode: 'dark',
      family: 'nature',
      expected: {
        accent: '#74E2C1',
        canvas: '#121315',
        panel: '#242527',
        text: '#E6F0EE',
        secondary: '#BFC7C6',
        field: '#303133',
        border: '#464849',
        hover: '#353739',
        selected: '#314340',
        focus: '#69C8AB',
        fieldHover: '#383A3B',
        strong: '#F5FFFC',
        muted: '#B3BAB9',
        dim: '#AEB5B5',
        emphasis: '#A6F3DD',
        onAccent: '#242527',
        danger: '#FF9C97',
        warning: '#F6CA84',
      },
    },
    {
      mode: 'dark',
      family: 'warm',
      expected: {
        accent: '#FFB387',
        canvas: '#121315',
        panel: '#242527',
        text: '#F6ECE4',
        secondary: '#CCC4BE',
        field: '#313132',
        border: '#494747',
        hover: '#373738',
        selected: '#473C36',
        focus: '#E09F7A',
        fieldHover: '#3A393A',
        strong: '#FFF9F3',
        muted: '#BFB7B2',
        dim: '#BAB3AD',
        emphasis: '#FFCAA9',
        onAccent: '#242527',
        danger: '#FFA69D',
        warning: '#F5CF84',
      },
    },
  ] as const)(
    'matches recalculated neutral surfaces for $family in $mode',
    ({ family, mode, expected }) => {
      expect(resolvePalette(mode, family)).toEqual(expected);
    }
  );

  it.each(
    PALETTE_FAMILIES.flatMap((family) =>
      (['light', 'dark'] as const).map((mode) => ({ family, mode }))
    )
  )('checks preset contrast and scale for $family in $mode', ({ family, mode }) => {
    const colors = resolvePalette(mode, family);
    expect(Object.keys(colors)).toHaveLength(18);
    for (const value of Object.values(colors)) expect(normalizePaletteHex(value)).toBe(value);
    expect(paletteIssues(mode, colors)).toEqual([]);
    for (const field of PALETTE_FIELDS) {
      expect(resolvePalette(mode, family, { [field]: colors[field] })).toEqual(colors);
    }
  });

  it('checks the unrounded ratio and direction independently', () => {
    expect(paletteContrast('#000000', '#FFFFFF')).toBe(21);
    expect(paletteContrast('#FFFFFF', '#777777')).toBeLessThan(4.5);
    expect(paletteContrast('#FFFFFF', '#767676')).toBeGreaterThan(4.5);
    const wrongMode = paletteIssues('light', resolvePalette('dark', 'sniptale'));
    expect(wrongMode).toContainEqual(
      expect.objectContaining({ foreground: 'text', background: 'panel', reversed: true })
    );
  });

  it('classifies all pairs before display rounding', () => {
    const decision = (ratio: number, minimum = 4.5, reversed = false) =>
      contrastDecision({ ratio, minimum, reversed });
    expect(decision(4.50001)).toBe('pass');
    expect(decision(4.5)).toBe('pass');
    expect(decision(4.49999)).toBe('warning');
    expect(decision(3.00001)).toBe('warning');
    expect(decision(3)).toBe('warning');
    expect(decision(2.99999)).toBe('blocked');
    expect(decision(3, 3)).toBe('pass');
    expect(decision(2.99999, 3)).toBe('blocked');
    expect(decision(10, 4.5, true)).toBe('blocked');
    expect(decision(Number.NaN)).toBe('blocked');
    const example = resolvePalette('light', 'nature', { legacy: true, accent: '#2A765A' });
    const [worst] = paletteIssues('light', example);
    expect(worst?.ratio).toBeCloseTo(4.499645945117201, 12);
    expect(paletteDecision('light', example)).toBe('warning');
    const mixed = { ...example, focus: example.selected };
    expect(paletteIssues('light', mixed)[0]).toMatchObject({ foreground: 'focus', ratio: 1 });
    expect(paletteDecision('light', mixed)).toBe('blocked');
    expect(paletteDecision('light', resolvePalette('dark', 'sniptale'))).toBe('blocked');
    expect(paletteDecision('dark', resolvePalette('dark', 'warm'))).toBe('pass');
  });

  it.each(['dark', 'light'] as const)(
    'derives only unedited roles in %s and resets to the preset',
    (mode) => {
      const original = resolvePalette(mode, 'nature');
      const changed = resolvePalette(mode, 'nature', {
        panel: '#333333',
        text: '#EEEEEE',
        accent: '#825A80',
      });
      for (const key of [
        'field',
        'hover',
        'border',
        'secondary',
        'strong',
        'fieldHover',
        'selected',
        'focus',
        'emphasis',
        'dim',
        'muted',
      ] as const) {
        expect(changed[key], key).not.toBe(original[key]);
      }
      const explicit = {
        field: '#425664',
        selected: '#31405B',
        secondary: '#AABBCC',
        border: '#345678',
        focus: '#ABCDEF',
        hover: '#213844',
      };
      expect(
        resolvePalette(mode, 'nature', {
          ...explicit,
          accent: '#123456',
          text: '#FFFFFF',
          panel: '#112233',
        })
      ).toMatchObject(explicit);
      expect(resolvePalette(mode, 'nature', {})).toEqual(original);
    }
  );

  it('keeps label contrast and suggests a readable shade without changing the saved choice', () => {
    expect(resolvePalette('light', 'sniptale', { accent: '#AAAAAA' }).onAccent).toBe('#000000');
    expect(resolvePalette('dark', 'sniptale', { accent: '#111111' }).onAccent).toBe('#FFFFFF');
    const overrides = { accent: '#E7C693' };
    const next = suggestPaletteColor('light', 'warm', overrides, 'accent');
    expect(next).toMatch(/^#[A-F0-9]{6}$/u);
    expect(paletteIssues('light', resolvePalette('light', 'warm', { accent: next! }))).toEqual([]);
    expect(overrides.accent).toBe('#E7C693');
    expect(suggestPaletteColor('dark', 'neutral', {}, 'accent')).toBe(
      resolvePalette('dark', 'neutral').accent
    );
    expect(
      suggestPaletteColor('dark', 'nature', { text: '#000000', panel: '#000000' }, 'accent')
    ).toBeNull();
    expect(suggestPaletteColor('dark', 'nature', { accent: '#000000' }, 'accent')).not.toBeNull();
    expect(suggestPaletteColor('light', 'warm', { accent: '#FFFFFF' }, 'accent')).not.toBeNull();
  });

  it.each(['light', 'dark'] as const)('checks status text on each editable %s surface', (mode) => {
    for (const family of PALETTE_FAMILIES) {
      const colors = resolvePalette(mode, family);
      for (const background of [
        'canvas',
        'panel',
        'field',
        'fieldHover',
        'hover',
        'selected',
      ] as const) {
        for (const foreground of ['danger', 'warning'] as const) {
          const issues = paletteIssues(mode, { ...colors, [foreground]: colors[background] });
          expect(issues).toContainEqual({
            foreground,
            background,
            ratio: 1,
            minimum: 4.5,
            reversed: false,
          });
        }
      }
    }
  });

  it('keeps failing focus, labels and status surfaces visible in diagnostics', () => {
    const c = resolvePalette('dark', 'neutral');
    const bad = paletteIssues('dark', {
      ...c,
      focus: c.selected,
      onAccent: c.accent,
      danger: c.panel,
      warning: c.panel,
    });
    expect(bad).toContainEqual(
      expect.objectContaining({ foreground: 'focus', background: 'selected', minimum: 3, ratio: 1 })
    );
    for (const background of ['accent', 'dangerSoft', 'warningSoft']) {
      expect(bad.some((pair) => pair.background === background)).toBe(true);
    }
  });
});
