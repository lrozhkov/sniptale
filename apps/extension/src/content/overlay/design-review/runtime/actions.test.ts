// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_BORDER_PRESET } from '../../../../features/highlighter/style/defaults';
import type {
  FrameSessionSnapshot,
  PagePreparationHistoryBridge,
} from '../../../parser/page-preparation/history/types';
import { applyPageStylePatchWithHistory, flushPendingPageStyleHistory } from './actions';
import { pagePreparationHistory } from '../../../parser/page-preparation/history';
import { browserAnnotationSession } from '../../../parser/page-preparation/annotations';
import { captureBrowserAnnotationsExportText } from '../../../parser/page-preparation/annotations/format';

let bridge: PagePreparationHistoryBridge;
beforeEach(() => {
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

function target() {
  const element = document.createElement('p');
  element.textContent = 'Move me';
  element.style.transform = 'rotate(5deg)';
  const rect = DOMRect.fromRect({ width: 100, height: 40 });
  Object.defineProperty(element, 'getClientRects', { value: () => [rect] });
  Object.defineProperty(element, 'getBoundingClientRect', { value: () => rect });
  document.body.append(element);
  return element;
}

afterEach(() => {
  flushPendingPageStyleHistory();
  pagePreparationHistory.clear();
  pagePreparationHistory.unregisterBridge(bridge);
  browserAnnotationSession.resetForDocument();
  document.body.replaceChildren();
  vi.useRealTimers();
});

it('keeps a paused drag in one history transaction and exports its final translation', async () => {
  vi.useFakeTimers();
  const element = target();
  await applyPageStylePatchWithHistory({
    element,
    deferCommit: true,
    patch: { declarations: [{ property: 'translate', value: '10px 2px' }] },
  });
  await vi.advanceTimersByTimeAsync(1000);
  await applyPageStylePatchWithHistory({
    element,
    deferCommit: true,
    patch: { declarations: [{ property: 'translate', value: '20px 4px' }] },
  });
  flushPendingPageStyleHistory();
  expect(element.style.transform).toBe('rotate(5deg)');
  expect(captureBrowserAnnotationsExportText()).toContain('20px 4px');
  pagePreparationHistory.undo();
  expect(element.style.translate).toBe('');
  expect(pagePreparationHistory.getState().canUndo).toBe(false);
  pagePreparationHistory.redo();
  expect(element.style.translate).toBe('20px 4px');
});

it('preserves the DOM and report after a mixed invalid CSS operation', async () => {
  const element = target();
  const before = element.getAttribute('style');
  await expect(
    applyPageStylePatchWithHistory({
      element,
      patch: {
        declarations: [
          { property: 'color', value: 'red' },
          { property: 'width', value: 'bad-value' },
        ],
      },
    })
  ).rejects.toThrow();
  expect(element.getAttribute('style')).toBe(before);
  expect(browserAnnotationSession.captureSnapshot().domRecords).toHaveLength(0);
});

it('records deferred Move samples synchronously and notifies once at the history boundary', async () => {
  const element = target();
  const initialRevision = browserAnnotationSession.getState().revision;
  const changed = vi.fn(() => captureBrowserAnnotationsExportText());
  const unsubscribe = browserAnnotationSession.subscribe(changed);
  try {
    const move = (value: string) =>
      applyPageStylePatchWithHistory({
        element,
        deferCommit: true,
        patch: { declarations: [{ property: 'translate', value }] },
      });
    const first = move('10px 2px');
    expect(element.style.translate).toBe('10px 2px');
    expect(captureBrowserAnnotationsExportText()).toContain('10px 2px');
    expect(browserAnnotationSession.getState().revision).toBe(initialRevision + 1);
    await first;
    await move('20px 4px');
    expect(element.style.translate).toBe('20px 4px');
    expect(browserAnnotationSession.getState().revision).toBe(initialRevision + 2);
    expect(changed).not.toHaveBeenCalled();
    flushPendingPageStyleHistory();
    expect(changed).toHaveBeenCalledTimes(1);
    expect(changed.mock.results[0]?.value).toContain('20px 4px');
    expect(browserAnnotationSession.getState().revision).toBe(initialRevision + 2);
    flushPendingPageStyleHistory();
    expect(changed).toHaveBeenCalledTimes(1);
    pagePreparationHistory.undo();
    expect(element.style.translate).toBe('');
    expect(changed).toHaveBeenCalledTimes(2);
    pagePreparationHistory.redo();
    expect(element.style.translate).toBe('20px 4px');
    expect(changed).toHaveBeenCalledTimes(3);
  } finally {
    unsubscribe();
  }
});

it('restores a canceled Move exactly with one notification and no undo entry', async () => {
  const element = target();
  element.style.setProperty('translate', '3px 4px', 'important');
  const changed = vi.fn();
  const unsubscribe = browserAnnotationSession.subscribe(changed);
  try {
    await applyPageStylePatchWithHistory({
      element,
      deferCommit: true,
      patch: { declarations: [{ property: 'translate', value: '10px 20px' }] },
    });
    await applyPageStylePatchWithHistory({
      element,
      deferCommit: true,
      patch: { declarations: [{ property: 'translate', value: '3px 4px', priority: 'important' }] },
    });
    expect(element.style.translate).toBe('3px 4px');
    expect(element.style.getPropertyPriority('translate')).toBe('important');
    expect(browserAnnotationSession.captureSnapshot().domRecords).toHaveLength(0);
    expect(changed).not.toHaveBeenCalled();
    flushPendingPageStyleHistory();
    expect(changed).toHaveBeenCalledTimes(1);
    expect(pagePreparationHistory.getState().canUndo).toBe(false);
  } finally {
    unsubscribe();
  }
});

it('flushes accepted deferred Move state on a subsequent failure, and leaves ordinary edits synchronous', async () => {
  const element = target();
  const changed = vi.fn(() => browserAnnotationSession.captureSnapshot());
  const unsubscribe = browserAnnotationSession.subscribe(changed);
  try {
    await applyPageStylePatchWithHistory({
      element,
      deferCommit: true,
      patch: { declarations: [{ property: 'translate', value: '10px 20px' }] },
    });
    expect(changed).not.toHaveBeenCalled();
    await expect(
      applyPageStylePatchWithHistory({
        element,
        deferCommit: true,
        patch: { declarations: [{ property: 'translate', value: 'not-a-translation' }] },
      })
    ).rejects.toThrow();
    expect(element.style.translate).toBe('10px 20px');
    expect(changed).toHaveBeenCalledTimes(1);
    expect(changed.mock.results[0]?.value.domRecords[0]?.propertyChanges[0]?.after.value).toBe(
      '10px 20px'
    );
    flushPendingPageStyleHistory();
    expect(changed).toHaveBeenCalledTimes(1);
    await applyPageStylePatchWithHistory({
      element,
      patch: { declarations: [{ property: 'color', value: 'red' }] },
    });
    expect(changed).toHaveBeenCalledTimes(2);
    expect(element.style.color).toBe('red');
  } finally {
    unsubscribe();
  }
});
