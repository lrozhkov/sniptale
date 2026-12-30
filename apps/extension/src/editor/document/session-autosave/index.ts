import type { AssetRef } from '../../../composition/persistence/assets';
import type { ImageAggregateCopyResult } from '../../../composition/persistence/image-aggregates';
import type { ImageWorkspaceEntry } from '../../../composition/persistence/image-workspaces';
import type { EditorDocument } from '../../../features/editor/document/types';
import {
  activateAutosaveContext,
  adoptPreparedAutosaveDocument,
  type PreparedEditorSessionDocument,
  discardAutosaveDraft,
  disposeAutosaveState,
  rebindAutosaveAggregate,
  restoreAutosaveDraft,
  updateAutosaveContext,
} from './lifecycle';
import {
  flushPendingAutosave,
  persistAutosaveSnapshot,
  prepareEditorCheckpointExit,
  queuePendingAutosave,
  schedulePendingAutosaveWrite,
  saveEditorSessionSnapshot,
  setEditorSaveState,
  captureEditorSaveSnapshot,
} from './persistence';
import { scheduleImagePresentation } from './presentation';
import {
  beginAutosaveCheckpointEdit,
  endAutosaveCheckpointEdit,
  settleAutosaveCheckpointEdit,
  cancelPendingAutosaveRequest,
  interruptImagePresentation,
  releaseAutosaveInteraction,
  createAutosaveState,
  type ActiveEditorSessionContext,
  type EditorCheckpointExit,
  type EditorSessionAutosaveState,
  type EditorHistoryCaptureSource,
  type EditorSaveSnapshot,
} from './state';

export interface EditorSessionAutosaveService {
  activate: (context: ActiveEditorSessionContext, options?: { preserveMode?: boolean }) => void;
  /** Closes automatic capture until the current document-opening owner admits its loaded canvas. */
  beginHydration: (isCurrent: () => boolean) => {
    finish: (ready: boolean) => void;
    saveNow: (getDocument: () => EditorDocument) => Promise<void>;
  };
  rebindAggregate: (
    context: ActiveEditorSessionContext,
    publication?: ImageAggregateCopyResult
  ) => void;
  captureSnapshot: (getDocument: () => EditorDocument) => Promise<EditorSaveSnapshot>;
  updateContext: (patch: Partial<Omit<ActiveEditorSessionContext, 'aggregateId'>>) => void;
  /** Adopt prepared resources only after a successful load under the hydration gate. */
  adoptPreparedDocument: (entry: PreparedEditorSessionDocument) => void;
  /** Reuse definitions whose immutable bytes have completed durable publication. */
  adoptVectorAssets: (refs: ReadonlyMap<string, AssetRef>) => void;
  restoreDraft: (
    aggregateId: string,
    isCurrent?: () => boolean
  ) => Promise<ImageWorkspaceEntry | undefined>;
  scheduleAutosave: (document: EditorDocument) => void;
  /** Defers presentation work; admitted immutable document captures remain eligible to save. */
  setInteractionActive: (active: boolean) => void;
  /** Keeps accepted input protected until its deferred document capture completes. */
  setPendingCompletionActive: (active: boolean) => void;
  setRasterActivity: (editing: boolean, busy: boolean) => void;
  flushAutosave: (
    getDocument: () => EditorDocument,
    options?: { background?: boolean }
  ) => Promise<void>;
  /** Save-and-return also saves confirmed manual edits and waits for the Library thumbnail. */
  prepareCheckpointExit?: (
    getDocument: () => EditorDocument,
    intent?: 'save-and-return'
  ) => Promise<EditorCheckpointExit>;
  persistSnapshot: (getDocument: () => EditorDocument) => Promise<void>;
  saveNow: (getDocument: () => EditorDocument) => Promise<void>;
  isEnabled: () => boolean;
  hasUnsavedChanges: () => boolean;
  setEnabled: (enabled: boolean, getDocument?: () => EditorDocument) => void;
  discardDraft: (aggregateId?: string | null) => Promise<void>;
  getDurableRevision: () => number | null;
  getSourceGeneration: () => string | null;
  getLastWriteError: () => unknown | null;
  schedulePresentation: () => void;
  dispose: () => void;
}

export type {
  ActiveEditorSessionContext,
  EditorSessionAutosaveState,
  EditorCheckpointExit,
} from './state';

function createEditorSessionAutosaveActions(
  state: EditorSessionAutosaveState
): EditorSessionAutosaveService {
  let inputActive = false;
  const syncInteraction = () => {
    const active = inputActive || state.pendingCompletionActive || state.rasterBusy;
    if (state.interactionActive === active) return;
    state.interactionRevision += 1;
    state.interactionActive = active;
    if (active) {
      beginAutosaveCheckpointEdit(state);
      interruptImagePresentation(state);
      return;
    }
    releaseAutosaveInteraction(state);
    endAutosaveCheckpointEdit(state);
    const context = state.activeContext;
    if (context && state.presentationPending) {
      scheduleImagePresentation(context, context.durableRevision, state.autosaveRevision, state);
    }
  };
  return {
    activate: (context, options) => activateAutosaveContext(state, context, options),
    beginHydration: (isCurrent) => {
      const hydration = { isCurrent };
      state.lastCheckpointReceipt = null;
      state.hydration = hydration;
      state.hydrationGeneration += 1;
      cancelPendingAutosaveRequest(state);
      interruptImagePresentation(state);
      return {
        saveNow: (getDocument) => saveEditorSessionSnapshot(state, getDocument, hydration),
        finish: (ready) => {
          if (state.hydration !== hydration || !hydration.isCurrent() || !ready) return;
          state.hydration = null;
          schedulePendingAutosaveWrite(state);
          const context = state.activeContext;
          if (context && state.presentationPending)
            scheduleImagePresentation(
              context,
              context.durableRevision,
              state.autosaveRevision,
              state
            );
        },
      };
    },
    rebindAggregate: (context, publication) => rebindAutosaveAggregate(state, context, publication),
    captureSnapshot: (getDocument) => captureEditorSaveSnapshot(state, getDocument),
    updateContext: (patch) => updateAutosaveContext(state, patch),
    adoptPreparedDocument: (entry) => adoptPreparedAutosaveDocument(state, entry),
    adoptVectorAssets: (refs) => {
      if (!state.activeContext || state.hydration) return;
      state.documentAssetsByVectorDefinitionId = new Map([
        ...state.documentAssetsByVectorDefinitionId,
        ...refs,
      ]);
    },
    restoreDraft: (aggregateId, isCurrent) => restoreAutosaveDraft(state, aggregateId, isCurrent),
    scheduleAutosave: (document) => queuePendingAutosave(state, document),
    setInteractionActive: (active) => {
      inputActive = active;
      syncInteraction();
    },
    setPendingCompletionActive: (active) => {
      if (active && !state.pendingCompletionActive && state.activeContext && !state.hydration) {
        state.hasUnsavedChanges = true;
        setEditorSaveState('idle');
      }
      state.pendingCompletionActive = active;
      syncInteraction();
    },
    setRasterActivity: (editing, busy) => {
      const changed = state.rasterEditingActive !== editing;
      state.rasterEditingActive = editing;
      state.rasterBusy = editing && busy;
      if (changed) {
        state.interactionRevision += 1;
        if (editing) {
          cancelPendingAutosaveRequest(state);
          interruptImagePresentation(state);
        }
      }
      syncInteraction();
      if (changed && editing) settleAutosaveCheckpointEdit(state);
      if (changed && !editing) {
        if (state.pendingDocument && state.enabled && !state.hydration) {
          beginAutosaveCheckpointEdit(state);
          if (!state.interactionActive) endAutosaveCheckpointEdit(state);
        }
        schedulePendingAutosaveWrite(state);
        const context = state.activeContext;
        if (context && state.presentationPending) {
          scheduleImagePresentation(
            context,
            context.durableRevision,
            state.autosaveRevision,
            state
          );
        }
      }
    },
    flushAutosave: (getDocument, options) => flushPendingAutosave(state, getDocument, options),
    prepareCheckpointExit: (getDocument, intent) =>
      prepareEditorCheckpointExit(state, getDocument, intent),
    persistSnapshot: (getDocument) => persistAutosaveSnapshot(state, getDocument),
    saveNow: (getDocument) => saveEditorSessionSnapshot(state, getDocument),
    isEnabled: () => state.enabled,
    hasUnsavedChanges: () => state.hasUnsavedChanges || state.interactionActive,
    setEnabled: (enabled, getDocument) => {
      if (state.enabled === enabled) return;
      state.enabled = enabled;
      cancelPendingAutosaveRequest(state);
      state.pendingDocument = null;
      state.pendingHistoryCapture = undefined;
      if (enabled && state.activeContext && !state.hydration && getDocument) {
        queuePendingAutosave(state, getDocument());
      } else if (!enabled) {
        setEditorSaveState('idle');
        settleAutosaveCheckpointEdit(state);
      }
    },
    discardDraft: (aggregateId) => discardAutosaveDraft(state, aggregateId),
    getDurableRevision: () => state.activeContext?.durableRevision ?? null,
    getSourceGeneration: () => state.activeContext?.sourceGeneration ?? null,
    getLastWriteError: () => state.lastWriteError,
    schedulePresentation: () => {
      const context = state.activeContext;
      if (context)
        scheduleImagePresentation(context, context.durableRevision, state.autosaveRevision, state);
    },
    dispose: () => {
      inputActive = false;
      state.pendingCompletionActive = false;
      state.rasterEditingActive = false;
      state.rasterBusy = false;
      disposeAutosaveState(state);
    },
  };
}

/**
 * Creates a page-owned autosave service with isolated session state and timer lifecycle.
 */
export function createEditorSessionAutosaveService(
  options: {
    prepareHistory?: EditorHistoryCaptureSource;
    beforeExplicitCapture?: () => Promise<void>;
  } = {}
): EditorSessionAutosaveService {
  return createEditorSessionAutosaveActions(createAutosaveState(options));
}
