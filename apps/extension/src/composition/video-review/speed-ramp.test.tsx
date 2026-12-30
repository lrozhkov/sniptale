// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { SpeedRamp } from '../../features/video/review/speed-ramp';
import { translate } from '../../platform/i18n';
import { InspectorLayout } from '../../ui/compact-inspector-controls/layout';
import rampStyles from './speed-ramp.css?raw';
import {
  SpeedRampInspector,
  speedMotion,
  storedMotion,
  SpeedRampProvider,
  SpeedRampSlot,
} from './speed-ramp';

vi.mock('../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: async (locale: 'en' | 'ru') =>
    (await import('../catalog-fixture.test-support')).loadCompositionCatalogFixture(locale),
}));

let clear: (() => void) | undefined;
afterEach(() => {
  clear?.();
  clear = undefined;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function pointer(handle: HTMLButtonElement, width: number) {
  vi.spyOn(handle.parentElement!, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(100, 0, width, 16)
  );
  Object.defineProperty(handle, 'setPointerCapture', { value: vi.fn() });
  return (type: string, clientX: number) =>
    act(() => {
      handle.dispatchEvent(
        new PointerEvent(type, { bubbles: true, pointerId: 4, clientX, button: 0 })
      );
    });
}

function inspector(mode: SpeedRamp['mode'] = 'speed', holdSeconds = 0) {
  const host = document.createElement('div');
  const element = document.createElement('div');
  document.body.append(host, element);
  const root = createRoot(host);
  clear = () => {
    act(() => root.unmount());
    host.remove();
    element.remove();
  };
  const motion = SpeedRamp.create(
    { sourceStart: 2, sourceEnd: 10, curve: 'smooth', inSeconds: 0.4, outSeconds: 0.8 },
    { mode: 'speed', rate: 4 }
  ).lock(mode);
  const onChange = vi.fn<(proposal: SpeedRamp) => void>();
  const draw = (disabled = false, next = motion) =>
    act(() =>
      root.render(
        <InspectorLayout>
          <SpeedRampInspector
            id="typing"
            motion={next}
            start={2}
            extent={next.profile.seconds + holdSeconds}
            holds={holdSeconds ? [{ at: 4, duration: holdSeconds }] : []}
            holdSeconds={holdSeconds}
            disabled={disabled}
            lane={{ element, duration: 12 }}
            spacing={<span data-spacing="" />}
            audio="speed"
            audible
            onAudio={() => {}}
            onChange={onChange}
          />
        </InspectorLayout>
      )
    );
  draw();
  const exit = element.querySelector<HTMLButtonElement>('[data-ramp-edge="outSeconds"]')!;
  const curve = host.querySelector<HTMLElement>('[data-ramp-duration] [role="group"]')!;
  const graph = () =>
    host.querySelector<HTMLElement>('[data-ramp-duration]')!.dataset['rampDuration'];
  return { host, motion, draw, exit, onChange, send: pointer(exit, 490), graph, curve };
}

function toggle(group: HTMLDetailsElement) {
  act(() => {
    group.querySelector('summary')!.click();
    group.dispatchEvent(new Event('toggle'));
  });
}

it('keeps rate first and lets the graph close independently without a clip duration field', () => {
  const { host, curve, draw, onChange } = inspector('duration');
  const speed = host.querySelector('details')!;
  const shell = curve.closest('[data-ui="gallery.videoReview.disclosure"]')!;
  const graph = shell.querySelector('details')!;
  expect(speed.open && graph.open).toBe(true);
  expect(speed.querySelector('summary')!.textContent).toBe(
    translate('gallery.videoReview.speedMode')
  );
  expect(graph.querySelector('summary')!.textContent).toBe(
    translate('gallery.videoReview.keySpeedGraph')
  );
  const rate = speed.querySelector('input')!;
  expect(speed.querySelector('.sniptale-parameter-row')!.contains(rate)).toBe(true);
  expect(rate.getAttribute('aria-label')).toBe(translate('gallery.videoReview.rampAverage'));
  expect(speed.querySelectorAll('input')).toHaveLength(1);
  expect(speed.querySelector('[data-spacing]')).toBeTruthy();
  const choices = host.querySelectorAll('[data-ui="shared.ui.compact-inspector.segmented-field"]');
  expect(choices).toHaveLength(3);
  for (const row of choices) expect(row.getAttribute('data-layout')).toBe('inline');
  toggle(graph);
  expect(graph.open).toBe(false);
  expect(speed.open).toBe(true);
  toggle(graph);
  toggle(speed);
  expect(speed.open).toBe(false);
  expect(graph.open).toBe(true);
  expect(shell.querySelectorAll('input')).toHaveLength(2);
  const reset = shell.querySelector<HTMLButtonElement>('.sniptale-disclosure-actions button')!;
  expect(reset.getAttribute('aria-label')).toBe(translate('gallery.videoReview.rampReset'));
  expect(reset.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
  toggle(graph);
  expect(curve.closest('[hidden]')).not.toBeNull();
  expect(reset.closest('[hidden]')).toBeNull();
  act(() => {
    reset.focus();
    reset.click();
  });
  expect(document.activeElement).toBe(graph.querySelector('summary'));
  expect(graph.open).toBe(false);
  expect(onChange).toHaveBeenCalledOnce();
  const cleared = onChange.mock.lastCall![0];
  expect(cleared.profile).toMatchObject({ inSeconds: 0, outSeconds: 0 });
  draw(false, cleared);
  expect(reset.isConnected).toBe(true);
  expect(reset.disabled).toBe(true);
  expect(curve.isConnected).toBe(true);
  expect(graph.open).toBe(false);
  draw(true);
  expect(reset.disabled).toBe(true);
  act(() => reset.click());
  expect(onChange).toHaveBeenCalledOnce();
});

it('hides easing at 1× and keeps the speed field mounted across rate changes', () => {
  const { host, motion, draw, onChange } = inspector();
  const speed = host.querySelector('details')!;
  const rate = speed.querySelector('input')!;
  const normal = [...speed.querySelectorAll('button')].find(
    (button) => button.textContent === translate('gallery.videoReview.rampNormal')
  )!;
  expect(normal.querySelector('svg.lucide-rotate-ccw[aria-hidden="true"]')).not.toBeNull();
  act(() => {
    normal.focus();
    normal.click();
  });
  expect(document.activeElement).toBe(speed.querySelector('summary'));
  const restored = onChange.mock.lastCall![0];
  expect(restored.profile).toMatchObject({ rate: 1, inSeconds: 0, outSeconds: 0 });
  draw(false, restored);
  expect(host.querySelectorAll('details')).toHaveLength(1);
  expect(host.querySelector('.review-ramp-graph')).toBeNull();
  expect(host.textContent).not.toContain(translate('gallery.videoReview.rampNeutral'));
  const hint = rate.closest('[role="group"]')!;
  expect(hint.getAttribute('aria-label')).toBe(translate('gallery.videoReview.rampNeutral'));
  expect(hint.getAttribute('title')).toBe(translate('gallery.videoReview.rampNeutral'));
  expect(host.querySelector('input')).toBe(rate);
  act(() => rate.focus());
  draw(false, motion);
  expect(document.activeElement).toBe(rate);
  expect(host.querySelector('.review-ramp-graph')?.closest('[hidden]')).toBeNull();
  expect(onChange).toHaveBeenCalledOnce();
});

it('keeps limited easing requests visible with both groups closed', () => {
  const { host, motion, draw, onChange } = inspector('duration');
  draw(false, motion.resize({ mode: 'duration', duration: 0.5 }));
  expect(host.querySelectorAll('details')).toHaveLength(2);
  expect(host.querySelector('details details')).toBeNull();
  for (const group of host.querySelectorAll<HTMLDetailsElement>('details[open]')) toggle(group);
  expect(host.querySelector('details[open]')).toBeNull();
  const warning = host.querySelector('[role="status"]')!;
  expect(warning.textContent).toContain(translate('gallery.videoReview.rampLimited'));
  expect(warning.closest('details')).toBeNull();
  expect(onChange).not.toHaveBeenCalled();
});

it('fits the edited duration and holds to the inspector while keeping one shared draft', () => {
  const { curve, exit, graph, onChange } = inspector('speed', 1);
  expect(curve.getAttribute('aria-label')).toBe(translate('gallery.videoReview.keySpeedGraph'));
  expect(curve.querySelector('svg rect')).toBeTruthy();
  expect(curve.querySelector('[data-ramp-edge], .review-ramp-handle')).toBeNull();
  const sliders = curve.querySelectorAll<HTMLButtonElement>('[role="slider"]');
  expect(sliders).toHaveLength(2);
  const handle = sliders[1]!;
  expect(handle.getAttribute('aria-label')).toContain(translate('gallery.videoReview.rampOut'));
  const send = pointer(handle, 414);
  // Grab 3px off centre. The exit moves from 2.65/3.45 to 2.4/3.6 of the same width.
  const drag = () => {
    send('pointerdown', 421);
    send('pointermove', 400);
    send('pointermove', 379);
    expect(Number(graph())).toBeCloseTo(3.6);
    expect(parseFloat(handle.style.left)).toBeCloseTo(200 / 3);
    expect(exit.getAttribute('aria-valuenow')).toBe('1.2');
  };
  drag();
  act(() => {
    exit.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });
  send('pointerup', 379);
  expect(document.activeElement).toBe(handle);
  expect(Number(graph())).toBeCloseTo(3.45);
  expect(exit.getAttribute('aria-valuenow')).toBe('0.8');
  expect(onChange).not.toHaveBeenCalled();
  drag();
  send('pointerup', 379);
  expect(onChange).toHaveBeenCalledOnce();
  expect(onChange.mock.lastCall![0].profile).toMatchObject({
    rate: 4,
    inSeconds: 0.4,
    outSeconds: 1.2,
  });
});

it.each([4, 0.5])(
  'keeps touching %s× handles on the plotted speed with separate hit areas',
  (rate) => {
    const { curve, draw, motion, onChange } = inspector();
    const style = document.createElement('style');
    style.textContent = rampStyles;
    document.head.append(style);
    try {
      draw(false, motion.resize({ mode: 'speed', rate }));
      const [entry, exit] = curve.querySelectorAll<HTMLButtonElement>('[role="slider"]');
      const send = pointer(entry!, 400);
      send('pointerdown', 100);
      send('pointermove', 500);
      const x = parseFloat(entry!.style.left) * 2;
      const y = Number(curve.style.getPropertyValue('--curve-level')) * 32;
      expect(parseFloat(exit!.style.left) * 2).toBeCloseTo(x);
      const points = curve.querySelector('polyline')!.getAttribute('points')!.split(' ');
      expect(
        points.some((point) => {
          const [px, py] = point.split(',').map(Number);
          return Math.abs(px! - x) < 1e-8 && py === y;
        })
      ).toBe(true);
      const startStyle = getComputedStyle(entry!);
      const endStyle = getComputedStyle(exit!);
      expect(startStyle.getPropertyValue('--split')).toBe('0px');
      expect(endStyle.getPropertyValue('--split')).toBe('0px');
      // JSDOM cannot resolve container units in inset(). Check the applied rule for each half.
      const inset = (button: HTMLElement) =>
        Array.from(style.sheet!.cssRules)
          .filter(
            (rule): rule is CSSStyleRule =>
              'selectorText' in rule && button.matches(String(rule.selectorText))
          )
          .map((rule) => rule.style.getPropertyValue('clip-path'))
          .filter(Boolean)
          .at(-1);
      expect(inset(entry!)).toBe('inset(0 var(--overlap) 0 0)');
      expect(inset(exit!)).toBe('inset(0 0 0 var(--overlap))');
      send('pointerup', 500);
      expect(onChange).toHaveBeenCalledOnce();
    } finally {
      style.remove();
    }
  }
);

it('edits the inspector entry with a locked duration and respects disabled controls', () => {
  const { curve, graph, draw, onChange } = inspector('duration');
  const handle = curve.querySelector<HTMLButtonElement>('[role="slider"]')!;
  const send = pointer(handle, 490);
  send('pointerdown', 180);
  send('pointermove', 240);
  expect(Number(graph())).toBeCloseTo(2.45);
  expect(handle.getAttribute('aria-valuenow')).toBe('0.7');
  const caption = handle.closest('.review-ramp-graph')?.querySelector('span[title]');
  expect(caption?.textContent).toMatch(/4[.,]26×$/u);
  expect(caption?.getAttribute('title')).toMatch(/^4[.,]2647×$/u);
  send('pointerup', 240);
  expect(onChange.mock.lastCall![0].profile.rate).toBeCloseTo(7.25 / 1.7);
  act(() => {
    handle.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true })
    );
  });
  expect(onChange.mock.lastCall![0].profile).toMatchObject({ inSeconds: 0.5, outSeconds: 0.8 });
  send('pointerdown', 180);
  send('pointermove', 240);
  draw(true);
  send('pointerup', 240);
  expect(handle.disabled).toBe(true);
  expect(handle.getAttribute('aria-valuenow')).toBe('0.4');
  expect(onChange).toHaveBeenCalledTimes(2);
});

it('keeps the approved motion after cancellation and commits the moving exit exactly once', () => {
  const { draw, send, onChange, graph } = inspector();
  const subscribe = vi.spyOn(window, 'addEventListener');
  send('pointerdown', 430);
  send('pointermove', 380);
  expect(Number(graph())).toBeCloseTo(2.6, 4);
  expect(subscribe.mock.calls.filter(([name]) => name === 'blur' || name === 'keydown')).toEqual(
    []
  );
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });
  send('pointerup', 380);
  expect(Number(graph())).toBeCloseTo(2.45);
  for (const type of ['pointercancel', 'lostpointercapture']) {
    send('pointerdown', 430);
    send('pointermove', 380);
    send(type, 380);
    expect(Number(graph())).toBeCloseTo(2.45);
  }
  send('pointerdown', 430);
  send('pointermove', 380);
  draw(true);
  send('pointerup', 380);
  expect(Number(graph())).toBeCloseTo(2.45);
  expect(onChange).not.toHaveBeenCalled();
  draw();
  send('pointerdown', 430);
  send('pointermove', 400);
  send('pointermove', 380);
  send('pointerup', 380);
  expect(onChange).toHaveBeenCalledOnce();
  expect(onChange.mock.calls[0]![0].profile).toMatchObject({
    rate: 4,
    inSeconds: 0.4,
    outSeconds: 1.2,
  });
});

it('resets one side from the keyboard and keeps requested edges when the plateau reaches its limit', () => {
  const { exit, onChange } = inspector();
  act(() => {
    exit.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
  });
  const motion = onChange.mock.calls[0]![0];
  expect(motion.profile).toMatchObject({ inSeconds: 0.4, outSeconds: 0, rate: 4 });
  expect(storedMotion(motion.drag('inSeconds', 0))).toBeUndefined();
  const short = motion.lock('duration').resize({ mode: 'duration', duration: 0.5 });
  const stored = storedMotion(short)!;
  expect(stored).toMatchObject({
    inSeconds: 0,
    outSeconds: 0,
    requested: { inSeconds: 0.4, outSeconds: 0 },
  });
  const restored = speedMotion({ sourceStart: 2, sourceEnd: 10 }, 16, stored).resize({
    mode: 'duration',
    duration: 2,
  });
  expect(restored.profile.inSeconds).toBe(0.4);
});

it('steps both ways, clamps at the edge, and resets just the chosen handle on double click', () => {
  const { exit, onChange, send, graph } = inspector();
  for (const [key, expected] of [
    ['ArrowRight', 0.81],
    ['ArrowUp', 0.81],
    ['ArrowDown', 0.79],
    ['ArrowLeft', 0.79],
    ['End', Number(exit.getAttribute('aria-valuemax'))],
  ] as const) {
    act(() => {
      exit.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    });
    expect(onChange.mock.lastCall![0].profile.outSeconds).toBeCloseTo(expected, 9);
  }
  act(() => {
    exit.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
  });
  send('pointerdown', 430);
  send('pointerup', 430);
  expect(Number(graph())).toBeCloseTo(2.45);
  expect(onChange).toHaveBeenCalledTimes(5);
  act(() => {
    exit.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  });
  expect(onChange.mock.lastCall![0].profile).toMatchObject({ inSeconds: 0.4, outSeconds: 0 });
  send('pointerdown', 430);
  send('pointermove', 620);
  send('pointerup', 620);
  expect(onChange.mock.lastCall![0].profile.outSeconds).toBe(0);
  send('pointerdown', 430);
  send('pointermove', 0);
  send('pointerup', 0);
  expect(onChange.mock.lastCall![0].profile.outSeconds).toBeCloseTo(
    Number(exit.getAttribute('aria-valuemax')),
    9
  );
});

it('requires explicit replacement of a split speed curve and keeps the parent window intact', () => {
  vi.stubEnv('MODE', 'test-e2e');
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  clear = () => {
    act(() => root.unmount());
    host.remove();
  };
  const parent = SpeedRamp.create(
    { sourceStart: 2, sourceEnd: 10, curve: 'smooth', inSeconds: 0.4, outSeconds: 0.8 },
    { mode: 'speed', rate: 4 }
  );
  const slice = parent.store(2.3125, 9.375);
  const range = { sourceStart: 2.3125, sourceEnd: 9.375 };
  const motion = speedMotion(range, 4, slice);
  const onChange = vi.fn<(proposal: SpeedRamp) => void>();
  const draw = (id: string) =>
    act(() =>
      root.render(
        <SpeedRampProvider>
          <SpeedRampSlot id={id} />
          <SpeedRampInspector
            id="trimmed"
            motion={motion}
            cropped={{ motion: parent, slice }}
            start={2.2}
            holds={[{ at: 4, duration: 1 }]}
            holdSeconds={1}
            extent={7.0625}
            disabled={false}
            audible
            sourceAxis
            audio="speed"
            onAudio={() => {}}
            onChange={onChange}
          />
        </SpeedRampProvider>
      )
    );
  draw('trimmed');
  expect(host.querySelector('[data-review-ramp] > p')!.textContent).toBe(
    translate('gallery.videoReview.rampSlice')
  );
  expect(host.querySelector('[data-review-ramp] input')).toBeNull();
  expect(host.querySelector('.review-ramp-slot rect')).toBeTruthy();
  expect(host.querySelector('.review-ramp-graph [role="slider"]')).toBeNull();
  const reset = host.querySelector<HTMLButtonElement>('.sniptale-disclosure-actions button')!;
  expect(reset.disabled).toBe(true);
  act(() => reset.click());
  expect(onChange).not.toHaveBeenCalled();
  expect(host.querySelector('[data-ramp-edge]')).toBeNull();
  const replace = [...host.querySelectorAll('button')].find(
    (x) => x.textContent === translate('gallery.videoReview.rampReplace')
  )!;
  act(() => replace.click());
  expect(onChange).not.toHaveBeenCalled();
  expect(motion.profile.seconds).toBeCloseTo(slice.windowEnd - slice.windowStart, 10);
  const handle = host.querySelector<HTMLButtonElement>('[data-ramp-edge="inSeconds"]')!;
  expect(handle.style.left).toBe('0%');
  expect(host.querySelector('.review-ramp-slot rect')).toBeNull();
  expect(host.querySelector('.review-ramp-graph rect')).toBeTruthy();
  expect(host.querySelectorAll('.review-ramp-graph [role="slider"]')).toHaveLength(2);
  act(() => {
    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  });
  expect(onChange.mock.lastCall![0].profile).toMatchObject({ ...range, inSeconds: 0.01 });
  expect(slice).toEqual(parent.store(range.sourceStart, range.sourceEnd));
  draw('sibling');
  expect(host.querySelector('[data-ramp-edge]')).toBeNull();
});
