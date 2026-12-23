// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClipIntervalStrip, ReviewButton } from './controls';

it('composes caller handlers with command pressure and preserves toolbar caption discovery', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const run = vi.fn();
  const down = vi.fn((event: React.PointerEvent<HTMLButtonElement>) => event.preventDefault());
  try {
    act(() =>
      root.render(
        <ReviewButton label="Undo" toolbarLabel="Undo" chrome onClick={run} onPointerDown={down}>
          <svg />
        </ReviewButton>
      )
    );
    const button = host.querySelector('button')!;
    act(() => button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 })));
    expect(down).toHaveBeenCalledTimes(1);
    expect(button.dataset['pressing']).toBe('true');
    expect(run).not.toHaveBeenCalled();
    expect(
      button.querySelector('.review-command-content [data-review-toolbar-label]')?.textContent
    ).toBe('Undo');
    expect(button.dataset['commandChrome']).toBe('true');
    act(() => window.dispatchEvent(new Event('blur')));
    expect(button.dataset['pressing']).toBeUndefined();
    act(() => button.click());
    expect(run).toHaveBeenCalledTimes(1);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

describe('ClipIntervalStrip', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function attachCapture(target: Element, initiallyCaptured = true) {
    let captured = false;
    const setPointerCapture = vi.fn(() => {
      captured = initiallyCaptured;
    });
    const hasPointerCapture = vi.fn(() => captured);
    const releasePointerCapture = vi.fn(() => {
      captured = false;
    });
    Object.assign(target, { setPointerCapture, hasPointerCapture, releasePointerCapture });
    return {
      setPointerCapture,
      hasPointerCapture,
      releasePointerCapture,
      setCaptured(next: boolean) {
        captured = next;
      },
    };
  }

  function sendPointer(
    target: Element,
    type: string,
    init: { button?: number; clientX?: number; pointerId?: number } = {}
  ) {
    const event = new MouseEvent(type, {
      bubbles: true,
      button: init.button ?? 0,
      clientX: init.clientX ?? 0,
    });
    Object.defineProperty(event, 'pointerId', { value: init.pointerId ?? 1 });
    act(() => {
      target.dispatchEvent(event);
    });
  }

  function setTrackWidth(slider: Element, width: number) {
    Object.defineProperty(slider.parentElement!, 'clientWidth', {
      configurable: true,
      value: width,
    });
  }

  it('drags start to move and end to trim, previews live, and commits once on release', () => {
    const onMove = vi.fn();
    const onTrimEnd = vi.fn();
    act(() =>
      root.render(
        <ClipIntervalStrip
          start={2}
          end={4}
          totalDuration={10}
          maxEnd={8}
          disabled={false}
          onMove={onMove}
          onTrimEnd={onTrimEnd}
        />
      )
    );
    const [startSlider, endSlider] = host.querySelectorAll<HTMLButtonElement>('[role="slider"]');
    expect(startSlider).toBeDefined();
    expect(endSlider).toBeDefined();
    setTrackWidth(startSlider!, 200);
    const startCap = attachCapture(startSlider!);
    const endCap = attachCapture(endSlider!);

    sendPointer(startSlider!, 'pointerdown', { button: 2, clientX: 40 });
    sendPointer(startSlider!, 'pointermove', { clientX: 65 });
    sendPointer(startSlider!, 'pointerup', { clientX: 65 });
    expect(startCap.setPointerCapture).not.toHaveBeenCalled();
    expect(onMove).not.toHaveBeenCalled();

    sendPointer(startSlider!, 'pointerdown', { clientX: 40 });
    sendPointer(startSlider!, 'pointerdown', { clientX: 45 });
    sendPointer(startSlider!, 'pointermove', { clientX: 65 });
    expect(startSlider!.getAttribute('aria-valuenow')).toBe('3.25');
    expect(onMove).not.toHaveBeenCalled();
    sendPointer(startSlider!, 'pointermove', { clientX: 65 });
    sendPointer(endSlider!, 'pointermove', { clientX: 100 });
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    });
    sendPointer(startSlider!, 'pointerup', { clientX: 65 });
    expect(onMove).toHaveBeenCalledExactlyOnceWith(3.25);
    expect(startCap.releasePointerCapture).toHaveBeenCalledTimes(1);
    expect(startSlider!.getAttribute('aria-valuenow')).toBe('2');

    sendPointer(startSlider!, 'pointerdown', { clientX: 40 });
    sendPointer(startSlider!, 'pointerup', { clientX: 40 });
    sendPointer(startSlider!, 'pointerdown', { clientX: 40 });
    sendPointer(startSlider!, 'pointermove', { clientX: 60 });
    sendPointer(startSlider!, 'pointermove', { clientX: 40 });
    sendPointer(startSlider!, 'pointerup', { clientX: 40 });
    expect(onMove).toHaveBeenCalledTimes(1);

    sendPointer(endSlider!, 'pointerdown', { clientX: 80 });
    sendPointer(endSlider!, 'pointermove', { clientX: 200 });
    expect(endSlider!.getAttribute('aria-valuenow')).toBe('8');
    sendPointer(endSlider!, 'pointerup', { clientX: 200 });
    expect(onTrimEnd).toHaveBeenCalledExactlyOnceWith(8);
    expect(endCap.releasePointerCapture).toHaveBeenCalledTimes(1);
  });

  it('trims start, cancels drags on Escape, pointer cancel, lost capture, and unmount', () => {
    const onTrimStart = vi.fn();
    const onTrimEnd = vi.fn();
    act(() =>
      root.render(
        <ClipIntervalStrip
          start={2}
          end={4}
          totalDuration={10}
          minStart={0.5}
          maxEnd={8}
          disabled={false}
          onTrimStart={onTrimStart}
          onTrimEnd={onTrimEnd}
        />
      )
    );
    const [startSlider] = host.querySelectorAll<HTMLButtonElement>('[role="slider"]');
    setTrackWidth(startSlider!, 200);
    const cap = attachCapture(startSlider!);

    sendPointer(startSlider!, 'pointerdown', { clientX: 40 });
    sendPointer(startSlider!, 'pointermove', { clientX: 20 });
    sendPointer(startSlider!, 'pointerup', { clientX: 20 });
    expect(onTrimStart).toHaveBeenCalledExactlyOnceWith(1);
    onTrimStart.mockClear();

    sendPointer(startSlider!, 'pointerdown', { clientX: 40 });
    sendPointer(startSlider!, 'pointermove', { clientX: 0 });
    expect(startSlider!.getAttribute('aria-valuenow')).toBe('0.5');
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(startSlider!.getAttribute('aria-valuenow')).toBe('2');
    sendPointer(startSlider!, 'pointerup', { clientX: 0 });
    expect(onTrimStart).not.toHaveBeenCalled();

    sendPointer(startSlider!, 'pointerdown', { clientX: 40 });
    sendPointer(startSlider!, 'pointermove', { clientX: 20 });
    sendPointer(startSlider!, 'pointercancel', { clientX: 20 });
    expect(startSlider!.getAttribute('aria-valuenow')).toBe('2');
    expect(onTrimStart).not.toHaveBeenCalled();

    sendPointer(startSlider!, 'pointerdown', { clientX: 40 });
    cap.setCaptured(false);
    sendPointer(startSlider!, 'pointermove', { clientX: 20 });
    expect(startSlider!.getAttribute('aria-valuenow')).toBe('2');
    sendPointer(startSlider!, 'lostpointercapture', { clientX: 20 });
    expect(onTrimStart).not.toHaveBeenCalled();

    sendPointer(startSlider!, 'pointerdown', { clientX: 40 });
    sendPointer(startSlider!, 'pointermove', { clientX: 20 });
    act(() => root.render(<div />));
    expect(onTrimStart).not.toHaveBeenCalled();
  });

  it('supports keyboard stepping, bounds, single-edge strips, and disabled non-interactive state', () => {
    const onMove = vi.fn();
    const onTrimEnd = vi.fn();
    act(() =>
      root.render(
        <ClipIntervalStrip
          start={2}
          end={4}
          totalDuration={10}
          minStart={0.5}
          maxEnd={8}
          disabled={false}
          onMove={onMove}
          onTrimEnd={onTrimEnd}
        />
      )
    );
    const [startSlider, endSlider] = host.querySelectorAll<HTMLButtonElement>('[role="slider"]');
    const press = (target: Element, key: string, shiftKey = false) =>
      act(() => {
        target.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true }));
      });

    press(startSlider!, 'ArrowRight');
    expect(onMove).toHaveBeenLastCalledWith(2.01);
    press(startSlider!, 'ArrowRight', true);
    expect(onMove).toHaveBeenLastCalledWith(3);
    press(startSlider!, 'Home');
    expect(onMove).toHaveBeenLastCalledWith(0.5);
    press(endSlider!, 'End');
    expect(onTrimEnd).toHaveBeenLastCalledWith(8);
    press(endSlider!, 'ArrowLeft');
    expect(onTrimEnd).toHaveBeenLastCalledWith(3.99);
    const moveCount = onMove.mock.calls.length;
    press(startSlider!, 'Enter');
    expect(onMove).toHaveBeenCalledTimes(moveCount);

    const onTrimStart = vi.fn();
    act(() =>
      root.render(
        <ClipIntervalStrip
          start={2}
          end={4}
          totalDuration={10}
          maxEnd={8}
          disabled={false}
          onTrimStart={onTrimStart}
        />
      )
    );
    const singleSliders = host.querySelectorAll<HTMLButtonElement>('[role="slider"]');
    expect(singleSliders).toHaveLength(1);
    attachCapture(singleSliders[0]!);
    sendPointer(singleSliders[0]!, 'pointerdown', { clientX: 0 });
    sendPointer(singleSliders[0]!, 'pointermove', { clientX: 1 });
    sendPointer(singleSliders[0]!, 'pointerup', { clientX: 1 });
    expect(onTrimStart).toHaveBeenLastCalledWith(3.99);
    press(singleSliders[0]!, 'ArrowLeft');
    expect(onTrimStart).toHaveBeenLastCalledWith(1.99);

    act(() =>
      root.render(
        <ClipIntervalStrip
          start={2}
          end={4}
          totalDuration={10}
          maxEnd={8}
          disabled={true}
          onMove={onMove}
        />
      )
    );
    expect(host.querySelectorAll('[role="slider"]')).toHaveLength(0);
  });
});
