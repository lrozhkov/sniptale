import { expect, it } from 'vitest';
import { getFontFamilyOptions } from './options';

it('keeps custom computed font family available as current select options', () => {
  expect(getFontFamilyOptions('Custom Display')[0]).toEqual({
    label: 'Custom Display',
    value: 'Custom Display',
  });
});

it('presents font families as names while preserving their CSS stack values', () => {
  expect(getFontFamilyOptions('')[0]).toEqual({
    label: 'Arial',
    value: 'Arial, sans-serif',
  });
  expect(getFontFamilyOptions('"Family, Display", serif')[0]).toEqual({
    label: 'Family, Display',
    value: '"Family, Display", serif',
  });
  expect(getFontFamilyOptions('"Custom Display", serif')[0]).toEqual({
    label: 'Custom Display',
    value: '"Custom Display", serif',
  });
});

it('does not duplicate built-in options with different casing', () => {
  const options = getFontFamilyOptions('arial, sans-serif');
  expect(options).toHaveLength(getFontFamilyOptions('').length);
  expect(options.find((option) => option.label === 'Arial')?.value).toBe('arial, sans-serif');
});
