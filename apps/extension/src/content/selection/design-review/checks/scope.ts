import { isContentOwnedElement } from '../../../platform/dom-host';
import { getComposedParent } from './composed-parent';

export type ReviewCheckScope = 'selected' | 'page';

export function isReviewCheckRootAvailable(root: Element): boolean {
  try {
    if (
      isContentOwnedElement(root) ||
      !root.isConnected ||
      !root.ownerDocument.defaultView ||
      root.ownerDocument.defaultView.document !== root.ownerDocument
    )
      return false;
    let ancestor: Element | null = root;
    for (let depth = 0; ancestor; depth += 1) {
      if (
        depth >= 128 ||
        ancestor.hasAttribute('hidden') ||
        ancestor.hasAttribute('inert') ||
        ancestor.getAttribute('aria-hidden') === 'true'
      )
        return false;
      const style = ancestor.ownerDocument.defaultView?.getComputedStyle(ancestor);
      if (!style || style.display === 'none' || ['hidden', 'collapse'].includes(style.visibility))
        return false;
      ancestor = getComposedParent(ancestor);
    }
    let doc = root.ownerDocument;
    for (let depth = 0; doc !== document; depth += 1) {
      if (depth >= 10) return false;
      const frame = doc.defaultView?.frameElement;
      if (!frame?.isConnected || !doc.defaultView || doc.defaultView.document !== doc) return false;
      doc = frame.ownerDocument;
    }
    return true;
  } catch {
    return false;
  }
}
