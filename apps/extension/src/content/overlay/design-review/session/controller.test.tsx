// @vitest-environment jsdom

import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  browserAnnotationSession,
  createBrowserAnnotationTargetEvidence,
} from '../../../parser/page-preparation/annotations';
import {
  createReviewSessionRuntime,
  type ReviewSessionRuntime,
} from '../../../application/design-review-session/runtime';
import type { DesignReviewTool } from '../../../selection/design-review';
import type { PageStyleSelectionSnapshot } from '../../../selection/design-review/snapshot';

const controllerMocks = vi.hoisted(() => ({
  openTarget: vi.fn(() => true),
  flushHistory: vi.fn(),
  showToast: vi.fn(),
  closeComment: vi.fn(() => true),
  canEditText: vi.fn(() => true),
  canResetText: vi.fn(() => false),
  editText: vi.fn(() => true),
  resetText: vi.fn(() => true),
  dismissSelection: vi.fn(),
  dismissRequestHandler: null as ((event?: KeyboardEvent) => boolean) | null,
  registerDismissRequestHandler: vi.fn((handler: (event?: KeyboardEvent) => boolean) => {
    controllerMocks.dismissRequestHandler = handler;
    return () => {
      if (controllerMocks.dismissRequestHandler === handler) {
        controllerMocks.dismissRequestHandler = null;
      }
    };
  }),
  toolSwitchRequestHandler: null as ((tool: DesignReviewTool) => boolean) | null,
  registerToolSwitchRequestHandler: vi.fn((handler: (tool: DesignReviewTool) => boolean) => {
    controllerMocks.toolSwitchRequestHandler = handler;
    return () => {
      if (controllerMocks.toolSwitchRequestHandler === handler) {
        controllerMocks.toolSwitchRequestHandler = null;
      }
    };
  }),
  setTool: vi.fn((tool: DesignReviewTool) => {
    if (
      controllerMocks.toolSwitchRequestHandler &&
      !controllerMocks.toolSwitchRequestHandler(tool)
    ) {
      return false;
    }
    designReviewModeState.tool = tool;
    designReviewModeState.checkOpen = false;
    designReviewModeState.selectionOrigin = 'tool';
    return true;
  }),
  cancelVoiceInput: vi.fn(),
  updateDraft: vi.fn(),
  readComment: vi.fn(() => ({ comment: 'Existing feedback', marker: null })),
  voiceActive: false,
  voicePending: false,
}));

const target = document.createElement('button');
const selection: PageStyleSelectionSnapshot = {
  domPath: 'html > body > button',
  element: target,
  kind: 'text',
  patch: { declarations: [] },
  selectorLabel: 'button',
  tagName: 'button',
  textPreview: 'Save',
};
const designReviewModeState = {
  enabled: true,
  editingText: false,
  tool: 'comment' as DesignReviewTool,
  checkOpen: false,
  selectionOrigin: 'page' as 'page' | 'finding' | 'tool',
  measure: { a: null, b: null, preview: null, slot: 'a' as const, replacing: false },
  selection: { anchor: { x: 20, y: 30 }, snapshot: selection },
};

vi.mock('../../../selection/design-review', () => ({
  canEditDesignReviewText: controllerMocks.canEditText,
  canResetDesignReviewText: controllerMocks.canResetText,
  startDesignReviewTextEditing: controllerMocks.editText,
  resetDesignReviewText: controllerMocks.resetText,
  DesignReviewModeState: undefined,
  disableDesignReviewMode: vi.fn(),
  dismissDesignReviewSelection: controllerMocks.dismissSelection,
  closeDesignReviewChecks: vi.fn(() => {
    designReviewModeState.checkOpen = false;
  }),
  enableDesignReviewMode: vi.fn(),
  getDesignReviewModeState: () => designReviewModeState,
  openDesignReviewTarget: controllerMocks.openTarget,
  openDesignReviewChecks: vi.fn(() => {
    if (
      controllerMocks.toolSwitchRequestHandler &&
      !controllerMocks.toolSwitchRequestHandler(designReviewModeState.tool)
    )
      return false;
    designReviewModeState.checkOpen = true;
    return true;
  }),
  registerDesignReviewInspectorDismissRequestHandler: controllerMocks.registerDismissRequestHandler,
  setDesignReviewTool: controllerMocks.setTool,
  toggleDesignReviewSelectionFrame: vi.fn(),
  dismissDesignReviewMeasureLayer: vi.fn(() => false),
  registerDesignReviewToolSwitchRequestHandler: controllerMocks.registerToolSwitchRequestHandler,
  subscribeToDesignReviewMode: () => () => undefined,
}));

vi.mock('./comment-draft', () => ({
  usePageStyleCommentDraft: () => ({
    closeComment: controllerMocks.closeComment,
    commentCommitFailed: false,
    commentDraft: '',
    commitComment: vi.fn(() => true),
    endCommentComposition: vi.fn(),
    markerNumber: null,
    startCommentComposition: vi.fn(),
    updateCommentDraft: controllerMocks.updateDraft,
  }),
}));

vi.mock('./comment-voice-input', () => ({
  useDesignReviewCommentVoiceInput: () => ({
    actions: { start: vi.fn(), stop: vi.fn(), cancel: controllerMocks.cancelVoiceInput },
    state: {
      active: controllerMocks.voiceActive,
      pending: controllerMocks.voicePending,
      audioLevel: 0,
      caretPosition: null,
      errorCode: null,
      phase: 'idle',
    },
  }),
}));

vi.mock('./draft', () => ({
  usePageStyleDraftState: () => ({
    defaultValues: {},
    draftPatch: { declarations: [] },
    modifiedProperties: [],
    setSideFieldLinked: vi.fn(),
    setValues: vi.fn(),
    sideFieldLinks: {},
    values: {},
  }),
}));

vi.mock('../value-editing/actions', () => ({
  getInspectorResetDeclarations: vi.fn(() => []),
  usePageStyleValueActions: () => ({
    resetValue: vi.fn(),
    resetAllValues: vi.fn(),
    updateValue: vi.fn(),
    updateValues: vi.fn(),
  }),
}));

vi.mock('../runtime/record', () => ({
  commitDesignReviewAction: vi.fn(),
  createDesignReviewResetBatch: vi.fn(),
  deleteDesignReviewRecord: vi.fn(),
  readDesignReviewRecord: vi.fn(() => null),
  retainDesignReviewRecovery: vi.fn(),
  serializeDesignReviewRecord: vi.fn(() => ''),
}));

vi.mock('../runtime/comment', () => ({ readPropertiesComment: controllerMocks.readComment }));

vi.mock('./clipboard', () => ({
  copyDesignReviewText: vi.fn(async () => true),
}));
vi.mock('../runtime/actions', () => ({
  flushPendingPageStyleHistory: controllerMocks.flushHistory,
}));
vi.mock('@sniptale/ui/product-feedback/toast-service', () => ({
  showToast: controllerMocks.showToast,
}));

import { useDesignReviewController } from './controller';

let host: HTMLDivElement;
let latest: ReturnType<typeof useDesignReviewController> | null = null;
let root: Root | null = null;

function Harness(props: { session?: ReviewSessionRuntime } = {}) {
  latest = useDesignReviewController({ enabled: true, ...props });
  return null;
}

beforeEach(async () => {
  Object.defineProperty(document.body, 'getClientRects', {
    configurable: true,
    value: () => [new DOMRect(0, 0, 1280, 560)],
  });
  Object.defineProperty(target, 'getClientRects', {
    configurable: true,
    value: () => [new DOMRect(0, 0, 200, 40)],
  });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  controllerMocks.closeComment.mockReturnValue(true);
  controllerMocks.openTarget.mockReturnValue(true);
  controllerMocks.flushHistory.mockReset();
  controllerMocks.voiceActive = false;
  controllerMocks.voicePending = false;
  designReviewModeState.tool = 'comment';
  designReviewModeState.editingText = false;
  designReviewModeState.checkOpen = false;
  designReviewModeState.selectionOrigin = 'page';
  designReviewModeState.selection = { anchor: { x: 20, y: 30 }, snapshot: selection };
  target.textContent = 'Save';
  host = document.createElement('div');
  document.body.append(host, target);
  root = createRoot(host);
  await act(async () => root?.render(<Harness />));
});

afterEach(() => {
  Reflect.deleteProperty(document.body, 'getClientRects');
  Reflect.deleteProperty(target, 'getClientRects');
  act(() => root?.unmount());
  root = null;
  latest = null;
  controllerMocks.dismissRequestHandler = null;
  controllerMocks.toolSwitchRequestHandler = null;
  document.body.replaceChildren();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it('autosaves and closes the inspector through the picker outside-dismiss request', () => {
  expect(latest?.inspectorOpen).toBe(true);

  act(() => expect(controllerMocks.dismissRequestHandler?.()).toBe(true));

  expect(controllerMocks.closeComment).toHaveBeenCalledOnce();
  expect(controllerMocks.cancelVoiceInput).toHaveBeenCalledTimes(2);
  expect(controllerMocks.dismissSelection).toHaveBeenCalledOnce();
  expect(latest?.inspectorOpen).toBe(false);
});

it('finishes the comment before text editing and hides only the inspector during input', async () => {
  act(() => latest?.actions.text.edit());
  expect(controllerMocks.editText).toHaveBeenCalledOnce();
  expect(controllerMocks.dismissSelection).not.toHaveBeenCalled();
  designReviewModeState.editingText = true;
  await act(async () => root?.render(<Harness />));
  expect(latest?.inspectorOpen).toBe(false);
  expect(latest?.enabled).toBe(true);
  target.textContent = 'Changed';
  designReviewModeState.tool = 'comment';
  designReviewModeState.editingText = false;
  designReviewModeState.checkOpen = false;
  designReviewModeState.selectionOrigin = 'page';
  await act(async () => root?.render(<Harness />));
  expect(latest?.inspectorOpen).toBe(true);
  expect(latest?.viewState.text.preview).toBe('Changed');
});

it('saves the comment and flushes properties before selecting another tree element', () => {
  act(() => latest?.actions.navigateElement(document.body));
  expect(controllerMocks.openTarget).toHaveBeenCalledWith(document.body);
  expect(controllerMocks.closeComment.mock.invocationCallOrder[0]).toBeLessThan(
    controllerMocks.flushHistory.mock.invocationCallOrder[0]!
  );
  expect(controllerMocks.flushHistory.mock.invocationCallOrder[0]).toBeLessThan(
    controllerMocks.openTarget.mock.invocationCallOrder[0]!
  );
  expect(controllerMocks.dismissSelection).not.toHaveBeenCalled();
});

it('retains the current element when its comment cannot be saved or the target is detached', () => {
  controllerMocks.closeComment.mockReturnValue(false);
  act(() => latest?.actions.navigateElement(document.body));
  controllerMocks.closeComment.mockReturnValue(true);
  act(() => latest?.actions.navigateElement(document.createElement('div')));
  expect(controllerMocks.openTarget).not.toHaveBeenCalled();
  expect(controllerMocks.flushHistory).not.toHaveBeenCalled();
  expect(latest?.inspectorOpen).toBe(true);
});

it.each(['refused', 'history failure'] as const)(
  'keeps selection and reports %s during tree navigation',
  (failure) => {
    if (failure === 'refused') controllerMocks.openTarget.mockReturnValue(false);
    else
      controllerMocks.flushHistory.mockImplementationOnce(() => {
        throw new Error('Cannot flush');
      });
    act(() => latest?.actions.navigateElement(document.body));
    expect(controllerMocks.showToast).toHaveBeenCalledWith(expect.any(String), 'error');
    expect(controllerMocks.dismissSelection).not.toHaveBeenCalled();
    expect(latest?.inspectorOpen).toBe(true);
  }
);

it('preserves a failed comment draft before either text action', () => {
  controllerMocks.closeComment.mockReturnValue(false);
  act(() => {
    latest?.actions.text.edit();
    latest?.actions.text.reset();
  });
  expect(controllerMocks.editText).not.toHaveBeenCalled();
  expect(controllerMocks.resetText).not.toHaveBeenCalled();
  expect(latest?.inspectorOpen).toBe(true);
});

it('keeps the inspector open and selected when automatic save fails', () => {
  controllerMocks.closeComment.mockReturnValue(false);

  act(() => expect(controllerMocks.dismissRequestHandler?.()).toBe(false));

  expect(controllerMocks.dismissSelection).not.toHaveBeenCalled();
  expect(latest?.inspectorOpen).toBe(true);
});

it('stops voice on the first dismissal request and closes only on the second', async () => {
  controllerMocks.voiceActive = true;
  await act(async () => root?.render(<Harness />));
  controllerMocks.cancelVoiceInput.mockClear();
  controllerMocks.closeComment.mockClear();
  controllerMocks.dismissSelection.mockClear();

  act(() => expect(controllerMocks.dismissRequestHandler?.()).toBe(true));
  expect(controllerMocks.cancelVoiceInput).toHaveBeenCalledOnce();
  expect(controllerMocks.closeComment).not.toHaveBeenCalled();
  expect(controllerMocks.dismissSelection).not.toHaveBeenCalled();
  expect(latest?.inspectorOpen).toBe(true);

  controllerMocks.voiceActive = false;
  controllerMocks.voicePending = false;
  await act(async () => root?.render(<Harness />));
  act(() => expect(controllerMocks.dismissRequestHandler?.()).toBe(true));

  expect(controllerMocks.cancelVoiceInput).toHaveBeenCalledTimes(2);
  expect(controllerMocks.closeComment).toHaveBeenCalledOnce();
  expect(controllerMocks.dismissSelection).toHaveBeenCalledOnce();
  expect(latest?.inspectorOpen).toBe(false);
});

it('cancels processing on dismissal before closing the comment', async () => {
  controllerMocks.voicePending = true;
  await act(async () => root?.render(<Harness />));
  controllerMocks.cancelVoiceInput.mockClear();
  controllerMocks.closeComment.mockClear();
  act(() => expect(controllerMocks.dismissRequestHandler?.()).toBe(true));
  expect(controllerMocks.cancelVoiceInput).toHaveBeenCalledOnce();
  expect(controllerMocks.closeComment).not.toHaveBeenCalled();
  expect(latest?.inspectorOpen).toBe(true);
});

it('refuses finding navigation when the comment owner cannot close', () => {
  controllerMocks.closeComment.mockReturnValue(false);
  const finding = {
    id: 'f',
    target,
    label: 'button',
    kind: 'positive-tabindex' as const,
    evidence: { value: 2 },
  };
  act(() => latest?.onFinding(finding, 'show'));
  expect(controllerMocks.openTarget).not.toHaveBeenCalled();
  expect(latest?.checks.navigationFailed).toBe(true);
});

it('shows a finding through its origin without selecting a page tool', () => {
  const finding = {
    id: 'f',
    target,
    label: 'button',
    kind: 'positive-tabindex' as const,
    evidence: { value: 2 },
  };
  act(() => latest?.onFinding(finding, 'show'));
  expect(controllerMocks.openTarget).toHaveBeenCalledWith(target, 'finding', true);
  expect(latest?.checks.navigationFailed).toBe(false);
});

it('rejects hidden local findings rather than navigating to their ancestors', () => {
  const finding = {
    id: 'f',
    target,
    label: 'button',
    kind: 'positive-tabindex' as const,
    evidence: { value: 2 },
  };
  try {
    target.style.display = 'none';
    act(() => latest?.onFinding(finding, 'show'));
    expect(controllerMocks.openTarget).not.toHaveBeenCalled();
    expect(latest?.checks.navigationFailed).toBe(true);
  } finally {
    target.style.removeProperty('display');
  }
});

it('returns to retained checks only from a successful finding inspection', async () => {
  designReviewModeState.checkOpen = true;
  await act(async () => root?.render(<Harness />));
  const finding = {
    id: 'f',
    target,
    label: 'button',
    kind: 'positive-tabindex' as const,
    evidence: { value: 2 },
  };
  await act(async () => {
    latest?.onFinding(finding, 'inspect');
    root?.render(<Harness />);
  });
  expect(designReviewModeState.tool).toBe('inspect');
  expect(latest?.checkOpen).toBe(false);
  expect(latest?.workspace.returnToChecks).toBeTypeOf('function');
  controllerMocks.closeComment.mockReturnValue(false);
  await act(async () => {
    latest?.workspace.returnToChecks?.();
    root?.render(<Harness />);
  });
  expect(latest?.checkOpen).toBe(false);
  expect(latest?.workspace.returnToChecks).toBeTypeOf('function');
  controllerMocks.closeComment.mockReturnValue(true);
  await act(async () => {
    latest?.workspace.returnToChecks?.();
    root?.render(<Harness />);
  });
  expect(latest?.checkOpen).toBe(true);
  expect(latest?.workspace.returnToChecks).toBeUndefined();
});

it('appends a finding to existing feedback only after explicit Comment handoff', async () => {
  designReviewModeState.checkOpen = true;
  designReviewModeState.selectionOrigin = 'finding';
  await act(async () => root?.render(<Harness />));
  expect(latest?.inspectorOpen).toBe(false);
  const finding = {
    id: 'f',
    target,
    label: 'button',
    kind: 'positive-tabindex' as const,
    evidence: { value: 2 },
  };
  await act(async () => {
    latest?.onFinding(finding, 'comment');
    root?.render(<Harness />);
  });
  expect(controllerMocks.updateDraft).toHaveBeenCalledWith(
    expect.stringMatching(/^Existing feedback\n\n.+/u)
  );
});

it('keeps finding navigation out of the automatic Comment presentation after Check closes', async () => {
  designReviewModeState.selectionOrigin = 'finding';
  await act(async () => root?.render(<Harness />));
  expect(latest?.inspectorOpen).toBe(false);
});

it('refreshes the selected source and its observation revision after canonical edits and replay', () => {
  Object.defineProperty(target, 'getClientRects', {
    configurable: true,
    value: () => [new DOMRect(0, 0, 200, 40)],
  });
  const evidence = createBrowserAnnotationTargetEvidence(target);
  const change = (value: string) => ({
    property: 'width',
    order: 1,
    before: { value: '', priority: '' },
    after: { value, priority: '' },
  });
  act(() => {
    target.style.width = '50%';
    browserAnnotationSession.recordPropertyChanges({ target, evidence, changes: [change('50%')] });
  });
  const accepted = browserAnnotationSession.captureSnapshot();
  const revision = latest!.sessionRevision;
  const width = () =>
    latest!.viewState.selection!.patch.declarations.find((item) => item.property === 'width')
      ?.value;
  expect(width()).toBe('50%');
  act(() => {
    target.style.width = '25%';
    browserAnnotationSession.recordPropertyChanges({ target, evidence, changes: [change('25%')] });
  });
  expect(latest!.sessionRevision).toBeGreaterThan(revision);
  expect(width()).toBe('25%');
  act(() => {
    target.style.width = '50%';
    browserAnnotationSession.applySnapshot(accepted);
  });
  expect(width()).toBe('50%');
  Reflect.deleteProperty(target, 'getClientRects');
  browserAnnotationSession.resetForDocument();
});

it.each([
  { tool: 'inspect' as const, dismiss: 'close' },
  { tool: 'compare' as const, dismiss: 'close' },
  { tool: 'inspect' as const, dismiss: 'Escape' },
  { tool: 'compare' as const, dismiss: 'Escape' },
])(
  'keeps $tool workspace closed after Check $dismiss while retaining the selected identity',
  async ({ tool, dismiss }) => {
    designReviewModeState.tool = tool;
    designReviewModeState.checkOpen = true;
    await act(async () => root?.render(<Harness />));
    const selected = designReviewModeState.selection;
    expect(latest?.toolPanelOpen).toBe(true);
    await act(async () => {
      if (dismiss === 'close') latest?.workspace.close();
      else controllerMocks.dismissRequestHandler?.(new KeyboardEvent('keydown', { key: 'Escape' }));
      root?.render(<Harness />);
    });
    expect(designReviewModeState.checkOpen).toBe(false);
    expect(latest?.toolPanelOpen).toBe(false);
    expect(latest?.tool).toBe(tool);
    expect(designReviewModeState.selection).toBe(selected);
  }
);

it.each(['inspect', 'compare'] as const)(
  'resumes the existing %s workspace when Check presentation closes without a workspace dismissal',
  async (tool) => {
    designReviewModeState.tool = tool;
    designReviewModeState.checkOpen = true;
    await act(async () => root?.render(<Harness />));
    await act(async () => {
      designReviewModeState.checkOpen = false;
      root?.render(<Harness />);
    });
    expect(latest?.toolPanelOpen).toBe(true);
    expect(latest?.tool).toBe(tool);
  }
);

it('binds feedback panel visibility and selected-record deletion to the persistent session', async () => {
  act(() => browserAnnotationSession.resetForDocument());
  let revision = 0;
  const lease = crypto.randomUUID();
  const removeTarget = vi.fn();
  const session = createReviewSessionRuntime({
    request: async (message) => ({
      requestId: message.requestId,
      status: 'ready',
      lease,
      revision: message.kind === 'open' ? revision : ++revision,
      available: false,
    }),
    annotations: browserAnnotationSession,
    pageUrl: () => location.href,
    resolve: () => target,
    openTarget: () => true,
    navigate: vi.fn(),
    removeTarget,
    clearTargets: async () => undefined,
    capture: async () => null,
    restoreMode: vi.fn(),
  });
  await act(async () => {
    await session.open();
    session.setMode(true, 'comment');
    browserAnnotationSession.setComment({
      target,
      comment: 'Persistent selected feedback',
      evidence: createBrowserAnnotationTargetEvidence(target),
    });
    session.changed();
    session.setPanelOpen(true);
    await session.flush();
    root?.render(<Harness session={session} />);
  });
  expect(latest?.panel.open).toBe(true);
  await act(async () => {
    latest?.panel.close();
    await session.flush();
  });
  expect(session.getSnapshot().panelOpen).toBe(false);
  expect(latest?.panel.open).toBe(false);
  await act(async () => {
    latest?.panel.toggle();
    await session.flush();
  });
  expect(session.getSnapshot().panelOpen).toBe(true);
  expect(latest?.panel.open).toBe(true);
  await act(async () => {
    await latest?.actions.delete();
    await session.flush();
  });
  expect(removeTarget).toHaveBeenCalledWith(target);
  expect(controllerMocks.dismissSelection).toHaveBeenCalledOnce();
  expect(latest?.inspectorOpen).toBe(false);
  expect(latest?.deleteError).toBe(false);
  expect(session.getSnapshot().records).toHaveLength(0);
  expect(session.getSnapshot().canUndo).toBe(true);
  await act(async () => {
    await session.undoDelete();
  });
  expect(session.getSnapshot().records).toHaveLength(1);
  session.dispose();
  act(() => browserAnnotationSession.resetForDocument());
});

it('retains the selected popover and shows a local error when persistent deletion is refused', async () => {
  act(() => browserAnnotationSession.resetForDocument());
  let revision = 0;
  let refuseSave = false;
  const lease = crypto.randomUUID();
  const removeTarget = vi.fn();
  const session = createReviewSessionRuntime({
    request: async (message) => {
      if (refuseSave && message.kind === 'save') {
        throw new Error('Persistence refused');
      }
      return {
        requestId: message.requestId,
        status: 'ready',
        lease,
        revision: message.kind === 'open' ? revision : ++revision,
        available: false,
      };
    },
    annotations: browserAnnotationSession,
    pageUrl: () => location.href,
    resolve: () => target,
    openTarget: () => true,
    navigate: vi.fn(),
    removeTarget,
    clearTargets: async () => undefined,
    capture: async () => null,
    restoreMode: vi.fn(),
  });
  await act(async () => {
    await session.open();
    session.setMode(true, 'comment');
    browserAnnotationSession.setComment({
      target,
      comment: 'Refused delete feedback',
      evidence: createBrowserAnnotationTargetEvidence(target),
    });
    session.changed();
    await session.flush();
    root?.render(<Harness session={session} />);
  });
  refuseSave = true;
  await act(async () => {
    await latest?.actions.delete();
  });
  expect(controllerMocks.dismissSelection).not.toHaveBeenCalled();
  expect(latest?.inspectorOpen).toBe(true);
  expect(latest?.deleteError).toBe(true);
  expect(controllerMocks.showToast).toHaveBeenCalledWith(expect.any(String), 'error');
  expect(session.getSnapshot().records).toHaveLength(1);
  session.dispose();
  act(() => browserAnnotationSession.resetForDocument());
});

it('does not dismiss a newly selected target when an earlier persistent deletion completes', async () => {
  act(() => browserAnnotationSession.resetForDocument());
  let revision = 0;
  let deferDeleteSave = false;
  let markDeleteSaveStarted: () => void = () => undefined;
  const deleteSaveStarted = new Promise<void>((resolve) => {
    markDeleteSaveStarted = resolve;
  });
  let resolveDeleteSave: () => void = () => undefined;
  const lease = crypto.randomUUID();
  const secondTarget = document.createElement('a');
  secondTarget.textContent = 'Next';
  document.body.append(secondTarget);
  const secondSelection: PageStyleSelectionSnapshot = {
    domPath: 'html > body > a',
    element: secondTarget,
    kind: 'text',
    patch: { declarations: [] },
    selectorLabel: 'a',
    tagName: 'a',
    textPreview: 'Next',
  };
  const session = createReviewSessionRuntime({
    request: async (message) => {
      if (deferDeleteSave && message.kind === 'save') {
        markDeleteSaveStarted();
        await new Promise<void>((resolve) => {
          resolveDeleteSave = resolve;
        });
      }
      return {
        requestId: message.requestId,
        status: 'ready',
        lease,
        revision: message.kind === 'open' ? revision : ++revision,
        available: false,
      };
    },
    annotations: browserAnnotationSession,
    pageUrl: () => location.href,
    resolve: () => target,
    openTarget: () => true,
    navigate: vi.fn(),
    removeTarget: vi.fn(),
    clearTargets: async () => undefined,
    capture: async () => null,
    restoreMode: vi.fn(),
  });
  await act(async () => {
    await session.open();
    session.setMode(true, 'comment');
    browserAnnotationSession.setComment({
      target,
      comment: 'In-flight delete feedback',
      evidence: createBrowserAnnotationTargetEvidence(target),
    });
    session.changed();
    await session.flush();
    root?.render(<Harness session={session} />);
  });
  deferDeleteSave = true;
  let deletePromise: Promise<void> | undefined;
  await act(async () => {
    deletePromise = latest?.actions.delete();
    await deleteSaveStarted;
  });
  expect(controllerMocks.dismissSelection).not.toHaveBeenCalled();

  designReviewModeState.selection = { anchor: { x: 40, y: 50 }, snapshot: secondSelection };
  await act(async () => root?.render(<Harness session={session} />));

  await act(async () => {
    resolveDeleteSave();
    await deletePromise;
  });
  expect(controllerMocks.dismissSelection).not.toHaveBeenCalled();
  expect(latest?.inspectorOpen).toBe(true);
  expect(latest?.viewState.selection?.element).toBe(secondTarget);
  expect(session.getSnapshot().records).toHaveLength(0);
  expect(session.getSnapshot().canUndo).toBe(true);
  session.dispose();
  act(() => browserAnnotationSession.resetForDocument());
});

it('switches Comment to Inspect via toolSwitch and preserves marker and comment on return', async () => {
  act(() => browserAnnotationSession.resetForDocument());
  try {
    // 1. Refused comment commit blocks transition to Inspect and preserves selection/popover.
    controllerMocks.closeComment.mockReturnValue(false);
    await act(async () => {
      latest?.workspace.inspect();
      root?.render(<Harness />);
    });
    expect(controllerMocks.closeComment).toHaveBeenCalledOnce();
    expect(controllerMocks.flushHistory).not.toHaveBeenCalled();
    expect(designReviewModeState.tool).toBe('comment');
    expect(designReviewModeState.selection?.snapshot.element).toBe(target);
    expect(latest?.inspectorOpen).toBe(true);
    expect(latest?.toolPanelOpen).toBe(false);
    expect(controllerMocks.dismissSelection).not.toHaveBeenCalled();

    // Legacy setSettingsOpen(true) alias also obeys toolSwitch refusal.
    await act(async () => {
      latest?.actions.setSettingsOpen(true);
      root?.render(<Harness />);
    });
    expect(designReviewModeState.tool).toBe('comment');

    // 2. Successful commit hands off to Inspect while maintaining target, marker, and comment.
    controllerMocks.closeComment.mockClear();
    controllerMocks.flushHistory.mockClear();
    controllerMocks.cancelVoiceInput.mockClear();
    controllerMocks.closeComment.mockReturnValue(true);
    controllerMocks.closeComment.mockImplementationOnce(() => {
      browserAnnotationSession.setComment({
        target,
        comment: 'Preserve across inspect',
        evidence: createBrowserAnnotationTargetEvidence(target),
      });
      return true;
    });

    await act(async () => {
      latest?.workspace.inspect();
      root?.render(<Harness />);
    });
    expect(controllerMocks.closeComment).toHaveBeenCalledOnce();
    expect(controllerMocks.flushHistory).toHaveBeenCalledOnce();
    expect(controllerMocks.closeComment.mock.invocationCallOrder[0]).toBeLessThan(
      controllerMocks.flushHistory.mock.invocationCallOrder[0]!
    );
    expect(controllerMocks.cancelVoiceInput).toHaveBeenCalledOnce();
    expect(controllerMocks.dismissSelection).not.toHaveBeenCalled();
    expect(designReviewModeState.tool).toBe('inspect');
    expect(designReviewModeState.selection?.snapshot.element).toBe(target);
    expect(latest?.inspectorOpen).toBe(false);
    expect(latest?.toolPanelOpen).toBe(true);

    const annotationId = browserAnnotationSession.getAnnotationId(target);
    const savedInInspect = browserAnnotationSession
      .getState()
      .domRecords.find((item) => item.annotationId === annotationId);
    expect(savedInInspect?.comment).toBe('Preserve across inspect');
    expect(savedInInspect?.markerNumber).toBe(1);

    // 3. Returning to Comment keeps the same target, marker, and comment intact.
    await act(async () => {
      latest?.workspace.comment();
      root?.render(<Harness />);
    });
    expect(designReviewModeState.tool).toBe('comment');
    expect(designReviewModeState.selection?.snapshot.element).toBe(target);
    expect(latest?.inspectorOpen).toBe(true);
    expect(latest?.toolPanelOpen).toBe(false);
    const savedInComment = browserAnnotationSession
      .getState()
      .domRecords.find((item) => item.annotationId === annotationId);
    expect(savedInComment?.comment).toBe('Preserve across inspect');
    expect(savedInComment?.markerNumber).toBe(1);
  } finally {
    act(() => browserAnnotationSession.resetForDocument());
  }
});

it.each(['ack', 'reject'] as const)(
  'gates authoring mutations without throwing during pending clear and restores actions immediately on %s',
  async (outcome) => {
    act(() => browserAnnotationSession.resetForDocument());
    let revision = 0;
    let markClearStarted: () => void = () => undefined;
    const clearStarted = new Promise<void>((resolve) => {
      markClearStarted = resolve;
    });
    let resolveClear: () => void = () => undefined;
    let rejectClear: (error: Error) => void = () => undefined;
    const lease = crypto.randomUUID();
    const session = createReviewSessionRuntime({
      request: async (message) => {
        if (message.kind === 'clear') {
          markClearStarted();
          await new Promise<void>((resolve, reject) => {
            resolveClear = resolve;
            rejectClear = reject;
          });
        }
        return {
          requestId: message.requestId,
          status: 'ready',
          lease,
          revision: message.kind === 'open' ? revision : ++revision,
          available: false,
        };
      },
      annotations: browserAnnotationSession,
      pageUrl: () => location.href,
      resolve: () => target,
      openTarget: () => true,
      navigate: vi.fn(),
      removeTarget: vi.fn(),
      clearTargets: async () => undefined,
      capture: async () => null,
      restoreMode: vi.fn(),
    });

    try {
      await act(async () => {
        await session.open();
        session.setMode(true, 'comment');
        browserAnnotationSession.setComment({
          target,
          comment: 'Existing comment',
          evidence: createBrowserAnnotationTargetEvidence(target),
        });
        session.changed();
        await session.flush();
        root?.render(<Harness session={session} />);
      });

      expect(latest?.clearPending).toBe(false);
      expect(latest?.inspectorOpen).toBe(true);

      let clearPromise: Promise<void> | undefined;
      await act(async () => {
        clearPromise = session.clear().catch(() => undefined);
        await clearStarted;
      });

      expect(latest?.clearPending).toBe(true);
      expect(latest?.inspectorOpen).toBe(true);

      controllerMocks.closeComment.mockClear();
      controllerMocks.updateDraft.mockClear();
      controllerMocks.openTarget.mockClear();
      controllerMocks.editText.mockClear();
      controllerMocks.resetText.mockClear();
      controllerMocks.flushHistory.mockClear();
      controllerMocks.dismissSelection.mockClear();
      controllerMocks.setTool.mockClear();

      await act(async () => {
        expect(latest?.actions.comment.commit()).toBe(false);
        latest?.actions.comment.updateDraft('Blocked while clearing');
        latest?.actions.selectAction('fix');
        await latest?.actions.delete();
        latest?.actions.navigateElement(document.body);
        latest?.actions.text.edit();
        latest?.actions.text.reset();
        latest?.actions.updateValue('color', 'red');
        await latest?.actions.tools.apply([{ property: 'color', value: 'red', priority: '' }]);
        latest?.actions.tools.finish();
        expect(latest?.panel.openRecord(1)).toBe(false);
        latest?.workspace.inspect();
        expect(controllerMocks.dismissRequestHandler?.()).toBe(false);
      });

      expect(controllerMocks.closeComment).not.toHaveBeenCalled();
      expect(controllerMocks.updateDraft).not.toHaveBeenCalled();
      expect(controllerMocks.openTarget).not.toHaveBeenCalled();
      expect(controllerMocks.editText).not.toHaveBeenCalled();
      expect(controllerMocks.resetText).not.toHaveBeenCalled();
      expect(controllerMocks.flushHistory).not.toHaveBeenCalled();
      expect(controllerMocks.dismissSelection).not.toHaveBeenCalled();
      expect(controllerMocks.setTool).not.toHaveBeenCalled();
      expect(latest?.inspectorOpen).toBe(true);

      await act(async () => {
        if (outcome === 'ack') resolveClear();
        else rejectClear(new Error('Clear rejected'));
        await clearPromise;
      });

      expect(latest?.clearPending).toBe(false);

      act(() => {
        latest?.actions.comment.updateDraft('Resumed draft');
        latest?.actions.navigateElement(document.body);
      });
      expect(controllerMocks.updateDraft).toHaveBeenCalledWith('Resumed draft');
      expect(controllerMocks.openTarget).toHaveBeenCalledWith(document.body);
    } finally {
      session.dispose();
      act(() => browserAnnotationSession.resetForDocument());
    }
  }
);

it('cancels voice and tool gestures once on entering clearPending without looping across rerenders', async () => {
  act(() => browserAnnotationSession.resetForDocument());
  let revision = 0;
  let markClearStarted: () => void = () => undefined;
  let resolveClear: () => void = () => undefined;
  const clearStarted = new Promise<void>((resolve) => {
    markClearStarted = resolve;
  });
  const lease = crypto.randomUUID();
  const session = createReviewSessionRuntime({
    request: async (message) => {
      if (message.kind === 'clear') {
        markClearStarted();
        await new Promise<void>((resolve) => {
          resolveClear = resolve;
        });
      }
      return {
        requestId: message.requestId,
        status: 'ready',
        lease,
        revision: message.kind === 'open' ? revision : ++revision,
        available: false,
      };
    },
    annotations: browserAnnotationSession,
    pageUrl: () => location.href,
    resolve: () => target,
    openTarget: () => true,
    navigate: vi.fn(),
    removeTarget: vi.fn(),
    clearTargets: async () => undefined,
    capture: async () => null,
    restoreMode: vi.fn(),
  });
  let renderCount = 0;
  let triggerRerender: () => void = () => undefined;
  function ClearPendingHarness(props: { session: ReviewSessionRuntime }) {
    const [, setTick] = useState(0);
    renderCount += 1;
    triggerRerender = () => setTick((count) => count + 1);
    latest = useDesignReviewController({ enabled: true, session: props.session });
    return null;
  }
  const cancelGesture = vi.fn(() => {
    triggerRerender();
    return true;
  });
  let unregisterGestureCancel: (() => void) | undefined;
  try {
    await act(async () => {
      await session.open();
      session.setMode(true, 'comment');
      browserAnnotationSession.setComment({
        target,
        comment: 'Existing comment',
        evidence: createBrowserAnnotationTargetEvidence(target),
      });
      session.changed();
      await session.flush();
      root?.render(<ClearPendingHarness session={session} />);
    });
    unregisterGestureCancel = latest?.actions.tools.registerGestureCancel(cancelGesture);
    controllerMocks.cancelVoiceInput.mockClear();
    controllerMocks.cancelVoiceInput.mockImplementation(() => triggerRerender());
    const rendersBeforeClear = renderCount;
    let clearPromise: Promise<void> | undefined;
    await act(async () => {
      clearPromise = session.clear().catch(() => undefined);
      await clearStarted;
    });
    expect(latest?.clearPending).toBe(true);
    expect(controllerMocks.cancelVoiceInput).toHaveBeenCalledTimes(1);
    expect(cancelGesture).toHaveBeenCalledTimes(1);
    const toolsWhilePending = latest?.actions.tools;
    await act(async () => triggerRerender());
    expect(latest?.actions.tools).not.toBe(toolsWhilePending);
    expect(controllerMocks.cancelVoiceInput).toHaveBeenCalledTimes(1);
    expect(cancelGesture).toHaveBeenCalledTimes(1);
    expect(renderCount - rendersBeforeClear).toBeLessThan(10);
    await act(async () => {
      resolveClear();
      await clearPromise;
    });
    expect(latest?.clearPending).toBe(false);
    expect(controllerMocks.cancelVoiceInput).toHaveBeenCalledTimes(1);
    expect(cancelGesture).toHaveBeenCalledTimes(1);
  } finally {
    unregisterGestureCancel?.();
    controllerMocks.cancelVoiceInput.mockReset();
    session.dispose();
    act(() => browserAnnotationSession.resetForDocument());
  }
});

it('keeps actions.tools.finish stable across rerenders while preserving the pending fence', () => {
  act(() => browserAnnotationSession.resetForDocument());
  const evidence = createBrowserAnnotationTargetEvidence(target);
  const initialTools = latest?.actions.tools;
  const initialFinish = latest?.actions.tools.finish;
  let fence: ReturnType<typeof browserAnnotationSession.acquireDesignReviewMutationFence> = null;
  try {
    const change = {
      property: 'translate',
      order: 1,
      before: { value: '', priority: '' },
      after: { value: '12px 6px', priority: '' },
    };
    act(() =>
      browserAnnotationSession.recordPropertyChanges({ target, evidence, changes: [change] })
    );
    expect(latest?.actions.tools).not.toBe(initialTools);
    expect(latest?.actions.tools.finish).toBe(initialFinish);

    controllerMocks.flushHistory.mockClear();
    fence = browserAnnotationSession.acquireDesignReviewMutationFence();
    expect(fence).not.toBeNull();
    latest?.actions.tools.finish();
    expect(controllerMocks.flushHistory).not.toHaveBeenCalled();

    fence?.release();
    latest?.actions.tools.finish();
    expect(controllerMocks.flushHistory).toHaveBeenCalledOnce();
  } finally {
    fence?.release();
    act(() => browserAnnotationSession.resetForDocument());
  }
});
