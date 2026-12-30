import { afterEach, expect, it, vi } from 'vitest';
import { connectedVoice } from './connected-voice';

afterEach(() => {
  vi.useRealTimers();
});

it('rejoins a running take and restores only the selected texts', async () => {
  vi.useFakeTimers();
  const signal = new AbortController().signal;
  const call = vi
    .fn()
    .mockResolvedValueOnce({ active: 'already-started' })
    .mockResolvedValueOnce({ running: true, completed: 0, total: 2 })
    .mockResolvedValueOnce({ running: false, completed: 2, total: 2 })
    .mockResolvedValueOnce({
      previews: ['a', 'b'].map((textId) => ({ textSnapshot: { textId } })),
    });
  const client = connectedVoice(call);
  const remember = vi.fn();
  const progress = vi.fn();
  const result = client.run(null, signal, ['b'], remember, progress);
  await vi.advanceTimersByTimeAsync(450);
  await result;
  expect(call).toHaveBeenNthCalledWith(2, { kind: 'voice-status', id: 'already-started' });
  expect(progress).toHaveBeenLastCalledWith(2, 2);
  expect(remember).toHaveBeenCalledExactlyOnceWith({ textSnapshot: { textId: 'b' }, remote: true });
  client.cancel();
  await client.discard(['b']);
  expect(call).toHaveBeenCalledTimes(5);
  expect(call).toHaveBeenLastCalledWith({ action: 'discard', ids: ['b'] });
});

it('cancels the attached job and clears its identity on refusal', async () => {
  const pending = Promise.withResolvers<void>();
  const call = vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValue(undefined);
  const client = connectedVoice(call);
  const signal = new AbortController().signal;
  const work = client.run({ action: 'generate' }, signal, ['a'], vi.fn(), vi.fn());
  client.cancel();
  expect(call).toHaveBeenCalledWith({ action: 'cancel', job: expect.any(String) });
  pending.reject(Error('busy'));
  await expect(work).rejects.toThrow('busy');
  client.cancel();
  expect(call).toHaveBeenCalledTimes(2);
});

it('reports partial results before a provider failure', async () => {
  const call = vi
    .fn()
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce({ reason: 'network', code: 'network-failed', completed: 1, total: 2 })
    .mockResolvedValueOnce({ previews: [{ textSnapshot: { textId: 'a' } }] });
  const remember = vi.fn();
  await expect(
    connectedVoice(call).run(
      { action: 'generate' },
      new AbortController().signal,
      ['a'],
      remember,
      vi.fn()
    )
  ).rejects.toMatchObject({ reason: 'network' });
  expect(remember).toHaveBeenCalledOnce();
});

it('restores a transcription without replaying recognition and surfaces job errors', async () => {
  const signal = new AbortController().signal;
  const proposal = { accepted: false };
  const call = vi
    .fn()
    .mockResolvedValueOnce({ active: 'speech' })
    .mockResolvedValueOnce({ completed: 1, total: 1 })
    .mockResolvedValue({ proposal });
  const client = connectedVoice(call);
  const progress = vi.fn();
  expect(await client.recognition(null, signal, progress)).toBe(proposal);
  expect(await client.recognition(null, signal, progress)).toBe(proposal);
  expect(progress).toHaveBeenCalledExactlyOnceWith(1, 1);
  call.mockResolvedValueOnce(undefined).mockResolvedValueOnce({ error: 'stale' });
  await expect(client.recognition({ model: 'new' }, signal, progress)).rejects.toThrow('stale');
  expect(call).toHaveBeenCalledWith({
    action: 'recognize',
    job: expect.any(String),
    input: { model: 'new' },
  });
});
it('observes the same job after a link interruption without generating twice', async () => {
  vi.useFakeTimers();
  const target = new EventTarget();
  vi.stubGlobal('window', target);
  const call = vi
    .fn()
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce({ running: true, completed: 0, total: 1 })
    .mockRejectedValueOnce(Error('closed'))
    .mockResolvedValueOnce({ running: false, completed: 1, total: 1 })
    .mockResolvedValueOnce({ previews: [{ textSnapshot: { textId: 'a' } }] });
  const remember = vi.fn();
  try {
    const work = connectedVoice(call).run(
      { action: 'generate' },
      new AbortController().signal,
      ['a'],
      remember,
      vi.fn()
    );
    void work.catch(() => undefined);
    await vi.advanceTimersByTimeAsync(500);
    target.dispatchEvent(new Event('sniptale-project-resumed'));
    await work;
    expect(remember).toHaveBeenCalledOnce();
    expect(
      call.mock.calls
        .slice(1)
        .every(([input]) => Reflect.get(input as object, 'kind') === 'voice-status')
    ).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('separates reconnected drafts from existing subtitles with the same id', async () => {
  const signal = new AbortController().signal;
  const call = vi.fn().mockResolvedValue({
    previews: [
      { clipId: 'direct', direct: true, textSnapshot: { textId: 'row' } },
      { clipId: 'existing', textSnapshot: { textId: 'row' } },
    ],
  });
  const remote = connectedVoice(call);
  const remember = vi.fn();
  await remote.run(null, signal, ['row'], remember, vi.fn(), undefined, true);
  expect(remember).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ clipId: 'direct' }));
  remember.mockClear();
  await remote.run(null, signal, ['row'], remember, vi.fn());
  expect(remember).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ clipId: 'existing' }));
});
