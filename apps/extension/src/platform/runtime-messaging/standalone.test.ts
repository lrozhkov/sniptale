// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { editorAudioPort, installEditorServices, sendEditorMessage } from './standalone';

it('binds settings authority to the owned frame and disconnects local audio', async () => {
  const receive = vi.fn();
  const disconnect = vi.fn(async () => {});
  const request = vi.fn(async (_raw: unknown, settings: boolean) => settings);
  const owner = {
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
