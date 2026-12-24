import {
  useId,
  useLayoutEffect,
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { bindDeletionMenuPosition } from './position';
import { bindDeletionMenuInteractions } from './interaction-session';
import type { GalleryDeletionRequest, GalleryPreparedDeletion } from './types';

const CONFIRM_DELAY_MS = 450;
const CONFIRM_TIMEOUT_MS = 8000;

export function useDeletionMenu(
  request: GalleryDeletionRequest,
  contextKey: string,
  onClose: () => void
) {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const liveRef = useRef(true);
  const pendingRef = useRef(false);
  const generationRef = useRef(0);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const [prepared, setPrepared] = useState<GalleryPreparedDeletion | null>(null);
  const [operation, setOperation] = useState<'prepare' | 'commit' | null>(null);
  const [style, setStyle] = useState<CSSProperties>({ position: 'fixed', width: 300 });

  const dismiss = useCallback(() => {
    liveRef.current = false;
    const focusInside = surfaceRef.current?.contains(document.activeElement);
    closeRef.current();
    if (focusInside && request.anchor?.isConnected) request.anchor.focus();
  }, [request]);

  const prepare = useCallback(async () => {
    if (pendingRef.current || !liveRef.current) return;
    const generation = generationRef.current;
    pendingRef.current = true;
    setOperation('prepare');
    try {
      const result = await request.preparePermanent();
      if (liveRef.current && generation === generationRef.current) {
        setPrepared(result);
        if (!result && !request.moveToTrash) dismiss();
      }
    } finally {
      if (generation === generationRef.current) {
        pendingRef.current = false;
        if (liveRef.current) setOperation(null);
      }
    }
  }, [request, dismiss]);

  useEffect(() => {
    if (request.contextKey !== contextKey) dismiss();
  }, [contextKey, request, dismiss]);

  useEffect(() => {
    if (request.contextKey !== contextKey) return;
    liveRef.current = true;
    generationRef.current += 1;
    pendingRef.current = false;
    setPrepared(null);
    setOperation(null);
    let unbind = () => {};
    if (!request.moveToTrash) {
      void prepare();
    } else if (surfaceRef.current) {
      const surface = surfaceRef.current;
      const unbindPosition = bindDeletionMenuPosition(surface, request.anchor, setStyle);
      const unbindInteraction = bindDeletionMenuInteractions(
        surface,
        request.anchor,
        request.keyboard,
        dismiss
      );
      unbind = () => {
        unbindPosition();
        unbindInteraction();
      };
    }
    return () => {
      liveRef.current = false;
      generationRef.current += 1;
      unbind();
    };
  }, [request, contextKey, dismiss, prepare]);

  const run = async (action: () => Promise<boolean>) => {
    if (pendingRef.current || !liveRef.current) return;
    const generation = generationRef.current;
    pendingRef.current = true;
    setOperation('commit');
    try {
      if (await action()) {
        if (liveRef.current && generation === generationRef.current) dismiss();
      }
    } finally {
      if (generation === generationRef.current) {
        pendingRef.current = false;
        if (liveRef.current) setOperation(null);
      }
    }
  };
  const activatePermanent = async () => {
    if (prepared) {
      if (prepared.confirm) return run(prepared.confirm);
      return;
    }
    return prepare();
  };
  const description = useId();
  const activateRef = useRef(activatePermanent);
  useLayoutEffect(() => {
    activateRef.current = activatePermanent;
  });
  const ready = Boolean(prepared?.confirm && !operation);
  const [unlocked, setUnlocked] = useState(false);
  useLayoutEffect(() => {
    if (request.intent !== 'all' || !ready) return;
    const unlock = window.setTimeout(() => setUnlocked(true), CONFIRM_DELAY_MS);
    const reset = window.setTimeout(() => setPrepared(null), CONFIRM_TIMEOUT_MS);
    return () => {
      window.clearTimeout(unlock);
      window.clearTimeout(reset);
      setUnlocked(false);
    };
  }, [ready, request]);
  useLayoutEffect(() => {
    const { inline, anchor } = request;
    if (!inline || !anchor || !surfaceRef.current || request.contextKey !== contextKey) return;
    const surface = surfaceRef.current;
    const unbind = bindDeletionMenuPosition(surface, anchor, setStyle);
    const outside = (event: Event) => {
      if (!event.composedPath().includes(anchor) && !event.composedPath().includes(surface))
        dismiss();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        dismiss();
      }
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    window.addEventListener('keydown', escape, true);
    const timer = window.setTimeout(dismiss, CONFIRM_TIMEOUT_MS);
    return () => {
      window.clearTimeout(timer);
      unbind();
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside, true);
      window.removeEventListener('keydown', escape, true);
      inline(null);
    };
  }, [request, contextKey, dismiss]);
  useLayoutEffect(() => {
    if (!request.inline || request.contextKey !== contextKey) return;
    // Keep the guard independent of motion preferences and the browser's double-click interval.
    const publish = request.inline;
    publish({ description, ready, unlocked: false, confirm: () => {} });
    if (!ready) return;
    const timer = window.setTimeout(() => {
      if (liveRef.current)
        publish({
          description,
          ready,
          unlocked: true,
          confirm: () => {
            if (liveRef.current) void activateRef.current();
          },
        });
    }, CONFIRM_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [request, contextKey, description, ready]);
  return {
    description,
    unlocked,
    surfaceRef,
    style,
    prepared,
    pending: operation !== null,
    committing: operation === 'commit',
    dismiss,
    run,
    activatePermanent,
  };
}
