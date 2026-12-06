import type { AIEditChange, ParsedDOMTree } from '@sniptale/runtime-contracts/dom-tree';
import { parseAllowlistedAiEditablePayload } from './payload';

export interface AiReviewItem {
  id: number;
  label: string;
  before: string;
  after: string;
}

export interface AiReviewView {
  items: AiReviewItem[];
  issueCount: number;
}

export interface AiPendingReview {
  view: AiReviewView;
  treeData: ParsedDOMTree;
  changes: AIEditChange[];
}

function readEditablePayload(selectedData: string) {
  return parseAllowlistedAiEditablePayload(selectedData) ?? { f: [], t: [] };
}

export function aiReviewChangeKey(change: AIEditChange): string {
  return change.type === 'field'
    ? JSON.stringify(['field', change.fieldId])
    : JSON.stringify(['cell', change.rowId, Object.keys(change.columnEdits)[0]]);
}

export function enumerateSelectedAiTargets(selectedData: string): AIEditChange[] {
  const payload = readEditablePayload(selectedData);
  return [
    ...payload.f.map((field) => ({
      type: 'field' as const,
      fieldId: field.id,
      fieldName: field.n,
      newValue: field.c,
    })),
    ...payload.t.flatMap((table) =>
      table.r.flatMap((row) =>
        Object.keys(row.new).map((column) => ({
          type: 'tableRow' as const,
          rowId: row.id,
          columnEdits: { [column]: row.d[column] ?? '' },
        }))
      )
    ),
  ];
}

/** A response may only propose edits to fields and cells in the actual allowlisted request. */
export function createAiPendingReview(
  treeData: ParsedDOMTree,
  selectedData: string,
  response: { changes: AIEditChange[]; errors: string[] }
): AiPendingReview {
  const payload = readEditablePayload(selectedData);
  const fields = new Map(payload.f.map((field) => [field.id, field]));
  const rows = new Map(
    payload.t.flatMap((table) =>
      table.r.map((row, index) => [row.id, { row, table, index }] as const)
    )
  );
  const items: AiReviewItem[] = [];
  const changes: AIEditChange[] = [];
  const seen = new Set<string>();
  let issueCount = response.errors.length;

  const add = (key: string, label: string, before: string, after: string, change: AIEditChange) => {
    if (seen.has(key)) {
      issueCount += 1;
      return;
    }
    seen.add(key);
    if (before === after) return;
    items.push({ id: changes.length, label, before, after });
    changes.push(change);
  };

  for (const change of response.changes) {
    if (change.type === 'field') {
      const field = fields.get(change.fieldId);
      if (!field) {
        issueCount += 1;
        continue;
      }
      add(JSON.stringify(['field', field.id]), field.n, field.c, change.newValue, {
        ...change,
        fieldName: field.n,
      });
      continue;
    }
    const target = rows.get(change.rowId);
    if (!target) {
      issueCount += 1;
      continue;
    }
    for (const [column, value] of Object.entries(change.columnEdits)) {
      if (!Object.hasOwn(target.row.new, column)) {
        issueCount += 1;
        continue;
      }
      const before = target.row.d[column] ?? '';
      add(
        JSON.stringify(['cell', change.rowId, column]),
        `${target.table.ttl} · #${target.index + 1} · ${column}`,
        before,
        value,
        { type: 'tableRow', rowId: change.rowId, columnEdits: { [column]: value } }
      );
    }
  }
  return { treeData, changes, view: { items, issueCount } };
}

export function selectAiReviewedChanges(review: AiPendingReview, itemIds: readonly number[]) {
  const selected = new Set(itemIds);
  return review.changes.filter((_change, index) => selected.has(index));
}
