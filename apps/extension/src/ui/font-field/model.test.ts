import { expect, it } from 'vitest';
import { bundledFonts, type FontEntry } from '../../workflows/fonts/catalog';
import { previewFontWeight, selectedFontEmphasis } from './emphasis';
import { fontRows, previewPhrase, quickName } from './model';

function example(digest: string, style: string, weight: number): FontEntry {
  return {
    id: `face-file-${digest.repeat(64)}`,
    fullName: 'Example ' + style,
    family: 'Example',
    style,
    source: 'file',
    format: 'otf',
    incarnation: 'one',
    embedding: true,
    notice: '',
    license: '',
    minWeight: weight,
    maxWeight: weight,
    italic: false,
  };
}

it('keeps favorites ahead without extra groups and disambiguates only collisions', () => {
  const fonts = [...bundledFonts, example('a', 'Regular', 400), example('b', 'Regular', 400)];
  const rows = fontRows(fonts, ['face-marck'], '', 'face-golos', 400, false);
  expect(rows[0]?.key).toBe('face-marck');
  expect(rows[0]?.label).toBe('Marck Script');
  expect(rows.filter((row) => row.label.startsWith('Example')).map((row) => row.label)).toEqual([
    'Example · aaaaaa',
    'Example · bbbbbb',
  ]);
});

it('matches a compatible style or an explicit style search without duplicating a family', () => {
  const fonts = [example('a', 'Regular', 400), example('b', 'Bold', 700)];
  const rows = fontRows(fonts, ['face-file-' + 'a'.repeat(64)], '', '', 680, false);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ pinned: true, font: { style: 'Bold' } });
  expect(fontRows(fonts, [], 'regular', '', 700, false)[0]?.font.style).toBe('Regular');
  expect(previewPhrase('  Пример\n    заголовка')).toBe('Пример заголовка');
});

it('keeps recognizable preset names and distinguishes an installed family from a file', () => {
  expect(quickName('mono')).toBe(quickName('monospace'));
  expect(quickName('handwritten')).toBe(quickName('cursive'));
  expect(quickName('legacy')).toBe('Arial');
  for (const [preset, name] of [
    ['golos', 'Golos Text'],
    ['literata', 'Literata'],
    ['oswald', 'Oswald'],
    ['jetbrains-mono', 'JetBrains Mono'],
  ])
    expect(quickName(preset)).toBe(name);
  const local: FontEntry = {
    ...example('b', 'Regular', 400),
    source: 'system',
    postscriptName: 'TestInstalled',
  };
  const entries = [local, example('a', 'Regular', 400)];
  const rows = fontRows(entries, [], '', '', 400, false);
  expect(new Set(rows.map((row) => row.label)).size).toBe(2);
  expect(fontRows(entries, [], 'installed', '', 400, false).map((row) => row.key)).toEqual([
    'TestInstalled',
  ]);
});

it('matches variable weight previews to the stored toggle or numeric weight', () => {
  const light = { minWeight: 400, maxWeight: 500, italic: false };
  const heavy = { minWeight: 600, maxWeight: 800, italic: false };
  expect(previewFontWeight('bold', light)).toBe(400);
  expect(previewFontWeight('normal', heavy)).toBe(700);
  expect(previewFontWeight(700, light)).toBe(500);
  expect(previewFontWeight(400, heavy)).toBe(600);
  expect(previewFontWeight(650, heavy)).toBe(650);
});

it('preserves supported weight and patches only unavailable emphasis on selection', () => {
  const current = { fontStyle: 'normal', fontWeight: 'bold' } as const;
  expect(selectedFontEmphasis(current, { minWeight: 300, maxWeight: 700, italic: false })).toEqual(
    {}
  );
  expect(selectedFontEmphasis(current, { minWeight: 400, maxWeight: 400, italic: true })).toEqual({
    fontWeight: 'normal',
    fontStyle: 'italic',
  });
  expect(
    selectedFontEmphasis(
      { ...current, fontWeight: 'normal' },
      { minWeight: 700, maxWeight: 800, italic: false }
    )
  ).toEqual({ fontWeight: 'bold' });
});
