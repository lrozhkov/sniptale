// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import {
  ReviewHistoryControls,
  ReviewRuler,
  ReviewRulerRow,
  ReviewPlayhead,
  ReviewToolbar,
} from './timeline-chrome';

vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));

it('groups compact history and autosave with equal short separators', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const props: Parameters<typeof ReviewHistoryControls>[0] = {
    busy: false,
    cursor: 0,
    length: 0,
    onHistory: vi.fn(),
    autosave: {
      enabled: true,
      error: null,
      errorMessage: null,
      dirty: false,
      saving: false,
      busy: false,
      onReload: async () => {},
      onChange: vi.fn(),
    },
  };
  try {
    act(() => root.render(<ReviewHistoryControls {...props} />));
    const autosave = host.querySelector('[data-ui="autosave-control"]')!;
    expect(autosave.previousElementSibling?.getAttribute('data-ui')).toBe(
      'gallery.videoReview.toolbar.separator'
    );
    expect(autosave.nextElementSibling?.getAttribute('data-ui')).toBe(
      'gallery.videoReview.toolbar.separator'
    );
    const separators = host.querySelectorAll('[data-ui="gallery.videoReview.toolbar.separator"]');
    expect(separators).toHaveLength(2);
    expect(autosave.nextElementSibling?.getAttribute('data-compact-only')).toBe('true');
    expect(host.querySelector('[aria-label="gallery.videoReview.addComment"]')).toBeNull();
    expect(host.querySelector('button')?.getAttribute('aria-label')).toBe(
      'gallery.videoReview.undo'
    );
    for (const separator of separators) {
      expect(separator.classList.contains('h-4')).toBe(true);
      expect(separator.classList.contains('self-center')).toBe(true);
      expect(separator.getAttribute('aria-hidden')).toBe('true');
    }
    act(() =>
      root.render(
        <ReviewHistoryControls
          busy={props.busy}
          cursor={props.cursor}
          length={props.length}
          onHistory={props.onHistory}
        />
      )
    );
    expect(host.querySelector('[data-ui="gallery.videoReview.toolbar.separator"]')).toBeNull();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('renders major ruler labels at coarse and fine zoom scales', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    act(() => root.render(<ReviewRuler duration={10} width={200} />));
    const ruler = host.querySelector('[data-ui="gallery.videoReview.ruler"]')!;
    expect(ruler.querySelectorAll('span').length).toBeGreaterThan(0);
    expect(ruler.querySelectorAll('[style*="height: 4px"]').length).toBeGreaterThan(0);
    act(() => root.render(<ReviewRuler duration={1} width={1200} />));
    expect(ruler.querySelectorAll('span').length).toBeGreaterThan(0);
    expect(ruler.querySelectorAll('[style*="height: 9px"]').length).toBeGreaterThan(0);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('keeps compact toolbar transport and zoom actions usable in playing and stopped states', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const onPlay = vi.fn();
  const onNavigate = vi.fn();
  const onZoom = vi.fn();
  const onOpenExport = vi.fn();
  const onClearPlaybackRange = vi.fn();
  const props: Parameters<typeof ReviewToolbar>[0] = {
    duration: 10,
    time: 0,
    playing: false,
    historyControls: <button type="button">History</button>,
    tools: <button type="button">Tools</button>,
    onPlay,
    navigation: { start: 0, end: 10 },
    onNavigate,
    zoom: 1,
    onZoom,
  };
  try {
    act(() => root.render(<ReviewToolbar {...props} />));
    expect(host.querySelector('[data-toolbar-side="leading"]')?.textContent).toBe('Tools');
    expect(host.querySelector('[data-ui="gallery.videoReview.moreActions"]')).not.toBeNull();
    expect(host.querySelector('[data-toolbar-side="trailing"]')?.textContent).toContain('History');
    expect(host.querySelector('[data-toolbar-transport]')?.textContent).toContain('0:00.00');
    const start = host.querySelector<HTMLButtonElement>(
      '[aria-label="gallery.videoReview.timelineStart"]'
    )!;
    const play = host.querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.play"]')!;
    const end = host.querySelector<HTMLButtonElement>(
      '[aria-label="gallery.videoReview.timelineEnd"]'
    )!;
    const sample = () =>
      host.querySelector('.review-playback-clock > [aria-hidden="true"]')!.textContent;
    act(() => root.render(<ReviewToolbar {...props} duration={599.999} />));
    expect(sample()).toBe('88:88.88 / 10:00.00');
    act(() => root.render(<ReviewToolbar {...props} duration={599.999} time={599.994} />));
    expect(sample()).toBe('88:88.88 / 10:00.00');
    expect(host.querySelector('.review-playback-clock-value')?.textContent).toBe(
      '9:59.99 / 10:00.00'
    );
    act(() => root.render(<ReviewToolbar {...props} />));
    expect(start.disabled).toBe(true);
    act(() => play.click());
    act(() => end.click());
    expect(onPlay).toHaveBeenCalledOnce();
    expect(onNavigate).toHaveBeenCalledWith(10);
    act(() => root.render(<ReviewToolbar {...props} time={10} playing resultDuration={8} />));
    expect(end.disabled).toBe(true);
    expect(host.querySelector('[aria-label="gallery.videoReview.pause"]')).not.toBeNull();
    expect(host.querySelector('[title="gallery.videoReview.resultDuration"]')).not.toBeNull();
    act(() => start.click());
    expect(onNavigate).toHaveBeenCalledWith(0);
    act(() =>
      host.querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.fit"]')!.click()
    );
    expect(onZoom).toHaveBeenCalledWith(1);
    expect(
      host.querySelector('[aria-label="gallery.videoReview.fit"] [data-review-toolbar-label]')
    ).toBeNull();
    act(() =>
      root.render(
        <ReviewToolbar
          {...props}
          time={3}
          resultDuration={8}
          playbackRange={{ start: 1, end: 2 }}
          onClearPlaybackRange={onClearPlaybackRange}
          onOpenExport={onOpenExport}
          inspectorControls={<button type="button">Notes</button>}
        />
      )
    );
    expect(host.querySelector('[data-toolbar-transport]')?.textContent).toContain(
      '0:01.00 – 0:02.00'
    );
    expect(host.querySelector('[data-toolbar-transport]')?.textContent).not.toContain('0:03.00');
    expect(host.querySelector('[title="gallery.videoReview.resultDuration"]')).toBeNull();
    const clear = host.querySelector<HTMLButtonElement>(
      '[aria-label="gallery.videoReview.clearPlaybackRange"]'
    )!;
    expect(host.querySelector('[data-toolbar-utilities]')?.textContent).toContain('Notes');
    act(() => clear.click());
    expect(onClearPlaybackRange).toHaveBeenCalledOnce();
    const more = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.moreActions"]'
    )!;
    act(() => more.click());
    const exporter =
      document
        .querySelector('[data-ui="gallery.videoReview.openExport"]')
        ?.closest<HTMLButtonElement>('[role="menuitem"]') ?? null;
    expect(exporter).not.toBeNull();
    expect(exporter!.classList.contains('sniptale-popover-item-selected')).toBe(false);
    act(() => exporter!.click());
    expect(onOpenExport).toHaveBeenCalledOnce();
    expect(document.querySelector('[role="menu"]')).toBeNull();
    act(() =>
      root.render(
        <ReviewToolbar
          {...props}
          busy
          exportActive
          onOpenExport={onOpenExport}
          playbackRange={{ start: 1, end: 2 }}
          onClearPlaybackRange={onClearPlaybackRange}
        />
      )
    );
    expect(clear.disabled).toBe(true);
    act(() => clear.click());
    expect(onClearPlaybackRange).toHaveBeenCalledOnce();
    act(() => more.click());
    const activeExporter =
      document
        .querySelector('[data-ui="gallery.videoReview.openExport"]')
        ?.closest<HTMLButtonElement>('[role="menuitem"]') ?? null;
    expect(activeExporter).not.toBeNull();
    expect(activeExporter!.classList.contains('sniptale-popover-item-selected')).toBe(true);
    expect(activeExporter!.disabled).toBe(false);
    act(() => more.click());
    act(() =>
      root.render(<ReviewToolbar {...props} utilityControls={<button>Project utilities</button>} />)
    );
    expect(host.querySelector('[data-ui="gallery.videoReview.moreActions"]')).toBeNull();
    expect(host.querySelector('[data-toolbar-side="trailing"]')?.textContent).toContain(
      'Project utilities'
    );
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('keeps folded viewport controls available when destination captions are compacted', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(500);
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return this.matches('.review-timeline-toolbar:not([data-viewport-folded])') ? 600 : 500;
  });
  const onZoom = vi.fn();
  try {
    act(() =>
      root.render(
        <ReviewToolbar
          duration={10}
          time={0}
          playing={false}
          navigation={{ start: 0, end: 10 }}
          onNavigate={vi.fn()}
          onPlay={vi.fn()}
          zoom={2}
          onZoom={onZoom}
          onOpenExport={vi.fn()}
        />
      )
    );
    const trigger = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.viewportMenuTrigger"]'
    )!;
    expect(host.firstElementChild?.getAttribute('data-viewport-folded')).toBe('true');
    act(() =>
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    );
    const popover = document.querySelector('[data-ui="gallery.videoReview.viewportPopover"]')!;
    expect(document.activeElement).toBe(popover.querySelector('input'));
    act(() =>
      popover.querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.fit"]')!.click()
    );
    expect(onZoom).toHaveBeenCalledExactlyOnceWith(1);
    act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    expect(popover.isConnected).toBe(false);
    expect(document.activeElement).toBe(trigger);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it('exposes responsive zoom slider tokens and presentation in inline and folded menu modes', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onZoom = vi.fn();
  const expectSliderTokens = (slider: HTMLInputElement, presentation: 'inline' | 'menu') => {
    expect(slider.classList.contains('review-zoom-slider')).toBe(true);
    expect(slider.dataset['zoomPresentation']).toBe(presentation);
    expect(slider.style.width).toBe('');
    expect(slider.style.minWidth).toBe('');
    expect(slider.style.flex).toBe('');
    expect(slider.style.getPropertyValue('--sniptale-range-shell-height')).toBe(
      'var(--review-zoom-shell-height, 32px)'
    );
    expect(slider.style.getPropertyValue('--sniptale-range-track-height')).toBe(
      'var(--review-zoom-track-height, 3px)'
    );
    expect(slider.style.getPropertyValue('--sniptale-range-thumb-size')).toBe(
      'var(--review-zoom-thumb-size, 14px)'
    );
    expect(slider.style.getPropertyValue('--sniptale-range-thumb-inner-inset')).toBe(
      'var(--review-zoom-thumb-inner-inset, 3px)'
    );
    expect(slider.style.getPropertyValue('--sniptale-range-thumb-hover-inset')).toBe(
      'var(--review-zoom-thumb-hover-inset, 2px)'
    );
    expect(slider.style.getPropertyValue('--sniptale-color-accent')).toBe(
      'var(--sniptale-color-text-dim)'
    );
  };
  try {
    act(() =>
      root.render(
        <ReviewToolbar
          duration={10}
          time={0}
          playing={false}
          navigation={{ start: 0, end: 10 }}
          onNavigate={vi.fn()}
          onPlay={vi.fn()}
          zoom={2}
          onZoom={onZoom}
        />
      )
    );
    const viewport = host.querySelector<HTMLElement>('[data-toolbar-viewport]')!;
    expect(viewport.classList.contains('min-w-0')).toBe(true);
    expect(viewport.classList.contains('shrink-0')).toBe(false);
    const inlineSlider = viewport.querySelector<HTMLInputElement>('input[type="range"]')!;
    expectSliderTokens(inlineSlider, 'inline');

    const wheel = new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true });
    act(() => inlineSlider.dispatchEvent(wheel));
    expect(wheel.defaultPrevented).toBe(true);
    expect(onZoom).toHaveBeenCalledTimes(1);

    // Folded popover presentation: remount under narrow viewport mocks so layout folds on mount.
    act(() => root.unmount());
    const foldedRoot = createRoot(host);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(500);
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      return this.matches('.review-timeline-toolbar:not([data-viewport-folded])') ? 600 : 500;
    });
    try {
      act(() =>
        foldedRoot.render(
          <ReviewToolbar
            duration={10}
            time={0}
            playing={false}
            navigation={{ start: 0, end: 10 }}
            onNavigate={vi.fn()}
            onPlay={vi.fn()}
            zoom={2}
            onZoom={onZoom}
            onOpenExport={vi.fn()}
          />
        )
      );
      const trigger = host.querySelector<HTMLButtonElement>(
        '[data-ui="gallery.videoReview.viewportMenuTrigger"]'
      )!;
      act(() => trigger.click());
      const popover = document.querySelector('[data-ui="gallery.videoReview.viewportPopover"]')!;
      const menuSlider = popover.querySelector<HTMLInputElement>('input[type="range"]')!;
      expectSliderTokens(menuSlider, 'menu');
    } finally {
      act(() => foldedRoot.unmount());
    }
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it('keeps ruler and lane markers aligned across source-time bounds without capturing input', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    for (const [time, left] of [
      [-1, 187],
      [5, 587],
      [11, 987],
    ]) {
      const geometry = { time: time!, duration: 10, gutter: 192, width: 800 };
      act(() =>
        root.render(
          <>
            <ReviewRulerRow {...geometry} controls={<button>Tracks</button>} interaction={{}} />
            <ReviewPlayhead {...geometry} />
          </>
        )
      );
      const cap = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.rulerPlayhead"]')!;
      const lane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.playhead"]')!;
      expect(cap.style.transform).toBe(`translateX(${left}px)`);
      expect(cap.style.left).toBe('0px');
      expect(lane.style.transform).toBe(cap.style.transform);
      expect(cap.classList.contains('-bottom-[2px]')).toBe(true);
      expect(lane.classList.contains('bottom-2')).toBe(true);
      for (const marker of [cap, lane]) {
        expect(marker.getAttribute('aria-hidden')).toBe('true');
        expect(marker.classList.contains('pointer-events-none')).toBe(true);
      }
    }
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('moves the playhead on published frames without a React render and preserves paused navigation', async () => {
  const { ReviewPlaybackPresentationClockContext } = await import('./playback-presentation-clock');
  const { createReviewPlaybackPresentationClock } =
    await import('./playback-presentation-clock.test-support');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('devicePixelRatio', 2);
  let playing = true,
    renders = 0;
  const clock = createReviewPlaybackPresentationClock(() => playing);
  const host = document.createElement('div'),
    root = createRoot(host);
  const render = (time: number) =>
    act(() =>
      root.render(
        <ReviewPlaybackPresentationClockContext.Provider value={clock}>
          <Counter time={time} />
        </ReviewPlaybackPresentationClockContext.Provider>
      )
    );
  function Counter({ time }: { time: number }) {
    renders++;
    return <ReviewPlayhead time={time} duration={10} gutter={100} width={1000} />;
  }
  try {
    render(0);
    const playhead = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.playhead"]')!;
    const count = renders;
    clock.publish(2);
    expect(playhead.style.transform).toBe('translateX(295px)');
    clock.publish(2.002);
    expect(playhead.style.transform).toBe('translateX(295px)');
    clock.publish(2.003);
    expect(playhead.style.transform).toBe('translateX(295.5px)');
    expect(renders).toBe(count);
    clock.publish(3);
    render(1);
    expect(playhead.style.transform).toBe('translateX(395px)');
    playing = false;
    render(6);
    expect(playhead.style.transform).toBe('translateX(695px)');
    clock.publish(7);
    expect(playhead.style.transform).toBe('translateX(695px)');
    act(() => root.unmount());
    expect(() => clock.publish(8)).not.toThrow();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('samples the clock during Play without a root render and rejects stale React time', async () => {
  const { ReviewPlaybackPresentationClockContext } = await import('./playback-presentation-clock');
  const { createReviewPlaybackPresentationClock } =
    await import('./playback-presentation-clock.test-support');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  let playing = true;
  const clock = createReviewPlaybackPresentationClock(() => playing);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  let renders = 0;
  function View({ time, duration = 10 }: { time: number; duration?: number }) {
    renders++;
    return (
      <ReviewToolbar
        time={time}
        duration={duration}
        playing={playing}
        onPlay={vi.fn()}
        onNavigate={vi.fn()}
        onZoom={vi.fn()}
        zoom={1}
        navigation={{ start: 0, end: duration }}
      />
    );
  }
  const render = (time: number, duration = 10) =>
    act(() =>
      root.render(
        <ReviewPlaybackPresentationClockContext.Provider value={clock}>
          <View time={time} duration={duration} />
        </ReviewPlaybackPresentationClockContext.Provider>
      )
    );
  const mutations = new MutationObserver(() => {});
  const now = vi.spyOn(performance, 'now').mockReturnValue(0);
  try {
    render(0);
    const readout = host.querySelector('[role="timer"]')!;
    expect(readout).not.toBeNull();
    const label = () => readout.getAttribute('aria-label');
    const digits = host.querySelector('.review-playback-clock-digits')!;
    expect(digits).not.toBeNull();
    expect(digits.parentElement?.getAttribute('aria-hidden')).toBe('true');
    const lastStrip = digits.lastElementChild?.firstElementChild as HTMLElement;
    mutations.observe(readout, { subtree: true, characterData: true, attributes: true });
    const count = renders;
    clock.publish(2.34);
    expect(label()).toBe('0:02.34 / 0:10.00');
    expect(lastStrip.style.transform).toBe('translateY(-40%)');
    expect(renders).toBe(count);
    expect(mutations.takeRecords().some((record) => record.type === 'characterData')).toBe(false);
    for (const [wall, time] of [
      [17, 2.36],
      [34, 2.38],
      [99, 2.44],
    ] as const) {
      now.mockReturnValue(wall);
      clock.publish(time);
    }
    expect(label()).toBe('0:02.34 / 0:10.00');
    expect(lastStrip.style.transform).toBe('translateY(-40%)');
    expect(mutations.takeRecords()).toHaveLength(0);
    now.mockReturnValue(100);
    clock.publish(2.45);
    expect(label()).toBe('0:02.45 / 0:10.00');
    expect(digits.lastElementChild?.firstElementChild).toBe(lastStrip);
    expect(lastStrip.style.transform).toBe('translateY(-50%)');
    clock.publish(3.45);
    render(1);
    expect(label()).toBe('0:03.45 / 0:10.00');
    render(1, 20);
    expect(label()).toBe('0:03.45 / 0:20.00');
    render(1, 900);
    now.mockReturnValue(200);
    clock.publish(599.99);
    expect(digits.childElementCount).toBe(7);
    now.mockReturnValue(300);
    clock.publish(600.01);
    expect(digits.childElementCount).toBe(8);
    expect(label()).toBe('10:00.01 / 15:00.00');
    playing = false;
    render(6);
    clock.publish(7);
    expect(label()).toBe('0:06.00 / 0:10.00');
    expect(readout.querySelector('.review-playback-clock-value')?.textContent).toBe(label());
    expect(digits.isConnected).toBe(false);
  } finally {
    now.mockRestore();
    mutations.disconnect();
    act(() => root.unmount());
    expect(() => clock.publish(8)).not.toThrow();
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('exposes paused elapsed/total in Play hint only when inline clock hides and ignores ticks', async () => {
  const { ReviewPlaybackPresentationClockContext } = await import('./playback-presentation-clock');
  const { createReviewPlaybackPresentationClock } =
    await import('./playback-presentation-clock.test-support');
  const { ReviewTimelineHints } = await import('./timeline-hints');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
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
        if (target.matches('[data-ui="gallery.videoReview.toolbar"]')) observedToolbar = target;
      }
      unobserve() {}
      disconnect() {}
    }
  );
  let available = 1400;
  const width = vi
    .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
    .mockImplementation(() => available);
  const content = vi
    .spyOn(HTMLElement.prototype, 'scrollWidth', 'get')
    .mockImplementation(function (this: HTMLElement) {
      const toolbar = this.closest<HTMLElement>('[data-ui="gallery.videoReview.toolbar"]') ?? this;
      const layout = toolbar.dataset['layout'];
      const transport = toolbar.dataset['transport'];
      if (layout === 'balanced') return transport ? 850 : 1200;
      if (layout === 'two-row') return 900;
      if (layout === 'single-row') {
        if (transport === 'minimal') return 820;
        return 1080;
      }
      return 700;
    });
  let playing = false;
  let renders = 0;
  const clock = createReviewPlaybackPresentationClock(() => playing);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);

  function View(props: {
    time: number;
    playing: boolean;
    playbackRange?: { start: number; end: number } | null;
    resultDuration?: number;
  }) {
    renders += 1;
    return (
      <div data-ui="gallery.videoReview.timeline">
        <ReviewTimelineHints />
        <ReviewToolbar
          time={props.time}
          duration={12.01}
          playing={props.playing}
          playbackRange={props.playbackRange}
          {...(props.resultDuration !== undefined ? { resultDuration: props.resultDuration } : {})}
          onClearPlaybackRange={vi.fn()}
          onPlay={vi.fn()}
          onNavigate={vi.fn()}
          onZoom={vi.fn()}
          zoom={1}
          navigation={{ start: 0, end: 12.01 }}
        />
      </div>
    );
  }

  const renderView = (props: Parameters<typeof View>[0]) =>
    act(() =>
      root.render(
        <ReviewPlaybackPresentationClockContext.Provider value={clock}>
          <View {...props} />
        </ReviewPlaybackPresentationClockContext.Provider>
      )
    );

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

  try {
    // Wide mode: inline clock visible, Play hint has only the action label.
    renderView({ time: 1.8, playing: false, resultDuration: 9.5 });
    const toolbar = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.toolbar"]')!;
    const play = toolbar.querySelector<HTMLButtonElement>('[data-play-toggle]')!;
    expect(toolbar.dataset['layout']).toBe('balanced');
    expect(toolbar.dataset['transport']).toBeUndefined();
    expect(play.getAttribute('aria-label')).toBe('gallery.videoReview.play');
    expect(play.getAttribute('title')).toBe('gallery.videoReview.play');
    expect(toolbar.querySelector('[data-transport-clock] .review-playback-clock')).not.toBeNull();
    expect(toolbar.querySelector('.review-result-duration')).not.toBeNull();

    // Minimal compact transport: paused Play hint exposes elapsed/total on focus.
    resize(860);
    expect(toolbar.dataset['layout']).toBe('balanced');
    expect(toolbar.dataset['transport']).toBe('compact');
    expect(play.getAttribute('aria-label')).toBe('gallery.videoReview.play');
    expect(play.getAttribute('title')).toBe('gallery.videoReview.play\n0:01.80 / 0:12.01');
    expect(toolbar.querySelector('.review-result-duration')).not.toBeNull();

    act(() => {
      play.focus();
      play.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      vi.advanceTimersByTime(500);
    });
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe(
      'gallery.videoReview.play\n0:01.80 / 0:12.01'
    );

    // Playback starts: time hint disappears and playback ticks do not rerender or update tooltip.
    playing = true;
    renderView({ time: 1.8, playing: true, resultDuration: 9.5 });
    await act(async () => Promise.resolve());
    expect(play.getAttribute('aria-label')).toBe('gallery.videoReview.pause');
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe(
      'gallery.videoReview.pause'
    );
    const rendersWhilePlaying = renders;
    clock.publish(3.25);
    clock.publish(5.6);
    expect(renders).toBe(rendersWhilePlaying);
    expect(toolbar.dataset['layout']).toBe('balanced');
    expect(toolbar.dataset['transport']).toBe('compact');
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe(
      'gallery.videoReview.pause'
    );

    // Pause again: Play hint resumes with updated paused timestamp.
    playing = false;
    renderView({ time: 5.6, playing: false, resultDuration: 9.5 });
    await act(async () => Promise.resolve());
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe(
      'gallery.videoReview.play\n0:05.60 / 0:12.01'
    );

    // Active playback range preserves range summary + clear without adding a Play time hint.
    renderView({ time: 5.6, playing: false, playbackRange: { start: 1, end: 2 } });
    await act(async () => Promise.resolve());
    expect(toolbar.querySelector('[data-ui="gallery.videoReview.loopSummary"]')).not.toBeNull();
    expect(
      toolbar.querySelector('[aria-label="gallery.videoReview.clearPlaybackRange"]')
    ).not.toBeNull();
    expect(toolbar.querySelector('[data-transport-clock]')).toBeNull();
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe(
      'gallery.videoReview.play'
    );

    // Width recovery restores full transport and removes time hint.
    renderView({ time: 5.6, playing: false, resultDuration: 9.5 });
    resize(1400);
    await act(async () => Promise.resolve());
    expect(toolbar.dataset['layout']).toBe('balanced');
    expect(toolbar.dataset['transport']).toBeUndefined();
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe(
      'gallery.videoReview.play'
    );
  } finally {
    act(() => root.unmount());
    host.remove();
    width.mockRestore();
    content.mockRestore();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it('keeps playback clock typography, width reservation, and alignment consistent across play and pause', async () => {
  const { ReviewPlaybackPresentationClockContext } = await import('./playback-presentation-clock');
  const { createReviewPlaybackPresentationClock } =
    await import('./playback-presentation-clock.test-support');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  let playing = false;
  let renders = 0;
  const clock = createReviewPlaybackPresentationClock(() => playing);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  function View({ compact = false, time }: { compact?: boolean; time: number }) {
    renders++;
    return (
      <div className={compact ? 'sniptale-compact-workspace' : undefined}>
        <ReviewToolbar
          time={time}
          duration={10}
          playing={playing}
          onPlay={vi.fn()}
          onNavigate={vi.fn()}
          onZoom={vi.fn()}
          zoom={1}
          navigation={{ start: 0, end: 10 }}
        />
      </div>
    );
  }
  const render = (compact: boolean, time: number) =>
    act(() =>
      root.render(
        <ReviewPlaybackPresentationClockContext.Provider value={clock}>
          <View compact={compact} time={time} />
        </ReviewPlaybackPresentationClockContext.Provider>
      )
    );
  const now = vi.spyOn(performance, 'now').mockReturnValue(0);
  try {
    for (const compact of [false, true]) {
      playing = false;
      render(compact, 1.23);
      const readout = host.querySelector<HTMLElement>('[role="timer"]')!;
      const spacer = readout.firstElementChild as HTMLElement;
      const value = readout.querySelector<HTMLElement>('.review-playback-clock-value')!;
      expect(readout.classList.contains('review-playback-clock')).toBe(true);
      expect(readout.classList.contains('text-xs')).toBe(false);
      expect(readout.classList.contains('tabular-nums')).toBe(true);
      expect(spacer.classList.contains('invisible')).toBe(true);
      expect(spacer.classList.contains('block')).toBe(true);
      expect(spacer.textContent).toBe('8:88.88 / 0:10.00');
      expect(readout.getAttribute('aria-label')).toBe('0:01.23 / 0:10.00');
      expect(value.textContent).toBe('0:01.23 / 0:10.00');
      expect(value.querySelector('.review-playback-clock-digits')).toBeNull();

      playing = true;
      clock.publish(1.23);
      render(compact, 1.23);
      const digits = value.querySelector<HTMLElement>('.review-playback-clock-digits')!;
      expect(readout.classList.contains('text-xs')).toBe(false);
      expect(spacer.textContent).toBe('8:88.88 / 0:10.00');
      expect(digits.classList.contains('items-center')).toBe(true);
      expect(digits.querySelectorAll('.review-playback-clock-digit')).toHaveLength(5);
      expect(value.lastElementChild?.textContent).toBe(' / 0:10.00');

      const rendersBeforeTick = renders;
      now.mockReturnValue(compact ? 300 : 100);
      clock.publish(2.45);
      expect(renders).toBe(rendersBeforeTick);
      expect(readout.getAttribute('aria-label')).toBe('0:02.45 / 0:10.00');
      const digitStrip = digits.lastElementChild?.firstElementChild as HTMLElement | null;
      expect(digitStrip?.style.transform).toBe('translateY(-50%)');
    }
  } finally {
    now.mockRestore();
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
