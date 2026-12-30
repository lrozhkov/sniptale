import { expect, it } from 'vitest';
import {
  legacyReviewTextAppearance,
  parseReviewTextAppearance,
  reviewTextCssColor,
  textAppearanceField,
} from './text-appearance';
import { parseReviewTextTemplate, reviewBuiltinTextTemplates } from './text-templates';

it('round trips a library title through a template without relying on local file availability', () => {
  const template = reviewBuiltinTextTemplates.clean;
  const appearance = {
    ...template.appearance,
    family: `face-file-${'d'.repeat(64)}`,
    weight: 375,
  };
  expect(parseReviewTextTemplate({ ...template, appearance })?.appearance).toEqual(appearance);
  expect(parseReviewTextAppearance(legacyReviewTextAppearance)).toEqual(legacyReviewTextAppearance);
  expect(parseReviewTextAppearance({ ...appearance, family: 'golos' })).toBeNull();
  for (const weight of [0, 1001, 359.5]) {
    expect(parseReviewTextAppearance({ ...appearance, weight })).toBeNull();
  }
  for (const family of ['Arial', 'face-file-bad', 'face-golos", serif']) {
    expect(parseReviewTextAppearance({ ...appearance, family })).toBeNull();
  }
});

it('keeps title formatting controls independent of the selected library face', () => {
  const style = { ...legacyReviewTextAppearance, family: 'face-oswald' as const };
  const field = (key: string) => textAppearanceField(key, style);
  expect(field('weight')).toMatchObject({ min: 1, max: 1000, step: 1 });
  expect(textAppearanceField('weight', { ...style, family: 'oswald' })).toMatchObject({
    min: 200,
    max: 700,
  });
  expect(field('family')).toMatchObject({ values: expect.arrayContaining(['oswald']) });
  expect(field('align')).toMatchObject({ values: ['left', 'center', 'right'] });
  expect(field('background.mode')).toMatchObject({ values: ['none', 'block', 'marker'] });
  expect(field('background.radius')).toMatchObject({ reason: 'background-disabled' });
  const background = { ...style.background, mode: 'marker' as const };
  expect(textAppearanceField('background.radius', { ...style, background })).toMatchObject({
    reason: 'requires-block',
  });
  expect(field('shadow.enabled')).toMatchObject({ active: true, values: [true, false] });
  expect(field('shadow.color')).toMatchObject({ active: false, reason: 'shadow-disabled' });
  expect(field('outline.width')).toMatchObject({ active: true, min: 0, max: 0.25 });
  expect(field('outline.color')).toMatchObject({ active: true, format: '#RRGGBB' });
  expect(reviewTextCssColor('#0a10ff', 0.5)).toBe('rgba(10, 16, 255, 0.5)');
});
