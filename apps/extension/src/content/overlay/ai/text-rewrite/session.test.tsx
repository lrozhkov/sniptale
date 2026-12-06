// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QuickEditTextReplacementTarget } from '../../../selection/quick-edit-runtime';
import { useTextRewriteSession } from './session';

const mocks = vi.hoisted(() => ({
  chooseModel: vi.fn(),
  disposePicker: vi.fn(),
  finalizeQuickEditElementChanges: vi.fn(),
  onFinishPicker: null as null | (() => void),
  onSelectPicker: null as null | ((target: QuickEditTextReplacementTarget) => void),
  prepareModelSelection: vi.fn(),
  requestTextReplacement: vi.fn(),
  retryConfiguration: vi.fn(),
  setNavigationInputShieldSuspended: vi.fn(),
  setSelectedTarget: vi.fn(),
  showToast: vi.fn(),
}));

vi.mock('../../../../workflows/ai-settings/use-scenario-model-selection', () => ({
  useAIScenarioModelSelection: () => ({
    chooseModel: mocks.chooseModel,
    configuration: {
      models: [
        { id: 'model-1', providerId: 'provider-1', modelCode: 'code', displayName: 'Model 1' },
      ],
      providers: [{ id: 'provider-1', name: 'Provider', connectionType: 'openai-compatible' }],
    },
    configurationFailed: false,
    modelId: 'model-1',
    prepareModelSelection: mocks.prepareModelSelection,
    retryConfiguration: mocks.retryConfiguration,
    selectionFailed: false,
    selectionPending: false,
    selectionUnavailable: false,
    unavailableModelName: null,
  }),
}));

vi.mock('../../../selection/quick-edit-runtime', () => ({
  startQuickEditTextPicker: (args: {
    onSelect: (target: QuickEditTextReplacementTarget) => void;
    onFinish: () => void;
  }) => {
    mocks.onSelectPicker = args.onSelect;
    mocks.onFinishPicker = args.onFinish;
    return {
      dispose: mocks.disposePicker,
      setSelectedTarget: mocks.setSelectedTarget,
    };
  },
}));

vi.mock('../../../selection/quick-edit', () => ({
  finalizeQuickEditElementChanges: mocks.finalizeQuickEditElementChanges,
}));

vi.mock('../../../selection/locker', () => ({
  setNavigationInputShieldSuspended: mocks.setNavigationInputShieldSuspended,
}));

vi.mock('../../../platform/trusted-events', () => ({
  isTrustedDomEvent: () => true,
}));

vi.mock('../../../platform/trusted-events/synthetic-mouse', () => ({
  isBridgedMouseEvent: () => false,
}));

vi.mock('@sniptale/ui/product-feedback/toast-service', () => ({
  showToast: mocks.showToast,
}));

vi.mock('../../../../platform/i18n', () => ({
  translate: (key: string) => key,
}));

vi.mock('./request', () => ({
  requestTextReplacement: mocks.requestTextReplacement,
}));

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, reject, resolve };
}

function createTarget(text: string): QuickEditTextReplacementTarget {
  const element = document.createElement('p');
  element.textContent = text;
  document.body.append(element);
  return {
    anchor: { x: 10, y: 10 },
    apply: vi.fn(() => true),
    element,
    isCurrent: vi.fn(() => true),
    text,
    hasInlineMarkup: false,
  };
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;
let latestSession: ReturnType<typeof useTextRewriteSession> | null = null;

function Harness(props: { active: boolean; onApplied: () => void; onClose: () => void }) {
  latestSession = useTextRewriteSession(props);
  return null;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.clearAllMocks();
  mocks.onSelectPicker = null;
  mocks.onFinishPicker = null;
  latestSession = null;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe('useTextRewriteSession stale async lifecycle', () => {
  it('ignores a prepare resolution that completes after the session is deactivated', async () => {
    const prepareDeferred = createDeferred<{
      catalog: {
        models: Array<{ id: string; providerId: string; modelCode: string; displayName: string }>;
        providers: Array<{ id: string; name: string; connectionType: string }>;
      };
      modelId: string;
    }>();
    mocks.prepareModelSelection.mockReturnValueOnce(prepareDeferred.promise);
    const onClose = vi.fn();
    const onApplied = vi.fn();

    await act(async () => {
      root?.render(<Harness active={true} onClose={onClose} onApplied={onApplied} />);
    });

    const target = createTarget('Original text');
    await act(async () => {
      mocks.onSelectPicker?.(target);
    });
    await act(async () => {
      latestSession?.setPrompt('Rewrite concisely');
    });

    let submitPromise: Promise<void> | undefined;
    await act(async () => {
      submitPromise = latestSession?.request.submit(new MouseEvent('click'));
    });

    await act(async () => {
      root?.render(<Harness active={false} onClose={onClose} onApplied={onApplied} />);
    });

    await act(async () => {
      prepareDeferred.resolve({
        catalog: {
          models: [
            { id: 'model-1', providerId: 'provider-1', modelCode: 'code', displayName: 'Model 1' },
          ],
          providers: [{ id: 'provider-1', name: 'Provider', connectionType: 'openai-compatible' }],
        },
        modelId: 'model-1',
      });
      await submitPromise;
    });

    expect(mocks.requestTextReplacement).not.toHaveBeenCalled();
    expect(target.apply).not.toHaveBeenCalled();
    expect(onApplied).not.toHaveBeenCalled();
    expect(mocks.disposePicker).toHaveBeenCalledOnce();
    expect(mocks.setNavigationInputShieldSuspended).toHaveBeenLastCalledWith(false);
  });

  it('closes cleanly and releases picker when finalizeQuickEditElementChanges throws', async () => {
    mocks.finalizeQuickEditElementChanges.mockImplementationOnce(() => {
      throw new Error('save failed');
    });
    const onClose = vi.fn();

    await act(async () => {
      root?.render(<Harness active={true} onClose={onClose} onApplied={vi.fn()} />);
    });

    expect(mocks.showToast).toHaveBeenCalledWith('common.errors.saveFailed', 'error');
    expect(onClose).toHaveBeenCalledOnce();
    expect(mocks.onSelectPicker).toBeNull();
  });
});
