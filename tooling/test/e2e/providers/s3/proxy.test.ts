// @vitest-environment node
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import https from 'node:https';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { issueCertificate, loadCertificate, prepareIdentity } from './lab-state';
import { startS3Proxy } from './proxy';

async function loopback() {
  const directory = await mkdtemp(path.join(tmpdir(), 's3-lab-'));
  try {
    return await connectLab(directory);
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

async function connectLab(directory: string) {
  const identity = await prepareIdentity(directory, false);
  await issueCertificate(directory);
  const { key, cert } = await loadCertificate(directory);
  const prefix = 'Проба + 10%/';
  const auth = 'AWS4-HMAC-SHA256 Credential=' + identity.accessKeyId + '/test, Signature=stub';
  const received: {
    host: string | undefined;
    target: string | undefined;
    signed: boolean;
    size: number;
  }[] = [];
  const server = https.createServer({ key, cert }, (req, res) => {
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
    });
    req.on('end', () => {
      received.push({
        host: req.headers.host,
        target: req.url,
        signed: req.headers.authorization === auth,
        size,
      });
      res.writeHead(200).end('private response');
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const stopServer = () => {
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  };
  const proxy = await (async () => {
    try {
      const bound = server.address();
      if (!bound || typeof bound === 'string') throw new Error('Missing local server address.');
      return await startS3Proxy({
        identity,
        prefix,
        address: '127.0.0.1:' + bound.port,
        tls: { key, cert },
      });
    } catch (error) {
      await stopServer();
      throw error;
    }
  })();
  const url = new URL(proxy.endpoint);
  const root = '/' + identity.bucket + '/';
  const list = root + '?list-type=2&delimiter=%2F&prefix=' + encodeURIComponent(prefix);
  const object = root + encodeURIComponent(prefix.slice(0, -1)) + '/item';
  function send(target: string, method = 'GET', extra: Record<string, string> = {}) {
    return new Promise<{ status: number | undefined; location: string | undefined }>(
      (resolve, reject) => {
        const request = https.request(
          {
            hostname: '127.0.0.1',
            port: url.port,
            ca: cert,
            agent: false,
            path: target,
            method,
            headers: { authorization: auth, ...extra },
          },
          (response) => {
            response.once('end', () => {
              resolve({ status: response.statusCode, location: response.headers.location });
            });
            response.once('error', reject);
            response.resume();
          }
        );
        request.once('error', reject);
        request.end(method === 'PUT' ? '12345' : undefined);
      }
    );
  }
  let stopped = false;
  async function stopProxy() {
    if (stopped) return;
    stopped = true;
    await proxy.close();
  }
  return {
    proxy,
    send,
    identity,
    list,
    object,
    url,
    received,
    stopProxy,
    async close() {
      try {
        await stopProxy();
      } finally {
        await stopServer();
        await rm(directory, { recursive: true, force: true });
      }
    },
  };
}

it('preserves signed request bytes and refuses requests outside the test prefix', async () => {
  const lab = await loopback();
  try {
    const target = lab.object + '?uploadId=opaque%2B%2F%3D&partNumber=2';
    const held = lab.proxy.faultNext('PUT', 'hold');
    const pending = lab.send(target, 'PUT');
    await held;
    expect(lab.received).toHaveLength(0);
    lab.proxy.release();
    expect((await pending).status).toBe(200);
    expect((await lab.send(lab.list)).status).toBe(200);
    expect(lab.received).toEqual([
      { host: lab.url.host, target, signed: true, size: 5 },
      { host: lab.url.host, target: lab.list, signed: true, size: 0 },
    ]);
    for (const invalid of [
      '/other/object',
      lab.list + '&prefix=another',
      lab.list.replace('prefix=', 'prefix=other'),
      lab.object + '/%2e%2e/outside',
      lab.object + '?X-Amz-Signature=stub',
      lab.object + '?leak=' + lab.identity.accessKeyId,
      lab.object + '?leak=' + lab.identity.secretAccessKey,
    ])
      expect((await lab.send(invalid)).status).toBe(403);
    expect((await lab.send(lab.object, 'GET', { cookie: 'private' })).status).toBe(403);
    expect(lab.received).toHaveLength(2);
    expect(lab.proxy.counts.rejected).toBe(8);
    const report = JSON.stringify([lab.proxy.transfers, lab.proxy.counts]);
    for (const secret of [
      lab.identity.accessKeyId,
      lab.identity.secretAccessKey,
      'private',
      'opaque',
    ])
      expect(report.includes(secret)).toBe(false);
  } finally {
    await lab.close();
  }
});

it('contains redirects and closes outstanding requests', async () => {
  const lab = await loopback();
  try {
    const redirect = lab.proxy.faultNext('GET', 'redirect');
    const response = await lab.send(lab.list);
    await redirect;
    expect(response).toEqual({ status: 307, location: '/__s3_redirect_sink' });
    expect(lab.proxy.counts.sink).toBe(0);
    await lab.send('/__s3_redirect_sink');
    expect(lab.proxy.counts.sink).toBe(1);
    expect(lab.received).toHaveLength(0);

    const sent = lab.proxy.faultNext('PUT', 'lost-response');
    const lost = expect(lab.send(lab.object, 'PUT')).rejects.toThrow();
    await sent;
    await lost;
    expect(lab.received).toHaveLength(1);
    expect(lab.proxy.transfers.at(-1)).toMatchObject({ status: 200, finished: false });

    const hold = lab.proxy.faultNext('PUT', 'hold');
    const closed = expect(lab.send(lab.object, 'PUT')).rejects.toThrow();
    await hold;
    await lab.stopProxy();
    await closed;
    expect(lab.received).toHaveLength(1);
  } finally {
    await lab.close();
  }
});
