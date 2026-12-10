import { describe, expect, it } from 'vitest';
import type { ParsedDOMTree } from '@sniptale/runtime-contracts/dom-tree';
import { createAiPendingReview, selectAiReviewedChanges } from './review';

const treeData: ParsedDOMTree = { context: 'test', title: 'Inventory', structure: [] };
const selectedData = JSON.stringify({
  i: 'Update inventory',
  f: [{ id: 'f1', n: 'Title', c: 'Before', new: '' }],
  t: [{ ttl: 'Inventory', r: [{ id: 'r1', d: { Name: 'Old', Count: '1' }, new: { Name: '' } }] }],
});

describe('AI edit review', () => {
  it('creates separate review rows from selected fields and table cells using request values', () => {
    const review = createAiPendingReview(treeData, selectedData, {
      changes: [
        { type: 'field', fieldId: 'f1', fieldName: 'Wrong label', newValue: 'After' },
        { type: 'tableRow', rowId: 'r1', columnEdits: { Name: 'New', Count: '2' } },
      ],
      errors: [],
    });
    expect(review.view.items).toEqual([
      { id: 0, label: 'Title', before: 'Before', after: 'After' },
      { id: 1, label: 'Inventory · #1 · Name', before: 'Old', after: 'New' },
      { id: 2, label: 'Inventory · #1 · Count', before: '1', after: '2' },
    ]);
    expect(review.treeData).toBe(treeData);
    expect(selectAiReviewedChanges(review, [2, 0, 2, 99])).toEqual([
      { type: 'field', fieldId: 'f1', fieldName: 'Title', newValue: 'After' },
      { type: 'tableRow', rowId: 'r1', columnEdits: { Count: '2' } },
    ]);
  });

  it('omits unknown targets, excluded columns, duplicate edits and unchanged values', () => {
    const review = createAiPendingReview(treeData, selectedData, {
      changes: [
        { type: 'field', fieldId: 'f2', fieldName: 'Other', newValue: 'Not selected' },
        { type: 'field', fieldId: 'f1', fieldName: 'Title', newValue: 'Before' },
        { type: 'field', fieldId: 'f1', fieldName: 'Title', newValue: 'Duplicate' },
        { type: 'tableRow', rowId: 'r2', columnEdits: { Count: '4' } },
        { type: 'tableRow', rowId: 'r1', columnEdits: { 'Other column': 'Not selected' } },
      ],
      errors: ['One malformed item'],
    });
    expect(review.view).toEqual({ items: [], issueCount: 5 });
    expect(selectAiReviewedChanges(review, [0])).toEqual([]);
  });
});
