import { EFFECT_RUNTIME_RESOURCE_LIMITS } from '../../features/video/composition/effect-runtime/runtime/resource-limits';
import { runtimeInfo } from '@sniptale/platform/browser/runtime';

import { closeEffectRuntimeBitmaps } from '../../contracts/effect-runtime/bitmap-lifetime';
import { createEffectRuntimeFailure } from '../../contracts/effect-runtime/identity';
import {
  createEffectRuntimeSandboxConnectionNonce,
  createEffectRuntimeSandboxUrl,
  isEffectRuntimeSandboxReady,
} from '../../contracts/effect-runtime/sandbox-connection';
import {
  EFFECT_RUNTIME_SANDBOX_CONNECT_MESSAGE,
  type EffectRuntimeCommandResult,
  type EffectRuntimeFrameFailure,
  type EffectRuntimeFrameResult,
  type EffectRuntimeModelPreparationResult,
  type EffectRuntimeModelVerificationResult,
  type EffectRuntimeSceneResult,
  type EffectRuntimeRenderCommand,
} from '../../contracts/effect-runtime/types';
import type { PendingEffectRuntimeRequest } from './effect-runtime-sandbox-request';
import {
  renderEffectRuntimeSandboxFrame,
  type EffectRuntimeSandboxRenderAuthority,
  type EffectRuntimeSandboxSession,
} from './effect-runtime-sandbox-render';

export const EFFECT_RUNTIME_SANDBOX_PAGE_PATH =
  'apps/extension/src/effect-runtime-sandbox/index.html';

export class EffectRuntimeSandboxSessionManager {
  private readonly active = new Set<PendingEffectRuntimeRequest>();
  private readonly acknowledgedAssetSelections = new Set<string>();
  private readonly acknowledgedDocuments = new Set<string>();
  private requestCount = 0;
  private modelPending = false;
  private readonly waitingRequests: { start(): void; refuse(): void }[] = [];
  private disposed = false;
  private startupUnavailable = false;
  private speculativeTimeout = false;
  private frameReuseContext = {};
  private modelGeneration = {};
  private session: EffectRuntimeSandboxSession | null = null;
  private sessionLoaded = false;
  private sessionHealthy = false;

  constructor(
    private readonly ownerDocument: Document,
    private readonly configuration: {
      loadTimeoutMs: number;
      requestTimeoutMs: number;
      compositionBackend?: 'gpu-preview' | 'gpu-scene' | 'gpu-scene-plan';
    }
  ) {}

  /** Local completed-content generation; client cancellation does not retire valid pixels. */
  get gpuFrameReuseContext(): object | undefined {
    return this.disposed ? undefined : this.frameReuseContext;
  }

  get modelPreparationContext(): object | undefined {
    return this.disposed ? undefined : this.modelGeneration;
  }

  /** Reuse requires a loaded current session with no active/waiting work and no failure since readiness. */
  isReusableIdle(): boolean {
    return (
      !this.disposed &&
      !this.startupUnavailable &&
      !this.speculativeTimeout &&
      this.sessionHealthy &&
      this.session !== null &&
      this.sessionLoaded &&
      this.session.controlPort !== null &&
      !this.modelPending &&
      this.requestCount === 0 &&
      this.waitingRequests.length === 0 &&
      this.active.size === 0
    );
  }

  /** Startup refusal lasts until the owning executor is replaced. */
  preload(): void {
    if (this.disposed || this.startupUnavailable) return;
    try {
      this.ensureSession();
    } catch {
      this.clearSession();
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.sessionLoaded = false;
    this.sessionHealthy = false;
    this.refuseWaitingRequests();
    this.clearSession();
    for (const pending of this.active) {
      pending.finish(createEffectRuntimeFailure(pending.request, 'crashed'));
    }
  }

  async renderFrame(command: EffectRuntimeRenderCommand): Promise<EffectRuntimeFrameResult> {
    if (this.configuration.compositionBackend === 'gpu-scene-plan') {
      closeEffectRuntimeBitmaps(command.inputFrames);
      return createEffectRuntimeFailure(command, 'inputRejected');
    }
    return this.withAdmission(command, () =>
      renderEffectRuntimeSandboxFrame(this.createRenderAuthority(), command)
    );
  }

  async prepareGpuFrame(
    command: EffectRuntimeRenderCommand,
    signal?: AbortSignal
  ): Promise<EffectRuntimeSceneResult> {
    if (
      this.configuration.compositionBackend !== 'gpu-scene' &&
      this.configuration.compositionBackend !== 'gpu-scene-plan'
    ) {
      closeEffectRuntimeBitmaps(command.inputFrames);
      return createEffectRuntimeFailure(command, 'inputRejected');
    }
    const result = await this.withAdmission(
      command,
      () =>
        renderEffectRuntimeSandboxFrame(this.createRenderAuthority(), command, 'prepareGpuFrame'),
      signal
    );
    if (this.configuration.compositionBackend === 'gpu-scene-plan' && result.kind === 'frame') {
      this.sessionHealthy = false;
      this.frameReuseContext = {};
      result.bitmap.close();
      return createEffectRuntimeFailure(command, 'outputRejected');
    }
    return result;
  }

  /** Admit only an idle, loaded physical owner with both immutable references acknowledged. */
  prepareResidentGpuFrame(
    command: EffectRuntimeRenderCommand,
    signal: AbortSignal | undefined,
    admit: () => boolean
  ): Promise<EffectRuntimeSceneResult> | undefined {
    if (
      this.configuration.compositionBackend !== 'gpu-scene' ||
      signal?.aborted ||
      Object.keys(command.inputFrames).length ||
      !this.isReusableIdle() ||
      !this.acknowledgedDocuments.has(command.documentRef.id) ||
      !this.acknowledgedAssetSelections.has(command.assetSelectionRef.id) ||
      !admit()
    )
      return;
    return this.withAdmission(
      command,
      () =>
        renderEffectRuntimeSandboxFrame(
          this.createRenderAuthority(),
          command,
          'prepareGpuFrame',
          signal,
          undefined,
          admit
        ),
      signal,
      false,
      true
    );
  }

  verifyModelInputs(
    command: EffectRuntimeRenderCommand,
    signal?: AbortSignal
  ): Promise<EffectRuntimeModelVerificationResult> | undefined {
    if (
      this.configuration.compositionBackend !== 'gpu-scene' ||
      this.disposed ||
      signal?.aborted ||
      this.modelPending
    )
      return;
    return this.runModelCommand(
      command,
      'verify',
      () =>
        renderEffectRuntimeSandboxFrame(
          this.createRenderAuthority(),
          command,
          'verifyModelInputs',
          signal
        ),
      signal
    );
  }

  /** Acknowledgements belong to this loaded broker, never to another physical owner. */
  hasVerifiedModelInputs(command: EffectRuntimeRenderCommand): boolean {
    return (
      !this.disposed &&
      this.sessionLoaded &&
      this.acknowledgedDocuments.has(command.documentRef.id) &&
      this.acknowledgedAssetSelections.has(command.assetSelectionRef.id)
    );
  }

  prepareModel(
    command: EffectRuntimeRenderCommand,
    signal?: AbortSignal,
    canAuthorize?: () => boolean
  ): Promise<EffectRuntimeModelPreparationResult> | undefined {
    if (
      this.configuration.compositionBackend !== 'gpu-scene' ||
      signal?.aborted ||
      !this.isReusableIdle()
    )
      return;
    return this.runModelCommand(
      command,
      'model',
      () =>
        renderEffectRuntimeSandboxFrame(
          this.createRenderAuthority(),
          command,
          'prepareModel',
          signal,
          () =>
            !this.disposed &&
            this.requestCount === 0 &&
            this.waitingRequests.length === 0 &&
            (canAuthorize?.() ?? true)
        ),
      signal
    );
  }

  private runModelCommand<T extends EffectRuntimeCommandResult>(
    command: EffectRuntimeRenderCommand,
    admissionKind: 'verify' | 'model',
    operation: () => Promise<T>,
    signal?: AbortSignal
  ): Promise<T | EffectRuntimeFrameFailure> {
    if (Object.keys(command.inputFrames).length) {
      closeEffectRuntimeBitmaps(command.inputFrames);
      return Promise.resolve(createEffectRuntimeFailure(command, 'inputRejected'));
    }
    this.modelPending = true;
    return this.withAdmission(command, operation, signal, admissionKind).finally(() => {
      this.modelPending = false;
    });
  }

  private withAdmission<T extends EffectRuntimeCommandResult>(
    command: EffectRuntimeRenderCommand,
    operation: () => Promise<T>,
    signal?: AbortSignal,
    advisory: false | 'verify' | 'model' = false,
    residentOnly = false
  ): Promise<T | EffectRuntimeFrameFailure> {
    const fail = (code: 'crashed' | 'stale' | 'queueDepthExceeded') => {
      closeEffectRuntimeBitmaps(command.inputFrames);
      return createEffectRuntimeFailure(command, code);
    };
    if (this.disposed || signal?.aborted)
      return Promise.resolve(fail(this.disposed ? 'crashed' : 'stale'));
    // An unused preload timeout must not permanently refuse the first actual frame.
    if (this.speculativeTimeout) {
      this.speculativeTimeout = false;
      this.startupUnavailable = false;
    }
    return new Promise((resolve, reject) => {
      const refuse = (code: 'crashed' | 'stale' | 'queueDepthExceeded') => {
        signal?.removeEventListener('abort', abort);
        resolve(fail(code));
      };
      const waiter = {
        start: async () => {
          signal?.removeEventListener('abort', abort);
          if (signal?.aborted) {
            refuse('stale');
            return;
          }
          if (!advisory) this.requestCount++;
          try {
            const result: T | EffectRuntimeFrameFailure = await operation();
            if (residentOnly && result.kind === 'error' && result.code === 'cacheMiss') {
              this.modelGeneration = {};
              resolve(result);
              return;
            }
            if (
              result.kind === 'error' &&
              (result.code === 'cacheMiss' || result.rendererReset !== true)
            ) {
              if (!advisory && result.code !== 'stale') this.sessionHealthy = false;
              if (result.code !== 'stale' && result.code !== 'queueDepthExceeded') {
                if (!advisory) this.frameReuseContext = {};
                if (
                  advisory !== 'verify' &&
                  (!advisory || ['crashed', 'malformed', 'timeout'].includes(result.code))
                )
                  this.modelGeneration = {};
              }
            }
            resolve(result);
          } catch (error) {
            if (!advisory) {
              this.sessionHealthy = false;
              this.frameReuseContext = {};
            }
            if (advisory !== 'verify') this.modelGeneration = {};
            reject(error);
          } finally {
            if (!advisory) this.requestCount--;
            this.drainRequests();
          }
        },
        refuse: () => refuse('crashed'),
      };
      const abort = () => {
        const index = this.waitingRequests.indexOf(waiter);
        if (index < 0) return;
        this.waitingRequests.splice(index, 1);
        refuse('stale');
        this.drainRequests();
      };
      if (advisory || this.requestCount < EFFECT_RUNTIME_RESOURCE_LIMITS.maxQueueDepth)
        void waiter.start();
      else if (this.waitingRequests.length < EFFECT_RUNTIME_RESOURCE_LIMITS.maxQueueDepth) {
        this.waitingRequests.push(waiter);
        signal?.addEventListener('abort', abort, { once: true });
      } else refuse('queueDepthExceeded');
    });
  }

  private drainRequests(): void {
    while (
      !this.disposed &&
      this.requestCount < EFFECT_RUNTIME_RESOURCE_LIMITS.maxQueueDepth &&
      this.waitingRequests.length
    )
      this.waitingRequests.shift()!.start();
  }

  private refuseWaitingRequests(): void {
    for (const waiter of this.waitingRequests.splice(0)) waiter.refuse();
  }

  private createRenderAuthority(): EffectRuntimeSandboxRenderAuthority {
    return {
      active: this.active,
      acknowledgedAssetSelections: this.acknowledgedAssetSelections,
      acknowledgedDocuments: this.acknowledgedDocuments,
      clearAcknowledgements: () => this.clearAcknowledgements(),
      clearSession: (expected) => this.clearSession(expected),
      ensureSession: () => this.ensureSession(),
      isCurrentSession: (session) => this.session === session,
      isDisposed: () => this.disposed,
      isStartupUnavailable: () => this.startupUnavailable,
      requestTimeoutMs: this.configuration.requestTimeoutMs,
    };
  }

  private ensureSession(): EffectRuntimeSandboxSession {
    if (this.startupUnavailable) throw new Error('EFFECT_RUNTIME_SANDBOX_STARTUP_UNAVAILABLE');
    if (this.session) return this.session;
    const connectionNonce = createEffectRuntimeSandboxConnectionNonce();
    const iframe = createSandboxIframe(
      this.ownerDocument,
      connectionNonce,
      this.configuration.compositionBackend
    );
    const created: EffectRuntimeSandboxSession = {
      cancelLoad: () => {},
      controlPort: null,
      iframe,
      load: Promise.resolve(),
    };
    created.load = initializeSandboxSession(
      created,
      connectionNonce,
      this.configuration.loadTimeoutMs
    );
    this.session = created;
    this.sessionLoaded = false;
    this.sessionHealthy = false;
    void created.load.then(
      () => {
        if (this.session !== created || this.disposed) return;
        this.sessionLoaded = true;
        this.sessionHealthy = true;
      },
      (error: unknown) => {
        // Retirement/cancellation of a previous session is not a startup refusal.
        if (this.session !== created || this.disposed) return;
        this.sessionLoaded = false;
        this.sessionHealthy = false;
        this.speculativeTimeout =
          this.requestCount === 0 &&
          error instanceof Error &&
          error.message === 'EFFECT_RUNTIME_SANDBOX_LOAD_TIMEOUT';
        this.startupUnavailable = true;
        this.clearSession(created);
      }
    );
    (this.ownerDocument.body ?? this.ownerDocument.documentElement).append(iframe);
    return created;
  }

  private clearAcknowledgements(): void {
    this.acknowledgedAssetSelections.clear();
    this.acknowledgedDocuments.clear();
  }

  private clearSession(expected: EffectRuntimeSandboxSession | null = this.session): void {
    if (!expected || this.session !== expected) return;
    this.session = null;
    this.sessionLoaded = false;
    this.sessionHealthy = false;
    this.frameReuseContext = {};
    this.modelGeneration = {};
    this.refuseWaitingRequests();
    this.clearAcknowledgements();
    expected.cancelLoad();
    expected.controlPort?.close();
    expected.controlPort = null;
    expected.iframe.remove();
    for (const pending of this.active) pending.retire();
  }
}

function createSandboxIframe(
  ownerDocument: Document,
  connectionNonce: string,
  compositionBackend?: 'gpu-preview' | 'gpu-scene' | 'gpu-scene-plan'
): HTMLIFrameElement {
  const iframe = ownerDocument.createElement('iframe');
  iframe.hidden = true;
  iframe.setAttribute('sandbox', 'allow-scripts');
  const url = new URL(runtimeInfo.getURL(EFFECT_RUNTIME_SANDBOX_PAGE_PATH));
  if (compositionBackend) url.searchParams.set('composition', compositionBackend);
  iframe.src = createEffectRuntimeSandboxUrl(url.href, connectionNonce);
  return iframe;
}

function initializeSandboxSession(
  session: EffectRuntimeSandboxSession,
  connectionNonce: string,
  timeoutMs: number
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      session.iframe.removeEventListener('load', onLoad);
      session.iframe.removeEventListener('error', onError);
      if (session.controlPort) {
        session.controlPort.onmessage = null;
        session.controlPort.onmessageerror = null;
      }
      if (error) reject(error);
      else resolve();
    };
    const onLoad = (): void => {
      try {
        session.controlPort = connectSandbox(session.iframe, connectionNonce, finish);
      } catch {
        finish(new Error('EFFECT_RUNTIME_SANDBOX_CONNECT_FAILED'));
      }
    };
    const onError = (): void => finish(new Error('EFFECT_RUNTIME_SANDBOX_LOAD_FAILED'));
    const timer = setTimeout(
      () => finish(new Error('EFFECT_RUNTIME_SANDBOX_LOAD_TIMEOUT')),
      timeoutMs
    );
    session.cancelLoad = () => finish(new Error('EFFECT_RUNTIME_SANDBOX_LOAD_CANCELLED'));
    session.iframe.addEventListener('load', onLoad, { once: true });
    session.iframe.addEventListener('error', onError, { once: true });
  });
}

function connectSandbox(
  iframe: HTMLIFrameElement,
  connectionNonce: string,
  finish: (error?: Error) => void
): MessagePort {
  const target = iframe.contentWindow;
  if (!target) throw new Error('EFFECT_RUNTIME_SANDBOX_WINDOW_UNAVAILABLE');
  const channel = new MessageChannel();
  channel.port1.onmessage = (event) => {
    if (event.ports.length === 0 && isEffectRuntimeSandboxReady(event.data, connectionNonce)) {
      finish();
      return;
    }
    for (const port of event.ports) port.close();
    closeEffectRuntimeBitmaps(event.data);
    finish(new Error('EFFECT_RUNTIME_SANDBOX_READY_INVALID'));
  };
  channel.port1.onmessageerror = () => finish(new Error('EFFECT_RUNTIME_SANDBOX_READY_MALFORMED'));
  channel.port1.start();
  try {
    target.postMessage(
      { connectionNonce, type: EFFECT_RUNTIME_SANDBOX_CONNECT_MESSAGE },
      { targetOrigin: '*', transfer: [channel.port2] }
    );
  } catch (error) {
    channel.port1.close();
    channel.port2.close();
    throw error;
  }
  return channel.port1;
}
