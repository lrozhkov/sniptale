// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { useReviewToolbarLayout } from './use-toolbar-layout';

it('remeasures structural range changes without a resize and ignores live clock text', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let frame: FrameRequestCallback | undefined;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frame = callback;
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  let interval = false;
  const observed = new Map<Element, number | undefined>();
  let resized!: ResizeObserverCallback;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        resized = callback;
      }
      observe(target: Element) {
        observed.set(target, undefined);
      }
      disconnect() {
        observed.clear();
      }
    }
  );
  const host = document.createElement('div');
  const root = createRoot(host);
  const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(500);
  const content = vi
    .spyOn(HTMLElement.prototype, 'scrollWidth', 'get')
    .mockImplementation(function (this: HTMLElement) {
      return interval && this.dataset['layout'] === 'balanced' ? 600 : 400;
    });
  function Toolbar() {
    const ref = useReviewToolbarLayout();
    return (
      <div ref={ref}>
        <div data-toolbar-transport>
          {interval ? <button>Clear interval</button> : <span>0:00.00</span>}
        </div>
      </div>
    );
  }
  const emitResize = () => {
    const entries: ResizeObserverEntry[] = [];
    for (const [target, before] of observed) {
      const next = target.hasAttribute('data-toolbar-transport') ? 150 : 500;
      if (next === before) continue;
      observed.set(target, next);
      entries.push({ target, contentRect: new DOMRect(0, 0, next, 32) } as ResizeObserverEntry);
    }
    if (entries.length) resized(entries, { observe() {}, unobserve() {}, disconnect() {} });
  };
  const flushFrame = () => {
    const callback = frame;
    frame = undefined;
    callback?.(0);
  };
  try {
    await act(async () => root.render(<Toolbar />));
    act(() => {
      emitResize();
      flushFrame();
    });
    const text = host.querySelector('span')!.firstChild!;
    await act(async () => {
      text.nodeValue = '0:00.10';
    });
    act(() => emitResize());
    expect(frame).toBeUndefined();
    interval = true;
    await act(async () => root.render(<Toolbar />));
    expect(frame).toBeDefined();
    act(flushFrame);
    expect(host.firstElementChild?.getAttribute('data-layout')).toBe('single-row');
    interval = false;
    await act(async () => root.render(<Toolbar />));
    expect(frame).toBeDefined();
    act(flushFrame);
    expect(host.firstElementChild?.getAttribute('data-layout')).toBe('balanced');
  } finally {
    await act(async () => root.unmount());
    width.mockRestore();
    content.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('collapses captions in priority order and restores them after resize or tool changes', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0);
    return 0;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  let measure = () => {};
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        measure = () =>
          callback(
            [
              {
                target: host.firstElementChild!,
                contentRect: new DOMRect(0, 0, available, 32),
              } as ResizeObserverEntry,
            ],
            this
          );
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  let available = 550;
  const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return available;
  });
  const content = vi
    .spyOn(HTMLElement.prototype, 'scrollWidth', 'get')
    .mockImplementation(function (this: HTMLElement) {
      return (
        200 +
        this.querySelectorAll('[data-toolbar-priority]:not([data-caption-hidden])').length * 50
      );
    });
  function Toolbar({ extra = false }: { extra?: boolean }) {
    const ref = useReviewToolbarLayout();
    return (
      <div ref={ref}>
        <div data-toolbar-side="leading">
          {[0, 1, 2, 3, 4, 5, 6].map((priority) => (
            <button key={priority} data-toolbar-priority={priority}>
              <span data-review-toolbar-label>{priority}</span>
            </button>
          ))}
          {extra ? <button data-toolbar-priority={6}>Extra tool</button> : null}
        </div>
      </div>
    );
  }
  const hidden = () =>
    Array.from(host.querySelectorAll<HTMLElement>('[data-caption-hidden]')).map((button) =>
      Number(button.dataset['toolbarPriority'])
    );
  try {
    await act(async () => root.render(<Toolbar />));
    expect(hidden()).toEqual([]);
    expect(
      host.querySelector<HTMLElement>('[data-review-toolbar-label]')?.dataset['labelText']
    ).toBe('0');
    available = 450;
    act(() => measure());
    expect(hidden()).toEqual([0, 1]);
    expect(host.firstElementChild?.getAttribute('data-labels')).toBe('partial');
    await act(async () => root.render(<Toolbar extra />));
    expect(hidden()).toEqual([0, 1, 2]);
    available = 250;
    act(() => measure());
    expect(hidden()).toEqual([0, 1, 2, 3, 4, 5, 6, 6]);
    available = 600;
    act(() => measure());
    expect(hidden()).toEqual([]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    width.mockRestore();
    content.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('folds viewport controls and tightens track tools to keep transport centered', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0);
    return 0;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  let measure = () => {};
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        measure = () =>
          callback(
            [
              {
                target: host.firstElementChild!,
                contentRect: new DOMRect(0, 0, available, 32),
              } as ResizeObserverEntry,
            ],
            this
          );
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  let available = 1280;
  const foldedCalls: boolean[] = [];
  const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => {
    return available;
  });
  const content = vi
    .spyOn(HTMLElement.prototype, 'scrollWidth', 'get')
    .mockImplementation(function (this: HTMLElement) {
      const toolbar = this.closest<HTMLElement>('[data-test-toolbar]') ?? this;
      const layout = toolbar.dataset['layout'];
      const folded = toolbar.dataset['viewportFolded'] === 'true';
      const compactTools = toolbar.dataset['compactTools'] !== undefined;
      const hiddenCount = toolbar.querySelectorAll('[data-caption-hidden]').length;
      if (layout === 'two-row') return folded ? 860 : 980;
      const viewportCost = folded ? 36 : 210;
      const toolCost = compactTools ? 640 : 700;
      return 640 + viewportCost + toolCost - hiddenCount * 45;
    });
  function Toolbar() {
    const ref = useReviewToolbarLayout({
      onViewportFoldedChange: (folded) => foldedCalls.push(folded),
    });
    return (
      <div ref={ref} data-test-toolbar="">
        <div data-toolbar-side="leading">
          <button data-review-track-tool="" data-toolbar-priority={6}>
            <span data-review-toolbar-label>Cut</span>
          </button>
          <button data-review-track-tool="" data-toolbar-priority={6}>
            <span data-review-toolbar-label>Speed</span>
          </button>
        </div>
        <div data-toolbar-transport="">
          <button>Play</button>
        </div>
        <div data-toolbar-side="trailing">
          <div data-toolbar-viewport="">
            <input type="range" />
          </div>
          <div data-toolbar-viewport-trigger="">
            <button>Timeline zoom</button>
          </div>
          <div data-toolbar-utilities="">
            <button data-toolbar-priority={6}>
              <span data-review-toolbar-label>Notes</span>
            </button>
            <button data-toolbar-priority={3}>
              <span data-review-toolbar-label>Export</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
  try {
    // At 1320: folding viewport must win over hiding Cut/Speed captions.
    available = 1320;
    await act(async () => root.render(<Toolbar />));
    const toolbar = host.firstElementChild as HTMLElement;
    expect(toolbar.dataset['layout']).toBe('balanced');
    expect(toolbar.dataset['viewportFolded']).toBe('true');
    expect(toolbar.dataset['labels']).toBe('partial');
    expect(
      Array.from(toolbar.querySelectorAll<HTMLElement>('[data-review-track-tool]')).every(
        (button) => button.dataset['captionHidden'] === undefined
      )
    ).toBe(true);
    expect(foldedCalls).toEqual([true]);

    // At 1280: folds viewport + compacts Export/Notes + tightens tools while keeping Cut/Speed captions visible.
    available = 1280;
    act(() => measure());
    expect(toolbar.dataset['layout']).toBe('balanced');
    expect(toolbar.dataset['viewportFolded']).toBe('true');
    expect(toolbar.dataset['compactTools']).toBe('');
    expect(toolbar.dataset['labels']).toBe('partial');
    expect(
      Array.from(toolbar.querySelectorAll<HTMLElement>('[data-review-track-tool]')).every(
        (button) => button.dataset['captionHidden'] === undefined
      )
    ).toBe(true);
    expect(foldedCalls).toEqual([true]);

    // At 1920: unfolds viewport back inline with all captions shown.
    available = 1920;
    act(() => measure());
    expect(toolbar.dataset['layout']).toBe('balanced');
    expect(toolbar.dataset['viewportFolded']).toBeUndefined();
    expect(toolbar.dataset['labels']).toBe('shown');
    expect(foldedCalls).toEqual([true, false]);

    // At 900: prefers two-row when balanced cannot fit even folded.
    available = 900;
    act(() => measure());
    expect(toolbar.dataset['layout']).toBe('two-row');
    expect(toolbar.dataset['viewportFolded']).toBe('true');

    // At 700: falls back to stacked when even two-row overflows.
    available = 700;
    act(() => measure());
    expect(toolbar.dataset['layout']).toBe('stacked');
    expect(toolbar.dataset['viewportFolded']).toBeUndefined();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    width.mockRestore();
    content.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('detects left-spilling trailing children even when scrollWidth matches clientWidth', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0);
    return 0;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1280);
  const content = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(1280);
  const bounds = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: HTMLElement) {
      const toolbar = this.closest<HTMLElement>('[data-test-toolbar]');
      const folded = toolbar?.dataset['viewportFolded'] === 'true';
      if (this.hasAttribute('data-test-toolbar')) return new DOMRect(0, 0, 1280, 40);
      if (this.dataset['toolbarSide'] === 'trailing') return new DOMRect(740, 4, 532, 32);
      if (this.hasAttribute('data-toolbar-transport')) return new DOMRect(540, 4, 190, 32);
      if (this.dataset['testSpillingButton'] !== undefined) {
        // When viewport is inline, flex-end pushes this button left of trailing's 740px edge.
        return folded ? new DOMRect(780, 4, 32, 32) : new DOMRect(690, 4, 32, 32);
      }
      if (this.closest('[data-toolbar-viewport-trigger]') && this.tagName === 'BUTTON') {
        return folded ? new DOMRect(1200, 4, 32, 32) : new DOMRect(0, 0, 0, 0);
      }
      if (this.closest('[data-toolbar-transport]') && this.tagName === 'BUTTON') {
        return new DOMRect(550, 4, 32, 32);
      }
      return new DOMRect(0, 0, 0, 0);
    });
  function Toolbar() {
    const ref = useReviewToolbarLayout();
    return (
      <div ref={ref} data-test-toolbar="">
        <div data-toolbar-transport="">
          <button>Play</button>
        </div>
        <div data-toolbar-side="trailing">
          <button data-test-spilling-button="">Undo</button>
          <div data-toolbar-viewport-trigger="">
            <button>Timeline zoom</button>
          </div>
        </div>
      </div>
    );
  }
  try {
    await act(async () => root.render(<Toolbar />));
    const toolbar = host.firstElementChild as HTMLElement;
    expect(toolbar.dataset['layout']).toBe('balanced');
    expect(toolbar.dataset['viewportFolded']).toBe('true');
  } finally {
    await act(async () => root.unmount());
    host.remove();
    width.mockRestore();
    content.mockRestore();
    bounds.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('shows the autosave divider only when controls are physically close', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0);
    return 0;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  let measure = () => {};
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        measure = () => {
          available += 1;
          callback(
            [
              {
                target: host.firstElementChild!,
                contentRect: new DOMRect(0, 0, available, 32),
              } as ResizeObserverEntry,
            ],
            this
          );
        };
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  let gap = 80;
  let available = 500;
  const width = vi
    .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
    .mockImplementation(() => available);
  const content = vi
    .spyOn(HTMLElement.prototype, 'scrollWidth', 'get')
    .mockImplementation(() => 400);
  const bounds = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: HTMLElement) {
      if (this.getAttribute('data-ui') === 'autosave-control') return new DOMRect(100, 0, 32, 32);
      if (this.tagName === 'INPUT') return new DOMRect(132 + gap, 0, 80, 32);
      return new DOMRect(0, 0, 500, 32);
    });
  function Toolbar() {
    const ref = useReviewToolbarLayout();
    return (
      <div ref={ref}>
        <div data-toolbar-side="trailing">
          <button data-ui="autosave-control">Autosave</button>
          <span data-compact-only />
          <div data-toolbar-viewport="">
            <input type="range" />
          </div>
        </div>
      </div>
    );
  }
  try {
    await act(async () => root.render(<Toolbar />));
    const toolbar = host.firstElementChild as HTMLElement;
    expect(toolbar.dataset['layout']).toBe('balanced');
    expect(toolbar.dataset['autosaveDivider']).toBeUndefined();
    gap = 8;
    act(() => measure());
    expect(toolbar.dataset['autosaveDivider']).toBe('shown');
    for (let attempt = 0; attempt < 3; attempt++) act(() => measure());
    expect(toolbar.dataset['autosaveDivider']).toBe('shown');
    gap = 80;
    act(() => measure());
    expect(toolbar.dataset['autosaveDivider']).toBeUndefined();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    width.mockRestore();
    content.mockRestore();
    bounds.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('detects centered leading spill and remeasures intrinsic selection actions', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let scheduled = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    scheduled += 1;
    queueMicrotask(() => callback(0));
    return scheduled;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1280);
  const content = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(1280);
  const bounds = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: HTMLElement) {
      const toolbar = this.closest<HTMLElement>('[data-test-toolbar]');
      const compact = toolbar?.dataset['compactTools'] !== undefined;
      if (this.hasAttribute('data-test-toolbar')) return new DOMRect(0, 0, 1280, 40);
      if (this.dataset['toolbarSide'] === 'leading') return new DOMRect(8, 4, 520, 32);
      if (this.hasAttribute('data-toolbar-transport')) return new DOMRect(534, 4, 212, 32);
      if (this.dataset['toolbarSide'] === 'trailing') return new DOMRect(752, 4, 520, 32);
      if (this.dataset['testCenteredTool'] !== undefined) {
        // When uncompacted, centered flex spills past both 8px left inset and 528px right edge.
        return compact ? new DOMRect(18, 4, 500, 32) : new DOMRect(2, 4, 532, 32);
      }
      if (this.dataset['testSpillingAction'] !== undefined) {
        return new DOMRect(600, 4, 180, 32);
      }
      if (this.closest('.review-selection-specific-actions') && this.tagName === 'BUTTON') {
        return new DOMRect(840, 4, 80, 32);
      }
      if (this.closest('[data-toolbar-transport]') && this.tagName === 'BUTTON') {
        return new DOMRect(560, 4, 32, 32);
      }
      if (this.closest('[data-toolbar-side="trailing"]') && this.tagName === 'BUTTON') {
        return new DOMRect(800, 4, 32, 32);
      }
      return new DOMRect(0, 0, 0, 0);
    });
  function Toolbar({
    specificAction = false,
    spillingAction = false,
  }: {
    specificAction?: boolean;
    spillingAction?: boolean;
  }) {
    const ref = useReviewToolbarLayout();
    return (
      <div ref={ref} data-test-toolbar="">
        <div data-toolbar-side="leading">
          <button data-review-track-tool="" data-toolbar-priority={6} data-test-centered-tool="">
            <span data-review-toolbar-label>Cut</span>
          </button>
        </div>
        <div data-toolbar-transport="">
          <button>Play</button>
        </div>
        <div data-toolbar-side="trailing">
          <fieldset className="review-timeline-selection-actions">
            <button>Interval</button>
            <fieldset className="review-selection-specific-actions">
              {specificAction ? <button>Split</button> : null}
              {spillingAction ? <button data-test-spilling-action="">Overflow</button> : null}
            </fieldset>
          </fieldset>
        </div>
      </div>
    );
  }
  try {
    await act(async () => root.render(<Toolbar />));
    const toolbar = host.firstElementChild as HTMLElement;
    expect(toolbar.dataset['layout']).toBe('balanced');
    expect(toolbar.dataset['compactTools']).toBe('');
    expect(toolbar.dataset['labels']).toBe('shown');

    const beforeSelectionMutation = scheduled;
    await act(async () => root.render(<Toolbar specificAction />));
    const afterSpecificAction = scheduled;
    expect(afterSpecificAction).toBeGreaterThan(beforeSelectionMutation);
    expect(toolbar.dataset['layout']).toBe('balanced');
    expect(toolbar.dataset['compactTools']).toBe('');
    expect(toolbar.dataset['labels']).toBe('shown');

    const actions = toolbar.querySelector('.review-timeline-selection-actions')!;
    await act(async () => {
      actions.setAttribute('data-video-context', '');
    });
    const clipMeasurements = scheduled;
    await act(async () => {
      actions.removeAttribute('data-video-context');
    });
    expect(clipMeasurements).toBeGreaterThan(afterSpecificAction);
    expect(scheduled).toBeGreaterThan(clipMeasurements);
    expect(toolbar.dataset['layout']).toBe('balanced');
    expect(toolbar.dataset['compactTools']).toBe('');
    expect(toolbar.dataset['labels']).toBe('shown');

    await act(async () => root.render(<Toolbar specificAction spillingAction />));
    expect(toolbar.dataset['layout']).toBe('stacked');
  } finally {
    await act(async () => root.unmount());
    host.remove();
    width.mockRestore();
    content.mockRestore();
    bounds.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('transfers viewport focus on fold changes in both document and shadow roots', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0);
    return 0;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  let resizeCallback: ResizeObserverCallback | undefined;
  let observedToolbar: Element | undefined;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        resizeCallback = callback;
      }
      observe(target: Element) {
        if (target.hasAttribute('data-test-toolbar')) observedToolbar = target;
      }
      unobserve() {}
      disconnect() {}
    }
  );
  let available = 1200;
  const width = vi
    .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
    .mockImplementation(() => available);
  const content = vi
    .spyOn(HTMLElement.prototype, 'scrollWidth', 'get')
    .mockImplementation(function (this: HTMLElement) {
      const toolbar = this.closest<HTMLElement>('[data-test-toolbar]') ?? this;
      return toolbar.dataset['viewportFolded'] === 'true' ? 760 : 920;
    });

  function Toolbar() {
    const ref = useReviewToolbarLayout();
    return (
      <div ref={ref} data-test-toolbar="">
        <div data-toolbar-transport="">
          <button type="button" data-test-play="">
            Play
          </button>
        </div>
        <div data-toolbar-side="trailing">
          <div data-toolbar-viewport="">
            <input type="range" aria-label="Zoom" />
            <button type="button" data-test-fit="">
              Fit
            </button>
          </div>
          <div data-toolbar-viewport-trigger="">
            <button type="button" data-test-trigger="">
              Timeline zoom
            </button>
          </div>
        </div>
      </div>
    );
  }

  const resize = (nextWidth: number) => {
    available = nextWidth;
    act(() => {
      if (resizeCallback && observedToolbar) {
        resizeCallback(
          [
            {
              target: observedToolbar,
              contentRect: new DOMRect(0, 0, nextWidth, 40),
            } as ResizeObserverEntry,
          ],
          { observe() {}, unobserve() {}, disconnect() {} }
        );
      }
    });
  };

  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<Toolbar />));
    const toolbar = host.querySelector<HTMLElement>('[data-test-toolbar]')!;
    const zoom = toolbar.querySelector<HTMLInputElement>('input[type="range"]')!;
    const fit = toolbar.querySelector<HTMLButtonElement>('[data-test-fit]')!;
    const trigger = toolbar.querySelector<HTMLButtonElement>('[data-test-trigger]')!;
    const play = toolbar.querySelector<HTMLButtonElement>('[data-test-play]')!;

    // Inline zoom -> fold -> trigger -> unfold -> inline zoom.
    zoom.focus();
    expect(document.activeElement).toBe(zoom);
    resize(800);
    expect(toolbar.dataset['viewportFolded']).toBe('true');
    expect(document.activeElement).toBe(trigger);
    resize(1200);
    expect(toolbar.dataset['viewportFolded']).toBeUndefined();
    expect(document.activeElement).toBe(zoom);

    // Inline Fit button -> unchanged unfolded resize keeps Fit focused; fold transfers to trigger.
    fit.focus();
    resize(1100);
    expect(toolbar.dataset['viewportFolded']).toBeUndefined();
    expect(document.activeElement).toBe(fit);
    resize(800);
    expect(toolbar.dataset['viewportFolded']).toBe('true');
    expect(document.activeElement).toBe(trigger);

    // Unrelated control focus is never stolen across fold/unfold.
    play.focus();
    resize(1200);
    expect(toolbar.dataset['viewportFolded']).toBeUndefined();
    expect(document.activeElement).toBe(play);
    resize(800);
    expect(toolbar.dataset['viewportFolded']).toBe('true');
    expect(document.activeElement).toBe(play);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }

  // ShadowRoot activeElement support.
  available = 1200;
  const shadowHost = document.createElement('div');
  document.body.appendChild(shadowHost);
  const shadow = shadowHost.attachShadow({ mode: 'open' });
  const shadowContainer = document.createElement('div');
  shadow.appendChild(shadowContainer);
  const shadowRoot = createRoot(shadowContainer);
  try {
    await act(async () => shadowRoot.render(<Toolbar />));
    const toolbar = shadowContainer.querySelector<HTMLElement>('[data-test-toolbar]')!;
    const zoom = toolbar.querySelector<HTMLInputElement>('input[type="range"]')!;
    const trigger = toolbar.querySelector<HTMLButtonElement>('[data-test-trigger]')!;

    zoom.focus();
    expect(shadow.activeElement).toBe(zoom);
    resize(800);
    expect(toolbar.dataset['viewportFolded']).toBe('true');
    expect(shadow.activeElement).toBe(trigger);
    resize(1200);
    expect(toolbar.dataset['viewportFolded']).toBeUndefined();
    expect(shadow.activeElement).toBe(zoom);
  } finally {
    await act(async () => shadowRoot.unmount());
    shadowHost.remove();
    width.mockRestore();
    content.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('preserves caption compaction order and fold handoff with flex min-w-0 viewport zoom slider', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0);
    return 0;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  let resizeCallback: ResizeObserverCallback | undefined;
  let observedToolbar: Element | undefined;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        resizeCallback = callback;
      }
      observe(target: Element) {
        if (target.hasAttribute('data-test-toolbar')) observedToolbar = target;
      }
      unobserve() {}
      disconnect() {}
    }
  );
  let available = 1600;
  const width = vi
    .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
    .mockImplementation(() => available);
  const content = vi
    .spyOn(HTMLElement.prototype, 'scrollWidth', 'get')
    .mockImplementation(function (this: HTMLElement) {
      const toolbar = this.closest<HTMLElement>('[data-test-toolbar]') ?? this;
      const layout = toolbar.dataset['layout'];
      const folded = toolbar.dataset['viewportFolded'] === 'true';
      const compactTools = toolbar.dataset['compactTools'] !== undefined;
      const hidden = new Set(
        Array.from(toolbar.querySelectorAll<HTMLElement>('[data-caption-hidden]')).map((node) =>
          Number(node.dataset['toolbarPriority'])
        )
      );
      if (layout === 'two-row') return folded ? 860 : 980;
      const notesCost = hidden.has(3) ? 0 : 60;
      const exportCost = hidden.has(4) ? 0 : 60;
      const toolsCaptionCost = hidden.has(6) ? 0 : 120;
      const compactCost = compactTools ? 0 : 40;
      const viewportCost = folded ? 36 : 150;
      return 920 + notesCost + exportCost + toolsCaptionCost + compactCost + viewportCost;
    });
  function Toolbar() {
    const ref = useReviewToolbarLayout();
    return (
      <div ref={ref} data-test-toolbar="">
        <div data-toolbar-side="leading">
          <button data-review-track-tool="" data-toolbar-priority={6}>
            <span data-review-toolbar-label>Cut</span>
          </button>
        </div>
        <div data-toolbar-transport="">
          <button>Play</button>
        </div>
        <div data-toolbar-side="trailing">
          <div data-toolbar-viewport="" className="flex min-w-0 items-center gap-0.5">
            <input
              type="range"
              className="review-zoom-slider"
              data-zoom-presentation="inline"
              aria-label="Zoom"
            />
          </div>
          <div data-toolbar-viewport-trigger="">
            <button data-test-trigger="">Timeline zoom</button>
          </div>
          <div data-toolbar-utilities="">
            <button data-toolbar-priority={3}>
              <span data-review-toolbar-label>Notes</span>
            </button>
            <button data-toolbar-priority={4}>
              <span data-review-toolbar-label>Export</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
  const resize = (next: number) => {
    available = next;
    act(() => {
      if (resizeCallback && observedToolbar) {
        resizeCallback(
          [
            {
              target: observedToolbar,
              contentRect: new DOMRect(0, 0, next, 40),
            } as ResizeObserverEntry,
          ],
          { observe() {}, unobserve() {}, disconnect() {} }
        );
      }
    });
  };
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<Toolbar />));
    const toolbar = host.querySelector<HTMLElement>('[data-test-toolbar]')!;
    const slider = toolbar.querySelector<HTMLInputElement>('.review-zoom-slider')!;
    const trigger = toolbar.querySelector<HTMLButtonElement>('[data-test-trigger]')!;
    const hiddenPriorities = () =>
      Array.from(toolbar.querySelectorAll<HTMLElement>('[data-caption-hidden]')).map((node) =>
        Number(node.dataset['toolbarPriority'])
      );

    expect(toolbar.dataset['layout']).toBe('balanced');
    expect(toolbar.dataset['viewportFolded']).toBeUndefined();
    expect(hiddenPriorities()).toEqual([]);

    // Step 1: Notes (priority 3) hides first while viewport stays inline.
    resize(1300);
    expect(hiddenPriorities()).toEqual([3]);
    expect(toolbar.dataset['viewportFolded']).toBeUndefined();

    // Step 2: Export (priority 4) hides next while viewport stays inline.
    resize(1240);
    expect(hiddenPriorities()).toEqual([3, 4]);
    expect(toolbar.dataset['viewportFolded']).toBeUndefined();

    // Step 3: compactTools activates before viewport folds.
    resize(1200);
    expect(toolbar.dataset['compactTools']).toBe('');
    expect(toolbar.dataset['viewportFolded']).toBeUndefined();

    // Step 4: viewport folds before track tool captions (priority 6) hide, transferring focus.
    slider.focus();
    resize(1100);
    expect(toolbar.dataset['viewportFolded']).toBe('true');
    expect(hiddenPriorities()).toEqual([3, 4]);
    expect(document.activeElement).toBe(trigger);

    // Unfold restores focus to inline zoom slider.
    resize(1600);
    expect(toolbar.dataset['viewportFolded']).toBeUndefined();
    expect(document.activeElement).toBe(slider);

    // Narrower widths fall back to two-row, then stacked.
    resize(900);
    expect(toolbar.dataset['layout']).toBe('two-row');
    resize(700);
    expect(toolbar.dataset['layout']).toBe('stacked');
  } finally {
    await act(async () => root.unmount());
    host.remove();
    width.mockRestore();
    content.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('uses two-row before compact transport, preserves focus, and recovers cleanly', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0);
    return 0;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  let resizeCallback: ResizeObserverCallback | undefined;
  let observedToolbar: Element | undefined;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        resizeCallback = callback;
      }
      observe(target: Element) {
        if (target.hasAttribute('data-test-toolbar')) observedToolbar = target;
      }
      unobserve() {}
      disconnect() {}
    }
  );
  let available = 1600;
  const clockHiddenCalls: boolean[] = [];
  const width = vi
    .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
    .mockImplementation(() => available);
  const content = vi
    .spyOn(HTMLElement.prototype, 'scrollWidth', 'get')
    .mockImplementation(function (this: HTMLElement) {
      const toolbar = this.closest<HTMLElement>('[data-test-toolbar]') ?? this;
      const layout = toolbar.dataset['layout'];
      const transport = toolbar.dataset['transport'];
      const folded = toolbar.dataset['viewportFolded'] === 'true';
      const hiddenCount = toolbar.querySelectorAll('[data-caption-hidden]').length;
      if (layout === 'two-row') return folded ? 1040 : 1120;
      const sideBase = (folded ? 760 : 920) - hiddenCount * 40;
      if (layout === 'balanced') {
        return sideBase + (transport === 'minimal' ? 200 : transport === 'compact' ? 260 : 560);
      }
      const transportCost = transport === 'minimal' ? 40 : 280;
      return sideBase + transportCost;
    });

  function Toolbar() {
    const ref = useReviewToolbarLayout({
      onInlineClockHiddenChange: (hidden) => clockHiddenCalls.push(hidden),
    });
    return (
      <div ref={ref} data-test-toolbar="">
        <div data-toolbar-side="leading">
          <button type="button" data-review-track-tool="" data-toolbar-priority={6}>
            <span data-review-toolbar-label>Cut</span>
          </button>
        </div>
        <div data-toolbar-transport="">
          <button type="button" data-transport-nav="start">
            Start
          </button>
          <button type="button" data-play-toggle="">
            Play
          </button>
          <button type="button" data-transport-nav="end">
            End
          </button>
          <div data-transport-clock="">
            <span>0:01.80 / 0:12.01</span>
          </div>
        </div>
        <div data-toolbar-side="trailing">
          <div data-toolbar-viewport="">
            <input type="range" aria-label="Zoom" />
          </div>
          <div data-toolbar-viewport-trigger="">
            <button type="button">Timeline zoom</button>
          </div>
          <div data-toolbar-utilities="">
            <button type="button" data-toolbar-priority={3}>
              <span data-review-toolbar-label>Notes</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  const resize = (next: number) => {
    available = next;
    act(() => {
      if (resizeCallback && observedToolbar) {
        resizeCallback(
          [
            {
              target: observedToolbar,
              contentRect: new DOMRect(0, 0, next, 40),
            } as ResizeObserverEntry,
          ],
          { observe() {}, unobserve() {}, disconnect() {} }
        );
      }
    });
  };

  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<Toolbar />));
    const toolbar = host.querySelector<HTMLElement>('[data-test-toolbar]')!;
    const start = toolbar.querySelector<HTMLButtonElement>('[data-transport-nav="start"]')!;
    const play = toolbar.querySelector<HTMLButtonElement>('[data-play-toggle]')!;

    // Wide: balanced centered full transport.
    expect(toolbar.dataset['layout']).toBe('balanced');
    expect(toolbar.dataset['transport']).toBeUndefined();
    expect(clockHiddenCalls).toEqual([false]);

    // Give actions a second row to keep the inline clock beside Play before dropping controls.
    start.focus();
    expect(document.activeElement).toBe(start);
    resize(1100);
    expect(toolbar.dataset['layout']).toBe('two-row');
    expect(toolbar.dataset['transport']).toBeUndefined();
    expect(document.activeElement).toBe(start);
    expect(clockHiddenCalls).toEqual([false]);

    // Hide the inline clock only once two-row full transport cannot fit, keeping navigation focused.
    resize(1000);
    expect(toolbar.dataset['layout']).toBe('balanced');
    expect(toolbar.dataset['transport']).toBe('compact');
    expect(document.activeElement).toBe(start);
    expect(clockHiddenCalls).toEqual([false, true]);

    // Remove the endpoint buttons only when their narrower representation still cannot fit.
    resize(920);
    expect(toolbar.dataset['layout']).toBe('balanced');
    expect(toolbar.dataset['transport']).toBe('minimal');
    expect(document.activeElement).toBe(play);
    expect(clockHiddenCalls).toEqual([false, true]);

    // Relax exact centering only once a compact balanced row no longer fits.
    resize(780);
    expect(toolbar.dataset['layout']).toBe('single-row');
    expect(toolbar.dataset['transport']).toBe('minimal');
    expect(clockHiddenCalls).toEqual([false, true]);

    // True overflow falls back to stacked with full transport.
    resize(600);
    expect(toolbar.dataset['layout']).toBe('stacked');
    expect(toolbar.dataset['transport']).toBeUndefined();
    expect(clockHiddenCalls).toEqual([false, true, false]);

    // Clean recovery when width returns.
    resize(1600);
    expect(toolbar.dataset['layout']).toBe('balanced');
    expect(toolbar.dataset['transport']).toBeUndefined();
    expect(clockHiddenCalls).toEqual([false, true, false]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    width.mockRestore();
    content.mockRestore();
    vi.unstubAllGlobals();
  }
});
