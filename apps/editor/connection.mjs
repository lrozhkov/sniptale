import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { WebSocketServer } from 'ws';
import { outputSink } from './browser.mjs';
import { providerRequests } from './provider.mjs';

export const secret = () => randomBytes(32).toString('hex');

function channel(socket) {
  const pending = new Map();
  socket.on('error', () => socket.terminate());
  socket.on('message', (data, binary) => {
    try {
      if (binary) throw new Error('invalid-response');
      const { id, value, error } = JSON.parse(data.toString('utf8'));
      const task = pending.get(id);
      if (!task) return;
      pending.delete(id);
      clearTimeout(task.timer);
      if (error) task.reject(new Error(typeof error === 'string' ? error : 'unknown-result'));
      else task.resolve(value);
    } catch {
      socket.terminate();
    }
  });
  socket.once('close', () => {
    for (const task of pending.values()) {
      clearTimeout(task.timer);
      task.reject(new Error('unknown-result'));
    }
    pending.clear();
  });
  return (type, payload) =>
    new Promise((resolve, reject) => {
      if (socket.readyState !== 1) return reject(new Error('closed'));
      if (pending.size >= 64) return reject(new Error('busy'));
      const id = randomUUID();
      const timer = setTimeout(
        () => {
          pending.delete(id);
          reject(new Error('unknown-result'));
        },
        type === 'active' ? 10000 : 300000
      );
      pending.set(id, { resolve, reject, timer });
      socket.send(JSON.stringify({ id, type, payload }));
    });
}

function attach(socket, directory, dispatch) {
  const call = channel(socket);
  const output = outputSink(directory);
  const provider = providerRequests((id) => call('provider', id));
  const resource = secret();
  let ready = false;
  socket.once('close', () => {
    provider.close();
    void output.close().catch(() => undefined);
  });
  async function execute(command) {
    if (command.type === 'export.start') output.grant(command);
    try {
      return await call('command', command);
    } catch (error) {
      if (command.type === 'export.start') await output.revoke(command.requestId);
      throw error;
    }
  }
  const commands = dispatch({ execute, active: () => call('active') });
  return {
    resource,
    provider,
    output,
    close: () => socket.terminate(),
    async start(payload) {
      await call('start', { ...payload, resource });
      ready = true;
    },
    show(settings) {
      if (!ready) throw new Error('not-ready');
      return call('show', settings);
    },
    run(raw) {
      if (!ready) throw new Error('not-ready');
      return commands(raw);
    },
  };
}

export function connections({ server, origin, directory, dispatch, startup, profile, journal }) {
  let ticket;
  let expires = 0;
  let timer;
  let dispose;
  function expire() {
    clearTimeout(timer);
    ticket = undefined;
    dispose?.();
    dispose = undefined;
  }
  let reconnect;
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 64 * 2 ** 20 });
  let current;
  let initial = startup;
  let settings = false;
  server.on('upgrade', (req, stream, head) => {
    const protocols = req.headers['sec-websocket-protocol']?.split(/,\s*/);
    if (
      current ||
      req.url !== '/session' ||
      req.headers.host !== new URL(origin).host ||
      req.headers.origin !== origin ||
      protocols?.length !== 2 ||
      protocols[0] !== 'sniptale' ||
      (protocols[1] !== reconnect && (protocols[1] !== ticket || Date.now() >= expires))
    )
      return stream.destroy();
    sockets.handleUpgrade(req, stream, head, (socket) => {
      expire();
      reconnect = secret();
      const session = attach(socket, directory, dispatch);
      current = session;
      socket.once('close', () => {
        if (current === session) {
          current = undefined;
          journal?.connected(false);
        }
      });
      const payload = initial ?? { files: [] };
      initial = undefined;
      void session.start({ ...payload, profile, settings, reconnect }).then(
        () => {
          if (current === session) journal?.connected(true);
        },
        () => session.close()
      );
      settings = false;
    });
  });
  return {
    allowsTransfer(proof) {
      return (
        !!ticket &&
        Date.now() < expires &&
        createHash('sha256').update(ticket).digest('hex') === proof
      );
    },
    issue(cleanup) {
      expire();
      dispose = cleanup;
      timer = setTimeout(expire, 60000);
      timer.unref();
      ticket = secret();
      expires = Date.now() + 60000;
      return ticket;
    },
    run(command) {
      if (!current) throw new Error('closed');
      return current.run(command);
    },
    authorized(req) {
      if (!current || req.headers['x-sniptale-session'] !== current.resource) return;
      return current;
    },
    present(open, showSettings) {
      if (current) return current.show(showSettings);
      settings = showSettings;
      return open();
    },
    close() {
      expire();
      current?.close();
      sockets.close();
    },
  };
}
