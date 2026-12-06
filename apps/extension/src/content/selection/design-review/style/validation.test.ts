// @vitest-environment jsdom

import { expect, it } from 'vitest';
import { validateCssDeclaration } from './validation';

it('normalizes an allowed direct CSS declaration', () => {
  const element = document.createElement('div');
  expect(validateCssDeclaration(element, { property: 'color', value: '#ff0000' })).toEqual(
    expect.objectContaining({
      property: 'color',
      source: 'inspector',
      status: 'valid',
      value: 'rgb(255, 0, 0)',
    })
  );
});

it('rejects URL and CSS variable payloads', () => {
  const element = document.createElement('div');
  expect(validateCssDeclaration(element, { property: 'box-shadow', value: 'url(x)' }).status).toBe(
    'invalid'
  );
  expect(
    validateCssDeclaration(element, { property: 'color', value: 'var(--host-color)' }).status
  ).toBe('invalid');
});

it('validates integer and auto z-index values and rejects invalid ones', () => {
  const element = document.createElement('div');
  expect(validateCssDeclaration(element, { property: 'z-index', value: 'auto' })).toMatchObject({
    status: 'valid',
    value: 'auto',
  });
  expect(validateCssDeclaration(element, { property: 'z-index', value: '-2' })).toMatchObject({
    status: 'valid',
    value: '-2',
  });
  expect(validateCssDeclaration(element, { property: 'z-index', value: '1.5' }).status).toBe(
    'invalid'
  );
  expect(validateCssDeclaration(element, { property: 'z-index', value: '10px' }).status).toBe(
    'invalid'
  );
});
