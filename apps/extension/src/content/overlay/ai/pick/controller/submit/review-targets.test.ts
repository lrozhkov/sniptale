// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { ParsedDOMTree } from '@sniptale/runtime-contracts/dom-tree';
import { createAiPendingReview } from './review';
import {
  bindAiPendingReview,
  captureAiReviewSelection,
  getBoundReviewedChanges,
} from './review-targets';

const payload = JSON.stringify({
  i: 'Update',
  f: [{ id: 'field-1', n: 'Status', c: 'Pending', new: '' }],
  t: [],
});
const response = {
  changes: [{ type: 'field' as const, fieldId: 'field-1', fieldName: 'Status', newValue: 'Ready' }],
  errors: [],
};
const tree: ParsedDOMTree = {
  context: 'test',
  title: 'Page',
  structure: [
    {
      type: 'section',
      id: 'section-1',
      title: 'Status',
      children: [
        {
          type: 'field',
          id: 'field-1',
          label: 'Status',
          value: 'Pending',
          valueType: 'string',
          selector: 'p',
          targetRef: {
            realmId: 'document',
            sniptaleId: 'field-1',
            selectors: ['p'],
            anchorStrategy: 'sniptale',
            editable: true,
          },
        },
      ],
    },
  ],
};

function createTarget() {
  const target = document.createElement('p');
  target.dataset['sniptaleId'] = 'field-1';
  target.textContent = 'Pending';
  document.body.append(target);
  return target;
}

afterEach(() => document.body.replaceChildren());

describe('bound AI review targets', () => {
  it('binds the selected live target and refuses substitution after it is replaced', () => {
    const original = createTarget();
    const selection = captureAiReviewSelection(tree, payload);
    const review = bindAiPendingReview(createAiPendingReview(tree, payload, response), selection);
    expect(review.view.items).toHaveLength(1);
    expect(getBoundReviewedChanges(review, [0])[0]?.element).toBe(original);
    original.replaceWith(original.cloneNode(true));
    expect(getBoundReviewedChanges(review, [0])).toEqual([null]);
  });

  it('omits a target modified while waiting for a provider and refuses changes made during review', () => {
    const original = createTarget();
    const selection = captureAiReviewSelection(tree, payload);
    const draft = createAiPendingReview(tree, payload, response);
    const review = bindAiPendingReview(draft, selection);
    original.textContent = 'Changed locally';
    expect(bindAiPendingReview(draft, selection).view).toEqual({ items: [], issueCount: 1 });
    expect(getBoundReviewedChanges(review, [0])).toEqual([null]);
  });

  it('does not admit a live target whose value already changed before the request', () => {
    const original = createTarget();
    original.textContent = 'Changed before Send';
    const selection = captureAiReviewSelection(tree, payload);
    const review = bindAiPendingReview(createAiPendingReview(tree, payload, response), selection);
    expect(review.view).toEqual({ items: [], issueCount: 1 });
  });

  it('does not bind an ambiguous selector when the original anchor is missing', () => {
    const original = createTarget();
    original.removeAttribute('data-sniptale-id');
    document.body.append(original.cloneNode(true));
    expect(captureAiReviewSelection(tree, payload).size).toBe(0);
  });

  it('binds a unique exact narrative value instead of the first broad selector match', () => {
    const unrelated = document.createElement('p');
    unrelated.textContent = 'Unrelated';
    document.body.append(unrelated);
    const original = createTarget();
    original.removeAttribute('data-sniptale-id');
    const selection = captureAiReviewSelection(tree, payload);
    const review = bindAiPendingReview(createAiPendingReview(tree, payload, response), selection);
    expect(getBoundReviewedChanges(review, [0])[0]?.element).toBe(original);
  });
});
