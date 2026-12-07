// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createContentDrawingController } from '../../../drawing/controller';
import { createCropDrawingHistory } from './drawing-history';
import { createCropDrawingView } from './drawing-view';

const domHostMocks = vi.hoisted(() => ({ toggleContentHostClass: vi.fn() }));

vi.mock('../../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../platform/i18n')>()),
  translate: (key: string) => key,
}));

vi.mock('../../../platform/dom-host', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/dom-host')>()),
  toggleContentHostClass: domHostMocks.toggleContentHostClass,
}));

function createCanvasContextFixture(): CanvasRenderingContext2D {
  const context: Partial<CanvasRenderingContext2D> = {
    arc: vi.fn(),
    beginPath: vi.fn(),
    bezierCurveTo: vi.fn(),
    clearRect: vi.fn(),
    clip: vi.fn(),
    closePath: vi.fn(),
    ellipse: vi.fn(),
    fill: vi.fn(),
    fillRect: vi.fn(),
    fillText: vi.fn(),
    lineTo: vi.fn(),
    measureText: vi.fn((text: string) => ({ width: text.length * 10 }) as TextMetrics),
    moveTo: vi.fn(),
    rect: vi.fn(),
    restore: vi.fn(),
    rotate: vi.fn(),
    scale: vi.fn(),
    roundRect: vi.fn(),
    save: vi.fn(),
    setLineDash: vi.fn(),
    setTransform: vi.fn(),
    stroke: vi.fn(),
    strokeRect: vi.fn(),
    transform: vi.fn(),
    translate: vi.fn(),
  };
  return context as CanvasRenderingContext2D;
}

const context = createCanvasContextFixture();

function pointerEvent(
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
  x: number,
  y: number,
  buttons = type === 'pointerup' || type === 'pointercancel' ? 0 : 1
) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    button: 0,
    buttons,
  });
  Object.defineProperties(event, {
    pointerId: { value: 1 },
    pointerType: { value: 'mouse' },
  });
  return event;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
  Object.defineProperty(HTMLCanvasElement.prototype, 'setPointerCapture', {
    configurable: true,
    value: vi.fn(),
  });
  Object.defineProperties(window, {
    innerWidth: { configurable: true, value: 900 },
    innerHeight: { configurable: true, value: 700 },
    devicePixelRatio: { configurable: true, value: 1 },
  });
});

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('crop selection drawing layer toolbar continuity', () => {
  it('retains expanded crop layer actions across drafts and hides on failure, undo or mode switch', () => {
    const container = document.createElement('div');
    container.className = 'sniptale-selection-container';
    const toolbar = document.createElement('div');
    toolbar.className = 'sniptale-selection-toolbar';
    const modeSlot = document.createElement('div');
    const controlsSlot = document.createElement('div');
    toolbar.append(modeSlot, controlsSlot);
    container.append(toolbar);
    document.body.append(container);

    const history = createCropDrawingHistory();
    const controller = createContentDrawingController(history.session);
    const view = createCropDrawingView({
      container,
      controller,
      history,
      onModeChange: vi.fn(),
      onExitDrawing: vi.fn(),
    });
    const render = (drawing: boolean) =>
      act(() => {
        view.render({ drawing, slots: { mode: modeSlot, controls: controlsSlot } });
      });

    try {
      render(true);
      const canvas = container.querySelector<HTMLCanvasElement>('canvas.sniptale-drawing-canvas')!;
      act(() => history.session.setActiveTool('shape'));

      // Create first shape in crop mode
      act(() => {
        canvas.dispatchEvent(pointerEvent('pointerdown', 60, 60));
        canvas.dispatchEvent(pointerEvent('pointermove', 160, 140));
        canvas.dispatchEvent(pointerEvent('pointerup', 160, 140));
      });
      const firstId = history.session.getSnapshot().selectedObjectId;
      expect(firstId).not.toBeNull();

      // Expand disclosure and capture mounted DOM node
      const reveal = () =>
        controlsSlot.querySelector<HTMLButtonElement>(
          '[data-ui="drawing.selection.actions.reveal"]'
        );
      const actions = () =>
        controlsSlot.querySelector<HTMLElement>('[data-ui="drawing.selection.actions"]');
      act(() => reveal()?.click());
      const initialActions = actions();
      expect(initialActions).not.toBeNull();
      expect(reveal()?.getAttribute('aria-expanded')).toBe('true');

      // Start second shape in crop mode
      act(() => {
        canvas.dispatchEvent(pointerEvent('pointerdown', 240, 80));
        canvas.dispatchEvent(pointerEvent('pointermove', 340, 180));
      });
      expect(history.session.getSnapshot().selectedObjectIds).toEqual([]);
      expect(actions()).toBe(initialActions);
      expect(reveal()?.getAttribute('aria-expanded')).toBe('true');
      expect(
        controlsSlot.querySelector<HTMLButtonElement>(
          '[data-ui="drawing.selection.actions.delete"]'
        )?.disabled
      ).toBe(true);
      expect(
        controlsSlot.querySelector<HTMLButtonElement>(
          '[data-ui="content.toolbar.drawing-options.deselect"]'
        )?.disabled
      ).toBe(true);

      // Finish second shape -> binds to new shape without remounting
      act(() => {
        canvas.dispatchEvent(pointerEvent('pointerup', 340, 180));
      });
      const secondId = history.session.getSnapshot().selectedObjectId;
      expect(secondId).not.toBeNull();
      expect(secondId).not.toBe(firstId);
      expect(actions()).toBe(initialActions);
      expect(reveal()?.getAttribute('aria-expanded')).toBe('true');
      expect(
        controlsSlot.querySelector<HTMLButtonElement>(
          '[data-ui="drawing.selection.actions.delete"]'
        )?.disabled
      ).toBe(false);

      // Undo via crop history clears selection and hides actions
      act(() => history.undo());
      expect(history.session.getSnapshot().document.objects.map((o) => o.id)).toEqual([firstId]);
      expect(history.session.getSnapshot().selectedObjectIds).toEqual([]);
      expect(actions()).toBeNull();

      // Select first shape again, start a too-small draft -> actions hide
      act(() => history.session.select(firstId));
      expect(actions()).not.toBeNull();
      act(() => {
        canvas.dispatchEvent(pointerEvent('pointerdown', 400, 100));
        canvas.dispatchEvent(pointerEvent('pointerup', 401, 101));
      });
      expect(actions()).toBeNull();

      // Select first shape, start drag, switch crop mode back to resize -> finalizes & hides
      act(() => history.session.select(firstId));
      act(() => {
        canvas.dispatchEvent(pointerEvent('pointerdown', 400, 100));
        canvas.dispatchEvent(pointerEvent('pointermove', 480, 180));
      });
      expect(actions()).not.toBeNull();
      render(false);
      expect(actions()).toBeNull();
    } finally {
      act(() => view.dispose());
      history.session.dispose();
      container.remove();
    }
  });
});
