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
