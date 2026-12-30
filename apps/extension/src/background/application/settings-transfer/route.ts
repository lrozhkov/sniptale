import {
  MessageType,
  type ResponseSender,
} from '@sniptale/runtime-contracts/messaging/message-types';
import type {
  SettingsTransferMessage,
  SettingsTransferResponse,
} from '../../../contracts/settings-transfer';
import type { SecretProtectionService } from '../../../composition/persistence/secret-protection/model';
import { SettingsTransferPackageError } from '../../../contracts/settings-transfer';
import {
  SettingsTransferQuotaError,
  SettingsTransferRollbackError,
} from '../../../composition/persistence/settings-transfer';
import {
  SettingsTransferDomainError,
  SettingsTransferMissingDependencyError,
} from '../../../workflows/settings-transfer';
import { executeSettingsTransferOperation, SettingsTransferStalePlanError } from './use-case';

export function routeSettingsTransferMessage(
  message: unknown,
  sendResponse: ResponseSender<SettingsTransferResponse>,
  protection?: Pick<SecretProtectionService, 'prepare'>
): boolean {
  if (!isSettingsTransferMessage(message)) return false;
  const { operation } = message;
  dispatchTransfer(message, protection).then(
    (result) =>
      sendResponse({
        success: true,
        operation,
        ...result,
      } as SettingsTransferResponse),
    (error) => sendResponse(toFailure(operation, error))
  );
  return true;
}

async function dispatchTransfer(
  message: SettingsTransferMessage,
  protection?: Pick<SecretProtectionService, 'prepare'>
) {
  if (message.operation === 'commit-import') {
    // A cold worker can receive the confirmation while its startup writer still owns the lock.
    // Wait outside the transfer transaction. Admission and the fingerprint are checked afterwards.
    if (!protection) throw new Error('Settings protection is unavailable');
    const request = {
      ...message,
      selectedNodeIds: [...message.selectedNodeIds],
      decisions: { ...message.decisions },
    };
    await protection.prepare();
    return executeSettingsTransferOperation(request);
  }
  return executeSettingsTransferOperation(message);
}

function isSettingsTransferMessage(message: unknown): message is SettingsTransferMessage {
  return (
    typeof message === 'object' &&
    message !== null &&
    'type' in message &&
    message.type === MessageType.SETTINGS_TRANSFER
  );
}

function toFailure(
  operation: SettingsTransferMessage['operation'],
  error: unknown
): SettingsTransferResponse {
  if (error instanceof SettingsTransferStalePlanError) {
    return {
      success: false,
      operation,
      errorCode: 'stale-plan',
      error: 'Settings changed after preview',
    };
  }
  if (error instanceof SettingsTransferRollbackError) {
    return {
      success: false,
      operation,
      errorCode: 'rollback-failed',
      error: 'Settings rollback failed',
    };
  }
  if (error instanceof SettingsTransferQuotaError) {
    return {
      success: false,
      operation,
      errorCode: 'quota-exceeded',
      error: 'Settings storage quota exceeded',
    };
  }
  if (error instanceof SettingsTransferDomainError) {
    return { success: false, operation, errorCode: 'unsupported-domain', error: error.domainId };
  }
  if (error instanceof SettingsTransferPackageError) {
    return {
      success: false,
      operation,
      errorCode: error.code === 'future-format' ? 'future-format' : 'invalid-package',
      error: error.message,
    };
  }
  if (error instanceof SettingsTransferMissingDependencyError) {
    return {
      success: false,
      operation,
      errorCode: 'invalid-package',
      error: 'Settings package has a missing dependency',
    };
  }
  return {
    success: false,
    operation,
    errorCode: 'commit-failed',
    error: 'Settings transfer failed',
  };
}
