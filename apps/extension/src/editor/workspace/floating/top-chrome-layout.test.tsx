// @vitest-environment jsdom

import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EditorEmbedProvider } from '../../application/embed-context/context';
import { EditorTopChromeLayoutProvider, useEditorTopChromeLayout } from './top-chrome-layout';

type Layout = NonNullable<ReturnType<typeof useEditorTopChromeLayout>>;

const DOC = 'editor.floating.document-bar';
const TITLE = 'editor.floating.document-bar.title';
const TOOLS = 'editor.floating.tool-rail';
const HISTORY = 'editor.floating.tool-rail.history';
const VIEW = 'editor.floating.view-controls';
const ids = [DOC, TOOLS, HISTORY, VIEW];

let host: HTMLDivElement;
let root: Root;
let current: Layout | null;
let frameId: number;
let frames: Map<number, FrameRequestCallback>;
let resizeCallbacks: Array<() => void>;
let observed: HTMLElement[];
let disconnect: ReturnType<typeof vi.fn>;
let viewportWidth: number;

function setViewportWidth(width: number) {
  viewportWidth = width;
  vi.stubGlobal('innerWidth', width);
}

function query(id: string): HTMLElement {
  const node = host.querySelector<HTMLElement>('[data-ui="' + id + '"]');
  if (!node) throw new Error('Missing bar: ' + id);
  return node;
}

function layout(): Layout {
  if (!current) throw new Error('Missing editor top chrome provider');
  return current;
}

function measure(width: number, height = 50) {
  return (node: HTMLElement | null) => {
    if (!node) return;
    node.getBoundingClientRect = () => new DOMRect(12, 12, width, height);
  };
}

function observeResize() {
  act(() => {
    for (const callback of resizeCallbacks) callback();
    window.dispatchEvent(new Event('resize'));
  });
  expect(frames.size).toBe(1);
  act(() => {
    const pending = [...frames.values()];
    frames.clear();
    for (const callback of pending) callback(0);
  });
}

function Bars(props: {
  hasTools: boolean;
  hasDoc: boolean;
  hasTitle: boolean;
  hasHistory: boolean;
  hasView: boolean;
  rename: boolean;
  viewWidthOffset: number;
}) {
  const state = useEditorTopChromeLayout();
  current = state;
  const fixedDoc = state?.compactDocActions ? 98 : 224;
  const viewWidth = (state?.compactViewControls ? 231 : 315) + props.viewWidthOffset;
  const actualToolsWidth = state?.toolRailScrollX ? viewportWidth - 24 : 620;
  return (
    <>
      {props.hasDoc && (
        <div data-ui={DOC} ref={measure(fixedDoc + (props.hasTitle ? 90 : 0))}>
          {props.hasTitle && (
            <div ref={measure(90)}>
              <button data-ui={TITLE}>Document name</button>
            </div>
          )}
          {props.rename && <input aria-label="Document name" />}
        </div>
      )}
      {props.hasTools && (
        <div
          data-ui={TOOLS}
          ref={(node) => {
            measure(actualToolsWidth)(node);
            if (!node) return;
            Object.defineProperty(node, 'clientWidth', {
              configurable: true,
              value: actualToolsWidth - 2,
            });
            Object.defineProperty(node, 'scrollWidth', { configurable: true, value: 618 });
          }}
        />
      )}
      {props.hasHistory && <div data-ui={HISTORY} ref={measure(179)} />}
      {props.hasView && <div data-ui={VIEW} ref={measure(viewWidth)} />}
    </>
  );
}

type FixtureOptions = Partial<Parameters<typeof Bars>[0]> & {
  hasImage?: boolean;
  scenario?: boolean;
  edgeInsetRight?: number;
};

function render(options: FixtureOptions = {}) {
  const children: ReactNode = (
    <EditorTopChromeLayoutProvider
      hasImage={options.hasImage ?? true}
      edgeInsetRight={options.edgeInsetRight ?? 10}
    >
      <Bars
        hasTools={options.hasTools ?? true}
        hasDoc={options.hasDoc ?? true}
        hasTitle={options.hasTitle ?? !options.scenario}
        hasHistory={options.hasHistory ?? true}
        hasView={options.hasView ?? true}
        rename={options.rename ?? false}
        viewWidthOffset={options.viewWidthOffset ?? 0}
      />
    </EditorTopChromeLayoutProvider>
  );
  act(() =>
    root.render(
      <EditorEmbedProvider
        mode={options.scenario ? 'scenario' : null}
        onApply={null}
        onClose={null}
      >
        {children}
      </EditorEmbedProvider>
    )
  );
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  setViewportWidth(1904);
  frameId = 0;
  frames = new Map();
  observed = [];
  resizeCallbacks = [];
  disconnect = vi.fn();
  current = null;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++frameId, callback);
    return frameId;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resizeCallbacks.push(callback);
      }
      observe(element: HTMLElement) {
        observed.push(element);
      }
      disconnect = disconnect;
    }
  );
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it('measures actual bars and moves history, then compacts and retains intrinsic scroll width', () => {
  render();
  expect(observed).toEqual(ids.map(query));
  expect(layout()).toMatchObject({
    compactDocActions: false,
    compactViewControls: false,
    historyPlacement: 'top',
    toolRailPlacement: 'centered',
    viewToolbarWidth: 315,
  });
  expect(query(DOC).style.getPropertyValue('--editor-title-available')).toBe(
    `${layout().titleAvailablePx}px`
  );

  setViewportWidth(1640);
  observeResize();
  expect(layout().historyPlacement).toBe('bottom-left');
  expect(layout().toolRailPlacement).toBe('centered');
  expect(layout().compactViewControls).toBe(false);

  setViewportWidth(560);
  observeResize();
  expect(layout()).toMatchObject({
    compactDocActions: true,
    compactViewControls: true,
    historyPlacement: 'bottom-left',
    toolRailPlacement: 'second-row',
    toolRailTopPx: 70,
    toolRailScrollX: true,
  });
  expect(query(TOOLS).getBoundingClientRect().width).toBe(536);
  expect(query(TOOLS).scrollWidth).toBe(618);
  observeResize();
  expect(layout().viewToolbarWidth).toBe(231);
  expect(layout().toolRailScrollX).toBe(true);
  const settled = layout();
  observeResize();
  expect(layout()).toBe(settled);

  setViewportWidth(1904);
  observeResize();
  expect(layout()).toMatchObject({
    compactDocActions: false,
    compactViewControls: false,
    historyPlacement: 'top',
    toolRailPlacement: 'centered',
    toolRailScrollX: false,
  });
  observeResize();
  expect(layout().viewToolbarWidth).toBe(315);

  // Pending resize is cancelled when the image is removed; observer is released.
  act(() => window.dispatchEvent(new Event('resize')));
  expect(frames.size).toBe(1);
  render({ hasImage: false });
  expect(frames.size).toBe(0);
  expect(disconnect).toHaveBeenCalledOnce();
  act(() => window.dispatchEvent(new Event('resize')));
  expect(frames.size).toBe(0);
});

it('keeps the title width fixed while renaming and remeasures when the edit ends', () => {
  render();
  const doc = query(DOC);
  const before = doc.style.getPropertyValue('--editor-title-available');
  render({ rename: true });
  setViewportWidth(1280);
  observeResize();
  expect(doc.style.getPropertyValue('--editor-title-available')).toBe(before);
  render({ rename: false });
  observeResize();
  expect(doc.style.getPropertyValue('--editor-title-available')).toBe(
    `${layout().titleAvailablePx}px`
  );
  expect(doc.style.getPropertyValue('--editor-title-available')).not.toBe(before);
});

it('measures initially compact controls and expands using actual width in scenario mode', () => {
  setViewportWidth(900);
  render({ scenario: true });
  expect(layout().compactDocActions).toBe(false);
  expect(layout().compactViewControls).toBe(true);
  expect(layout().viewToolbarWidth).toBe(231);
  expect(host.querySelector('[data-ui="' + TITLE + '"]')).toBeNull();
  setViewportWidth(1904);
  observeResize();
  expect(layout().compactDocActions).toBe(false);
  expect(layout().compactViewControls).toBe(false);
  observeResize();
  expect(layout().viewToolbarWidth).toBe(315);
});

it('uses window resize fallback and only updates the visible view bar while tools are absent', () => {
  vi.stubGlobal('ResizeObserver', undefined);
  setViewportWidth(900);
  render({ hasTools: false, hasDoc: false, hasHistory: false });
  expect(layout()).toMatchObject({
    compactDocActions: true,
    compactViewControls: true,
    historyPlacement: 'bottom-left',
    viewToolbarWidth: 231,
  });
  const initial = layout();
  observeResize();
  expect(layout()).toBe(initial);
  render({ hasTools: false, hasDoc: false, hasHistory: false, viewWidthOffset: 20 });
  observeResize();
  expect(layout()).toEqual({ ...initial, viewToolbarWidth: 251 });
  act(() => window.dispatchEvent(new Event('resize')));
  expect(frames.size).toBe(1);
  render({ hasImage: false, hasTools: false, hasDoc: false, hasHistory: false });
  expect(frames.size).toBe(0);
  act(() => window.dispatchEvent(new Event('resize')));
  expect(frames.size).toBe(0);
});

it('learns expanded sizes after starting with both controls compact and a missing history bar', () => {
  setViewportWidth(900);
  render({ hasHistory: false });
  expect(layout()).toMatchObject({
    compactDocActions: true,
    compactViewControls: true,
    historyPlacement: 'bottom-left',
    viewToolbarWidth: 231,
  });
  expect(observed).toEqual([DOC, TOOLS, VIEW].map(query));
  setViewportWidth(1904);
  observeResize();
  expect(layout()).toMatchObject({
    compactDocActions: false,
    compactViewControls: false,
    toolRailPlacement: 'centered',
    historyPlacement: 'bottom-left',
  });
  observeResize();
  expect(layout().viewToolbarWidth).toBe(315);
});
