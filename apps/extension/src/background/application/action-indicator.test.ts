import { expect, it, vi } from 'vitest';
import manifest from '../../../manifest.json';
import { createActionIndicator, idleIcon } from './action-indicator';

function setup() {
  const write = {
    setBadgeBackgroundColor: vi.fn().mockResolvedValue(undefined),
    setBadgeTextColor: vi.fn().mockResolvedValue(undefined),
    setBadgeText: vi.fn().mockResolvedValue(undefined),
    setIcon: vi.fn().mockResolvedValue(undefined),
    setTitle: vi.fn().mockResolvedValue(undefined),
  };
  return { write, owner: createActionIndicator(write) };
}

const video = {
  icon: { path: 'recording.png' },
  title: 'Recording',
  text: '1:23',
  background: 'purple',
  foreground: 'white',
};

it('gives recording priority over export frames and restores all manifest sizes', async () => {
  const { write, owner } = setup();
  const job = owner.startExport('Collecting');
  job.update({ path: 'first.png' });
  await Promise.resolve();
  await owner.showRecording(video);
  job.update({ path: 'next.png' });
  await owner.showRecording({ ...video });
  expect(write.setBadgeBackgroundColor).toHaveBeenCalledExactlyOnceWith({
    color: video.background,
  });
  expect(write.setBadgeTextColor).toHaveBeenCalledExactlyOnceWith({ color: video.foreground });
  expect(write.setBadgeText).toHaveBeenLastCalledWith({ text: '1:23' });
  expect(write.setTitle).toHaveBeenLastCalledWith({ title: video.title });
  expect(write.setIcon.mock.calls.map(([details]) => details.path)).toEqual([
    'first.png',
    'recording.png',
  ]);
  await owner.showRecording(null);
  expect(write.setIcon).toHaveBeenLastCalledWith({ path: 'next.png' });
  expect(write.setTitle).toHaveBeenLastCalledWith({ title: 'Collecting' });
  expect(write.setBadgeText).toHaveBeenLastCalledWith({ text: '' });
  await job.finish();
  expect(idleIcon.path).toEqual(manifest.action.default_icon);
  expect(write.setIcon).toHaveBeenLastCalledWith(idleIcon);
});

it('ignores a superseded export and never lets its completion erase a recording', async () => {
  const { write, owner } = setup();
  const old = owner.startExport('Old');
  const current = owner.startExport('Current');
  await owner.showRecording(video);
  old.update({ path: 'stale.png' });
  await old.finish();
  await current.finish();
  expect(write.setTitle).toHaveBeenLastCalledWith({ title: video.title });
  expect(write.setIcon).toHaveBeenCalledExactlyOnceWith(video.icon);
  await owner.showRecording(null);
  expect(write.setIcon).toHaveBeenLastCalledWith(idleIcon);
});

it('serializes a delayed icon and discards stale intermediate frames and fallback', async () => {
  const { write, owner } = setup();
  const delayed = Promise.withResolvers<void>();
  write.setIcon.mockReturnValueOnce(delayed.promise);
  const showing = owner.showRecording({ ...video, fallback: { path: 'static.png' } });
  await Promise.resolve();
  void owner.showRecording({ ...video, icon: { path: 'late.png' } });
  const stopped = owner.showRecording(null);
  delayed.reject(new Error('interrupted'));
  await Promise.all([showing, stopped]);
  expect(write.setIcon.mock.calls).toEqual([[video.icon], [idleIcon]]);
});

it('contains synchronous and asynchronous presentation failures and retries on a new publication', async () => {
  const { write, owner } = setup();
  write.setBadgeText.mockImplementationOnce(() => {
    throw new Error('not available');
  });
  write.setTitle.mockRejectedValueOnce(new Error('not available'));
  write.setIcon.mockRejectedValueOnce(new Error('not available'));
  const fallback = { path: 'still.png' };
  await owner.showRecording({ ...video, fallback });
  expect(write.setIcon).toHaveBeenLastCalledWith(fallback);
  await owner.showRecording(video);
  expect(write.setTitle).toHaveBeenCalledTimes(2);
  expect(write.setBadgeText).toHaveBeenCalledTimes(2);
  write.setIcon.mockRejectedValueOnce(new Error('not available'));
  await owner.showRecording(null);
  await owner.showRecording(null);
  expect(write.setIcon).toHaveBeenLastCalledWith(idleIcon);
  expect(write.setIcon).toHaveBeenCalledTimes(4);
});
