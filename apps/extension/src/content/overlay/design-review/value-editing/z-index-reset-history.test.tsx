// @vitest-environment jsdom

import { act, useMemo, useSyncExternalStore } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_BORDER_PRESET } from '../../../../features/highlighter/style/defaults';
import { browserAnnotationSession } from '../../../parser/page-preparation/annotations';
import { pagePreparationHistory } from '../../../parser/page-preparation/history';
import type {
  FrameSessionSnapshot,
  PagePreparationHistoryBridge,
} from '../../../parser/page-preparation/history/types';
import { readPageStyleSelectionSnapshot } from '../../../selection/design-review/snapshot';
import { flushPendingPageStyleHistory } from '../runtime/actions';
import { readDesignReviewRecord } from '../runtime/record';
import { usePageStyleDraftState } from '../session/draft';
import { usePageStyleValueActions } from './actions';

let bridge: PagePreparationHistoryBridge;
let host: HTMLDivElement | null = null;
let root: Root | null = null;
let latest: {
  actions: ReturnType<typeof usePageStyleValueActions>;
  draft: ReturnType<typeof usePageStyleDraftState>;
} | null = null;

function Harness(props: { target: HTMLElement | null }) {
  const revision = useSyncExternalStore(
    browserAnnotationSession.subscribe,
    () => browserAnnotationSession.getState().revision,
    () => 0
  );
  const { selection } = useMemo(
    () => ({
      revision,
      selection: props.target?.isConnected ? readPageStyleSelectionSnapshot(props.target) : null,
    }),
    [props.target, revision]
  );
  const draft = usePageStyleDraftState(selection);
  const actions = usePageStyleValueActions({
    defaultValues: draft.defaultValues,
    selection,
    setValues: draft.setValues,
  });
  latest = { actions, draft };
  return null;
}

function createTarget(id: string): HTMLDivElement {
  const element = document.createElement('div');
  element.id = id;
  element.textContent = id;
  const rect = DOMRect.fromRect({ width: 120, height: 40 });
  Object.defineProperty(element, 'getClientRects', { value: () => [rect] });
  Object.defineProperty(element, 'getBoundingClientRect', { value: () => rect });
  document.body.append(element);
  return element;
}

async function mountHarness(target: HTMLElement | null) {
  if (!host) {
    host = document.createElement('div');
    document.body.append(host);
  }
  if (!root) {
    root = createRoot(host);
  }
  await act(async () => {
    root?.render(<Harness target={target} />);
  });
}

async function remountHarness(target: HTMLElement | null) {
  await act(async () => {
    root?.unmount();
  });
  root = null;
  await mountHarness(target);
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  browserAnnotationSession.resetForDocument();
  const frameSession: FrameSessionSnapshot = {
    frames: [],
    globalEffectMode: 'border',
    globalStepBadgeSettings: { autoMode: true },
    sessionBorderPreset: DEFAULT_BORDER_PRESET,
    sessionBlurSettings: { amount: 8, blurType: 'gaussian', showBorder: true },
    sessionCalloutStyle: null,
    sessionFocusSettings: { opacity: 0.5, showBorder: false },
    sessionStepBadgeTemplate: null,
    stepBadgeOrder: [],
  };
  bridge = {
    applySnapshot: (snapshot) => browserAnnotationSession.applySnapshot(snapshot.annotations),
    captureSnapshot: () => ({
      annotations: browserAnnotationSession.captureSnapshot(),
      frameSession,
    }),
  };
  pagePreparationHistory.registerBridge(bridge);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  host = null;
  latest = null;
  flushPendingPageStyleHistory();
  pagePreparationHistory.clear();
  pagePreparationHistory.unregisterBridge(bridge);
  browserAnnotationSession.resetForDocument();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it('restores exact inline z-index value and !important priority on reset with undo/redo', async () => {
  const target = createTarget('important-reset');
  target.style.setProperty('z-index', '5', 'important');
  await mountHarness(target);

  await act(async () => {
    latest?.actions.updateValue('z-index', '42');
  });
  flushPendingPageStyleHistory();

  expect(target.style.getPropertyValue('z-index')).toBe('42');
  expect(target.style.getPropertyPriority('z-index')).toBe('');
  expect(latest?.draft.modifiedProperties).toContain('z-index');

  await act(async () => {
    latest?.actions.resetValue('z-index');
  });
  flushPendingPageStyleHistory();

  expect(target.style.getPropertyValue('z-index')).toBe('5');
  expect(target.style.getPropertyPriority('z-index')).toBe('important');
  expect(readDesignReviewRecord(target)).toBeNull();
  expect(latest?.draft.modifiedProperties).not.toContain('z-index');

  await act(async () => {
    pagePreparationHistory.undo();
  });
  expect(target.style.getPropertyValue('z-index')).toBe('42');
  expect(target.style.getPropertyPriority('z-index')).toBe('');
  expect(latest?.draft.modifiedProperties).toContain('z-index');

  await act(async () => {
    pagePreparationHistory.redo();
  });
  expect(target.style.getPropertyValue('z-index')).toBe('5');
  expect(target.style.getPropertyPriority('z-index')).toBe('important');
  expect(readDesignReviewRecord(target)).toBeNull();
  expect(latest?.draft.modifiedProperties).not.toContain('z-index');
});

it('restores exact inline z-index !important when manually re-entering original value 5', async () => {
  const target = createTarget('important-manual');
  target.style.setProperty('z-index', '5', 'important');
  await mountHarness(target);

  await act(async () => {
    latest?.actions.updateValue('z-index', '42');
  });
  flushPendingPageStyleHistory();

  await act(async () => {
    latest?.actions.updateValue('z-index', '5');
  });
  flushPendingPageStyleHistory();

  expect(target.style.getPropertyValue('z-index')).toBe('5');
  expect(target.style.getPropertyPriority('z-index')).toBe('important');
  expect(readDesignReviewRecord(target)).toBeNull();
  expect(latest?.draft.modifiedProperties).not.toContain('z-index');

  await act(async () => {
    pagePreparationHistory.undo();
  });
  expect(target.style.getPropertyValue('z-index')).toBe('42');
  expect(target.style.getPropertyPriority('z-index')).toBe('');

  await act(async () => {
    pagePreparationHistory.redo();
  });
  expect(target.style.getPropertyValue('z-index')).toBe('5');
  expect(target.style.getPropertyPriority('z-index')).toBe('important');
});

it('clearing a layer to auto preserves exact authored auto priority and undo', async () => {
  const target = createTarget('auto-important');
  target.style.setProperty('z-index', 'auto', 'important');
  await mountHarness(target);

  await act(async () => latest?.actions.updateValue('z-index', '42'));
  flushPendingPageStyleHistory();
  expect(target.style.getPropertyValue('z-index')).toBe('42');
  await act(async () => latest?.actions.updateValue('z-index', 'auto'));
  flushPendingPageStyleHistory();
  expect(target.style.getPropertyValue('z-index')).toBe('auto');
  expect(target.style.getPropertyPriority('z-index')).toBe('important');
  expect(readDesignReviewRecord(target)).toBeNull();

  await act(async () => pagePreparationHistory.undo());
  expect(target.style.getPropertyValue('z-index')).toBe('42');
  await act(async () => pagePreparationHistory.redo());
  expect(target.style.getPropertyValue('z-index')).toBe('auto');
  expect(target.style.getPropertyPriority('z-index')).toBe('important');
});

it('removes inline z-index on reset when target originally had no inline z-index', async () => {
  const target = createTarget('no-inline');
  await mountHarness(target);

  await act(async () => {
    latest?.actions.updateValue('z-index', '42');
  });
  flushPendingPageStyleHistory();

  expect(target.style.getPropertyValue('z-index')).toBe('42');
  expect(latest?.draft.modifiedProperties).toContain('z-index');

  await act(async () => {
    latest?.actions.resetValue('z-index');
  });
  flushPendingPageStyleHistory();

  expect(target.style.getPropertyValue('z-index')).toBe('');
  expect(target.style.getPropertyPriority('z-index')).toBe('');
  expect(readDesignReviewRecord(target)).toBeNull();
  expect(latest?.draft.modifiedProperties).not.toContain('z-index');

  await act(async () => {
    pagePreparationHistory.undo();
  });
  expect(target.style.getPropertyValue('z-index')).toBe('42');

  await act(async () => {
    pagePreparationHistory.redo();
  });
  expect(target.style.getPropertyValue('z-index')).toBe('');
  expect(target.style.getPropertyPriority('z-index')).toBe('');
});

it('keeps reset available after reselection and remount for inline and non-inline overrides', async () => {
  const inlineTarget = createTarget('reselect-inline');
  inlineTarget.style.setProperty('z-index', '5', 'important');
  const plainTarget = createTarget('reselect-plain');

  await mountHarness(inlineTarget);
  await act(async () => {
    latest?.actions.updateValue('z-index', '42');
  });
  flushPendingPageStyleHistory();

  await mountHarness(plainTarget);
  await act(async () => {
    latest?.actions.updateValue('z-index', '99');
  });
  flushPendingPageStyleHistory();

  // Reselecting in-session keeps reset available.
  await mountHarness(inlineTarget);
  expect(latest?.draft.modifiedProperties).toContain('z-index');
  expect(latest?.draft.defaultValues['z-index']).toBe('5');

  // Fresh remount simulates reload where WeakMap baselines are empty, while annotation records remain.
  await remountHarness(inlineTarget);
  expect(latest?.draft.modifiedProperties).toContain('z-index');
  expect(latest?.draft.defaultValues['z-index']).toBe('5');

  await act(async () => {
    latest?.actions.resetValue('z-index');
  });
  flushPendingPageStyleHistory();
  expect(inlineTarget.style.getPropertyValue('z-index')).toBe('5');
  expect(inlineTarget.style.getPropertyPriority('z-index')).toBe('important');
  expect(latest?.draft.modifiedProperties).not.toContain('z-index');

  await remountHarness(plainTarget);
  expect(latest?.draft.modifiedProperties).toContain('z-index');

  await act(async () => {
    latest?.actions.resetValue('z-index');
  });
  flushPendingPageStyleHistory();
  expect(plainTarget.style.getPropertyValue('z-index')).toBe('');
  expect(plainTarget.style.getPropertyPriority('z-index')).toBe('');
  expect(latest?.draft.modifiedProperties).not.toContain('z-index');
});

it('resets only current recorded inspector properties in one undo, preserving Move and unrelated edits', async () => {
  const target = createTarget('reset-all');
  const other = createTarget('reset-other');
  target.style.setProperty('width', '10px', 'important');
  target.style.setProperty('height', '20px');
  target.style.setProperty('color', 'red');
  other.style.setProperty('width', '77px');
  await mountHarness(target);
  await act(async () =>
    latest?.actions.updateValues([
      { property: 'width', value: '30px' },
      { property: 'height', value: '40px' },
      { property: 'color', value: 'blue' },
      { property: 'translate', value: '5px 6px' },
    ])
  );
  flushPendingPageStyleHistory();
  // A page-owned update after the recorded edit is not ours to overwrite.
  target.style.setProperty('color', 'green');
  await act(async () => latest?.actions.resetAllValues());
  expect(target.style.width).toBe('10px');
  expect(target.style.getPropertyPriority('width')).toBe('important');
  expect(target.style.height).toBe('20px');
  expect(target.style.color).toBe('green');
  expect(target.style.translate).toBe('5px 6px');
  expect(other.style.width).toBe('77px');
  await act(async () => {
    pagePreparationHistory.undo();
  });
  expect(target.style.width).toBe('30px');
  expect(target.style.height).toBe('40px');
  expect(target.style.color).toBe('green');
  expect(target.style.translate).toBe('5px 6px');
  await act(async () => {
    pagePreparationHistory.redo();
  });
  expect(target.style.width).toBe('10px');
  expect(target.style.height).toBe('20px');
});
