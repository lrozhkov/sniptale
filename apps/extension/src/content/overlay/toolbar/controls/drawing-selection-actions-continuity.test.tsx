// @vitest-environment jsdom
import { createCanvas } from 'canvas';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDrawingSession,
  type DrawingDocumentCommit,
  type DrawingTool,
} from '../../../../features/drawing/public';
import { createContentDrawingController } from '../../../drawing/controller';
import { DrawingSurface } from '../../../drawing/surface';
import type { ContentSimplifyDependencies } from '../../../drawing/simplify';
import { ToolbarDrawingControls } from './drawing';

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

function inputText(editor: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
  setter?.call(editor, value);
  editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
}

function queryLayerCommands(host: HTMLElement) {
  return {
    root: host.querySelector<HTMLElement>('[data-ui="drawing.selection.actions"]'),
    pair: host.querySelector<HTMLElement>('[data-ui="content.toolbar.drawing-options.pair"]'),
    reveal: host.querySelector<HTMLButtonElement>('[data-ui="drawing.selection.actions.reveal"]'),
    front: host.querySelector<HTMLButtonElement>('[data-ui="drawing.selection.actions.front"]'),
    forward: host.querySelector<HTMLButtonElement>('[data-ui="drawing.selection.actions.forward"]'),
    backward: host.querySelector<HTMLButtonElement>(
      '[data-ui="drawing.selection.actions.backward"]'
    ),
    back: host.querySelector<HTMLButtonElement>('[data-ui="drawing.selection.actions.back"]'),
    duplicate: host.querySelector<HTMLButtonElement>(
      '[data-ui="drawing.selection.actions.duplicate"]'
    ),
    delete: host.querySelector<HTMLButtonElement>('[data-ui="drawing.selection.actions.delete"]'),
    deselect: host.querySelector<HTMLButtonElement>(
      '[data-ui="content.toolbar.drawing-options.deselect"]'
    ),
  };
}

function expectAllLayerCommandsDisabled(host: HTMLElement) {
  const commands = queryLayerCommands(host);
  expect(commands.front?.disabled).toBe(true);
  expect(commands.forward?.disabled).toBe(true);
  expect(commands.backward?.disabled).toBe(true);
  expect(commands.back?.disabled).toBe(true);
  expect(commands.duplicate?.disabled).toBe(true);
  expect(commands.delete?.disabled).toBe(true);
  expect(commands.deselect?.disabled).toBe(true);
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
    innerWidth: { configurable: true, value: 800 },
    innerHeight: { configurable: true, value: 600 },
    devicePixelRatio: { configurable: true, value: 1 },
  });
});

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mountPageDrawing(options?: {
  autoSelectCreatedObjects?: boolean;
  simplifyDependencies?: ContentSimplifyDependencies;
}) {
  const commits: DrawingDocumentCommit[] = [];
  const session = createDrawingSession({
    ...(options?.autoSelectCreatedObjects === undefined
      ? {}
      : { autoSelectCreatedObjects: options.autoSelectCreatedObjects }),
    onDocumentCommit: (commit) => {
      commits.push(commit);
      return true;
    },
  });
  const controller = createContentDrawingController(session, options?.simplifyDependencies);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  act(() => {
    root.render(
      <>
        <DrawingSurface active chromeHidden={false} controller={controller} />
        <ToolbarDrawingControls controller={controller} displayMode="horizontal" />
      </>
    );
  });
  const canvas = host.querySelector<HTMLCanvasElement>('canvas.sniptale-drawing-canvas')!;
  return {
    canvas,
    commits,
    controller,
    host,
    session,
    unmount: () => {
      act(() => root.unmount());
      session.dispose();
      host.remove();
    },
  };
}

describe('page drawing layer toolbar continuity across sequential creation', () => {
  it.each(['shape', 'arrow', 'blur'] as const)(
    'retains mounted actions and expanded disclosure across sequential %s creation without fake selection',
    (tool) => {
      const env = mountPageDrawing();
      try {
        act(() => env.session.setActiveTool(tool));

        // Draw first object
        act(() => {
          env.canvas.dispatchEvent(pointerEvent('pointerdown', 40, 40));
          env.canvas.dispatchEvent(pointerEvent('pointermove', 160, 110));
          env.canvas.dispatchEvent(pointerEvent('pointerup', 160, 110));
        });
        const firstId = env.session.getSnapshot().selectedObjectId;
        expect(firstId).not.toBeNull();
        expect(env.session.getSnapshot().document.objects).toHaveLength(1);

        // Expand layer actions disclosure and capture DOM nodes
        act(() => queryLayerCommands(env.host).reveal?.click());
        const initialCommands = queryLayerCommands(env.host);
        expect(initialCommands.root).not.toBeNull();
        expect(initialCommands.pair).not.toBeNull();
        expect(initialCommands.reveal?.getAttribute('aria-expanded')).toBe('true');
        expect(initialCommands.delete?.disabled).toBe(false);
        expect(initialCommands.deselect?.disabled).toBe(false);

        // Start second object of the same tool (mid-draw)
        act(() => {
          env.canvas.dispatchEvent(pointerEvent('pointerdown', 240, 60));
          env.canvas.dispatchEvent(pointerEvent('pointermove', 360, 140));
        });

        // Real selection MUST be empty (no old ID, no draft), yet toolbar stays mounted & expanded
        expect(env.session.getSnapshot().selectedObjectIds).toEqual([]);
        expect(env.session.getSnapshot().selectedObjectId).toBeNull();
        const midDrawCommands = queryLayerCommands(env.host);
        expect(midDrawCommands.root).toBe(initialCommands.root);
        expect(midDrawCommands.pair).toBe(initialCommands.pair);
        expect(midDrawCommands.reveal?.getAttribute('aria-expanded')).toBe('true');
        expectAllLayerCommandsDisabled(env.host);

        // Complete second object
        act(() => {
          env.canvas.dispatchEvent(pointerEvent('pointerup', 360, 140));
        });
        const secondId = env.session.getSnapshot().selectedObjectId;
        expect(secondId).not.toBeNull();
        expect(secondId).not.toBe(firstId);
        expect(env.session.getSnapshot().document.objects).toHaveLength(2);

        // Same DOM nodes, disclosure still expanded, actions bound to second object
        const finalCommands = queryLayerCommands(env.host);
        expect(finalCommands.root).toBe(initialCommands.root);
        expect(finalCommands.pair).toBe(initialCommands.pair);
        expect(finalCommands.reveal?.getAttribute('aria-expanded')).toBe('true');
        expect(finalCommands.delete?.disabled).toBe(false);
        expect(finalCommands.deselect?.disabled).toBe(false);

        // Deleting removes only the newly accepted second object
        act(() => finalCommands.delete?.click());
        expect(env.session.getSnapshot().document.objects.map((o) => o.id)).toEqual([firstId]);
        expect(env.session.getSnapshot().selectedObjectIds).toEqual([]);
        expect(queryLayerCommands(env.host).root).toBeNull();
      } finally {
        env.unmount();
      }
    }
  );

  it('retains layer toolbar across sequential text creation and hides on cancelled/empty text draft', () => {
    const env = mountPageDrawing();
    try {
      act(() => env.session.setActiveTool('text'));

      // Create first text object
      act(() => {
        env.canvas.dispatchEvent(pointerEvent('pointerdown', 50, 50));
        env.canvas.dispatchEvent(pointerEvent('pointerup', 50, 50));
      });
      const firstInput = env.host.querySelector<HTMLTextAreaElement>(
        '[data-ui="content.drawing.text-input"]'
      )!;
      act(() => {
        inputText(firstInput, 'First');
        firstInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });
      const firstId = env.session.getSnapshot().selectedObjectId;
      expect(firstId).not.toBeNull();

      act(() => queryLayerCommands(env.host).reveal?.click());
      const actionsNode = queryLayerCommands(env.host).root;
      expect(actionsNode).not.toBeNull();
      expect(queryLayerCommands(env.host).reveal?.getAttribute('aria-expanded')).toBe('true');

      // Start second text draft
      act(() => {
        env.canvas.dispatchEvent(pointerEvent('pointerdown', 220, 120));
        env.canvas.dispatchEvent(pointerEvent('pointerup', 220, 120));
      });
      expect(env.session.getSnapshot().selectedObjectIds).toEqual([]);
      expect(queryLayerCommands(env.host).root).toBe(actionsNode);
      expect(queryLayerCommands(env.host).reveal?.getAttribute('aria-expanded')).toBe('true');
      expectAllLayerCommandsDisabled(env.host);

      // Commit second text
      const secondInput = env.host.querySelector<HTMLTextAreaElement>(
        '[data-ui="content.drawing.text-input"]'
      )!;
      act(() => {
        inputText(secondInput, 'Second');
        secondInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });
      const secondId = env.session.getSnapshot().selectedObjectId;
      expect(secondId).not.toBeNull();
      expect(secondId).not.toBe(firstId);
      expect(queryLayerCommands(env.host).root).toBe(actionsNode);
      expect(queryLayerCommands(env.host).reveal?.getAttribute('aria-expanded')).toBe('true');
      expect(queryLayerCommands(env.host).delete?.disabled).toBe(false);

      // Start third text draft and cancel with Escape -> toolbar must hide
      act(() => {
        env.canvas.dispatchEvent(pointerEvent('pointerdown', 340, 200));
        env.canvas.dispatchEvent(pointerEvent('pointerup', 340, 200));
      });
      expect(queryLayerCommands(env.host).root).toBe(actionsNode);
      const thirdInput = env.host.querySelector<HTMLTextAreaElement>(
        '[data-ui="content.drawing.text-input"]'
      )!;
      act(() => {
        thirdInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
      expect(env.session.getSnapshot().selectedObjectIds).toEqual([]);
      expect(queryLayerCommands(env.host).root).toBeNull();
    } finally {
      env.unmount();
    }
  });

  it('retains layer toolbar across async simplify creation and hides on compute failure', async () => {
    const png = (width: number, height: number) => ({
      dataUrl: createCanvas(width, height).toDataURL('image/png'),
      width,
      height,
    });
    const renders: {
      resolve: () => void;
      reject: (reason: unknown) => void;
    }[] = [];
    const simplifyDependencies: ContentSimplifyDependencies = {
      acquire: vi.fn(async () => ({
        bounds: { x: 0, y: 0, width: 800, height: 600 },
        ...png(800, 600),
      })),
      decode: vi.fn(async () => undefined),
      send: vi.fn((request) => {
        if (request.operation === 'prepare') {
          return Promise.resolve({
            success: true,
            sessionId: 'simplify-session-1',
            width: 800,
            height: 600,
            version: '1',
          });
        }
        if (request.operation !== 'render') return Promise.resolve({ success: true });
        return new Promise((resolve, reject) => {
          renders.push({
            resolve: () =>
              resolve({
                success: true,
                sessionId: 'simplify-session-1',
                ...png(request.region.width, request.region.height),
                version: '1',
              }),
            reject,
          });
        });
      }),
    };
    const env = mountPageDrawing({ simplifyDependencies });
    try {
      act(() => env.session.setActiveTool('simplify'));
      // Seed first committed & selected simplify object
      act(() => {
        env.session.commitObject({
          id: 'simplify-1',
          kind: 'simplify',
          bounds: { x: 20, y: 20, width: 100, height: 80 },
          settings: env.session.getSnapshot().defaults.simplify,
          result: png(100, 80),
        });
      });
      act(() => queryLayerCommands(env.host).reveal?.click());
      const actionsNode = queryLayerCommands(env.host).root;
      expect(actionsNode).not.toBeNull();

      // Draw second simplify region -> pointerup hands off to async simplify runtime
      act(() => {
        env.canvas.dispatchEvent(pointerEvent('pointerdown', 200, 120));
        env.canvas.dispatchEvent(pointerEvent('pointermove', 340, 220));
        env.canvas.dispatchEvent(pointerEvent('pointerup', 340, 220));
      });
      // Still pending async render: real selection empty, actions mounted & disabled
      expect(env.session.getSnapshot().selectedObjectIds).toEqual([]);
      expect(queryLayerCommands(env.host).root).toBe(actionsNode);
      expect(queryLayerCommands(env.host).reveal?.getAttribute('aria-expanded')).toBe('true');
      expectAllLayerCommandsDisabled(env.host);

      // Resolve async simplify -> binds to new simplify object
      await act(async () => {
        await vi.waitFor(() => expect(renders).toHaveLength(1));
        renders[0]!.resolve();
        await vi.waitFor(() => expect(env.session.getSnapshot().selectedObjectIds).toHaveLength(1));
      });
      expect(env.session.getSnapshot().selectedObjectIds).toHaveLength(1);
      expect(env.session.getSnapshot().selectedObjectId).not.toBe('simplify-1');
      expect(queryLayerCommands(env.host).root).toBe(actionsNode);
      expect(queryLayerCommands(env.host).reveal?.getAttribute('aria-expanded')).toBe('true');
      expect(queryLayerCommands(env.host).delete?.disabled).toBe(false);

      // Start third simplify region and fail compute -> toolbar must hide
      act(() => {
        env.canvas.dispatchEvent(pointerEvent('pointerdown', 400, 120));
        env.canvas.dispatchEvent(pointerEvent('pointermove', 520, 220));
        env.canvas.dispatchEvent(pointerEvent('pointerup', 520, 220));
      });
      expect(queryLayerCommands(env.host).root).toBe(actionsNode);
      await act(async () => {
        await vi.waitFor(() => expect(renders).toHaveLength(2));
        renders[1]!.reject(new Error('compute failed'));
        await vi.waitFor(() => expect(env.controller.simplify?.getPending()).toEqual([]));
      });
      expect(env.session.getSnapshot().selectedObjectIds).toEqual([]);
      expect(queryLayerCommands(env.host).root).toBeNull();
    } finally {
      env.unmount();
    }
  });

  it.each(['pencil', 'marker'] as const)(
    'hides retained actions after %s freehand commit because freehand does not auto-select',
    (tool) => {
      const env = mountPageDrawing();
      try {
        act(() => env.session.setActiveTool(tool));
        act(() => {
          env.session.commitObject(
            tool === 'pencil'
              ? {
                  id: 'stroke-1',
                  kind: 'pencil',
                  color: '#ef4444',
                  width: 4,
                  samples: [
                    { x: 10, y: 10, t: 0 },
                    { x: 40, y: 10, t: 10 },
                  ],
                }
              : {
                  id: 'stroke-1',
                  kind: 'marker',
                  color: '#facc15',
                  opacity: 0.5,
                  width: 16,
                  samples: [
                    { x: 10, y: 10, t: 0 },
                    { x: 40, y: 10, t: 10 },
                  ],
                },
            { select: true }
          );
        });
        const actionsNode = queryLayerCommands(env.host).root;
        expect(actionsNode).not.toBeNull();

        act(() => {
          env.canvas.dispatchEvent(pointerEvent('pointerdown', 100, 100));
          env.canvas.dispatchEvent(pointerEvent('pointermove', 180, 120));
        });
        expect(env.session.getSnapshot().selectedObjectIds).toEqual([]);
        expect(queryLayerCommands(env.host).root).toBe(actionsNode);
        expect(queryLayerCommands(env.host).delete?.disabled).toBe(true);

        act(() => {
          env.canvas.dispatchEvent(pointerEvent('pointerup', 180, 120));
        });
        expect(env.session.getSnapshot().document.objects).toHaveLength(2);
        expect(env.session.getSnapshot().selectedObjectIds).toEqual([]);
        expect(queryLayerCommands(env.host).root).toBeNull();
      } finally {
        env.unmount();
      }
    }
  );

  it('hides toolbar on too-small draft, pointer cancel, undo replay, explicit deselect, and tool switch', () => {
    const env = mountPageDrawing();
    try {
      const seedShape = () => {
        act(() => {
          env.session.setActiveTool('shape');
          env.canvas.dispatchEvent(pointerEvent('pointerdown', 40, 40));
          env.canvas.dispatchEvent(pointerEvent('pointermove', 140, 120));
          env.canvas.dispatchEvent(pointerEvent('pointerup', 140, 120));
        });
        act(() => queryLayerCommands(env.host).reveal?.click());
        expect(queryLayerCommands(env.host).reveal?.getAttribute('aria-expanded')).toBe('true');
      };

      // 1. Too-small draft hides toolbar and resets disclosure
      seedShape();
      act(() => {
        env.canvas.dispatchEvent(pointerEvent('pointerdown', 220, 220));
        env.canvas.dispatchEvent(pointerEvent('pointerup', 221, 221));
      });
      expect(env.session.getSnapshot().selectedObjectIds).toEqual([]);
      expect(queryLayerCommands(env.host).root).toBeNull();

      // 2. Pointer cancel hides toolbar
      seedShape();
      act(() => {
        env.canvas.dispatchEvent(pointerEvent('pointerdown', 240, 220));
        env.canvas.dispatchEvent(pointerEvent('pointermove', 320, 280));
        env.canvas.dispatchEvent(pointerEvent('pointercancel', 320, 280));
      });
      expect(queryLayerCommands(env.host).root).toBeNull();

      // 3. Tool switch during creation hides toolbar
      seedShape();
      act(() => {
        env.canvas.dispatchEvent(pointerEvent('pointerdown', 260, 220));
        env.canvas.dispatchEvent(pointerEvent('pointermove', 340, 280));
      });
      expect(queryLayerCommands(env.host).root).not.toBeNull();
      act(() => env.session.setActiveTool('arrow' as DrawingTool));
      expect(queryLayerCommands(env.host).root).toBeNull();

      // 4. Undo replay during creation hides toolbar
      seedShape();
      const lastCommit = env.commits.at(-1)!;
      act(() => {
        env.canvas.dispatchEvent(pointerEvent('pointerdown', 280, 220));
        env.canvas.dispatchEvent(pointerEvent('pointermove', 360, 280));
      });
      expect(queryLayerCommands(env.host).root).not.toBeNull();
      act(() => {
        lastCommit.replay(lastCommit.before);
      });
      expect(queryLayerCommands(env.host).root).toBeNull();

      // 5. Explicit selection reset hides toolbar
      seedShape();
      act(() => env.session.select(null));
      expect(queryLayerCommands(env.host).root).toBeNull();
    } finally {
      env.unmount();
    }
  });

  it('does not create fake selection or retain actions in recording mode (autoSelectCreatedObjects: false)', () => {
    const env = mountPageDrawing({ autoSelectCreatedObjects: false });
    try {
      act(() => env.session.setActiveTool('shape'));
      act(() => {
        env.canvas.dispatchEvent(pointerEvent('pointerdown', 40, 40));
        env.canvas.dispatchEvent(pointerEvent('pointermove', 160, 120));
        env.canvas.dispatchEvent(pointerEvent('pointerup', 160, 120));
      });
      expect(env.session.getSnapshot().document.objects).toHaveLength(1);
      expect(env.session.getSnapshot().selectedObjectIds).toEqual([]);
      expect(queryLayerCommands(env.host).root).toBeNull();

      act(() => {
        env.canvas.dispatchEvent(pointerEvent('pointerdown', 220, 40));
        env.canvas.dispatchEvent(pointerEvent('pointermove', 340, 120));
      });
      expect(env.session.getSnapshot().selectedObjectIds).toEqual([]);
      expect(queryLayerCommands(env.host).root).toBeNull();
      act(() => {
        env.canvas.dispatchEvent(pointerEvent('pointerup', 340, 120));
      });
      expect(env.session.getSnapshot().document.objects).toHaveLength(2);
      expect(env.session.getSnapshot().selectedObjectIds).toEqual([]);
      expect(queryLayerCommands(env.host).root).toBeNull();
    } finally {
      env.unmount();
    }
  });
});
