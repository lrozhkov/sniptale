import { beforeEach, expect, it, vi } from 'vitest';
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import { SecretProtectionLockedError } from '../../../composition/persistence/secret-protection/model';
import { SettingsTransferPackageError } from '../../../contracts/settings-transfer';
import {
  SettingsTransferQuotaError,
  SettingsTransferRollbackError,
} from '../../../composition/persistence/settings-transfer';
import {
  SettingsTransferDomainError,
  SettingsTransferMissingDependencyError,
} from '../../../workflows/settings-transfer';

const mocks = vi.hoisted(() => ({ execute: vi.fn() }));

vi.mock('./use-case', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./use-case')>()),
  executeSettingsTransferOperation: mocks.execute,
}));

import { routeSettingsTransferMessage } from './route';
import { SettingsTransferStalePlanError } from './use-case';

beforeEach(() => vi.clearAllMocks());

it.each([null, [], 'message', {}, { type: 'unowned' }])(
  'rejects an unowned message without dispatch: %j',
  (message) => {
    const respond = vi.fn();
    expect(routeSettingsTransferMessage(message, respond)).toBe(false);
    expect(respond).not.toHaveBeenCalled();
    expect(mocks.execute).not.toHaveBeenCalled();
  }
);

it('returns the operation result through the owned async route', async () => {
  mocks.execute.mockResolvedValue({ tree: [] });
  const respond = vi.fn();
  expect(routeSettingsTransferMessage(message(), respond)).toBe(true);
  await vi.waitFor(() =>
    expect(respond).toHaveBeenCalledWith({
      success: true,
      operation: 'read-export-tree',
      tree: [],
    })
  );
});

it.each([
  [new SettingsTransferStalePlanError(), 'stale-plan'],
  [new SettingsTransferRollbackError(), 'rollback-failed'],
  [new SettingsTransferQuotaError(), 'quota-exceeded'],
  [new SettingsTransferDomainError('future.domain', 'unsupported'), 'unsupported-domain'],
  [new SettingsTransferPackageError('future-format', 'future'), 'future-format'],
  [new SettingsTransferPackageError('invalid-json', 'invalid'), 'invalid-package'],
  [new SettingsTransferMissingDependencyError('missing'), 'invalid-package'],
  [new Error('unexpected'), 'commit-failed'],
])('maps a transfer failure to the public error code: %s', async (failure, errorCode) => {
  mocks.execute.mockRejectedValue(failure);
  const respond = vi.fn();
  routeSettingsTransferMessage(message(), respond);
  await vi.waitFor(() =>
    expect(respond).toHaveBeenCalledWith(expect.objectContaining({ errorCode }))
  );
});

it('returns the rejected section ID without exposing parser details', async () => {
  mocks.execute.mockRejectedValue(
    new SettingsTransferDomainError('capture.unknown', 'internal parser detail')
  );
  const respond = vi.fn();
  routeSettingsTransferMessage(message(), respond);
  await vi.waitFor(() =>
    expect(respond).toHaveBeenCalledWith({
      success: false,
      operation: 'read-export-tree',
      errorCode: 'unsupported-domain',
      error: 'capture.unknown',
    })
  );
});

it('waits for protection startup before dispatching the same confirmed import exactly once', async () => {
  const ready = Promise.withResolvers<void>();
  const protection = { prepare: vi.fn(() => ready.promise) };
  const request = {
    ...message(),
    operation: 'commit-import',
    fileText: '{}',
    strategy: 'exact-restore',
    destructiveConfirmed: true,
    selectedNodeIds: ['interface.preferences.palettes'],
    decisions: {},
    fingerprint: 'a'.repeat(64),
  };
  const result = Promise.withResolvers<unknown>();
  mocks.execute.mockResolvedValueOnce({ report: { status: 'committed' } });
  expect(routeSettingsTransferMessage(request, result.resolve, protection)).toBe(true);
  expect(protection.prepare).toHaveBeenCalledTimes(1);
  expect(mocks.execute).not.toHaveBeenCalled();
  ready.resolve();
  await expect(result.promise).resolves.toMatchObject({
    operation: 'commit-import',
    success: true,
  });
  expect(mocks.execute).toHaveBeenCalledExactlyOnceWith(request);
});

it('refuses a missing or failed startup and never retries a refused writer', async () => {
  const request = {
    ...message(),
    operation: 'commit-import',
    fileText: '{}',
    strategy: 'safe-merge',
    selectedNodeIds: ['interface.preferences.palettes'],
    decisions: {},
    fingerprint: 'a'.repeat(64),
    destructiveConfirmed: false,
  };
  for (const protection of [
    undefined,
    {
      prepare: async () => {
        throw new Error('failed recovery');
      },
    },
  ]) {
    const result = Promise.withResolvers<unknown>();
    expect(routeSettingsTransferMessage(request, result.resolve, protection)).toBe(true);
    await expect(result.promise).resolves.toMatchObject({
      success: false,
      errorCode: 'commit-failed',
    });
    expect(mocks.execute).not.toHaveBeenCalled();
  }
  const result = Promise.withResolvers<unknown>();
  mocks.execute.mockRejectedValueOnce(new SecretProtectionLockedError());
  expect(
    routeSettingsTransferMessage(request, result.resolve, { prepare: async () => undefined })
  ).toBe(true);
  await expect(result.promise).resolves.toEqual({
    operation: 'commit-import',
    success: false,
    errorCode: 'commit-failed',
    error: 'Settings transfer failed',
  });
  expect(mocks.execute).toHaveBeenCalledTimes(1);
});

it('keeps the reviewed command across startup and reports a fixed failure without file data', async () => {
  const id = 'interface.preferences.palettes';
  const request = {
    ...message(),
    operation: 'commit-import',
    fileText: '{"secondary":"#737373"}',
    strategy: 'safe-merge',
    selectedNodeIds: [id],
    decisions: { [id]: 'use-imported' },
    fingerprint: 'a'.repeat(64),
    destructiveConfirmed: false,
    contrastAcceptance: 'b'.repeat(64),
  };
  const expected = structuredClone(request);
  const ready = Promise.withResolvers<void>();
  const result = Promise.withResolvers<unknown>();
  mocks.execute.mockRejectedValueOnce(new Error(request.fileText));
  routeSettingsTransferMessage(request, result.resolve, { prepare: () => ready.promise });
  request.selectedNodeIds.length = 0;
  request.decisions[id] = 'keep-local';
  request.fileText = '{}';
  request.operation = 'read-export-tree';
  request.contrastAcceptance = request.fingerprint;
  ready.resolve();
  await expect(result.promise).resolves.toEqual({
    operation: 'commit-import',
    success: false,
    errorCode: 'commit-failed',
    error: 'Settings transfer failed',
  });
  expect(mocks.execute).toHaveBeenCalledExactlyOnceWith(expected);
});

it('checks file contents without starting protection for a write', async () => {
  const prepare = vi.fn();
  const result = Promise.withResolvers<unknown>();
  mocks.execute.mockResolvedValueOnce({ inspection: {} });
  expect(
    routeSettingsTransferMessage(
      { ...message(), operation: 'inspect-import', fileText: '{}' },
      result.resolve,
      { prepare }
    )
  ).toBe(true);
  await expect(result.promise).resolves.toMatchObject({
    success: true,
    operation: 'inspect-import',
  });
  expect(prepare).not.toHaveBeenCalled();
});

function message() {
  return {
    type: MessageType.SETTINGS_TRANSFER,
    operation: 'read-export-tree' as const,
  };
}
