import test from 'node:test';
import assert from 'node:assert/strict';
import { projectUploads } from './project-uploads.mjs';

function setup() {
  let generation = 'first';
  const gate = Promise.withResolvers();
  let disposed = 0;
  const file = {
    dispose: async () => {
      disposed++;
    },
  };
  const uploads = projectUploads(
    () => generation,
    async () => {
      await gate.promise;
      return file;
    }
  );
  const ticket = uploads.issue('first', 5);
  const post = () => uploads.receive(ticket, { headers: { 'content-length': '5' } });
  return {
    uploads,
    gate,
    file,
    ticket,
    post,
    reopen: () => {
      generation = 'second';
    },
    disposed: () => disposed,
  };
}

test('rejects concurrent and expired uploads', async () => {
  const { uploads, gate, file, ticket, post } = setup();
  const first = post();
  await assert.rejects(post());
  gate.resolve();
  await first;
  assert.equal(uploads.take('second', ticket), undefined);
  assert.equal(uploads.take('first', ticket), file);
  assert.equal(uploads.take('first', ticket), undefined);
  await assert.rejects(post());
  const next = uploads.issue('first', 5);
  uploads.close();
  await assert.rejects(uploads.receive(next, { headers: { 'content-length': '5' } }));
});

test('refuses a delayed upload after reopening', async () => {
  const { gate, post, reopen, disposed } = setup();
  const first = post();
  reopen();
  gate.resolve();
  await assert.rejects(first);
  assert.equal(disposed(), 1);
});

test('limits library uploads separately and prevents reuse for project images', async () => {
  const uploads = projectUploads(
    () => 'library',
    async () => ({ dispose: async () => {} })
  );
  const size = 512 * 1024 * 1024;
  assert.throws(() => uploads.issue('library', size));
  assert.throws(() => uploads.issue('library', size + 1, 'media'));
  const ticket = uploads.issue('library', size, 'media');
  assert.throws(() => uploads.issue('library', 1, 'media'));
  await uploads.receive(ticket, { headers: { 'content-length': String(size) } });
  assert.equal(uploads.take('library', ticket), undefined);
  assert.ok(uploads.take('library', ticket, 'media'));
  uploads.close();
});

test('keeps archive and ordinary file limits separate', () => {
  const uploads = projectUploads(
    () => '',
    async () => {}
  );
  const maximum = 16 * 1024 ** 3;
  assert.throws(() => uploads.issue('library', maximum + 1, 'archive'));
  assert.throws(() => uploads.issue('library', maximum, 'media'));
  uploads.issue('library', maximum, 'archive');
  assert.throws(() => uploads.issue('library', 1, 'media'));
  uploads.close();
});

test('keeps audio tickets separate from image tickets and checks the audio size limit', async () => {
  const { uploads, gate, file } = setup();
  assert.throws(() => uploads.issue('first', 64 * 1024 * 1024 + 1, 'audio'));
  const id = uploads.issue('first', 5, 'audio');
  gate.resolve();
  await uploads.receive(id, { headers: { 'content-length': '5' } });
  assert.equal(uploads.take('first', id, 'image'), undefined);
  assert.equal(uploads.take('first', id, 'audio'), file);
  uploads.close();
});

test('limits presentation video to a single use in the same project generation', async () => {
  const { uploads, file, gate } = setup();
  gate.resolve();
  assert.throws(() => uploads.issue('first', 512 * 1024 * 1024 + 1, 'presentation'));
  const size = 512 * 1024 * 1024;
  const id = uploads.issue('first', size, 'presentation');
  assert.throws(() => uploads.issue('first', 1, 'presentation'));
  await uploads.receive(id, { headers: { 'content-length': String(size) } });
  for (const purpose of ['media', 'image', 'audio'])
    assert.equal(uploads.take('first', id, purpose), undefined);
  assert.equal(uploads.take('second', id, 'presentation'), undefined);
  assert.equal(uploads.take('first', id, 'presentation'), file);
  assert.equal(uploads.take('first', id, 'presentation'), undefined);
  uploads.close();
});

test('abandons an unused ready upload on stale selection and permits immediate retry', async () => {
  const { uploads, gate, disposed, file } = setup();
  gate.resolve();
  const id = uploads.issue('first', 5, 'presentation');
  await uploads.receive(id, { headers: { 'content-length': '5' } });
  uploads.discard(id);
  assert.equal(disposed(), 1);
  assert.equal(uploads.take('first', id, 'presentation'), undefined);
  const retry = uploads.issue('first', 5, 'presentation');
  await uploads.receive(retry, { headers: { 'content-length': '5' } });
  assert.equal(uploads.take('first', retry, 'presentation'), file);
  uploads.discard(retry);
  assert.equal(disposed(), 1);
  uploads.close();
});

test('a disconnected presenter releases only its own pending file', async () => {
  const { uploads, gate, disposed } = setup();
  const owner = {};
  const id = uploads.issue('first', 5, 'presentation', owner);
  const post = uploads.receive(id, { headers: { 'content-length': '5' } });
  uploads.disconnect({});
  assert.throws(() => uploads.issue('first', 5, 'presentation'));
  uploads.disconnect(owner);
  const retry = uploads.issue('first', 5, 'presentation', {});
  gate.resolve();
  await assert.rejects(post, /expired/);
  assert.equal(disposed(), 1);
  await uploads.receive(retry, { headers: { 'content-length': '5' } });
  uploads.close();
});
