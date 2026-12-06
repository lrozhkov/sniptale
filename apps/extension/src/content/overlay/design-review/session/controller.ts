import type { ReviewSessionRuntime } from '../../../application/design-review-session/runtime';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type SetStateAction,
} from 'react';
import type { BrowserDesignReviewAction } from '../../../parser/page-preparation/annotations';
import { browserAnnotationSession } from '../../../parser/page-preparation/annotations';
import { pagePreparationHistory } from '../../../parser/page-preparation/history';
import {
  dismissDesignReviewSelection,
  closeDesignReviewChecks,
  canEditDesignReviewText,
  canResetDesignReviewText,
  getDesignReviewModeState,
  openDesignReviewTarget,
  openDesignReviewChecks,
  registerDesignReviewInspectorDismissRequestHandler,
  resetDesignReviewText,
  startDesignReviewTextEditing,
  subscribeToDesignReviewMode,
  setDesignReviewTool,
  toggleDesignReviewSelectionFrame,
  dismissDesignReviewMeasureLayer,
  registerDesignReviewToolSwitchRequestHandler,
} from '../../../selection/design-review';
import { usePageStyleDraftState } from './draft';
import { readPageStyleSelectionSnapshot } from '../../../selection/design-review/snapshot';
import { useDesignReviewTreeNavigation } from './tree-navigation';
import { useDesignReviewCommentController } from './comment-controller';
import { getInspectorResetDeclarations, usePageStyleValueActions } from '../value-editing/actions';
import {
  commitDesignReviewAction,
  deleteDesignReviewRecord,
  readDesignReviewRecord,
  serializeDesignReviewRecord,
} from '../runtime/record';
import { copyDesignReviewText } from './clipboard';
import { flushPendingPageStyleHistory } from '../runtime/actions';
import { showToast } from '@sniptale/ui/product-feedback/toast-service';
import { translate } from '../../../../platform/i18n';
import { useDesignReviewTools } from './tools';
import { readPropertiesComment } from '../runtime/comment';
import { useDesignReviewChecks } from './checks';
import { reviewCheckReason } from '../checks/view';
import { isSelectablePageElement } from '../../../selection/page-element-target';
import type { ReviewCheckActionFinding } from '../../../selection/design-review/checks/scan';
import { queryContentUiElement } from '../../../platform/dom-host';

interface UseDesignReviewControllerParams {
  enabled: boolean;
  session?: ReviewSessionRuntime;
}

function isDesignReviewClearFenced(session?: ReviewSessionRuntime): boolean {
  return Boolean(
    session?.isDestructiveMutationPending?.() ||
    session?.getSnapshot().destructiveMutationPending ||
    browserAnnotationSession.isDesignReviewMutationFenced?.() ||
    pagePreparationHistory.isTransactionFenced?.('design-review')
  );
}

function createDesignReviewNavigationAction(args: {
  readTargets: ReturnType<typeof useDesignReviewTreeNavigation>;
  closeComment(): boolean;
  cancelVoiceInput(): void;
  isFenced(): boolean;
}) {
  return (target: Element) => {
    if (args.isFenced()) return;
    const candidates = args.readTargets();
    if (
      target !== candidates.parent &&
      target !== candidates.child &&
      !candidates.children?.includes(target)
    )
      return;
    if (!target.isConnected || !args.closeComment()) return;
    args.cancelVoiceInput();
    try {
      flushPendingPageStyleHistory();
      if (!openDesignReviewTarget(target)) {
        showToast(translate('content.designReview.navigateElementFailed'), 'error');
      }
    } catch {
      showToast(translate('content.designReview.navigateElementFailed'), 'error');
    }
  };
}

function createDesignReviewTextActions(args: {
  target: Element | null;
  closeComment(): boolean;
  cancelVoiceInput(): void;
  setSettingsOpen: Dispatch<SetStateAction<boolean>>;
  isFenced(): boolean;
}) {
  return {
    edit: () => {
      if (args.isFenced() || !args.target || !args.closeComment()) return;
      args.cancelVoiceInput();
      try {
        flushPendingPageStyleHistory();
        if (startDesignReviewTextEditing()) args.setSettingsOpen(false);
      } catch {
        showToast(translate('content.designReview.textEditFailed'), 'error');
      }
    },
    reset: () => {
      if (args.isFenced() || !args.target || !args.closeComment()) return;
      args.cancelVoiceInput();
      try {
        flushPendingPageStyleHistory();
        resetDesignReviewText(args.target);
      } catch {
        showToast(translate('content.designReview.textResetFailed'), 'error');
      }
    },
  };
}

function useDesignReviewPopoverDismissal(args: {
  closeComment(): boolean;
  setPopoverOpen: Dispatch<SetStateAction<boolean>>;
  cancelVoiceInput(): void;
  voiceActive: boolean;
  cancelToolGesture(): boolean;
  cancelCssEditing(): boolean;
  cancelMeasureLayer(): boolean;
  closeCheck(): boolean;
  isFenced(): boolean;
}) {
  const {
    closeComment,
    setPopoverOpen,
    cancelVoiceInput,
    voiceActive,
    cancelToolGesture,
    closeCheck,
    cancelMeasureLayer,
    cancelCssEditing,
    isFenced,
  } = args;
  const closePopover = useCallback(() => {
    if (isFenced()) return false;
    if (closeCheck()) return true;
    if (cancelToolGesture()) return false;
    cancelVoiceInput();
    if (!closeComment()) return false;
    dismissDesignReviewSelection();
    setPopoverOpen(false);
    return true;
  }, [closeComment, setPopoverOpen, cancelVoiceInput, cancelToolGesture, closeCheck, isFenced]);

  const dismissHighestLayer = useCallback(
    (event?: KeyboardEvent) => {
      if (isFenced()) return false;
      if (voiceActive) {
        cancelVoiceInput();
        return true;
      }
      if (event && cancelMeasureLayer()) return false;
      if (event && cancelCssEditing()) return false;
      return closePopover();
    },
    [closePopover, cancelVoiceInput, voiceActive, cancelCssEditing, cancelMeasureLayer, isFenced]
  );

  useEffect(
    () => registerDesignReviewInspectorDismissRequestHandler(dismissHighestLayer),
    [dismissHighestLayer]
  );
  return closePopover;
}

function useLiveReviewSelection(
  activeSelection: ReturnType<typeof getDesignReviewModeState>['selection']
) {
  const revision = useSyncExternalStore(
    browserAnnotationSession.subscribe,
    () => browserAnnotationSession.getState().revision,
    () => 0
  );
  return useMemo(
    () => ({
      revision,
      selection: activeSelection?.snapshot.element.isConnected
        ? (readPageStyleSelectionSnapshot(activeSelection.snapshot.element) ??
          activeSelection.snapshot)
        : null,
    }),
    [activeSelection, revision]
  );
}

function useCheckFindingNavigation(args: {
  checkOpen: boolean;
  tool: ReturnType<typeof getDesignReviewModeState>['tool'];
  target: Element | null;
  closeComment(): boolean;
  cancelGesture(): boolean;
  cancelVoiceInput(): void;
  updateDraft(text: string): void;
  setNavigationFailed(failed: boolean): void;
  onInspectFromChecks(): void;
  isFenced(): boolean;
}) {
  const {
    checkOpen,
    tool,
    target,
    closeComment,
    cancelGesture,
    cancelVoiceInput,
    updateDraft,
    setNavigationFailed,
    onInspectFromChecks,
    isFenced,
  } = args;
  const pendingFeedback = useRef<{ target: Element; text: string } | null>(null);
  useLayoutEffect(() => {
    const pending = pendingFeedback.current;
    if (!pending || checkOpen || tool !== 'comment' || target !== pending.target) return;
    pendingFeedback.current = null;
    updateDraft(pending.text);
  }, [target, checkOpen, tool, updateDraft]);
  return useCallback(
    (finding: ReviewCheckActionFinding, action: 'show' | 'inspect' | 'comment') => {
      if (isFenced()) return;
      if (
        !isSelectablePageElement(finding.target) ||
        (finding.kind === 'accessibility' && !finding.actionable)
      ) {
        setNavigationFailed(true);
        return;
      }
      if (!closeComment()) {
        setNavigationFailed(true);
        return;
      }
      cancelGesture();
      cancelVoiceInput();
      try {
        flushPendingPageStyleHistory();
        const opened = openDesignReviewTarget(finding.target, 'finding', true);
        if (!opened) {
          setNavigationFailed(true);
          return;
        }
        setNavigationFailed(false);
        if (action === 'inspect' && setDesignReviewTool('inspect') && checkOpen) {
          onInspectFromChecks();
        }
        if (action === 'comment') {
          const existing = readPropertiesComment(finding.target).comment;
          pendingFeedback.current = {
            target: finding.target,
            text: [
              existing,
              finding.kind === 'accessibility'
                ? [finding.title, finding.message].filter(Boolean).join('\n')
                : reviewCheckReason(finding),
            ]
              .filter(Boolean)
              .join('\n\n'),
          };
          if (!setDesignReviewTool('comment')) pendingFeedback.current = null;
        }
      } catch {
        setNavigationFailed(true);
      }
    },
    [
      closeComment,
      cancelGesture,
      cancelVoiceInput,
      setNavigationFailed,
      isFenced,
      checkOpen,
      onInspectFromChecks,
    ]
  );
}

function reviewPresentation(args: {
  enabled: boolean;
  mode: ReturnType<typeof getDesignReviewModeState>;
  popoverOpen: boolean;
  workspaceOpen: boolean;
}) {
  const { enabled, mode, popoverOpen, workspaceOpen } = args;
  const commentAllowed =
    mode.tool === 'comment' && !mode.checkOpen && mode.selectionOrigin !== 'finding';
  return {
    commentAllowed,
    inspectorOpen: popoverOpen && !mode.editingText && commentAllowed,
    toolPanelOpen:
      enabled &&
      workspaceOpen &&
      (mode.checkOpen ||
        (mode.tool !== 'comment' && mode.tool !== 'move' && mode.tool !== 'navigate')) &&
      !mode.editingText,
  };
}

function createSelectedElementActions(args: {
  selection: ReturnType<typeof readPageStyleSelectionSnapshot>;
  cancelVoiceInput(): void;
  setSettingsOpen: Dispatch<SetStateAction<boolean>>;
  setPopoverOpen: Dispatch<SetStateAction<boolean>>;
  setDeleteError: Dispatch<SetStateAction<boolean>>;
  activeTargetRef: { current: Element | null };
  mountedRef: { current: boolean };
  deleteRequestIdRef: { current: number };
  deletingTargetRef: { current: Element | null };
  session: ReviewSessionRuntime | undefined;
  isFenced(): boolean;
}) {
  const {
    selection,
    cancelVoiceInput,
    setSettingsOpen,
    setPopoverOpen,
    setDeleteError,
    activeTargetRef,
    mountedRef,
    deleteRequestIdRef,
    deletingTargetRef,
    session,
    isFenced,
  } = args;
  return {
    copyElement: async () =>
      selection
        ? copyDesignReviewText(
            serializeDesignReviewRecord(selection.element),
            'content.designReview.elementCopied'
          )
        : false,
    copyPath: async () => {
      if (selection)
        await copyDesignReviewText(selection.domPath, 'content.designReview.pathCopied');
    },
    delete: async () => {
      if (isFenced() || !selection) return;
      const target = selection.element;
      if (deletingTargetRef.current === target) return;
      setDeleteError(false);
      if (session) {
        const annotationId = browserAnnotationSession.getAnnotationId(target);
        const entry = session
          .getSnapshot()
          .records.find(
            (item) =>
              item.record.evidence.pageUrl === location.href &&
              item.record.annotationId === annotationId
          );
        if (entry) {
          const requestId = ++deleteRequestIdRef.current;
          deletingTargetRef.current = target;
          try {
            await session.deleteRecord(entry.id);
          } catch {
            if (deletingTargetRef.current === target) {
              deletingTargetRef.current = null;
            }
            if (!mountedRef.current) return;
            showToast(translate('content.designReview.sessionSaveFailed'), 'error');
            if (
              deleteRequestIdRef.current === requestId &&
              activeTargetRef.current === target &&
              getDesignReviewModeState().selection?.snapshot.element === target
            ) {
              setDeleteError(true);
            }
            return;
          }
          if (deletingTargetRef.current === target) {
            deletingTargetRef.current = null;
          }
          if (
            !mountedRef.current ||
            deleteRequestIdRef.current !== requestId ||
            activeTargetRef.current !== target ||
            getDesignReviewModeState().selection?.snapshot.element !== target
          ) {
            return;
          }
          cancelVoiceInput();
          dismissDesignReviewSelection();
          setSettingsOpen(false);
          setPopoverOpen(false);
          return;
        }
      }
      deleteDesignReviewRecord(target);
      cancelVoiceInput();
      dismissDesignReviewSelection();
      setSettingsOpen(false);
      setPopoverOpen(false);
    },
    selectAction: (action: BrowserDesignReviewAction) => {
      if (isFenced() || !selection) return;
      commitDesignReviewAction({ action, target: selection.element });
    },
  };
}

function useReviewWorkspaceVisibility(args: {
  enabled: boolean;
  selection: ReturnType<typeof getDesignReviewModeState>['selection'];
  tool: ReturnType<typeof getDesignReviewModeState>['tool'];
  checkOpen: boolean;
}) {
  const { enabled, selection, tool, checkOpen } = args;
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [workspaceOpen, setWorkspaceOpen] = useState(true);
  const [workspaceCollapsed, setWorkspaceCollapsed] = useState(false);
  useLayoutEffect(() => {
    setPopoverOpen(Boolean(selection));
    setSettingsOpen(false);
  }, [selection, tool, checkOpen]);
  useLayoutEffect(() => {
    if (selection) setWorkspaceOpen(true);
  }, [selection, tool]);
  useEffect(() => {
    if (!enabled) {
      setPanelOpen(false);
      setPopoverOpen(false);
      setSettingsOpen(false);
    }
  }, [enabled]);
  return {
    popoverOpen,
    setPopoverOpen,
    panelOpen,
    setPanelOpen,
    settingsOpen,
    setSettingsOpen,
    workspaceOpen,
    setWorkspaceOpen,
    workspaceCollapsed,
    setWorkspaceCollapsed,
  };
}

function useReviewWorkspaceTransitions(args: {
  enabled: boolean;
  ui: ReturnType<typeof useReviewWorkspaceVisibility>;
  checkOpen: boolean;
  tool: ReturnType<typeof getDesignReviewModeState>['tool'];
  closeComment(): boolean;
  cancelGesture(): boolean;
  cancelVoiceInput(): void;
  isFenced(): boolean;
}) {
  const { enabled, ui, checkOpen, tool, closeComment, cancelGesture, cancelVoiceInput, isFenced } =
    args;
  const [inspectFromChecks, setInspectFromChecks] = useState(false);
  const onInspectFromChecks = useCallback(() => setInspectFromChecks(true), []);
  useEffect(() => {
    if (!enabled) setInspectFromChecks(false);
  }, [enabled]);
  const { setWorkspaceOpen, setWorkspaceCollapsed, workspaceCollapsed } = ui;
  const closeCheck = useCallback(() => {
    if (!checkOpen) return false;
    closeDesignReviewChecks();
    setWorkspaceOpen(false);
    queryContentUiElement<HTMLElement>('[data-ui="content.toolbar.review-check"]')?.focus();
    return true;
  }, [checkOpen, setWorkspaceOpen]);
  useEffect(
    () =>
      registerDesignReviewToolSwitchRequestHandler(() => {
        if (isFenced()) return false;
        if (!closeComment()) return false;
        cancelGesture();
        cancelVoiceInput();
        try {
          flushPendingPageStyleHistory();
        } catch {
          return false;
        }
        setInspectFromChecks(false);
        setWorkspaceOpen(true);
        setWorkspaceCollapsed(false);
        return true;
      }),
    [
      closeComment,
      cancelGesture,
      cancelVoiceInput,
      setWorkspaceOpen,
      setWorkspaceCollapsed,
      isFenced,
    ]
  );
  return {
    closeCheck,
    onInspectFromChecks,
    workspace: {
      collapsed: workspaceCollapsed,
      toggleCollapsed: () => setWorkspaceCollapsed((current) => !current),
      close: () => {
        if (isFenced()) return;
        setInspectFromChecks(false);
        closeDesignReviewChecks();
        setWorkspaceOpen(false);
        queryContentUiElement<HTMLElement>(
          checkOpen
            ? '[data-ui="content.toolbar.review-check"]'
            : `[data-ui="content.toolbar.review-tool.${tool}"]`
        )?.focus();
      },
      returnToChecks:
        inspectFromChecks && !checkOpen && tool === 'inspect'
          ? () => {
              if (isFenced()) return;
              openDesignReviewChecks();
            }
          : undefined,
      comment: () => {
        if (isFenced()) return;
        setDesignReviewTool('comment');
      },
      inspect: () => {
        if (isFenced()) return;
        setDesignReviewTool('inspect');
      },
    },
  };
}

function openRecord(annotationId: number): boolean {
  const target = browserAnnotationSession.getLiveTarget(annotationId);
  if (!target) return false;
  if (!setDesignReviewTool('comment')) return false;
  return openDesignReviewTarget(target, 'feedback');
}

function useReviewFeedbackPanel(args: {
  enabled: boolean;
  session: ReviewSessionRuntime | undefined;
  sessionState: ReturnType<ReviewSessionRuntime['getSnapshot']> | null;
  panelOpen: boolean;
  setPanelOpen: Dispatch<SetStateAction<boolean>>;
  isFenced(): boolean;
}) {
  const { enabled, session, sessionState, panelOpen, setPanelOpen, isFenced } = args;
  return {
    close: () => {
      setPanelOpen(false);
      session?.setPanelOpen(false);
    },
    openRecord: (annotationId: number) => (isFenced() ? false : openRecord(annotationId)),
    open: enabled && (sessionState?.panelOpen ?? panelOpen),
    toggle: () => {
      if (session) session.setPanelOpen(!sessionState?.panelOpen);
      else setPanelOpen((current) => !current);
    },
  };
}

const subscribeWithoutReviewSession = () => () => undefined;
const getNoReviewSession = () => null;

export function useDesignReviewController(params: UseDesignReviewControllerParams) {
  const modeState = useSyncExternalStore(
    subscribeToDesignReviewMode,
    getDesignReviewModeState,
    getDesignReviewModeState
  );
  const sessionState = useSyncExternalStore(
    params.session?.subscribe ?? subscribeWithoutReviewSession,
    params.session?.getSnapshot ?? getNoReviewSession,
    getNoReviewSession
  );
  const enabled = params.enabled && modeState.enabled;
  const activeSelection = enabled ? modeState.selection : null;
  const activeElement = activeSelection?.snapshot.element ?? null;
  const { selection, revision: sessionRevision } = useLiveReviewSelection(activeSelection);
  const isFenced = useCallback(() => isDesignReviewClearFenced(params.session), [params.session]);
  const clearPending = Boolean(
    sessionState?.destructiveMutationPending ||
    browserAnnotationSession.isDesignReviewMutationFenced?.() ||
    pagePreparationHistory.isTransactionFenced?.('design-review')
  );
  const [deleteError, setDeleteError] = useState(false);
  const mountedRef = useRef(true);
  const activeTargetRef = useRef<Element | null>(null);
  const deleteRequestIdRef = useRef(0);
  const deletingTargetRef = useRef<Element | null>(null);
  activeTargetRef.current = selection?.element ?? null;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    deleteRequestIdRef.current += 1;
    deletingTargetRef.current = null;
    setDeleteError(false);
  }, [activeElement, enabled]);
  const readTreeNavigation = useDesignReviewTreeNavigation(selection?.element ?? null);
  const ui = useReviewWorkspaceVisibility({
    enabled: params.enabled,
    selection: activeSelection,
    tool: modeState.tool,
    checkOpen: modeState.checkOpen,
  });
  const { popoverOpen, setPopoverOpen, settingsOpen, setSettingsOpen, workspaceOpen } = ui;
  const panel = useReviewFeedbackPanel({
    enabled: params.enabled,
    session: params.session,
    sessionState,
    panelOpen: ui.panelOpen,
    setPanelOpen: ui.setPanelOpen,
    isFenced,
  });
  const presentation = reviewPresentation({ enabled, mode: modeState, popoverOpen, workspaceOpen });
  const comment = useDesignReviewCommentController({
    open: popoverOpen && presentation.commentAllowed,
    selection: presentation.commentAllowed ? selection : null,
  });
  const closeComment = comment.close;
  const cancelVoiceInput = comment.cancelVoice;
  const draftState = usePageStyleDraftState(selection);
  const tools = useDesignReviewTools(enabled, selection, draftState.setValues);
  const { cancelGesture, finish: finishTools } = tools;
  const valueActions = usePageStyleValueActions({
    defaultValues: draftState.defaultValues,
    selection,
    setValues: draftState.setValues,
  });
  const record = selection ? readDesignReviewRecord(selection.element) : null;
  const action = record?.designReview?.action ?? 'refine';

  const transitions = useReviewWorkspaceTransitions({
    enabled,
    ui,
    checkOpen: modeState.checkOpen,
    tool: modeState.tool,
    closeComment,
    cancelGesture: tools.cancelGesture,
    cancelVoiceInput,
    isFenced,
  });
  const closePopover = useDesignReviewPopoverDismissal({
    closeComment,
    setPopoverOpen,
    cancelVoiceInput,
    voiceActive: comment.view.voice.active || comment.view.voice.pending,
    cancelToolGesture: tools.cancelGesture,
    cancelCssEditing: tools.cssDrafts.cancelEditing,
    cancelMeasureLayer: dismissDesignReviewMeasureLayer,
    closeCheck: transitions.closeCheck,
    isFenced,
  });

  const wasClearPendingRef = useRef(false);
  useEffect(() => cancelVoiceInput(), [activeSelection, cancelVoiceInput]);
  useEffect(() => {
    const enteredPending = clearPending && !wasClearPendingRef.current;
    wasClearPendingRef.current = clearPending;
    if (!enteredPending) return;
    cancelVoiceInput();
    cancelGesture();
  }, [clearPending, cancelVoiceInput, cancelGesture]);

  const guardedFinish = useCallback(() => {
    if (isFenced()) return;
    finishTools();
  }, [finishTools, isFenced]);

  const guardedTools = useMemo(
    () => ({
      ...tools,
      cssDrafts: {
        ...tools.cssDrafts,
        write: (...args: Parameters<typeof tools.cssDrafts.write>) => {
          if (isFenced()) return;
          tools.cssDrafts.write(...args);
        },
        accept: (...args: Parameters<typeof tools.cssDrafts.accept>) => {
          if (isFenced()) return;
          tools.cssDrafts.accept(...args);
        },
        beginApply: (...args: Parameters<typeof tools.cssDrafts.beginApply>) => {
          if (isFenced()) return null;
          return tools.cssDrafts.beginApply(...args);
        },
        discard: (...args: Parameters<typeof tools.cssDrafts.discard>) => {
          if (isFenced()) return;
          tools.cssDrafts.discard(...args);
        },
      },
      apply: async (...args: Parameters<typeof tools.apply>) => {
        if (isFenced()) return;
        return tools.apply(...args);
      },
      finish: guardedFinish,
    }),
    [tools, isFenced, guardedFinish]
  );

  const checks = useDesignReviewChecks(enabled, modeState.checkOpen, selection?.element ?? null);
  const onFinding = useCheckFindingNavigation({
    checkOpen: modeState.checkOpen,
    tool: modeState.tool,
    target: selection?.element ?? null,
    closeComment,
    cancelGesture: tools.cancelGesture,
    cancelVoiceInput,
    updateDraft: comment.draftActions.updateDraft,
    setNavigationFailed: checks.setNavigationFailed,
    onInspectFromChecks: transitions.onInspectFromChecks,
    isFenced,
  });

  return {
    actions: {
      tools: guardedTools,
      close: closePopover,
      comment: {
        commit: () => (isFenced() ? false : comment.draftActions.commit()),
        endComposition: (value: string) => {
          if (isFenced()) return;
          comment.draftActions.endComposition(value);
        },
        startComposition: () => {
          if (isFenced()) return;
          comment.draftActions.startComposition();
        },
        updateDraft: (value: string) => {
          if (isFenced()) return;
          comment.draftActions.updateDraft(value);
        },
      },
      ...createSelectedElementActions({
        selection,
        cancelVoiceInput,
        setSettingsOpen,
        setPopoverOpen,
        setDeleteError,
        activeTargetRef,
        mountedRef,
        deleteRequestIdRef,
        deletingTargetRef,
        session: params.session,
        isFenced,
      }),
      navigateElement: createDesignReviewNavigationAction({
        readTargets: readTreeNavigation,
        closeComment,
        cancelVoiceInput,
        isFenced,
      }),
      toggleSelectionFrame: toggleDesignReviewSelectionFrame,
      resetAllValues: () => {
        if (isFenced()) return;
        valueActions.resetAllValues();
      },
      resetValue: (property: Parameters<typeof valueActions.resetValue>[0]) => {
        if (isFenced()) return;
        valueActions.resetValue(property);
      },
      setSettingsOpen: (open: boolean) => {
        if (open) {
          if (isFenced()) return;
          setDesignReviewTool('inspect');
        } else {
          setSettingsOpen(false);
        }
      },
      text: createDesignReviewTextActions({
        target: selection?.element ?? null,
        closeComment,
        cancelVoiceInput,
        setSettingsOpen,
        isFenced,
      }),
      setSideFieldLinked: draftState.setSideFieldLinked,
      updateValue: (
        property: Parameters<typeof valueActions.updateValue>[0],
        value: Parameters<typeof valueActions.updateValue>[1]
      ) => {
        if (isFenced()) return;
        valueActions.updateValue(property, value);
      },
      updateValues: (updates: Parameters<typeof valueActions.updateValues>[0]) => {
        if (isFenced()) return;
        valueActions.updateValues(updates);
      },
      voice: {
        start: (caretPosition: number) => {
          if (isFenced()) return;
          comment.startVoice(caretPosition);
        },
        stop: comment.stopVoice,
        cancel: cancelVoiceInput,
      },
    },
    clearPending,
    tool: modeState.tool,
    checkOpen: modeState.checkOpen,
    checks,
    onFinding,
    toolPanelOpen: presentation.toolPanelOpen,
    workspace: transitions.workspace,
    inspectorOpen: presentation.inspectorOpen,
    deleteError,
    enabled,
    panel,
    viewState: {
      action,
      valueError: valueActions.error,
      selectionFrameHidden: modeState.selectionFrameHidden === true,
      canResetAllValues: Boolean(
        modeState.tool === 'inspect' &&
        selection &&
        getInspectorResetDeclarations(selection.element, record).length
      ),
      measure: modeState.measure,
      anchor: activeSelection?.anchor ?? null,
      comment: comment.view.comment,
      defaultValues: draftState.defaultValues,
      draftPatch: draftState.draftPatch,
      modifiedProperties: draftState.modifiedProperties,
      selection,
      settingsOpen,
      treeNavigation: readTreeNavigation(),
      text: {
        editable: Boolean(selection && canEditDesignReviewText(selection.element)),
        modified: Boolean(record?.textChange),
        preview: selection?.element.textContent?.trim().slice(0, 80) ?? '',
        resettable: Boolean(selection && canResetDesignReviewText(selection.element)),
      },
      sideFieldLinks: draftState.sideFieldLinks,
      values: draftState.values,
      voice: comment.view.voice,
    },
    sessionRevision,
  };
}
