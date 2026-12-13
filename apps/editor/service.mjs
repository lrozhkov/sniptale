import { editorSignal } from '@sniptale/runtime-contracts/video/editing';
import { createRequire } from 'node:module';
import { createHash, randomUUID } from 'node:crypto';
import { createServer, request } from 'node:http';
import { createConnection } from 'node:net';
import { basename, isAbsolute, extname } from 'node:path';
import { open } from 'node:fs/promises';
import { once } from 'node:events';
import { readFile, rm, writeFile } from 'node:fs/promises';

// A JSON editing request cannot supply this private discriminator.
const privateCommand = Symbol('private-command');

export async function readConfiguration(stream) {
  try {
    if (!stream.isTTY) return await body(stream, 65536);
  } catch {
    // Syntax errors can include the credential in the input excerpt.
  }
  throw new Error('expected-json-on-stdin');
}

// Replays join pending work. Only a retained voice attempt can resume after inspection.
export function createDispatcher({ execute, active, parse, validate }) {
  const responses = new Map();
  let uncertain;
  async function invoke(command) {
    const observed = uncertain;
    const value = await execute(command);
    if (!validate(command, value)) throw new Error('unknown-result');
    if (
      (command.type === 'project.inspect' || (command.type === 'project.list' && !value.active)) &&
      observed === uncertain
    )
      uncertain = undefined;
    return value;
  }
  return async (raw) => {
    if (raw?.[privateCommand]) {
      if (!(await active())) throw new Error('closed');
      return execute(raw[privateCommand]);
    }
    const command = parse(raw);
    const session = await active();
    if (!session) throw new Error('closed');
    const id = command.requestId;
    if (!id || command.type === 'review.attach') return invoke(command);
    const digest = createHash('sha256').update(JSON.stringify(command)).digest('hex');
    const prior = responses.get(id);
    if (prior) {
      if (prior.session !== session) throw new Error('closed');
      if (prior.digest !== digest) throw new Error('request-conflict');
      if (prior.promise) return prior.promise;
    }
    if (uncertain) throw new Error('inspect-required');
    if (!prior && responses.size >= 10000) throw new Error('session-limit');
    const promise = invoke(command).catch((error) => {
      const ambiguousVoice =
        (command.type === 'voice.attach' || command.type === 'voice.generate') &&
        error.message === 'voice-commit-unknown';
      if (
        ambiguousVoice ||
        (command.type === 'voice.generate' && error.message === 'retry-attachment') ||
        ((command.type === 'voice.attach' || command.type === 'voice.generate') &&
          error.message === 'retry-publication')
      )
        responses.set(id, { digest, session });
      if (ambiguousVoice || error.message === 'unknown-result') uncertain = Symbol();
      throw error;
    });
    responses.set(id, { digest, promise, session });
    return promise;
  };
}

async function body(stream, limit) {
  const parts = [];
  let size = 0;
  for await (const part of stream) {
    size += part.length;
    if (size > limit) throw new Error('too-large');
    parts.push(part);
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}

// Windows names are visible outside the account. Only the private profile holds the capability.
function pipe(instance) {
  const name = createHash('sha256').update(instance).digest('hex');
  return '\\\\.\\pipe\\sniptale-' + name;
}

async function clearStaleEndpoint(path, windows) {
  const instance = windows
    ? await readFile(path, 'utf8').catch((error) => {
        if (error.code !== 'ENOENT') throw error;
      })
    : undefined;
  if (windows && instance === undefined) return;
  // A crash between exclusive creation and writing the instance leaves an empty marker.
  if (windows && instance === '') return rm(path, { force: true });
  const socket = createConnection(windows ? pipe(instance) : path);
  try {
    await once(socket, 'connect');
    throw new Error('profile-in-use');
  } catch (error) {
    if (error.code === 'ENOENT' && !windows) return;
    if (error.code !== 'ECONNREFUSED' && error.code !== 'ENOENT') throw error;
    await rm(path, { force: true });
  } finally {
    socket.destroy();
  }
}

// Keep one OS lock across stale endpoint recovery, publication, and shutdown.
// The file stays empty and is never unlinked. Process exit releases the lock even after a crash.
function reserveProfile(path) {
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
  const lock = new DatabaseSync(path + '.lock');
  try {
    lock.exec('BEGIN EXCLUSIVE');
    return () => lock.close();
  } catch (error) {
    lock.close();
    if (error.errcode === 5) throw new Error('profile-in-use', { cause: error });
    throw error;
  }
}

async function grantImage(images, path, temporary = false) {
  if (typeof path !== 'string' || !isAbsolute(path) || !/\.(png|jpe?g|webp)$/i.test(path))
    throw new Error('invalid-image');
  const file = await open(path, 'r');
  try {
    const stat = await file.stat();
    const name = temporary ? randomUUID() + extname(path) : basename(path);
    const key = encodeURIComponent(name);
    if (
      !stat.isFile() ||
      !stat.size ||
      stat.size > 16 * 2 ** 20 ||
      images.size >= 16 ||
      images.has(key)
    )
      throw new Error('invalid-image-grant');
    const data = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < data.length) {
      const { bytesRead } = await file.read(data, offset, data.length - offset, offset);
      if (!bytesRead) throw new Error('invalid-image');
      offset += bytesRead;
    }
    if (images.has(key) || images.size >= 16) throw new Error('invalid-image-grant');
    images.set(key, data);
    return name;
  } finally {
    await file.close();
  }
}

export async function loadImages(paths) {
  const images = new Map();
  for (const path of paths) await grantImage(images, path);
  return images;
}

export async function listen(socketPath, dispatch, present, link, journal, importVideo, images) {
  const diagnostics = (input) =>
    dispatch({ [privateCommand]: { type: 'editor.diagnostics', input } });
  journal?.bind(diagnostics);
  const observe = (command, via) =>
    journal ? journal.observe(command, via, () => dispatch(command)) : dispatch(command);
  const instance = randomUUID();
  const windows = process.platform === 'win32';
  const server = createServer(async (req, res) => {
    res.setHeader('content-type', 'application/json');
    try {
      if (!windows && req.method === 'GET' && req.url === '/session')
        return res.end(JSON.stringify({ value: instance }));
      if (req.headers['x-sniptale-instance'] !== instance) throw new Error('closed');
      if (req.method === 'POST' && link && req.url === '/url')
        return res.end(JSON.stringify({ value: link() }));
      if (req.method === 'POST' && present && (req.url === '/show' || req.url === '/settings')) {
        await present(req.url === '/settings');
        return res.end(JSON.stringify({ value: true }));
      }
      if (req.method === 'POST' && (req.url === '/ai' || req.url === '/heartbeat')) {
        const input = await readConfiguration(req);
        const type = req.url === '/ai' ? 'ai.settings' : 'review.heartbeat';
        const value = await observe({ [privateCommand]: { type, input } }, req.url.slice(1));
        return res.end(JSON.stringify({ value }));
      }
      if (req.method === 'POST' && req.url === '/media' && images) {
        const { target, path, version } = await body(req, 65536);
        const file = await grantImage(images, path, true);
        try {
          const value = await observe(
            { type: 'media.import', target, file, version, requestId: randomUUID() },
            'cli'
          );
          return res.end(JSON.stringify({ value }));
        } finally {
          images.delete(encodeURIComponent(file));
        }
      }
      if (req.method === 'POST' && req.url === '/import' && importVideo) {
        const input = await body(req, 65536);
        const value = await importVideo(input, (file) =>
          dispatch({
            [privateCommand]: {
              type: 'editor.import',
              file,
              version: input.version,
              ...(input.replace === true ? { replace: true } : {}),
            },
          })
        );
        return res.end(JSON.stringify({ value }));
      }
      if (req.method === 'POST' && req.url === '/signal' && journal) {
        const signal = editorSignal.safeParse(await body(req, 128));
        if (!signal.success) throw new Error('invalid-request');
        journal.record('delivery', signal.data, signal.data === 'accepted' ? 'info' : 'warn');
        return res.end(JSON.stringify({ value: true }));
      }
      if (req.method !== 'POST' || (req.url !== '/' && req.url !== '/mcp'))
        throw new Error('invalid-request');
      const command = await body(req, 2 ** 20);
      const value =
        journal && ['diagnostics.logs', 'diagnostics.doctor'].includes(command?.type)
          ? await journal.query(command, diagnostics)
          : await observe(command, req.url === '/mcp' ? 'mcp' : 'cli');
      res.end(JSON.stringify({ value }));
    } catch (error) {
      res.statusCode = 400;
      res.end(
        JSON.stringify({
          error: /^[a-z0-9:-]{1,100}$/.test(error.message) ? error.message : 'invalid-request',
        })
      );
    }
  });
  const release = reserveProfile(socketPath);
  const close = () => new Promise((resolve) => server.close(resolve));
  try {
    await clearStaleEndpoint(socketPath, windows);
    server.listen(windows ? pipe(instance) : socketPath);
    await once(server, 'listening');
    if (windows) await writeFile(socketPath, instance, { flag: 'wx' });
  } catch (error) {
    if (server.listening) await close();
    release();
    throw error;
  }
  return async () => {
    try {
      await close();
      if (windows) await rm(socketPath, { force: true });
    } finally {
      release();
    }
  };
}

export async function connect(socketPath) {
  const windows = process.platform === 'win32';
  const instance = windows
    ? await readFile(socketPath, 'utf8')
    : await send(socketPath, { method: 'GET', path: '/session' });
  if (typeof instance !== 'string' || !/^[0-9a-f-]{36}$/.test(instance)) throw new Error('closed');
  const endpoint = windows ? pipe(instance) : socketPath;
  const post = (path, command) =>
    send(
      endpoint,
      { method: 'POST', path, headers: { 'x-sniptale-instance': instance } },
      command
    ).catch((error) => {
      if (error.code === 'EPERM' || error.code === 'EACCES')
        throw new Error('editor-access-denied', { cause: error });
      if (error.code) throw new Error('closed', { cause: error });
      throw error;
    });
  const call = (command) => post('/', command);
  call.heartbeat = (connectionId, delivery) => post('/heartbeat', { connectionId, delivery });
  call.signal = (event) => post('/signal', event);
  call.mcp = Object.assign((command) => post('/mcp', command), {
    heartbeat: call.heartbeat,
    signal: call.signal,
  });
  call.media = (input) => post('/media', input);
  call.importVideo = (input) => post('/import', input);
  call.ai = (input) => post('/ai', input);
  call.url = () => post('/url');
  call.show = (settings) => post(settings ? '/settings' : '/show');
  return call;
}

async function send(socketPath, options, command) {
  const req = request({ socketPath, agent: false, ...options });
  const response = once(req, 'response');
  req.end(JSON.stringify(command));
  const [stream] = await response;
  const result = await body(stream, 64 * 2 ** 20);
  if (result.error) throw new Error(result.error);
  return result.value;
}
