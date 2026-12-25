// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScenarioCaptureMetadataDialog } from './index';

vi.mock('../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/i18n')>()),
  translate: (key: string) => key,
}));

vi.mock('@sniptale/ui/product-modal', () => ({
  ProductModal: (props: {
    children: React.ReactNode;
    dialogClassName?: string;
    labelledBy?: string;
    maxWidth?: string;
    scrollable?: boolean;
    onKeyDown?: (event: React.KeyboardEvent<HTMLDivElement>) => void;
  }) => (
    <div
      role="dialog"
      className={props.dialogClassName}
      aria-labelledby={props.labelledBy}
      data-max-width={props.maxWidth}
      data-scrollable={props.scrollable ? 'true' : 'false'}
      onKeyDown={props.onKeyDown}
    >
      {props.children}
    </div>
  ),
  ProductModalBody: (props: { children: React.ReactNode }) => <div>{props.children}</div>,
  ProductModalHeader: (props: {
    title: React.ReactNode;
    closeTitle?: string;
    onClose?: () => void;
  }) => (
    <div>
      {props.title}
      <button aria-label={props.closeTitle} title={props.closeTitle} onClick={props.onClose} />
    </div>
  ),
}));

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const autoClickView = {
  captureMetadata: {
    pointerRange: {
      start: { x: 420, y: 220 },
      end: { x: 460, y: 250 },
      minX: 420,
      minY: 220,
      maxX: 460,
      maxY: 250,
      distance: 50,
      durationMs: 180,
    },
    scroll: {
      startX: 0,
      startY: 100,
      endX: 0,
      endY: 260,
      deltaX: 0,
      deltaY: 160,
    },
    trigger: 'pointer-up' as const,
  },
  captureSurface: 'visible' as const,
  cursorPoint: { x: 460, y: 250 },
  interactionPoint: { x: 452, y: 244 },
  page: {
    title: 'Release dashboard',
    url: 'https://example.test/releases',
    viewport: { x: 0, y: 0, width: 1440, height: 900 },
    scrollX: 0,
    scrollY: 260,
    devicePixelRatio: 2,
  },
  sourceKind: 'auto-click' as const,
  target: {
    selector: '[data-testid="publish"]',
    iframeSelector: null,
    tagName: 'button',
    role: 'button',
    text: 'Publish',
    ariaLabel: 'Publish',
    title: null,
    rect: { x: 388, y: 194, width: 140, height: 52 },
    framePadding: { top: 4, left: 4, right: 4, bottom: 4 },
  },
};

const fullManualView = {
  captureMetadata: {
    pointerRange: null,
    scroll: null,
    trigger: 'keyboard-enter' as const,
  },
  captureSurface: 'full' as const,
  cursorPoint: null,
  interactionPoint: null,
  page: {
    title: null,
    url: null,
    viewport: { x: 0, y: 0, width: 1280, height: 720 },
    scrollX: 0,
    scrollY: 0,
    devicePixelRatio: 1,
  },
  sourceKind: 'manual' as const,
  target: null,
};

const selectionView = {
  ...fullManualView,
  captureMetadata: {
    pointerRange: null,
    scroll: null,
    trigger: 'pointer-up' as const,
  },
  captureSurface: 'selection' as const,
  page: {
    title: null,
    url: null,
    viewport: { x: 0, y: 0, width: 800, height: 600 },
    scrollX: 0,
    scrollY: 0,
    devicePixelRatio: 1,
  },
};

function renderMetadataDialog(props: Parameters<typeof ScenarioCaptureMetadataDialog>[0]) {
  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }

  act(() => {
    root?.render(<ScenarioCaptureMetadataDialog {...props} />);
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

function verifiesAutoClickMetadataRender() {
  renderMetadataDialog({
    onClose: vi.fn(),
    stepTitle: 'Publish release',
    view: autoClickView,
  });

  expect(container?.textContent).toContain('Publish release');
  expect(container?.textContent).toContain('scenario.common.metadata.values.sourceAutoClick');
  expect(container?.textContent).toContain('scenario.common.metadata.values.surfaceVisible');
  expect(container?.textContent).toContain('scenario.common.metadata.values.triggerPointerUp');
}

function verifiesFullManualFallbackRender() {
  renderMetadataDialog({
    onClose: vi.fn(),
    view: fullManualView,
  });

  expect(container?.textContent).toContain('scenario.common.metadata.values.sourceManual');
  expect(container?.textContent).toContain('scenario.common.metadata.values.surfaceFull');
  expect(container?.textContent).toContain('scenario.common.metadata.values.triggerKeyboardEnter');
  expect(container?.textContent).toContain('scenario.common.metadata.empty');
}

function verifiesSelectionSurfaceRender() {
  renderMetadataDialog({
    onClose: vi.fn(),
    view: selectionView,
  });

  expect(container?.textContent).toContain('scenario.common.metadata.values.surfaceSelection');
}

function runScenarioCaptureMetadataDialogSuite() {
  it(
    'renders populated auto-click metadata in a readable grouped format',
    verifiesAutoClickMetadataRender
  );
  it(
    'renders fallback empty values for full-surface manual captures',
    verifiesFullManualFallbackRender
  );
  it(
    'renders the selection-surface branch separately from visible/full',
    verifiesSelectionSurfaceRender
  );
}

describe('ScenarioCaptureMetadataDialog', runScenarioCaptureMetadataDialogSuite);

it('names the metadata close command, wires dialog accessibility, and closes on click or Escape', () => {
  const onClose = vi.fn();
  renderMetadataDialog({ onClose, view: fullManualView });
  const dialog = container?.querySelector<HTMLDivElement>('[role="dialog"]');
  const labelledBy = dialog?.getAttribute('aria-labelledby');
  expect(dialog?.className).toContain('sniptale-compact-workspace');
  expect(dialog?.getAttribute('data-max-width')).toBe('720px');
  expect(dialog?.getAttribute('data-scrollable')).toBe('true');
  expect(labelledBy).toBeTruthy();
  expect(document.getElementById(labelledBy ?? '')?.textContent).toBe(
    'scenario.common.metadata.title'
  );

  const close = container?.querySelector('button');
  expect(close?.getAttribute('aria-label')).toBe('common.actions.close');
  act(() => close?.click());
  expect(onClose).toHaveBeenCalledTimes(1);

  act(() => {
    dialog?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(onClose).toHaveBeenCalledTimes(1);

  act(() => {
    dialog?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    );
  });
  expect(onClose).toHaveBeenCalledTimes(2);
});
