// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ReviewTimeline } from './timeline';
vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));

const environment = {
  host: null as HTMLDivElement | null,
  root: null as Root | null,
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
  environment.host = document.createElement('div');
  environment.root = createRoot(environment.host);
});

afterEach(async () => {
  await act(async () => environment.root!.unmount());
  vi.unstubAllGlobals();
});

function renderTimeline(overrides: Partial<Parameters<typeof ReviewTimeline>[0]> = {}) {
  const props: Parameters<typeof ReviewTimeline>[0] = {
    duration: 4,
    time: 2,
    playing: false,
    selection: { kind: 'point', time: 2 },
    annotations: [],
    markers: [],
    onSeek: vi.fn(),
    onSelect: vi.fn(),
    onPlay: vi.fn(),
    onMarker: vi.fn(),
    onComment: vi.fn(),
    ...overrides,
  };
  act(() => environment.root!.render(<ReviewTimeline {...props} />));
  return { props, host: environment.host! };
}

it('clips labels outside the time plane with a separate vertical scroll surface', () => {
  const { host, props } = renderTimeline();
  const labels = host.querySelector<HTMLElement>(
    '[data-ui="gallery.videoReview.trackListViewport"]'
  );
  const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
  expect(labels).not.toBeNull();
  expect(labels!.style.scrollbarWidth).toBe('');
  expect(labels!.firstElementChild?.className).toContain('review-fixed-controls');
  expect(labels!.className).toContain('overflow-y-auto');
  expect(labels!.style.scrollbarGutter).toBe('');
  const header = labels!.querySelector<HTMLElement>('[data-ui="gallery.videoReview.trackHeader"]')!;
  expect(header).not.toBeNull();
  expect(plane.contains(header)).toBe(false);
  act(() => header.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
  expect(props.onSeek).not.toHaveBeenCalled();
  expect(props.onSelect).not.toHaveBeenCalled();
});

it('accepts alternating native scroll input without replaying a delayed mirror', () => {
  const { host, props } = renderTimeline({ busy: true });
  const labels = host.querySelector<HTMLElement>(
    '[data-ui="gallery.videoReview.trackListViewport"]'
  )!;
  const time = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timelineViewport"]')!;
  expect(labels.hasAttribute('inert')).toBe(true);
  labels.scrollTop = 40;
  act(() => labels.dispatchEvent(new Event('scroll')));
  expect(time.scrollTop).toBe(40);
  time.scrollTop = 80;
  act(() => time.dispatchEvent(new Event('scroll')));
  expect(labels.scrollTop).toBe(80);
  act(() => {
    labels.dispatchEvent(new Event('scroll'));
    time.dispatchEvent(new Event('scroll'));
  });
  expect([labels.scrollTop, time.scrollTop]).toEqual([80, 80]);
  expect(host.querySelectorAll('[data-ui="gallery.videoReview.sourceLane"]')).toHaveLength(1);
  renderTimeline({ ...props, busy: false });
  expect(labels.hasAttribute('inert')).toBe(false);
});

it('keeps annotation clearance above the source header instead of inside its selected paint', () => {
  const rectangles = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: HTMLElement) {
      if (this.dataset['ui'] === 'gallery.videoReview.timePlane')
        return new DOMRect(200, 50, 700, 200);
      if (this.dataset['ui'] === 'gallery.videoReview.sourceLane')
        return new DOMRect(200, 120, 700, 48);
      if (this.dataset['reviewTrack'] === 'source') return new DOMRect(200, 120, 700, 48);
      if (this.querySelector('[data-ui="gallery.videoReview.ruler"]'))
        return new DOMRect(200, 50, 700, 52);
      return new DOMRect(0, 0, 800, 0);
    });
  try {
    const { host } = renderTimeline({
      annotations: [{ id: 'note', text: 'Saved note', anchor: { kind: 'point', time: 1 } }],
    });
    const header = host.querySelector<HTMLElement>('[data-review-header-track="source"]')!;
    const time = host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.timelineViewport"]'
    )!;
    const labels = host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.trackListViewport"]'
    )!;
    expect(labels.style.scrollPaddingBlockStart).toBe('52px');
    expect(time.style.scrollPaddingBlockStart).toBe(labels.style.scrollPaddingBlockStart);
    expect(header.parentElement!.style.top).toBe('18px');
    expect(header.parentElement!.style.height).toBe('48px');
    expect(host.querySelector('[data-ui="gallery.videoReview.sourceLane"]')).not.toBeNull();
    expect(host.querySelector('[data-review-track="source"]')).not.toBeNull();
  } finally {
    rectangles.mockRestore();
  }
});

it('does not remeasure track geometry when only playback text changes inside a lane', async () => {
  const { host } = renderTimeline();
  const source = host.querySelector('[data-ui="gallery.videoReview.sourceLane"]')!;
  const label = document.createElement('span');
  label.textContent = '0:01.00';
  source.append(label);
  await act(async () => {});
  const measure = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect');
  measure.mockClear();
  await act(async () => {
    label.textContent = '0:01.10';
  });
  expect(measure).not.toHaveBeenCalled();
  measure.mockRestore();
});

it('applies the 157px + controls floor transiently without contaminating normal label width', async () => {
  const trackControls = (withAdd: boolean) => (
    <div data-ui="gallery.videoReview.trackControls">
      <button type="button" data-ui="gallery.videoReview.trackListWidth">
        Width
      </button>
      <button type="button" data-ui="gallery.videoReview.trackSettings">
        Settings
      </button>
      {withAdd ? (
        <button type="button" data-ui="gallery.videoReview.trackControlsAdd">
          Add
        </button>
      ) : null}
    </div>
  );
  const { host } = renderTimeline({ trackControls: trackControls(false) });
  const panes = () =>
    host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timelinePanes"]')!;
  expect(panes().style.getPropertyValue('--review-label-width')).toBe('129px');

  // Same mounted pane: add +, remove +, re-add +, remove + returns to the 129px base floor.
  renderTimeline({ trackControls: trackControls(true) });
  await act(async () => {});
  expect(panes().style.getPropertyValue('--review-label-width')).toBe('157px');

  renderTimeline({ trackControls: trackControls(false) });
  await act(async () => {});
  expect(panes().style.getPropertyValue('--review-label-width')).toBe('129px');

  renderTimeline({ trackControls: trackControls(true) });
  await act(async () => {});
  expect(panes().style.getPropertyValue('--review-label-width')).toBe('157px');

  renderTimeline({ trackControls: trackControls(false) });
  await act(async () => {});
  expect(panes().style.getPropertyValue('--review-label-width')).toBe('129px');

  // When actual label content exceeds 129px (142px < 157px), high-water stays 142px after + unmounts.
  let labelWidth = 98;
  const scrollWidthSpy = vi
    .spyOn(HTMLElement.prototype, 'scrollWidth', 'get')
    .mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute('data-track-label') ? labelWidth : 0;
    });
  try {
    const label = host.querySelector<HTMLElement>('[data-track-label]')!;
    await act(async () => {
      label.textContent = 'Longer source label';
    });
    expect(panes().style.getPropertyValue('--review-label-width')).toBe('142px');

    renderTimeline({ trackControls: trackControls(true) });
    await act(async () => {});
    expect(panes().style.getPropertyValue('--review-label-width')).toBe('157px');

    renderTimeline({ trackControls: trackControls(false) });
    await act(async () => {});
    expect(panes().style.getPropertyValue('--review-label-width')).toBe('142px');

    // Persistent high-water for actual label content remains 142px if label text later shortens.
    labelWidth = 40;
    await act(async () => {
      label.textContent = 'Short';
    });
    expect(panes().style.getPropertyValue('--review-label-width')).toBe('142px');
  } finally {
    scrollWidthSpy.mockRestore();
  }
});

it('skips redundant timeline pane CSS property writes when measured values are unchanged', async () => {
  const { host } = renderTimeline();
  await act(async () => {});
  const panes = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timelinePanes"]')!;
  expect(panes.style.getPropertyValue('--review-scrollbar-height')).toBe('0px');
  expect(panes.style.getPropertyValue('--review-label-width')).toBe('120px');

  const setProperty = vi.spyOn(panes.style, 'setProperty');
  const label = host.querySelector<HTMLElement>('[data-track-label]')!;
  await act(async () => {
    label.textContent = 'Source';
  });

  expect(setProperty).not.toHaveBeenCalledWith('--review-scrollbar-height', expect.anything());
  expect(setProperty).not.toHaveBeenCalledWith('--review-label-width', expect.anything());

  const scrollWidthSpy = vi
    .spyOn(HTMLElement.prototype, 'scrollWidth', 'get')
    .mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute('data-track-label') ? 98 : 0;
    });
  try {
    await act(async () => {
      label.textContent = 'Longer source label';
    });
    expect(setProperty).toHaveBeenCalledWith('--review-label-width', '142px');
    expect(panes.style.getPropertyValue('--review-label-width')).toBe('142px');
  } finally {
    scrollWidthSpy.mockRestore();
  }
});

it('reserves space for row visibility and lock controls only while they are mounted', async () => {
  const { host } = renderTimeline();
  await act(async () => {});
  const panes = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timelinePanes"]')!;
  const header = host.querySelector<HTMLElement>('[data-review-header-track="source"]')!;
  const label = header.querySelector<HTMLElement>('[data-track-label]')!;
  Object.defineProperty(label, 'scrollWidth', { value: 98 });
  const controls = ['data-review-row-visibility', 'data-review-track-locked'].map((name) => {
    const button = document.createElement('button');
    button.setAttribute(name, 'false');
    Object.defineProperty(button, 'offsetWidth', { value: 22 });
    return button;
  });
  await act(async () => {
    header.append(...controls);
  });
  expect(panes.style.getPropertyValue('--review-label-width')).toBe('194px');
  await act(async () => {
    controls.forEach((button) => button.remove());
  });
  expect(panes.style.getPropertyValue('--review-label-width')).toBe('142px');
});

it('keeps the ruler aligned to horizontal scroll independently of vertical travel', async () => {
  const { host } = renderTimeline();
  const viewport = host.querySelector<HTMLElement>(
    '[data-ui="gallery.videoReview.timelineViewport"]'
  )!;
  const ruler = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.rulerRow"]')!;
  for (const [left, top] of [
    [37, 0],
    [37, 113],
    [0, 113],
  ] as const) {
    await act(async () => {
      viewport.scrollLeft = left;
      viewport.scrollTop = top;
      viewport.dispatchEvent(new Event('scroll'));
    });
    expect(ruler.style.translate).toBe(`${-left}px`);
  }
});

it('aligns the replacement ruler after switching sources in a mounted timeline', async () => {
  const { host } = renderTimeline({ sourceId: 'first' });
  const viewport = host.querySelector<HTMLElement>(
    '[data-ui="gallery.videoReview.timelineViewport"]'
  )!;
  const ruler = () => host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.rulerRow"]')!;
  const previous = ruler();
  renderTimeline({ sourceId: 'second' });
  await act(async () => {});
  expect(ruler()).not.toBe(previous);
  await act(async () => {
    viewport.scrollLeft = 64;
    viewport.dispatchEvent(new Event('scroll'));
  });
  expect(ruler().style.translate).toBe('-64px');
});

it('reserves the ruler once without adding padding to the sticky header scrollport', () => {
  const rect = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: HTMLElement) {
      return new DOMRect(
        0,
        0,
        800,
        this.querySelector('[data-ui="gallery.videoReview.ruler"]') ? 36 : 0
      );
    });
  try {
    const { host } = renderTimeline();
    const viewport = host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.trackListViewport"]'
    )!;
    const pinned = viewport.querySelector<HTMLElement>('[data-review-track-group="pinned"]')!;
    expect(viewport.style.paddingTop).toBe('');
    expect(pinned.style.marginTop).toBe('36px');
  } finally {
    rect.mockRestore();
  }
});
