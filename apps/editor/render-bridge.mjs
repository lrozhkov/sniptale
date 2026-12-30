import { localRenderProfile } from '@sniptale/runtime-contracts/video/editing';
import {
  isolatedRenderProfile as profile,
  managedMp4Profile,
  sizeMp4Profile,
  localRenderRequestSchema,
  localRenderReplySchema,
} from '@sniptale/runtime-contracts/video/render-jobs';
import { renderSnapshot, probeSize } from './render-job.mjs';

const denied = { state: 'failed', code: 'unsupported' };

function receive(prepare) {
  const { snapshot } = prepare;
  const recipe = new Uint8Array(snapshot.recipe.bytes);
  const source = new Uint8Array(snapshot.resources[0].bytes);
  let offset = 0;
  let role = 'recipe';
  return {
    write(message) {
      const field = role === 'recipe' ? recipe : source;
      const end = offset + message.data.length;
      if (
        role !== message.role ||
        message.offset !== offset ||
        end !== Math.min(offset + profile.maxBlock, field.length)
      )
        return denied;
      field.set(message.data, offset);
      offset = end;
      if (offset === field.length && role === 'recipe') {
        role = 'source';
        offset = 0;
      }
      return { state: 'receiving', offset: end };
    },
    finish() {
      if (role === 'source' && offset === source.length) return { prepare, recipe, source };
    },
  };
}

// A check consumes one ticket but never grants file access or supplies a process to the page.
function encoderCheck(engine, signal, command) {
  let checking;
  let encoder;
  let approved;
  async function check(message) {
    try {
      if (message.op === 'probe-size') {
        await probeSize(
          engine,
          { op: message.op, plan: message.plan, bitrate: message.bitrate },
          signal
        );
        signal.throwIfAborted();
        approved = message;
        return { state: 'verified' };
      }
      const result = await engine.probeSystemMp4(signal);
      if (result.status === 'verified' && typeof result.encode === 'function' && !signal.aborted) {
        encoder = result.encode;
        return { state: 'verified' };
      }
    } catch {
      /* Offline, busy or cancelled. */
    }
    return denied;
  }
  return {
    probe(message) {
      if (checking || signal.aborted) return denied;
      const target = command.render?.targetBytes;
      if (
        target === undefined
          ? message.op !== 'probe'
          : message.op !== 'probe-size' || message.plan.targetBytes !== target
      )
        return denied;
      checking = check(message);
      return checking;
    },
    admits(plan) {
      if (plan.profileId === sizeMp4Profile.id) {
        return (
          approved &&
          approved.plan.durationUs === plan.durationUs &&
          approved.plan.targetBytes === plan.targetBytes
        );
      }
      return !!encoder;
    },
    get bitrate() {
      return approved?.bitrate;
    },
    get encode() {
      return encoder;
    },
    async drain() {
      await checking;
    },
  };
}

function discovery(engine, command) {
  const controller = new AbortController();
  const check = encoderCheck(engine, controller.signal, command);
  return {
    async request(message) {
      if (message.op === 'cancel') controller.abort();
      return message.op === 'probe' || message.op === 'probe-size' ? check.probe(message) : denied;
    },
    async retire() {
      controller.abort();
      await check.drain();
    },
  };
}

// Publication is a private reference issued to the first authorized command, never looked up by ID.
function admission(command, selection, publication, output, engine, execute, release) {
  const controller = new AbortController();
  const { signal } = controller;
  const check =
    selection.profile === managedMp4Profile || selection.profile === sizeMp4Profile
      ? encoderCheck(engine, signal, command)
      : undefined;
  let upload;
  let running;
  let result;
  let idle;
  let retired = false;

  async function revoke() {
    await Promise.resolve(output.revoke(command.requestId)).catch(() => undefined);
  }

  async function retire() {
    if (retired) return;
    retired = true;
    release();
    clearTimeout(idle);
    controller.abort();
    upload = undefined;
    await Promise.all([running, check?.drain()]);
    await revoke();
    publication.forget();
    result = undefined;
  }

  function refresh() {
    clearTimeout(idle);
    idle = setTimeout(() => void retire(), 60000);
    idle.unref();
  }

  async function run(input) {
    let code = 'render-failed';
    try {
      const { data, verification } = await execute(engine, input, signal, check?.encode);
      signal.throwIfAborted();
      code = 'output-failed';
      // An exclusive link can succeed even if its acknowledgement is lost. Never retry a write.
      await publication.commit(data, signal).catch(() => undefined);
      const file = await publication.read();
      if (file) return { state: 'ready', file, verification };
    } catch {
      // No source metadata, private path or renderer exception can become a public error.
    }
    await revoke();
    return { state: 'failed', code: signal.aborted ? 'cancelled' : code };
  }

  refresh();
  return {
    retire,
    async request(message) {
      if (retired) return denied;
      refresh();
      switch (message.op) {
        case 'probe':
        case 'probe-size':
          return check?.probe(message) ?? denied;
        case 'ack':
          if (!result) return denied;
          await retire();
          return { state: 'acknowledged' };
        case 'cancel':
          controller.abort();
          if (!running) {
            await retire();
            return { state: 'failed', code: 'cancelled' };
          }
          await running;
          return result ?? denied;
        case 'status':
          return result ?? (running ? { state: 'running' } : denied);
        case 'prepare':
          if (
            upload ||
            running ||
            message.requestId !== command.requestId ||
            message.version !== command.version ||
            message.prepare.plan.fps.numerator !== selection.fps ||
            message.prepare.plan.profileId !== selection.profile.id ||
            (check && !check.admits(message.prepare.plan))
          )
            return denied;
          upload = receive(message.prepare);
          return { state: 'receiving', offset: 0 };
        case 'write':
          return upload?.write(message) ?? denied;
        case 'start': {
          const input = upload?.finish();
          if (!input) return denied;
          if (check?.bitrate) input.bitrate = check.bitrate;
          upload = undefined;
          running = run(input).then((reply) => {
            result = reply;
          });
          return { state: 'running' };
        }
        default:
          return denied;
      }
    },
  };
}

/** Bind only the managed editor page. Every navigation retires the previous document's grant. */
export async function bindRenderBridge(page, documentUrl, output, engine, render = renderSnapshot) {
  const owner = new URL(documentUrl);
  const context = page.context();
  let active;
  let closed = false;
  const current = () => {
    if (closed || page.isClosed()) return false;
    const url = new URL(page.url());
    return (
      url.origin === owner.origin &&
      url.pathname === owner.pathname &&
      url.searchParams.has('managed')
    );
  };
  const stop = async () => {
    closed = true;
    await active?.job.retire();
    await engine.close();
  };
  page.once('close', stop);
  page.once('crash', stop);
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) void active?.job.retire();
  });
  await page.exposeBinding('__sniptaleLocalRender', async (source, ...args) => {
    try {
      const grant = active;
      if (
        !grant ||
        !current() ||
        source.context !== context ||
        source.page !== page ||
        source.frame !== page.mainFrame() ||
        args.length !== 1
      )
        return denied;
      const parsed = localRenderRequestSchema.safeParse(args[0]);
      if (!parsed.success || parsed.data.ticket !== grant.ticket) return denied;
      const reply = await grant.job.request(parsed.data);
      if (!current() || (active !== grant && reply.state === 'ready')) return denied;
      return localRenderReplySchema.parse(reply);
    } catch {
      return denied;
    }
  });
  return async function dispatch(command, publication, send) {
    if (!publication) {
      if (command.type !== 'export.capabilities' || !current() || active) return send(command);
      const ticket = crypto.randomUUID();
      const job = discovery(engine, command);
      active = { ticket, job };
      try {
        return await send({ ...command, renderTicket: ticket });
      } finally {
        if (active?.ticket === ticket) active = undefined;
        await job.retire();
      }
    }
    const selection = localRenderProfile(command);
    if (!selection || !current() || active) {
      await output.revoke(command.requestId);
      publication.forget();
      return send(command);
    }
    const ticket = crypto.randomUUID();
    const job = admission(command, selection, publication, output, engine, render, () => {
      if (active?.ticket === ticket) active = undefined;
    });
    active = { ticket, job };
    let value;
    try {
      value = await send({ ...command, renderTicket: ticket });
      return value;
    } finally {
      if (value?.state !== 'running') await job.retire();
    }
  };
}
