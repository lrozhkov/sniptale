import { timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { renderHttpsOriginSchema } from '@sniptale/runtime-contracts/video/render-server';
import { openRenderStorage } from './render-storage.mjs';
import { createRenderEngine, hasPackagedRenderer } from './render-snapshot.mjs';

const loopback = '127.0.0.1';
const proxyHeader = 'x-sniptale-render-proxy';
const maxHeaders = 2000;

function validToken(value) {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}

function proxyBinding(proxy) {
  if (proxy === undefined) return;
  const origin = renderHttpsOriginSchema.safeParse(proxy?.httpsOrigin);
  const token = proxy?.token;
  if (!origin.success || !validToken(token)) throw new Error('invalid-proxy');
  return {
    httpsOrigin: origin.data,
    host: new URL(origin.data).host,
    token: Buffer.from(token, 'hex'),
  };
}

function acceptsEndpoint(request, port, proxy) {
  const { headersDistinct: fields, rawHeaders } = request;
  if (rawHeaders.length > 2 * maxHeaders || fields.host?.length !== 1) return false;
  const tokens = fields[proxyHeader];
  if (!proxy) return !tokens && fields.host[0] === loopback + ':' + port;
  if (
    fields.host[0] !== proxy.host ||
    tokens?.length !== 1 ||
    !validToken(tokens[0]) ||
    !timingSafeEqual(Buffer.from(tokens[0], 'hex'), proxy.token)
  )
    return false;

  // Keep the proxy credential out of the service's request metadata.
  delete request.headers[proxyHeader];
  delete fields[proxyHeader];
  for (let i = 0; i < rawHeaders.length; i += 2)
    if (rawHeaders[i].toLowerCase() === proxyHeader) rawHeaders[i + 1] = '';
  return true;
}

function refuse(response, status) {
  if (response.headersSent) return response.destroy();
  response.writeHead(status, { connection: 'close' }).end();
}

// Only the injected service knows the operation, authorization and resource limits.
function jobListener(handle, pending, signal, proxy) {
  const server = createServer((request, response) => {
    response.setHeader('cache-control', 'no-store');
    const address = server.address();
    if (signal.aborted || !address) return refuse(response, 503);
    if (
      !acceptsEndpoint(request, address.port, proxy) ||
      !request.url.startsWith('/') ||
      request.url.startsWith('//') ||
      request.url.includes('\\')
    )
      return refuse(response, 403);

    const task = Promise.resolve()
      .then(() => {
        signal.throwIfAborted();
        return handle(request, response);
      })
      .catch(() => refuse(response, 500))
      .finally(() => pending.delete(task));
    pending.add(task);
  });
  // Node silently drops excess headers. Retain one extra to detect truncation.
  server.maxHeadersCount = maxHeaders + 1;
  server.maxConnections = 32;
  server.headersTimeout = 10000;
  server.requestTimeout = 30000;
  server.setTimeout(30000);
  server.on('upgrade', (_, socket) => socket.destroy());
  server.on('connect', (_, socket) => socket.destroy());
  server.on('checkContinue', (_, response) => refuse(response, 417));
  return server;
}

/** Start the foreground job listener only with an explicitly provided service. */
export async function startRenderHost({ createRenderService, port = 0, home, proxy }) {
  if (typeof createRenderService !== 'function') throw new Error('render-service-unavailable');
  if (!Number.isInteger(port) || (port !== 0 && (port < 1024 || port > 65535)))
    throw new Error('invalid-port');

  const binding = proxyBinding(proxy);
  const owner = openRenderStorage({ home });
  const engine = createRenderEngine();
  const controller = new AbortController();
  const pending = new Set();
  let service;
  let server;
  let stopping;

  async function start() {
    service = await createRenderService({
      storage: owner.storage,
      ...(binding && { httpsOrigin: binding.httpsOrigin }),
      engine: {
        openSnapshot: engine.openSnapshot,
        ready: hasPackagedRenderer,
        probeSystemMp4: (signal) =>
          engine.probeSystemMp4(AbortSignal.any([controller.signal, signal])),
      },
    });
    if (typeof service?.handleJobRequest !== 'function' || typeof service.close !== 'function')
      throw new Error('render-service-unavailable');
    controller.signal.throwIfAborted();
    server = jobListener(
      service.handleJobRequest.bind(service),
      pending,
      controller.signal,
      binding
    );
    server.listen(port, loopback);
    await once(server, 'listening');
    controller.signal.throwIfAborted();
    return server.address().port;
  }

  async function stop() {
    controller.abort();
    await startup.catch(() => undefined);
    const draining = [];
    if (server?.listening) {
      draining.push(new Promise((resolve) => server.close(resolve)));
      server.closeAllConnections();
    }
    // The service drains its own encoders. Keep the owner lock through the last writer.
    draining.push(
      ...pending,
      Promise.resolve().then(() => service?.close?.()),
      engine.close()
    );
    const settled = await Promise.allSettled(draining);
    process.off('SIGINT', terminate);
    process.off('SIGTERM', terminate);
    owner.close();
    if (settled.some((item) => item.status === 'rejected'))
      throw new Error('render-shutdown-failed');
  }

  function close() {
    stopping ??= stop();
    return stopping;
  }
  function terminate() {
    void close().catch(() => {
      process.exitCode = 1;
    });
  }

  process.on('SIGINT', terminate);
  process.on('SIGTERM', terminate);
  const startup = Promise.resolve().then(start);
  try {
    const bound = await startup;
    return { port: bound, close };
  } catch (error) {
    await close();
    if (error?.code === 'EADDRINUSE') throw new Error('render-port-in-use', { cause: error });
    throw new Error('render-startup-failed', { cause: error });
  }
}
