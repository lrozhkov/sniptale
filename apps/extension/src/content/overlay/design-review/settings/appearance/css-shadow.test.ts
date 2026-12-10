import { describe, expect, it } from 'vitest';
import {
  createDefaultBoxShadow,
  parseCssBoxShadow,
  resolveCssBoxShadow,
  serializeCssBoxShadow,
} from './css-shadow';

describe('css shadow helpers', () => {
  it('parses box shadow lengths and keeps the remaining value as color', () => {
    expect(parseCssBoxShadow('0 8px 18px 0 rgba(0, 0, 0, 0.2)')).toEqual({
      blur: '18px',
      color: 'rgba(0, 0, 0, 0.2)',
      spread: '0px',
      x: '0px',
      y: '8px',
    });
  });

  it('normalizes none and unsupported values for the structured field', () => {
    expect(resolveCssBoxShadow('none').mode).toBe('none');
    expect(resolveCssBoxShadow('inset 0 0 4px red').mode).toBe('unsupported');
  });

  it('parses browser computed color-first and modern rgb forms', () => {
    expect(parseCssBoxShadow('rgba(0, 0, 0, 0.2) 0px 8px 18px 0px')).toEqual(
      createDefaultBoxShadow()
    );
    expect(parseCssBoxShadow('rgb(0 0 0 / 0.2) -1px 2px')).toEqual({
      x: '-1px',
      y: '2px',
      blur: '0px',
      spread: '0px',
      color: 'rgb(0 0 0 / 0.2)',
    });
    expect(parseCssBoxShadow('0px 2px red, 0px 3px blue')).toBeNull();
    expect(parseCssBoxShadow('red 0px 2px inset')).toBeNull();
    expect(parseCssBoxShadow('  rgba(0, 0, 0, 0.2) 0px 8px 18px 0px  ')).toEqual(
      createDefaultBoxShadow()
    );
    expect(parseCssBoxShadow('rgba(0, 0, 0, 0.2 0px 8px')).toBeNull();
    expect(parseCssBoxShadow('rgba(0, 0, 0, 0.2)) 0px 8px')).toBeNull();
  });

  it('serializes the structured shadow model in CSS order', () => {
    expect(serializeCssBoxShadow(createDefaultBoxShadow())).toBe(
      '0px 8px 18px 0px rgba(0, 0, 0, 0.2)'
    );
  });
});
