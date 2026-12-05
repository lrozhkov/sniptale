import { isComposedEventWithinAnyElement } from '../dom-events';

export const FLOATING_INTERACTION_OWNER_ID_ATTRIBUTE = 'data-floating-ui-owner-id';
export const FLOATING_INTERACTION_OWNED_BY_ATTRIBUTE = 'data-floating-ui-owned-by';
export const FLOATING_INTERACTION_CAPTURE_TRANSIENT_ATTRIBUTE =
  'data-floating-ui-capture-transient';

const FLOATING_INTERACTION_OWNER_SELECTOR = `[${FLOATING_INTERACTION_OWNER_ID_ATTRIBUTE}]`;
const FLOATING_INTERACTION_OWNED_LAYER_SELECTOR = `[${FLOATING_INTERACTION_OWNED_BY_ATTRIBUTE}]`;

type ComposedEventLike = Pick<Event, 'target'> & {
  composedPath?: () => EventTarget[];
};

function collectOwnerIds(root: Element, ownerIds: Set<string>): boolean {
  let added = false;
  const selfId = root.getAttribute(FLOATING_INTERACTION_OWNER_ID_ATTRIBUTE);
  if (selfId && !ownerIds.has(selfId)) {
    ownerIds.add(selfId);
    added = true;
  }
  for (const owner of root.querySelectorAll<HTMLElement>(FLOATING_INTERACTION_OWNER_SELECTOR)) {
    const ownerId = owner.getAttribute(FLOATING_INTERACTION_OWNER_ID_ATTRIBUTE);
    if (ownerId && !ownerIds.has(ownerId)) {
      ownerIds.add(ownerId);
      added = true;
    }
  }
  return added;
}

export function getOwnedFloatingInteractionLayers(
  ownerScope: Element,
  composedRoot: ParentNode
): HTMLElement[] {
  const ownerIds = new Set<string>();
  collectOwnerIds(ownerScope, ownerIds);
  if (ownerIds.size === 0) return [];

  const candidates = [
    ...composedRoot.querySelectorAll<HTMLElement>(FLOATING_INTERACTION_OWNED_LAYER_SELECTOR),
  ];
  const ownedLayers: HTMLElement[] = [];
  const visitedLayers = new Set<HTMLElement>();
  let foundNestedOwner = true;

  while (foundNestedOwner) {
    foundNestedOwner = false;
    for (const layer of candidates) {
      if (
        visitedLayers.has(layer) ||
        !ownerIds.has(layer.getAttribute(FLOATING_INTERACTION_OWNED_BY_ATTRIBUTE)!)
      ) {
        continue;
      }
      visitedLayers.add(layer);
      ownedLayers.push(layer);
      if (collectOwnerIds(layer, ownerIds)) {
        foundNestedOwner = true;
      }
    }
  }

  return ownedLayers;
}

/** Check whether an event originated inside a floating scope, any nested owned layer, or extra roots. */
export function isEventWithinOwnedFloatingScope(
  event: ComposedEventLike,
  scope: Element | null,
  extraRoots: Iterable<Element | null | undefined> = [],
  composedRoot?: ParentNode
): boolean {
  const roots: (Element | null)[] = [];
  if (scope) {
    roots.push(scope);
    const rootNode = composedRoot ?? (scope.getRootNode() as ParentNode);
    roots.push(...getOwnedFloatingInteractionLayers(scope, rootNode));
  }
  for (const extra of extraRoots) {
    if (extra) roots.push(extra);
  }
  if (roots.length === 0) return false;
  return isComposedEventWithinAnyElement(event, roots);
}
