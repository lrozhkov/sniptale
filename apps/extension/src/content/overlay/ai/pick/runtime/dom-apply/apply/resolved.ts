import type {
  AIEditChange,
  FieldNode,
  ParsedDOMTree,
  TableRow,
} from '@sniptale/runtime-contracts/dom-tree';
import { findFieldElementById } from '../../target-resolution/field-search';
import { findTableRowElementById } from '../../target-resolution/table-row-search';
import { applyResolvedFieldChange } from './field-change';
import { applyResolvedTableRowChange } from './table-row-change';
import { resolveTableEditHistoryTargets } from '../table';

export type ResolvedAiChange =
  | {
      type: 'field';
      change: Extract<AIEditChange, { type: 'field' }>;
      element: HTMLElement;
      node: FieldNode;
    }
  | {
      type: 'tableRow';
      change: Extract<AIEditChange, { type: 'tableRow' }>;
      element: HTMLElement;
      node: TableRow;
    };

/** Resolve before history captures stable locators (which replace transient parser IDs). */
export function resolveAiChanges(
  tree: ParsedDOMTree,
  changes: AIEditChange[]
): Array<ResolvedAiChange | null> {
  return changes.map((change) => {
    if (change.type === 'field') {
      const target = findFieldElementById(change.fieldId, tree);
      return target ? { type: 'field', change, ...target } : null;
    }
    const target = findTableRowElementById(change.rowId, tree);
    return target ? { type: 'tableRow', change, ...target } : null;
  });
}

export function applyResolvedAiChanges(resolved: Array<ResolvedAiChange | null>) {
  let appliedCount = 0;
  for (const target of resolved) {
    if (!target?.element.isConnected) continue;
    const applied =
      target.type === 'field'
        ? applyResolvedFieldChange(target, target.change)
        : applyResolvedTableRowChange(target, target.change);
    if (applied) appliedCount += 1;
  }
  return { appliedCount, notFoundCount: resolved.length - appliedCount };
}

export function collectResolvedAiHistoryTargets(resolved: Array<ResolvedAiChange | null>) {
  return [
    ...new Set(
      resolved.flatMap((target) => {
        if (!target?.element.isConnected) return [];
        if (target.type === 'field') return [target.element];
        return resolveTableEditHistoryTargets(
          target.element,
          target.node,
          Object.keys(target.change.columnEdits)
        );
      })
    ),
  ];
}
