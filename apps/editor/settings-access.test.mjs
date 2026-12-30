import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settingsAccess, needsSettings } from './settings-access.mjs';

test('rejects forged routes, expired grants, wrong socket, replacement and replay', () => {
  let time = 0;
  const access = settingsAccess(() => time);
  const client = { readyState: 1 },
    other = { readyState: 1 };
  const open = () =>
    access.challenge({ headers: { 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'iframe' } });
  assert.throws(() =>
    access.challenge({ headers: { 'sec-fetch-site': 'same-site', 'sec-fetch-dest': 'iframe' } })
  );
  assert.throws(() =>
    access.challenge({ headers: { 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'empty' } })
  );
  for (const kind of ['journal', 'journal-file'])
    assert.ok(needsSettings({ type: 'read', query: { kind } }));
  const id = open();
  const token = access.enter(client, 'a', id);
  assert.throws(() => access.enter(other, 'a', id));
  assert.equal(access.allowed(client, 'a', token), true);
  assert.equal(access.allowed(other, 'a', token), false);
  assert.equal(access.allowed(client, 'b', token), false);
  access.revoke(client, token);
  assert.equal(access.allowed(client, 'a', token), false);
  const next = access.enter(client, 'a', open());
  const delayed = open();
  time += 900000;
  assert.equal(access.allowed(client, 'a', next), false);
  assert.throws(() => access.enter(client, 'a', delayed));
  const final = access.enter(client, 'a', open());
  access.revoke(client);
  assert.equal(access.allowed(client, 'a', final), false);
  for (const settings of [true, undefined, 'true'])
    assert.ok(
      needsSettings({
        type: 'read',
        query: { kind: 'ai-query', input: { action: 'ai', settings } },
      })
    );
  assert.ok(
    needsSettings({ type: 'edit', change: { kind: 'configure', input: { action: 'patch' } } })
  );
  for (const action of ['palette-prepare', 'palette-change', 'palette-read'])
    assert.ok(
      needsSettings({
        type: 'edit',
        change: { kind: 'configure', input: { action, settings: false } },
      })
    );
  for (const action of ['apply', 'undo', 'reset']) {
    const change = { action, contrastAcceptance: true };
    const input = { action: 'palette-change', schemaVersion: 2, settings: false, change };
    assert.ok(needsSettings({ type: 'edit', change: { kind: 'configure', input } }));
  }
  assert.ok(needsSettings({ type: 'edit', change: { kind: 'effect' } }));
  assert.equal(
    needsSettings({
      type: 'read',
      query: { kind: 'ai-query', input: { action: 'ai', settings: false } },
    }),
    false
  );
});
