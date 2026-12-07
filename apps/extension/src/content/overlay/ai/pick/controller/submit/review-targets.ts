import type { AIEditChange, ParsedDOMTree } from '@sniptale/runtime-contracts/dom-tree';
import {
  collectResolvedAiHistoryTargets,
  resolveAiChanges,
  type ResolvedAiChange,
} from '../../runtime/dom-apply/apply/resolved';
import { aiReviewChangeKey, enumerateSelectedAiTargets, type AiPendingReview } from './review';

type MutationBaseline = { element: HTMLElement; markup: string; value: string | null };
type TargetBinding = { target: ResolvedAiChange; baselines: MutationBaseline[] };
type AiReviewSelection = ReadonlyMap<string, TargetBinding>;
export type BoundAiPendingReview = AiPendingReview & { selection: AiReviewSelection };

function readValue(element: HTMLElement): string | null {
  return 'value' in element && typeof element.value === 'string' ? element.value : null;
}

function normalizeText(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

function matchesSelectedSnapshot(target: ResolvedAiChange, elements: HTMLElement[]): boolean {
  const expected =
    target.change.type === 'field'
      ? target.change.newValue
      : Object.values(target.change.columnEdits)[0];
  if (expected === undefined || elements.length !== 1) return false;
  const element = elements[0]!;
  return normalizeText(readValue(element) ?? element.textContent ?? '') === normalizeText(expected);
}

function resolveExactReviewTarget(target: ResolvedAiChange): ResolvedAiChange | null {
  const reference = target.node.targetRef;
  const actual = target.element.getAttribute('data-sniptale-id');
  if (actual && (actual === reference?.sniptaleId || actual === target.node.id)) return target;
  if (target.type !== 'field') return null;
  // Narrative fields may reference a block whose parser marker was replaced in another pass.
  // A broad selector on its own is not sufficient: require a unique exact snapshot value.
  const expected = normalizeText(target.node.value);
  if (!expected) return null;
  const selectors = new Set(
    [...(reference?.selectors ?? []), target.node.selector].filter(Boolean)
  );
  const matches = new Set<HTMLElement>();
  const root = target.element.getRootNode();
  if (!('querySelectorAll' in root)) return null;
  for (const selector of selectors) {
    try {
      for (const candidate of (root as Document | ShadowRoot).querySelectorAll<HTMLElement>(
        selector!
      )) {
        if (
          candidate.isConnected &&
          normalizeText(readValue(candidate) ?? candidate.textContent ?? '') === expected
        )
          matches.add(candidate);
      }
    } catch {
      // Legacy frame selector chains are only usable through an exact parser marker.
    }
  }
  if (matches.size !== 1) return null;
  return { ...target, element: [...matches][0]! };
}

/** Bind each selected field or cell before the asynchronous provider request. */
export function captureAiReviewSelection(
  tree: ParsedDOMTree,
  selectedData: string
): AiReviewSelection {
  const selected = enumerateSelectedAiTargets(selectedData);
  const bindings = new Map<string, TargetBinding>();
  for (const candidate of resolveAiChanges(tree, selected)) {
    const target = candidate && resolveExactReviewTarget(candidate);
    if (!target || !target.element.isConnected) continue;
    if (target.node.editable === false || target.node.targetRef?.editable === false) continue;
    const elements = collectResolvedAiHistoryTargets([target]);
    if (!matchesSelectedSnapshot(target, elements)) continue;
    bindings.set(aiReviewChangeKey(target.change), {
      target,
      baselines: elements.map((element) => ({
        element,
        markup: element.innerHTML,
        value: readValue(element),
      })),
    });
  }
  return bindings;
}

function isBindingCurrent(binding: TargetBinding) {
  if (!binding.target.element.isConnected) return false;
  const currentTargets = collectResolvedAiHistoryTargets([binding.target]);
  return (
    currentTargets.length === binding.baselines.length &&
    binding.baselines.every(
      ({ element, markup, value }, index) =>
        currentTargets[index] === element &&
        element.isConnected &&
        element.innerHTML === markup &&
        readValue(element) === value
    )
  );
}

export function bindAiPendingReview(
  review: AiPendingReview,
  selection: AiReviewSelection
): BoundAiPendingReview {
  const changes: AIEditChange[] = [];
  const items: AiPendingReview['view']['items'] = [];
  const reviewedSelection = new Map<string, TargetBinding>();
  let issueCount = review.view.issueCount;
  for (const item of review.view.items) {
    const change = review.changes[item.id];
    const binding = change && selection.get(aiReviewChangeKey(change));
    if (!change || !binding || !isBindingCurrent(binding)) {
      issueCount += 1;
      continue;
    }
    items.push({ ...item, id: changes.length });
    changes.push(change);
    reviewedSelection.set(aiReviewChangeKey(change), binding);
  }
  return { ...review, changes, view: { items, issueCount }, selection: reviewedSelection };
}

/** Never resolve a new DOM element during confirmation of a previously reviewed change. */
export function getBoundReviewedChanges(review: BoundAiPendingReview, itemIds: readonly number[]) {
  const ids = new Set(itemIds);
  return review.changes.flatMap((change, index): Array<ResolvedAiChange | null> => {
    if (!ids.has(index)) return [];
    const binding = review.selection.get(aiReviewChangeKey(change));
    if (!binding || !isBindingCurrent(binding)) return [null];
    const target = binding.target;
    if (target.type === 'field' && change.type === 'field') return [{ ...target, change }];
    if (target.type === 'tableRow' && change.type === 'tableRow') return [{ ...target, change }];
    return [null];
  });
}
