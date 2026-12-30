// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RenderServerSettings } from './settings';

const permissions = vi.hoisted(() => ({ contains: vi.fn(), request: vi.fn() }));
vi.mock('@sniptale/platform/browser/permissions', () => ({ browserPermissions: permissions }));
vi.mock('../../platform/i18n', () => ({ translate: (key: string) => key }));
const send = vi.fn();
const onVerified = vi.fn();
const binding = crypto.randomUUID();
const station = { port: 3124, binding };
const connection = (state: string) => ({ success: true, connection: { state, ...station } });
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('location', new URL('chrome-extension://extension/settings/index.html'));
  vi.stubEnv('MODE', 'production');
  host = document.createElement('div');
  root = createRoot(host);
  permissions.contains.mockResolvedValue(false);
  send.mockResolvedValue({ success: true, connection: { state: 'unconfigured' } });
});
afterEach(() => {
  act(() => root.unmount());
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function open() {
  await act(async () =>
    root.render(
      <RenderServerSettings messaging={{ sendRuntimeMessage: send }} onVerified={onVerified} />
    )
  );
}
function click(label: string) {
  const button = [...host.querySelectorAll('button')].find(
    (item) => item.textContent === 'common.renderServer.' + label
  );
  expect(button).toBeDefined();
  button?.click();
}
function edit(port: string) {
  const input = host.querySelector('input')!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, port);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

it('opens without requesting access and keeps an invalid port or permission refusal local', async () => {
  await open();
  act(() => click('connect'));
  act(() => edit('01234'));
  act(() => click('pair'));
  expect(permissions.request).not.toHaveBeenCalled();
  expect(host.textContent).toContain('common.renderServer.invalid');
  act(() => edit('3124'));
  permissions.request.mockResolvedValue(false);
  await act(async () => click('pair'));
  expect(permissions.request).toHaveBeenCalledExactlyOnceWith({ origins: ['http://127.0.0.1/*'] });
  expect(send).toHaveBeenCalledOnce();
  expect(host.textContent).toContain('common.renderServer.denied');
  expect(onVerified).not.toHaveBeenCalledWith(binding);
});

it('does not expose a configured address until the live probe succeeds and clears it on revoke', async () => {
  const probe = Promise.withResolvers<unknown>();
  send.mockResolvedValueOnce(connection('configured')).mockReturnValueOnce(probe.promise);
  await open();
  expect(host.textContent).toContain('common.renderServer.configured');
  expect(onVerified).not.toHaveBeenCalledWith(binding);
  await act(async () => probe.resolve(connection('connected')));
  expect(onVerified).toHaveBeenLastCalledWith(binding);
  await act(async () => click('revoke'));
  expect(send).toHaveBeenLastCalledWith(
    expect.objectContaining({ action: { op: 'revoke', binding } })
  );
  expect(onVerified).toHaveBeenLastCalledWith(undefined);
  expect(host.textContent).not.toContain('127.0.0.1');
});

it('declines the comparison when its initiating surface closes', async () => {
  permissions.contains.mockResolvedValue(true);
  await open();
  act(() => click('connect'));
  act(() => edit('3124'));
  send.mockResolvedValueOnce({
    success: true,
    connection: {
      ...station,
      state: 'pairing',
      expiresAt: Date.now() + 50_000,
      comparison: '0123456789ABCDEF',
    },
  });
  await act(async () => click('pair'));
  expect(host.textContent).toContain('0123 4567 89AB CDEF');
  expect(permissions.request).not.toHaveBeenCalled();
  await act(async () => root.render(null));
  expect(send).toHaveBeenLastCalledWith(
    expect.objectContaining({ action: { op: 'decline', binding } })
  );
  expect(onVerified).not.toHaveBeenCalledWith(binding);
});

it('does not restore access if approval fails or the page closes during the request', async () => {
  await open();
  act(() => click('connect'));
  act(() => edit('3124'));
  const prompt = {
    success: true,
    connection: {
      ...station,
      state: 'pairing',
      expiresAt: Date.now() + 50_000,
      comparison: '0123456789ABCDEF',
    },
  };
  permissions.request.mockResolvedValue(true);
  send.mockResolvedValueOnce(prompt);
  await act(async () => click('pair'));
  send.mockResolvedValueOnce({ success: false, error: 'stale' });
  await act(async () => click('match'));
  expect(host.textContent).toContain('common.renderServer.stale');
  expect(host.querySelector('[data-render-comparison]')).toBeNull();
  const response = Promise.withResolvers<typeof prompt>();
  send.mockReturnValueOnce(response.promise);
  await act(async () => click('pair'));
  await act(async () => root.render(null));
  await act(async () => response.resolve(prompt));
  expect(send).toHaveBeenLastCalledWith(
    expect.objectContaining({ action: { op: 'decline', binding } })
  );
  expect(onVerified).not.toHaveBeenCalledWith(binding);
});

it('withdraws a verified profile after a failed periodic check and reports expiry', async () => {
  vi.useFakeTimers();
  try {
    permissions.contains.mockResolvedValue(true);
    send
      .mockResolvedValueOnce(connection('configured'))
      .mockResolvedValueOnce(connection('connected'));
    await open();
    expect(onVerified).toHaveBeenLastCalledWith(binding);
    send.mockRejectedValueOnce(new Error('offline'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(onVerified).toHaveBeenLastCalledWith(undefined);
    expect(host.textContent).toContain('common.renderServer.offline');
    send.mockResolvedValueOnce({
      success: true,
      connection: {
        ...station,
        state: 'pairing',
        expiresAt: Date.now() + 30_000,
        comparison: '0123456789ABCDEF',
      },
    });
    await act(async () => click('reconnect'));
    send.mockResolvedValueOnce(connection('configured'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(host.textContent).toContain('common.renderServer.expired');
    expect(host.textContent).toContain('127.0.0.1:3124');
    expect(host.textContent).toContain('common.renderServer.revoke');
    expect(host.querySelector('[data-render-comparison]')).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

it('keeps the saved port and revoke action after a failed second comparison', async () => {
  permissions.contains.mockResolvedValue(true);
  send.mockResolvedValueOnce(connection('configured')).mockResolvedValueOnce(connection('offline'));
  await open();
  const next = crypto.randomUUID();
  send.mockResolvedValueOnce({
    success: true,
    connection: {
      ...station,
      binding: next,
      state: 'pairing',
      expiresAt: Date.now() + 40_000,
      comparison: '0123456789ABCDEF',
    },
  });
  await act(async () => click('reconnect'));
  send
    .mockResolvedValueOnce({ success: false, error: 'denied' })
    .mockResolvedValueOnce(connection('configured'));
  await act(async () => click('match'));
  expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ action: { op: 'connection' } }));
  expect(host.textContent).toContain('127.0.0.1:3124');
  expect(host.querySelector('[data-render-comparison]')).toBeNull();
  expect(onVerified).not.toHaveBeenCalledWith(next);
  await act(async () => click('revoke'));
  expect(send).toHaveBeenLastCalledWith(
    expect.objectContaining({ action: { op: 'revoke', binding } })
  );
  expect(host.textContent).not.toContain('127.0.0.1:3124');
});

it('requests only the selected HTTPS host on an explicit comparison and probes before exposing it', async () => {
  const httpsOrigin = 'https://render.example:9443';
  const remote = { ...station, httpsOrigin };
  permissions.contains.mockImplementation(
    async ({ origins }) => origins[0] === 'http://127.0.0.1/*'
  );
  await open();
  act(() => click('connect'));
  act(() => click('useHttps'));
  act(() => edit('https://user@render.example/file'));
  act(() => click('pair'));
  expect(permissions.request).not.toHaveBeenCalled();
  expect(host.textContent).toContain('common.renderServer.invalidAddress');
  await act(async () => edit(httpsOrigin + '/'));
  expect(send).toHaveBeenCalledOnce();
  permissions.request.mockResolvedValue(true);
  send.mockResolvedValueOnce({
    success: true,
    connection: {
      ...remote,
      state: 'pairing',
      expiresAt: Date.now() + 50_000,
      comparison: '0123456789ABCDEF',
    },
  });
  await act(async () => click('pair'));
  expect(permissions.request).toHaveBeenCalledExactlyOnceWith({
    origins: ['https://render.example/*'],
  });
  expect(send).toHaveBeenLastCalledWith(
    expect.objectContaining({ action: { op: 'pair', httpsOrigin } })
  );
  expect(host.textContent).toContain(httpsOrigin);
  expect(host.textContent).not.toContain('127.0.0.1');
  expect(onVerified).not.toHaveBeenCalledWith(binding, httpsOrigin);
  send
    .mockResolvedValueOnce({ success: true, connection: { state: 'configured', ...remote } })
    .mockResolvedValueOnce({ success: true, connection: { state: 'connected', ...remote } });
  await act(async () => click('match'));
  expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ action: { op: 'probe' } }));
  expect(onVerified).toHaveBeenLastCalledWith(binding, httpsOrigin);
  await act(async () => click('revoke'));
  expect(onVerified).toHaveBeenLastCalledWith(undefined);
  expect(host.textContent).not.toContain(httpsOrigin);
});
