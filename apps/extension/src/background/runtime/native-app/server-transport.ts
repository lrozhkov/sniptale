// policyStateId: render-server-pairing
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { browserPermissions } from '@sniptale/platform/browser/permissions';
import { runtimeInfo } from '@sniptale/platform/browser/runtime';
import {
  createRenderIdentity,
  encodeRenderBytes,
  decodeRenderBytes,
  openRenderLink,
} from '@sniptale/platform/security/render-link';
import {
  RENDER_JOBS_PROTOCOL,
  RENDER_JOBS_ENVELOPE_VERSION,
  matchesRenderReply,
  renderRequestSchema,
  type RenderCommand,
  sizeProbeSchema,
} from '@sniptale/runtime-contracts/video/render-jobs';
import {
  renderServerLimits as limits,
  renderHttpsOriginSchema,
  sealedRenderSchema,
  serverHelloSchema,
  serverPairSchema,
  incomingServerResponseSchema,
  serverOffer,
  type ServerRequest,
  type ServerResponse,
} from '@sniptale/runtime-contracts/video/render-server';
import type { RenderTrust } from '../../../composition/persistence/recordings/render-trust';
import { renderServerPermission } from '../../../contracts/native-app/render';
import type { NativeRenderChannel } from './render-session';

function requireServer(ok: unknown, reason = 'offline'): asserts ok {
  if (!ok) throw new Error(reason);
}

export async function serverPermission(httpsOrigin?: string) {
  return browserPermissions.contains({ origins: [renderServerPermission(httpsOrigin)] });
}

function extensionId() {
  return new URL(runtimeInfo.getURL('')).hostname;
}

// Keep the actual fetch before the first await. ACK hands off under the final library read.
async function post(
  endpoint: number | string,
  kind: 'pair' | 'exchange',
  value: unknown,
  signal: AbortSignal,
  mp4Check = false
) {
  const max = kind === 'pair' ? limits.maxHandshake : limits.maxEnvelope;
  const body = JSON.stringify(value);
  requireServer(body.length <= max);
  signal.throwIfAborted();
  const origin =
    typeof endpoint === 'number'
      ? 'http://127.0.0.1:' + endpoint
      : renderHttpsOriginSchema.parse(endpoint);
  const response = await fetch(origin + limits[kind], {
    method: 'POST',
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    mode: 'cors',
    headers: { 'Content-Type': 'application/json' },
    body,
    signal: AbortSignal.any([signal, AbortSignal.timeout(mp4Check ? 20_000 : 10_000)]),
  });
  const reader = response.body?.getReader();
  try {
    // An older paired server does not understand the optional MP4 operation.
    requireServer(response.status !== 403, mp4Check ? 'unsupported' : 'denied');
    const size = response.headers.get('Content-Length');
    requireServer(
      reader &&
        response.status === 200 &&
        !response.redirected &&
        response.headers.get('Content-Type') === 'application/json' &&
        !response.headers.has('Content-Encoding') &&
        !response.headers.has('Content-Range') &&
        size &&
        /^[1-9][0-9]{0,5}$/.test(size) &&
        Number(size) <= max
    );
    const data = new Uint8Array(Number(size));
    let offset = 0;
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      requireServer(part.value.length <= data.length - offset);
      data.set(part.value, offset);
      offset += part.value.length;
    }
    requireServer(offset === data.length);
    signal.throwIfAborted();
    const result: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
    return result;
  } finally {
    await reader?.cancel().catch(() => undefined);
  }
}

/** Reuse the installation identity only for a user-approved re-pair with the same node. */
export async function askRenderServer(
  endpoint: number | string,
  previous: RenderTrust | null,
  signal: AbortSignal
) {
  const httpsOrigin =
    typeof endpoint === 'string' ? renderHttpsOriginSchema.parse(endpoint) : undefined;
  requireServer(
    !previous || (previous.pair.httpsOrigin ?? previous.pair.port) === endpoint,
    'stale'
  );
  const identity = previous
    ? { privateKey: previous.privateKey, publicKey: previous.pair.clientPublic }
    : await createRenderIdentity();
  const hello = serverHelloSchema.parse({
    protocol: RENDER_JOBS_PROTOCOL,
    extensionId: extensionId(),
    ...(typeof endpoint === 'number' ? { port: endpoint } : { httpsOrigin: endpoint }),
    challenge: crypto.randomUUID(),
    clientPublic: identity.publicKey,
  });
  requireServer(await serverPermission(httpsOrigin), 'denied');
  const pair = serverPairSchema.parse(await post(endpoint, 'pair', hello, signal));
  const ttl = pair.expiresAt - Date.now();
  requireServer(
    ttl > 0 &&
      ttl <= limits.pairingMs &&
      pair.extensionId === hello.extensionId &&
      pair.clientPublic === hello.clientPublic &&
      pair.challenge === hello.challenge &&
      pair.httpsOrigin === httpsOrigin &&
      (pair.httpsOrigin ?? pair.port) === endpoint &&
      (!previous || (previous.pair.serverId === pair.serverId && previous.pair.port === pair.port)),
    'stale'
  );
  return { pair, privateKey: identity.privateKey };
}

export async function openServerTransport(trust: RenderTrust, signal: AbortSignal) {
  const { pair, privateKey } = trust;
  requireServer(extensionId() === pair.extensionId, 'denied');
  const link = await openRenderLink(pair, privateKey, 'client');
  const { port, connectionId, httpsOrigin } = pair;
  const assertLive = () => signal.throwIfAborted();
  assertLive();

  async function prepare(body: ServerRequest['body'], requestSignal = signal) {
    const id = crypto.randomUUID();
    const expiresAt = Date.now() + limits.messageMs;
    const sealed = await link.seal({ id, expiresAt, body });
    requireServer(await serverPermission(httpsOrigin), 'denied');
    assertLive();
    let used = false;
    return async (): Promise<ServerResponse['body']> => {
      requireServer(!used && expiresAt > Date.now(), 'stale');
      used = true;
      assertLive();
      const raw = await post(
        httpsOrigin ?? port,
        'exchange',
        sealed,
        requestSignal,
        body.op === 'mp4-v1' || body.op === 'size-v1'
      );
      const envelope = await link.open(sealedRenderSchema.parse(raw));
      const reply = incomingServerResponseSchema.parse(envelope);
      requireServer(reply.id === id && Date.now() < expiresAt, 'integrity');
      requestSignal.throwIfAborted();
      assertLive();
      return reply.body;
    };
  }

  async function prepareCommand(request: RenderCommand, bitrate?: number) {
    const message = renderRequestSchema.parse({
      type: 'extension.render.request',
      protocol: RENDER_JOBS_PROTOCOL,
      protocolVersion: RENDER_JOBS_ENVELOPE_VERSION,
      connectionId,
      requestId: crypto.randomUUID(),
      request,
    });
    const dispatch = await prepare({
      op: 'command',
      message,
      ...(bitrate === undefined ? {} : { bitrate }),
    });
    return async () => {
      const response = await dispatch();
      requireServer(
        response.op === 'reply' && matchesRenderReply(message, response.message),
        'integrity'
      );
      return response.message.reply;
    };
  }

  const channel: NativeRenderChannel = {
    signal,
    offer: serverOffer,
    assertLive,
    owner: JSON.stringify([
      'server',
      pair.serverId,
      pair.extensionId,
      pair.clientPublic,
      port,
      ...(httpsOrigin ? [httpsOrigin] : []),
    ]),
    request: async (request) => (await prepareCommand(request))(),
    server: {
      ...(httpsOrigin ? { httpsOrigin } : {}),
      prepareCommand,
      async checkMp4(operation, size) {
        const body = size
          ? { ...sizeProbeSchema.parse(size), op: 'size-v1' as const }
          : { op: 'mp4-v1' as const };
        const dispatch = await prepare(body, AbortSignal.any([signal, operation]));
        const result = await dispatch();
        const now = Date.now();
        requireServer(
          result.op === body.op &&
            result.offer &&
            result.expiresAt > now &&
            result.expiresAt <= now + limits.mp4Ms,
          'unsupported'
        );
        return result.expiresAt;
      },
      async exchangeBlock(grant, upload, operation) {
        const { ticket, length, expiresAtEpochMs } = grant;
        requireServer(grant.port === port && grant.direction === (upload ? 'upload' : 'download'));
        const requestSignal = AbortSignal.any([signal, operation]);
        const dispatch = await prepare(
          upload
            ? {
                op: 'upload',
                ticket,
                bytes: encodeRenderBytes(upload),
                digest: bytesToHex(sha256(upload)),
              }
            : { op: 'download', ticket },
          requestSignal
        );
        requireServer(expiresAtEpochMs > Date.now(), 'expired');
        const reply = await dispatch();
        if (upload) {
          requireServer(reply.op === 'stored', 'integrity');
          return null;
        }
        requireServer(reply.op === 'block', 'integrity');
        const bytes = decodeRenderBytes(reply.bytes);
        requireServer(
          bytes.length === length && bytesToHex(sha256(bytes)) === reply.digest,
          'integrity'
        );
        return bytes;
      },
    },
  };
  return {
    channel,
    comparison: link.comparison,
    async control(op: 'approve' | 'decline' | 'revoke') {
      return (await (await prepare({ op }))()).op;
    },
  };
}
