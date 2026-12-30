// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Canvas, Rect, FabricImage, getEnv } from 'fabric';
import type { LayerRasterMutationContextController } from './context';
import { createFrameAnnotationProxy } from '../../../frame-annotation/proxy';
import { resolveFrameRasterBounds } from '../../layer-effects/rasterize/frame-raster-bounds';
import { createFrameAnnotationSnapshot } from '../../../../features/highlighter/frame-annotation';
import { DEFAULT_BORDER_PRESET } from '../../../../features/highlighter/style/defaults';
import { projectBorderPresetToAppliedSettings } from '@sniptale/runtime-contracts/highlighter/border-preset';
import {
  createDefaultFrameCallout,
  createDefaultFrameStepBadge,
} from '../../../../features/highlighter/frame-annotation/defaults';
import { rasterizeFrameAnnotations } from '../../../../composition/frame-annotation-raster-client';
vi.mock('../../../../composition/frame-annotation-raster-client', () => ({
  rasterizeFrameAnnotations: vi.fn(),
}));
const control = vi.hoisted(() => ({ gate: null as Promise<void> | null, fail: false }));
vi.mock('../../layer-effects/rasterize/image-object', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('../../layer-effects/rasterize/image-object')>();
  return {
    ...original,
    createRasterizedEditorImage: vi.fn(
      async (options: Parameters<typeof original.createRasterizedEditorImage>[0]) => {
        if (control.gate) await control.gate;
        if (control.fail) throw new Error('controlled conversion failure');
        return original.createRasterizedEditorImage(options);
      }
    ),
  };
});
import { createRasterizedEditorImage } from '../../layer-effects/rasterize/image-object';
import { rasterizeEditorControllerLayer } from './transform';
const canvases: Canvas[] = [];
beforeEach(() =>
  vi.spyOn(FabricImage, 'fromURL').mockImplementation(async () => {
    const bitmap = getEnv().document.createElement('canvas');
    bitmap.width = 20;
    bitmap.height = 10;
    return new FabricImage(bitmap);
  })
);

function fixture() {
  const canvas = new Canvas(undefined, { width: 100, height: 100, renderOnAddRemove: false });
  canvases.push(canvas);
  const lower = new Rect({ left: 0, top: 0, width: 4, height: 4 });
  lower.sniptaleId = 'lower';
  const target = new Rect({
    left: 10,
    top: 20,
    width: 20,
    height: 10,
    strokeWidth: 0,
    originX: 'left',
    originY: 'top',
    fill: '#ff0000',
  });
  target.sniptaleId = 'vector';
  target.sniptaleType = 'shape';
  target.sniptaleLabel = 'Custom shape';
  const upper = new Rect({ left: 40, top: 40, width: 4, height: 4 });
  upper.sniptaleId = 'upper';
  canvas.add(lower, target, upper);
  canvas.setActiveObject(target);
  const controller = {
    canvas,
    source: null,
    commitHistory: vi.fn(),
    syncRuntimeState: vi.fn(),
    prepareObject: vi.fn(),
    sendFrameObjectsToBack: vi.fn(),
    setSource: vi.fn(),
    createLayerMutationToken: vi.fn(() => 1),
    isLayerMutationTokenCurrent: vi.fn(() => true),
  } satisfies LayerRasterMutationContextController;
  return { controller, canvas, target, lower, upper };
}
function hold() {
  let resolve!: () => void;
  control.gate = new Promise((done) => {
    resolve = done;
  });
  return resolve;
}
afterEach(async () => {
  control.gate = null;
  control.fail = false;
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await Promise.all(canvases.splice(0).map((canvas) => canvas.dispose()));
});
it('refuses standalone Blur and recognizes an already-raster Blur tool result', async () => {
  const { controller, canvas, target } = fixture();
  target.sniptaleType = 'blur';
  expect(await rasterizeEditorControllerLayer(controller, 'vector')).toBe(false);
  expect(canvas.getActiveObject()).toBe(target);
  expect(createRasterizedEditorImage).not.toHaveBeenCalled();

  const bitmap = getEnv().document.createElement('canvas');
  const cleanup = new FabricImage(bitmap);
  cleanup.sniptaleType = 'blur';
  cleanup.sniptaleId = 'cleanup';
  canvas.add(cleanup);
  canvas.setActiveObject(cleanup);
  expect(await rasterizeEditorControllerLayer(controller, 'cleanup')).toBe(true);
  expect(canvas.getActiveObject()).toBe(cleanup);
  expect(createRasterizedEditorImage).not.toHaveBeenCalled();
});
it('preserves a blurred frame extending past the document edge in the converted raster', async () => {
  const { controller, canvas } = fixture();
  const frame = createFrameAnnotationProxy({
    frame: {
      id: 'blur-frame',
      x: -8,
      y: 20,
      width: 20,
      height: 10,
      effectMode: 'blur',
      blurSettings: { amount: 8, blurType: 'gaussian', showBorder: true },
      borderSettings: projectBorderPresetToAppliedSettings(DEFAULT_BORDER_PRESET),
    },
    ordering: 1,
    label: 'Blur frame',
  });
  const painted = getEnv().document.createElement('canvas');
  painted.width = 148;
  painted.height = 138;
  painted.getContext('2d')!.strokeRect(64.5, 64.5, 19, 9);
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => Object.assign(painted, { close: vi.fn() }))
  );
  vi.mocked(rasterizeFrameAnnotations).mockResolvedValueOnce({
    blob: new Blob([], { type: 'image/png' }),
    metadata: { downscaled: false, outputWidth: 148, outputHeight: 138, outputScale: 1 },
  });
  canvas.add(frame);
  canvas.setActiveObject(frame);
  frame.set({ visible: false });
  expect(await rasterizeEditorControllerLayer(controller, 'blur-frame')).toBe(false);
  expect(rasterizeFrameAnnotations).not.toHaveBeenCalled();
  frame.set({ visible: true });
  expect(await rasterizeEditorControllerLayer(controller, 'blur-frame')).toBe(true);
  expect(rasterizeFrameAnnotations).toHaveBeenCalledWith(
    expect.objectContaining({
      input: expect.objectContaining({
        baseImage: expect.any(Blob),
        snapshots: [
          expect.objectContaining({ id: 'blur-frame', effectMode: 'border', x: 64, y: 64 }),
        ],
      }),
    })
  );
  expect(canvas.getActiveObject()).toMatchObject({
    sniptaleType: 'image',
    sniptaleId: 'blur-frame',
    sniptaleLabel: 'Blur frame',
    left: -8,
    top: 20,
    width: 20,
    height: 10,
  });
  expect(controller.commitHistory).toHaveBeenCalledOnce();
});

it('extends the render envelope to an enabled callout outside the document', () => {
  const { canvas } = fixture();
  const frame = createFrameAnnotationSnapshot(
    {
      id: 'frame',
      x: 10,
      y: 20,
      width: 20,
      height: 10,
      callout: { ...createDefaultFrameCallout(), enabled: true },
    },
    1
  );
  const rect = getEnv().window.DOMRect;
  vi.spyOn(canvas.upperCanvasEl, 'getBoundingClientRect').mockReturnValue(
    new rect(50, 50, 200, 200)
  );
  expect(resolveFrameRasterBounds(canvas, frame)).toBeNull();
  const callout = getEnv().document.createElement('div');
  callout.className = 'sniptale-callout';
  callout.setAttribute('data-frame-id', 'frame:callout:0');
  vi.spyOn(callout, 'getBoundingClientRect').mockReturnValue(new rect(270, 110, 40, 30));
  getEnv().document.body.appendChild(callout);
  try {
    const plainBounds = { left: -54, top: -44, width: 248, height: 153 };
    const probe = getEnv().document.createElement('div');
    probe.style.outlineWidth = '120px';
    probe.style.outlineStyle = 'none';
    probe.style.outlineOffset = '60px';
    callout.appendChild(probe);
    expect(resolveFrameRasterBounds(canvas, frame)).toEqual(plainBounds);
    probe.remove();
    expect(resolveFrameRasterBounds(canvas, frame)).toEqual(plainBounds);
    probe.style.outlineStyle = 'solid';
    probe.style.outlineWidth = '0px';
    callout.appendChild(probe);
    expect(resolveFrameRasterBounds(canvas, frame)).toEqual(plainBounds);
    probe.style.outlineWidth = '120px';
    const outlined = resolveFrameRasterBounds(canvas, frame)!;
    expect(outlined.left + outlined.width).toBe(374);
    probe.style.outlineWidth = '300px';
    probe.style.outlineOffset = '0px';
    const stack = getEnv().document.createElement('div');
    stack.style.filter = 'drop-shadow(150px 0px #f00)';
    const contour = getEnv().document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    contour.setAttribute('data-ui', 'content.callout.surface-contour');
    vi.spyOn(contour, 'getBoundingClientRect').mockReturnValue(new rect(270, 110, 440, 120));
    stack.appendChild(contour);
    callout.appendChild(stack);
    const composed = resolveFrameRasterBounds(canvas, frame)!;
    expect(composed.left + composed.width).toBe(994);
    stack.remove();
    probe.remove();
    const shadow = getEnv().document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    shadow.setAttribute('data-ui', 'content.callout.surface-elevation');
    vi.spyOn(shadow, 'getBoundingClientRect').mockReturnValue(new rect(270, 110, 200, 30));
    callout.appendChild(shadow);
    expect(resolveFrameRasterBounds(canvas, frame)).toMatchObject({ width: 428 });
    const effects = getEnv().document.createElement('div');
    effects.style.filter = 'drop-shadow(200px 0px 0px #f00)';
    effects.appendChild(shadow);
    callout.appendChild(effects);
    expect(resolveFrameRasterBounds(canvas, frame)).toMatchObject({ width: 1228 });
  } finally {
    callout.remove();
  }
});

it('includes a frame shadow offset beyond ordinary stroke padding', () => {
  const { canvas } = fixture();
  const frame = createFrameAnnotationSnapshot(
    {
      id: 'frame',
      x: 10,
      y: 20,
      width: 20,
      height: 10,
      borderSettings: {
        ...projectBorderPresetToAppliedSettings(DEFAULT_BORDER_PRESET),
        inheritCustomCss: true,
        customCss: 'box-shadow: 100px 0 0 #f00;',
      },
    },
    1
  );
  const rect = getEnv().window.DOMRect;
  vi.spyOn(canvas.upperCanvasEl, 'getBoundingClientRect').mockReturnValue(new rect(0, 0, 100, 100));
  expect(resolveFrameRasterBounds(canvas, frame)).toBeNull();
  const decoration = getEnv().document.createElement('div');
  decoration.className = 'sniptale-interactive-frame-fill';
  decoration.setAttribute('data-frame-id', 'frame');
  decoration.style.boxShadow = '100px 0 0 #f00, inset 0 1px 3px #000';
  vi.spyOn(decoration, 'getBoundingClientRect').mockReturnValue(new rect(10, 20, 20, 10));
  getEnv().document.body.appendChild(decoration);
  try {
    expect(resolveFrameRasterBounds(canvas, frame)).toMatchObject({ left: -154, width: 348 });
    decoration.style.filter = 'blur(20px)';
    expect(resolveFrameRasterBounds(canvas, frame)).toMatchObject({ left: -194, width: 428 });
  } finally {
    decoration.remove();
  }
});

it('includes the authored text shadow of an attached badge glyph', () => {
  const { canvas } = fixture();
  const frame = createFrameAnnotationSnapshot(
    {
      id: 'frame',
      x: 10,
      y: 20,
      width: 20,
      height: 10,
      stepBadge: { ...createDefaultFrameStepBadge(), enabled: true },
    },
    1
  );
  const { document, window } = getEnv();
  const rect = window.DOMRect;
  vi.spyOn(canvas.upperCanvasEl, 'getBoundingClientRect').mockReturnValue(new rect(0, 0, 100, 100));
  const badgeLayer = document.createElement('div');
  badgeLayer.className = 'sniptale-step-badge-layer';
  badgeLayer.setAttribute('data-frame-id', 'frame');
  const glyph = document.createElement('span');
  glyph.style.textShadow = '150px 0 0 #f00';
  vi.spyOn(glyph, 'getBoundingClientRect').mockReturnValue(new rect(27, 16, 8, 8));
  badgeLayer.appendChild(glyph);
  document.body.appendChild(badgeLayer);
  try {
    expect(resolveFrameRasterBounds(canvas, frame)).toMatchObject({ left: -187, width: 436 });
  } finally {
    badgeLayer.remove();
  }
});

it('discards a pending frame raster if the frame revision changes', async () => {
  const { controller, canvas } = fixture();
  const frame = createFrameAnnotationProxy({
    frame: { id: 'frame', x: 10, y: 20, width: 20, height: 10 },
    ordering: 1,
    label: 'Frame',
  });
  let release!: (value: Awaited<ReturnType<typeof rasterizeFrameAnnotations>>) => void;
  vi.mocked(rasterizeFrameAnnotations).mockReturnValueOnce(
    new Promise((resolve) => {
      release = resolve;
    })
  );
  canvas.add(frame);
  canvas.setActiveObject(frame);
  const pending = rasterizeEditorControllerLayer(controller, 'frame');
  await vi.waitFor(() => expect(rasterizeFrameAnnotations).toHaveBeenCalledOnce());
  frame.sniptaleFrameAnnotationRevision = 2;
  release({
    blob: new Blob([], { type: 'image/png' }),
    metadata: { downscaled: false, outputWidth: 100, outputHeight: 100, outputScale: 1 },
  });
  expect(await pending).toBe(false);
  expect(canvas.getActiveObject()).toBe(frame);
  expect(createRasterizedEditorImage).not.toHaveBeenCalled();
  expect(controller.commitHistory).not.toHaveBeenCalled();
});
it.each([false, true])(
  'retains a blur-only highlighter when showBorder is %s',
  async (showBorder) => {
    const { controller, canvas } = fixture();
    const frame = createFrameAnnotationProxy({
      frame: {
        id: 'blur-only',
        x: 10,
        y: 20,
        width: 20,
        height: 10,
        effectMode: 'blur',
        blurSettings: { amount: 8, blurType: 'gaussian', showBorder },
        ...(!showBorder
          ? { borderSettings: projectBorderPresetToAppliedSettings(DEFAULT_BORDER_PRESET) }
          : {}),
      },
      ordering: 1,
      label: 'Blur only',
    });
    const painted = getEnv().document.createElement('canvas');
    painted.width = painted.height = 100;
    const close = vi.fn();
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => Object.assign(painted, { close }))
    );
    vi.mocked(rasterizeFrameAnnotations).mockResolvedValueOnce({
      blob: new Blob([], { type: 'image/png' }),
      metadata: { downscaled: false, outputWidth: 100, outputHeight: 100, outputScale: 1 },
    });
    canvas.add(frame);
    canvas.setActiveObject(frame);
    expect(await rasterizeEditorControllerLayer(controller, 'blur-only')).toBe(false);
    const staged = vi.mocked(rasterizeFrameAnnotations).mock.calls[0]?.[0].input.snapshots[0];
    if (showBorder) {
      expect(staged?.borderSettings).toBeUndefined();
    } else {
      expect(staged).toMatchObject({
        effectMode: 'focus',
        focusSettings: { opacity: 0, blurAmount: 0, showBorder: false },
        borderSettings: { effects: { capture: { hideFrame: true } } },
      });
    }
    expect(canvas.getActiveObject()).toBe(frame);
    expect(createRasterizedEditorImage).not.toHaveBeenCalled();
    expect(controller.commitHistory).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
  }
);
it('rasterizes a vector preserving identity, name, index and bounds in one history step', async () => {
  const { controller, canvas, target, lower, upper } = fixture();
  expect(await rasterizeEditorControllerLayer(controller, 'vector')).toBe(true);
  const replacement = canvas.getObjects()[1];
  expect(replacement).toBeInstanceOf(FabricImage);
  expect(replacement).toMatchObject({
    sniptaleId: 'vector',
    sniptaleLabel: 'Custom shape',
    sniptaleType: 'image',
    left: 10,
    top: 20,
    width: 20,
    height: 10,
  });
  expect(canvas.getObjects()).toEqual([lower, replacement, upper]);
  expect(canvas.getObjects()).not.toContain(target);
  expect(canvas.getActiveObject()).toBe(replacement);
  expect(controller.commitHistory).toHaveBeenCalledOnce();
});
it.each(['selection', 'name', 'geometry', 'order', 'lock', 'removed', 'token'] as const)(
  'refuses a stale vector conversion after %s changes without replacing accepted work',
  async (change) => {
    const { controller, canvas, target, upper } = fixture();
    const release = hold();
    const pending = rasterizeEditorControllerLayer(controller, 'vector');
    await vi.waitFor(() => expect(createRasterizedEditorImage).toHaveBeenCalledOnce());
    if (change === 'selection') canvas.setActiveObject(upper);
    if (change === 'name') target.sniptaleLabel = 'New name';
    if (change === 'geometry') target.set({ left: 35 });
    if (change === 'order') canvas.moveObjectTo(target, 2);
    if (change === 'lock') target.sniptaleLocked = true;
    if (change === 'removed') canvas.remove(target);
    if (change === 'token') controller.isLayerMutationTokenCurrent.mockReturnValue(false);
    release();
    expect(await pending).toBe(false);
    expect(canvas.getObjects().some((object) => object instanceof FabricImage)).toBe(false);
    expect(controller.commitHistory).not.toHaveBeenCalled();
    if (change !== 'removed') expect(canvas.getObjects()).toContain(target);
  }
);
it('preserves the vector on an image creation failure', async () => {
  const { controller, canvas, target } = fixture();
  control.fail = true;
  await expect(rasterizeEditorControllerLayer(controller, 'vector')).rejects.toThrow(
    'controlled conversion failure'
  );
  expect(canvas.getObjects()).toContain(target);
  expect(canvas.getActiveObject()).toBe(target);
  expect(controller.commitHistory).not.toHaveBeenCalled();
});
it('does not convert an unselected or locked vector', async () => {
  const { controller, canvas, target } = fixture();
  canvas.discardActiveObject();
  expect(await rasterizeEditorControllerLayer(controller, 'vector')).toBe(false);
  canvas.setActiveObject(target);
  target.sniptaleLocked = true;
  expect(await rasterizeEditorControllerLayer(controller, 'vector')).toBe(false);
  expect(createRasterizedEditorImage).not.toHaveBeenCalled();
});
