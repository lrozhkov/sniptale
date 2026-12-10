import type { ReactNode } from 'react';
import { DocumentFloatingFocusOwnerScope } from '../../composition/frame-annotation-controls/popover/hooks';

/**
 * Provides one document-level focus/modality owner for the editor shell and its portaled overlays.
 * Nested consumers reuse an existing ancestor owner without double-binding listeners.
 */
export function EditorFocusOwnerScope({ children }: { children: ReactNode }) {
  return <DocumentFloatingFocusOwnerScope>{children}</DocumentFloatingFocusOwnerScope>;
}
