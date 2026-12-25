// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createTourDocument } from '../project/factories';
import { createTourActionSlide as createTourImageSlide } from './test-support';
import { buildTourPlayerTestHtml as buildTourPlayerHtml } from './test-support';
import { createTourPlayer } from './controller';

const mounted: { player: ReturnType<typeof createTourPlayer>; root: HTMLElement }[] = [];
beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
});
afterEach(() => {
  mounted.splice(0).forEach(({ player, root }) => {
    player.dispose();
    root.remove();
  });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const labels = {
  expand: 'Expand explanation',
  collapse: 'Collapse explanation',
  previous: 'Back',
  next: 'Next',
  contents: 'Contents',
  close: 'Close',
  restart: 'Restart',
  finished: 'Finished',
  empty: 'Empty',
  point: 'Point',
  details: 'Details',
  play: 'Play',
  pause: 'Pause',
  seek: 'Playback position',
  retry: 'Retry',
  loading: 'Loading',
  mediaError: 'Image failed',
  choose: 'Choose a destination',
};
async function mount() {
  const tour = createTourDocument('tour');
  const timing = createTourImageSlide('unused').timing;
  tour.slides = ['first', 'second'].map((id) => ({ ...createTourImageSlide(id), timing }));
  const html = await buildTourPlayerHtml({ tour, title: 'Tour', labels, assets: [] });
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  const root = parsed.getElementById('tour-player');
  if (!root) throw new Error('Missing player fixture');
  document.body.append(root);
  const player = createTourPlayer(root, { tour, labels, assets: [] });
  const value = { player, root, tour };
  mounted.push(value);
  return value;
}

async function startPlayback() {
  vi.useFakeTimers();
  let id = 0;
  const frames = new Map<number, FrameRequestCallback>();
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (token: number) => frames.delete(token));
  const tick = async (delta: number) => {
    for (const callback of [...frames.values()].splice(0)) callback(performance.now() + delta);
    frames.clear();
    await Promise.resolve();
  };
  const { root } = await mount();
  await tick(0);
  root.querySelector<HTMLButtonElement>('[data-tour-play]')!.click();
  await tick(0);
  return { root, tick };
}

/** Chrome hides only during active ready playback and returns on any user activity. */
it('auto-hides overlay chrome during playback and restores it on activity and pause', async () => {
  const { root, tick } = await startPlayback();
  expect(root.dataset['tourPlaying']).toBe('true');
  expect(root.dataset['tourChromeHidden']).toBe('false');
  vi.advanceTimersByTime(2000);
  expect(root.dataset['tourChromeHidden']).toBe('true');
  root.dispatchEvent(new Event('pointermove'));
  expect(root.dataset['tourChromeHidden']).toBe('false');
  vi.advanceTimersByTime(2000);
  expect(root.dataset['tourChromeHidden']).toBe('true');
  root.querySelector<HTMLButtonElement>('[data-tour-play]')!.click();
  expect(root.dataset['tourPlaying']).toBe('false');
  expect(root.dataset['tourChromeHidden']).toBe('false');
  vi.advanceTimersByTime(5000);
  expect(root.dataset['tourChromeHidden']).toBe('false');
  root.querySelector<HTMLButtonElement>('[data-tour-play]')!.click();
  root.querySelector<HTMLButtonElement>('[data-tour-contents]')!.click();
  expect(root.dataset['tourChromeHidden']).toBe('false');
  vi.advanceTimersByTime(3000);
  expect(root.dataset['tourChromeHidden']).toBe('false');
  await tick(0);
});

it.each([false, true])(
  'keeps focused toolbar controls visible with shadow root %s',
  async (shadow) => {
    vi.useFakeTimers();
    const { root } = await mount();
    if (shadow) {
      const host = document.createElement('div');
      document.body.append(host);
      host.attachShadow({ mode: 'open' }).append(root);
    }
    await Promise.resolve();
    root.querySelector<HTMLButtonElement>('[data-tour-play]')!.click();
    root.querySelector<HTMLButtonElement>('[data-tour-next]')!.focus();
    vi.advanceTimersByTime(2500);
    expect(root.dataset['tourChromeHidden']).toBe('false');
  }
);

it('keeps chrome visible while hovering the toolbar or dragging a control, then hides after exit', async () => {
  const { root } = await startPlayback();
  expect(root.dataset['tourPlaying']).toBe('true');
  const play = root.querySelector<HTMLButtonElement>('[data-tour-play]')!;
  const seek = root.querySelector<HTMLInputElement>('[data-tour-seek]')!;
  play.dispatchEvent(new Event('pointermove', { bubbles: true }));
  vi.advanceTimersByTime(3000);
  expect(root.dataset['tourChromeHidden']).toBe('false');
  root.dispatchEvent(new Event('pointerleave'));
  vi.advanceTimersByTime(2000);
  expect(root.dataset['tourChromeHidden']).toBe('true');

  seek.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  expect(root.dataset['tourChromeHidden']).toBe('false');
  root.dispatchEvent(new Event('pointermove'));
  vi.advanceTimersByTime(3000);
  expect(root.dataset['tourChromeHidden']).toBe('false');
  window.dispatchEvent(new Event('pointerup'));
  vi.advanceTimersByTime(2000);
  expect(root.dataset['tourChromeHidden']).toBe('true');
});

it('tracks scrub hover preview and adapts play contrast for dark and light palettes', async () => {
  const { root, player, tour } = await mount();
  await Promise.resolve();
  const play = root.querySelector<HTMLButtonElement>('[data-tour-play]')!;
  const seek = root.querySelector<HTMLInputElement>('[data-tour-seek]')!;
  const time = root.querySelector<HTMLElement>('[data-tour-time]')!;
  expect(time.textContent).toBe('0:00 / 0:08');
  expect(time.querySelector('.tour-time-current')?.textContent).toBe('0:00');
  expect(time.querySelector('.tour-time-total')?.textContent).toBe(' / 0:08');
  expect(play.closest('[data-player-theme]')?.getAttribute('data-player-theme')).toBe('dark');

  player.update({
    tour: {
      ...tour,
      style: { ...tour.style, accent: '#f97316', surface: '#ffffff', text: '#111827' },
    },
    labels,
    assets: [],
  });
  expect(root.dataset['playerTheme']).toBe('light');
  expect(root.style.getPropertyValue('--tour-accent')).toBe('#f97316');

  vi.spyOn(seek, 'getBoundingClientRect').mockReturnValue({
    left: 100,
    width: 200,
    top: 0,
    right: 300,
    bottom: 28,
    height: 28,
    x: 100,
    y: 0,
    toJSON: () => ({}),
  });
  seek.dispatchEvent(new MouseEvent('pointermove', { clientX: 200, bubbles: true }));
  expect(root.querySelectorAll('.tour-rail-section')).toHaveLength(2);
  expect(root.querySelectorAll('.tour-rail-section[data-hover]')).toHaveLength(1);
  seek.dispatchEvent(new Event('pointerleave'));
  expect(root.querySelector('.tour-rail-section[data-hover]')).toBeNull();
});

it('holds the local section window while dragging and keeps the full duration', async () => {
  const { root, player, tour } = await mount();
  const range = root.querySelector<HTMLInputElement>('[data-tour-seek]')!;
  expect(range.dataset['sections']).toBe('1–2');
  const slides = Array.from({ length: 10 }, (_, i) => createTourImageSlide('s' + i));
  player.update({ tour: { ...tour, slides }, labels, assets: [] });
  player.select('s5');
  expect(range.dataset['sections']).toBe('4–8');
  expect(range.min).toBe('12000');
  expect(range.max).toBe('32000');
  range.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  range.value = '28500';
  range.dispatchEvent(new Event('input'));
  expect(root.dataset['slideId']).toBe('s7');
  expect(range.min).toBe('12000');
  window.dispatchEvent(new Event('pointerup'));
  expect(range.dataset['sections']).toBe('6–10');
  expect(range.value).toBe('28500');
  expect(root.querySelector('[data-tour-time]')?.textContent).toBe('0:28 / 0:40');
  player.select('s0');
  expect(range.dataset['sections']).toBe('1–5');
});

it('hides after a mouse click leaves focus on Play and restores for keyboard navigation', async () => {
  const { root } = await startPlayback();
  const button = root.querySelector<HTMLButtonElement>('[data-tour-play]')!;
  button.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  button.focus();
  window.dispatchEvent(new Event('pointerup'));
  root.dispatchEvent(new Event('pointerleave'));
  vi.advanceTimersByTime(2100);
  expect(root.dataset['tourChromeHidden']).toBe('true');
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
  vi.advanceTimersByTime(2100);
  expect(root.dataset['tourChromeHidden']).toBe('false');
});
