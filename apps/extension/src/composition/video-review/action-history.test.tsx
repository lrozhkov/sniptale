// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ReviewActionHistory } from './action-history';
import { ReviewInspectorPresentation } from './inspector-sections';
import { ReviewClickOverlay } from './click-animation-overlay';
import { REVIEW_KEY_DEFAULT } from '../../features/video/project/action-feedback/key-animation';
import { REVIEW_CLICK_DEFAULT } from '../../features/video/review/advanced/click-animation';
import { reviewActionAudioRefKey } from '../../features/video/review/advanced/action-audio';
import type { ReviewTelemetryMarker } from '../../features/video/review/telemetry';

it('distinguishes empty capture, missing coverage and unavailable history without cursor', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    for (const pointer of ['available', 'unavailable', 'unknown'] as const) {
      act(() =>
        root.render(
          <ReviewActionHistory
            markers={[]}
            animations={[]}
            busy={false}
            captureCapabilities={{
              version: 1,
              pointer,
              keyboard: 'available',
              wheel: 'unavailable',
              coverage: 'document',
            }}
            onChange={vi.fn()}
            onSelect={vi.fn()}
          />
        )
      );
      const rows = host.querySelectorAll('[data-history-coverage-family]');
      expect(Array.from(rows, (row) => row.getAttribute('data-history-coverage-family'))).toEqual([
        'keyboard',
        'mouse',
      ]);
      expect(rows[0]?.getAttribute('data-history-coverage')).toBe('available');
      expect(rows[1]?.getAttribute('data-history-coverage')).toBe(pointer);
      const suffix =
        pointer === 'available' ? 'Empty' : pointer === 'unavailable' ? 'Unavailable' : 'Unknown';
      expect(rows[1]?.textContent).toContain(`gallery.videoReview.historyCapture${suffix}`);
      expect(host.querySelector('[aria-label="gallery.videoReview.historySearch"]')).toBeNull();
      expect(host.querySelector('[aria-label="gallery.videoReview.historyConfigure"]')).toBeNull();
    }
    act(() =>
      root.render(
        <ReviewActionHistory
          family="keyboard"
          markers={[]}
          animations={[]}
          busy={false}
          captureCapabilities={{
            version: 1,
            pointer: 'unavailable',
            keyboard: 'available',
            wheel: 'unavailable',
            coverage: 'document',
          }}
          onChange={vi.fn()}
          onSelect={vi.fn()}
        />
      )
    );
    const keyRows = host.querySelectorAll('[data-history-coverage-family]');
    expect(keyRows).toHaveLength(1);
    expect(keyRows[0]?.getAttribute('data-history-coverage-family')).toBe('keyboard');
    expect(keyRows[0]?.textContent).toBe('gallery.videoReview.historyCaptureEmpty');
    expect(host.querySelector('[data-history-coverage-note="document"]')?.textContent).toBe(
      'gallery.videoReview.historyKeyboardCoverage'
    );
    act(() =>
      root.render(
        <ReviewActionHistory
          family="mouse"
          markers={[]}
          animations={[]}
          busy={false}
          onChange={vi.fn()}
          onSelect={vi.fn()}
        />
      )
    );
    const mouseRows = host.querySelectorAll('[data-history-coverage-family]');
    expect(mouseRows).toHaveLength(1);
    expect(mouseRows[0]?.getAttribute('data-history-coverage-family')).toBe('mouse');
    expect(mouseRows[0]?.getAttribute('data-history-coverage')).toBe('unknown');
    expect(mouseRows[0]?.textContent).toBe('gallery.videoReview.historyCaptureUnknown');
    expect(host.querySelector('[data-history-coverage-note]')).toBeNull();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('filters recorded mouse buttons and gesture duration while keeping wheel distinct from scroll', async () => {
  const { queryHistory } = await import('./action-history-filters');
  const markers: ReviewTelemetryMarker[] = [
    {
      ref: { kind: 'action', id: 'left-hold' },
      eventType: 'HOLD',
      start: 1,
      end: 4,
      mouseButton: 0,
      gesture: { id: 'g', type: 'hold', button: 0, downTime: 1, upTime: 4, completion: 'released' },
    },
    {
      ref: { kind: 'action', id: 'right-click' },
      eventType: 'CLICK',
      target: 'Save',
      start: 2,
      end: 2.1,
      mouseButton: 2,
    },
    { ref: { kind: 'action', id: 'wheel' }, eventType: 'WHEEL', start: 3, end: 3.5 },
    { ref: { kind: 'action', id: 'scroll' }, eventType: 'SCROLL', start: 3, end: 3.5 },
    { ref: { kind: 'action', id: 'key' }, eventType: 'KEY', start: 2, end: 2.5 },
  ];
  const query = (patch: Record<string, string | number> = {}) =>
    queryHistory(
      markers,
      new Map(),
      { query: '', type: 'all', targetType: 'all', status: 'all', longer: 0, ...patch },
      [],
      new Map()
    ).filtered.map(({ ref }) => ref.id);
  expect(query({ type: 'mouse', button: '0', longer: 2 })).toEqual(['left-hold']);
  expect(query({ type: 'WHEEL' })).toEqual(['wheel']);
  expect(query({ type: 'SCROLL' })).toEqual(['scroll']);
  expect(query({ type: 'keyboard', button: '0' })).toEqual(['key']);

  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    act(() =>
      root.render(
        <ReviewActionHistory
          family="mouse"
          markers={markers}
          animations={[]}
          busy={false}
          onChange={vi.fn()}
          onSelect={vi.fn()}
        />
      )
    );
    act(() =>
      host
        .querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.historyFilters"]')!
        .click()
    );
    const type = host.querySelector<HTMLSelectElement>(
      '[aria-label="gallery.videoReview.historyType"]'
    )!;
    const select = (value: string) =>
      act(() => {
        type.value = value;
        type.dispatchEvent(new Event('change', { bubbles: true }));
      });
    select('HOLD');
    expect(host.querySelectorAll('li')).toHaveLength(1);
    expect(host.querySelector('li')?.getAttribute('data-history-item')).toBe('action:left-hold');
    expect(host.querySelector('[aria-label="gallery.videoReview.historyLonger"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="gallery.videoReview.historyElement"]')).toBeNull();
    select('clicks');
    expect(host.querySelectorAll('li')).toHaveLength(1);
    expect(host.querySelector('li')?.getAttribute('data-history-item')).toBe('action:right-click');
    expect(host.querySelector('[aria-label="gallery.videoReview.historyElement"]')).not.toBeNull();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('selects point-free clicks and typing independently when their opaque IDs match', async () => {
  const { queryHistory } = await import('./action-history-filters');
  const markers = [
    { ref: { kind: 'action' as const, id: 'same' }, eventType: 'CLICK', start: 1, end: 1 },
    { ref: { kind: 'signal' as const, id: 'same' }, eventType: 'typing', start: 2, end: 5 },
    { ref: { kind: 'signal' as const, id: 'idle' }, eventType: 'cursor-idle', start: 2, end: 5 },
  ];
  const selected = [reviewActionAudioRefKey({ kind: 'signal', id: 'same' })];
  const filters = { query: '', type: 'all', targetType: 'all', status: 'all', longer: 0 };
  const result = queryHistory(markers, new Map(), filters, selected, new Map());
  expect(result.ids).toEqual(selected);
  expect(result.matching).toEqual(
    new Set([reviewActionAudioRefKey({ kind: 'action', id: 'same' }), ...selected])
  );
  expect(result.checked).toBe(1);
  expect(
    queryHistory(
      markers,
      new Map(),
      { ...filters, type: 'typing', status: 'selected' },
      selected,
      new Map()
    ).filtered
  ).toEqual([markers[1]]);
});

vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));

// Exercise presentation field contracts; real shared controls are covered by the browser flow.
vi.mock('../../ui/compact-inspector-controls', () => ({
  SearchField: (p: { label: string; value: string; onChange(value: string): void }) => (
    <input aria-label={p.label} value={p.value} onChange={(e) => p.onChange(e.target.value)} />
  ),
  SelectField: (p: {
    label: string;
    value: string;
    options: { value: string; label: string }[];
    onChange(value: string): void;
  }) => (
    <select aria-label={p.label} value={p.value} onChange={(e) => p.onChange(e.target.value)}>
      <option value="" />
      {p.options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
  CompactSelect: (p: {
    'aria-label': string;
    value: string;
    options: { value: string; label: string }[];
    onChange(value: string): void;
  }) => (
    <select
      aria-label={p['aria-label']}
      value={p.value}
      onChange={(e) => p.onChange(e.target.value)}
    >
      <option value="" />
      {p.options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
  NumericRow: (p: {
    label: string;
    value: number | null;
    onPreviewValue(value: number): void;
    onCommitValue(value: number): void;
  }) => (
    <input
      type="number"
      aria-label={p.label}
      value={p.value ?? ''}
      onChange={(e) => {
        p.onPreviewValue(Number(e.target.value));
        p.onCommitValue(Number(e.target.value));
      }}
    />
  ),
  ColorField: (p: { label: string; value: string; onChange(value: string): void }) => (
    <input aria-label={p.label} value={p.value} onChange={(e) => p.onChange(e.target.value)} />
  ),
  CheckboxField: (p: {
    label: string;
    value: boolean;
    indeterminate?: boolean;
    disabled?: boolean;
    title?: string;
    className?: string;
    onChange(value: boolean): void;
  }) => (
    <input
      type="checkbox"
      aria-label={p.label}
      title={p.title}
      className={p.className}
      checked={p.value}
      disabled={p.disabled}
      ref={(node) => {
        if (node) node.indeterminate = p.indeterminate ?? false;
      }}
      onChange={(e) => p.onChange(e.target.checked)}
    />
  ),
}));

it('keeps batch edits explicit across filters, mixed fields and event navigation', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onChange = vi.fn();
  const onSelect = vi.fn();
  const markers = Array.from({ length: 55 }, (_, i) => ({
    ref: { kind: 'action' as const, id: `c${i}` },
    eventType: 'CLICK',
    start: i,
    end: i,
    target: `Target ${i}`,
    focusPoint: { x: 0.5, y: 0.5 },
  }));
  const render = (animated = false, busy = false) =>
    act(() =>
      root.render(
        <ReviewActionHistory
          markers={[
            ...markers,
            { ref: { kind: 'action', id: 'unlocated' }, eventType: 'CLICK', start: 55, end: 55 },
            { ref: { kind: 'signal', id: 'idle' }, eventType: 'static-frame', start: 56, end: 58 },
            {
              ref: { kind: 'signal', id: 'typing' },
              eventType: 'typing',
              target: 'Search field',
              start: 60,
              end: 66,
            },
          ]}
          animations={
            animated
              ? [{ ...REVIEW_CLICK_DEFAULT, id: 'c0', effect: 'ripple', color: '#ff0000ff' }]
              : []
          }
          busy={busy}
          onChange={onChange}
          onSelect={onSelect}
        />
      )
    );
  const click = (key: string) =>
    act(() =>
      host.querySelector<HTMLButtonElement>(`[aria-label="gallery.videoReview.${key}"]`)!.click()
    );
  const change = (key: string, value: string) =>
    act(() => {
      const node = host.querySelector<HTMLElement>(
        `[aria-label="gallery.videoReview.${key}"]:not([role="tab"])`
      )!;
      if (!(node instanceof HTMLInputElement) && !(node instanceof HTMLSelectElement)) {
        const option = [...node.querySelectorAll<HTMLButtonElement>('button')].find(
          (button) => button.textContent === `gallery.videoReview.click_${value}`
        );
        expect(option).toBeDefined();
        option!.click();
        return;
      }
      const proto =
        node instanceof HTMLSelectElement
          ? HTMLSelectElement.prototype
          : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(node, value);
      node.dispatchEvent(
        new Event(node instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })
      );
    });
  try {
    render();
    expect(host.querySelector('ol')?.getAttribute('aria-label')).toBe(
      'gallery.videoReview.telemetry'
    );
    expect(host.querySelectorAll('li')).toHaveLength(50);
    click('historyMore');
    expect(host.querySelectorAll('li')).toHaveLength(57);
    expect(
      host.querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.historyConfigure"]')
        ?.disabled
    ).toBe(true);
    act(() => host.querySelector<HTMLInputElement>('li input[type="checkbox"]')!.click());
    change('historySearch', 'Target 1');
    click('historySelectAll');
    expect(host.textContent).toContain('gallery.videoReview.historyHiddenSelected');
    click('historySelectAll');
    click('historyConfigure');
    expect(document.activeElement?.getAttribute('aria-label')).toBe(
      'gallery.videoReview.historyBack'
    );
    expect(host.textContent).toContain('gallery.videoReview.historyHiddenSelected: 1');
    expect(host.querySelector('[data-section="click:animation"]')).not.toBeNull();
    change('clickEffect', 'ripple');
    expect(onChange).toHaveBeenLastCalledWith(['c0'], { effect: 'ripple' });
    click('historyBack');
    expect(document.activeElement?.getAttribute('aria-label')).toBe(
      'gallery.videoReview.historyConfigure'
    );
    click('historySearchClear');
    expect(
      host.querySelector<HTMLInputElement>('[aria-label="gallery.videoReview.historySelectAll"]')!
        .indeterminate
    ).toBe(true);
    change('historyStatus', 'selected');
    expect(host.querySelectorAll('li')).toHaveLength(1);
    change('historyStatus', 'all');
    click('historyClear');
    render(false, true);
    click('historySelectAll');
    expect(
      host.querySelector<HTMLInputElement>('[aria-label="gallery.videoReview.historySelectAll"]')!
        .checked
    ).toBe(false);
    render();
    click('historyMore');
    click('historySelectAll');
    expect(host.querySelector('[data-ui="gallery.videoReview.clickFields"]')).toBeNull();
    click('historyConfigure');
    expect(host.querySelector('ol')).toBeNull();
    expect(host.querySelector('[data-section="click:animation"]')).not.toBeNull();
    change('clickEffect', 'ripple');
    expect(onChange).toHaveBeenLastCalledWith(
      markers.map((m) => m.ref.id),
      { effect: 'ripple' }
    );
    render(true);
    expect(host.textContent).toContain('gallery.videoReview.clickMixed');
    act(() =>
      host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-click:timing"]')!.click()
    );
    change('clickBefore', '50');
    expect(onChange).toHaveBeenLastCalledWith(expect.any(Array), { before: 0.05 });
    act(() =>
      host
        .querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-click:position"]')!
        .click()
    );
    change('clickX', '10');
    expect(onChange).toHaveBeenLastCalledWith(expect.any(Array), { x: 0.1 });
    act(() =>
      host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-click:timing"]')!.click()
    );
    change('clickEasing', 'linear');
    expect(onChange).toHaveBeenLastCalledWith(expect.any(Array), { easing: 'linear' });
    act(() =>
      host
        .querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-click:appearance"]')!
        .click()
    );
    change('clickColor', '#00ff00');
    expect(onChange).toHaveBeenLastCalledWith(expect.any(Array), { color: '#00ff00', opacity: 1 });
    click('selectionReset');
    expect(onChange).toHaveBeenLastCalledWith(expect.any(Array), null);
    click('historyBack');
    expect(host.querySelectorAll('li')).toHaveLength(57);
    click('historyClear');
    act(() => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    act(() => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    change('historyStatus', 'animated');
    expect(host.querySelectorAll('li')).toHaveLength(1);
    act(() => host.querySelector<HTMLButtonElement>('li button')!.click());
    expect(onSelect).toHaveBeenCalledWith(markers[0]);
    change('historyStatus', 'all');
    change('historyType', 'clicks');
    expect(host.querySelectorAll('li')).toHaveLength(50);
    change('historySearch', 'not found');
    expect(host.textContent).toContain('gallery.videoReview.historyEmpty');
    expect(
      host.querySelector<HTMLInputElement>('[aria-label="gallery.videoReview.historySelectAll"]')!
        .disabled
    ).toBe(true);
    click('historySearchClear');
    expect(host.querySelector('option[value="static-frame"]')).toBeNull();
    change('historyType', 'typing');
    change('historyLonger', '5');
    expect(host.querySelectorAll('li')).toHaveLength(1);
    expect(host.querySelector('li')!.textContent).toContain('Search field');
    expect(host.querySelector('li input[type="checkbox"]')).not.toBeNull();
    act(() => host.querySelector<HTMLButtonElement>('li button')!.click());
    expect(onSelect).toHaveBeenLastCalledWith(expect.objectContaining({ eventType: 'typing' }));
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('paints only active click cues and removes the live canvas outside their lifetime', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const context = {
    clearRect: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    clip: vi.fn(),
    arc: vi.fn(),
    stroke: vi.fn(),
  };
  const get = vi
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockReturnValue(context as unknown as CanvasRenderingContext2D);
  const host = document.createElement('div');
  const root = createRoot(host);
  const rect = { x: 0, y: 0, width: 640, height: 360 };
  const cues = [
    {
      settings: { ...REVIEW_CLICK_DEFAULT, effect: 'ripple' as const },
      point: { x: 0.5, y: 0.5 },
      anchor: 1,
      start: 1,
      end: 1.6,
    },
  ];
  try {
    act(() =>
      root.render(
        <ReviewClickOverlay
          cues={cues}
          time={1.1}
          output={rect}
          video={rect}
          sourceWidth={640}
          clip={{ rect, radius: 0 }}
        />
      )
    );
    expect(context.stroke).toHaveBeenCalledOnce();
    expect(host.querySelector('canvas')).not.toBeNull();
    act(() =>
      root.render(
        <ReviewClickOverlay
          time={2}
          output={rect}
          video={undefined}
          sourceWidth={640}
          clip={undefined}
        />
      )
    );
    expect(host.querySelector('canvas')).toBeNull();
  } finally {
    act(() => root.unmount());
    get.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('keeps legacy transparency visible in the color field and removes its multiplier on color edit', async () => {
  const { ReviewClickFields } = await import('./click-animation-fields');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const change = vi.fn();
  try {
    act(() =>
      root.render(
        <ReviewClickFields
          values={[{ ...REVIEW_CLICK_DEFAULT, effect: 'ripple', color: '#ff000080', opacity: 0.5 }]}
          onChange={change}
        />
      )
    );
    act(() =>
      host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-appearance"]')!.click()
    );
    const color = host.querySelector<HTMLInputElement>(
      '[aria-label="gallery.videoReview.clickColor"]'
    )!;
    expect(color.value).toBe('#ff000040');
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        color,
        '#00ff0080'
      );
      color.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(change).toHaveBeenCalledExactlyOnceWith({ color: '#00ff0080', opacity: 1 });
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('refreshes a paused lens when its target frame finishes decoding without a React update', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const context = {
    clearRect: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    arc: vi.fn(),
    moveTo: vi.fn(),
    stroke: vi.fn(),
    fill: vi.fn(),
    drawImage: vi.fn(),
  };
  const get = vi
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockReturnValue(context as unknown as CanvasRenderingContext2D);
  const source = document.createElement('video');
  let readyState = 1;
  Object.defineProperty(source, 'readyState', { get: () => readyState });
  const host = document.createElement('div');
  const root = createRoot(host);
  const rect = { x: 0, y: 0, width: 640, height: 360 };
  try {
    act(() =>
      root.render(
        <ReviewClickOverlay
          cues={[
            {
              settings: { ...REVIEW_CLICK_DEFAULT, effect: 'magnify' },
              point: { x: 0.5, y: 0.5 },
              anchor: 1,
              start: 0.5,
              end: 1.6,
            },
          ]}
          time={1}
          output={rect}
          video={rect}
          sourceWidth={640}
          clip={{ rect, radius: 0 }}
          getFrame={() => source}
        />
      )
    );
    expect(context.drawImage).not.toHaveBeenCalled();
    readyState = 2;
    act(() => source.dispatchEvent(new Event('loadeddata')));
    expect(context.drawImage).toHaveBeenCalledOnce();
    act(() => source.dispatchEvent(new Event('seeked')));
    expect(context.drawImage).toHaveBeenCalledTimes(2);
    act(() => root.unmount());
    source.dispatchEvent(new Event('seeked'));
    expect(context.drawImage).toHaveBeenCalledTimes(2);
  } finally {
    get.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('preserves the filtered keyboard selection and shortcut sample across inspector views', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const markers: ReviewTelemetryMarker[] = [
    {
      ref: { kind: 'signal', id: 'key' },
      eventType: 'KEY_HOLD',
      keyboardHold: true,
      start: 1,
      end: 3,
    },
    { ref: { kind: 'action', id: 'key' }, eventType: 'KEY', target: 'Ctrl+S', start: 2, end: 2 },
  ];
  const render = (view: 'all' | 'sections') =>
    act(() =>
      root.render(
        <ReviewInspectorPresentation section="track" value={view}>
          <ReviewActionHistory
            family="keyboard"
            markers={markers}
            activeRef={markers[1]!.ref}
            animations={[]}
            keyAnimations={[{ ...REVIEW_KEY_DEFAULT, id: 'key', enabled: true }]}
            busy={false}
            onChange={vi.fn()}
            onSelect={vi.fn()}
          />
        </ReviewInspectorPresentation>
      )
    );
  const click = (key: string) =>
    act(() =>
      host.querySelector<HTMLElement>(`[aria-label="gallery.videoReview.${key}"]`)!.click()
    );
  const display = () => host.querySelector('[data-section="key:display"]')!.closest('details')!;
  const toggle = () =>
    act(() => {
      display().querySelector('summary')!.click();
      display().dispatchEvent(new Event('toggle'));
    });
  try {
    render('all');
    expect(host.querySelectorAll('li .lucide-keyboard')).toHaveLength(2);
    expect(host.querySelectorAll('li [aria-current="true"]')).toHaveLength(1);
    expect(host.querySelector('li [aria-current="true"]')?.textContent).toContain('Ctrl+S');
    click('historyFilters');
    const type = host.querySelector<HTMLSelectElement>(
      '[aria-label="gallery.videoReview.historyType"]'
    )!;
    act(() => {
      type.value = 'KEY';
      type.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(host.querySelector('[aria-label="gallery.videoReview.historyLonger"]')).toBeNull();
    click('historySelectAll');
    click('historyConfigure');
    expect(display().querySelector('kbd')?.textContent).toBe('Ctrl+S');
    toggle();
    render('sections');
    expect(host.querySelector('[data-section="key:display"] kbd')?.textContent).toBe('Ctrl+S');
    render('all');
    expect(display().open).toBe(false);
    toggle();
    expect(display().open).toBe(true);
    click('historyBack');
    expect(host.querySelectorAll('li')).toHaveLength(1);
    expect(host.querySelector<HTMLInputElement>('li input')!.checked).toBe(true);
    expect(document.activeElement?.getAttribute('aria-label')).toBe(
      'gallery.videoReview.historyConfigure'
    );
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('scopes lens and gesture edits separately while retaining one shared sound selection', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const onChange = vi.fn();
  const onAudioChange = vi.fn();
  const point = { x: 0.4, y: 0.6 };
  const markers: ReviewTelemetryMarker[] = [
    {
      ref: { kind: 'action', id: 'click' },
      eventType: 'CLICK',
      start: 1,
      end: 1.1,
      focusPoint: point,
      gesture: {
        id: 'c',
        type: 'click',
        button: 0,
        downTime: 1,
        upTime: 1.1,
        completion: 'released',
      },
    },
    ...['drag', 'path-only'].map((id, index) => ({
      ref: { kind: 'action' as const, id },
      eventType: 'DRAG',
      start: 2 + index,
      end: 3 + index,
      ...(index ? {} : { focusPoint: point }),
      gesture: {
        id,
        type: 'drag',
        button: 0,
        downTime: 2 + index,
        upTime: 3 + index,
        completion: 'released',
        path: [{ ...point, time: 2 + index }],
      },
    })),
  ];
  const click = (key: string) =>
    act(() =>
      host.querySelector<HTMLElement>(`[aria-label="gallery.videoReview.${key}"]`)!.click()
    );
  try {
    act(() =>
      root.render(
        <ReviewInspectorPresentation section="history" value="all">
          <ReviewActionHistory
            markers={markers}
            animations={[]}
            busy={false}
            onChange={onChange}
            onAudioChange={onAudioChange}
            onSelect={vi.fn()}
          />
        </ReviewInspectorPresentation>
      )
    );
    click('historySelectAll');
    click('historyConfigure');
    const lens = [...host.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent === 'gallery.videoReview.click_magnify'
    )!;
    act(() => lens.click());
    expect(onChange).toHaveBeenCalledExactlyOnceWith(
      ['click'],
      expect.objectContaining({ effect: 'magnify' })
    );
    click('gestureFeedback');
    expect(onChange).toHaveBeenLastCalledWith(['drag', 'path-only'], { effect: 'press' });
    expect(host.querySelectorAll('[data-section="action-audio"]')).toHaveLength(1);
    click('actionAudioReset');
    expect(onAudioChange).toHaveBeenCalledExactlyOnceWith(
      markers.map(({ ref }) => ({ ref, family: 'mouse', recorded: true })),
      null
    );
    click('selectionReset');
    expect(onChange).toHaveBeenLastCalledWith(['click', 'drag', 'path-only'], null);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('configures recorded keys without pointer locations, separately from selected clicks', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'),
    root = createRoot(host);
  const onChange = vi.fn(),
    onKeyChange = vi.fn();
  const render = (view: 'sections' | 'all', clicksEnabled = true) =>
    act(() =>
      root.render(
        <ReviewInspectorPresentation section="history" value={view}>
          <ReviewActionHistory
            markers={[
              {
                ref: { kind: 'action', id: 'key' },
                eventType: 'KEY',
                target: 'Ctrl+C',
                start: 1,
                end: 1.55,
              },
              {
                ref: { kind: 'action', id: 'click' },
                eventType: 'CLICK',
                start: 2,
                end: 2,
                focusPoint: { x: 0.5, y: 0.5 },
              },
            ]}
            animations={
              clicksEnabled ? [{ ...REVIEW_CLICK_DEFAULT, id: 'click', effect: 'ripple' }] : []
            }
            keyAnimations={[{ ...REVIEW_KEY_DEFAULT, id: 'key', enabled: true }]}
            busy={false}
            onChange={onChange}
            onKeyChange={onKeyChange}
            onSelect={() => undefined}
          />
        </ReviewInspectorPresentation>
      )
    );
  try {
    render('sections');
    expect(host.querySelectorAll('li input')).toHaveLength(2);
    act(() =>
      host
        .querySelector<HTMLInputElement>('[aria-label="gallery.videoReview.historySelectAll"]')!
        .click()
    );
    act(() =>
      host
        .querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.historyConfigure"]')!
        .click()
    );
    expect(host.querySelector('[data-ui="gallery.videoReview.clickFields"]')).not.toBeNull();
    expect(host.querySelectorAll('[data-ui="gallery.videoReview.inspectorSections"]')).toHaveLength(
      1
    );
    expect(host.textContent).toContain('gallery.videoReview.historyClicks');
    expect(host.textContent).toContain('gallery.videoReview.historyKeys');
    const sectionTab = (id: string) =>
      host.querySelector<HTMLButtonElement>(`[role="tab"][aria-controls$="-${id}"]`)!;
    expect(
      sectionTab('click:animation').querySelector('svg')?.classList.contains('lucide-waves')
    ).toBe(true);
    expect(
      sectionTab('key:display').querySelector('svg')?.classList.contains('lucide-keyboard')
    ).toBe(true);
    for (const group of ['appearance', 'timing', 'position']) {
      expect(sectionTab(`click:${group}`)).not.toBeNull();
      expect(sectionTab(`key:${group}`)).not.toBeNull();
    }
    expect(sectionTab('click:actions')).toBeNull();
    expect(sectionTab('key:actions')).toBeNull();
    expect(host.querySelectorAll('[role="tabpanel"]')).toHaveLength(1);
    act(() => sectionTab('key:display').click());
    render('all', false);
    const columns = host.querySelectorAll('.review-inspector-section-column');
    expect(columns[0]?.querySelectorAll('[data-section]')).toHaveLength(1);
    const keyboard = columns[1]?.querySelector('[data-section="key:display"]');
    expect(keyboard?.querySelector('kbd')?.textContent).toBe('Ctrl+C');
    render('all');
    expect(columns[0]?.querySelector('[data-section="click:position"]')).not.toBeNull();
    expect(host.querySelector('[data-section="key:display"]')).toBe(keyboard);
    render('sections');
    expect(sectionTab('key:display').getAttribute('aria-selected')).toBe('true');
    const display = host.querySelector(
      '[role="radiogroup"][aria-label="gallery.videoReview.keyDisplay"]'
    )!;
    act(() =>
      display.querySelector<HTMLButtonElement>('[role="radio"][data-effect="slide"]')!.click()
    );
    expect(onKeyChange).toHaveBeenCalledExactlyOnceWith(['key'], {
      enabled: true,
      style: { entrance: 'slide' },
    });
    expect(onChange).not.toHaveBeenCalled();
    act(() =>
      host
        .querySelector<HTMLButtonElement>(
          '[data-section="actions"] [aria-label="gallery.videoReview.selectionReset"]'
        )!
        .click()
    );
    expect(onKeyChange).toHaveBeenLastCalledWith(['key'], null);
    expect(onChange).toHaveBeenCalledExactlyOnceWith(['click'], null);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('filters click targets without hiding recovery controls on an empty result', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  act(() =>
    root.render(
      <ReviewActionHistory
        markers={[
          {
            ref: { kind: 'action', id: 'button' },
            eventType: 'CLICK',
            start: 1,
            end: 1,
            target: 'Save',
            targetSemantics: { kind: 'button', source: 'html' },
          },
          {
            ref: { kind: 'action', id: 'input' },
            eventType: 'CLICK',
            start: 2,
            end: 2,
            target: 'Name',
            targetSemantics: { kind: 'text-field', source: 'html' },
          },
          { ref: { kind: 'signal', id: 'typing' }, eventType: 'typing', start: 3, end: 5 },
        ]}
        animations={[]}
        busy={false}
        onChange={vi.fn()}
        onSelect={vi.fn()}
      />
    )
  );
  const change = (key: string, value: string) =>
    act(() => {
      const select = host.querySelector<HTMLSelectElement>(
        `[aria-label="gallery.videoReview.${key}"]`
      )!;
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
  try {
    change('targetType', 'button');
    expect(host.querySelectorAll('li')).toHaveLength(1);
    expect(host.querySelector('li')?.textContent).toContain('Save');
    expect(host.querySelector('[aria-label="gallery.videoReview.historyLonger"]')).toBeNull();
    const elements = host.querySelector<HTMLSelectElement>(
      '[aria-label="gallery.videoReview.historyElement"]'
    )!;
    expect(Array.from(elements.options, (option) => option.value).filter(Boolean)).toEqual([
      'Save',
    ]);
    change('historyElement', 'Save');
    change('targetType', 'text-field');
    expect(elements.value).toBe('');
    expect(Array.from(elements.options, (option) => option.value).filter(Boolean)).toEqual([
      'Name',
    ]);
    expect(host.querySelector('li')?.textContent).toContain('Name');
    change('targetType', 'button');
    change('historyStatus', 'animated');
    expect(host.querySelectorAll('li')).toHaveLength(0);
    expect(host.querySelector('[aria-label="gallery.videoReview.targetType"]')).not.toBeNull();
    change('historyStatus', 'all');
    change('targetType', 'all');
    expect(host.querySelectorAll('li')).toHaveLength(3);
  } finally {
    act(() => root.unmount());
  }
});

it('ignores incompatible retained filters and hides recorded cursor trajectory markers', async () => {
  const { queryHistory } = await import('./action-history-filters');
  const markers = [
    { ref: { kind: 'action' as const, id: 'wheel' }, eventType: 'WHEEL', start: 1, end: 4 },
    { ref: { kind: 'signal' as const, id: 'idle' }, eventType: 'cursor-idle', start: 1, end: 4 },
    { ref: { kind: 'cursor' as const, id: 'path' }, eventType: 'CURSOR', start: 1, end: 4 },
    {
      ref: { kind: 'action' as const, id: 'key' },
      eventType: 'KEY',
      target: 'Ctrl+C',
      start: 5,
      end: 5,
    },
  ];
  const retained = {
    query: '',
    type: 'WHEEL',
    targetType: 'button' as const,
    status: 'animated' as const,
    longer: 0,
  };
  expect(
    queryHistory(markers, new Map(), retained, [], new Map()).filtered.map((m) => m.ref.id)
  ).toEqual(['wheel']);
  expect(
    queryHistory(
      markers,
      new Map(),
      { ...retained, type: 'all', status: 'all' },
      [],
      new Map()
    ).filtered.map((m) => m.ref.id)
  ).toEqual(['wheel', 'key']);
  expect(
    queryHistory(
      markers,
      new Map(),
      { ...retained, type: 'KEY', status: 'all', longer: 2 },
      [],
      new Map()
    ).filtered.map((m) => m.ref.id)
  ).toEqual(['key']);
});

it('filters concrete targets and clears only incompatible dependent criteria', async () => {
  const { queryHistory } = await import('./action-history-filters');
  const click = (id: string, target: string, kind: 'button' | 'text-field') => ({
    ref: { kind: 'action' as const, id },
    eventType: 'CLICK',
    start: 1,
    end: 1,
    target,
    targetSemantics: { kind, source: 'html' as const },
    focusPoint: { x: 0.5, y: 0.5 },
  });
  const markers = [
    click('save', 'Save', 'button'),
    click('export', 'Export', 'button'),
    click('input', 'Save', 'text-field'),
    click('all', 'all', 'button'),
    { ref: { kind: 'signal' as const, id: 'idle' }, eventType: 'static-frame', start: 2, end: 6 },
  ];
  const filters = {
    query: '',
    type: 'all',
    targetType: 'button',
    element: 'Save',
    status: 'all',
    longer: 5,
  };
  const query = (patch: Partial<typeof filters> = {}) =>
    queryHistory(markers, new Map(), { ...filters, ...patch }, [], new Map());
  expect(query().filtered.map((m) => m.ref.id)).toEqual(['save']);
  expect(query().elementMarkers.map((m) => m.ref.id)).toEqual(['save', 'export', 'all']);
  expect(query({ element: 'all' }).filtered.map((m) => m.ref.id)).toEqual(['all']);
  expect(
    query({ targetType: 'text-field', element: 'Export' }).filtered.map((m) => m.ref.id)
  ).toEqual(['input']);
  expect(query({ type: 'static-frame', longer: 2 }).filtered.map((m) => m.ref.id)).toEqual([]);
  expect(query({ query: 'Export' }).filtered).toEqual([]);
  expect(query({ query: 'Export' }).elementMarkers.map((m) => m.ref.id)).toEqual(['export']);
  expect(query({ status: 'animated' }).elementMarkers).toEqual([]);
});

it('keeps the inspected action distinct from batch selection on return', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const ref = { kind: 'action' as const, id: 'current' };
  const markers = [
    { ref, eventType: 'CLICK', start: 1, end: 1, target: 'Save', focusPoint: { x: 0.5, y: 0.5 } },
    {
      ref: { kind: 'signal' as const, id: 'current' },
      eventType: 'static-frame',
      start: 2,
      end: 4,
    },
  ];
  try {
    act(() =>
      root.render(
        <ReviewActionHistory
          markers={markers}
          activeRef={ref}
          animations={[]}
          busy={false}
          onSelect={vi.fn()}
          onChange={vi.fn()}
        />
      )
    );
    expect(host.querySelectorAll('li[data-active]')).toHaveLength(1);
    expect(host.querySelector('li[data-active] .review-history-target')?.textContent).toBe('Save');
    expect(host.querySelector('li[data-active] input')?.getAttribute('checked')).toBeNull();
    act(() => host.querySelector<HTMLInputElement>('li input')!.click());
    expect(host.querySelectorAll('li[data-active]')).toHaveLength(1);
    expect(host.querySelector('li[data-active]')?.getAttribute('data-selected')).toBe('true');
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('renders a trailing chevron inside each recorded row action and forwards the opener element', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const onSelect = vi.fn();
  const onOpenItem = vi.fn();
  const marker: ReviewTelemetryMarker = {
    ref: { kind: 'action', id: 'click-1' },
    eventType: 'CLICK',
    start: 1.5,
    end: 1.5,
    target: 'Publish',
    focusPoint: { x: 0.4, y: 0.5 },
  };
  try {
    act(() =>
      root.render(
        <ReviewActionHistory
          markers={[marker]}
          animations={[]}
          busy={false}
          onSelect={onSelect}
          onOpenItem={onOpenItem}
          onChange={vi.fn()}
        />
      )
    );
    const row = host.querySelector<HTMLLIElement>('[data-history-item="action:click-1"]')!;
    expect(row).not.toBeNull();
    const button = row.querySelector<HTMLButtonElement>('button.review-history-open')!;
    expect(button).not.toBeNull();
    expect(button.querySelector('svg.review-list-row-chevron')).not.toBeNull();
    expect(row.querySelector('input[type="checkbox"]')).not.toBeNull();
    act(() => button.click());
    expect(onOpenItem).toHaveBeenCalledWith(marker, button, true);
    expect(onSelect).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('keeps additional mouse buttons distinct in labels and exact history filters', async () => {
  const { reviewMouseButtonLabel } = await import('./controls');
  const { queryHistory } = await import('./action-history-filters');
  expect(reviewMouseButtonLabel(4)).toBe('gallery.videoReview.historyButtonForward');
  expect(reviewMouseButtonLabel(5)).toBe('gallery.videoReview.historyButtonOther');
  const markers: ReviewTelemetryMarker[] = [4, 5, 31].map((button) => ({
    ref: { kind: 'action', id: String(button) },
    eventType: 'CLICK',
    mouseButton: button,
    start: 1,
    end: 1,
  }));
  const result = queryHistory(
    markers,
    new Map(),
    { query: '', type: 'mouse', targetType: 'all', status: 'all', longer: 0, button: '5' },
    [],
    new Map()
  );
  expect(result.filtered.map((marker) => marker.ref.id)).toEqual(['5']);
});

it('shows archive loading, error, retry and manual add actions on single tracks without losing access', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const retry = vi.fn();
  const onAdd = vi.fn();
  const render = (patch: Partial<ComponentProps<typeof ReviewActionHistory>> = {}) =>
    act(() =>
      root.render(
        <ReviewActionHistory
          family="keyboard"
          markers={[]}
          animations={[]}
          busy={false}
          onAdd={onAdd}
          onChange={vi.fn()}
          onSelect={vi.fn()}
          {...patch}
        />
      )
    );
  try {
    render({ historyStatus: { initialLoading: true } });
    expect(host.querySelector('[data-history-state="loading"]')?.textContent).toBe(
      'gallery.videoReview.recordingHistoryLoading'
    );
    expect(host.querySelector('[data-ui="gallery.videoReview.addKeyPress"]')).toBeNull();
    render({ historyStatus: { failed: true, retry } });
    expect(
      host.querySelector('[role="alert"][data-review-issue="history"]')?.textContent
    ).toContain('gallery.videoReview.recordingHistoryFailed');
    act(() =>
      host.querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.retry"]')!.click()
    );
    expect(retry).toHaveBeenCalledOnce();
    act(() =>
      host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.addKeyPress"]')!.click()
    );
    expect(onAdd).toHaveBeenCalledOnce();
    render({ family: 'mouse', canAdd: false, historyStatus: { incomplete: true, retry } });
    expect(host.querySelector('[data-history-state="incomplete"]')?.textContent).toContain(
      'gallery.videoReview.recordingHistoryIncomplete'
    );
    expect(
      host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.addMousePress"]')
        ?.disabled
    ).toBe(true);
    render({
      family: 'mouse',
      markers: [{ ref: { kind: 'action', id: 'm1' }, eventType: 'CLICK', start: 1, end: 1 }],
      historyStatus: { failed: true, retry },
      onAudioChange: vi.fn(),
    });
    expect(host.querySelectorAll('li')).toHaveLength(1);
    expect(
      host.querySelector('[data-review-issue="history"] [aria-label="gallery.videoReview.retry"]')
    ).not.toBeNull();
    for (const key of ['historySelectAll', 'historyConfigure', 'retry']) {
      act(() =>
        host.querySelector<HTMLElement>(`[aria-label="gallery.videoReview.${key}"]`)!.click()
      );
    }
    expect(retry).toHaveBeenCalledTimes(2);
    expect(host.querySelector('.review-inspector-notice[role="status"]')?.textContent).toBe(
      'gallery.videoReview.clickNoPoint'
    );
    expect(host.querySelector('[data-section="action-audio"]')).not.toBeNull();
    expect(host.querySelector('[role="tab"]')).toBeNull();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('keeps active search recovery across empty updates and scopes type filters by family', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const markers: ReviewTelemetryMarker[] = [
    { ref: { kind: 'action', id: 'k1' }, eventType: 'KEY', target: 'Ctrl+S', start: 1, end: 1 },
    { ref: { kind: 'signal', id: 't1' }, eventType: 'typing', start: 2, end: 4 },
    { ref: { kind: 'action', id: 'c1' }, eventType: 'CLICK', target: 'Save', start: 3, end: 3 },
    { ref: { kind: 'action', id: 'w1' }, eventType: 'WHEEL', start: 4, end: 5 },
  ];
  const render = (patch: Partial<ComponentProps<typeof ReviewActionHistory>> = {}) =>
    act(() =>
      root.render(
        <ReviewActionHistory
          markers={markers}
          animations={[]}
          busy={false}
          onChange={vi.fn()}
          onSelect={vi.fn()}
          {...patch}
        />
      )
    );
  const optionValues = () =>
    Array.from(
      host.querySelector<HTMLSelectElement>('[aria-label="gallery.videoReview.historyType"]')!
        .options,
      (option) => option.value
    ).filter(Boolean);
  try {
    render();
    expect(optionValues()).toEqual([
      'all',
      'clicks',
      'keyboard',
      'mouse',
      'KEY',
      'typing',
      'WHEEL',
    ]);
    render({ family: 'keyboard' });
    expect(optionValues()).toEqual(['all', 'KEY', 'typing']);
    expect(host.querySelector('[aria-label="gallery.videoReview.targetType"]')).toBeNull();
    render({ family: 'mouse' });
    expect(optionValues()).toEqual(['all', 'clicks', 'WHEEL']);
    const search = host.querySelector<HTMLInputElement>(
      '[aria-label="gallery.videoReview.historySearch"]'
    )!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        search,
        'Save'
      );
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    render({ family: 'mouse', markers: [] });
    expect(host.querySelector('[aria-label="gallery.videoReview.historySearch"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="gallery.videoReview.historyConfigure"]')).toBeNull();
    act(() =>
      host
        .querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.historySearchClear"]')!
        .click()
    );
    expect(host.querySelector('[aria-label="gallery.videoReview.historySearch"]')).toBeNull();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
