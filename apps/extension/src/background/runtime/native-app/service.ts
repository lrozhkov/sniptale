import { createRecordingSetSession } from './recording-set';
import { createNativeHistoryRetry } from './service-history-retry';
import {
  NATIVE_CURSOR_TRAJECTORY_ENABLED,
  NATIVE_RECORDING_EVENTS_ENABLED,
  supportsNativeRecordingHistory,
} from './outbound';
import { runtimeInfo } from '@sniptale/platform/browser/runtime';
import {
  isNativeCompatibilityFailure,
  type NativeCompatibilityFailure,
} from '../../../contracts/native-app';
import type {
  AppHelloMessage,
  NativeAppInboundMessage,
  NativeAppOutboundMessage,
  NativeControllerIdentity,
} from '../../../contracts/native-app';
import { cleanupStaleNativeTransferSessions } from '../../capture/native-app/persistence/staging';
import { createLogger } from '@sniptale/platform/observability/logger';
import { createNativeAppIngestionController } from '../../capture/native-app/controller';
import { createNativeConnectionId } from './ids';
import { applyNativeDisconnectError, applyNativeStartupError } from './errors';
import {
  resolveNativeRuntimeServiceDeps,
  type ResolvedNativeRuntimeServiceDeps,
} from './service-default-deps';
import { NativeHeartbeatController } from './service-heartbeat';
import { dispatchNativeRuntimeMessage } from './service-message-dispatch';
import {
  isNativeAppTrusted,
  trustNativeAppClient,
  forgetNativeAppClient,
  readNativeAppAutoConnectPause,
  setNativeAppAutoConnectPaused,
} from '../../../composition/persistence/native-app-trust';
import { applyNativeHelloAuthority } from './service-hello';
import { postNativeControllerAcquire } from './service-controller-acquire';
import { parseNativeRuntimeMessage } from './service-message-parser';
import { openNativeRuntimePort } from './service-port';
import type {
  NativeAppRuntimeService,
  NativeAppRuntimeServiceDeps,
  NativeControllerAcquireReason,
} from './service-types';
import type { NativeAppRuntimeStatus } from '../../../contracts/native-app/runtime';
import { createInitialNativeAppRuntimeStatus } from './status';
import { clearNativeAuthorityStatus } from './status-updates';
import { nativeHandshakeRefusal, NativeServiceAuthorityState } from './service-authority';
import type {
  NativeRenderAction,
  NativeRenderResponse,
} from '../../../contracts/native-app/render';
import { createNativeRenderSession } from './render-session';
import { interruptNativeRender, revokeNativeRender, runNativeRender } from './render-job';

const logger = createLogger({ namespace: 'BackgroundNativeAppRuntime' });

class Controller implements NativeAppRuntimeService {
  private acquired: { identity: NativeControllerIdentity; registered: boolean } | null = null;
  private renderSession: ReturnType<typeof createNativeRenderSession> = null;
  private setAdvertised = false;
  private recordingSet: ReturnType<typeof createRecordingSetSession> = null;
  private intentGeneration = 0;
  private autoConnectPaused = false;
  private clearingPause = false;
  private connectionId = createNativeConnectionId();
  private readonly authority = new NativeServiceAuthorityState();
  private port: chrome.runtime.Port | null = null;
  private leaseTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingHello: AppHelloMessage | null = null;
  private pendingQuitHello: AppHelloMessage | null = null;
  private readonly deps: ResolvedNativeRuntimeServiceDeps;
  private readonly heartbeat = new NativeHeartbeatController({
    getHandshakeAccepted: () => this.pendingHello !== null,
    post: (message) => this.post(message),
    reconnect: () => this.reconnectAfterStaleHeartbeat(),
    handshakeTimedOut: () => {
      this.disconnect('error');
      this.status = applyNativeStartupError(
        this.status,
        new Error('Native app handshake timed out')
      );
    },
  });
  private readonly historyRetry = createNativeHistoryRetry({
    target: () => {
      const lease = this.status.controllerLease;
      if (
        !this.port ||
        !lease ||
        !this.ownsLease(lease) ||
        (!this.historyEnabled('cursor') && !this.historyEnabled('events'))
      )
        return null;
      return { connectionId: this.connectionId, controllerLeaseId: lease.controllerLeaseId };
    },
    resume: (lease) => this.ingestion.resumePendingHistoryTransfers(lease),
    post: (message) => this.post(message),
    warn: () => this.warn('Native history retry remains pending'),
  });
  private historyEnabled(kind: 'cursor' | 'events') {
    return (
      (kind === 'cursor' ? NATIVE_CURSOR_TRAJECTORY_ENABLED : NATIVE_RECORDING_EVENTS_ENABLED) &&
      supportsNativeRecordingHistory(this.status.capabilities, kind)
    );
  }
  private readonly ingestion;
  private status: NativeAppRuntimeStatus;
  private readonly warn = (message: string) => logger.warn(message);

  constructor(deps: ResolvedNativeRuntimeServiceDeps) {
    this.deps = deps;
    this.status = createInitialNativeAppRuntimeStatus(deps.hostName);
    this.ingestion = createNativeAppIngestionController({
      isHistoryEnabled: (kind) => this.historyEnabled(kind),
      getCurrentControllerLeaseId: () => {
        const lease = this.status.controllerLease;
        return lease && this.ownsLease(lease) ? lease.controllerLeaseId : null;
      },
    });
  }

  async canAutoConnect(): Promise<boolean> {
    if (this.clearingPause || this.autoConnectPaused) return false;
    const generation = this.intentGeneration;
    const pause = await readNativeAppAutoConnectPause(this.deps.storage.session);
    if (generation !== this.intentGeneration) return false;
    if (pause && !this.port && this.status.connectionState === 'not-connected') {
      this.autoConnectPaused = true;
      if (pause !== true) this.status = { ...this.status, connectionState: pause };
    }
    return !pause && !this.autoConnectPaused;
  }

  connect(
    reason: NativeControllerAcquireReason = 'initial-connect',
    connectionIntent: 'user-requested' | 'automatic' = 'automatic'
  ): void {
    if (this.port || this.autoConnectPaused || this.clearingPause) {
      return;
    }
    this.clearAuthority('connecting');
    this.connectionId = createNativeConnectionId();
    void cleanupStaleNativeTransferSessions();
    try {
      this.openPort(reason, connectionIntent);
    } catch (error) {
      this.port = null;
      this.clearAuthority('missing-host');
      this.status = applyNativeStartupError(this.status, error);
      this.scheduleReconnect();
    }
  }

  async getStatus() {
    // The first settings query can wake the worker before permission reconciliation.
    if (!this.port && this.status.connectionState === 'not-connected') {
      await this.canAutoConnect().catch(() => this.warn('Could not restore Desktop status'));
    }
    return this.status;
  }

  async render(action: NativeRenderAction): Promise<NativeRenderResponse> {
    this.renderSession?.refresh();
    this.renderSession ??= createNativeRenderSession({
      hostName: this.deps.hostName,
      hello: this.pendingHello,
      acquired: this.acquired?.registered ? this.acquired.identity : null,
      getOwnedLease: () => {
        const lease = this.status.controllerLease;
        return this.port && lease && this.ownsLease(lease) ? lease : null;
      },
      post: this.post,
      onClose: () => {
        this.renderSession = null;
        interruptNativeRender();
      },
    });
    const result = await runNativeRender(action, this.renderSession?.channel ?? null);
    const lease = this.status.controllerLease;
    if (
      action.op === 'check' &&
      result.success &&
      !result.offer &&
      this.port &&
      this.pendingHello &&
      !this.pendingHello.capabilities.renderJobs &&
      lease &&
      this.ownsLease(lease)
    )
      return { success: false, error: 'unsupported' };
    return result;
  }

  revokeRenderPermission(): void {
    this.renderSession?.close();
    void revokeNativeRender().catch(() => this.warn('Desktop export revocation pending'));
  }

  disconnectForPermissionRevocation(): void {
    this.disconnect('not-connected');
  }

  async reconnect(): Promise<void> {
    const reason = this.status.connectionState;
    this.disconnect(isNativeCompatibilityFailure(reason) ? reason : 'not-connected');
    const generation = this.intentGeneration;
    this.clearingPause = true;
    try {
      const cleared = await setNativeAppAutoConnectPaused(
        this.deps.storage.session,
        false,
        () => generation === this.intentGeneration
      );
      if (!cleared || generation !== this.intentGeneration) return;
    } finally {
      if (generation === this.intentGeneration) this.clearingPause = false;
    }
    this.autoConnectPaused = false;
    this.heartbeat.resetRetries();
    this.connect('initial-connect', 'user-requested');
  }

  quiesceForPrivacyErasure(): void {
    this.disconnect('not-connected');
    this.autoConnectPaused = false;
  }

  async trustClient(clientId: string): Promise<void> {
    const hello = this.pendingHello;
    const port = this.port;
    if (
      !hello ||
      hello.appIdentity.clientId !== clientId ||
      this.status.connectionState !== 'trust-required'
    ) {
      throw new Error('Desktop identity changed. Check the connection again.');
    }
    const isCurrent = () => this.port === port && this.pendingHello === hello;
    const saved = await trustNativeAppClient({
      storage: this.deps.storage.local,
      hostName: this.deps.hostName,
      clientId,
      isCurrent,
    });
    if (saved && isCurrent()) this.dispatch(hello);
  }

  async forgetClient(): Promise<void> {
    this.disconnect('not-connected');
    await Promise.all([
      forgetNativeAppClient(this.deps.storage.local),
      revokeNativeRender().catch(() => {
        throw new Error('Desktop export withdrawal failed');
      }),
    ]);
  }

  private openPort(
    reason: NativeControllerAcquireReason,
    connectionIntent: 'user-requested' | 'automatic'
  ): void {
    this.port = openNativeRuntimePort({
      connectNative: this.deps.connectNative,
      connectionIntent,
      handleDisconnect: (port) => this.handleDisconnect(port),
      handleMessage: this.handleMessage,
      onSetAdvertisement: (advertised) => {
        this.setAdvertised = advertised;
      },
      hostName: this.deps.hostName,
      reason,
      setPendingReason: (nextReason) => {
        this.authority.setPendingReason(nextReason);
      },
    });
    this.heartbeat.start();
  }

  private disconnect(nextState: Parameters<typeof clearNativeAuthorityStatus>[1]): void {
    this.intentGeneration += 1;
    this.clearingPause = false;
    const activePort = this.port;
    this.port = null;
    try {
      activePort?.disconnect();
    } catch {
      logger.warn('Failed to disconnect native app');
    }
    this.clearAuthority(nextState);
  }

  private handleDisconnect(disconnectedPort: chrome.runtime.Port | null): void {
    if (disconnectedPort !== this.port) {
      return;
    }
    const lastError = runtimeInfo.getLastError();
    const pendingQuit = this.pendingQuitHello;
    this.port = null;
    this.clearAuthority(lastError?.message?.includes('policy') ? 'policy-denied' : 'missing-host');
    this.status = applyNativeDisconnectError(this.status, lastError);
    if (pendingQuit) {
      // Resolve the installation pin before accepting Quit or retrying this closed bridge.
      this.pendingHello = pendingQuit;
      this.pendingQuitHello = pendingQuit;
      return;
    }
    if (this.status.connectionState !== 'policy-denied') this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.heartbeat.scheduleReconnect()) {
      this.status = { ...this.status, connectionState: 'reconnecting' };
    } else {
      this.status = applyNativeStartupError(
        { ...this.status, connectionState: 'error' },
        new Error('Native app reconnect attempts exhausted')
      );
    }
  }

  private handleUserQuit(): void {
    if (!this.authority.getHandshakeAccepted()) return;
    this.disconnect('not-connected');
    this.revokeRenderPermission();
    this.pauseAutoConnect(true);
  }

  private pauseAutoConnect(reason: NativeCompatibilityFailure | true): void {
    this.autoConnectPaused = true;
    const generation = this.intentGeneration;
    void setNativeAppAutoConnectPaused(
      this.deps.storage.session,
      reason,
      () => generation === this.intentGeneration
    ).catch((error: unknown) => {
      if (generation !== this.intentGeneration) return;
      if (reason === true)
        this.status = applyNativeStartupError({ ...this.status, connectionState: 'error' }, error);
      else this.warn('Could not save Desktop compatibility status for this browser session');
    });
  }

  private clearAuthority(nextState: Parameters<typeof clearNativeAuthorityStatus>[1]): void {
    this.pendingHello = null;
    this.pendingQuitHello = null;
    this.acquired = null;
    this.renderSession?.close();
    this.setAdvertised = false;
    this.recordingSet?.close();
    this.recordingSet = null;
    this.authority.clear();
    if (this.leaseTimer !== null) clearTimeout(this.leaseTimer);
    this.leaseTimer = null;
    this.heartbeat.stop();
    this.historyRetry.stop();
    this.status = clearNativeAuthorityStatus(this.status, nextState);
  }

  private post = (message: NativeAppOutboundMessage): void => {
    const activePort = this.port;
    try {
      activePort?.postMessage(message);
    } catch (error) {
      if (activePort && activePort === this.port) {
        this.handleDisconnect(activePort);
        this.status = applyNativeStartupError(
          this.status,
          message.type === 'extension.render.request' ||
            message.type.startsWith('extension.recording.set.')
            ? undefined
            : error
        );
      }
    }
  };

  private acquire(reason: NativeControllerAcquireReason): void {
    if (this.leaseTimer !== null) clearTimeout(this.leaseTimer);
    this.leaseTimer = setTimeout(() => {
      this.disconnect('error');
      this.status = applyNativeStartupError(
        this.status,
        new Error('Native app handshake timed out')
      );
    }, 15_000);
    const hello = this.pendingHello;
    void postNativeControllerAcquire({
      connectionId: this.connectionId,
      extensionId: chrome.runtime.id,
      getConnectionId: () => this.connectionId,
      getPort: () => (this.pendingHello === hello ? this.port : null),
      port: this.port,
      onAcquired: (identity) => {
        // A lease received before this acquisition cannot authorize the next render.
        this.recordingSet?.close();
        this.recordingSet = null;
        this.acquired = { identity, registered: false };
      },
      reason,
      storage: this.deps.storage,
      updateStatus: (updater) => {
        this.status = updater(this.status);
      },
    });
  }

  private reconnectAfterStaleHeartbeat(): void {
    this.disconnect('not-connected');
    this.connect('stale-controller-recovery');
  }

  private ownsLease = (message: { controllerLeaseId: string }): boolean => {
    return this.authority.ownsLease(this.status, message);
  };

  private readonly handleMessage = (
    rawMessage: unknown,
    messagePort: chrome.runtime.Port
  ): void => {
    if (messagePort !== this.port) {
      return;
    }
    const parsed = parseNativeRuntimeMessage({
      rawMessage,
      status: this.status,
      warn: this.warn,
    });
    this.status = parsed.status;
    if (!parsed.message) {
      const failure = this.status;
      this.disconnect(failure.connectionState);
      this.status = { ...this.status, error: failure.error };
      if (
        failure.connectionState === 'incompatible-protocol' &&
        typeof rawMessage === 'object' &&
        rawMessage !== null &&
        'type' in rawMessage &&
        rawMessage.type === 'app.hello'
      )
        this.pauseAutoConnect(failure.connectionState);
      return;
    }
    if (parsed.message.type === 'app.hello') {
      void this.receiveHello(parsed.message, messagePort);
      return;
    }
    const refusal = nativeHandshakeRefusal(parsed.message);
    if (!this.pendingHello || refusal) {
      if (!this.pendingHello && refusal) {
        this.disconnect(refusal);
        this.pauseAutoConnect(refusal);
      }
      return;
    }
    if (parsed.message.type === 'app.connection.closed') {
      if (this.authority.getHandshakeAccepted()) this.handleUserQuit();
      else this.pendingQuitHello = this.pendingHello;
      return;
    }
    if (!this.authority.getHandshakeAccepted()) {
      if (parsed.message.type === 'app.pong') this.heartbeat.notePong();
      return;
    }
    if (parsed.message.type === 'app.controller.lease' && !this.acquired) return;
    this.dispatch(parsed.message);
  };

  private async receiveHello(hello: AppHelloMessage, port: chrome.runtime.Port): Promise<void> {
    const pendingReason = this.authority.getPendingReason();
    const setAdvertised = this.setAdvertised;
    if (this.pendingHello) this.connectionId = createNativeConnectionId();
    this.clearAuthority('connecting');
    this.setAdvertised = setAdvertised;
    this.authority.setPendingReason(pendingReason);
    const next = applyNativeHelloAuthority({
      message: hello,
      pendingReason: null,
      status: this.status,
    });
    this.status = next.status;
    if (!next.handshakeAccepted) {
      const reason = next.status.connectionState;
      this.disconnect(reason);
      if (isNativeCompatibilityFailure(reason)) this.pauseAutoConnect(reason);
      return;
    }
    this.pendingHello = hello;
    this.heartbeat.start();
    this.status = { ...this.status, connectionState: 'trust-required', controllerLease: null };
    try {
      const trusted = await isNativeAppTrusted(
        this.deps.storage.local,
        this.deps.hostName,
        hello.appIdentity.clientId
      );
      if (this.pendingHello !== hello) return;
      const closedWithQuit = this.port === null && this.pendingQuitHello === hello;
      if (this.port !== port && !closedWithQuit) return;
      if (trusted && this.pendingQuitHello === hello) {
        this.authority.setHandshakeAccepted(true);
        this.handleUserQuit();
      } else if (closedWithQuit) {
        this.clearAuthority('missing-host');
        this.scheduleReconnect();
      } else if (trusted) this.dispatch(hello);
    } catch (error) {
      if (this.pendingHello === hello) {
        this.disconnect('error');
        this.status = applyNativeStartupError(this.status, error);
      }
    }
  }

  private dispatch(message: NativeAppInboundMessage): void {
    const messagePort = this.port;
    const currentHello = this.pendingHello;
    dispatchNativeRuntimeMessage(
      {
        acceptRenderReply: (reply) => this.renderSession?.accept(reply),
        receiveRecordingSet: (incoming) => {
          if (
            !this.setAdvertised ||
            !this.pendingHello ||
            !this.acquired?.registered ||
            !messagePort
          )
            return;
          const hello = this.pendingHello;
          const acquired = this.acquired;
          this.recordingSet ??= createRecordingSetSession({
            hello,
            acquired: acquired.identity,
            hostName: this.deps.hostName,
            trusted: () =>
              isNativeAppTrusted(
                this.deps.storage.local,
                this.deps.hostName,
                hello.appIdentity.clientId
              ),
            lease: () => {
              const lease = this.status.controllerLease;
              return this.port === messagePort &&
                this.pendingHello === hello &&
                this.acquired === acquired &&
                lease &&
                this.ownsLease(lease)
                ? lease
                : null;
            },
            post: this.post,
          });
          this.recordingSet?.receive(incoming);
        },
        acceptLeaseGeneration: () => {
          if (this.leaseTimer !== null) clearTimeout(this.leaseTimer);
          this.leaseTimer = null;
          this.heartbeat.resetRetries();
          this.authority.acceptLeaseGeneration();
          if (this.acquired) this.acquired.registered = true;
          this.historyRetry.start();
        },
        acquire: (reason) => this.acquire(reason),
        clearPendingReason: () => {
          this.authority.setPendingReason(null);
        },
        getConnectionId: () => this.connectionId,
        getHandshakeAccepted: () => this.authority.getHandshakeAccepted(),
        getPendingReason: () => this.authority.getPendingReason(),
        getStatus: () => this.status,
        ingestion: this.ingestion,
        consumeInvocation: (message) => this.authority.consumeInvocation(message, this.warn),
        notePong: () => {
          this.heartbeat.notePong();
        },
        ownsLease: this.ownsLease,
        post: (response) => {
          if (messagePort !== this.port || currentHello !== this.pendingHello) return;
          if ('controllerLeaseId' in response && !this.ownsLease(response)) return;
          this.post(response);
        },
        setHandshakeAccepted: (accepted) => {
          this.authority.setHandshakeAccepted(accepted);
        },
        setStatus: (status) => {
          this.status = status;
          this.renderSession?.refresh();
          if (this.recordingSet && !this.recordingSet.refresh()) this.recordingSet = null;
        },
        warn: this.warn,
      },
      message
    );
  }
}

export function createNativeAppRuntimeService(
  deps: Partial<NativeAppRuntimeServiceDeps> = {}
): NativeAppRuntimeService {
  return new Controller(resolveNativeRuntimeServiceDeps(deps));
}
