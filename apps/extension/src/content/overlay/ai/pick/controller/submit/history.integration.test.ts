// @vitest-environment jsdom

import { afterEach, expect, it, vi } from 'vitest';
import type { ParsedDOMTree } from '@sniptale/runtime-contracts/dom-tree';
import type {
  FrameSessionSnapshot,
  PagePreparationHistoryBridge,
  PagePreparationSessionSnapshot,
} from '../../../../../parser/page-preparation/history';
import { pagePreparationHistory } from '../../../../../parser/page-preparation/history';
import { clearAllSniptaleIds } from '../../../../../platform/frame';
import { setSniptaleId } from '../../../../../parser/dom-utils/dom-helpers';
import {
  DEFAULT_BLUR_SETTINGS,
  DEFAULT_BORDER_PRESET,
  DEFAULT_FOCUS_SETTINGS,
} from '../../../../../../features/highlighter/style/defaults';
import { createBrowserAnnotationSession } from '../../../../../parser/page-preparation/annotations/session';
import { applyAiChangesWithHistory } from './history';

function createFrameSessionSnapshot(): FrameSessionSnapshot {
  return {
    frames: [],
    globalEffectMode: 'border',
    globalStepBadgeSettings: { autoMode: true },
    sessionBorderPreset: DEFAULT_BORDER_PRESET,
    sessionBlurSettings: DEFAULT_BLUR_SETTINGS,
    sessionCalloutStyle: null,
    sessionFocusSettings: DEFAULT_FOCUS_SETTINGS,
    sessionStepBadgeTemplate: null,
    stepBadgeOrder: [],
  };
}

const annotationSession = createBrowserAnnotationSession();
const snapshot: PagePreparationSessionSnapshot = {
  annotations: annotationSession.captureSnapshot(),
  frameSession: createFrameSessionSnapshot(),
};

const bridge: PagePreparationHistoryBridge = {
  applySnapshot: () => undefined,
  captureSnapshot: () => structuredClone(snapshot),
};

afterEach(() => {
  vi.restoreAllMocks();
  pagePreparationHistory.clear();
  pagePreparationHistory.unregisterBridge(bridge);
  document.body.replaceChildren();
});

it('restores applied AI text through toolbar history after parser ids are cleaned', () => {
  const link = document.createElement('a');
  link.id = 'target';
  link.textContent = 'Before';
  document.body.append(link);
  const tree = {
    context: 'test',
    title: 'Page',
    structure: [
      {
        children: [
          {
            id: 'field-1',
            label: 'Status',
            selected: true,
            selector: '#target',
            type: 'field',
            value: 'Before',
            valueType: 'string',
          },
        ],
        id: 'section-1',
        selected: true,
        title: 'Section',
        type: 'section',
      },
    ],
  } satisfies ParsedDOMTree;
  pagePreparationHistory.registerBridge(bridge);

  applyAiChangesWithHistory(tree, [
    { fieldId: 'field-1', fieldName: 'Status', newValue: 'After', type: 'field' },
  ]);
  setSniptaleId(link, 'field-1-next-pass');
  clearAllSniptaleIds();

  expect(link.textContent).toBe('After');
  expect(pagePreparationHistory.getState().canUndo).toBe(true);
  pagePreparationHistory.undo();
  expect(link.textContent).toBe('Before');
});

it('applies a plain table cell using its resolved row while history rebinds the transient ID', () => {
  const table = document.createElement('table');
  table.innerHTML =
    '<thead><tr><th>Service</th><th>Status</th></tr></thead>' +
    '<tbody><tr><td>First</td><td>Healthy</td></tr><tr><td>Second</td><td>Pending</td></tr></tbody>';
  document.body.append(table);
  const row = table.querySelectorAll('tbody tr')[1] as HTMLElement;
  setSniptaleId(row, 'row-2');
  const tree = {
    context: 'test',
    title: 'Page',
    structure: [
      {
        id: 'section-1',
        type: 'section',
        title: 'Inventory',
        children: [
          {
            type: 'table',
            id: 'table-1',
            headers: ['Service', 'Status'],
            rows: [
              {
                id: 'row-2',
                selected: true,
                selector: 'tr',
                targetRef: {
                  realmId: 'document',
                  sniptaleId: 'row-2',
                  selectors: ['tr'],
                  anchorStrategy: 'sniptale',
                  editable: true,
                },
                data: { Service: 'Second', Status: 'Pending' },
              },
            ],
          },
        ],
      },
    ],
  } satisfies ParsedDOMTree;
  pagePreparationHistory.registerBridge(bridge);

  const result = applyAiChangesWithHistory(tree, [
    { type: 'tableRow', rowId: 'row-2', columnEdits: { Status: 'Complete' } },
  ]);

  expect(result.appliedCount).toBe(1);
  expect(result.notFoundCount).toBe(0);
  expect(table.querySelectorAll('tbody td')[1]?.textContent).toBe('Healthy');
  expect(table.querySelectorAll('tbody td')[3]?.textContent).toBe('Complete');
  pagePreparationHistory.undo();
  expect(table.querySelectorAll('tbody td')[3]?.textContent).toBe('Pending');
});

function createRollbackField() {
  const link = document.createElement('a');
  link.id = 'rollback-field';
  const strong = document.createElement('strong');
  strong.append(document.createTextNode('Before'));
  link.append(strong);
  document.body.append(link);
  const tree = {
    context: 'test',
    title: 'Page',
    structure: [
      {
        id: 'section',
        type: 'section',
        title: 'Section',
        selected: true,
        children: [
          {
            id: 'field',
            label: 'Status',
            selected: true,
            selector: '#rollback-field',
            type: 'field',
            value: 'Before',
            valueType: 'string',
          },
        ],
      },
    ],
  } satisfies ParsedDOMTree;
  const apply = () =>
    applyAiChangesWithHistory(tree, [
      { fieldId: 'field', fieldName: 'Status', newValue: 'After', type: 'field' },
    ]);
  return { link, strong, originalText: strong.firstChild, apply };
}

it('refuses before changing any DOM when no history transaction can begin', () => {
  const { link, originalText, strong, apply } = createRollbackField();
  expect(() => apply()).toThrow('transaction was refused');
  expect(link.innerHTML).toBe('<strong>Before</strong>');
  expect(strong.firstChild).toBe(originalText);
  expect(pagePreparationHistory.getState().canUndo).toBe(false);
});

it.each(['refused', 'throw'] as const)(
  'compensates exact original nodes on commit %s',
  (failure) => {
    pagePreparationHistory.registerBridge(bridge);
    const { link, originalText, strong, apply } = createRollbackField();
    vi.spyOn(pagePreparationHistory, 'commitTransaction').mockImplementationOnce(() => {
      expect(strong.textContent).toBe('After');
      // An unrelated author edit while committing must survive compensation.
      link.append(document.createTextNode(' host update'));
      if (failure === 'throw') throw new Error('commit exception');
      return false;
    });
    expect(() => apply()).toThrow(failure === 'throw' ? 'commit exception' : 'commit was refused');
    expect(strong.firstChild).toBe(originalText);
    expect(link.innerHTML).toBe('<strong>Before</strong> host update');
    expect(pagePreparationHistory.getState().canUndo).toBe(false);
  }
);

it('does not overwrite host changes to the exact newly applied text on refusal', () => {
  pagePreparationHistory.registerBridge(bridge);
  const { strong, apply } = createRollbackField();
  vi.spyOn(pagePreparationHistory, 'commitTransaction').mockImplementationOnce(() => {
    strong.firstChild!.nodeValue = 'External replacement';
    return false;
  });
  expect(() => apply()).toThrow('compensation was incomplete');
  expect(strong.textContent).toBe('External replacement');
  expect(pagePreparationHistory.getState().canUndo).toBe(false);
});

function createMixedMarkupBatch(unsafeValueType: 'string' | 'image') {
  const safe = document.createElement('p');
  safe.id = 'safe';
  safe.textContent = 'Safe before';
  const unsafe = document.createElement('p');
  unsafe.id = 'unsafe';
  const original = document.createElement('mark');
  original.textContent = 'Unsafe before';
  unsafe.append(original);
  document.body.append(safe, unsafe);
  const tree = {
    context: 'test',
    title: 'Page',
    structure: [
      {
        id: 'section',
        type: 'section',
        title: 'Section',
        selected: true,
        children: [
          {
            id: 'safe-field',
            type: 'field',
            label: 'Safe',
            selected: true,
            selector: '#safe',
            value: 'Safe before',
            valueType: 'string',
          },
          {
            id: 'unsafe-field',
            type: 'field',
            label: 'Unsafe',
            selected: true,
            selector: '#unsafe',
            value: 'Unsafe before',
            valueType: unsafeValueType,
          },
        ],
      },
    ],
  } satisfies ParsedDOMTree;
  const apply = () =>
    applyAiChangesWithHistory(tree, [
      { type: 'field', fieldId: 'safe-field', fieldName: 'Safe', newValue: 'Safe after' },
      { type: 'field', fieldId: 'unsafe-field', fieldName: 'Unsafe', newValue: 'Unsafe after' },
    ]);
  return { safe, unsafe, original, apply };
}

it('compensates the complete batch if any actually changed markup cannot be replayed', () => {
  pagePreparationHistory.registerBridge(bridge);
  const { safe, unsafe, original, apply } = createMixedMarkupBatch('string');
  const originalText = original.firstChild;
  expect(() => apply()).toThrow('history cannot restore losslessly');
  expect(safe.textContent).toBe('Safe before');
  expect(unsafe.firstChild).toBe(original);
  expect(original.firstChild).toBe(originalText);
  expect(unsafe.innerHTML).toBe('<mark>Unsafe before</mark>');
  expect(pagePreparationHistory.getState().canUndo).toBe(false);
});

it('does not gate unchanged unsafe markup that the canonical apply skips', () => {
  pagePreparationHistory.registerBridge(bridge);
  const { safe, unsafe, original, apply } = createMixedMarkupBatch('image');
  apply();
  expect(safe.textContent).toBe('Safe after');
  expect(unsafe.firstChild).toBe(original);
  expect(unsafe.textContent).toBe('Unsafe before');
  pagePreparationHistory.undo();
  expect(safe.textContent).toBe('Safe before');
  expect(unsafe.firstChild).toBe(original);
});
