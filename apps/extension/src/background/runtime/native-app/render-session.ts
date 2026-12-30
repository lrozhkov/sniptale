// policyStateId: native-render-capabilities
import {
  matchesRenderReply,
  RENDER_JOBS_PROTOCOL,
  RENDER_JOBS_ENVELOPE_VERSION,
  renderRequestSchema,
  type RenderCommand,
  type RenderOffer,
  type RenderReply,
  type RenderRequest,
  type SizeProbe,
} from '@sniptale/runtime-contracts/video/render-jobs';
import type {
  AppControllerLeaseMessage,
  AppHelloMessage,
  NativeControllerIdentity,
} from '../../../contracts/native-app';
import { observeNativeIngestionAuthority } from '../../capture/native-app/lifecycle-gate';

/** Only the trusted background job can issue commands through this lease. */
export interface NativeRenderChannel {
  readonly signal: AbortSignal;
  readonly owner: string;
  readonly offer: RenderOffer;
  assertLive(): void;
  /** Only a paired server may supply a sealed channel instead of Desktop's direct dispatch. */
  readonly server?: {
    readonly httpsOrigin?: string;
    checkMp4?(signal: AbortSignal, size?: SizeProbe): Promise<number>;
    prepareCommand(
      command: RenderCommand,
      bitrate?: number
    ): Promise<() => Promise<RenderReply['reply']>>;
    exchangeBlock(
      grant: Extract<RenderReply['reply'], { op: 'granted' }>,
      upload: Uint8Array<ArrayBuffer> | undefined,
      signal: AbortSignal
    ): Promise<Uint8Array<ArrayBuffer> | null>;
  };
  request(command: RenderCommand): Promise<RenderReply['reply']>;
}

interface PendingRequest {
  message: RenderRequest;
  deadline: number;
  timer: ReturnType<typeof setTimeout>;
  resolve(reply: RenderReply['reply']): void;
  reject(error: Error): void;
}

interface SessionOptions {
  hostName: string;
  hello: AppHelloMessage | null;
  acquired: NativeControllerIdentity | null;
  getOwnedLease(): AppControllerLeaseMessage | null;
  post(request: RenderRequest): void;
  onClose(): void;
}

function matchesController(
  lease: AppControllerLeaseMessage,
  identity: NativeControllerIdentity
): boolean {
  const { controller } = lease;
  return (
    controller.extensionId === identity.extensionId &&
    controller.browserFamily === identity.browserFamily &&
    controller.profileKey === identity.profileKey &&
    controller.connectionId === identity.connectionId
  );
}

/** Bind the hello to the exact controller identity sent on this native port. */
export function createNativeRenderSession(options: SessionOptions) {
  const { hello, acquired } = options;
  const lease = options.getOwnedLease();
  const offer = hello?.capabilities.renderJobs;
  if (
    !offer ||
    hello?.platform.kind !== 'windows' ||
    hello.install.platform.kind !== 'windows' ||
    !acquired ||
    !lease ||
    !matchesController(lease, acquired)
  )
    return null;
  const authority = observeNativeIngestionAuthority();
  if (!authority) return null;

  const { connectionId, extensionId, browserFamily, profileKey } = acquired;
  const { controllerLeaseId } = lease;
  const owner = JSON.stringify([
    options.hostName,
    hello.appIdentity.clientId,
    extensionId,
    browserFamily,
    profileKey,
  ]);
  if (owner.length > 1024) return null;

  const controller = new AbortController();
  const { signal } = controller;
  const pending = new Map<string, PendingRequest>();
  let expiresAt = lease.expiresAtEpochMs;
  let expiry: ReturnType<typeof setTimeout>;

  const close = () => {
    if (signal.aborted) return;
    clearTimeout(expiry);
    authority.removeEventListener('abort', close);
    controller.abort();
    for (const request of pending.values()) {
      clearTimeout(request.timer);
      request.reject(new Error('offline'));
    }
    pending.clear();
    options.onClose();
  };

  function scheduleExpiry(): ReturnType<typeof setTimeout> {
    return setTimeout(
      () => {
        if (Date.now() >= expiresAt) close();
        else expiry = scheduleExpiry();
      },
      Math.min(2_147_483_647, expiresAt - Date.now())
    );
  }

  const refresh = (): boolean => {
    if (signal.aborted) return false;
    const current = options.getOwnedLease();
    if (
      !current ||
      current.controllerLeaseId !== controllerLeaseId ||
      !matchesController(current, acquired) ||
      expiresAt <= Date.now()
    ) {
      close();
      return false;
    }
    if (expiresAt !== current.expiresAtEpochMs) {
      expiresAt = current.expiresAtEpochMs;
      clearTimeout(expiry);
      expiry = scheduleExpiry();
    }
    return true;
  };

  function assertLive(): void {
    if (!refresh()) throw new Error('offline');
  }

  function accept(response: RenderReply): void {
    const request = pending.get(response.requestId);
    if (!request || !refresh() || !matchesRenderReply(request.message, response)) return;
    pending.delete(response.requestId);
    clearTimeout(request.timer);
    if (Date.now() >= request.deadline) request.reject(new Error('offline'));
    else request.resolve(response.reply);
  }

  function request(command: RenderCommand): Promise<RenderReply['reply']> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) throw new Error('offline');
      const requestId = crypto.randomUUID();
      const parsed = renderRequestSchema.safeParse({
        type: 'extension.render.request',
        protocolVersion: RENDER_JOBS_ENVELOPE_VERSION,
        protocol: RENDER_JOBS_PROTOCOL,
        requestId,
        connectionId,
        request: command,
      });
      if (!parsed.success || pending.has(requestId)) throw new Error('failed');
      // Desktop can wait up to 30 seconds for a separate consent dialog.
      const timeout = command.op === 'prepare' || command.op === 'cancel' ? 35_000 : 15_000;
      const timer = setTimeout(() => {
        pending.delete(requestId);
        reject(new Error('offline'));
      }, timeout);
      pending.set(requestId, {
        message: parsed.data,
        deadline: Date.now() + timeout,
        timer,
        resolve,
        reject,
      });
      try {
        assertLive();
        options.post(parsed.data);
      } catch {
        close();
      }
    });
  }

  expiry = scheduleExpiry();
  authority.addEventListener('abort', close, { once: true });
  const channel: NativeRenderChannel = { signal, owner, offer, assertLive, request };
  return { channel, accept, refresh, close };
}
