// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CompactInlineSpoiler } from './compact-spoiler';
import { computeSpoilerRevealScrollTop, findAnnotationScrollOwner } from './spoiler-scroll';

function mockRect(rect: { top: number; height: number; left?: number; width?: number }): DOMRect {
  return {
    bottom: rect.top + rect.height,
    height: rect.height,
    left: rect.left ?? 0,
    right: (rect.left ?? 0) + (rect.width ?? 360),
    toJSON: () => ({}),
    top: rect.top,
    width: rect.width ?? 360,
    x: rect.left ?? 0,
    y: rect.top,
  } as DOMRect;
}

describe('spoiler-scroll', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it('finds only the local annotation scroll owner and never escapes to document body', () => {
    const popover = document.createElement('div');
    popover.className = 'sniptale-content-popover';
    const scrollBody = document.createElement('div');
    scrollBody.className = 'sniptale-popover-scroll-body';
    const details = document.createElement('details');
    scrollBody.appendChild(details);
    popover.appendChild(scrollBody);
    document.body.appendChild(popover);

    Object.defineProperty(scrollBody, 'scrollHeight', { configurable: true, value: 420 });
    Object.defineProperty(scrollBody, 'clientHeight', { configurable: true, value: 260 });
    expect(findAnnotationScrollOwner(details)).toBe(scrollBody);

    Object.defineProperty(scrollBody, 'scrollHeight', { configurable: true, value: 240 });
    expect(findAnnotationScrollOwner(details)).toBeNull();
  });

  it('returns null when spoiler is already fully visible and computes clamped top when clipped', () => {
    expect(
      computeSpoilerRevealScrollTop({
        detailsRect: { bottom: 200, height: 80, top: 120 },
        ownerClientHeight: 260,
        ownerRect: { bottom: 300, height: 260, top: 40 },
        ownerScrollHeight: 500,
        ownerScrollTop: 0,
        projectedDetailsHeight: 80,
        stickyHeaderHeight: 30,
      })
    ).toBeNull();

    // Details starts at y=240 inside owner (top=40 -> topInOwner=200), height=110 -> bottom=310 > 252
    // topInset = 30 + 6 = 36, desiredScrollTop = 0 + (200 - 36) = 164
    expect(
      computeSpoilerRevealScrollTop({
        detailsRect: { bottom: 350, height: 110, top: 240 },
        ownerClientHeight: 260,
        ownerRect: { bottom: 300, height: 260, top: 40 },
        ownerScrollHeight: 500,
        ownerScrollTop: 0,
        projectedDetailsHeight: 110,
        stickyHeaderHeight: 30,
      })
    ).toBe(164);

    // Scales visual coordinates accurately when effectiveScale = 2
    expect(
      computeSpoilerRevealScrollTop({
        detailsRect: { bottom: 680, height: 220, top: 480 },
        ownerClientHeight: 260,
        ownerRect: { bottom: 600, height: 520, top: 80 },
        ownerScrollHeight: 500,
        ownerScrollTop: 0,
        projectedDetailsHeight: 110,
        stickyHeaderHeight: 30,
      })
    ).toBe(164);
  });

  it('scrolls only local scroll owner on open, preserves focus, and respects reduced motion', () => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: true }));
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    });
    const windowScrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    act(() =>
      root.render(
        <div className="sniptale-content-popover">
          <div className="sniptale-popover-scroll-body" data-annotation-scroll-owner="true">
            <CompactInlineSpoiler label="More" summary="0">
              <div>Hidden row</div>
            </CompactInlineSpoiler>
          </div>
        </div>
      )
    );

    const scrollOwner = host.querySelector<HTMLElement>('.sniptale-popover-scroll-body')!;
    const details = host.querySelector<HTMLDetailsElement>('details')!;
    const summary = host.querySelector<HTMLElement>('summary')!;
    const ownerScrollTo = vi.fn();
    scrollOwner.scrollTo = ownerScrollTo;

    Object.defineProperty(scrollOwner, 'scrollHeight', { configurable: true, value: 480 });
    Object.defineProperty(scrollOwner, 'clientHeight', { configurable: true, value: 240 });
    scrollOwner.scrollTop = 0;
    scrollOwner.getBoundingClientRect = () => mockRect({ height: 240, top: 40 });
    details.getBoundingClientRect = () => mockRect({ height: 120, top: 220 });

    summary.tabIndex = 0;
    summary.focus();
    expect(document.activeElement).toBe(summary);

    // Open spoiler -> triggers instant reveal under prefers-reduced-motion: reduce
    act(() => {
      details.open = true;
      details.dispatchEvent(new Event('toggle'));
    });

    expect(ownerScrollTo).toHaveBeenCalledTimes(1);
    expect(ownerScrollTo).toHaveBeenCalledWith({ behavior: 'auto', top: 174 });
    expect(windowScrollTo).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(summary);

    // Close spoiler -> must NOT invoke scrollTo again
    ownerScrollTo.mockClear();
    act(() => {
      details.open = false;
      details.dispatchEvent(new Event('toggle'));
    });
    expect(ownerScrollTo).not.toHaveBeenCalled();

    act(() => root.unmount());
  });

  it('does not scroll on initial mount with defaultOpen={true}', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    });

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    act(() =>
      root.render(
        <div className="sniptale-content-popover">
          <div className="sniptale-popover-scroll-body" data-annotation-scroll-owner="true">
            <CompactInlineSpoiler defaultOpen label="More">
              <div>Row</div>
            </CompactInlineSpoiler>
          </div>
        </div>
      )
    );

    const scrollOwner = host.querySelector<HTMLElement>('.sniptale-popover-scroll-body')!;
    const ownerScrollTo = vi.fn();
    scrollOwner.scrollTo = ownerScrollTo;
    expect(ownerScrollTo).not.toHaveBeenCalled();

    act(() => root.unmount());
  });
});
