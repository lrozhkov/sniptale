// @vitest-environment jsdom

import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGlassSelectLayout } from './layout';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

interface RectShape {
  top: number;
  bottom: number;
  left: number;
  width: number;
  height: number;
}

function setMenuOffsetHeight(element: HTMLDivElement, value: number) {
  Object.defineProperty(element, 'offsetHeight', {
    configurable: true,
    value,
  });
}

function stubRect(element: HTMLDivElement, rect: RectShape) {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({
    x: rect.left,
    y: rect.top,
    width: rect.width,
    height: rect.height,
    top: rect.top,
    right: rect.left + rect.width,
    bottom: rect.bottom,
    left: rect.left,
    toJSON: () => ({}),
  } as DOMRect);
}

function LayoutHarness(props: {
  portal: boolean;
  isOpen: boolean;
  placement?: 'auto' | 'top' | 'bottom';
  menuWidth?: number;
}) {
  const containerRef = useRef(document.getElementById('select-root') as HTMLDivElement | null);
  const menuRef = useRef(document.getElementById('menu-root') as HTMLDivElement | null);
  const { menuPosition, portalStyle } = useGlassSelectLayout({
    portal: props.portal,
    isOpen: props.isOpen,
    containerRef,
    menuRef,
    ...(props.placement === undefined ? {} : { placement: props.placement }),
    ...(props.menuWidth === undefined ? {} : { menuWidth: props.menuWidth }),
  });

  return (
    <div
      data-testid="layout-state"
      data-position={menuPosition}
      data-top={String(portalStyle.top ?? '')}
      data-left={String(portalStyle.left ?? '')}
      data-width={String(portalStyle.width ?? '')}
    />
  );
}

function renderHarness(
  props: {
    portal: boolean;
    isOpen: boolean;
    placement?: 'auto' | 'top' | 'bottom';
    menuWidth?: number;
  },
  rect: RectShape,
  height: number
) {
  container = document.createElement('div');
  container.innerHTML = '<div id="select-root"></div><div id="menu-root"></div>';
  document.body.appendChild(container);
  const selectRoot = container.querySelector<HTMLDivElement>('#select-root');
  const menuRoot = container.querySelector<HTMLDivElement>('#menu-root');
  if (!selectRoot || !menuRoot) {
    throw new Error('Layout roots are missing');
  }

  stubRect(selectRoot, rect);
  setMenuOffsetHeight(menuRoot, height);
  const mount = document.createElement('div');
  container.appendChild(mount);
  root = createRoot(mount);

  act(() => {
    root?.render(<LayoutHarness {...props} />);
  });

  return container.querySelector<HTMLElement>('[data-testid="layout-state"]');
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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('useGlassSelectLayout', () => {
  it('keeps bottom placement without portal when there is enough space below', () => {
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });
    const layout = renderHarness(
      { portal: false, isOpen: true },
      { top: 120, bottom: 180, left: 40, width: 240, height: 60 },
      120
    );

    expect(layout?.dataset['position']).toBe('bottom');
    expect(layout?.dataset['top']).toBe('');
    expect(layout?.dataset['left']).toBe('');
  });

  it('switches to top placement and computes portal style when space below is tight', () => {
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 480 });
    const layout = renderHarness(
      { portal: true, isOpen: true },
      { top: 320, bottom: 380, left: 24, width: 260, height: 60 },
      140
    );

    expect(layout?.dataset['position']).toBe('top');
    expect(layout?.dataset['top']).toBe('172');
    expect(layout?.dataset['left']).toBe('24');
  });

  it('keeps an explicitly bottom-anchored portal below the trigger in a cramped viewport', () => {
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 480 });
    const layout = renderHarness(
      { portal: true, isOpen: true, placement: 'bottom' },
      { top: 320, bottom: 380, left: 24, width: 260, height: 60 },
      140
    );

    expect(layout?.dataset['position']).toBe('bottom');
    expect(layout?.dataset['top']).toBe('388');
    expect(layout?.dataset['left']).toBe('24');
  });
});

describe('explicit menu width', () => {
  it.each([
    { left: 2, expected: 8 },
    { left: 950, expected: 632 },
  ])('fits a 360px menu beside a 40px trigger at x=$left', ({ left, expected }) => {
    vi.stubGlobal('innerWidth', 1000);
    vi.stubGlobal('innerHeight', 800);
    const layout = renderHarness(
      { portal: true, isOpen: true, menuWidth: 360 },
      { top: 100, bottom: 124, left, width: 40, height: 24 },
      200
    );
    expect(layout?.dataset['width']).toBe('360');
    expect(layout?.dataset['left']).toBe(String(expected));
    expect(layout?.dataset['top']).toBe('132');
  });

  it('recomputes width and wrapped height when the viewport shrinks', () => {
    vi.stubGlobal('innerWidth', 1000);
    vi.stubGlobal('innerHeight', 800);
    const layout = renderHarness(
      { portal: true, isOpen: true, menuWidth: 360 },
      { top: 500, bottom: 524, left: 600, width: 40, height: 24 },
      200
    );
    expect(layout?.dataset['width']).toBe('360');
    const menu = container!.querySelector<HTMLDivElement>('#menu-root')!;
    setMenuOffsetHeight(menu, 380);
    vi.stubGlobal('innerWidth', 300);
    act(() => window.dispatchEvent(new Event('resize')));
    expect(layout?.dataset['width']).toBe('284');
    expect(layout?.dataset['left']).toBe('8');
    expect(layout?.dataset['position']).toBe('top');
    expect(layout?.dataset['top']).toBe('112');
  });

  it('remeasures an open menu after its content height changes without a window event', () => {
    vi.stubGlobal('innerWidth', 1000);
    vi.stubGlobal('innerHeight', 800);
    let notifyMenuResize: (() => void) | undefined;
    const observe = vi.fn();
    const disconnect = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          notifyMenuResize = callback;
        }
        observe = observe;
        unobserve() {}
        disconnect = disconnect;
      }
    );
    const layout = renderHarness(
      { portal: true, isOpen: true, menuWidth: 360 },
      { top: 500, bottom: 524, left: 100, width: 40, height: 24 },
      200
    );
    const menu = container!.querySelector<HTMLDivElement>('#menu-root')!;
    setMenuOffsetHeight(menu, 350);
    expect(notifyMenuResize).toBeDefined();
    act(() => notifyMenuResize?.());
    expect(layout?.dataset['position']).toBe('top');
    expect(layout?.dataset['top']).toBe('142');
    expect(observe).toHaveBeenCalledWith(menu);
    act(() => root?.render(<LayoutHarness portal isOpen={false} menuWidth={360} />));
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it('preserves trigger width and alignment when no menu width is supplied', () => {
    vi.stubGlobal('innerWidth', 1000);
    vi.stubGlobal('innerHeight', 800);
    const layout = renderHarness(
      { portal: true, isOpen: true },
      { top: 100, bottom: 124, left: 2, width: 40, height: 24 },
      200
    );
    expect(layout?.dataset['width']).toBe('40');
    expect(layout?.dataset['left']).toBe('2');
  });

  it(
    'applies authoritative fixed width before first measurement so an unpositioned block menu ' +
      'does not flash to left=8',
    () => {
      vi.stubGlobal('innerWidth', 1280);
      vi.stubGlobal('innerHeight', 900);
      vi.stubGlobal(
        'ResizeObserver',
        class {
          observe() {}
          unobserve() {}
          disconnect() {}
        }
      );

      container = document.createElement('div');
      container.innerHTML = '<div id="select-root"></div><div id="menu-root"></div>';
      document.body.appendChild(container);
      const selectRoot = container.querySelector<HTMLDivElement>('#select-root')!;
      const menuRoot = container.querySelector<HTMLDivElement>('#menu-root')!;
      stubRect(selectRoot, { top: 500, bottom: 524, left: 112, width: 24, height: 24 });
      vi.spyOn(menuRoot, 'getBoundingClientRect').mockImplementation(() => {
        const constrainedWidth =
          menuRoot.style.position === 'fixed'
            ? Number.parseFloat(menuRoot.style.width)
            : Number.NaN;
        const width =
          Number.isFinite(constrainedWidth) && constrainedWidth > 0 ? constrainedWidth : 1280;
        const height = width < 300 ? 120 : 80;
        return {
          x: 0,
          y: 0,
          top: 0,
          bottom: height,
          left: 0,
          right: width,
          width,
          height,
          toJSON: () => ({}),
        } as DOMRect;
      });

      const mount = document.createElement('div');
      container.appendChild(mount);
      root = createRoot(mount);

      act(() => {
        root?.render(<LayoutHarness portal isOpen={false} menuWidth={268} />);
      });
      act(() => {
        root?.render(<LayoutHarness portal isOpen menuWidth={268} />);
      });

      const layout = container.querySelector<HTMLElement>('[data-testid="layout-state"]');
      expect(menuRoot.style.position).toBe('fixed');
      expect(menuRoot.style.width).toBe('268px');
      expect(layout?.dataset['width']).toBe('268');
      expect(layout?.dataset['left']).toBe('112');
      expect(layout?.dataset['top']).toBe('532');

      act(() => {
        root?.render(<LayoutHarness portal isOpen={false} menuWidth={268} />);
      });
      vi.stubGlobal('innerWidth', 300);
      act(() => {
        root?.render(<LayoutHarness portal isOpen menuWidth={268} />);
      });
      expect(layout?.dataset['width']).toBe('268');
      expect(layout?.dataset['left']).toBe('24');

      vi.stubGlobal('innerWidth', 1280);
      act(() => window.dispatchEvent(new Event('resize')));
      expect(layout?.dataset['width']).toBe('268');
      expect(layout?.dataset['left']).toBe('112');
    }
  );
});

describe('explicit top placement', () => {
  it('anchors above the trigger even when ample space exists below', () => {
    vi.stubGlobal('innerWidth', 1280);
    vi.stubGlobal('innerHeight', 900);
    const layout = renderHarness(
      { portal: true, isOpen: true, placement: 'top' },
      { top: 260, bottom: 300, left: 400, width: 84, height: 40 },
      160
    );

    expect(layout?.dataset['position']).toBe('top');
    expect(layout?.dataset['top']).toBe('92');
    expect(layout?.dataset['left']).toBe('400');
    expect(layout?.dataset['width']).toBe('84');
  });

  it('clamps top and horizontal edges using measured menu dimensions', () => {
    vi.stubGlobal('innerWidth', 1000);
    vi.stubGlobal('innerHeight', 560);
    const layout = renderHarness(
      { portal: true, isOpen: true, placement: 'top' },
      { top: 100, bottom: 140, left: 940, width: 52, height: 40 },
      180
    );

    const menu = container!.querySelector<HTMLDivElement>('#menu-root')!;
    stubRect(menu, { top: 0, bottom: 180, left: 0, width: 120, height: 180 });
    act(() => window.dispatchEvent(new Event('resize')));

    expect(layout?.dataset['position']).toBe('top');
    expect(layout?.dataset['top']).toBe('8');
    expect(layout?.dataset['left']).toBe('872');
    expect(layout?.dataset['width']).toBe('52');
  });

  it('observes and remeasures a top-placed portal menu without explicit menuWidth', () => {
    vi.stubGlobal('innerWidth', 1280);
    vi.stubGlobal('innerHeight', 560);
    let notifyMenuResize: (() => void) | undefined;
    const observe = vi.fn();
    const disconnect = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          notifyMenuResize = callback;
        }
        observe = observe;
        unobserve() {}
        disconnect = disconnect;
      }
    );

    const layout = renderHarness(
      { portal: true, isOpen: true, placement: 'top' },
      { top: 500, bottom: 540, left: 1120, width: 64, height: 40 },
      0
    );

    expect(layout?.dataset['position']).toBe('top');
    expect(layout?.dataset['top']).toBe('292');
    expect(notifyMenuResize).toBeDefined();

    const menu = container!.querySelector<HTMLDivElement>('#menu-root')!;
    stubRect(menu, { top: 0, bottom: 144, left: 0, width: 64, height: 144 });
    act(() => notifyMenuResize?.());

    expect(layout?.dataset['top']).toBe('348');
    expect(observe).toHaveBeenCalledWith(menu);

    act(() => root?.render(<LayoutHarness portal isOpen={false} placement="top" />));
    expect(disconnect).toHaveBeenCalledOnce();
  });
});
