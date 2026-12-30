// @vitest-environment jsdom
import {
  loadScenarioCatalogFixture,
  prepareScenarioTranslations,
} from './test-support/translations.test-support';
vi.mock('../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadScenarioCatalogFixture>[0]) =>
    loadScenarioCatalogFixture(locale),
}));
beforeAll(prepareScenarioTranslations);

import { GuideImageSurfaceTools } from './image-surface-tools';
import { GuideLayoutAssistance } from './layout-assistance';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createGuideImageBlock } from '../../features/scenario/project/public';
import { createTranslator } from '../../platform/i18n';
import { GuideImageSurface } from './image-surface';
const decoded = vi.hoisted(() => ({
  value: { width: 800, height: 600 } as { width: number; height: number } | null,
}));
vi.mock('./image-dimensions', () => ({ useImageDimensions: () => decoded.value }));
const block = createGuideImageBlock({
  id: 'image',
  assetId: 'asset',
  editDocumentId: 'annotations',
  width: 800,
  height: 600,
  source: { kind: 'import', filename: 'image.png' },
});
let host: HTMLDivElement;
let root: Root;
const change = vi.fn();
const originalSet = HTMLElement.prototype.setPointerCapture;
const originalHas = HTMLElement.prototype.hasPointerCapture;
const originalRelease = HTMLElement.prototype.releasePointerCapture;
beforeEach(() => {
  vi.clearAllMocks();
  decoded.value = { width: 800, height: 600 };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  HTMLElement.prototype.setPointerCapture = vi.fn();
  HTMLElement.prototype.hasPointerCapture = vi.fn(() => true);
  HTMLElement.prototype.releasePointerCapture = vi.fn();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  HTMLElement.prototype.setPointerCapture = originalSet;
  HTMLElement.prototype.hasPointerCapture = originalHas;
  HTMLElement.prototype.releasePointerCapture = originalRelease;
});
function Harness({ disabled, current }: { disabled: boolean; current: typeof block }) {
  const [editing, setEditing] = useState(false);
  return (
    <GuideImageSurface
      block={current}
      url="blob:image"
      disabled={disabled}
      editing={editing}
      onEditingChange={setEditing}
      onChange={change}
      t={createTranslator('en')}
    />
  );
}
async function render(disabled = false, current = block) {
  await act(async () =>
    root.render(
      <GuideLayoutAssistance>
        <Harness disabled={disabled} current={current} />
      </GuideLayoutAssistance>
    )
  );
}

async function click(name: string) {
  const button = [...host.querySelectorAll('button')].find(
    (node) => (node.getAttribute('aria-label') ?? node.textContent) === name
  );
  if (!button) throw new Error(`Missing ${name}`);
  await act(async () => button.click());
}
function frame() {
  const element = host.querySelector('.guide-image-frame');
  if (!(element instanceof HTMLElement)) throw new Error('Missing frame');
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 300));
  return element;
}
async function pointer(element: Element, type: string, x: number, y: number) {
  const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y });
  Object.defineProperty(event, 'pointerId', { value: 1 });
  await act(async () => element.dispatchEvent(event));
}
it('commits one normalized pan only on pointer release and keeps annotation identity', async () => {
  await render();
  await click('Frame and image');
  await click('Keep image inside frame');
  const element = frame();
  await pointer(element, 'pointerdown', 0, 0);
  await pointer(element, 'pointermove', 40, 30);
  expect(change).not.toHaveBeenCalled();
  expect(host.querySelector('img')?.style.translate).toBe('10% 10%');
  await pointer(element, 'pointerup', 40, 30);
  expect(change).toHaveBeenCalledTimes(1);
  expect(change.mock.calls[0]?.[0]).toMatchObject({
    assetId: 'asset',
    editDocumentId: 'annotations',
    contentTransform: { x: 0.1, y: 0.1 },
  });
  expect(change.mock.calls[0]?.[1]).toBeNull();
});
it('cancels a draft on Escape and restores trigger focus without undo work', async () => {
  await render();
  await click('Frame and image');
  await click('Keep image inside frame');
  const element = frame();
  await pointer(element, 'pointerdown', 0, 0);
  await pointer(element, 'pointermove', 40, 30);
  await act(async () =>
    element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  );
  expect(change).not.toHaveBeenCalled();
  expect(host.querySelector('img')?.style.translate).toBe('0% 0%');
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Frame and image');
});
it('cancels on pointercancel and when saving disables an active gesture', async () => {
  await render();
  await click('Frame and image');
  await click('Keep image inside frame');
  const element = frame();
  await pointer(element, 'pointerdown', 0, 0);
  await pointer(element, 'pointermove', 20, 30);
  await pointer(element, 'pointercancel', 20, 30);
  expect(change).not.toHaveBeenCalled();
  await pointer(element, 'pointerdown', 0, 0);
  await pointer(element, 'pointermove', 20, 30);
  await render(true);
  await pointer(element, 'pointerup', 20, 30);
  expect(change).not.toHaveBeenCalled();
});
it('resizes through the corner and provides arrow key equivalents', async () => {
  await render();
  await click('Frame and image');
  await click('Keep image inside frame');
  frame();
  const resize = host.querySelector('.guide-image-resize');
  if (!resize) throw new Error('Missing handle');
  await pointer(resize, 'pointerdown', 0, 0);
  await pointer(resize, 'pointermove', 40, 30);
  await pointer(resize, 'pointerup', 40, 30);
  expect(change.mock.calls[0]?.[0].frame.width).toBeCloseTo(880);
  await act(async () =>
    resize.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  );
  expect(change.mock.calls[1]?.[0].frame.width).toBe(810);
  await act(async () =>
    frame().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
  );
  expect(change.mock.calls[2]?.[0].contentTransform.x).toBe(-0.02);
});
it('leaves ordinary wheel scrolling alone and batches explicit modifier zoom', async () => {
  await render();
  await click('Frame and image');
  await click('Keep image inside frame');
  const element = frame();
  vi.useFakeTimers();
  const normal = new WheelEvent('wheel', { deltaY: 40, bubbles: true, cancelable: true });
  await act(async () => element.dispatchEvent(normal));
  expect(normal.defaultPrevented).toBe(false);
  const zoom = new WheelEvent('wheel', {
    deltaY: -40,
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  });
  await act(async () => element.dispatchEvent(zoom));
  expect(zoom.defaultPrevented).toBe(true);
  expect(change).not.toHaveBeenCalled();
  await act(async () => vi.advanceTimersByTime(300));
  expect(change).toHaveBeenCalledTimes(1);
  expect(change.mock.calls[0]?.[0].contentTransform.scale).toBeGreaterThan(1);
});
it('keeps pointer preview across equivalent canonical rerenders and preserves concurrent caption edits', async () => {
  await render();
  await click('Frame and image');
  await click('Keep image inside frame');
  const element = frame();
  await pointer(element, 'pointerdown', 0, 0);
  await pointer(element, 'pointermove', 40, 30);
  await render(false, { ...structuredClone(block), caption: 'Latest caption', alt: 'Latest alt' });
  expect(host.querySelector('img')?.style.translate).toBe('10% 10%');
  await pointer(element, 'pointermove', 80, 60);
  await pointer(element, 'pointerup', 80, 60);
  expect(change).toHaveBeenCalledOnce();
  expect(change.mock.calls[0]?.[0]).toMatchObject({
    caption: 'Latest caption',
    alt: 'Latest alt',
    contentTransform: { x: 0.2, y: 0.2 },
  });
});

it('keeps pending wheel zoom across canonical rerenders without reverting newer text', async () => {
  await render();
  await click('Frame and image');
  await click('Keep image inside frame');
  const element = frame();
  vi.useFakeTimers();
  await act(async () =>
    element.dispatchEvent(
      new WheelEvent('wheel', {
        deltaY: -40,
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      })
    )
  );
  const scale = host.querySelector('img')?.style.scale;
  await render(false, { ...structuredClone(block), caption: 'Updated during zoom' });
  expect(host.querySelector('img')?.style.scale).toBe(scale);
  await act(async () => vi.advanceTimersByTime(300));
  expect(change).toHaveBeenCalledOnce();
  expect(change.mock.calls[0]?.[0].caption).toBe('Updated during zoom');
  expect(change.mock.calls[0]?.[0].contentTransform.scale).toBeGreaterThan(1);
});

it('commits pending zoom before an immediate pan without snapping back or a delayed extra commit', async () => {
  await render();
  await click('Frame and image');
  await click('Keep image inside frame');
  const element = frame();
  vi.useFakeTimers();
  await act(async () =>
    element.dispatchEvent(
      new WheelEvent('wheel', {
        deltaY: -40,
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      })
    )
  );
  const zoom = Math.exp(0.08);
  const expected = document.createElement('img').style;
  expected.scale = String(zoom);
  expect(host.querySelector('img')?.style.scale).toBe(expected.scale);
  await pointer(element, 'pointerdown', 0, 0);
  expect(change).toHaveBeenCalledOnce();
  expect(change.mock.calls[0]?.[0].contentTransform.scale).toBe(zoom);
  await render(false, change.mock.calls[0]?.[0]);
  await pointer(element, 'pointermove', 40, 30);
  expect(host.querySelector('img')?.style.scale).toBe(expected.scale);
  expect(host.querySelector('img')?.style.translate).toBe('10% 10%');
  await pointer(element, 'pointerup', 40, 30);
  expect(change).toHaveBeenCalledTimes(2);
  expect(change.mock.calls[1]?.[0].contentTransform.scale).toBe(zoom);
  await act(async () => vi.advanceTimersByTime(300));
  expect(change).toHaveBeenCalledTimes(2);
});
it('cancels active geometry on image replacement and cancels pending wheel on unmount', async () => {
  await render();
  await click('Frame and image');
  await click('Keep image inside frame');
  const element = frame();
  await pointer(element, 'pointerdown', 0, 0);
  await pointer(element, 'pointermove', 40, 30);
  await render(false, { ...block, assetId: 'replacement' });
  await pointer(element, 'pointerup', 40, 30);
  expect(change).not.toHaveBeenCalled();
  vi.useFakeTimers();
  await act(async () =>
    element.dispatchEvent(
      new WheelEvent('wheel', {
        deltaY: -40,
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      })
    )
  );
  await act(async () => root.render(null));
  await act(async () => vi.advanceTimersByTime(300));
  expect(change).not.toHaveBeenCalled();
});
it('does not record a pointer move that returns to its original position', async () => {
  await render();
  await click('Frame and image');
  await click('Keep image inside frame');
  const element = frame();
  await pointer(element, 'pointerdown', 0, 0);
  await pointer(element, 'pointermove', 40, 30);
  await pointer(element, 'pointermove', 0, 0);
  await pointer(element, 'pointerup', 0, 0);
  expect(change).not.toHaveBeenCalled();
});

it('crop magnet prevents blank edges for pan and keyboard while disabling restores free movement', async () => {
  await render();
  await click('Frame and image');
  const element = frame();
  await pointer(element, 'pointerdown', 0, 0);
  await pointer(element, 'pointermove', 400, -300);
  expect(host.querySelector('img')?.style.translate).toBe('0% 0%');
  await pointer(element, 'pointerup', 400, -300);
  expect(change).not.toHaveBeenCalled();
  await click('Keep image inside frame');
  await pointer(element, 'pointerdown', 0, 0);
  await pointer(element, 'pointermove', 400, -300);
  await pointer(element, 'pointerup', 400, -300);
  expect(change.mock.calls[0]?.[0].contentTransform).toEqual({ x: 1, y: -1, scale: 1 });
  await render(false, change.mock.calls[0]?.[0]);
  change.mockClear();
  await click('Keep image inside frame');
  expect(change.mock.calls[0]?.[0].contentTransform).toEqual({ x: 0, y: 0, scale: 1 });
});

it('defaults new images to bounded framing and retains the current image opt-out', async () => {
  await render(false, { ...block, frame: { width: 400, height: 400 } });
  await click('Frame and image');
  const button = host.querySelector<HTMLButtonElement>('[aria-label="Keep image inside frame"]')!;
  expect(button.getAttribute('aria-pressed')).toBe('true');
  await click('Keep image inside frame');
  expect(button.getAttribute('aria-pressed')).toBe('false');
  await render(false, { ...block, id: 'other', assetId: 'other-asset' });
  expect(button.getAttribute('aria-pressed')).toBe('true');
  await render(false, block);
  expect(button.getAttribute('aria-pressed')).toBe('false');
  await click('Keep image inside frame');
  expect(button.getAttribute('aria-pressed')).toBe('true');
});

it('holds image geometry while bounds are enabled and dimensions are loading', async () => {
  await render();
  await click('Frame and image');
  decoded.value = null;
  await render();
  const element = frame();
  await pointer(element, 'pointerdown', 0, 0);
  await pointer(element, 'pointermove', 400, -300);
  await pointer(element, 'pointerup', 400, -300);
  expect(change).not.toHaveBeenCalled();
  expect(host.querySelector('img')?.style.translate).toBe('0% 0%');
});

it('commits a constrained extreme resize with the fit shown in preview', async () => {
  await render();
  await click('Frame and image');
  frame();
  const resize = host.querySelector('.guide-image-resize')!;
  await pointer(resize, 'pointerdown', 0, 0);
  await pointer(resize, 'pointermove', -399.5, 0);
  expect(host.querySelector('img')?.style.objectFit).toBe('cover');
  await pointer(resize, 'pointerup', -399.5, 0);
  expect(change.mock.calls.at(-1)?.[0]).toMatchObject({
    fit: 'cover',
    frame: { width: 1, height: 600 },
  });
});

it('keeps the image toolbar inside the viewport and isolates it from pan and arrow gestures', async () => {
  await render();
  await click('Frame and image');
  const element = frame();
  const toolbar = element.querySelector('.guide-image-tools')!;
  expect(toolbar).not.toBeNull();
  const command = toolbar.querySelector('button')!;
  await pointer(command, 'pointerdown', 5, 5);
  await pointer(element, 'pointermove', 40, 30);
  await pointer(element, 'pointerup', 40, 30);
  await act(async () =>
    command.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  );
  expect(change).not.toHaveBeenCalled();
  expect(HTMLElement.prototype.setPointerCapture).not.toHaveBeenCalled();
  await act(async () =>
    command.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  );
  expect(host.querySelector('.guide-image-surface')?.getAttribute('data-editing')).toBe('false');
  expect(document.activeElement).toBe(host.querySelector('[data-frame-image]'));
});

it('includes a pending wheel draft when Done is clicked before its idle timer', async () => {
  vi.useFakeTimers();
  await render();
  await click('Frame and image');
  await act(async () =>
    frame().dispatchEvent(
      new WheelEvent('wheel', {
        ctrlKey: true,
        deltaY: -100,
        bubbles: true,
        cancelable: true,
      })
    )
  );
  expect(change).not.toHaveBeenCalled();
  await click('Done');
  expect(change).toHaveBeenCalledTimes(1);
  expect(change.mock.calls[0]?.[0].contentTransform.scale).toBeGreaterThan(1);
  await act(async () => vi.advanceTimersByTime(300));
  expect(change).toHaveBeenCalledTimes(1);
});

it.each([undefined, 'start', 'center', 'end'] as const)(
  'renders caption alignment %s without changing the image frame',
  async (captionAlignment) => {
    await render(false, { ...block, caption: 'Caption', captionAlignment });
    expect(host.querySelector('figcaption')?.style.textAlign).toBe(captionAlignment ?? 'center');
    expect(change).not.toHaveBeenCalled();
  }
);

it('locks framing commands while busy and restores bounds and cancel on release', async () => {
  const close = vi.fn();
  const toggleBounds = vi.fn();
  const show = (disabled: boolean) =>
    act(async () =>
      root.render(
        <GuideImageSurfaceTools
          editing
          disabled={disabled}
          url="blob:image"
          t={createTranslator('en')}
          trigger={{ current: null }}
          onEditingChange={vi.fn()}
          bounds
          boundsDisabled={false}
          close={close}
          toggleBounds={toggleBounds}
        />
      )
    );
  await show(true);
  await click('Keep image inside frame');
  await click('Cancel');
  expect(toggleBounds).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  await show(false);
  await click('Keep image inside frame');
  await click('Cancel');
  expect(toggleBounds).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledWith(false);
});
