// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ReviewPanelResizeHandle, useReviewPanelLayout } from './panel-layout';

function setup(initialReady = true, withToolbar = false) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const frame = {
    width: 1254,
    height: 536,
    toolbar: 41,
    ruler: 36,
    viewportHeight: 60,
    scrollbar: 0,
  };
  let measure!: () => void;
  const observe = vi.fn();
  const disconnect = vi.fn();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        measure = callback;
      }
      observe = observe;
      disconnect = disconnect;
    }
  );
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => frame.width);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return this.dataset['ui'] === 'gallery.videoReview.timelineViewport'
      ? Math.max(0, frame.viewportHeight - frame.scrollbar)
      : frame.height;
  });
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return this.dataset['ui'] === 'gallery.videoReview.timelineViewport' ? frame.viewportHeight : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement
  ) {
    if (this.dataset['ui'] === 'gallery.videoReview.rulerRow')
      return new DOMRect(0, 0, 500, frame.ruler);
    return new DOMRect(
      0,
      0,
      500,
      this.dataset['ui'] === 'gallery.videoReview.timelineChrome' ? frame.toolbar : 140
    );
  });
  const host = document.createElement('dialog');
  host.tabIndex = -1;
  host.open = true;
  document.body.append(host);
  const root = createRoot(host);
  let generation = 0;
  function Harness({ enabled, ready }: { enabled: boolean; ready: boolean }) {
    const layout = useReviewPanelLayout(enabled, ready);
    if (!ready) return null;
    return (
      <div
        key={generation}
        ref={layout.attachContainer}
        data-container
        style={{
          gridTemplateColumns: `1fr ${layout.inspectorWidth}px`,
          gridTemplateRows: `1fr ${layout.timelineHeight === null ? 'auto' : `${layout.timelineHeight}px`}`,
        }}
      >
        {enabled ? <ReviewPanelResizeHandle resize={layout.inspector} /> : null}
        <div ref={layout.timeline}>
          {withToolbar ? (
            <>
              <div data-ui="gallery.videoReview.timelineChrome" />
              <div data-ui="gallery.videoReview.timelineViewport">
                <div data-ui="gallery.videoReview.rulerRow" />
              </div>
            </>
          ) : null}
          {enabled ? <ReviewPanelResizeHandle resize={layout.timelineResize} /> : null}
        </div>
      </div>
    );
  }
  const render = (enabled = true, ready = true) =>
    act(() => root.render(<Harness enabled={enabled} ready={ready} />));
  render(true, initialReady);
  const handle = (panel: string) =>
    host.querySelector<HTMLDivElement>(`[data-review-panel-resize="${panel}"]`)!;
  const key = (panel: string, value: string) =>
    act(() =>
      handle(panel).dispatchEvent(
        new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true })
      )
    );
  const pointer = (panel: string, type: string, coordinate: number) => {
    const target = handle(panel);
    if (type === 'pointerdown')
      Object.assign(target, {
        setPointerCapture: vi.fn(),
        hasPointerCapture: () => true,
        releasePointerCapture: vi.fn(),
      });
    const event = new MouseEvent(type, {
      clientX: coordinate,
      clientY: coordinate,
      button: 0,
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    act(() => target.dispatchEvent(event));
  };
  return {
    host,
    frame,
    observe,
    handle,
    key,
    pointer,
    render,
    replaceWorkspace() {
      generation++;
      render();
    },
    measure: () => act(() => measure()),
    get container() {
      return host.querySelector<HTMLDivElement>('[data-container]')!;
    },
    cleanup: () => {
      act(() => root.unmount());
      expect(disconnect).toHaveBeenCalled();
      host.remove();
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    },
  };
}

it('keeps End inside the available whole pixels when panel gaps are fractional', () => {
  const fixture = setup();
  try {
    fixture.container.style.columnGap = '8.25px';
    fixture.container.style.rowGap = '8.25px';
    fixture.measure();
    for (const [panel, maximum] of [
      ['inspector', '733'],
      ['timeline', '307'],
    ] as const) {
      fixture.key(panel, 'End');
      expect(fixture.handle(panel).getAttribute('aria-valuemax')).toBe(maximum);
      expect(fixture.handle(panel).getAttribute('aria-valuenow')).toBe(maximum);
    }
  } finally {
    fixture.cleanup();
  }
});

it('keeps a track visible after Home when the scene strip changes the ruler row', () => {
  const fixture = setup(true, true);
  const timeline = fixture.handle('timeline');
  try {
    fixture.frame.toolbar = 80;
    fixture.measure();
    fixture.key('timeline', 'Home');
    expect(timeline.getAttribute('aria-valuenow')).toBe('141');
    expect(fixture.observe).toHaveBeenCalledWith(
      fixture.host.querySelector('[data-ui="gallery.videoReview.rulerRow"]')
    );

    // A 26px scene strip sits above the compact 28px scale.
    fixture.frame.ruler = 54;
    fixture.measure();
    expect(timeline.getAttribute('aria-valuemin')).toBe('159');
    expect(timeline.getAttribute('aria-valuenow')).toBe('159');
    fixture.frame.scrollbar = 14;
    fixture.measure();
    expect(fixture.container.style.gridTemplateRows).toBe('1fr 173px');
    fixture.frame.ruler = 36;
    fixture.measure();
    expect(timeline.getAttribute('aria-valuenow')).toBe('155');
    fixture.frame.scrollbar = 0;
    fixture.measure();
    expect(timeline.getAttribute('aria-valuenow')).toBe('141');
  } finally {
    fixture.cleanup();
  }
});

it('raises the effective timeline minimum for wrapped chrome and preserves the requested minimum', () => {
  const fixture = setup(true, true);
  const timeline = () => fixture.handle('timeline');
  const effectiveSize = () => Number(timeline().getAttribute('aria-valuenow'));
  const minimum = () => Number(timeline().getAttribute('aria-valuemin'));
  try {
    expect(fixture.observe).toHaveBeenCalledWith(
      fixture.host.querySelector('[data-ui="gallery.videoReview.timelineChrome"]')
    );
    fixture.key('timeline', 'Home');
    expect(minimum()).toBe(120);
    expect(effectiveSize()).toBe(120);

    fixture.frame.toolbar = 221;
    fixture.measure();
    expect(minimum()).toBeGreaterThanOrEqual(282);
    expect(effectiveSize()).toBe(minimum());
    expect(fixture.container.style.gridTemplateRows).toBe(`1fr ${minimum()}px`);
    fixture.key('timeline', 'ArrowUp');
    expect(effectiveSize()).toBe(minimum() + 24);
    fixture.key('timeline', 'Home');
    expect(effectiveSize()).toBe(minimum());

    fixture.pointer('timeline', 'pointerdown', 300);
    fixture.pointer('timeline', 'pointermove', 280);
    expect(effectiveSize()).toBeGreaterThan(minimum());
    fixture.key('timeline', 'Escape');
    expect(effectiveSize()).toBe(minimum());

    fixture.frame.height = 430;
    fixture.measure();
    expect(minimum()).toBe(210);
    expect(effectiveSize()).toBe(210);
    expect(timeline().getAttribute('aria-valuemax')).toBe('210');
    fixture.frame.height = 536;
    fixture.frame.toolbar = 41;
    fixture.measure();
    expect(minimum()).toBe(120);
    expect(effectiveSize()).toBe(120);
    fixture.key('timeline', 'Enter');
    expect(fixture.container.style.gridTemplateRows).toBe('1fr auto');
  } finally {
    fixture.cleanup();
  }
});

it('preserves user preference across directional no-ops and drag returns to initial effective size', () => {
  const fixture = setup(true, true);
  const timeline = () => fixture.handle('timeline');
  const inspector = () => fixture.handle('inspector');
  const effectiveTimeline = () => Number(timeline().getAttribute('aria-valuenow'));
  const minimumTimeline = () => Number(timeline().getAttribute('aria-valuemin'));
  try {
    fixture.key('timeline', 'Home');
    expect(effectiveTimeline()).toBe(120);

    fixture.frame.toolbar = 221;
    fixture.measure();
    expect(minimumTimeline()).toBe(282);
    expect(effectiveTimeline()).toBe(282);

    // Directional ArrowDown at effective minimum is a no-op and must keep 120.
    fixture.key('timeline', 'ArrowDown');
    expect(effectiveTimeline()).toBe(282);
    fixture.frame.toolbar = 41;
    fixture.measure();
    expect(effectiveTimeline()).toBe(120);

    // Direct downward drag at effective minimum must keep 120.
    fixture.frame.toolbar = 221;
    fixture.measure();
    expect(effectiveTimeline()).toBe(282);
    fixture.pointer('timeline', 'pointerdown', 300);
    fixture.pointer('timeline', 'pointermove', 340);
    fixture.pointer('timeline', 'pointerup', 340);
    expect(effectiveTimeline()).toBe(282);
    fixture.frame.toolbar = 41;
    fixture.measure();
    expect(effectiveTimeline()).toBe(120);

    // Dragging up then returning to the initial effective size restores original preference 120.
    fixture.frame.toolbar = 221;
    fixture.measure();
    expect(effectiveTimeline()).toBe(282);
    fixture.pointer('timeline', 'pointerdown', 300);
    fixture.pointer('timeline', 'pointermove', 270);
    expect(effectiveTimeline()).toBe(312);
    fixture.pointer('timeline', 'pointermove', 320);
    expect(effectiveTimeline()).toBe(282);
    fixture.pointer('timeline', 'pointerup', 320);
    fixture.frame.toolbar = 41;
    fixture.measure();
    expect(effectiveTimeline()).toBe(120);

    // Directional no-op at clamped inspector maximum preserves the wider preference.
    fixture.frame.width = 1920;
    fixture.measure();
    fixture.key('inspector', 'End');
    expect(inspector().getAttribute('aria-valuenow')).toBe('800');
    fixture.frame.width = 1254;
    fixture.measure();
    expect(inspector().getAttribute('aria-valuenow')).toBe('742');
    fixture.key('inspector', 'ArrowLeft');
    expect(inspector().getAttribute('aria-valuenow')).toBe('742');
    fixture.frame.width = 1920;
    fixture.measure();
    expect(inspector().getAttribute('aria-valuenow')).toBe('800');
  } finally {
    fixture.cleanup();
  }
});

it('includes measured horizontal scrollbar height in timeline minimum without jitter and restores preference', () => {
  const fixture = setup(true, true);
  const timeline = () => fixture.handle('timeline');
  const effectiveSize = () => Number(timeline().getAttribute('aria-valuenow'));
  const minimum = () => Number(timeline().getAttribute('aria-valuemin'));
  try {
    expect(fixture.observe).toHaveBeenCalledWith(
      fixture.host.querySelector('[data-ui="gallery.videoReview.timelineViewport"]')
    );
    fixture.key('timeline', 'Home');
    fixture.frame.toolbar = 221;
    fixture.measure();
    expect(minimum()).toBe(282);
    expect(effectiveSize()).toBe(282);

    // Zoom > Fit introduces a 14px horizontal scrollbar.
    fixture.frame.scrollbar = 14;
    fixture.measure();
    expect(minimum()).toBe(296);
    expect(effectiveSize()).toBe(296);
    expect(fixture.container.style.gridTemplateRows).toBe('1fr 296px');

    // Subsequent layout settles with taller viewport and same scrollbar without jitter.
    fixture.frame.viewportHeight = 74;
    fixture.measure();
    fixture.measure();
    expect(minimum()).toBe(296);
    expect(effectiveSize()).toBe(296);

    // Returning to Fit removes horizontal scrollbar and returns to Fit minimum.
    fixture.frame.scrollbar = 0;
    fixture.measure();
    expect(minimum()).toBe(282);
    expect(effectiveSize()).toBe(282);

    // Undocking restores the original 120px preference.
    fixture.frame.toolbar = 41;
    fixture.measure();
    expect(minimum()).toBe(120);
    expect(effectiveSize()).toBe(120);
  } finally {
    fixture.cleanup();
  }
});

it.each([false, true])(
  'attaches measurement and blur recovery after choice with Advanced=%s',
  (advanced) => {
    const fixture = setup(false);
    try {
      fixture.frame.width = 1920;
      fixture.frame.height = 900;
      fixture.render(advanced);
      if (!advanced) {
        expect(fixture.container.style.gridTemplateColumns).toBe('1fr 320px');
        fixture.render(true);
      }
      fixture.key('inspector', 'End');
      fixture.key('timeline', 'End');
      expect(fixture.container.style.gridTemplateColumns).toBe('1fr 800px');
      expect(fixture.container.style.gridTemplateRows).toBe('1fr 680px');
      fixture.key('inspector', 'Home');
      fixture.pointer('inspector', 'pointerdown', 900);
      fixture.pointer('inspector', 'pointermove', 700);
      expect(fixture.container.style.gridTemplateColumns).toBe('1fr 520px');
      act(() => window.dispatchEvent(new Event('blur')));
      expect(fixture.container.style.gridTemplateColumns).toBe('1fr 320px');
      fixture.frame.width = 1254;
      fixture.frame.height = 560;
      fixture.measure();
      expect(fixture.handle('inspector').getAttribute('aria-valuemax')).toBe('742');
      expect(fixture.handle('timeline').getAttribute('aria-valuemax')).toBe('340');
    } finally {
      fixture.cleanup();
    }
  }
);

it('clamps effective sizes, restores preferred dimensions, and leaves Basic fixed', () => {
  const fixture = setup();
  try {
    fixture.key('inspector', 'End');
    expect(fixture.handle('inspector').getAttribute('aria-valuenow')).toBe('742');
    fixture.frame.width = 1920;
    fixture.measure();
    fixture.key('inspector', 'End');
    fixture.key('timeline', 'End');
    expect(fixture.container.style.gridTemplateColumns).toBe('1fr 800px');
    expect(fixture.container.style.gridTemplateRows).toBe('1fr 316px');
    fixture.frame.width = 1254;
    fixture.container.style.paddingBottom = '160px';
    fixture.measure();
    expect(fixture.container.style.gridTemplateColumns).toBe('1fr 742px');
    expect(fixture.container.style.gridTemplateRows).toBe('1fr 156px');
    fixture.frame.width = 1920;
    fixture.container.style.paddingBottom = '0px';
    fixture.measure();
    expect(fixture.container.style.gridTemplateRows).toBe('1fr 316px');
    fixture.render(false);
    expect(fixture.host.querySelectorAll('[role="separator"]')).toHaveLength(0);
    expect(fixture.container.style.gridTemplateColumns).toBe('1fr 320px');
    expect(fixture.container.style.gridTemplateRows).toBe('1fr auto');
    fixture.render();
    expect(fixture.container.style.gridTemplateColumns).toBe('1fr 800px');
    expect(fixture.container.style.gridTemplateRows).toBe('1fr 316px');
    fixture.key('timeline', 'Home');
    expect(fixture.container.style.gridTemplateRows).toBe('1fr 120px');
    fixture.key('timeline', 'Enter');
    expect(fixture.container.style.gridTemplateRows).toBe('1fr auto');
  } finally {
    fixture.cleanup();
  }
});

it('commits drag, rolls back cancellation to natural size, and contains keyboard transport keys', () => {
  const fixture = setup();
  const keys = vi.fn();
  window.addEventListener('keydown', keys);
  try {
    fixture.pointer('timeline', 'pointerdown', 400);
    fixture.pointer('timeline', 'pointermove', 350);
    expect(fixture.container.style.gridTemplateRows).toBe('1fr 190px');
    fixture.key('timeline', 'Escape');
    expect(fixture.container.style.gridTemplateRows).toBe('1fr auto');
    fixture.pointer('inspector', 'pointerdown', 900);
    fixture.pointer('inspector', 'pointermove', 700);
    fixture.pointer('inspector', 'pointerup', 700);
    expect(fixture.container.style.gridTemplateColumns).toBe('1fr 530px');
    fixture.pointer('inspector', 'pointerdown', 700);
    fixture.pointer('inspector', 'pointermove', 650);
    act(() => window.dispatchEvent(new Event('blur')));
    expect(fixture.container.style.gridTemplateColumns).toBe('1fr 530px');
    fixture.key('inspector', 'ArrowLeft');
    expect(fixture.container.style.gridTemplateColumns).toBe('1fr 554px');
    fixture.key('inspector', 'ArrowRight');
    fixture.key('inspector', ' ');
    expect(keys).not.toHaveBeenCalled();
    fixture.pointer('timeline', 'pointerdown', 400);
    fixture.pointer('timeline', 'pointermove', 350);
    fixture.render(false);
    fixture.render();
    expect(fixture.container.style.gridTemplateRows).toBe('1fr auto');
    act(() =>
      fixture.handle('inspector').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    );
    expect(fixture.container.style.gridTemplateColumns).toBe('1fr 330px');
  } finally {
    window.removeEventListener('keydown', keys);
    fixture.cleanup();
  }
});

it.each(['pointercancel', 'lostpointercapture'])(
  'restores the pre-drag inspector width after %s',
  (event) => {
    const fixture = setup();
    try {
      fixture.key('inspector', 'ArrowLeft');
      fixture.pointer('inspector', 'pointerdown', 900);
      fixture.pointer('inspector', 'pointermove', 700);
      expect(fixture.container.style.gridTemplateColumns).toBe('1fr 554px');
      fixture.pointer('inspector', event, 700);
      expect(fixture.container.style.gridTemplateColumns).toBe('1fr 354px');
      fixture.pointer('inspector', 'pointermove', 600);
      expect(fixture.container.style.gridTemplateColumns).toBe('1fr 354px');
    } finally {
      fixture.cleanup();
    }
  }
);

it.each(['inspector', 'timeline'])(
  'returns focus to the editor after dragging the %s separator',
  (panel) => {
    const fixture = setup();
    try {
      fixture.pointer(panel, 'pointerdown', 400);
      expect(document.activeElement).toBe(fixture.handle(panel));
      fixture.pointer(panel, 'pointermove', 360);
      fixture.pointer(panel, 'pointerup', 360);
      expect(document.activeElement).toBe(fixture.host);
    } finally {
      fixture.cleanup();
    }
  }
);

it('keeps the timeline height stable while editing a speed graph in the inspector', () => {
  const fixture = setup(true, true);
  try {
    fixture.key('timeline', 'Home');
    const graph = document.createElement('section');
    graph.dataset['ui'] = 'key-speed-graph';
    fixture.host.append(graph);
    fixture.measure();
    expect(fixture.handle('timeline').getAttribute('aria-valuenow')).toBe('120');
    graph.remove();
    fixture.measure();
    expect(fixture.handle('timeline').getAttribute('aria-valuenow')).toBe('120');
  } finally {
    fixture.cleanup();
  }
});

it('observes the replacement workspace and keeps the requested inspector width', () => {
  const fixture = setup();
  try {
    fixture.key('inspector', 'End');
    const original = fixture.container;
    expect(fixture.container.style.gridTemplateColumns).toBe('1fr 742px');
    fixture.frame.width = 1060;
    fixture.replaceWorkspace();
    expect(fixture.container).not.toBe(original);
    expect(fixture.observe).toHaveBeenCalledWith(fixture.container);
    expect(fixture.handle('inspector').getAttribute('aria-valuemax')).toBe('548');
    expect(fixture.container.style.gridTemplateColumns).toBe('1fr 548px');
    fixture.frame.width = 1500;
    fixture.measure();
    expect(fixture.container.style.gridTemplateColumns).toBe('1fr 742px');
  } finally {
    fixture.cleanup();
  }
});
