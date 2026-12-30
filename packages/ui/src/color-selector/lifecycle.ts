import { type Dispatch, type RefObject, type SetStateAction, useEffect, useRef } from 'react';
import {
  isFloatingInteractionOutsideOwners,
  isOwnedFloatingInteractionEvent,
} from '../floating-interactions/target';
import { isEyedropperSessionActive } from './popover-state';

function useOutsideDismiss(args: {
  eyedropperActiveRef: RefObject<boolean>;
  expanded: boolean;
  layerRef: RefObject<HTMLDivElement | null>;
  onPickerOutsideDismiss: () => void;
  pickerOpen: boolean;
  rootRef: RefObject<HTMLDivElement | null>;
  setExpanded: Dispatch<SetStateAction<boolean>>;
}) {
  const { expanded, layerRef, pickerOpen, rootRef, setExpanded } = args;

  useEffect(() => {
    if (!expanded && !pickerOpen) {
      return;
    }

    const handleDocumentMouseDown = (event: MouseEvent) => {
      if (args.eyedropperActiveRef.current || isEyedropperSessionActive()) {
        return;
      }

      if (isOwnedFloatingInteractionEvent(event, [rootRef.current, layerRef.current])) {
        return;
      }

      if (
        pickerOpen &&
        isFloatingInteractionOutsideOwners(event, [rootRef.current, layerRef.current])
      ) {
        args.onPickerOutsideDismiss();
        return;
      }

      setExpanded(false);
    };

    document.addEventListener('mousedown', handleDocumentMouseDown, true);
    return () => {
      document.removeEventListener('mousedown', handleDocumentMouseDown, true);
    };
  }, [args, expanded, layerRef, pickerOpen, rootRef, setExpanded]);
}

function useEscapeDismiss(args: {
  rootRef: RefObject<HTMLDivElement | null>;
  expanded: boolean;
  onPickerOutsideDismiss: () => void;
  pickerOpen: boolean;
  setExpanded: Dispatch<SetStateAction<boolean>>;
}) {
  const { expanded, onPickerOutsideDismiss, pickerOpen, rootRef, setExpanded } = args;

  useEffect(() => {
    if (!expanded && !pickerOpen) {
      return;
    }

    const trigger = pickerOpen
      ? rootRef.current?.querySelector<HTMLButtonElement>(
          '[data-ui="shared.ui.color-selector.picker-trigger"]'
        )
      : rootRef.current?.querySelector<HTMLButtonElement>('button[aria-expanded]');
    const handleDocumentKeyDown = (event: Event) => {
      if ('key' in event && event.key === 'Escape') {
        if (
          event
            .composedPath()
            .some(
              (node) => node instanceof Element && node.hasAttribute('data-picker-local-escape')
            )
        )
          return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (pickerOpen) onPickerOutsideDismiss();
        else setExpanded(false);
        trigger?.focus({ preventScroll: true });
      }
    };

    const ownerDocument = rootRef.current?.ownerDocument ?? document;
    const root = rootRef.current?.getRootNode();
    const shadowRoot = root instanceof ShadowRoot ? root : null;
    ownerDocument.addEventListener('keydown', handleDocumentKeyDown, true);
    shadowRoot?.addEventListener('keydown', handleDocumentKeyDown, true);
    return () => {
      ownerDocument.removeEventListener('keydown', handleDocumentKeyDown, true);
      shadowRoot?.removeEventListener('keydown', handleDocumentKeyDown, true);
    };
  }, [expanded, onPickerOutsideDismiss, pickerOpen, rootRef, setExpanded]);
}

export function useColorSelectorLifecycle(args: {
  committedColor: string;
  expanded: boolean;
  eyedropperActiveRef: RefObject<boolean>;
  layerRef: RefObject<HTMLDivElement | null>;
  onPickerOutsideDismiss: () => void;
  pickerOpen: boolean;
  rootRef: RefObject<HTMLDivElement | null>;
  setDraftColor: Dispatch<SetStateAction<string>>;
  setExpanded: Dispatch<SetStateAction<boolean>>;
}) {
  const {
    committedColor,
    expanded,
    eyedropperActiveRef,
    layerRef,
    onPickerOutsideDismiss,
    pickerOpen,
    rootRef,
    setDraftColor,
    setExpanded,
  } = args;

  useOutsideDismiss({
    eyedropperActiveRef,
    expanded,
    layerRef,
    onPickerOutsideDismiss,
    pickerOpen,
    rootRef,
    setExpanded,
  });
  useEscapeDismiss({
    rootRef,
    expanded,
    onPickerOutsideDismiss,
    pickerOpen,
    setExpanded,
  });

  useEffect(() => {
    const anchor = rootRef.current;
    if ((!expanded && !pickerOpen) || !anchor || typeof IntersectionObserver === 'undefined')
      return;
    const observer = new IntersectionObserver(([entry]) => {
      if (
        !entry ||
        entry.isIntersecting ||
        eyedropperActiveRef.current ||
        isEyedropperSessionActive()
      )
        return;
      if (pickerOpen) onPickerOutsideDismiss();
      else setExpanded(false);
    });
    observer.observe(anchor);
    return () => observer.disconnect();
  }, [expanded, pickerOpen, rootRef, eyedropperActiveRef, onPickerOutsideDismiss, setExpanded]);

  const previousCommittedColorRef = useRef(committedColor);

  useEffect(() => {
    if (pickerOpen || previousCommittedColorRef.current === committedColor) {
      return;
    }

    previousCommittedColorRef.current = committedColor;
    setDraftColor(committedColor);
  }, [committedColor, pickerOpen, setDraftColor]);
}
