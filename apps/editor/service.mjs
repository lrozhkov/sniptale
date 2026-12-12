import { createHash, randomUUID } from 'node:crypto';
import { createServer, request } from 'node:http';
import { once } from 'node:events';
import { rm } from 'node:fs/promises';

// Replays join pending work. Only a retained voice attempt can resume after inspection.
export function createDispatcher({ execute, active, parse, validate }) {
  const responses = new Map();
  let uncertain;
  async function invoke(command) {
    const observed = uncertain;
    const value = await execute(command);
    if (!validate(command, value)) throw new Error('unknown-result');
    if (command.type === 'project.inspect' && observed === uncertain) uncertain = undefined;
    return value;
  }
  return async (raw) => {
    const command = parse(raw);
    if (!(await active())) throw new Error('closed');
    const id = command.requestId;
    if (!id) return invoke(command);
    const digest = createHash('sha256').update(JSON.stringify(command)).digest('hex');
    const prior = responses.get(id);
    if (prior) {
      if (prior.digest !== digest) throw new Error('request-conflict');
      if (prior.promise) return prior.promise;
    }
    if (uncertain) throw new Error('inspect-required');
    if (!prior && responses.size >= 10000) throw new Error('session-limit');
    const promise = invoke(command).catch((error) => {
      const ambiguousVoice =
        command.type === 'voice.attach' && error.message === 'voice-commit-unknown';
      if (
        ambiguousVoice ||
        (command.type === 'voice.attach' && error.message === 'retry-publication')
      )
        responses.set(id, { digest });
      if (ambiguousVoice || error.message === 'unknown-result') uncertain = Symbol();
      throw error;
    });
    responses.set(id, { digest, promise });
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

export async function listen(socketPath, dispatch) {
  const instance = randomUUID();
  const server = createServer(async (req, res) => {
    res.setHeader('content-type', 'application/json');
    try {
      if (req.method === 'GET' && req.url === '/session')
        return res.end(JSON.stringify({ value: instance }));
      if (req.headers['x-sniptale-instance'] !== instance) throw new Error('closed');
      if (req.method !== 'POST' || req.url !== '/') throw new Error('invalid-request');
      const value = await dispatch(await body(req, 2 ** 20));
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
  // Chromium already holds the exclusive profile lock.
  await rm(socketPath, { force: true });
  server.listen(socketPath);
  await once(server, 'listening');
  return () => new Promise((resolve) => server.close(resolve));
}

export async function connect(socketPath) {
  const instance = await send(socketPath, { method: 'GET', path: '/session' });
  return (command) =>
    send(socketPath, { method: 'POST', headers: { 'x-sniptale-instance': instance } }, command);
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
