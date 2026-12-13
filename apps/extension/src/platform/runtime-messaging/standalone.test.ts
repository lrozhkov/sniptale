// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import {
  recognizeEditorVoice,
  fetchEditorResource,
  editorAudioPort,
  installEditorServices,
  sendEditorMessage,
} from './standalone';

it('binds settings authority to the owned frame and disconnects local audio', async () => {
  const receive = vi.fn();
  const disconnect = vi.fn(async () => {});
  const request = vi.fn(async (_raw: unknown, settings: boolean) => settings);
  const owner = {
    recognize: vi.fn(async () => 'ok'),
    request,
    audio: (send: (message: unknown) => void) => ({
      receive: (value: unknown) => {
        receive(value);
        send(value);
      },
      disconnect,
    }),
  };
  expect(editorAudioPort).toThrow('unavailable');
  await expect(sendEditorMessage({})).rejects.toThrow('unavailable');
  const stop = installEditorServices(owner);
  const frame = document.createElement('iframe');
  frame.dataset['editorSettings'] = '';
  frame.src = '/apps/extension/src/settings/index.html';
  document.body.append(frame);
  try {
    expect(() => installEditorServices(owner)).toThrow('unavailable');
    expect(await sendEditorMessage({})).toBe(false);
    const postMessage = vi.fn();
    const close = vi.fn();
    const message = (source: Window | null, origin: string) =>
      window.dispatchEvent(
        new MessageEvent('message', {
          source,
          origin,
          ports: [{ postMessage, close } as unknown as MessagePort],
          data: {},
        })
      );
    message(window, location.origin);
    message(frame.contentWindow, 'null');
    expect(request).toHaveBeenCalledTimes(1);
    message(frame.contentWindow, location.origin);
    await vi.waitFor(() => expect(close).toHaveBeenCalled());
    expect(postMessage).toHaveBeenCalledWith(true);
    await expect(
      recognizeEditorVoice({
        audio: new Blob(),
        durationSeconds: 1,
        signal: new AbortController().signal,
        preferences: { language: 'en-US', mode: 'local-first', microphoneDeviceId: null },
      })
    ).resolves.toBe('ok');
    const port = editorAudioPort();
    const notify = vi.fn();
    port.onMessage.addListener(notify);
    port.onDisconnect.addListener(vi.fn());
    port.postMessage('start');
    expect(notify).toHaveBeenCalledWith('start');
    port.disconnect();
    expect(disconnect).toHaveBeenCalled();
  } finally {
    frame.remove();
    stop();
  }
});

it('sends one reply channel to the same-origin parent only from settings', async () => {
  const origin = location.origin;
  const postMessage = vi.fn((_message: unknown, _origin: string, ports: MessagePort[]) => {
    ports[0]?.postMessage('received');
  });
  vi.stubGlobal('window', { top: {}, parent: { postMessage } });
  vi.stubGlobal('location', { origin, pathname: '/apps/extension/src/settings/index.html' });
  try {
    expect(await sendEditorMessage({})).toBe('received');
    expect(postMessage).toHaveBeenCalledWith({}, origin, expect.any(Array));
  } finally {
    vi.unstubAllGlobals();
  }
});

it('limits paired resource credentials to the local routes and revokes them with the tab', async () => {
  const input = {
    audio: new Blob(),
    durationSeconds: 1,
    signal: new AbortController().signal,
    preferences: { language: 'en-US', mode: 'local-first', microphoneDeviceId: null },
  } as const;
  expect(() => recognizeEditorVoice(input)).toThrow('unavailable');
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response());
  const lifetime = new AbortController();
  try {
    await fetchEditorResource('/ordinary', undefined, fetcher);
    expect(fetcher).toHaveBeenCalledWith('/ordinary', undefined);
    vi.stubGlobal('sniptaleResourceToken', 'test-only');
    await expect(fetchEditorResource('/provider/id', undefined, fetcher)).rejects.toThrow(
      'unavailable'
    );
    vi.stubGlobal('sniptaleResourceSignal', lifetime.signal);
    for (const path of ['https://example.com/audio/id', '/input/id'])
      await expect(fetchEditorResource(path, undefined, fetcher)).rejects.toThrow('unavailable');
    await fetchEditorResource('/audio/id', {}, fetcher);
    expect(fetcher).toHaveBeenLastCalledWith(
      '/audio/id',
      expect.objectContaining({ signal: lifetime.signal, redirect: 'error', credentials: 'omit' })
    );
    await fetchEditorResource(
      new Request(location.origin + '/provider/id'),
      { signal: input.signal },
      fetcher
    );
    const options = fetcher.mock.calls.at(-1)?.[1];
    expect(new Headers(options?.headers).get('x-sniptale-session')).toBe('test-only');
    lifetime.abort();
    expect(options?.signal?.aborted).toBe(true);
    await expect(fetchEditorResource('/provider/id', undefined, fetcher)).rejects.toThrow(
      'unavailable'
    );
    expect(fetcher).toHaveBeenCalledTimes(3);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('routes local microphone capture to the connected workspace', async () => {
  vi.stubEnv('MODE', 'standalone');
  const dictate = vi.fn(async () => 'dictated');
  vi.stubGlobal('sniptaleConnectedGallery', { dictate });
  try {
    const input = {
      audio: new Blob(['audio']),
      durationSeconds: 1,
      signal: new AbortController().signal,
      preferences: {
        language: 'en-US' as const,
        mode: 'local-first' as const,
        microphoneDeviceId: null,
      },
    };
    expect(await recognizeEditorVoice(input)).toBe('dictated');
    expect(dictate).toHaveBeenCalledWith(input);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
