import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { idleIcon, type ActionIcon } from '../../../../../application/action-indicator';
import { pausedIcon, recordingIcon } from './frames';
import { createRecordingMotion } from './motion';

const frames = Array.from({ length: 17 }, (_, i) => ({ path: String(i) }));
const preparing = { text: '...', title: 'Preparing' };
const active = { text: '0:00', title: 'Recording' };
const paused = { text: '0:02', title: 'Paused' };
const idle = { text: '', title: 'Open' };
const advance = (n: number) => vi.advanceTimersByTimeAsync(n);
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function setup(load = async (): Promise<readonly ActionIcon[]> => frames) {
  const view = vi.fn<Parameters<typeof createRecordingMotion>[0]>();
  const move = createRecordingMotion(view, load);
  const last = () => view.mock.calls.at(-1)?.[0];
  const sequence = () =>
    view.mock.calls.map(([state]) =>
      state && state.icon !== idleIcon ? Number(state.icon.path) : 0
    );
  return { move, view, last, sequence };
}

it('waits for the rim before presenting live time and returns from pause without red', async () => {
  const { move, view, last, sequence } = setup();
  move('preparing', preparing);
  await advance(0);
  view.mockClear();
  move('recording', active);
  await advance(539);
  expect(sequence()).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  await advance(1);
  expect(last()).toMatchObject({ icon: frames[9], text: '' });
  move('recording', { ...active, text: '0:01' });
  await advance(129);
  expect(last()?.text).toBe('');
  await advance(1);
  expect(last()).toMatchObject({ icon: frames[9], text: '0:01' });
  view.mockClear();
  move('paused', paused);
  await advance(174);
  expect(sequence()).toEqual([10, 11, 12, 13]);
  move('paused', { ...paused, text: '0:04' });
  expect(last()?.text).toBe('0:02');
  view.mockClear();
  move('idle', idle);
  expect(last()?.text).toBe('');
  await advance(440);
  expect(sequence()).toEqual([13, 14, 15, 16, 4, 3, 2, 1, 0]);
  expect(last()).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
});

it('joins a live session, resumes and finishes the reverse after a short save', async () => {
  const { move, view, last, sequence } = setup();
  move('paused', paused);
  expect(last()?.icon).toEqual(pausedIcon);
  await advance(0);
  expect(last()?.icon).toEqual(frames[13]);
  view.mockClear();
  move('recording', active);
  await advance(174);
  expect(sequence()).toEqual([12, 11, 10, 9]);
  view.mockClear();
  move('saving', preparing);
  await advance(55);
  expect(last()?.text).toBe('');
  move('idle', idle);
  await advance(440);
  expect(sequence()).toEqual([9, 8, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
  expect(last()).toBeNull();
});

it('reverses an interrupted start from its last visible frame and restores the saving label', async () => {
  const { move, view, last, sequence } = setup();
  move('preparing', preparing);
  await advance(0);
  move('recording', active);
  await advance(198);
  expect(last()?.icon).toEqual(frames[4]);
  view.mockClear();
  move('saving', preparing);
  await advance(220);
  expect(sequence()).toEqual([4, 3, 2, 1, 0]);
  expect(last()).toMatchObject({ icon: idleIcon, text: '...' });
  move('idle', idle);
  await advance(670);
  expect(last()).toBeNull();
});

it('cancels the older transition when a new preparation supersedes pause and stop', async () => {
  const { move, last } = setup();
  move('recording', active);
  await advance(0);
  move('paused', paused);
  await advance(60);
  move('idle', idle);
  await advance(55);
  move('preparing', preparing);
  await advance(800);
  expect(last()).toMatchObject({ icon: idleIcon, text: '...' });
  move('idle', idle);
  expect(last()).toBeNull();
});

it('uses static icons after a decoder failure and never replays an obsolete late result', async () => {
  const pending = Promise.withResolvers<readonly ActionIcon[]>();
  const load = vi
    .fn()
    .mockRejectedValueOnce(new Error('decoder failed'))
    .mockReturnValue(pending.promise);
  const { move, last, view } = setup(load);
  move('recording', active);
  await advance(0);
  expect(last()?.icon).toBe(recordingIcon);
  move('paused', paused);
  await advance(175);
  expect(last()?.icon).toBe(pausedIcon);
  move('idle', idle);
  await advance(500);
  view.mockClear();
  pending.resolve(frames);
  await advance(0);
  expect(view).not.toHaveBeenCalled();
  expect(load).toHaveBeenCalledTimes(2);
});
