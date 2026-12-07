// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AIEditChange, ParsedDOMTree } from '@sniptale/runtime-contracts/dom-tree';
import { createAiSubmitRequestGate } from './gate';

const {
  applyAiChangesWithHistoryMock,
  clearAllSniptaleIdsMock,
  findAIChangeTargetsMock,
  flashAppliedAiTargetsMock,
  parsePageSnapshotAfterIframePreflightMock,
  showToastMock,
} = vi.hoisted(() => ({
  applyAiChangesWithHistoryMock: vi.fn(),
  clearAllSniptaleIdsMock: vi.fn(),
  findAIChangeTargetsMock: vi.fn(),
  flashAppliedAiTargetsMock: vi.fn(),
  parsePageSnapshotAfterIframePreflightMock: vi.fn(),
  showToastMock: vi.fn(),
}));

vi.mock('../../../../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../../platform/i18n')>()),
  translate: (key: string) => key,
}));

vi.mock('../../../../../platform/frame', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../platform/frame')>()),
  clearAllSniptaleIds: clearAllSniptaleIdsMock,
}));

vi.mock('@sniptale/platform/observability/logger', () => ({
  createLogger: () => ({
    debug: vi.fn(),
    warn: vi.fn(),
  }),
}));

vi.mock('@sniptale/ui/product-feedback/toast-service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/ui/product-feedback/toast-service')>()),
  showToast: showToastMock,
}));

vi.mock('../../runtime/dom-apply/highlight', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../runtime/dom-apply/highlight')>()),
  flashAppliedAiTargets: flashAppliedAiTargetsMock,
}));

vi.mock('../../runtime/target-resolution/change-targets', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../runtime/target-resolution/change-targets')>()),
  findAIChangeTargets: findAIChangeTargetsMock,
}));

vi.mock('../../../../../parser/dom-tree-parser/snapshot', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../parser/dom-tree-parser/snapshot')>()),
  parsePageSnapshotAfterIframePreflight: parsePageSnapshotAfterIframePreflightMock,
}));

vi.mock('./history', () => ({
  applyAiChangesWithHistory: applyAiChangesWithHistoryMock,
}));

import { applyAiResponseChanges } from './apply';

function createTree(): ParsedDOMTree {
  return {
    context: 'test',
    structure: [{ children: [], id: 'section-1', title: 'Section', type: 'section' }],
    title: 'AI Pick',
  };
}

function createContext(overrides: { withCompleteHandler?: boolean } = {}) {
  return {
    ...(overrides.withCompleteHandler === false ? {} : { completeAiPickApply: vi.fn() }),
    invalidateAiPickEnableSession: vi.fn(),
    isAILoading: false,
    requestGate: createAiSubmitRequestGate(),
    setAiPickMode: vi.fn(),
    setIsAILoading: vi.fn(),
    setIsAIModalOpen: vi.fn(),
    setTreeData: vi.fn(),
    treeData: createTree(),
  };
}

const defaultParsedChanges: AIEditChange[] = [
  { fieldId: 'field-1', fieldName: 'Field 1', newValue: 'updated', type: 'field' },
];

function createParsedResponse(
  overrides: {
    changes?: AIEditChange[];
    errors?: string[];
  } = {}
) {
  return {
    changes: overrides.changes ?? defaultParsedChanges,
    errors: overrides.errors ?? [],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  applyAiChangesWithHistoryMock.mockReturnValue({
    appliedCount: 1,
    notFoundCount: 0,
    targets: [document.createElement('div')],
  });
  findAIChangeTargetsMock.mockReturnValue([document.createElement('div')]);
  parsePageSnapshotAfterIframePreflightMock.mockResolvedValue(createTree());
});

async function expectNoChangeInfoBranch() {
  const context = createContext();
  const requestId = context.requestGate.begin();

  await applyAiResponseChanges(
    createParsedResponse({ changes: [] }),
    context.treeData,
    context,
    requestId
  );

  expect(showToastMock).toHaveBeenCalledTimes(1);
  expect(showToastMock).toHaveBeenCalledWith('content.toolbar.aiNoChanges', 'info');
  expect(applyAiChangesWithHistoryMock).not.toHaveBeenCalled();
  expect(context.setIsAIModalOpen).not.toHaveBeenCalled();
}

async function expectWarningAndCommitBranch() {
  const connectedTarget = document.createElement('div');
  document.body.append(connectedTarget);
  const targets = [connectedTarget];
  applyAiChangesWithHistoryMock.mockReturnValue({
    appliedCount: 1,
    notFoundCount: 2,
    targets,
  });
  findAIChangeTargetsMock.mockReturnValue([document.createElement('div')]);
  const context = createContext();
  const requestId = context.requestGate.begin();

  await applyAiResponseChanges(
    createParsedResponse({ errors: ['bad json fragment'] }),
    context.treeData,
    context,
    requestId
  );

  expect(showToastMock).toHaveBeenCalledWith(
    'content.toolbar.aiParseErrorsPrefix bad json fragment',
    'warning'
  );
  expect(applyAiChangesWithHistoryMock).toHaveBeenCalledWith(
    context.treeData,
    defaultParsedChanges
  );
  expect(clearAllSniptaleIdsMock).toHaveBeenCalledTimes(1);
  expect(context.completeAiPickApply).toHaveBeenCalledTimes(1);
  expect(findAIChangeTargetsMock).not.toHaveBeenCalled();
  expect(parsePageSnapshotAfterIframePreflightMock).not.toHaveBeenCalled();
  expect(flashAppliedAiTargetsMock).toHaveBeenCalledWith(targets);
  expect(showToastMock).toHaveBeenCalledWith(
    'content.toolbar.aiAppliedWithMissingPrefix1content.toolbar.aiAppliedWithMissingMiddle2',
    'warning'
  );
}

async function expectFallbackCleanupWithoutCompleteHandler() {
  const connectedTarget = document.createElement('div');
  document.body.append(connectedTarget);
  applyAiChangesWithHistoryMock.mockReturnValue({
    appliedCount: 1,
    notFoundCount: 0,
    targets: [connectedTarget],
  });
  findAIChangeTargetsMock.mockReturnValue([connectedTarget]);
  const context = createContext({ withCompleteHandler: false });
  const requestId = context.requestGate.begin();

  await applyAiResponseChanges(createParsedResponse(), context.treeData, context, requestId);

  expect(clearAllSniptaleIdsMock).toHaveBeenCalledTimes(1);
  expect(context.invalidateAiPickEnableSession).toHaveBeenCalledTimes(1);
  expect(context.setIsAIModalOpen).toHaveBeenCalledWith(false);
  expect(context.setTreeData).toHaveBeenCalledWith(null);
  expect(context.setAiPickMode).toHaveBeenCalledWith(false);
}

async function expectDetachedTargetsDoNotReparse() {
  applyAiChangesWithHistoryMock.mockReturnValue({
    appliedCount: 1,
    notFoundCount: 0,
    targets: [document.createElement('div')],
  });
  const context = createContext();
  const requestId = context.requestGate.begin();
  await applyAiResponseChanges(createParsedResponse(), context.treeData, context, requestId);
  expect(findAIChangeTargetsMock).not.toHaveBeenCalled();
  expect(parsePageSnapshotAfterIframePreflightMock).not.toHaveBeenCalled();
  expect(flashAppliedAiTargetsMock).not.toHaveBeenCalled();
  expect(context.completeAiPickApply).toHaveBeenCalledTimes(1);
}

async function expectOnlyConnectedHistoryTargets() {
  const connectedTarget = document.createElement('div');
  document.body.append(connectedTarget);
  applyAiChangesWithHistoryMock.mockReturnValue({
    appliedCount: 2,
    notFoundCount: 0,
    targets: [connectedTarget, document.createElement('div')],
  });
  const context = createContext();
  const requestId = context.requestGate.begin();
  await applyAiResponseChanges(createParsedResponse(), context.treeData, context, requestId);
  expect(parsePageSnapshotAfterIframePreflightMock).not.toHaveBeenCalled();
  expect(flashAppliedAiTargetsMock).toHaveBeenCalledWith([connectedTarget]);
}

async function expectStaleRequestBeforeApply() {
  const context = createContext();
  const staleRequestId = context.requestGate.begin();
  const nextRequestId = context.requestGate.begin();
  await applyAiResponseChanges(createParsedResponse(), context.treeData, context, staleRequestId);
  expect(context.requestGate.isCurrent(nextRequestId)).toBe(true);
  expect(applyAiChangesWithHistoryMock).not.toHaveBeenCalled();
  expect(context.completeAiPickApply).not.toHaveBeenCalled();
  expect(showToastMock).not.toHaveBeenCalled();
}

async function expectNoAppliedTargetsKeepsEditorOpen() {
  applyAiChangesWithHistoryMock.mockReturnValue({ appliedCount: 0, notFoundCount: 1, targets: [] });
  const context = createContext();
  const requestId = context.requestGate.begin();
  await applyAiResponseChanges(createParsedResponse(), context.treeData, context, requestId);
  expect(context.completeAiPickApply).not.toHaveBeenCalled();
  expect(showToastMock).toHaveBeenCalledWith(
    'content.toolbar.aiAppliedWithMissingPrefix0content.toolbar.aiAppliedWithMissingMiddle1',
    'warning'
  );
}

describe('ai-pick-controller-submit-apply', () => {
  it(
    'shows info feedback and skips history commit when parsed response has no changes',
    expectNoChangeInfoBranch
  );
  it(
    'delegates parse warnings, history-backed apply flow, and clean ai-pick exit to owner-local seams',
    expectWarningAndCommitBranch
  );
  it(
    'falls back to clearing aiPickMode and modal state when completeAiPickApply is omitted',
    expectFallbackCleanupWithoutCompleteHandler
  );
  it(
    'does not reparse or highlight a replacement for detached committed targets',
    expectDetachedTargetsDoNotReparse
  );
  it('highlights only still-connected history targets', expectOnlyConnectedHistoryTargets);
  it('checks the gate before making any DOM edits', expectStaleRequestBeforeApply);
  it(
    'keeps the editor open when all reviewed targets are stale',
    expectNoAppliedTargetsKeepsEditorOpen
  );
});

it('keeps an all-stale apply visible without duplicating the retained review failure as a toast', async () => {
  applyAiChangesWithHistoryMock.mockReturnValue({ appliedCount: 0, notFoundCount: 1, targets: [] });
  const context = { ...createContext(), setFailure: vi.fn() };
  const requestId = context.requestGate.begin();
  expect(
    await applyAiResponseChanges(createParsedResponse(), context.treeData, context, requestId)
  ).toBe(false);
  expect(context.completeAiPickApply).not.toHaveBeenCalled();
  expect(showToastMock).not.toHaveBeenCalled();
});
