import { useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_DRAWING_COLORS,
  type DrawingSession,
  type DrawingObject,
  type DrawingSessionSnapshot,
  type DrawingTool,
} from '../../features/drawing/public';
import { resolvePageScrollRoot, type PageScrollRoot } from '../platform/page-scroll';
import { createPagePreparationDrawingSession, type DrawingHistoryCommitPort } from './history';
import { synchronizeContentDrawingPreferences } from './preferences';
import { createDrawingLayout } from './layout';
import {
  createContentSimplifyRuntime,
  type ContentSimplifyDependencies,
  type ContentSimplifyRuntime,
} from './simplify';

export { synchronizeContentDrawingPreferences } from './preferences';

export interface ContentDrawingController {
  readonly session: DrawingSession;
  readonly simplify?: ContentSimplifyRuntime;
  getPalette(): readonly string[];
  applyPalette(colors: readonly string[]): void;
  getScrollRoot(): PageScrollRoot;
  getObjectAnchor?(object: DrawingObject): Element | null;
  subscribeLayoutChanges?(listener: () => void): () => void;
  prepareActivation(): boolean;
  registerInteractionFinalizer(finalizer: (() => void) | null): void;
  finalizeInteraction(): void;
  hasPendingTextChange?(): boolean;
  setPendingTextChange?(pending: boolean): void;
  subscribePendingTextChange?(listener: () => void): () => void;
  getRetainedSelectionActionsTool?(): DrawingTool | null;
  beginCreationSelectionContinuity?(tool: DrawingTool): void;
  endCreationSelectionContinuity?(): void;
  subscribeSelectionActionsContinuity?(listener: () => void): () => void;
}

export function useDrawingSessionSnapshot(session: DrawingSession): DrawingSessionSnapshot {
  const [, setSnapshot] = useState(() => session.getSnapshot());
  useEffect(() => session.subscribe(() => setSnapshot(session.getSnapshot())), [session]);
  return session.getSnapshot();
}

export function useContentDrawingController(
  history: DrawingHistoryCommitPort,
  simplifyDependencies?: ContentSimplifyDependencies
): ContentDrawingController {
  const controller = useMemo(
    () => createContentDrawingController(history, simplifyDependencies),
    [history, simplifyDependencies]
  );

  useEffect(() => {
    const unsubscribe = synchronizeContentDrawingPreferences(controller);
    return () => {
      unsubscribe();
      controller.simplify?.dispose();
      controller.session.dispose();
    };
  }, [controller]);

  return controller;
}

export function createContentDrawingController(
  source: DrawingSession | DrawingHistoryCommitPort,
  simplifyDependencies?: ContentSimplifyDependencies
): ContentDrawingController {
  let root: PageScrollRoot = { kind: 'viewport', element: null };
  const history = 'commitEntry' in source ? source : null;
  const layout = history ? createDrawingLayout(() => root) : null;
  const session =
    'commitEntry' in source
      ? createPagePreparationDrawingSession(source, layout ?? undefined)
      : source;
  let retainedSelectionActionsTool: DrawingTool | null = null;
  let retainedSelectionActionsDocRevision = -1;
  const selectionContinuityListeners = new Set<() => void>();
  const clearSelectionContinuity = () => {
    if (retainedSelectionActionsTool === null) return;
    retainedSelectionActionsTool = null;
    retainedSelectionActionsDocRevision = -1;
    selectionContinuityListeners.forEach((listener) => listener());
  };
  session.subscribe(() => {
    if (retainedSelectionActionsTool === null) return;
    const snapshot = session.getSnapshot();
    const docRevision = session.getDocumentRevision?.() ?? -1;
    if (
      snapshot.activeTool !== retainedSelectionActionsTool ||
      snapshot.selectedObjectIds.length > 0 ||
      docRevision !== retainedSelectionActionsDocRevision
    ) {
      clearSelectionContinuity();
    }
  });
  const simplify = simplifyDependencies
    ? createContentSimplifyRuntime(session, simplifyDependencies, {
        onCreationSettled: clearSelectionContinuity,
      })
    : null;
  let palette: readonly string[] = [...DEFAULT_DRAWING_COLORS];
  let finalizer: (() => void) | null = null;
  let pendingTextChange = false;
  const pendingTextListeners = new Set<() => void>();
  return {
    session,
    ...(simplify ? { simplify } : {}),
    ...(layout
      ? {
          getObjectAnchor: (object: DrawingObject) => {
            const anchor = layout.getAnchor(object);
            if (anchor) return anchor;
            const committed = session
              .getSnapshot()
              .document.objects.find((q) => q.id === object.id);
            return committed ? layout.getAnchor(committed) : null;
          },
          subscribeLayoutChanges: layout.subscribe,
        }
      : {}),
    getPalette: () => palette,
    applyPalette(colors) {
      palette = [...colors];
    },
    getScrollRoot: () => root,
    prepareActivation() {
      try {
        root = resolvePageScrollRoot();
        return true;
      } catch {
        return false;
      }
    },
    registerInteractionFinalizer(next) {
      finalizer = next;
    },
    finalizeInteraction() {
      finalizer?.();
      simplify?.cancel();
      clearSelectionContinuity();
      session.select(null);
    },
    hasPendingTextChange: () => pendingTextChange,
    setPendingTextChange(pending) {
      if (pendingTextChange === pending) return;
      pendingTextChange = pending;
      pendingTextListeners.forEach((listener) => listener());
    },
    subscribePendingTextChange(listener) {
      pendingTextListeners.add(listener);
      return () => pendingTextListeners.delete(listener);
    },
    getRetainedSelectionActionsTool: () => retainedSelectionActionsTool,
    beginCreationSelectionContinuity(tool) {
      if (tool === 'select') return;
      const docRevision = session.getDocumentRevision?.() ?? -1;
      if (
        retainedSelectionActionsTool === tool &&
        retainedSelectionActionsDocRevision === docRevision
      ) {
        return;
      }
      retainedSelectionActionsTool = tool;
      retainedSelectionActionsDocRevision = docRevision;
      selectionContinuityListeners.forEach((listener) => listener());
    },
    endCreationSelectionContinuity: clearSelectionContinuity,
    subscribeSelectionActionsContinuity(listener) {
      selectionContinuityListeners.add(listener);
      return () => selectionContinuityListeners.delete(listener);
    },
  };
}
