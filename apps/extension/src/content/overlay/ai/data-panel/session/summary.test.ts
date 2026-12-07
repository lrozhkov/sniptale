import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildSelectedDataProjection } from './payload';
import type { ParsedDOMTree } from '@sniptale/runtime-contracts/dom-tree';
import {
  getAllPayloadLeafCounts,
  getDataSpoilerSummary,
  getPayloadLeafCounts,
  getSelectionCoverage,
} from './summary';

const { translateMock } = vi.hoisted(() => ({
  translateMock: vi.fn((key: string) => {
    const messages: Record<string, string> = {
      'aiModal.dataSummaryAllPrefix': 'All ',
      'aiModal.dataSummaryAllSuffix': ' selected',
      'aiModal.dataSummaryNone': 'None selected',
      'aiModal.dataSummarySomeMiddle': ' of ',
      'aiModal.dataSummarySomePrefix': 'Selected ',
      'aiModal.dataSummarySomeSuffix': ' fields',
    };
    return messages[key] ?? key;
  }),
}));

vi.mock('../../../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../platform/i18n')>()),

  translate: translateMock,
}));

const sampleTreeData = {
  context: 'Issue details',
  title: 'AI picker',
  structure: [
    {
      children: [
        {
          id: 'field-1',
          label: 'Status',
          selected: true,
          type: 'field',
          value: 'Open',
          valueType: 'string',
        },
        {
          headers: ['Name', 'Role'],
          id: 'table-1',
          rows: [
            {
              data: { Name: 'Alice', Role: 'Owner' },
              id: 'row-1',
              selected: true,
            },
          ],
          selected: true,
          type: 'table',
        },
      ],
      id: 'section-1',
      selected: true,
      title: 'Section',
      type: 'section',
    },
  ],
} as unknown as ParsedDOMTree;

beforeEach(() => {
  translateMock.mockClear();
});

describe('getDataSpoilerSummary', () => {
  it('returns translated empty, partial, and full summaries', () => {
    expect(getDataSpoilerSummary(null, new Map())).toBe('');

    const unselectedState = new Map([
      ['field-1', { expanded: true, id: 'field-1', selected: false }],
      ['row-1', { expanded: true, id: 'row-1', selected: false }],
    ]);
    expect(getDataSpoilerSummary(sampleTreeData, unselectedState)).toBe('None selected');

    const partialState = new Map([
      ['field-1', { expanded: true, id: 'field-1', selected: true }],
      ['row-1', { expanded: true, id: 'row-1', selected: false }],
    ]);
    expect(getDataSpoilerSummary(sampleTreeData, partialState)).toBe('Selected 1 of 3 fields');

    const allState = new Map([
      ['field-1', { expanded: true, id: 'field-1', selected: true }],
      ['row-1', { expanded: true, id: 'row-1', selected: true }],
    ]);
    expect(getDataSpoilerSummary(sampleTreeData, allState)).toBe('All 3 selected');
  });
});

it('counts actual sent fields and cells and derives mixed coverage when columns are excluded', () => {
  const tree = sampleTreeData;
  const state = new Map(
    ['field-1', 'row-1'].map((id) => [id, { id, expanded: true, selected: true }])
  );
  const excluded = new Map([['table-1', ['Role']]]);
  const counts = getPayloadLeafCounts(buildSelectedDataProjection(excluded, tree, state));
  const total = getAllPayloadLeafCounts(tree);
  const available = getAllPayloadLeafCounts(tree, excluded);
  const coverage = getSelectionCoverage(tree, total, counts, available);
  expect(coverage.get('row-1')).toEqual({ total: 2, selected: 1, available: 1 });
  expect(coverage.get('section-1')).toEqual({ total: 3, selected: 2, available: 2 });
  expect(getDataSpoilerSummary(tree, state, excluded)).toBe('Selected 2 of 3 fields');
  excluded.set('table-1', ['Role', 'Name']);
  const empty = getPayloadLeafCounts(buildSelectedDataProjection(excluded, tree, state));
  expect(empty.has('row-1')).toBe(false);
  expect(getDataSpoilerSummary(tree, state, excluded)).toBe('Selected 1 of 3 fields');
});
