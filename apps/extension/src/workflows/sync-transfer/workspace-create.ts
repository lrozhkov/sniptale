import {
  commandSyncWorkspaceAllocation,
  completeSyncWorkspaceMarker,
  loadSyncWorkspaceAllocation,
  prepareSyncWorkspaceMarker,
  recordSyncWorkspaceAllocationRefusal,
  type SyncWorkspaceAllocation,
} from '../../composition/persistence/remote-connection/workspace-allocation';
import {
  parseSyncConnectionIdentity,
  parseConnectionAuthentication,
  type SyncConnectionAuthentication,
  sameSyncConnectionIdentity,
} from '../../composition/persistence/remote-connection/model';
import { createS3RemoteStore } from './s3';
import {
  parseSyncWorkspaceMarker,
  SYNC_WORKSPACE_MARKER_KEY,
} from '../../contracts/sync-workspace';
import { SyncCatalogError } from './catalog';
import { SyncRemoteError, type SyncRemoteStore } from './remote-store';
import { allocateWebdavWorkspaceRoot, createWebdavWorkspaceWriter } from './webdav';
import { createSyncWorkspaceRequests } from './connection-requests';
import { prepareSyncWorkspaceJoin, SyncWorkspaceError } from './workspace';

interface WorkspaceWriter {
  remote: SyncRemoteStore;
  createMetadataDirectory?(signal: AbortSignal): Promise<void>;
  publishMarker(text: string, signal: AbortSignal): Promise<void>;
}

/** Bind each client to this exact native plan and revision. The caller owns request admission and drain. */
type WorkspaceClientFactory = (
  plan: SyncWorkspaceAllocation,
  signal: AbortSignal
) => Promise<WorkspaceWriter>;

/** Fixed creation failures contain no endpoint, provider body or native exception. */
class SyncWorkspaceCreationError extends Error {
  constructor(
    readonly code: 'allocation-refused' | 'foreign-metadata' | 'unavailable' | 'containment-failed'
  ) {
    super(code);
    this.name = 'SyncWorkspaceCreationError';
  }
}

function frozenIdentity(plan: SyncWorkspaceAllocation) {
  if (!plan.marker) throw new SyncWorkspaceCreationError('allocation-refused');
  const identity = parseSyncWorkspaceMarker(plan.marker.text);
  if (
    identity.spaceId !== plan.spaceId ||
    identity.bootstrapId !== plan.bootstrapId ||
    identity.fingerprint !== plan.marker.fingerprint
  )
    throw new SyncWorkspaceCreationError('allocation-refused');
  return identity;
}

async function rootContents(remote: SyncRemoteStore, signal: AbortSignal) {
  signal.throwIfAborted();
  const page = await remote.list('', { signal });
  signal.throwIfAborted();
  if (page.nextCursor !== null) throw new SyncWorkspaceError('metadata-limit');
  if (
    page.objects.length !== 0 ||
    page.prefixes.length > 1 ||
    page.prefixes.some((prefix) => prefix !== '.sniptale/')
  )
    throw new SyncWorkspaceCreationError('foreign-metadata');
  return page.prefixes.length === 1;
}

async function emptyMetadata(remote: SyncRemoteStore, signal: AbortSignal) {
  signal.throwIfAborted();
  const page = await remote.list('.sniptale/', { signal });
  signal.throwIfAborted();
  if (page.nextCursor !== null) throw new SyncWorkspaceError('metadata-limit');
  if (page.objects.length !== 0 || page.prefixes.length !== 0)
    throw new SyncWorkspaceCreationError('foreign-metadata');
}

async function prepareMetadata(client: WorkspaceWriter, signal: AbortSignal) {
  if (!client.createMetadataDirectory) {
    if (await rootContents(client.remote, signal))
      throw new SyncWorkspaceCreationError('foreign-metadata');
    return;
  }
  if (!(await rootContents(client.remote, signal))) {
    signal.throwIfAborted();
    try {
      await client.createMetadataDirectory(signal);
    } catch (error) {
      // A 405 is only a reason to inspect this positively allocated root again.
      if (!(error instanceof SyncRemoteError) || error.status !== 405) throw error;
    }
    signal.throwIfAborted();
    if (!(await rootContents(client.remote, signal)))
      throw new SyncWorkspaceCreationError('foreign-metadata');
  }
  await emptyMetadata(client.remote, signal);
}

async function nativeCommand(
  signal: AbortSignal,
  operation: () => Promise<SyncWorkspaceAllocation>
) {
  signal.throwIfAborted();
  try {
    const plan = await operation();
    signal.throwIfAborted();
    return plan;
  } catch {
    if (signal.aborted) throw new SyncWorkspaceError('cancelled');
    throw new SyncWorkspaceCreationError('allocation-refused');
  }
}

async function complete(
  plan: SyncWorkspaceAllocation,
  remote: SyncRemoteStore,
  checked: Awaited<ReturnType<typeof prepareSyncWorkspaceJoin>>,
  signal: AbortSignal
) {
  if (plan.provider === 's3') {
    // A conditional marker reserves one object only. Check both levels of the prefix again.
    if (!(await rootContents(remote, signal)))
      throw new SyncWorkspaceCreationError('foreign-metadata');
    const page = await remote.list('.sniptale/', { signal });
    if (
      page.nextCursor !== null ||
      page.prefixes.length ||
      page.objects.length !== 1 ||
      page.objects[0]?.key !== SYNC_WORKSPACE_MARKER_KEY ||
      page.objects[0]?.size !== new Blob([plan.marker?.text ?? '']).size
    )
      throw new SyncWorkspaceCreationError('foreign-metadata');
  }
  const allocation = await nativeCommand(signal, () =>
    completeSyncWorkspaceMarker(plan.identity, checked.identity)
  );
  return { allocation, ...checked };
}

async function publish(
  plan: SyncWorkspaceAllocation,
  client: WorkspaceWriter,
  signal: AbortSignal
) {
  const expected = frozenIdentity(plan);
  if (!plan.marker) throw new SyncWorkspaceCreationError('allocation-refused');
  signal.throwIfAborted();
  try {
    await client.publishMarker(plan.marker.text, signal);
  } catch (error) {
    signal.throwIfAborted();
    if (
      !(error instanceof SyncRemoteError) ||
      (error.code !== 'collision' && error.code !== 'transport' && error.code !== 'temporary')
    )
      throw error;
    // One checked readback can establish a lost acknowledgement. Failure preserves uncertainty.
    try {
      const checked = await prepareSyncWorkspaceJoin(client.remote, signal, expected);
      return await complete(plan, client.remote, checked, signal);
    } catch (readbackError) {
      if (signal.aborted) throw new SyncWorkspaceError('cancelled');
      if (readbackError instanceof SyncWorkspaceCreationError) throw readbackError;
      throw error;
    }
  }
  signal.throwIfAborted();
  const checked = await prepareSyncWorkspaceJoin(client.remote, signal, expected);
  return complete(plan, client.remote, checked, signal);
}

/**
 * Finish one selected workspace root using immutable native evidence.
 * Each explicit invocation performs at most one conditional PUT. Ready roots are read only.
 * The factory must reject stale revisions immediately before every HTTP dispatch.
 */
export async function finishSyncWorkspaceCreation(
  createClientForPlan: WorkspaceClientFactory,
  expectedIdentityInput: unknown,
  signal: AbortSignal
) {
  const expected = parseSyncConnectionIdentity(expectedIdentityInput);
  if (!expected) throw new SyncWorkspaceCreationError('allocation-refused');
  try {
    signal.throwIfAborted();
    let plan = await loadSyncWorkspaceAllocation();
    signal.throwIfAborted();
    if (
      !plan ||
      !sameSyncConnectionIdentity(plan.identity, expected) ||
      plan.phase === 'planned' ||
      plan.phase === 'allocating' ||
      plan.phase === 'abandoned'
    )
      throw new SyncWorkspaceCreationError('allocation-refused');
    let client = await createClientForPlan(structuredClone(plan), signal);
    signal.throwIfAborted();
    if (plan.phase === 'ready') {
      const checked = await prepareSyncWorkspaceJoin(client.remote, signal, frozenIdentity(plan));
      signal.throwIfAborted();
      // Recheck the native revision after the read-only asynchronous observation.
      const current = await loadSyncWorkspaceAllocation();
      signal.throwIfAborted();
      if (!current || !sameSyncConnectionIdentity(current.identity, plan.identity))
        throw new SyncWorkspaceCreationError('allocation-refused');
      return { allocation: current, ...checked };
    }
    if (plan.phase === 'allocated') {
      if (await rootContents(client.remote, signal))
        throw new SyncWorkspaceCreationError('foreign-metadata');
      const allocatedIdentity = plan.identity;
      plan = await nativeCommand(signal, () => prepareSyncWorkspaceMarker(allocatedIdentity));
      client = await createClientForPlan(structuredClone(plan), signal);
      signal.throwIfAborted();
    }
    if (plan.phase === 'publishing-marker') {
      try {
        const checked = await prepareSyncWorkspaceJoin(client.remote, signal, frozenIdentity(plan));
        return await complete(plan, client.remote, checked, signal);
      } catch (error) {
        if (!(error instanceof SyncWorkspaceError) || error.code !== 'marker-missing') throw error;
      }
      // Only an absent initial marker permits publication. Existing metadata remains untouched.
      const hasMetadata = await rootContents(client.remote, signal);
      if (plan.provider === 's3' ? hasMetadata : !hasMetadata)
        throw new SyncWorkspaceCreationError('foreign-metadata');
      if (hasMetadata) await emptyMetadata(client.remote, signal);
    } else {
      frozenIdentity(plan);
      await prepareMetadata(client, signal);
    }
    const publicationIdentity = plan.identity;
    plan = await nativeCommand(signal, () =>
      commandSyncWorkspaceAllocation(publicationIdentity, 'publish-marker')
    );
    client = await createClientForPlan(structuredClone(plan), signal);
    signal.throwIfAborted();
    return await publish(plan, client, signal);
  } catch (error) {
    if (signal.aborted) throw new SyncWorkspaceError('cancelled');
    if (
      error instanceof SyncWorkspaceCreationError ||
      error instanceof SyncWorkspaceError ||
      error instanceof SyncRemoteError ||
      error instanceof SyncCatalogError
    )
      throw error;
    throw new SyncWorkspaceCreationError('unavailable');
  }
}

/**
 * Own one creation attempt and its in-memory credentials until all issued IO is contained.
 * The caller must close this execution before it reports lifecycle or privacy completion.
 * This installs no profile or connection and never adopts an uncertain allocating root.
 */
export function createWorkspaceCreation(options: {
  identity: unknown;
  authentication: unknown;
  hasOriginPermission: (origin: string) => Promise<boolean>;
}) {
  let identity;
  let detachedAuthentication: unknown;
  try {
    identity = parseSyncConnectionIdentity(structuredClone(options.identity));
    detachedAuthentication = structuredClone(options.authentication);
  } catch {
    throw new SyncRemoteError('invalid-configuration');
  }
  if (!identity) throw new SyncRemoteError('invalid-configuration');
  const selectedIdentity = identity;
  const hasOriginPermission = options.hasOriginPermission;
  const controller = new AbortController();
  let authentication: SyncConnectionAuthentication | null = null;
  let requests: ReturnType<typeof createSyncWorkspaceRequests> | null = null;
  let running: Promise<Awaited<ReturnType<typeof finishSyncWorkspaceCreation>>> | null = null;
  let closing: Promise<void> | null = null;
  let contained = false;

  function clientOptions(plan: SyncWorkspaceAllocation) {
    return {
      rootUrl: plan.rootUrl,
      authentication: async () => {
        controller.signal.throwIfAborted();
        if (!authentication || authentication.kind === 's3')
          throw new SyncRemoteError('authentication');
        return authentication;
      },
      request: (signal: AbortSignal, issue: (signal: AbortSignal) => Promise<Response>) => {
        if (!requests) throw new SyncRemoteError('cancelled');
        return requests.request(plan.identity, plan.phase, signal, issue);
      },
    };
  }
  async function execute() {
    const signal = controller.signal;
    let outcome:
      | { kind: 'success'; value: Awaited<ReturnType<typeof finishSyncWorkspaceCreation>> }
      | { kind: 'failure'; error: Error };
    try {
      signal.throwIfAborted();
      let plan = await loadSyncWorkspaceAllocation();
      signal.throwIfAborted();
      if (
        !plan ||
        !sameSyncConnectionIdentity(plan.identity, selectedIdentity) ||
        plan.phase === 'allocating' ||
        plan.phase === 'abandoned'
      )
        throw new SyncWorkspaceCreationError('allocation-refused');
      authentication = parseConnectionAuthentication(
        detachedAuthentication,
        plan.accountId,
        plan.provider
      );
      detachedAuthentication = null;
      if (!authentication) throw new SyncRemoteError('invalid-configuration');
      requests = createSyncWorkspaceRequests({ allocation: plan, hasOriginPermission });
      if (plan.phase === 'planned') {
        const plannedIdentity = plan.identity;
        plan = await nativeCommand(signal, () =>
          commandSyncWorkspaceAllocation(plannedIdentity, 'allocate')
        );
        if (plan.provider === 'webdav') {
          try {
            await allocateWebdavWorkspaceRoot(clientOptions(plan), signal);
          } catch (error) {
            if (
              error instanceof SyncRemoteError &&
              error.code === 'temporary' &&
              error.status === 423
            ) {
              const refusedIdentity = plan.identity;
              await nativeCommand(signal, () =>
                recordSyncWorkspaceAllocationRefusal(refusedIdentity, error.status)
              );
            }
            throw error;
          }
          const allocatingIdentity = plan.identity;
          plan = await nativeCommand(signal, () =>
            commandSyncWorkspaceAllocation(allocatingIdentity, 'confirm')
          );
        }
      }
      const result = await finishSyncWorkspaceCreation(
        async (current, requestSignal) => {
          const options = clientOptions(current);
          if (current.provider === 'webdav')
            return createWebdavWorkspaceWriter(options, requestSignal);
          const remote = createS3RemoteStore({
            ...options,
            s3: current.s3,
            authentication: async () => {
              if (!authentication || authentication.kind !== 's3')
                throw new SyncRemoteError('authentication');
              return authentication;
            },
          });
          return {
            remote,
            publishMarker: (text: string, abort: AbortSignal) =>
              remote.write(
                SYNC_WORKSPACE_MARKER_KEY,
                new Blob([text], { type: 'application/json' }),
                abort
              ),
          };
        },
        plan.identity,
        signal
      );
      outcome = { kind: 'success', value: result };
    } catch (error) {
      if (signal.aborted) outcome = { kind: 'failure', error: new SyncWorkspaceError('cancelled') };
      else if (
        error instanceof SyncWorkspaceCreationError ||
        error instanceof SyncWorkspaceError ||
        error instanceof SyncRemoteError ||
        error instanceof SyncCatalogError
      )
        outcome = { kind: 'failure', error };
      else outcome = { kind: 'failure', error: new SyncWorkspaceCreationError('unavailable') };
    }
    try {
      await requests?.close();
      contained = true;
    } catch {
      contained = false;
    }
    authentication = null;
    detachedAuthentication = null;
    if (!contained) throw new SyncWorkspaceCreationError('containment-failed');
    if (outcome.kind === 'failure') throw outcome.error;
    return outcome.value;
  }
  function run() {
    running ??= execute();
    return running;
  }
  function close(): Promise<void> {
    if (closing) return closing;
    controller.abort();
    closing = (async () => {
      let failed = false;
      try {
        await requests?.close();
      } catch {
        failed = true;
      }
      if (running) await running.catch(() => undefined);
      else {
        authentication = null;
        detachedAuthentication = null;
        contained = true;
      }
      if (failed || !contained) throw new SyncWorkspaceCreationError('containment-failed');
    })();
    return closing;
  }
  return { run, close };
}
