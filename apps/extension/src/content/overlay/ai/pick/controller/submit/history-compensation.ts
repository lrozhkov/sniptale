type ElementChildState = {
  node: Node;
  value: string | null;
  children: readonly Node[];
  markup: string | null;
};

function captureNode(node: Node): ElementChildState {
  return {
    node,
    value: node.nodeValue,
    children: [...node.childNodes],
    markup: node.nodeType === 1 ? (node as Element).outerHTML : null,
  };
}

function matchesNode(state: ElementChildState): boolean {
  return (
    state.node.nodeValue === state.value &&
    (state.node.nodeType !== 1 || (state.node as Element).outerHTML === state.markup) &&
    state.node.childNodes.length === state.children.length &&
    state.children.every((child, index) => state.node.childNodes[index] === child)
  );
}

function restoreChildList(record: MutationRecord): boolean {
  const { target, previousSibling, nextSibling } = record;
  const added = [...record.addedNodes];
  const removed = [...record.removedNodes];
  if (removed.some((node) => node.parentNode !== null)) return false;
  if (added.some((node) => node.parentNode !== target)) return false;
  if (added.some((node, index) => index > 0 && added[index - 1]?.nextSibling !== node)) {
    return false;
  }
  if (added.length > 0) {
    // The exact newly-created range is the insertion anchor, even if an unrelated
    // sibling was inserted next to it during commit.
    const anchor = added.at(-1)?.nextSibling ?? null;
    added.forEach((node) => target.removeChild(node));
    removed.forEach((node) => target.insertBefore(node, anchor));
    return true;
  }
  if (nextSibling && nextSibling.parentNode !== target) return false;
  if (previousSibling && previousSibling.parentNode !== target) return false;
  if (previousSibling && nextSibling && previousSibling.nextSibling !== nextSibling) return false;
  const anchor = nextSibling ?? (previousSibling ? previousSibling.nextSibling : target.firstChild);
  removed.forEach((node) => target.insertBefore(node, anchor));
  return true;
}

/** Record only synchronous DOM writes made while applying the bound changes. */
export function createAiApplyCompensation(targets: readonly Element[]) {
  const observer = new MutationObserver(() => undefined);
  for (const target of targets) {
    observer.observe(target, {
      childList: true,
      characterData: true,
      characterDataOldValue: true,
      subtree: true,
    });
  }

  let records: MutationRecord[] = [];
  const expectedNodes = new Map<Node, ElementChildState>();
  const expectedValues = new Map<MutationRecord, string | null>();

  return {
    finish() {
      records = observer.takeRecords();
      observer.disconnect();
      const nextValue = new Map<Node, string | null>();
      for (const record of [...records].reverse()) {
        if (record.type === 'characterData') {
          expectedValues.set(
            record,
            nextValue.has(record.target)
              ? (nextValue.get(record.target) ?? null)
              : record.target.nodeValue
          );
          nextValue.set(record.target, record.oldValue);
        }
        for (const node of record.addedNodes) expectedNodes.set(node, captureNode(node));
      }
    },
    rollback(): boolean {
      const changedNodes = new Set(
        [...expectedNodes.values()]
          .filter((state) => !matchesNode(state))
          .map((state) => state.node)
      );
      const failedTargets = new Set<Node>();
      for (const record of [...records].reverse()) {
        if (failedTargets.has(record.target)) continue;
        try {
          if (record.type === 'characterData') {
            if (record.target.nodeValue !== expectedValues.get(record)) {
              failedTargets.add(record.target);
              continue;
            }
            record.target.nodeValue = record.oldValue;
          } else if (
            [...record.addedNodes].some((node) => changedNodes.has(node)) ||
            !restoreChildList(record)
          ) {
            failedTargets.add(record.target);
          }
        } catch {
          failedTargets.add(record.target);
        }
      }
      return failedTargets.size === 0;
    },
  };
}
