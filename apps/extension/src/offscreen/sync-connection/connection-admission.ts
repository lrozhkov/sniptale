import { createS3RemoteStore } from '../../workflows/sync-transfer/s3';
import { SyncRemoteError } from '../../workflows/sync-transfer/remote-store';
import { createWebdavRemoteStore } from '../../workflows/sync-transfer/webdav';
import type { createSyncConnectionRequests } from '../../workflows/sync-transfer/connection-requests';
import { loadSyncConnection } from '../../composition/persistence/remote-connection/store';
import {
  sameConnectionScope,
  sameSyncConnectionIdentity,
  type SyncConnectionMetadata,
  type SyncConnectionAuthentication,
} from '../../composition/persistence/remote-connection/model';
import type { SyncExecutorBinding } from '../../contracts/messaging/contracts/runtime-message/sync-connection.types';

/** Read one current binding without granting another execution or credential lifetime. */
export async function readCurrentExecutionConnection(
  selection: SyncExecutorBinding,
  signal: AbortSignal
) {
  signal.throwIfAborted();
  const connection = await loadSyncConnection();
  if (
    !connection ||
    connection.phase !== 'active' ||
    !sameConnectionScope(connection.binding, selection.scope) ||
    !sameSyncConnectionIdentity(connection.identity, selection.authorization)
  )
    return null;
  signal.throwIfAborted();
  return connection;
}

/** The executor retains this lazy credential resolver and its protection lifetime. */
export interface SyncExecutionCredentials {
  resolveAuthentication(): Promise<SyncConnectionAuthentication>;
  checkProtection(): Promise<boolean>;
}

/** Compose caller-admitted binding and tracked requests without acquiring credential or drain ownership. */
export async function createExecutionRemoteStore(
  connection: SyncConnectionMetadata,
  request: ReturnType<typeof createSyncConnectionRequests>['request'],
  credentials: SyncExecutionCredentials | undefined,
  signal: AbortSignal
) {
  if (connection.binding.provider === 's3') {
    if (!credentials || !connection.workspace) throw new SyncRemoteError('authentication');
    const selected = structuredClone(connection);
    return createS3RemoteStore(
      {
        rootUrl: connection.binding.rootUrl,
        s3: connection.binding.s3,
        authentication: () => credentials.resolveAuthentication(),
        request: (abort, issue, beforeIssue) => request(abort, issue, selected, beforeIssue),
      },
      selected
    );
  }
  return createWebdavRemoteStore(
    {
      rootUrl: connection.binding.rootUrl,
      authentication: async () => {
        if (!credentials) throw new Error('Sync credential callback unavailable');
        const auth = await credentials.resolveAuthentication();
        if (auth.kind === 's3') throw new SyncRemoteError('authentication');
        return auth;
      },
      request,
    },
    signal
  );
}
