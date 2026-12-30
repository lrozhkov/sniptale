import { validateProfile } from './profile.mjs';
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { existsSync } from 'node:fs';
import { delimiter, join, isAbsolute } from 'node:path';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import { once } from 'node:events';

const prompt = 'Sniptale has work. Check review.next, process the queue, and stop when empty.';

function endpoint(port) {
  if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) throw new Error('invalid-wake-port');
  return '127.0.0.1:' + port;
}

// Connect only to a running App Server. Never spawn a second process or resume an unloaded thread.
function codex(env) {
  const threadId = env.SNIPTALE_CODEX_THREAD_ID ?? env.CODEX_THREAD_ID;
  if (!threadId || !/^[a-zA-Z0-9_-]{1,128}$/.test(threadId)) throw new Error('missing-thread');
  const url = 'ws://' + endpoint(env.SNIPTALE_CODEX_PORT);
  let socket;
  const pending = new Map();
  async function rpc(method, params) {
    const id = randomUUID();
    const request = Promise.withResolvers();
    const timeout = setTimeout(() => request.reject(new Error('wake-timeout')), 5000);
    pending.set(id, request);
    try {
      socket.send(JSON.stringify({ id, method, params }));
      return await request.promise;
    } finally {
      clearTimeout(timeout);
      pending.delete(id);
    }
  }
  async function attach() {
    if (socket?.readyState !== WebSocket.OPEN) {
      const client = new WebSocket(url, { handshakeTimeout: 3000, maxPayload: 4 * 1024 * 1024 });
      socket = client;
      client.on('error', () => client.terminate());
      client.on('close', () => {
        if (client === socket)
          for (const task of pending.values()) task.reject(new Error('wake-closed'));
      });
      client.on('message', (data) => {
        try {
          const reply = JSON.parse(data.toString('utf8'));
          if (client !== socket || reply.method) return;
          const task = pending.get(reply.id);
          if (reply.error) task?.reject(new Error('wake-refused'));
          else task?.resolve(reply.result);
        } catch {
          client.terminate();
        }
      });
      await once(client, 'open');
      await rpc('initialize', {
        clientInfo: { name: 'sniptale_editor', title: 'Sniptale Editor', version: '1' },
      });
      client.send(JSON.stringify({ method: 'initialized' }));
    }
    const { thread } = await rpc('thread/read', { threadId, includeTurns: false });
    if (thread?.id !== threadId) throw new Error('wrong-thread');
    if (thread.status?.type === 'active') return 'busy';
    if (thread.status?.type !== 'idle') throw new Error('thread-not-loaded');
    return 'idle';
  }
  return {
    attach,
    async wake() {
      const result = await rpc('turn/start', {
        threadId,
        input: [{ type: 'text', text: prompt, text_elements: [] }],
      });
      return result?.turn?.id ? 'accepted' : 'unknown';
    },
    detach() {
      socket?.terminate();
    },
  };
}

function opencode(env) {
  const session = env.SNIPTALE_OPENCODE_SESSION;
  const directory = env.SNIPTALE_OPENCODE_DIRECTORY;
  if (!/^ses_[a-zA-Z0-9_-]{1,128}$/.test(session) || !directory) throw new Error('missing-session');
  const origin = 'http://' + endpoint(env.SNIPTALE_OPENCODE_PORT);
  const controller = new AbortController();
  const headers = { 'content-type': 'application/json' };
  if (env.OPENCODE_SERVER_PASSWORD) {
    const auth = (env.OPENCODE_SERVER_USERNAME || 'opencode') + ':' + env.OPENCODE_SERVER_PASSWORD;
    headers.authorization = 'Basic ' + Buffer.from(auth).toString('base64');
  }
  async function api(path, body) {
    const response = await fetch(origin + path + '?directory=' + encodeURIComponent(directory), {
      method: body ? 'POST' : 'GET',
      headers,
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
    });
    if (response.status === 401 || response.status === 403) throw new Error('wake-refused');
    if (!response.ok) throw new Error('wake-failed');
    return response;
  }
  return {
    async attach() {
      const info = await (await api('/session/' + session)).json();
      if (info?.id !== session || info.directory !== directory || info.time?.archived)
        throw new Error('wrong-session');
      const status = await (await api('/session/status')).json();
      return !Object.hasOwn(status, session) || status[session]?.type === 'idle' ? 'idle' : 'busy';
    },
    async wake() {
      const response = await api('/session/' + session + '/prompt_async', {
        parts: [{ type: 'text', text: prompt }],
      });
      await response.body?.cancel();
      return 'accepted';
    },
    detach() {
      controller.abort();
    },
  };
}

function validThread(thread) {
  return (
    typeof thread === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(thread)
  );
}

// Codex owns the durable queue and starts the turn when its loaded thread becomes idle.
function desktopQueue(env, execute = promisify(execFile), message = prompt) {
  const thread = env.CODEX_THREAD_ID;
  const file = env.SNIPTALE_CODEX_BIN;
  if (
    !validThread(thread) ||
    (env.SNIPTALE_CODEX_THREAD_ID && env.SNIPTALE_CODEX_THREAD_ID !== thread)
  )
    throw new Error('missing-thread');
  if (
    !file ||
    !isAbsolute(file) ||
    (process.platform === 'win32' && !/^[a-z]:\\.*\.exe$/i.test(file))
  )
    throw new Error('invalid-codex-binary');
  const controller = new AbortController();
  let checked = false;
  let blocked = false;
  async function queue(args) {
    controller.signal.throwIfAborted();
    const result = await execute(file, ['queue', ...args], {
      shell: false,
      cwd: homedir(),
      windowsHide: true,
      encoding: 'utf8',
      signal: controller.signal,
      timeout: 15000,
      maxBuffer: 65536,
    });
    if (
      args.includes('--help') &&
      /could not create PATH aliases:.*\(os error (?:5|13)\)/i.test(result.stderr ?? '')
    )
      blocked = true;
    return result.stdout.trim();
  }
  return {
    keepAlive: true,
    // A queue receipt cannot confirm that Desktop still has the thread loaded.
    acknowledgementMs: 120000,
    async attach() {
      if (!checked) {
        const help = await queue(['--help']);
        if (!help.includes('--thread') || !help.includes('--message'))
          throw new Error('wake-unavailable');
        checked = true;
      }
      return blocked ? 'wait' : 'idle';
    },
    async wake() {
      if (blocked) throw new Error('queue-denied');
      const result = await queue(['--thread', thread, '--message', message]).catch((error) => {
        if (['EACCES', 'EPERM', 'ENOENT'].includes(error.code))
          throw new Error('queue-denied', { cause: error });
        if (
          /does not support thread\/queue\/add|cannot queue through an embedded|failed to find Codex home/i.test(
            error.stderr ?? ''
          )
        )
          throw new Error('queue-unavailable', { cause: error });
        throw error;
      });
      return /^Queued message [^\s]+ for thread /.test(result) &&
        result.endsWith(' for thread ' + thread + '.')
        ? 'accepted'
        : 'unknown';
    },
    detach() {
      controller.abort();
    },
  };
}

/** AgentWakeAdapter destinations are launch-time configuration, never tool arguments. */
export function wakeAdapter(client, env, channel, execute) {
  if (client === 'codex' && env.SNIPTALE_CODEX_QUEUE === '1') {
    if (env.SNIPTALE_CODEX_PORT) throw new Error('ambiguous-codex-transport');
    return desktopQueue(env, execute);
  }
  if (client === 'codex' && env.SNIPTALE_CODEX_PORT) return codex(env);
  if (client === 'opencode' && env.SNIPTALE_OPENCODE_PORT) return opencode(env);
  if (client === 'claude' && channel)
    return {
      attach: async () => 'idle',
      async wake() {
        await channel(prompt);
        return 'accepted';
      },
      detach() {},
    };
}

/** At most one signal per saved head. An uncertain delivery needs reconciliation or manual retry. */
export function deliveryLoop(adapter, read, report = () => {}) {
  let stopped = false;
  let running = false;
  let timer;
  let sent;
  let uncertain;
  let acknowledgeBy;
  let failures = 0;
  let mode = 'automatic';
  let retry = 0;
  async function tick() {
    if (stopped || running) return;
    running = true;
    let sending = false;
    try {
      const head = await read(mode);
      if (stopped) return;
      if (retry !== head.retry) {
        sent = undefined;
        uncertain = undefined;
        failures = 0;
        retry = head.retry;
      }
      if (!adapter || mode === 'wait' || failures >= 5) return;
      const status = await adapter.attach();
      if (stopped) return;
      // A pause or a pending save can temporarily hide the same queued head.
      if (sent && head.signal === sent && acknowledgeBy && Date.now() >= acknowledgeBy)
        uncertain = sent;
      mode = head.signal && head.signal === uncertain ? 'unknown' : 'automatic';
      if (status !== 'idle' || !head.signal || head.signal === sent) {
        failures = 0;
        return;
      }
      const current = await read(mode);
      if (stopped || current.signal !== head.signal || current.retry !== head.retry) return;
      sent = current.signal;
      sending = true;
      const result = await adapter.wake(sent);
      acknowledgeBy = adapter.acknowledgementMs
        ? Date.now() + adapter.acknowledgementMs
        : undefined;
      if (result === 'accepted') report('accepted');
      if (result === 'unknown') {
        report('uncertain');
        uncertain = sent;
        mode = 'unknown';
      }
      if (result === 'busy') {
        sent = undefined;
        mode = 'automatic';
      }
      failures = 0;
    } catch (error) {
      if (error.message === 'review-closed' || error.message === 'closed') return stop();
      if (error.message === 'queue-denied' || error.message === 'queue-unavailable') {
        report(error.message);
        mode = 'wait';
      } else if (error.message === 'wake-refused') {
        report('refused');
        mode = 'denied';
        failures = 5;
      } else if (sending) {
        report('uncertain');
        uncertain = sent;
        mode = 'unknown';
        failures = 0;
      } else {
        if (mode !== 'offline') report('unavailable');
        mode = 'offline';
        failures++;
      }
    } finally {
      running = false;
    }
  }
  async function run() {
    await tick();
    if (!stopped) {
      timer = setTimeout(run, adapter ? Math.min(15000, 1000 * 2 ** failures) : 20000);
      if (!adapter?.keepAlive) timer.unref();
    }
  }
  function stop() {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    adapter?.detach();
  }
  if (!adapter) mode = 'wait';
  return { run, tick, stop };
}

/** The stdio owner lives as long as the receiving client, even between model turns. */
export function bindReviewClient(call, env, channel, input, createAdapter = wakeAdapter) {
  let binding;
  let closed = false;
  function release() {
    binding?.loop.stop();
    binding = undefined;
  }
  function close() {
    closed = true;
    input?.off('end', close);
    input?.off('close', close);
    release();
  }
  // The SDK transport does not propagate EOF to server.onclose.
  input?.once('end', close);
  input?.once('close', close);
  if (input?.readableEnded || input?.destroyed) close();
  function report(code) {
    void call.signal?.(code).catch(() => undefined);
  }
  async function invoke(request) {
    if (closed) throw new Error('closed');
    if (request.type === 'review.detach') {
      const result = await call(request);
      if (request.connectionId === binding?.id) release();
      return result;
    }
    if (request.type !== 'review.attach') return call(request);
    if (binding?.requestId === request.requestId) return call(request);
    if (call.checkApi) {
      await call.checkApi();
      if (closed) throw new Error('closed');
    }
    let adapter = createAdapter(request.client, env, channel);
    let status;
    try {
      if (adapter && (await adapter.attach()) === 'wait') {
        adapter.detach();
        adapter = undefined;
        report('queue-denied');
      }
      if (closed) throw new Error('closed');
      status = await call(request);
      if (closed) throw new Error('closed');
    } catch (error) {
      adapter?.detach();
      if (
        error.message !== 'incompatible-editor-api' &&
        !closed &&
        !status &&
        adapter &&
        !error.message.startsWith('review-') &&
        error.message !== 'stale'
      ) {
        report('unavailable');
        throw new Error('wake-unavailable', { cause: error });
      }
      throw error;
    }
    release();
    const id = status.connectionId;
    const read = (delivery) => call.heartbeat(id, delivery);
    const loop = deliveryLoop(adapter, read, report);
    binding = { id, requestId: request.requestId, loop };
    void loop.run();
    return read(adapter ? 'automatic' : 'wait');
  }
  return { invoke, close };
}

// Resolve only from server configuration and installed applications. Never run a client-supplied path.
function installedQueue(thread, message) {
  const windows = process.platform === 'win32';
  const binary =
    process.env.SNIPTALE_CODEX_BIN ??
    (process.env.PATH ?? '')
      .split(delimiter)
      .filter((dir) =>
        windows
          ? /^[a-z]:\\Program Files\\WindowsApps\\OpenAI\.Codex_[^\\]+\\app\\resources$/i.test(dir)
          : [
              '/usr/local/bin',
              '/usr/bin',
              '/opt/homebrew/bin',
              join(homedir(), '.local/bin'),
            ].includes(dir)
      )
      .map((dir) => join(dir, windows ? 'codex.exe' : 'codex'))
      .find((file) => existsSync(file));
  return desktopQueue({ CODEX_THREAD_ID: thread, SNIPTALE_CODEX_BIN: binary }, undefined, message);
}

/** One in-memory Desktop binding per service. Only an explicit attach can create a lease. */
export function desktopSession(call, profile = 'default', adapter = installedQueue, ticket) {
  validateProfile(profile);
  let binding;
  let closed = false;
  let busy = false;
  function release() {
    binding?.client.close();
    binding = undefined;
  }
  async function attach(thread, mcp) {
    const { active, version } = await call({ type: 'project.list' });
    if (!active || closed) throw Error('closed');
    const tag = randomUUID();
    const message = mcp
      ? 'Sniptale has work. Call Sniptale MCP review.next with tag ' +
        tag +
        ' after this notification and each task until empty. If closed, stop without attaching.'
      : 'Sniptale has work. Run sniptale-editor review.next ' +
        tag +
        (profile === 'default' ? '' : ' --profile=' + profile) +
        ' in this thread. Use the same command after each task until empty. If closed, stop without attaching.';
    const client = bindReviewClient(call, {}, undefined, undefined, () => adapter(thread, message));
    const request = { type: 'review.attach', client: 'codex', version, requestId: randomUUID() };
    try {
      const status = await client.invoke(request);
      if (closed) throw Error('closed');
      binding = { client, request, thread, tag, id: status.connectionId };
      return status;
    } catch (error) {
      client.close();
      throw error;
    }
  }
  async function run(action, thread, mcp) {
    if (action === 'session.attach') {
      if (binding) {
        try {
          const status = await call({ type: 'review.read', connectionId: binding.id });
          if (binding.thread !== thread) throw Error('review-in-use:codex');
          return status;
        } catch (error) {
          if (error.message !== 'review-closed') throw error;
          release();
        }
      }
      return attach(thread, mcp);
    }
    if (thread !== binding?.thread) throw Error('review-closed');
    const { client, id, request } = binding;
    if (action === 'session.resume') {
      const current = await call({ type: 'review.read', connectionId: id });
      return client.invoke({ ...request, version: current.version, resume: true });
    }
    if (action === 'session.detach') {
      const result = await client.invoke({ type: 'review.detach', connectionId: id });
      release();
      return result;
    }
    if (action !== 'review.next' && action !== 'review.read') throw Error('invalid-request');
    return client.invoke({ type: action, connectionId: id });
  }
  return {
    owner(thread) {
      return !closed && binding && binding.thread === thread ? binding.id : undefined;
    },
    async invoke(input) {
      if (closed) throw Error('closed');
      if (!validThread(input?.thread)) throw Error('missing-thread');
      if (input.tag !== undefined && (input.action !== 'review.next' || input.tag !== binding?.tag))
        throw Error('review-closed');
      if (input.action === 'session.open' && input.mcp === true && ticket)
        return { url: await ticket() };
      if (busy) throw Error('busy');
      busy = true;
      try {
        return await run(input.action, input.thread, input.mcp === true);
      } finally {
        busy = false;
      }
    },
    close() {
      closed = true;
      release();
    },
  };
}
