import { readFileSync } from 'node:fs';
import { parse } from 'postcss';
import { describe, expect, it } from 'vitest';

import {
  normalizePaletteHex,
  PALETTE_FAMILIES,
  paletteContrast,
  paletteDecision,
  paletteIssues,
  resolvePalette,
  type PaletteColors,
} from '../../../contracts/settings/palette-colors';
import { paletteStyle } from '../../../ui/theme';
import { DESIGN_TOKEN_GROUPS } from './token-groups';

const stylesheet = parse(readFileSync('packages/ui/src/styles/design-tokens.css', 'utf8'));

function themeTokens(theme: 'dark' | 'light') {
  const tokens = new Map<string, string>();
  stylesheet.walkRules((rule) => {
    if (
      !rule.selectors.includes(':host') &&
      !rule.selectors.includes(`:host([data-theme='${theme}'])`)
    )
      return;
    rule.walkDecls((decl) => {
      tokens.set(decl.prop, decl.value);
    });
  });
  return tokens;
}

function tokenHex(tokens: ReadonlyMap<string, string>, role: string) {
  let name = '--sniptale-color-' + role;
  const visited = new Set<string>();
  while (!visited.has(name)) {
    visited.add(name);
    const value = tokens.get(name) ?? '';
    const reference = /^var\((--[\w-]+)\)$/u.exec(value)?.[1];
    if (reference) {
      name = reference;
      continue;
    }
    const full = value.length === 4 ? value.replace(/[a-f0-9]/giu, '$&$&') : value;
    const hex = normalizePaletteHex(full);
    if (!hex) throw new Error('Unresolved color ' + name);
    return hex;
  }
  throw new Error('Cyclic color ' + name);
}

const colorRoles: Record<keyof PaletteColors, string> = {
  canvas: 'surface-canvas',
  panel: 'surface-panel',
  hover: 'surface-hover',
  field: 'field',
  fieldHover: 'field-hover',
  border: 'field-border',
  focus: 'field-focus',
  selected: 'field-selected',
  text: 'text-interface',
  strong: 'text-primary-strong',
  secondary: 'text-secondary',
  muted: 'text-muted',
  dim: 'text-dim',
  danger: 'text-danger',
  warning: 'text-warning',
  onAccent: 'text-on-accent',
  accent: 'accent',
  emphasis: 'accent-emphasis',
};

function over(base: string, tint: string, alpha: number) {
  const channel = (color: string, start: number) =>
    Number.parseInt(color.slice(start, start + 2), 16);
  return (
    '#' +
    [1, 3, 5]
      .map((i) =>
        Math.round(channel(base, i) * (1 - alpha) + channel(tint, i) * alpha)
          .toString(16)
          .padStart(2, '0')
      )
      .join('')
  );
}

function successSurface(tokens: ReadonlyMap<string, string>, base: string) {
  const value = tokens.get('--sniptale-color-success-soft') ?? '';
  const parts = /^rgba\((\d+), (\d+), (\d+), (0\.\d+)\)$/u.exec(value);
  if (!parts) throw new Error('Unresolved success surface ' + value);
  return over(
    base,
    '#' +
      parts
        .slice(1, 4)
        .map((n) => Number(n).toString(16).padStart(2, '0'))
        .join(''),
    Number(parts[4])
  );
}

describe('design token groups registry', () => {
  it('points every token group at the final shared UI token stylesheet', () => {
    expect(new Set(DESIGN_TOKEN_GROUPS.map((group) => group.source))).toEqual(
      new Set(['@sniptale/ui/styles/design-tokens'])
    );
  });

  it.each(['dark', 'light'] as const)(
    'uses the same complete %s palette inputs for CSS and the runtime',
    (mode) => {
      const tokens = themeTokens(mode);
      const declared = [...tokens.keys()]
        .filter((name) => name.startsWith('--sniptale-palette-' + mode + '-'))
        .sort();
      for (const family of PALETTE_FAMILIES) {
        const colors = resolvePalette(mode, family);
        const inputs = paletteStyle(mode, colors);
        expect(Object.keys(inputs).sort()).toEqual(declared);
        const applied = new Map([...tokens, ...Object.entries(inputs)]);
        for (const role of Object.keys(colorRoles) as (keyof PaletteColors)[]) {
          expect(tokenHex(applied, colorRoles[role]), family + ' ' + role).toBe(colors[role]);
        }
      }
    }
  );

  it.each(['dark', 'light'] as const)(
    'matches the authored %s scale without JavaScript',
    (mode) => {
      const tokens = themeTokens(mode);
      const resolved = resolvePalette(mode, 'sniptale');
      for (const role of Object.keys(colorRoles) as (keyof PaletteColors)[]) {
        const name = colorRoles[role];
        const input =
          '--sniptale-palette-' +
          mode +
          '-' +
          role.replace(/[A-Z]/gu, (letter) => '-' + letter.toLowerCase());
        expect(tokens.get('--sniptale-color-' + name)).toBe('var(' + input + ')');
        expect(tokenHex(tokens, name)).toBe(resolved[role]);
      }
      expect(tokenHex(tokens, 'accent-fill')).toBe(resolved.accent);
    }
  );

  it('detects a missing input and a cycle in the selected scheme', () => {
    const tokens = themeTokens('dark');
    tokens.delete('--sniptale-palette-dark-text');
    expect(() => tokenHex(tokens, 'text-primary')).toThrow('Unresolved');
    tokens.set('--sniptale-palette-dark-text', 'var(--sniptale-color-text-primary)');
    expect(() => tokenHex(tokens, 'text-primary')).toThrow('Cyclic');
  });

  it.each(['dark', 'light'] as const)('keeps small text readable in %s mode', (theme) => {
    const tokens = themeTokens(theme);
    const contrast = (text: string, background: string) => {
      const a = tokenHex(tokens, text);
      const b = tokenHex(tokens, background);
      expect(paletteContrast(a, b), text + ' on ' + background).toBeGreaterThanOrEqual(4.5);
    };
    for (const text of ['text-dim', 'text-danger', 'text-warning']) {
      for (const background of [
        'surface-canvas',
        'surface-panel',
        'surface-hover',
        'field',
        'field-hover',
      ]) {
        contrast(text, background);
      }
    }
    expect(tokens.get('--sniptale-control-selection-text')).toBe(
      'var(--sniptale-color-text-on-accent)'
    );
    contrast('text-on-accent', 'accent');
  });

  it('keeps fullscreen playback readable independently of the page color scheme', () => {
    const source = 'apps/extension/src/composition/library-preview/video-player.css';
    const styles = parse(readFileSync(source, 'utf8'));
    const controls = "[data-ui='gallery.preview.player.controls']";
    const fullscreen = controls + "[data-fullscreen='true']";
    const values = new Map<string, string>();
    styles.walkRules((rule) => {
      if (!rule.selectors.includes(fullscreen)) return;
      rule.walkDecls(/^--sniptale-player-primary-/u, (decl) => {
        values.set(decl.prop, decl.value);
      });
    });
    const color = (key: string) => {
      const value = values.get('--sniptale-player-primary-' + key);
      const hex = normalizePaletteHex(value);
      if (!hex) throw new Error('Missing fixed fullscreen color for ' + key);
      return hex;
    };
    for (const background of ['bg', 'bg-hover']) {
      expect(paletteContrast(color('fg'), color(background))).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keeps marker counts and outlines readable without recoloring authored flags', () => {
    const file = 'apps/extension/src/composition/video-review/structure.css';
    const styles = parse(readFileSync(file, 'utf8'));
    const value = (selector: string, property: string) => {
      let result = '';
      styles.walkRules((rule) => {
        if (!rule.selectors.includes(selector)) return;
        rule.walkDecls(property, (decl) => {
          result = decl.value;
        });
      });
      return result;
    };
    for (const surface of ['.story-rail', '.story-popover', '.structure-panel']) {
      expect(value(surface, '--story-ink'), surface).toBe('var(--sniptale-color-text-primary)');
    }
    expect(value('.story-flag sup', 'color')).toBe('var(--story-ink)');
    expect(value('.story-flag sup', 'line-height')).toBe('1');
    const flags = ['.story-flag svg', '.story-row svg[data-ink]', '.story-meta svg[data-ink]'];
    for (const selector of flags) {
      expect(value(selector, 'stroke'), selector).toBe('var(--story-ink)');
    }
    expect(value('.story-swatch span', 'outline')).toBe('1px solid var(--story-ink)');
    expect(value('.story-swatch span', 'background')).toBe('currentColor');
    const check = value('.story-swatch svg', 'color');
    const markers = {
      blue: '#719ef4',
      teal: '#48c4aa',
      gold: '#eab64d',
      rose: '#e47892',
      violet: '#af8af2',
    };
    for (const [name, color] of Object.entries(markers)) {
      const selector = `:is(.story-swatch, .story-flag, svg)[data-ink='${name}']`;
      expect(value(selector, 'color'), name).toBe(color);
      expect(paletteContrast(check, color), name).toBeGreaterThanOrEqual(3);
    }
  });

  it('keeps shared status text readable on palette surfaces', () => {
    for (const mode of ['light', 'dark'] as const) {
      const tokens = themeTokens(mode);
      expect(tokenHex(tokens, 'refine')).toBe('#8B5CF6');
      expect(tokenHex(tokens, 'signal-danger')).toBe(mode === 'light' ? '#E11D48' : '#EF4444');
      expect(tokenHex(tokens, 'signal-warning')).toBe(mode === 'light' ? '#D97706' : '#F59E0B');
      for (const family of PALETTE_FAMILIES) {
        const colors = resolvePalette(mode, family);
        for (const role of ['danger', 'warning'] as const) {
          tokens.set(`--sniptale-palette-${mode}-${role}`, colors[role]);
          expect(tokenHex(tokens, role)).toBe(colors[role]);
        }
        for (const status of ['danger', 'warning', 'success']) {
          const ink = tokenHex(tokens, status);
          for (const key of [
            'canvas',
            'panel',
            'hover',
            'field',
            'fieldHover',
            'selected',
          ] as const) {
            const ratio = paletteContrast(ink, colors[key]);
            expect(ratio, `${mode} ${family} ${status} on ${key}`).toBeGreaterThanOrEqual(4.5);
          }
        }
      }
    }
  });

  it('keeps success readable at both ends of the allowed range and on translucent surfaces', () => {
    for (const mode of ['light', 'dark'] as const) {
      const tokens = themeTokens(mode);
      const ink = tokenHex(tokens, 'success');
      const forbidden = mode === 'light' ? '#000000' : '#FFFFFF';
      const allowed = mode === 'light' ? '#FFFFFF' : '#000000';
      for (const family of PALETTE_FAMILIES) {
        const colors = resolvePalette(mode, family);
        // No second range of backgrounds can meet the danger threshold beyond this endpoint.
        const limit = paletteContrast(colors.danger, forbidden);
        expect(limit).toBeLessThan(4.5);
        expect(paletteContrast(ink, forbidden)).toBeLessThanOrEqual(limit);
        expect(paletteContrast(colors.danger, allowed)).toBeGreaterThanOrEqual(4.5);
        expect(paletteContrast(ink, allowed)).toBeGreaterThanOrEqual(4.5);
        for (const base of [colors.panel, colors.field, colors.canvas]) {
          expect(paletteContrast(ink, successSurface(tokens, base))).toBeGreaterThanOrEqual(4.5);
          for (const alpha of [0.06, 0.08, 0.1]) {
            expect(paletteContrast(ink, over(base, ink, alpha))).toBeGreaterThanOrEqual(4.5);
          }
        }
      }
    }
  });

  it('checks the success badge on the expanded group for a valid high-luminance dark profile', () => {
    const tokens = themeTokens('dark');
    const ink = tokenHex(tokens, 'success');
    const colors = resolvePalette('dark', 'warm', {
      accent: '#FF9AFF',
      text: '#FF9AFF',
      canvas: '#215739',
      secondary: '#FFFFFF',
      panel: '#004E20',
      field: '#005708',
      hover: '#000000',
      selected: '#000000',
      focus: '#FFFFFF',
    });
    expect(paletteIssues('dark', colors)).toEqual([]);
    const classes = readFileSync('apps/extension/src/settings/section-surface/classes.ts', 'utf8');
    expect(classes).toContain(
      'bg-[color:color-mix(in_srgb,var(--sniptale-color-success)_12%,transparent)]'
    );
    expect(tokens.get('--sniptale-disclosure-fill')?.replace(/\s+/gu, '')).toBe(
      'color-mix(insrgb,var(--sniptale-color-field)82%,var(--sniptale-color-surface-panel))'
    );
    const disclosure = over(colors.panel, colors.field, 0.82);
    expect(paletteContrast(ink, over(disclosure, ink, 0.12))).toBeGreaterThanOrEqual(4.5);
  });

  it('checks both luminance ranges and the actual success layers before accepting a warning', () => {
    const luminance = (ink: string) => (paletteContrast(ink, '#000000') - 1) / 20;
    for (const mode of ['light', 'dark'] as const) {
      const tokens = themeTokens(mode);
      const success = tokenHex(tokens, 'success');
      for (const family of PALETTE_FAMILIES) {
        const colors = resolvePalette(mode, family);
        const danger = luminance(colors.danger) + 0.05;
        const darkestLight = 3 * danger - 0.05;
        const brightestDark = danger / 3 - 0.05;
        if (mode === 'light') {
          // On the second branch even black text cannot reach 3:1 in the required direction.
          expect((brightestDark + 0.05) / 0.05).toBeLessThan(3);
          expect((darkestLight + 0.05) / (luminance(success) + 0.05)).toBeGreaterThan(3);
        } else {
          expect(darkestLight).toBeGreaterThan(1);
          expect((luminance(success) + 0.05) / (brightestDark + 0.05)).toBeGreaterThan(3);
        }
        const allowed = resolvePalette(mode, family, {
          secondary: mode === 'light' ? '#737373' : '#969696',
        });
        expect(paletteDecision(mode, allowed)).toBe('warning');
        for (const base of [allowed.panel, allowed.field, allowed.canvas]) {
          for (const alpha of [0.06, 0.08, 0.1]) {
            expect(paletteContrast(success, over(base, success, alpha))).toBeGreaterThanOrEqual(3);
          }
        }
        // Force failures to compare the model's actual mixes with independently decoded CSS.
        const panel = mode === 'light' ? '#676730' : '#A49780';
        const field = mode === 'light' ? '#778978' : '#ABCDEF';
        const failures = paletteIssues(mode, { ...colors, panel, field }).filter(
          (issue) => issue.foreground === 'success'
        );
        const ratio = (key: string) => failures.find((issue) => issue.background === key)?.ratio;
        expect(ratio('successSoft')).toBeCloseTo(
          paletteContrast(success, successSurface(tokens, panel)),
          10
        );
        const badge = over(over(panel, field, 0.82), success, 0.12);
        expect(ratio('successBadge')).toBeCloseTo(paletteContrast(success, badge), 10);
      }
    }
  });

  it('keeps transparency, hue and marker colors independent of the selected palette', () => {
    const dark = themeTokens('dark');
    const light = themeTokens('light');
    for (const [name, pattern] of [
      ['--sniptale-swatch-checkerboard', /^conic-gradient\(/u],
      ['--sniptale-hue-range-gradient', /^linear-gradient\(/u],
      ['--sniptale-color-marker-ink', /^#/u],
      ['--sniptale-color-marker-shadow', /^#/u],
      ['--sniptale-color-swatch-edge', /^#/u],
    ] as const) {
      const value = dark.get(name) ?? '';
      expect(value, name).toMatch(pattern);
      expect(value, name).not.toContain('var(');
      expect(light.get(name), name).toBe(value);
    }
    const picker = parse(readFileSync('apps/extension/src/ui/color-selector/picker.css', 'utf8'));
    const checker = new Set<string>();
    picker.walkRules('.sniptale-picker-checker', (rule) => {
      rule.walkDecls('background-image', (decl) => {
        checker.add(decl.value);
      });
    });
    expect([...checker]).toEqual(['var(--sniptale-swatch-checkerboard)']);
  });

  it('keeps the active picker format on the same selected surface in portals and shadow hosts', () => {
    const css = parse(readFileSync('apps/extension/src/ui/color-selector/picker.css', 'utf8'));
    const backgrounds = new Set<string>();
    css.walkDecls('--sniptale-picker-selected', (decl) => {
      backgrounds.add(decl.value);
    });
    expect([...backgrounds]).toEqual(['var(--sniptale-color-field-selected)']);
  });
});
