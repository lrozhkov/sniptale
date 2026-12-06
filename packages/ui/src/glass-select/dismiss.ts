import type { RefObject } from 'react';
import { useEffect } from 'react';
import { isComposedEventWithinElement } from '../dom-events';
import {
  useFloatingEscapeLayer,
  type FloatingEscapeStack,
} from '../floating-interactions/dismissal';

export interface GlassSelectDismissOptions {
  isOpen: boolean;
  setIsOpen: (value: boolean) => void;
  containerRef: RefObject<HTMLDivElement | null>;
  menuRef: RefObject<HTMLDivElement | null>;
  escapeStack?: FloatingEscapeStack | null;
  onEscapeDismiss?: () => void;
}

export function useGlassSelectDismiss({
  isOpen,
  setIsOpen,
  containerRef,
  menuRef,
  escapeStack = null,
  onEscapeDismiss,
}: GlassSelectDismissOptions) {
  const ownerDocument =
    containerRef.current?.ownerDocument ??
    menuRef.current?.ownerDocument ??
    (typeof document === 'undefined' ? null : document);

  useEffect(() => {
    if (!isOpen || !ownerDocument) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (
        isComposedEventWithinElement(event, containerRef.current) ||
        isComposedEventWithinElement(event, menuRef.current)
      ) {
        return;
      }

      setIsOpen(false);
    };

    ownerDocument.addEventListener('mousedown', handleClickOutside);

    return () => {
      ownerDocument.removeEventListener('mousedown', handleClickOutside);
    };
  }, [containerRef, isOpen, menuRef, ownerDocument, setIsOpen]);

  useFloatingEscapeLayer({
    enabled: isOpen,
    escapeStack,
    ownerDocument,
    onEscape: () => {
      if (onEscapeDismiss) {
        onEscapeDismiss();
      } else {
        setIsOpen(false);
      }
      return true;
    },
  });
}
