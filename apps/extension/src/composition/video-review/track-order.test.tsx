// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { REVIEW_TRACK_ORDER, useReviewTrackOrder } from './track-order';

let layout: ReturnType<typeof useReviewTrackOrder>;
let root: Root;
let host: HTMLDivElement;
function Harness({ active = true }: { active?: boolean }) {
  const order = useReviewTrackOrder(active);
  layout = order;
  return (
    <section data-ui="gallery.videoReview.dialog">
      <div data-ui="gallery.videoReview.trackListViewport">
        {order.order.map((track) => (
          <div key={track} data-review-header-track={track}>
            <button type="button" {...order.interaction(track)}>
              {track}
            </button>
            <button
              type="button"
              data-pin={track}
              aria-pressed={order.pinned.has(track)}
              onClick={() => order.togglePin(track)}
            />
          </div>
        ))}
      </div>
    </section>
  );
}
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement
  ) {
    const nodes = [...this.parentElement!.children];
    return { y: nodes.indexOf(this) * 32, height: 32 } as DOMRect;
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<Harness />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const order = () =>
  [...host.querySelectorAll('[data-review-header-track]')].map((node) =>
    node.getAttribute('data-review-header-track')
  );
function pointer(node: Element, type: string, y: number) {
  const event = new MouseEvent(type, { bubbles: true, button: 0, clientY: y });
  Object.defineProperty(event, 'pointerId', { value: 1 });
  node.dispatchEvent(event);
}
it('moves only the view order with keyboard while retaining each mounted row', async () => {
  expect(order()).toEqual(REVIEW_TRACK_ORDER);
  const node = host.querySelector<HTMLButtonElement>('[data-review-header-track="music"] button')!;
  await act(async () =>
    node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }))
  );
  expect(order().slice(0, 2)).toEqual(['source', 'music']);
  expect(host.querySelector('[data-review-header-track="music"] button')).toBe(node);
  await act(async () =>
    node.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
  );
  expect(order().slice(0, 3)).toEqual(['source', 'zoom', 'music']);
});
it('moves tracks to the group boundary on pin and unpin', async () => {
  const pin = (track: string) => host.querySelector<HTMLButtonElement>(`[data-pin="${track}"]`)!;
  expect(pin('source').getAttribute('aria-pressed')).toBe('true');
  expect(pin('music').getAttribute('aria-pressed')).toBe('false');
  await act(async () => pin('music').click());
  expect(order().slice(0, 3)).toEqual(['source', 'music', 'zoom']);
  await act(async () => pin('source').click());
  expect(order().slice(0, 3)).toEqual(['music', 'source', 'zoom']);
  await act(async () => pin('music').click());
  expect(order().slice(0, 3)).toEqual(['music', 'source', 'zoom']);
});

it('keeps the target when the pointer hovers near a boundary between unequal rows', async () => {
  const height = (node: Element) =>
    node.getAttribute('data-review-header-track') === 'zoom'
      ? 24
      : node.getAttribute('data-review-header-track') === 'annotationEffects'
        ? 56
        : 32;
  vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (
    this: HTMLElement
  ) {
    const siblings = [...(this.parentElement?.children ?? [])];
    const y = siblings.slice(0, siblings.indexOf(this)).reduce((top, row) => top + height(row), 0);
    return new DOMRect(0, y, 120, height(this));
  });
  const handle = host.querySelector<HTMLButtonElement>('[data-review-header-track="zoom"] button')!;
  await act(async () => pointer(handle, 'pointerdown', 44));
  await act(async () => pointer(handle, 'pointermove', 68));
  expect(order().slice(0, 3)).toEqual(['source', 'annotationEffects', 'zoom']);
  await act(async () => pointer(handle, 'pointermove', 63));
  expect(order().slice(0, 3)).toEqual(['source', 'annotationEffects', 'zoom']);
  await act(async () => pointer(handle, 'pointermove', 55));
  expect(order().slice(0, 3)).toEqual(['source', 'zoom', 'annotationEffects']);
  await act(async () => pointer(handle, 'pointerup', 55));
});

it('reorders with pointer and keyboard without crossing the pin boundary', async () => {
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[data-pin="annotationEffects"]')!.click()
  );
  const handle = (track: string) =>
    host.querySelector<HTMLButtonElement>(`[data-review-header-track="${track}"] button`)!;
  const press = (track: string, key: string) =>
    act(async () =>
      handle(track).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
    );
  await act(async () => pointer(handle('annotationEffects'), 'pointerdown', 48));
  await act(async () => pointer(handle('annotationEffects'), 'pointermove', 80));
  expect(order().slice(0, 3)).toEqual(['source', 'annotationEffects', 'zoom']);
  await act(async () => pointer(handle('annotationEffects'), 'pointermove', 16));
  await act(async () => pointer(handle('annotationEffects'), 'pointerup', 16));
  expect(order().slice(0, 3)).toEqual(['annotationEffects', 'source', 'zoom']);
  await press('source', 'End');
  await press('zoom', 'ArrowUp');
  expect(order().slice(0, 3)).toEqual(['annotationEffects', 'source', 'zoom']);
  await press('source', 'Home');
  expect(order().slice(0, 3)).toEqual(['source', 'annotationEffects', 'zoom']);
  await act(async () => pointer(handle('zoom'), 'pointerdown', 80));
  await act(async () => pointer(handle('zoom'), 'pointermove', 16));
  await act(async () => pointer(handle('zoom'), 'pointerup', 16));
  expect(order().slice(0, 3)).toEqual(['source', 'annotationEffects', 'zoom']);
});
it.each(['Escape', 'blur', 'pointercancel', 'lostpointercapture'])(
  'previews pointer order and restores it on %s',
  async (cancel) => {
    const node = host.querySelector<HTMLButtonElement>('[data-review-header-track="zoom"] button')!;
    await act(async () => pointer(node, 'pointerdown', 48));
    expect(host.querySelector('.review-track-reordering')).not.toBeNull();
    await act(async () => pointer(node, 'pointermove', 112));
    expect(order().slice(0, 4)).toEqual(['source', 'annotationEffects', 'webcam', 'zoom']);
    await act(async () => {
      if (cancel === 'Escape')
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      else if (cancel === 'blur') window.dispatchEvent(new Event('blur'));
      else pointer(node, cancel, 112);
    });
    expect(order()).toEqual(REVIEW_TRACK_ORDER);
    expect(host.querySelector('.review-track-reordering')).toBeNull();
  }
);
it('retains accepted pointer order after release and ignores later lost capture', async () => {
  const node = host.querySelector<HTMLButtonElement>('[data-review-header-track="zoom"] button')!;
  await act(async () => pointer(node, 'pointerdown', 48));
  await act(async () => pointer(node, 'pointermove', 112));
  await act(async () => pointer(node, 'pointerup', 112));
  await act(async () => pointer(node, 'lostpointercapture', 112));
  expect(order().slice(0, 4)).toEqual(['source', 'annotationEffects', 'webcam', 'zoom']);
});

it('keeps the pointer gesture through a portal DOM move and cancels when settings close', async () => {
  const node = host.querySelector<HTMLButtonElement>('[data-review-header-track="zoom"] button')!;
  await act(async () => pointer(node, 'pointerdown', 48));
  await act(async () => pointer(node, 'pointermove', 112));
  await act(async () => pointer(node, 'lostpointercapture', 112));
  await act(async () => pointer(node, 'pointermove', 48));
  expect(order().slice(0, 2)).toEqual(['source', 'zoom']);
  await act(async () => root.render(<Harness active={false} />));
  expect(order()).toEqual(REVIEW_TRACK_ORDER);
});

it('clears the cursor owner when an active reorder unmounts', async () => {
  const node = host.querySelector<HTMLButtonElement>('[data-review-header-track="source"] button')!;
  await act(async () => pointer(node, 'pointerdown', 48));
  const surface = node.closest('[data-ui="gallery.videoReview.dialog"]')!;
  expect(surface.classList.contains('review-track-reordering')).toBe(true);
  await act(async () => root.render(null));
  expect(surface.classList.contains('review-track-reordering')).toBe(false);
});

it('keeps individual visibility, pinning and filtering independent of the action group', async () => {
  await act(async () => layout.setVisible('keyboard', false));
  await act(async () => layout.togglePin('mouse'));
  await act(async () => layout.toggleActions());
  expect(layout.visible).toEqual([
    'source',
    'mouse',
    'zoom',
    'annotationEffects',
    'webcam',
    'text',
    'originalAudio',
    'voiceover',
    'music',
  ]);
  await act(async () => layout.setVisible('cursorMotion', true));
  expect(layout.visible).toContain('cursorMotion');
  await act(async () => layout.setPinnedOnly(true));
  expect(layout.visible).toEqual(['source', 'mouse']);
  await act(async () => layout.togglePin('mouse'));
  await act(async () => layout.togglePin('source'));
  expect(layout.visible).toEqual([]);
  await act(async () => layout.setPinnedOnly(false));
  expect(layout.visible).not.toContain('mouse');
  await act(async () => layout.toggleActions());
  expect(layout.visible).toContain('mouse');
  expect(layout.visible).not.toContain('keyboard');
  await act(async () => layout.reset());
  expect(layout.visible).toEqual(REVIEW_TRACK_ORDER);
  expect([...layout.pinned]).toEqual(['source']);
});
