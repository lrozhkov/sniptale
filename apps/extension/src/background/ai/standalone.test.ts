// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import { startEditorServices } from './standalone';
import { installEditorServices } from '../../platform/runtime-messaging/standalone';

const deps = vi.hoisted(() => ({
  prepare: vi.fn(async () => {}),
  resetParticipant: vi.fn(),
  mutate: vi.fn(),
  receive: vi.fn(),
  disconnect: vi.fn(),
  cancelActiveJob: vi.fn(),
  dispose: vi.fn(),
}));
vi.mock('../../platform/runtime-messaging/standalone', () => ({
  installEditorServices: vi.fn(() => deps.dispose),
}));
vi.mock('../../composition/persistence/ai-settings', () => ({
  readAiStorageReadiness: async () => ({ requiresReset: true }),
  initializeAiStorageAccess: vi.fn(),
}));
vi.mock('../secret-protection/composition', () => ({
  createBackgroundSecretProtection: () => ({
    service: { ...deps, readStatus: async () => ({ mode: 'transparent' }) },
    bindSync: vi.fn(),
  }),
}));
vi.mock('./audio/service', () => ({
  createAudioJobService: () => ({ ...deps, connect: () => deps }),
}));
vi.mock('./settings/mutations', () => ({ createAiSettingsMutator: () => deps.mutate }));
vi.mock('./settings/query-service', () => ({
  resolveAISettingsQueryResponse: async () => ({ success: true }),
}));

it('prepares protection once, retries failure and limits key management to settings', async () => {
  startEditorServices();
  const owner = vi.mocked(installEditorServices).mock.calls[0]![0];
  const status = {
    type: MessageType.AI_SETTINGS_MUTATION,
    operation: 'read-secret-protection-status',
  };
  deps.prepare.mockRejectedValueOnce(new Error('private'));
  expect(await owner.request(status, true)).toEqual({ success: false, error: 'unavailable' });
  expect(await owner.request(status, true)).toMatchObject({
    secretProtectionStatus: { mode: 'transparent' },
  });
  expect(deps.resetParticipant).toHaveBeenCalledWith('ai');
  expect(await owner.request(status, false)).toMatchObject({ success: false });
  const lock = { ...status, operation: 'lock-secret-passphrase-protection' };
  expect(await owner.request(lock, false)).toMatchObject({ success: false });
  expect(await owner.request(lock, true)).toMatchObject({ success: true });
  expect(deps.mutate).toHaveBeenCalledTimes(1);
  const query = {
    type: MessageType.AI_SETTINGS_QUERY,
    operation: 'read-settings-page-runtime-data',
  };
  expect(await owner.request(query, false)).toMatchObject({ success: false });
  expect(await owner.request(query, true)).toMatchObject({ success: true });
  expect(await owner.request({}, true)).toMatchObject({ success: false });
  expect(deps.prepare).toHaveBeenCalledTimes(2);
  const port = owner.audio(vi.fn());
  expect(() => port.receive({})).toThrow('invalid-request');
  port.receive({ type: 'cancel', requestId: crypto.randomUUID() });
  expect(deps.receive).toHaveBeenCalled();
  window.dispatchEvent(new Event('pagehide'));
  expect(deps.dispose).toHaveBeenCalled();
  expect(deps.cancelActiveJob).toHaveBeenCalled();
});
