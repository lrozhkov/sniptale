// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ParsedDOMTree } from '@sniptale/runtime-contracts/dom-tree';
import { createAiSubmitRequestGate } from './gate';

const {
  applyAiResponseChangesMock,
  formatDataForAIJSONMock,
  requestAiResponseMock,
  showToastMock,
} = vi.hoisted(() => ({
  applyAiResponseChangesMock: vi.fn(),
  formatDataForAIJSONMock: vi.fn(),
  requestAiResponseMock: vi.fn(),
  showToastMock: vi.fn(),
}));

vi.mock('../../../../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../../platform/i18n')>()),
  translate: (key: string) => key,
}));

vi.mock('@sniptale/platform/observability/logger', () => ({
  createLogger: () => ({
    debug: vi.fn(),
    error: vi.fn(),
  }),
}));

vi.mock('@sniptale/ui/product-feedback/toast-service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/ui/product-feedback/toast-service')>()),
  showToast: showToastMock,
}));

vi.mock('../../../../../parser/dom-tree-parser/ai/editable-format', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../../../../parser/dom-tree-parser/ai/editable-format')
  >()),
  formatDataForAIJSON: formatDataForAIJSONMock,
}));

vi.mock('./request', () => ({
  requestAiResponse: requestAiResponseMock,
}));

vi.mock('./apply', () => ({
  applyAiResponseChanges: applyAiResponseChangesMock,
}));

import { commitReviewedAiChanges, submitAiPickPrompt } from '.';
import { createAiPendingReview } from './review';
import { bindAiPendingReview, captureAiReviewSelection } from './review-targets';

function createTree(): ParsedDOMTree {
  return {
    context: 'test',
    structure: [{ children: [], id: 'section-1', title: 'Section', type: 'section' }],
    title: 'AI Pick',
  };
}

function createContext(treeData: ParsedDOMTree | null = createTree()) {
  return {
    isAILoading: false,
    requestGate: createAiSubmitRequestGate(),
    setIsAILoading: vi.fn(),
    setIsAIModalOpen: vi.fn(),
    setTreeData: vi.fn(),
    stageReview: vi.fn(),
    treeData,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  formatDataForAIJSONMock.mockReturnValue('{"field":"value"}');
  requestAiResponseMock.mockResolvedValue({ changes: [], errors: [] });
  applyAiResponseChangesMock.mockResolvedValue(undefined);
});

async function expectBlankPromptRejection() {
  const context = createContext();

  await submitAiPickPrompt(context, '   ');

  expect(showToastMock).toHaveBeenCalledWith('content.toolbar.aiPromptRequired', 'warning');
  expect(context.setIsAILoading).not.toHaveBeenCalled();
  expect(requestAiResponseMock).not.toHaveBeenCalled();
}

async function expectMissingTreeRejection() {
  const context = createContext(null);

  await submitAiPickPrompt(context, 'Summarize selected fields', undefined, 'model-1');

  expect(showToastMock).toHaveBeenCalledWith('content.toolbar.aiNoData', 'error');
  expect(requestAiResponseMock).not.toHaveBeenCalled();
}

async function expectMissingModelRejection() {
  const context = createContext();

  await submitAiPickPrompt(context, 'Summarize selected fields');

  expect(showToastMock).toHaveBeenCalledWith('background.runtime.llmModelMissing', 'warning');
  expect(requestAiResponseMock).not.toHaveBeenCalled();
}

async function expectLoadingSubmissionIgnored() {
  const context = { ...createContext(), isAILoading: true };

  await submitAiPickPrompt(context, 'Summarize selected fields', '{"selected":true}', 'model-1');

  expect(showToastMock).not.toHaveBeenCalled();
  expect(context.setIsAILoading).not.toHaveBeenCalled();
  expect(requestAiResponseMock).not.toHaveBeenCalled();
}

async function expectSuccessfulSubmission() {
  const context = createContext();

  await submitAiPickPrompt(context, 'Summarize selected fields', '{"selected":true}', 'model-1');

  expect(context.setIsAILoading).toHaveBeenNthCalledWith(1, true);
  expect(formatDataForAIJSONMock).not.toHaveBeenCalled();
  expect(requestAiResponseMock).toHaveBeenCalledWith({
    jsonData: '{"selected":true}',
    modelId: 'model-1',
    prompt: 'Summarize selected fields',
  });
  expect(applyAiResponseChangesMock).not.toHaveBeenCalled();
  expect(context.stageReview).toHaveBeenCalledWith({
    treeData: context.treeData,
    changes: [],
    view: { items: [], issueCount: 0 },
    selection: new Map(),
  });
  expect(context.setIsAILoading).toHaveBeenLastCalledWith(false);
}

async function expectRequestFailureWithSelectedData() {
  const context = createContext();
  requestAiResponseMock.mockRejectedValue(new Error('boom'));

  await submitAiPickPrompt(context, 'Summarize selected fields', '{"selected":true}', 'model-1');

  expect(formatDataForAIJSONMock).not.toHaveBeenCalled();
  expect(requestAiResponseMock).toHaveBeenCalledWith({
    jsonData: '{"selected":true}',
    modelId: 'model-1',
    prompt: 'Summarize selected fields',
  });
  expect(applyAiResponseChangesMock).not.toHaveBeenCalled();
  expect(context.stageReview).not.toHaveBeenCalled();
  expect(showToastMock).toHaveBeenCalledWith(
    'content.toolbar.aiErrorPrefix. common.errors.externalServiceDetail',
    'error'
  );
  expect(context.setIsAILoading).toHaveBeenLastCalledWith(false);
}

async function expectLateCancelledResponseToBeIgnored() {
  const context = createContext();
  const responseController = {
    resolve: (_value: string) => {},
  };

  requestAiResponseMock.mockImplementation(
    () =>
      new Promise<string>((resolve) => {
        responseController.resolve = resolve;
      })
  );

  const submitPromise = submitAiPickPrompt(
    context,
    'Summarize selected fields',
    '{"selected":true}',
    'model-1'
  );

  context.requestGate.cancel();
  responseController.resolve('{"changes":[]}');
  await submitPromise;

  expect(applyAiResponseChangesMock).not.toHaveBeenCalled();
  expect(context.stageReview).not.toHaveBeenCalled();
  expect(showToastMock).not.toHaveBeenCalledWith(expect.stringContaining('aiErrorPrefix'), 'error');
  expect(context.setIsAILoading).toHaveBeenCalledTimes(1);
}

describe('submitAiPickPrompt', () => {
  it('does not start a request whose admission was cancelled during lazy loading', async () => {
    const context = createContext();
    const id = context.requestGate.begin();
    context.requestGate.cancel();
    await submitAiPickPrompt(context, 'Update field', '{"selected":true}', 'model-1', id);
    expect(requestAiResponseMock).not.toHaveBeenCalled();
    expect(context.stageReview).not.toHaveBeenCalled();
  });

  it('applies only the confirmed review items, and skips stale requests', async () => {
    const context = createContext();
    const tree = context.treeData!;
    const section = tree.structure[0]!;
    for (const [id, value] of [
      ['field-1', 'Old'],
      ['field-2', 'Old summary'],
    ]) {
      const element = document.createElement('p');
      element.setAttribute('data-sniptale-id', id!);
      element.textContent = value!;
      document.body.append(element);
      section.children.push({
        type: 'field',
        id: id!,
        label: id!,
        value: value!,
        valueType: 'string',
        selector: 'p',
      });
    }
    const selectedData = JSON.stringify({
      i: 'edit',
      f: [
        { id: 'field-1', n: 'Title', c: 'Old', new: '' },
        { id: 'field-2', n: 'Summary', c: 'Old summary', new: '' },
      ],
      t: [],
    });
    const first = {
      type: 'field' as const,
      fieldId: 'field-1',
      fieldName: 'Title',
      newValue: 'New',
    };
    const second = {
      type: 'field' as const,
      fieldId: 'field-2',
      fieldName: 'Summary',
      newValue: 'New summary',
    };
    const review = bindAiPendingReview(
      createAiPendingReview(tree, selectedData, { changes: [first, second], errors: [] }),
      captureAiReviewSelection(tree, selectedData)
    );
    const requestId = context.requestGate.begin();
    await commitReviewedAiChanges(context, review, [1], requestId);
    expect(applyAiResponseChangesMock).toHaveBeenCalledWith(
      { changes: [second], errors: [] },
      tree,
      context,
      requestId,
      [expect.objectContaining({ change: second })]
    );
    applyAiResponseChangesMock.mockClear();
    const cancelledId = context.requestGate.begin();
    context.requestGate.cancel();
    await commitReviewedAiChanges(context, review, [0], cancelledId);
    expect(applyAiResponseChangesMock).not.toHaveBeenCalled();
    document.body.replaceChildren();
    const staleTreeId = context.requestGate.begin();
    await commitReviewedAiChanges({ ...context, treeData: createTree() }, review, [0], staleTreeId);
    expect(applyAiResponseChangesMock).not.toHaveBeenCalled();
  });
  it('rejects blank prompts before loading starts', expectBlankPromptRejection);

  it('rejects missing tree data before sending the runtime message', expectMissingTreeRejection);

  it('rejects submissions that do not have a selected model', expectMissingModelRejection);

  it('ignores duplicate submissions while a request is loading', expectLoadingSubmissionIgnored);

  it(
    'requests ai output for selected data, applies changes, and clears loading',
    expectSuccessfulSubmission
  );

  it(
    'prefers selected data over formatting and still clears loading on request failure',
    expectRequestFailureWithSelectedData
  );

  it(
    'ignores a late response after the active request was cancelled',
    expectLateCancelledResponseToBeIgnored
  );
});

it.each([
  ['boom', 'content.toolbar.aiErrorPrefix. common.errors.externalServiceDetail'],
  ['context-window-exceeded', 'background.runtime.llmContextWindowExceeded'],
  ['response-truncated', 'background.runtime.llmResponseTruncated'],
])('reports %s once in the visible drawer instead of a duplicate toast', async (code, message) => {
  const context = { ...createContext(), setFailure: vi.fn() };
  requestAiResponseMock.mockRejectedValueOnce(new Error(code));
  await submitAiPickPrompt(context, 'Summarize', '{"selected":true}', 'model-1');
  expect(context.setFailure).toHaveBeenCalledExactlyOnceWith({ phase: 'request', message });
  expect(showToastMock).not.toHaveBeenCalled();
  expect(context.setIsAILoading).toHaveBeenLastCalledWith(false);
});

it('shows validation failure inline when the visible drawer owns feedback', async () => {
  const context = { ...createContext(), setFailure: vi.fn() };
  await submitAiPickPrompt(context, '   ');
  expect(context.setFailure).toHaveBeenCalledExactlyOnceWith({
    phase: 'request',
    message: 'content.toolbar.aiPromptRequired',
  });
  expect(showToastMock).not.toHaveBeenCalled();
});
