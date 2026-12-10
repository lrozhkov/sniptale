// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { initializeContentUiRoots } from '../../../platform/dom-host';
import { isReviewCheckRootAvailable } from './scope';

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

it('admits a live root and rejects detached or documentless roots', () => {
  const target = document.createElement('section');
  document.body.append(target);
  expect(isReviewCheckRootAvailable(target)).toBe(true);
  target.remove();
  expect(isReviewCheckRootAvailable(target)).toBe(false);
  const foreign = document.implementation.createHTMLDocument();
  expect(isReviewCheckRootAvailable(foreign.body)).toBe(false);
});

it.each(['hidden', 'inert', 'aria-hidden'])('rejects a %s composed ancestor', (attribute) => {
  const host = document.createElement('section');
  const target = document.createElement('p');
  document.body.append(host);
  host.attachShadow({ mode: 'open' }).append(target);
  expect(isReviewCheckRootAvailable(target)).toBe(true);
  host.setAttribute(attribute, attribute === 'aria-hidden' ? 'true' : '');
  expect(isReviewCheckRootAvailable(target)).toBe(false);
  host.removeAttribute(attribute);
  expect(isReviewCheckRootAvailable(target)).toBe(true);
});

it.each([
  ['display', 'none'],
  ['visibility', 'hidden'],
  ['visibility', 'collapse'],
])('rejects ancestor styling %s:%s', (property, value) => {
  const parent = document.createElement('div');
  const target = document.createElement('p');
  document.body.append(parent);
  parent.append(target);
  parent.style.setProperty(property, value);
  expect(isReviewCheckRootAvailable(target)).toBe(false);
});

it('rejects the registered extension-owned host and UI roots', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const shadow = host.attachShadow({ mode: 'open' });
  initializeContentUiRoots(shadow);
  const target = document.createElement('button');
  shadow.append(target);
  expect(isReviewCheckRootAvailable(host)).toBe(false);
  expect(isReviewCheckRootAvailable(target)).toBe(false);
});

it('admits a connected same-origin iframe root and rejects it after frame removal', () => {
  const frame = document.createElement('iframe');
  document.body.append(frame);
  const target = frame.contentDocument!.createElement('section');
  frame.contentDocument!.body.append(target);
  expect(isReviewCheckRootAvailable(target)).toBe(true);
  frame.remove();
  expect(isReviewCheckRootAvailable(target)).toBe(false);
});

it('fails closed for deep ancestry and inaccessible style reads', () => {
  let current = document.createElement('section');
  document.body.append(current);
  for (let depth = 0; depth < 128; depth += 1) {
    const next = document.createElement('div');
    current.append(next);
    current = next;
  }
  expect(isReviewCheckRootAvailable(current)).toBe(false);
  const target = document.createElement('p');
  document.body.append(target);
  vi.spyOn(window, 'getComputedStyle').mockImplementationOnce(() => {
    throw new Error('Unavailable realm');
  });
  expect(isReviewCheckRootAvailable(target)).toBe(false);
});
