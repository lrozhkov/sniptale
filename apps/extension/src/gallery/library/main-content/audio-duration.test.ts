// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { createMediaItem } from '../test-support/items';
import { observeAudioLength } from './audio-duration';

const read = vi.hoisted(() => vi.fn());
vi.mock('../../../composition/persistence/projects/library-asset-binding', () => ({
  readLibraryAudioBindingSource: read,
}));
afterEach(() => {
  vi.unstubAllGlobals();
  read.mockReset();
});

it('limits local probes, cancels hidden cards and reuses only a successful duration', async () => {
  const elements: HTMLAudioElement[] = [];
  vi.stubGlobal(
    'Audio',
    class {
      constructor() {
        const audio = document.createElement('audio');
        elements.push(audio);
        return audio;
      }
    }
  );
  const revoke = vi.fn();
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:test', revokeObjectURL: revoke });
  read.mockResolvedValue({ file: new File([], 'track.wav') });
  const item = createMediaItem({ kind: 'audio' });
  const publish = vi.fn();
  observeAudioLength(item, publish);
  const cancel = observeAudioLength({ ...item }, publish);
  const queued = observeAudioLength({ ...item }, publish);
  queued?.();
  await Promise.resolve();
  expect(read).toHaveBeenCalledTimes(2);
  cancel?.();
  Object.defineProperty(elements[0]!, 'duration', { value: 125 });
  elements[0]!.dispatchEvent(new Event('loadedmetadata'));
  await Promise.resolve();
  expect(publish).toHaveBeenCalledExactlyOnceWith('02:05');
  expect(revoke).toHaveBeenCalledTimes(2);
  observeAudioLength(item, publish);
  expect(publish).toHaveBeenCalledTimes(2);
  expect(read).toHaveBeenCalledTimes(2);
  read.mockRejectedValue(new Error('missing'));
  observeAudioLength({ ...item }, publish);
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(3));
  expect(publish).toHaveBeenCalledTimes(2);
});
