import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { projectDownloads } from './project-downloads.mjs';

test('only same-origin requests consume completed files and handles are released', async (t) => {
  const files = projectDownloads();
  let disposed = 0;
  const handle = {
    evaluate: (fn, args) =>
      fn({ file: new File([new Uint8Array(555555)], 'Проверка.zip'), omitted: 0 }, args),
    dispose: async () => {
      disposed++;
    },
  };
  const server = createServer((req, res) => files.handle(req, res));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
    files.close();
  });
  const { id } = await files.publish(handle);
  const url = 'http://127.0.0.1:' + server.address().port + '/download/' + id;
  const headers = { 'sec-fetch-site': 'same-origin' };
  assert.equal((await fetch(url, { headers: { ...headers, origin: 'null' } })).status, 403);
  assert.equal((await fetch(url, { method: 'HEAD', headers })).status, 403);
  const result = await fetch(url, { headers });
  assert.equal(result.status, 200);
  assert.match(result.headers.get('content-disposition'), /\.zip$/);
  assert.equal((await result.arrayBuffer()).byteLength, 555555);
  assert.equal((await fetch(url, { headers })).status, 403);
  assert.equal(disposed, 1);
  await files.publish(handle);
  files.close();
  assert.equal(disposed, 2);
});
