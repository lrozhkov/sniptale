import { createHash, randomUUID } from 'node:crypto';
import { createRenderIdentity, openRenderLink } from '@sniptale/platform/security/render-link';
import {
  renderServerLimits as limits,
  serverPairSchema,
  serverRequestSchema,
  serverResponseSchema,
} from '@sniptale/runtime-contracts/video/render-server';

function requireAccess(ok) {
  if (!ok) throw new Error('denied');
}

/** One interactive comparison, then one authenticated installation for this host process. */
export function createRenderPairing({ state, confirmPairing, now = Date.now }) {
  let pending;
  let connected;
  let nextAttempt = 0;
  let closed = false;

  function stop(attempt) {
    if (!attempt) return;
    if (pending === attempt) pending = undefined;
    if (connected === attempt) connected = undefined;
    clearTimeout(attempt.timer);
    attempt.controller.abort();
    attempt.requests.clear();
  }

  function live(attempt, signal) {
    requireAccess(
      !closed &&
        !signal.aborted &&
        !attempt.controller.signal.aborted &&
        (attempt === pending || attempt === connected) &&
        now() >= attempt.began &&
        now() < attempt.until
    );
  }

  function monitor(attempt, signal) {
    signal.addEventListener(
      'abort',
      () => {
        if (attempt === pending) stop(attempt);
      },
      { once: true }
    );
  }

  async function begin(hello, signal) {
    const time = now();
    requireAccess(!closed && !pending && !signal.aborted && time >= nextAttempt);
    nextAttempt = time + 1000;
    // Keep local jobs recoverable under their original key.
    const peer = [state.serverId, hello.extensionId, hello.clientPublic, hello.port];
    if (hello.httpsOrigin !== undefined) peer.push(hello.httpsOrigin);
    const owner = createHash('sha256').update(JSON.stringify(peer)).digest('hex');
    const connectionId = randomUUID();
    const attempt = {
      began: time,
      until: time + limits.pairingMs,
      requests: new Map(),
      access: { owner, connectionId, port: hello.port },
      extensionId: hello.extensionId,
      controller: new AbortController(),
    };
    pending = attempt;
    attempt.timer = setTimeout(() => stop(attempt), limits.pairingMs);
    monitor(attempt, signal);
    try {
      const identity = await createRenderIdentity();
      const pair = serverPairSchema.parse({
        ...hello,
        serverId: state.serverId,
        serverPublic: identity.publicKey,
        connectionId,
        expiresAt: attempt.until,
      });
      attempt.link = await openRenderLink(pair, identity.privateKey, 'server');
      live(attempt, signal);
      const answer = {
        extensionId: hello.extensionId,
        comparison: attempt.link.comparison,
        expiresAt: attempt.until,
        signal: attempt.controller.signal,
      };
      void Promise.resolve(confirmPairing(answer)).then(
        (approved) => {
          if (pending !== attempt) return;
          if (approved === true && now() < attempt.until) attempt.approved = true;
          else stop(attempt);
        },
        () => stop(attempt)
      );
      return pair;
    } catch (error) {
      stop(attempt);
      throw error;
    }
  }

  function activate(attempt, signal) {
    live(attempt, signal);
    requireAccess(pending === attempt && attempt.approved);
    if (connected && connected.access.owner !== attempt.access.owner)
      state.revoke(connected.access);
    stop(connected);
    pending = undefined;
    connected = attempt;
    clearTimeout(attempt.timer);
    attempt.until = now() + 86_400_000;
    attempt.timer = setTimeout(() => stop(attempt), 86_400_000);
  }

  async function exchange(sealed, extensionId, signal) {
    const attempt = [pending, connected].find(
      (item) =>
        item?.access.connectionId === sealed.connectionId && item.extensionId === extensionId
    );
    requireAccess(attempt?.link);
    live(attempt, signal);
    const input = serverRequestSchema.parse(await attempt.link.open(sealed));
    live(attempt, signal);
    const { id, expiresAt, body } = input;
    const time = now();
    for (const [key, until] of attempt.requests) if (until <= time) attempt.requests.delete(key);
    requireAccess(
      expiresAt > time &&
        expiresAt <= time + limits.messageMs &&
        !attempt.requests.has(id) &&
        attempt.requests.size < 4096
    );
    attempt.requests.set(id, expiresAt);
    const seal = (value) => attempt.link.seal(serverResponseSchema.parse({ id, body: value }));
    if (attempt === pending) {
      monitor(attempt, signal);
      if (body.op === 'decline') {
        stop(attempt);
        return seal({ op: 'revoked' });
      }
      requireAccess(body.op === 'approve');
      if (!attempt.approved) return seal({ op: 'waiting' });
      const reply = await seal({ op: 'approved' });
      requireAccess(now() < expiresAt);
      activate(attempt, signal);
      return reply;
    }
    if (body.op === 'revoke') {
      if (pending?.access.owner === attempt.access.owner) stop(pending);
      stop(attempt);
      state.revoke(attempt.access);
      return seal({ op: 'revoked' });
    }
    if (body.op === 'mp4-v1' || body.op === 'size-v1') {
      const session = attempt.controller.signal;
      const check = AbortSignal.any([signal, session, AbortSignal.timeout(expiresAt - time)]);
      const answer = await state.checkMp4(
        attempt.access,
        check,
        expiresAt,
        attempt.until,
        body.op === 'size-v1' ? body : undefined
      );
      live(attempt, signal);
      requireAccess(now() < expiresAt);
      return seal(answer);
    }
    requireAccess(['command', 'upload', 'download'].includes(body.op));
    const reply = await seal(state.exchange(attempt.access, body));
    live(attempt, signal);
    return reply;
  }

  return {
    begin,
    exchange,
    close() {
      closed = true;
      stop(pending);
      stop(connected);
    },
  };
}
