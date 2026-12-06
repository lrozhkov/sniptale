// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_BORDER_PRESET } from '../../../../features/highlighter/style/defaults';
import { browserAnnotationSession } from '../../../parser/page-preparation/annotations';
import { pagePreparationHistory } from '../../../parser/page-preparation/history';
import type {
  FrameSessionSnapshot,
  PagePreparationHistoryBridge,
} from '../../../parser/page-preparation/history/types';
import * as snapshots from '../../../selection/design-review/snapshot';
import { useDesignReviewTools } from './tools';

let root: Root;
let bridge: PagePreparationHistoryBridge;
let tools: ReturnType<typeof useDesignReviewTools>;
const updateValues = vi.fn();

function Harness(props: { selection: snapshots.PageStyleSelectionSnapshot }) {
  tools = useDesignReviewTools(true, props.selection, updateValues);
  return null;
}

function createSelection(id: string) {
  const element = document.createElement('div');
  element.id = id;
  document.body.append(element);
  const rect = DOMRect.fromRect({ width: 100, height: 40 });
  Object.defineProperty(element, 'getBoundingClientRect', { value: () => rect });
  Object.defineProperty(element, 'getClientRects', { value: () => [rect] });
  return snapshots.readPageStyleSelectionSnapshot(element)!;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  updateValues.mockClear();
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
    captureSnapshot: () => ({
      annotations: browserAnnotationSession.captureSnapshot(),
      frameSession,
    }),
    applySnapshot: (snapshot) => browserAnnotationSession.applySnapshot(snapshot.annotations),
  };
  pagePreparationHistory.registerBridge(bridge);
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  pagePreparationHistory.clear();
  pagePreparationHistory.unregisterBridge(bridge);
  browserAnnotationSession.resetForDocument();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('updates deferred Move state immediately but refreshes the selection only once at finish', async () => {
  const selection = createSelection('moving-target');
  act(() => root.render(<Harness selection={selection} />));
  const read = vi.spyOn(snapshots, 'readPageStyleSelectionSnapshot');
  const changed = vi.fn();
  const unsubscribe = browserAnnotationSession.subscribe(changed);
  try {
    await act(async () => {
      await tools.apply([{ property: 'translate', value: '10px 20px' }], true);
      await tools.apply([{ property: 'translate', value: '30px 40px' }], true);
    });
    expect(selection.element.style.translate).toBe('30px 40px');
    expect(read).not.toHaveBeenCalled();
    expect(updateValues).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
    act(() => tools.finish());
    expect(changed).toHaveBeenCalledOnce();
    expect(read).toHaveBeenCalledOnce();
    expect(updateValues).toHaveBeenCalledWith(expect.objectContaining({ translate: '30px 40px' }));
    expect(pagePreparationHistory.getState().canUndo).toBe(true);
    act(() => tools.finish());
    expect(read).toHaveBeenCalledOnce();
    expect(changed).toHaveBeenCalledOnce();
  } finally {
    unsubscribe();
  }
});

it('flushes a previous target on selection change without refreshing the new target from stale state', async () => {
  const first = createSelection('first-target');
  const second = createSelection('second-target');
  act(() => root.render(<Harness selection={first} />));
  const read = vi.spyOn(snapshots, 'readPageStyleSelectionSnapshot');
  const changed = vi.fn();
  const unsubscribe = browserAnnotationSession.subscribe(changed);
  try {
    await act(async () => tools.apply([{ property: 'translate', value: '2px 4px' }], true));
    act(() => root.render(<Harness selection={second} />));
    expect(first.element.style.translate).toBe('2px 4px');
    expect(second.element.style.translate).toBe('');
    expect(changed).toHaveBeenCalledOnce();
    expect(read).not.toHaveBeenCalled();
    expect(updateValues).not.toHaveBeenCalled();
    await act(async () => tools.apply([{ property: 'translate', value: '6px 8px' }], true));
    act(() => tools.finish());
    expect(read).toHaveBeenCalledExactlyOnceWith(second.element);
    expect(updateValues).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ translate: '6px 8px' })
    );
    expect(changed).toHaveBeenCalledTimes(2);
  } finally {
    unsubscribe();
  }
});
