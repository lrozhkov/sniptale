import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { probeSize } from './render-job.mjs';
import { createRenderEngine } from './render-snapshot.mjs';

async function fixture(t, script, browser) {
  const directory = await mkdtemp(join(tmpdir(), 'editor-render-'));
  const engine = createRenderEngine(directory, browser);
  t.after(async () => {
    await engine.close();
    await rm(directory, { recursive: true, force: true });
  });
  const html = '<!doctype html><script type="module" src="./engine.js"></script>';
  await writeFile(join(directory, 'index.html'), html);
  await writeFile(join(directory, 'engine.js'), script);
  await writeFile(join(directory, 'manifest.json'), '{}');
  return engine;
}

test('rejects empty renderer input before creating a page', async (t) => {
  let closed = false;
  let created = false;
  const engine = await fixture(t, '', {
    async newContext() {
      return {
        newPage() {
          created = true;
          throw Error('unexpected-page');
        },
        async close() {
          closed = true;
        },
      };
    },
  });
  const session = await engine.openSnapshot({ exchange() {} }, new AbortController().signal);
  await assert.rejects(session.run(), /render-failed/);
  assert.equal(created, false);
  assert.equal(closed, true);
});

test('runs only the isolated page and takes completion from the admitted owner', async (t) => {
  const engine = await fixture(
    t,
    `const exchange = window.__sniptaleRenderExchange;
    const value = await exchange({ op: 'open' });
    const blocked = await fetch('/manifest.json').then(() => false, () => true);
    await exchange({ op: 'complete', value, blocked, editor: typeof window.sniptaleLibraryCommand });`
  );
  const calls = [];
  const job = {
    async exchange(input) {
      calls.push(input);
      if (input.op === 'open') return { reply: { count: 2 } };
      return { reply: null, finished: 'complete' };
    },
  };
  const session = await engine.openSnapshot(job, new AbortController().signal);
  assert.deepEqual(Object.keys(session).sort(), ['cancel', 'close', 'run']);
  await session.run();
  assert.deepEqual(calls, [
    { op: 'open' },
    { op: 'complete', value: { count: 2 }, blocked: true, editor: 'undefined' },
  ]);
  await Promise.all([session.close(), session.close(), engine.close()]);
  await assert.rejects(engine.openSnapshot(job, new AbortController().signal), /closed/);
});

test('rejects a page claiming completion when the job reports failure', async (t) => {
  const engine = await fixture(t, "await window.__sniptaleRenderExchange({ op: 'complete' });");
  const session = await engine.openSnapshot(
    { exchange: async () => ({ reply: null, finished: 'failed' }) },
    new AbortController().signal
  );
  await assert.rejects(session.run(), /render-failed/);
});

test('revokes an exchange in flight and closes the context without waiting for a late reply', async (t) => {
  const engine = await fixture(
    t,
    `await window.__sniptaleRenderExchange('open');
    await window.__sniptaleRenderExchange('late');`
  );
  const entered = Promise.withResolvers();
  const reply = Promise.withResolvers();
  const calls = [];
  const controller = new AbortController();
  const session = await engine.openSnapshot(
    {
      async exchange(value) {
        calls.push(value);
        entered.resolve();
        return reply.promise;
      },
    },
    controller.signal
  );
  const running = session.run();
  await Promise.race([entered.promise, running]);
  controller.abort();
  await Promise.all([assert.rejects(running, /cancelled/), session.cancel(), session.close()]);
  reply.resolve({ reply: true, finished: 'complete' });
  assert.deepEqual(calls, ['open']);
});

test('revokes the binding on navigation before a second document can enter', async (t) => {
  const engine = await fixture(
    t,
    `await window.__sniptaleRenderExchange('open');
    location.reload();`
  );
  const calls = [];
  const session = await engine.openSnapshot(
    {
      async exchange(value) {
        calls.push(value);
        return { reply: null };
      },
    },
    new AbortController().signal
  );
  await assert.rejects(session.run(), /render-failed/);
  assert.deepEqual(calls, ['open']);
});

test('borrows the browser without exposing editor storage or closing the persistent context', async (t) => {
  const { chromium } = await import('playwright');
  const owner = await chromium.launchPersistentContext('', { channel: 'chromium', headless: true });
  t.after(() => owner.close());
  const browser = owner.browser();
  assert.ok(browser);
  const page = owner.pages()[0];
  await owner.addCookies([
    { name: 'editor', value: 'private', url: 'https://sniptale-render.invalid' },
  ]);
  const engine = await fixture(
    t,
    `await window.__sniptaleRenderExchange({op:'complete',cookie:document.cookie});`,
    browser
  );
  let cookies;
  const job = await engine.openSnapshot(
    {
      async exchange(input) {
        cookies = input.cookie;
        return { reply: null, finished: 'complete' };
      },
    },
    new AbortController().signal
  );
  await job.run();
  await engine.close();
  assert.equal(cookies, '');
  assert.equal(page.isClosed(), false);
  assert.deepEqual(browser.contexts(), [owner]);
});

test('keeps one system check per engine and drains it before shutdown', async () => {
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  let calls = 0;
  let drained = false;
  const engine = createRenderEngine(undefined, undefined, async (signal) => {
    calls++;
    entered.resolve(signal);
    await release.promise;
    drained = true;
    return { status: 'verified' };
  });
  const { signal } = new AbortController();
  assert.equal(calls, 0);
  const started = engine.probeSystemMp4(signal);
  const active = await entered.promise;
  await assert.rejects(engine.probeSystemMp4(signal), /busy/);
  const closed = engine.close().then(() => assert.equal(drained, true));
  assert.equal(active.aborted, true);
  assert.equal(calls, 1);
  await assert.rejects(engine.probeSystemMp4(signal), /closed/);
  release.resolve();
  await assert.rejects(started, { name: 'AbortError' });
  await closed;
  await engine.close();
});

test('refuses a late system result and allows a new check after failure', async () => {
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  let calls = 0;
  const engine = createRenderEngine(undefined, undefined, async () => {
    calls++;
    if (calls === 1) {
      entered.resolve();
      await release.promise;
    }
    return { status: calls === 2 ? 'unavailable' : 'verified' };
  });
  const controller = new AbortController();
  const checking = engine.probeSystemMp4(controller.signal);
  await entered.promise;
  controller.abort();
  release.resolve();
  await assert.rejects(checking, { name: 'AbortError' });
  await assert.rejects(engine.probeSystemMp4(controller.signal), { name: 'AbortError' });
  const { signal } = new AbortController();
  assert.deepEqual(await engine.probeSystemMp4(signal), { status: 'unavailable' });
  assert.deepEqual(await engine.probeSystemMp4(signal), { status: 'verified' });
  await engine.close();
  assert.equal(calls, 3);
});

test('probes only numeric AVC settings inside the private renderer and closes on refusal', async (t) => {
  const engine = await fixture(
    t,
    `
    const exchange = window.__sniptaleRenderExchange;
    const info=await exchange({op:'open'});
    if (JSON.stringify(Object.keys(info).sort())!==JSON.stringify(['bitrate','op','plan']) ||
        info.op!=='probe-size' || info.plan.targetBytes!==8874171 || info.plan.width!==1920)
        throw Error('wrong input');
    if(info.bitrate===1)await exchange({op:'read',role:'source',offset:0});
    else await exchange({op:'checked-size'});
  `
  );
  const settings = {
    op: 'probe-size',
    plan: {
      profileId: 'webcodecs-avc-aac',
      width: 1920,
      height: 1080,
      durationUs: 30000000,
      fps: { numerator: 30, denominator: 1 },
      presetVersion: 1,
      preset: 'size',
      targetBytes: 8874171,
      videoMode: 'render',
      audioMode: 'copy',
    },
    bitrate: 2190973,
  };
  const signal = new AbortController().signal;
  await assert.rejects(probeSize(engine, { ...settings, ticket: crypto.randomUUID() }, signal));
  await assert.rejects(probeSize(engine, { ...settings, bitrate: 1 }, signal));
  await probeSize(engine, settings, signal);
  await assert.rejects(probeSize(engine, settings, AbortSignal.abort()));
});
