import { it, expect } from 'vitest';
import { serverPairSchema } from '@sniptale/runtime-contracts/video/render-server';
import {
  createRenderIdentity,
  decodeRenderBytes,
  encodeRenderBytes,
  openRenderLink,
} from './render-link';

it('binds both directions to the public pair and restores only with the same installation', async () => {
  const client = await createRenderIdentity();
  const server = await createRenderIdentity();
  const pair = serverPairSchema.parse({
    protocol: 'render-jobs-v1',
    port: 2333,
    clientPublic: client.publicKey,
    serverPublic: server.publicKey,
    extensionId: 'b'.repeat(32),
    challenge: crypto.randomUUID(),
    serverId: crypto.randomUUID(),
    connectionId: crypto.randomUUID(),
    expiresAt: Date.now() + 1000,
  });
  const a = await openRenderLink(pair, client.privateKey, 'client');
  const b = await openRenderLink(pair, server.privateKey, 'server');
  expect(a.comparison).toMatch(/^[A-F0-9]{16}$/);
  expect(b.comparison).toBe(a.comparison);
  expect(client.privateKey.extractable).toBe(false);
  const message = { value: 'sample' };
  const box = await a.seal(message);
  expect(await b.open(box)).toEqual(message);
  await expect(a.open(box)).rejects.toThrow();
  const restored = await openRenderLink(pair, structuredClone(client.privateKey), 'client');
  expect(await restored.open(await b.seal(message))).toEqual(message);
  const other = await openRenderLink({ ...pair, port: 2334 }, server.privateKey, 'server');
  await expect(other.open(box)).rejects.toThrow();
  const external = { ...pair, httpsOrigin: 'https://render.example:444' };
  const remote = await openRenderLink(external, client.privateKey, 'client');
  const same = await openRenderLink(external, server.privateKey, 'server');
  const changed = await openRenderLink(
    { ...external, httpsOrigin: 'https://render.example' },
    server.privateKey,
    'server'
  );
  expect(remote.comparison).toBe(same.comparison);
  const wrapped = await remote.seal(message);
  expect(await same.open(wrapped)).toEqual(message);
  await expect(changed.open(wrapped)).rejects.toThrow();
  await expect(b.open(wrapped)).rejects.toThrow();
  await expect(same.open(box)).rejects.toThrow();
  const data = decodeRenderBytes(box.data);
  data[0] = data[0]! ^ 1;
  await expect(b.open({ ...box, data: encodeRenderBytes(data) })).rejects.toThrow();
  expect(() => decodeRenderBytes('AB')).toThrow();
});
