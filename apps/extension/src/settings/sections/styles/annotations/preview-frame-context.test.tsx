// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HighlighterSettings } from '../../../../features/highlighter/contracts';
import {
  createDefaultHighlighterSettings,
  DEFAULT_BORDER_PRESET,
} from '../../../../features/highlighter/style/defaults';

const mocks = vi.hoisted(() => ({
  getLoadedHighlighterSettingsSnapshot: vi.fn<() => HighlighterSettings | null>(() => null),
  loadHighlighterSettings: vi.fn<() => Promise<HighlighterSettings>>(),
  subscribeToHighlighterSettings:
    vi.fn<(listener: (settings: HighlighterSettings) => void) => () => void>(),
}));

vi.mock('../../../../composition/persistence/highlighter', () => ({
  getLoadedHighlighterSettingsSnapshot: mocks.getLoadedHighlighterSettingsSnapshot,
  loadHighlighterSettings: mocks.loadHighlighterSettings,
  subscribeToHighlighterSettings: mocks.subscribeToHighlighterSettings,
}));

import { useDefaultAnnotationFramePreviewContext } from './preview-frame-context';

type PreviewContextValue = ReturnType<typeof useDefaultAnnotationFramePreviewContext>;

function createSettingsWithDefaultPreset(
  overrides: Partial<HighlighterSettings['borderPresets'][number]>,
  defaultBorderPresetId?: string
): HighlighterSettings {
  const base = createDefaultHighlighterSettings();
  const firstPreset = base.borderPresets[0]!;
  const updatedPreset = {
    ...firstPreset,
    ...overrides,
  };
  return {
    ...base,
    borderPresets: [updatedPreset, ...base.borderPresets.slice(1)],
    defaultBorderPresetId: defaultBorderPresetId ?? updatedPreset.id,
  };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function PreviewContextProbe({ onValue }: { onValue: (value: PreviewContextValue) => void }) {
  const value = useDefaultAnnotationFramePreviewContext();
  onValue(value);
  return null;
}

async function mountProbe(onValue: (value: PreviewContextValue) => void) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(<PreviewContextProbe onValue={onValue} />);
  });
}

async function unmountProbe() {
  await act(async () => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
}

describe('useDefaultAnnotationFramePreviewContext', () => {
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    mocks.getLoadedHighlighterSettingsSnapshot.mockReset();
    mocks.loadHighlighterSettings.mockReset();
    mocks.subscribeToHighlighterSettings.mockReset();
    mocks.getLoadedHighlighterSettingsSnapshot.mockReturnValue(null);
    mocks.loadHighlighterSettings.mockReturnValue(new Promise(() => undefined));
    mocks.subscribeToHighlighterSettings.mockReturnValue(vi.fn());
  });

  afterEach(async () => {
    await unmountProbe();
    vi.unstubAllGlobals();
  });

  it('hydrates from a cached snapshot and projects visible frame colors', async () => {
    const cached = createSettingsWithDefaultPreset({
      color: '#2563eb',
      width: 5,
      fillPaint: { kind: 'solid', color: '#dbeafeff' },
    });
    mocks.getLoadedHighlighterSettingsSnapshot.mockReturnValue(cached);

    let latest: PreviewContextValue | undefined;
    await mountProbe((value) => {
      latest = value;
    });

    expect(latest?.calloutFrameColors.borderColor).toBe('#2563eb');
    expect(latest?.calloutFrameColors.fillColor).toBe('#dbeafeff');
    expect(latest?.stepBadgeFrame).toEqual({
      borderColor: '#2563eb',
      borderWidth: 5,
      fillColor: '#dbeafeff',
    });
  });

  it('falls back to defaults and updates from async load and subscriptions', async () => {
    const deferredLoad = createDeferred<HighlighterSettings>();
    let subscribedListener: ((settings: HighlighterSettings) => void) | undefined;
    mocks.loadHighlighterSettings.mockReturnValue(deferredLoad.promise);
    mocks.subscribeToHighlighterSettings.mockImplementation((listener) => {
      subscribedListener = listener;
      return vi.fn();
    });

    let latest: PreviewContextValue | undefined;
    await mountProbe((value) => {
      latest = value;
    });

    expect(latest?.stepBadgeFrame.borderColor).toBe(DEFAULT_BORDER_PRESET.color);
    expect(latest?.stepBadgeFrame.borderWidth).toBe(DEFAULT_BORDER_PRESET.width);

    const loadedSettings = createSettingsWithDefaultPreset(
      {
        color: '#16a34a',
        width: 4,
        fillPaint: { kind: 'solid', color: '#00000000' },
      },
      'missing-linked-preset'
    );
    await act(async () => {
      deferredLoad.resolve(loadedSettings);
      await deferredLoad.promise;
    });

    expect(latest?.calloutFrameColors.borderColor).toBe('#16a34a');
    expect(latest?.calloutFrameColors.fillColor).toBeUndefined();
    expect(latest?.stepBadgeFrame).toEqual({
      borderColor: '#16a34a',
      borderWidth: 4,
      fillColor: '#00000000',
    });

    const pushedSettings = createSettingsWithDefaultPreset({
      color: '#f97316',
      width: 6,
      fillPaint: { kind: 'solid', color: '#ffedd5ff' },
    });
    await act(async () => {
      subscribedListener?.(pushedSettings);
    });

    expect(latest?.calloutFrameColors.borderColor).toBe('#f97316');
    expect(latest?.calloutFrameColors.fillColor).toBe('#ffedd5ff');
    expect(latest?.stepBadgeFrame).toEqual({
      borderColor: '#f97316',
      borderWidth: 6,
      fillColor: '#ffedd5ff',
    });
  });

  it('handles load failures gracefully and ignores late updates after unmount', async () => {
    mocks.loadHighlighterSettings.mockRejectedValueOnce(new Error('storage failed'));

    const onValue = vi.fn<(value: PreviewContextValue) => void>();
    await mountProbe(onValue);
    await act(async () => {
      await Promise.resolve();
    });

    expect(onValue).toHaveBeenCalled();
    const lastValue = onValue.mock.lastCall?.[0];
    expect(lastValue?.stepBadgeFrame.borderColor).toBe(DEFAULT_BORDER_PRESET.color);
    await unmountProbe();

    const deferredLoad = createDeferred<HighlighterSettings>();
    const unsubscribe = vi.fn();
    let subscribedListener: ((settings: HighlighterSettings) => void) | undefined;
    mocks.loadHighlighterSettings.mockReturnValueOnce(deferredLoad.promise);
    mocks.subscribeToHighlighterSettings.mockImplementationOnce((listener) => {
      subscribedListener = listener;
      return unsubscribe;
    });

    const onValueAfterUnmount = vi.fn<(value: PreviewContextValue) => void>();
    await mountProbe(onValueAfterUnmount);
    const renderCountBeforeUnmount = onValueAfterUnmount.mock.calls.length;

    await unmountProbe();
    expect(unsubscribe).toHaveBeenCalledOnce();

    const lateSettings = createSettingsWithDefaultPreset({
      color: '#ef4444',
      width: 7,
      fillPaint: { kind: 'solid', color: '#fee2e2ff' },
    });
    await act(async () => {
      deferredLoad.resolve(lateSettings);
      await deferredLoad.promise;
      subscribedListener?.(lateSettings);
    });

    expect(onValueAfterUnmount).toHaveBeenCalledTimes(renderCountBeforeUnmount);
  });
});
