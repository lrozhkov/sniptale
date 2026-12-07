import { translate } from '../../../../../platform/i18n';
import type { ParsedDOMTree } from '@sniptale/runtime-contracts/dom-tree';
import type { TreeNodeState } from '../types';
import type { EditableAiDataProjection } from '../../../../parser/dom-tree-parser/ai/editable-format';
import { buildSelectedDataProjection } from './payload';
import { getAIModalTreeNodeIds } from '../tree/filter';

export type SelectionCoverage = { selected: number; total: number; available: number };

export function getPayloadLeafCounts(
  payload: EditableAiDataProjection | null
): Map<string, number> {
  const counts = new Map<string, number>();
  if (!payload) return counts;
  payload.f.forEach(({ id }) => counts.set(id, 1));
  payload.t.forEach(({ r }) =>
    r.forEach(({ id, new: values }) => {
      const count = Object.keys(values).length;
      if (count) counts.set(id, count);
    })
  );
  return counts;
}

export function getAllPayloadLeafCounts(
  tree: ParsedDOMTree,
  excluded = new Map<string, string[]>()
) {
  const columnSelection = new Map<string, string[]>();
  tree.structure.forEach((section) =>
    section.children.forEach((child) => {
      if (child.type === 'table') columnSelection.set(child.id, excluded.get(child.id) ?? []);
    })
  );
  const state = new Map(
    getAIModalTreeNodeIds(tree).map((id) => [id, { id, expanded: true, selected: true }])
  );
  return getPayloadLeafCounts(buildSelectedDataProjection(columnSelection, tree, state));
}

export function getSelectionCoverage(
  tree: ParsedDOMTree,
  all: Map<string, number>,
  selected: Map<string, number>,
  available = all
) {
  const result = new Map<string, SelectionCoverage>();
  const leaf = (id: string) => {
    const count = {
      selected: selected.get(id) ?? 0,
      total: all.get(id) ?? 0,
      available: available.get(id) ?? 0,
    };
    result.set(id, count);
    return count;
  };
  const sum = (id: string, counts: SelectionCoverage[]) => {
    const count = counts.reduce(
      (a, b) => ({
        selected: a.selected + b.selected,
        total: a.total + b.total,
        available: a.available + b.available,
      }),
      { selected: 0, total: 0, available: 0 }
    );
    result.set(id, count);
    return count;
  };
  tree.structure.forEach((section) =>
    sum(
      section.id,
      section.children.map((child) =>
        child.type === 'field'
          ? leaf(child.id)
          : sum(
              child.id,
              child.rows.map((row) => leaf(row.id))
            )
      )
    )
  );
  return result;
}

export function getDataSpoilerSummary(
  treeData: ParsedDOMTree | null,
  treeState: Map<string, TreeNodeState>,
  excluded = new Map<string, string[]>(),
  selectedCounts?: Map<string, number>,
  allCounts?: Map<string, number>
) {
  if (!treeData) return '';
  const all = allCounts ?? getAllPayloadLeafCounts(treeData);
  const effectiveCounts =
    selectedCounts ??
    getPayloadLeafCounts(buildSelectedDataProjection(excluded, treeData, treeState));
  const total = [...all.values()].reduce((a, b) => a + b, 0);
  const selected = [...effectiveCounts.values()].reduce((a, b) => a + b, 0);
  if (total === 0) return '';
  if (selected === 0) return translate('aiModal.dataSummaryNone');
  if (selected === total)
    return [
      translate('aiModal.dataSummaryAllPrefix'),
      total,
      translate('aiModal.dataSummaryAllSuffix'),
    ].join('');
  return [
    translate('aiModal.dataSummarySomePrefix'),
    selected,
    translate('aiModal.dataSummarySomeMiddle'),
    total,
    translate('aiModal.dataSummarySomeSuffix'),
  ].join('');
}
