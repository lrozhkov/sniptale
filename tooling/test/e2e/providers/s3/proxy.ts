import type { ClientRequest, IncomingMessage, ServerResponse } from 'node:http';
import https from 'node:https';
import type { Duplex } from 'node:stream';
import { type LabIdentity, labPort } from './lab-state';

interface Lab {
  identity: LabIdentity;
  prefix: string;
  address: string;
  tls: { key: string; cert: string };
}

interface Fault {
  method: 'GET' | 'PUT';
  kind: 'redirect' | 'hold' | 'lost-response';
  reached(): void;
}

function inPrefix(value: string, prefix: string) {
  return (
    value.startsWith(prefix) &&
    !value.includes('\\') &&
    !Array.from(value).some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) &&
    value.split('/').every((part) => part !== '.' && part !== '..')
  );
}

function target(request: IncomingMessage, lab: Lab, host: string) {
  const { bucket, accessKeyId, secretAccessKey } = lab.identity;
  const raw = request.url ?? '';
  const method = request.method;
  const auth = request.headers.authorization;
  if (
    !method ||
    !['GET', 'HEAD', 'PUT', 'POST', 'DELETE'].includes(method) ||
    !auth?.startsWith('AWS4-HMAC-SHA256 Credential=' + accessKeyId + '/') ||
    request.headers.host !== host ||
    request.headers.cookie !== undefined ||
    !raw.startsWith('/' + bucket) ||
    raw.includes('#')
  )
    return null;
  try {
    const decoded = decodeURIComponent(raw);
    if (decoded.includes(accessKeyId) || decoded.includes(secretAccessKey)) return null;
    const index = raw.indexOf('?');
    const path = index < 0 ? raw : raw.slice(0, index);
    const params = new URLSearchParams(index < 0 ? '' : raw.slice(index + 1));
    for (const name of params.keys())
      if (/^(?:x-amz-|authorization|credential|signature)/iu.test(name)) return null;
    const segments = path.slice(1).split('/').map(decodeURIComponent);
    if (segments.shift() !== bucket || segments.some((part) => part.includes('/'))) return null;
    const key = segments.join('/');
    if (!key) {
      const list = params.getAll('prefix');
      if (
        method !== 'GET' ||
        params.get('list-type') !== '2' ||
        list.length !== 1 ||
        !inPrefix(list[0] ?? '', lab.prefix)
      )
        return null;
    } else if (!inPrefix(key, lab.prefix) || params.has('list-type')) return null;
    const relative = key.slice(lab.prefix.length);
    return {
      method,
      raw,
      path,
      part: params.has('partNumber') ? Number(params.get('partNumber')) : null,
      initiating: method === 'POST' && params.has('uploads'),
      completing: method === 'POST' && params.has('uploadId'),
      listing: !key,
      marker: relative.endsWith('/.sniptale/workspace.json'),
      folders: relative.includes('/folders-v1/'),
      record: relative.includes('/records/'),
    };
  } catch {
    return null;
  }
}

interface Transfer {
  method: string;
  part: number | null;
  initiating: boolean;
  completing: boolean;
  listing: boolean;
  marker: boolean;
  folders: boolean;
  record: boolean;
  conditional: boolean;
  original: boolean;
  status: number;
  sent: number;
  received: number;
  finished: boolean;
}

/** Preserve SigV4 request bytes. Only this test process can inject a one-shot transport fault. */
export async function startS3Proxy(lab: Lab) {
  const port = labPort(lab.address);
  if (!lab.prefix.endsWith('/') || lab.prefix.startsWith('/') || !inPrefix(lab.prefix, lab.prefix))
    throw new Error('Invalid S3 lab prefix.');
  const transfers: Transfer[] = [];
  const counts = { rejected: 0, redirects: 0, sink: 0 };
  const clients = new Set<ClientRequest>();
  const sockets = new Set<Duplex>();
  let host = '';
  let objectPath = '';
  let armed: Fault | undefined;
  let resume: (() => void) | undefined;

  function forward(incoming: IncomingMessage, downstream: ServerResponse) {
    if (incoming.url === '/__s3_redirect_sink') {
      counts.sink++;
      downstream.writeHead(204).end();
      incoming.resume();
      return;
    }
    const selected = target(incoming, lab, host);
    if (!selected) {
      counts.rejected++;
      downstream.writeHead(403).end();
      incoming.resume();
      return;
    }
    const { raw, path, ...data } = selected;
    if (data.initiating) objectPath = path;
    const entry: Transfer = {
      ...data,
      conditional: incoming.headers['if-none-match'] === '*',
      original: path === objectPath,
      status: 0,
      sent: 0,
      received: 0,
      finished: false,
    };
    transfers.push(entry);
    downstream.once('finish', () => {
      entry.finished = true;
    });
    const fault = armed?.method === data.method ? armed : undefined;
    if (fault) armed = undefined;
    if (fault?.kind === 'redirect') {
      counts.redirects++;
      entry.status = 307;
      downstream.writeHead(307, { location: '/__s3_redirect_sink' }).end();
      incoming.resume();
      fault.reached();
      return;
    }
    // Connect to the pinned upstream port but retain the signed Host header and raw query.
    const outgoing = https.request({
      hostname: '127.0.0.1',
      port,
      ca: lab.tls.cert,
      agent: false,
      method: entry.method,
      path: raw,
      headers: incoming.rawHeaders,
      timeout: 30_000,
    });
    clients.add(outgoing);
    outgoing.once('close', () => clients.delete(outgoing));
    outgoing.once('timeout', () => outgoing.destroy());
    outgoing.once('error', () => {
      if (!downstream.headersSent && !downstream.destroyed) {
        entry.status = 502;
        downstream.writeHead(502).end();
      } else downstream.destroy();
    });
    const send = () => {
      if (outgoing.destroyed) return;
      incoming.on('data', (chunk: Buffer) => {
        entry.sent += chunk.length;
      });
      incoming.pipe(outgoing);
    };
    downstream.once('close', () => {
      if (resume === send) resume = undefined;
      if (!downstream.writableFinished) outgoing.destroy();
    });
    incoming.once('error', () => outgoing.destroy());
    incoming.once('aborted', () => outgoing.destroy());
    outgoing.once('response', (response) => {
      entry.status = response.statusCode ?? 502;
      response.on('data', (chunk: Buffer) => {
        entry.received += chunk.length;
      });
      response.once('error', () => downstream.destroy());
      if (fault?.kind === 'lost-response') {
        response.once('end', () => {
          fault.reached();
          downstream.destroy();
        });
        response.resume();
        return;
      }
      downstream.writeHead(entry.status, response.rawHeaders);
      response.pipe(downstream);
    });
    if (fault?.kind === 'hold') {
      resume = send;
      fault.reached();
    } else send();
  }

  const server = https.createServer({ key: lab.tls.key, cert: lab.tls.cert }, forward);
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('S3 lab proxy did not bind.');
  }
  host = '127.0.0.1:' + address.port;
  return {
    endpoint: 'https://' + host,
    transfers,
    counts,
    originalPath: () => objectPath,
    faultNext(method: Fault['method'], kind: Fault['kind']) {
      if (!server.listening || armed || resume) throw new Error('Cannot arm the S3 proxy.');
      const reached = Promise.withResolvers<void>();
      armed = { method, kind, reached: reached.resolve };
      return reached.promise;
    },
    release() {
      const send = resume;
      resume = undefined;
      send?.();
    },
    async close() {
      armed = undefined;
      resume = undefined;
      const stopped = new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
      const drained = Array.from(
        clients,
        (outgoing) =>
          new Promise<void>((resolve) => {
            outgoing.once('close', resolve);
            outgoing.destroy();
          })
      );
      for (const socket of sockets) socket.destroy();
      await Promise.all([stopped, ...drained]);
    },
  };
}
