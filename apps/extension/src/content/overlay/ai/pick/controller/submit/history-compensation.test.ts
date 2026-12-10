// @vitest-environment jsdom

import { afterEach, expect, it } from 'vitest';
import { createAiApplyCompensation } from './history-compensation';

afterEach(() => document.body.replaceChildren());

it('reverses repeated text writes and exact removed child nodes without rewriting markup', () => {
  const target = document.createElement('div');
  const label = document.createTextNode('Original label');
  const nested = document.createElement('span');
  const original = document.createTextNode('Original body');
  nested.append(original);
  target.append(label, nested);
  document.body.append(target);

  const journal = createAiApplyCompensation([target]);
  label.nodeValue = 'Updated label';
  label.nodeValue = 'Second label';
  nested.replaceChildren('Updated body');
  target.removeChild(nested);
  journal.finish();
  const host = document.createElement('i');
  host.textContent = 'External sibling';
  target.append(host);

  expect(journal.rollback()).toBe(true);
  expect(target.childNodes[0]).toBe(label);
  expect(label.nodeValue).toBe('Original label');
  expect(target.childNodes[1]).toBe(nested);
  expect(nested.firstChild).toBe(original);
  expect(target.lastChild).toBe(host);
});

it('leaves externally reparented nodes untouched and compensates independent targets', () => {
  const first = document.createElement('div');
  const second = document.createElement('div');
  const external = document.createElement('div');
  const originalFirst = document.createTextNode('One');
  const originalSecond = document.createTextNode('Two');
  first.append(originalFirst);
  second.append(originalSecond);
  document.body.append(first, second, external);

  const journal = createAiApplyCompensation([first, second]);
  first.textContent = 'Edited one';
  second.textContent = 'Edited two';
  journal.finish();
  external.append(originalFirst);

  expect(journal.rollback()).toBe(false);
  expect(first.textContent).toBe('Edited one');
  expect(external.firstChild).toBe(originalFirst);
  expect(second.firstChild).toBe(originalSecond);
});
