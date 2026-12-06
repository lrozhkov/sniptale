import { expect, it } from 'vitest';
import { normalizeTypographyCssMetric, stepTypographyCssMetric } from './metrics';

it('steps multipliers, percentages and lengths without changing CSS units', () => {
  expect(stepTypographyCssMetric('line-height', '1.37', 1)).toBe('1.42');
  expect(stepTypographyCssMetric('line-height', '120%', -1)).toBe('115%');
  expect(stepTypographyCssMetric('line-height', '24px', 1)).toBe('25px');
  expect(stepTypographyCssMetric('line-height', '1.5rem', -1)).toBe('1.45rem');
  expect(stepTypographyCssMetric('letter-spacing', '-0.25em', -1)).toBe('-0.26em');
  expect(stepTypographyCssMetric('letter-spacing', '0px', -1)).toBe('-0.1px');
});

it('does not invent values for keywords, CSS expressions, or invalid domains', () => {
  for (const value of ['calc(1em + 2px)', 'var(--spacing)', '', 'auto', '10abc']) {
    expect(stepTypographyCssMetric('line-height', value, 1)).toBeNull();
    expect(stepTypographyCssMetric('letter-spacing', value, -1)).toBeNull();
  }
  expect(stepTypographyCssMetric('line-height', '0', -1)).toBeNull();
  expect(stepTypographyCssMetric('line-height', 'normal', 1)).toBeNull();
  expect(stepTypographyCssMetric('letter-spacing', 'normal', -1)).toBe('-0.1px');
  expect(stepTypographyCssMetric('letter-spacing', '0', 1)).toBe('0.1px');
  expect(stepTypographyCssMetric('letter-spacing', '10%', 1)).toBeNull();
});

it('accepts signed and leading-dot decimals without consuming malformed suffixes', () => {
  expect(stepTypographyCssMetric('line-height', '+.5EM', 1)).toBe('0.55EM');
  expect(stepTypographyCssMetric('letter-spacing', '1.px', -1)).toBe('0.9px');
  for (const value of ['.', '+.', '1.2.3px', '1 px', '1e2px', '1px%']) {
    expect(stepTypographyCssMetric('line-height', value, 1)).toBeNull();
  }
  expect(stepTypographyCssMetric('line-height', '9'.repeat(20_000) + 'px', 1)).toBeNull();
});

it('uses pixels for plain letter spacing and preserves line-height multipliers and authored units', () => {
  expect(normalizeTypographyCssMetric('letter-spacing', '2.5')).toBe('2.5px');
  expect(normalizeTypographyCssMetric('letter-spacing', '-0.3em')).toBe('-0.3em');
  expect(normalizeTypographyCssMetric('line-height', '1.25')).toBe('1.25');
  expect(stepTypographyCssMetric('letter-spacing', '2', 1)).toBe('2.1px');
});
