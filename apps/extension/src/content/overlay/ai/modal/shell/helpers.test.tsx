import { describe, expect, it, vi } from 'vitest';

import {
  createAIModalKeyDownHandler,
  createAIModalSubmitHandler,
  formatAIContextUsageLabel,
  formatCompactTokenCount,
  getAIContextUsage,
  getAIModalFooterProps,
} from './helpers';
import type { useAIModalState } from '../session';
vi.mock('../../../../platform/trusted-events', () => ({ isTrustedDomEvent: () => true }));

function createKeyboardEvent(overrides: Partial<React.KeyboardEvent<HTMLTextAreaElement>> = {}) {
  return {
    ctrlKey: false,
    key: '',
    metaKey: false,
    preventDefault: vi.fn(),
    nativeEvent: new Event('keydown'),
    ...overrides,
  } as unknown as React.KeyboardEvent<HTMLTextAreaElement>;
}

function createModalState() {
  return {
    modelSelection: {
      configuration: null,
      modelId: 'model-1',
      selectionPending: false,
      selectionUnavailable: false,
      unavailableModelName: null,
      selectionFailed: false,
      configurationFailed: false,
      chooseModel: vi.fn(),
      prepareModelSelection: vi.fn(),
      retryConfiguration: vi.fn(),
    },
    availableModels: [
      {
        displayName: 'Model 1',
        id: 'model-1',
        modelCode: 'model-1',
        providerId: 'provider-1',
      },
    ],
    editingTemplate: undefined,
    handleAddTemplate: vi.fn(),
    handleDeleteTemplate: vi.fn(async () => undefined),
    handleEditTemplate: vi.fn(),
    handleModelSelect: vi.fn(),
    handleResizeStart: vi.fn(),
    handleSaveTemplate: vi.fn(async () => undefined),
    handleSelectTemplate: vi.fn(async () => undefined),
    isEditorOpen: false,
    isResizing: false,
    prompt: 'Prompt',
    providers: [
      {
        connectionType: 'openai-compatible',
        createdAt: 0,
        destinationKind: 'external',
        hasStoredApiKey: false,
        id: 'provider-1',
        name: 'Provider',
      },
    ],
    resizerRef: { current: null },
    selectedData: JSON.stringify({
      i: 'update',
      f: [{ id: 'field-1', n: 'Name', c: 'Old', new: '' }],
      t: [],
    }),
    selectedModelId: 'model-1',
    setIsEditorOpen: vi.fn(),
    setPrompt: vi.fn(),
    setSelectedData: vi.fn(),
    templateSubmitError: null,
    templates: [],
    templatesLoading: false,
    textareaRef: { current: null },
    totalTokens: 12,
    voice: {
      actions: { start: vi.fn(), stop: vi.fn(), cancel: vi.fn() },
      state: {
        active: false,
        pending: false,
        audioLevel: 0,
        caretPosition: null,
        errorCode: null,
        phase: 'idle',
      },
    },
  } satisfies ReturnType<typeof useAIModalState>;
}

describe('createAIModalSubmitHandler', () => {
  it('submits only non-empty prompts after trimming whitespace', () => {
    const onSubmit = vi.fn();
    const data = createModalState().selectedData;

    createAIModalSubmitHandler(onSubmit, false, '  prompt  ', data, 'model-1')();
    createAIModalSubmitHandler(onSubmit, false, '   ', data, 'model-1')();
    createAIModalSubmitHandler(onSubmit, false, 'prompt', data, null)();
    for (const invalid of ['', 'data', JSON.stringify({ i: 'update', f: [], t: [] })]) {
      createAIModalSubmitHandler(onSubmit, false, 'prompt', invalid, 'model-1')();
    }

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith('prompt', data, 'model-1');
  });
});

describe('createAIModalKeyDownHandler', () => {
  it('handles the submit shortcut only when submit is allowed', () => {
    const handleSubmit = vi.fn();
    const handler = createAIModalKeyDownHandler({
      canSubmit: true,
      handleSubmit,
    });

    handler(createKeyboardEvent({ ctrlKey: true, key: 'Enter' }));
    handler(createKeyboardEvent({ key: 'Escape' }));
    createAIModalKeyDownHandler({ canSubmit: false, handleSubmit })(
      createKeyboardEvent({ ctrlKey: true, key: 'Enter' })
    );

    expect(handleSubmit).toHaveBeenCalledTimes(1);
  });
});

describe('getAIModalFooterProps', () => {
  it('derives footer props from modal state and loading flags', () => {
    const state = createModalState();

    expect(getAIModalFooterProps(vi.fn(), false, vi.fn(), state)).toEqual(
      expect.objectContaining({
        disabledSubmit: false,
        providers: state.providers,
        selectedModelId: 'model-1',
        totalTokens: 12,
      })
    );
  });
});

describe('AI context usage helpers', () => {
  it('formats token counts compactly while keeping small counts exact', () => {
    expect(formatCompactTokenCount(-5)).toBe('0');
    expect(formatCompactTokenCount(Number.NaN)).toBe('0');
    expect(formatCompactTokenCount(12)).toBe('12');
    expect(formatCompactTokenCount(999)).toBe('999');
    expect(formatCompactTokenCount(1_000)).toBe('1k');
    expect(formatCompactTokenCount(1_500)).toBe('1.5k');
    expect(formatCompactTokenCount(12_300)).toBe('12k');
    expect(formatCompactTokenCount(128_000)).toBe('128k');
    expect(formatCompactTokenCount(999_500)).toBe('1M');
    expect(formatCompactTokenCount(1_500_000)).toBe('1.5M');
  });

  it('classifies unknown, neutral, near and exceeds context usage states', () => {
    expect(getAIContextUsage(120, undefined)).toEqual({
      estimatedTokens: 120,
      contextWindow: null,
      status: 'unknown',
    });
    expect(getAIContextUsage(120, 0)).toEqual({
      estimatedTokens: 120,
      contextWindow: null,
      status: 'unknown',
    });
    expect(getAIContextUsage(12_000, 128_000)).toEqual({
      estimatedTokens: 12_000,
      contextWindow: 128_000,
      status: 'neutral',
    });
    expect(getAIContextUsage(102_400, 128_000)).toEqual({
      estimatedTokens: 102_400,
      contextWindow: 128_000,
      status: 'near',
    });
    expect(getAIContextUsage(128_000, 128_000)).toEqual({
      estimatedTokens: 128_000,
      contextWindow: 128_000,
      status: 'exceeds',
    });
  });

  it('formats usage labels with or without a known context window', () => {
    expect(formatAIContextUsageLabel(getAIContextUsage(12, undefined), 'tokens')).toBe(
      '~12 tokens'
    );
    expect(formatAIContextUsageLabel(getAIContextUsage(12_000, 128_000), 'tokens')).toBe(
      '~12k / 128k tokens'
    );
  });
});
