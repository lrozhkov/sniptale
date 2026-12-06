import { useEffect, useMemo, type ReactNode } from 'react';
import { createFloatingFocusOwner } from '@sniptale/ui/floating-interactions/focus-owner';
import {
  FloatingFocusOwnerProvider,
  useFloatingFocusOwner,
} from '../../composition/frame-annotation-controls/popover/hooks';

function EditorFocusOwnerRoot({ children }: { children: ReactNode }) {
  const focusOwner = useMemo(
    () =>
      createFloatingFocusOwner({
        getModalityRoot: () => (typeof document === 'undefined' ? null : document.documentElement),
      }),
    []
  );
  useEffect(() => focusOwner.bind(), [focusOwner]);
  return (
    <FloatingFocusOwnerProvider focusOwner={focusOwner}>{children}</FloatingFocusOwnerProvider>
  );
}

/**
 * Provides one document-level focus/modality owner for the editor shell and its portaled overlays.
 * Nested consumers reuse an existing ancestor owner without double-binding listeners.
 */
export function EditorFocusOwnerScope({ children }: { children: ReactNode }) {
  const existingOwner = useFloatingFocusOwner();
  if (existingOwner) {
    return <>{children}</>;
  }
  return <EditorFocusOwnerRoot>{children}</EditorFocusOwnerRoot>;
}
