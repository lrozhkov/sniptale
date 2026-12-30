import { expect, it } from 'vitest';
import { getNextColorSelectorFormatMode, isOpaqueHexInput } from './types';

it('cycles color selector format modes in order and wraps to hex', () => {
  expect(getNextColorSelectorFormatMode('hex')).toBe('rgb');
  expect(getNextColorSelectorFormatMode('rgb')).toBe('hsl');
  expect(getNextColorSelectorFormatMode('hsl')).toBe('hex');
});

it('accepts only six opaque hex digits with an optional leading hash', () => {
  for (const raw of ['#Ab34eF', '000000', '#ffffff']) expect(isOpaqueHexInput(raw)).toBe(true);
  for (const raw of [
    '',
    '#123',
    '#1234',
    '#11223380',
    '112233ff',
    '##abcdef',
    ' #112233',
    '#112233 ',
    '#12345z',
    'transparent',
  ]) {
    expect(isOpaqueHexInput(raw)).toBe(false);
  }
});
