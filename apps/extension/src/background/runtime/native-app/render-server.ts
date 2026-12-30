// policyStateId: render-server-pairing
import { sizeProbeSchema, type SizeProbe } from '@sniptale/runtime-contracts/video/render-jobs';
import { renderServerLimits as limits } from '@sniptale/runtime-contracts/video/render-server';
import type {
  DesktopTarget,
  ServerAction,
  ServerConnection,
  ServerResponse,
} from '../../../contracts/native-app/render';
import {
  readRenderTrust,
  replaceRenderTrust,
  type RenderTrust,
} from '../../../composition/persistence/recordings/render-trust';
import {
  acquireNativeIngestionPermit,
  observeNativeIngestionAuthority,
} from '../../capture/native-app/lifecycle-gate';
import { serverJobs } from './render-job';
import { askRenderServer, openServerTransport, serverPermission } from './server-transport';

type Transport = Awaited<ReturnType<typeof openServerTransport>>;
type Saved = Awaited<ReturnType<typeof readRenderTrust>>;
type Attempt = {
  document: string;
  controller: AbortController;
  trust: RenderTrust;
  transport: Transport;
  revision: string | null;
  timeout: ReturnType<typeof setTimeout>;
};

function connection(value: ServerConnection): ServerResponse {
  return { success: true, connection: value };
}

function address({ port, httpsOrigin, challenge: binding }: RenderTrust['pair']) {
  return { port, ...(httpsOrigin ? { httpsOrigin } : {}), binding };
}

function configuration(saved: Saved): ServerResponse {
  if (!saved.value || !saved.revision) return connection({ state: 'unconfigured' });
  return connection({ state: 'configured', ...address(saved.value.pair) });
}

function requireCurrent(ok: unknown): asserts ok {
  if (!ok) throw new Error('stale');
}

function sizeSelection(target: DesktopTarget, size: SizeProbe) {
  return JSON.stringify([
    target.aggregateId,
    target.generation,
    target.revision,
    sizeProbeSchema.parse(size),
  ]);
}

/** Keep interactive decisions in their initiating document. Never store a live derived key. */
export function createRenderServer() {
  let pending: Attempt | undefined;
  let live: { revision: string; transport: Promise<Transport> } | undefined;
  let sizeCheck:
    | { document: string; channel: Transport['channel']; selection: string; until: number }
    | undefined;
  let pairing = false;
  let endpoint: number | string | undefined;
  let removal: Promise<void> | undefined;
  let epoch = new AbortController();
  let revocation: Promise<void> | undefined;

  function discardAttempt() {
    if (!pending) return;
    clearTimeout(pending.timeout);
    pending.controller.abort();
    pending = undefined;
  }
  function interrupt() {
    epoch.abort();
    epoch = new AbortController();
    live = undefined;
    endpoint = undefined;
    sizeCheck = undefined;
    discardAttempt();
    serverJobs.interruptNativeRender();
  }

  function revoke(notify?: RenderTrust) {
    if (revocation) return revocation;
    interrupt();
    const release = acquireNativeIngestionPermit();
    const authority = observeNativeIngestionAuthority();
    if (!release || !authority) {
      release?.();
      return Promise.reject(new Error('denied'));
    }
    const signal = AbortSignal.any([epoch.signal, authority]);
    const remote = async () => {
      if (!notify || !(await serverPermission(notify.pair.httpsOrigin))) return;
      const link = await openServerTransport(notify, signal);
      await link.control('revoke');
    };
    const cleanup = async () => {
      try {
        const [trust, job] = await Promise.allSettled([
          replaceRenderTrust(undefined, null, authority),
          serverJobs.revokeNativeRender(),
          remote(),
        ]);
        if (trust.status !== 'fulfilled' || job.status !== 'fulfilled') throw new Error('failed');
      } finally {
        release();
      }
    };
    revocation = cleanup().then(() => {
      revocation = undefined;
    });
    return revocation;
  }

  /** A known endpoint must stop synchronously, including during an interactive comparison.
   * On worker wake, fence new operations until the persisted binding has been checked. */
  function permissionRemoved(covers: (origin?: string) => boolean): Promise<void> {
    if (revocation) return revocation;
    if (endpoint !== undefined)
      return covers(typeof endpoint === 'string' ? endpoint : undefined)
        ? revoke()
        : Promise.resolve();
    const before = epoch;
    const check = async () => {
      if (before !== epoch) return;
      const saved = await readRenderTrust();
      if (before === epoch && saved.value && covers(saved.value.pair.httpsOrigin)) await revoke();
    };
    const next = (removal ?? Promise.resolve()).then(check).catch(() => {
      if (before === epoch) return revoke();
      return revocation;
    });
    removal = next;
    const clear = () => {
      if (removal === next) removal = undefined;
    };
    void next.then(clear, clear);
    return next;
  }

  async function begin(
    target: number | string,
    saved: Saved,
    document: string,
    signal: AbortSignal
  ) {
    if (pending || pairing) throw new Error('busy');
    requireCurrent(
      !saved.value || (saved.value.pair.httpsOrigin ?? saved.value.pair.port) === target
    );
    endpoint = target;
    pairing = true;
    const controller = new AbortController();
    try {
      const current = AbortSignal.any([signal, controller.signal]);
      const trust = await askRenderServer(target, saved.value, current);
      const transport = await openServerTransport(trust, current);
      current.throwIfAborted();
      const { expiresAt } = trust.pair;
      const remaining = expiresAt - Date.now();
      requireCurrent(remaining > 0 && remaining <= limits.pairingMs);
      pending = {
        document,
        trust,
        transport,
        revision: saved.revision,
        controller,
        timeout: setTimeout(discardAttempt, remaining),
      };
      return connection({
        state: 'pairing',
        ...address(trust.pair),
        comparison: transport.comparison,
        expiresAt,
      });
    } catch (error) {
      controller.abort();
      throw error;
    } finally {
      pairing = false;
    }
  }

  async function decide(
    op: 'approve' | 'decline',
    binding: string,
    document: string,
    signal: AbortSignal
  ) {
    const attempt = pending;
    requireCurrent(
      attempt && attempt.document === document && attempt.trust.pair.challenge === binding
    );
    if (op === 'decline') {
      discardAttempt();
      // A refused or expired comparison cannot remove previously committed trust.
      await openServerTransport(attempt.trust, signal)
        .then((link) => link.control('decline'))
        .catch(() => undefined);
      signal.throwIfAborted();
      const saved = await readRenderTrust();
      signal.throwIfAborted();
      return configuration(saved);
    }
    if (pairing) throw new Error('busy');
    pairing = true;
    try {
      const { trust, transport } = attempt;
      for (;;) {
        requireCurrent(attempt === pending && Date.now() < trust.pair.expiresAt);
        const result = await transport.control('approve');
        if (result === 'approved') break;
        if (result !== 'waiting') throw new Error('denied');
        await new Promise((resolve) => setTimeout(resolve, 400));
      }
      requireCurrent(
        attempt === pending &&
          Date.now() < trust.pair.expiresAt &&
          (await serverPermission(trust.pair.httpsOrigin))
      );
      const current = AbortSignal.any([signal, attempt.controller.signal]);
      current.throwIfAborted();
      await replaceRenderTrust(attempt.revision, trust, current);
      current.throwIfAborted();
      interrupt();
      return connection({ state: 'configured', ...address(trust.pair) });
    } finally {
      if (attempt === pending) discardAttempt();
      pairing = false;
    }
  }

  async function handle(action: ServerAction, document: string): Promise<ServerResponse> {
    const release = acquireNativeIngestionPermit();
    const authority = observeNativeIngestionAuthority();
    if (!release || !authority) {
      release?.();
      return { success: false, error: 'denied' };
    }
    const signal = AbortSignal.any([epoch.signal, authority]);
    try {
      try {
        await revocation;
      } catch {
        revocation = undefined;
        await revoke();
        throw new Error('denied');
      }
      signal.throwIfAborted();
      if (action.op === 'approve' || action.op === 'decline')
        return await decide(action.op, action.binding, document, signal);
      const saved = await readRenderTrust();
      signal.throwIfAborted();
      // A removal can arrive while a cold worker is opening the database.
      while (removal) await removal;
      signal.throwIfAborted();
      if (saved.value) endpoint = saved.value.pair.httpsOrigin ?? saved.value.pair.port;
      if (action.op === 'pair')
        return await begin(
          'httpsOrigin' in action ? action.httpsOrigin : action.port,
          saved,
          document,
          signal
        );
      if (action.op === 'connection') return configuration(saved);
      if (!saved.value || !saved.revision) {
        if (action.op !== 'render') return connection({ state: 'unconfigured' });
        if (action.action.op === 'resume' || action.action.op === 'inspect')
          return { success: true };
        throw new Error('offline');
      }
      const { pair } = saved.value;
      const config = address(pair);
      if (action.op === 'revoke') {
        requireCurrent(action.binding === config.binding);
        await revoke(saved.value);
        return connection({ state: 'unconfigured' });
      }
      const granted = await serverPermission(pair.httpsOrigin);
      signal.throwIfAborted();
      if (!granted) {
        await revoke();
        throw new Error('denied');
      }
      if (live?.revision !== saved.revision) {
        live = { revision: saved.revision, transport: openServerTransport(saved.value, signal) };
      }
      const { channel } = await live.transport;
      signal.throwIfAborted();
      if (action.op === 'render') {
        if ('binding' in action.action) requireCurrent(action.action.binding === config.binding);
        const input = action.action;
        if (input.op === 'probe-mp4' || input.op === 'probe-size') {
          sizeCheck = undefined;
          const check = await serverJobs.runNativeRender({ op: 'check' }, channel);
          if (!check.success || !check.offer || !channel.server?.checkMp4)
            return { success: false, error: 'unsupported' };
          if (input.op === 'probe-size') {
            const until = await channel.server.checkMp4(signal, input.size);
            signal.throwIfAborted();
            requireCurrent(until > Date.now() && until <= Date.now() + limits.mp4Ms);
            sizeCheck = {
              document,
              channel,
              selection: sizeSelection(input.target, input.size),
              until,
            };
            return { success: true, sizeUntil: until };
          }
          const mp4Until = await channel.server.checkMp4(signal);
          signal.throwIfAborted();
          return { success: true, mp4Until };
        }
        if (input.op === 'start' && input.size) {
          requireCurrent(
            sizeCheck &&
              sizeCheck.document === document &&
              sizeCheck.channel === channel &&
              sizeCheck.until > Date.now() &&
              sizeCheck.selection === sizeSelection(input.target, input.size)
          );
          sizeCheck = undefined;
        }
        return await serverJobs.runNativeRender(input, channel);
      }
      const probe = await serverJobs.runNativeRender({ op: 'check' }, channel);
      signal.throwIfAborted();
      if (probe.success && probe.offer) return connection({ ...config, state: 'connected' });
      const problem = probe.success ? 'offline' : probe.error;
      return connection({
        ...config,
        state: problem === 'unsupported' || problem === 'denied' ? problem : 'offline',
      });
    } catch (error) {
      const code = error instanceof Error ? error.message : 'failed';
      if (code === 'busy' || code === 'stale' || code === 'denied' || code === 'unsupported')
        return { success: false, error: code };
      return { success: false, error: 'offline' };
    } finally {
      release();
    }
  }
  return { handle, interrupt, revoke, permissionRemoved };
}

/** The extension worker owns one pairing for its local installation. */
export const renderServer = createRenderServer();
