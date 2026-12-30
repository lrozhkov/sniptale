import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { getEventListeners, once } from 'node:events';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runRenderCommand } from './render-command.mjs';
import { startRenderHost } from './render-host.mjs';

const extensionId = 'abcdefghijklmnopabcdefghijklmnop';
const comparison = '01ABCDEF98765432';
const publicOrigin = 'https://render.example.test';
const proxyToken = 'a0b1'.repeat(16);

function terminal() {
  function output() {
    const lines = [];
    const stream = new Writable({
      write(bytes, _encoding, done) {
        lines.push(bytes.toString());
        done();
        setImmediate(() => this.emit('written'));
      },
    });
    return Object.assign(stream, { lines, isTTY: true });
  }
  return {
    stdin: Object.assign(new PassThrough(), {
      isTTY: true,
      isRaw: false,
      setRawMode(value) {
        this.isRaw = value;
      },
    }),
    stdout: output(),
    stderr: output(),
  };
}

function question(controller = new AbortController()) {
  return { extensionId, comparison, expiresAt: Date.now() + 60_000, signal: controller.signal };
}

function clear(io, signal) {
  for (const event of ['data', 'end', 'close', 'error'])
    assert.equal(io.stdin.listenerCount(event), 0, event);
  for (const stream of [io.stdout, io.stderr])
    for (const event of ['error', 'close']) assert.equal(stream.listenerCount(event), 0);
  assert.notEqual(io.stdin.readableFlowing, true);
  assert.equal(io.stdin.isRaw, false);
  assert.equal(getEventListeners(signal, 'abort').length, 0);
}

async function setup(io = terminal()) {
  let confirm;
  const controller = new AbortController();
  const host = await runRenderCommand(
    [],
    ({ confirmPairing }) => {
      confirm = confirmPairing;
      return { close: () => controller.abort() };
    },
    {
      io,
      async startHost({ createRenderService }) {
        const service = await createRenderService({ storage: {}, engine: {} });
        return { port: 41000, close: async () => service.close() };
      },
    }
  );
  return { confirm, host, io, controller };
}

async function temporaryHome(t) {
  const home = await mkdtemp(join(tmpdir(), 'render-command-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  return home;
}

test('routes render-server help and invalid flags before accessing an editor profile', async (t) => {
  const home = await temporaryHome(t);
  const cli = fileURLToPath(new URL('./cli.mjs', import.meta.url));
  const invoke = (...argv) =>
    spawnSync(process.execPath, [cli, ...argv], {
      env: { HOME: home, USERPROFILE: home },
      encoding: 'utf8',
      timeout: 10000,
    });
  const result = invoke('render-server', '--help');
  assert.equal(result.status, 0);
  assert.match(result.stdout, /render-server \[--port N\]/);
  assert.match(result.stdout, /render-server --port N --https-origin https:\/\/host\[:port\]/);
  assert.match(result.stdout, /SNIPTALE_RENDER_PROXY_TOKEN.*64.*lowercase/);
  assert.match(result.stdout, /TLS listener.*overwrite X-Sniptale-Render-Proxy/);
  assert.match(result.stdout, /Host.*canonical/);
  assert.doesNotMatch(result.stdout, /--profile|--background/);
  const missing = invoke('render-server', '--port', '41000', '--https-origin', publicOrigin);
  assert.equal(missing.status, 1);
  assert.equal(missing.stdout, '');
  assert.equal(missing.stderr.trim(), 'render-startup-failed');
  for (const args of [
    ['render-server', '--profile', 'default'],
    ['--profile', 'private-value', 'render-server'],
    ['--token=private-value', 'render-server'],
    ['render-server', '--secret', 'private-value'],
  ]) {
    const denied = invoke(...args);
    assert.equal(denied.status, 1);
    assert.equal(denied.stdout, '');
    assert.equal(denied.stderr.trim(), 'invalid-input');
  }
  assert.deepEqual(await readdir(home), []);
});

test('rejects invalid standalone arguments before opening the host or exposing input', async () => {
  const io = terminal();
  let starts = 0;
  const run = (tokens) =>
    runRenderCommand(tokens, assert.fail, {
      io,
      startHost() {
        starts++;
        assert.fail();
      },
    });
  for (const argv of [
    ['--help', '--port', '41000'],
    ['--help', '--help'],
    ['--port'],
    ['--port', '--port'],
    ['--port=41000'],
    ['--port', '42000', '--port', '42000'],
    ['--https-origin', publicOrigin],
    ['--port', '41000', '--https-origin'],
    ['--https-origin', publicOrigin, '--https-origin', publicOrigin],
    ['--port', '41000', '--https-origin', publicOrigin, '--token', 'private-value'],
    ['--host', '127.0.0.1'],
    ['--background'],
    ['--profile', 'default'],
    ['--browser-storage'],
    ['--managed'],
    ['--headless'],
    ['--file', 'private-value'],
    ['--token', 'private-value'],
    ['private-value'],
    ['-h'],
    ['--'],
  ])
    await assert.rejects(run(argv), { message: 'invalid-input' });
  for (const origin of [
    '',
    'http://render.example.test',
    'https://RENDER.example.test',
    'https://user:private-value@render.example.test',
    publicOrigin + '/',
    publicOrigin + '/private-value',
    publicOrigin + '?private-value',
    publicOrigin + '#private-value',
    publicOrigin + ':443',
    publicOrigin + ':08443',
    publicOrigin + '\n',
  ])
    await assert.rejects(run(['--port', '41000', '--https-origin', origin]), {
      message: 'invalid-input',
    });
  for (const value of [
    '0',
    '1023',
    '65536',
    '01024',
    '+1024',
    ' 1024',
    '1024 ',
    '1e4',
    '1024.0',
    '0x400',
    '１２３４',
    'private-value',
  ]) {
    await assert.rejects(run(['--port', value]), { message: 'invalid-port' });
    await assert.rejects(run(['--https-origin', publicOrigin, '--port', value]), {
      message: 'invalid-port',
    });
  }
  assert.equal(starts, 0);
  assert.deepEqual(io.stdout.lines, []);
  assert.deepEqual(io.stderr.lines, []);
});

test('binds one host and forwards only the confirmed service inputs before reporting readiness', async () => {
  for (const port of [0, 1024, 65535]) {
    const io = terminal();
    const gate = Promise.withResolvers();
    const started = Promise.withResolvers();
    const storage = {};
    const engine = {};
    const bound = { port: port || 49152, close: async () => {} };
    const env = { SNIPTALE_RENDER_PROXY_TOKEN: 'unused' };
    const service = {};
    let starts = 0;
    let factories = 0;
    const pending = runRenderCommand(
      port ? ['--port', String(port)] : [],
      (args) => {
        factories++;
        assert.deepEqual(Object.keys(args).sort(), ['confirmPairing', 'engine', 'storage']);
        assert.equal(args.storage, storage);
        assert.equal(args.engine, engine);
        assert.equal(typeof args.confirmPairing, 'function');
        return service;
      },
      {
        io,
        env,
        async startHost(options) {
          starts++;
          started.resolve();
          assert.deepEqual(env, {});
          assert.ok(!Object.hasOwn(options, 'proxy'));
          assert.equal(port, options.port);
          assert.equal(
            await options.createRenderService({ engine, storage, privateKey: 'secret' }),
            service
          );
          await gate.promise;
          return bound;
        },
      }
    );
    await started.promise;
    assert.deepEqual(io.stdout.lines, []);
    gate.resolve();
    assert.equal(await pending, bound);
    assert.equal(starts, 1);
    assert.equal(factories, 1);
    assert.equal(io.stdout.lines.length, 1);
    assert.deepEqual(JSON.parse(io.stdout.lines[0]), {
      ready: true,
      command: 'render-server',
      host: '127.0.0.1',
      port: bound.port,
      protocol: 'render-jobs-v1',
      pid: process.pid,
    });
    assert.ok(io.stdout.lines[0].endsWith('\n'));
    assert.deepEqual(io.stderr.lines, []);
    assert.equal(io.stdin.listenerCount('data'), 0);
  }
});

test('keeps the token at the host and shows the HTTPS origin at every approval', async () => {
  for (const httpsOrigin of [publicOrigin, publicOrigin + ':8443']) {
    const io = terminal();
    const env = { SNIPTALE_RENDER_PROXY_TOKEN: proxyToken, OTHER: 'kept' };
    const port = ['--port', '41000'];
    const origin = ['--https-origin', httpsOrigin];
    const argv = httpsOrigin === publicOrigin ? [...port, ...origin] : [...origin, ...port];
    let service;
    await runRenderCommand(
      argv,
      (inputs) => {
        service = inputs;
      },
      {
        io,
        env,
        async startHost(options) {
          assert.deepEqual(env, { OTHER: 'kept' });
          assert.deepEqual(options.proxy, { httpsOrigin, token: proxyToken });
          await options.createRenderService({ storage: {}, engine: {}, ...options.proxy });
          return { port: options.port };
        },
      }
    );
    const { confirmPairing, ...inputs } = service;
    assert.deepEqual(inputs, { storage: {}, engine: {}, httpsOrigin });
    assert.deepEqual(JSON.parse(io.stdout.lines.join('')), {
      ready: true,
      command: 'render-server',
      host: '127.0.0.1',
      port: 41000,
      httpsOrigin,
      protocol: 'render-jobs-v1',
      pid: process.pid,
    });
    for (const cancel of [true, false]) {
      const controller = new AbortController();
      const pending = confirmPairing(question(controller));
      await once(io.stderr, 'written');
      const prompt = io.stderr.lines.at(-1);
      assert.ok(prompt.includes(httpsOrigin));
      assert.ok(prompt.includes(extensionId));
      assert.match(prompt, /01AB CDEF 9876 5432/);
      assert.ok(!prompt.includes(proxyToken));
      io.stdin.write('yes\n');
      if (cancel) controller.abort();
      assert.equal(await pending, !cancel);
      clear(io, controller.signal);
    }
  }
});

test('rejects missing or malformed proxy credentials before starting the host', async () => {
  const io = terminal();
  const argv = ['--port', '41000', '--https-origin', publicOrigin];
  let starts = 0;
  for (const token of [
    undefined,
    '',
    42,
    proxyToken.slice(1),
    proxyToken + '0',
    proxyToken.toUpperCase(),
    'g'.repeat(64),
    proxyToken + '\n',
  ]) {
    const env = { SNIPTALE_RENDER_PROXY_TOKEN: token };
    const failed = runRenderCommand(argv, assert.fail, {
      io,
      env,
      startHost() {
        starts++;
        assert.fail();
      },
    });
    await assert.rejects(failed, { message: 'render-startup-failed' });
    assert.deepEqual(env, {});
  }
  assert.equal(starts, 0);
  assert.deepEqual(io.stdout.lines, []);
  assert.deepEqual(io.stderr.lines, []);
});

test('fails before pairing if the host drops, adds or replaces the configured origin', async () => {
  const io = terminal();
  let factories = 0;
  for (const [argv, httpsOrigin] of [
    [[], publicOrigin],
    [['--port', '41000', '--https-origin', publicOrigin], undefined],
    [['--port', '41000', '--https-origin', publicOrigin], publicOrigin + ':8443'],
  ]) {
    const failed = runRenderCommand(
      argv,
      () => {
        factories++;
      },
      {
        io,
        env: { SNIPTALE_RENDER_PROXY_TOKEN: proxyToken },
        startHost: ({ createRenderService }) => createRenderService({ httpsOrigin }),
      }
    );
    await assert.rejects(failed, { message: 'render-startup-failed' });
  }
  assert.equal(factories, 0);
  assert.deepEqual(io.stdout.lines, []);
  assert.deepEqual(io.stderr.lines, []);
});

test('closes the live host and releases the storage lock on readiness failure', async (t) => {
  const home = await temporaryHome(t);
  const io = terminal();
  io.stdout = new Writable({
    write(_data, _encoding, done) {
      done(new Error('private-value'));
    },
  });
  let closes = 0;
  function factory() {
    return {
      handleJobRequest(_req, res) {
        res.end();
      },
      close() {
        closes++;
      },
    };
  }
  const startHost = (options) => startRenderHost({ ...options, home });
  await assert.rejects(runRenderCommand([], factory, { io, startHost }), {
    message: 'render-startup-failed',
  });
  assert.equal(closes, 1);
  assert.deepEqual(io.stderr.lines, []);
  const next = await runRenderCommand([], factory, { io: terminal(), startHost });
  await next.close();
  assert.equal(closes, 2);
  assert.deepEqual(await readdir(home), ['.sniptale-render']);
});

test('limits startup failures to exact public codes with no private cause', async () => {
  const argv = ['--port', '41000', '--https-origin', publicOrigin];
  for (const message of ['render-port-in-use', 'render-storage-in-use', proxyToken]) {
    const io = terminal();
    const failed = runRenderCommand(message === proxyToken ? argv : [], assert.fail, {
      io,
      env: { SNIPTALE_RENDER_PROXY_TOKEN: proxyToken },
      startHost() {
        throw new Error(message, { cause: new Error(proxyToken) });
      },
    });
    await assert.rejects(failed, (error) => {
      assert.equal(error.message, message === proxyToken ? 'render-startup-failed' : message);
      assert.equal(error.cause, undefined);
      return true;
    });
    assert.deepEqual(io.stdout.lines, []);
    assert.deepEqual(io.stderr.lines, []);
  }
});

test('confirms one public comparison and accepts only a complete explicit yes', async () => {
  const { confirm, io } = await setup();
  const questionA = question();
  const pending = confirm(questionA);
  await once(io.stderr, 'written');
  assert.equal(io.stderr.lines.length, 1);
  assert.ok(io.stderr.lines[0].includes(extensionId));
  assert.match(io.stderr.lines[0], /01AB CDEF 9876 5432/);
  assert.match(io.stderr.lines[0], /\byes\b/);
  assert.ok(!io.stdout.lines.join('').includes(extensionId));
  assert.equal(await confirm(question()), false);
  assert.equal(io.stderr.lines.length, 1);
  io.stdin.write('ye');
  io.stdin.write('s\r\n');
  assert.equal(await pending, true);
  clear(io, questionA.signal);

  for (const reply of [
    '\n',
    'no\n',
    'YES\n',
    ' yes\n',
    'yes \n',
    'yes\nyes\n',
    'private-value\n',
    'yes\n',
  ]) {
    const next = question();
    const result = confirm(next);
    await once(io.stderr, 'written');
    io.stdin.write(reply);
    assert.equal(await result, reply === 'yes\n');
    clear(io, next.signal);
  }
  assert.ok(!io.stderr.lines.join('').includes('private-value'));
});

test('allows startup without a TTY but refuses pairing on either redirected stream', async () => {
  for (const stream of ['stdin', 'stderr']) {
    const io = terminal();
    io[stream].isTTY = false;
    const { confirm } = await setup(io);
    const q = question();
    assert.equal(await confirm(q), false);
    assert.equal(JSON.parse(io.stdout.lines[0]).ready, true);
    assert.deepEqual(io.stderr.lines, []);
    clear(io, q.signal);
  }
});

test('rejects invalid public values and inactive or overlong attempts before displaying a question', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 100000 });
  const { confirm, io } = await setup();
  const q = question();
  for (const fields of [
    { extensionId: 'q'.repeat(32) },
    { extensionId: extensionId + '\n' },
    { extensionId: 3 },
    { comparison: comparison.toLowerCase() },
    { comparison: comparison + '\u001b[0m' },
    { comparison: '1234' },
    { comparison: ['ABCDEF1234567890'] },
    { expiresAt: Date.now() },
    { expiresAt: Date.now() - 1 },
    { expiresAt: Date.now() + 60001 },
    { expiresAt: Date.now() + 0.5 },
    { expiresAt: NaN },
    { signal: undefined },
    { signal: AbortSignal.abort() },
  ])
    assert.equal(await confirm({ ...q, ...fields }), false);
  assert.deepEqual(io.stderr.lines, []);
  clear(io, q.signal);
});

test('refuses an unanswered prompt at its deadline and rechecks the clock after input', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 });
  const { confirm, io } = await setup();
  const q = question();
  const pending = confirm(q);
  await once(io.stderr, 'written');
  t.mock.timers.tick(60000);
  assert.equal(await pending, false);
  clear(io, q.signal);

  const next = question();
  const expired = confirm(next);
  await once(io.stderr, 'written');
  // Move wall time without running the timer. The answer itself must check the deadline.
  t.mock.timers.setTime(next.expiresAt);
  io.stdin.write('yes\n');
  assert.equal(await expired, false);
  clear(io, next.signal);
});

test('rejects an interrupted question, discards late input and releases a pending reader on close', async () => {
  const { confirm, io, controller, host } = await setup();
  const cancelled = new AbortController();
  const first = confirm(question(cancelled));
  await once(io.stderr, 'written');
  cancelled.abort();
  assert.equal(await first, false);
  clear(io, cancelled.signal);

  io.stdin.write('yes\n');
  const stale = question();
  assert.equal(await confirm(stale), false);
  clear(io, stale.signal);
  const retry = question();
  const active = confirm(retry);
  await once(io.stderr, 'written');
  io.stdin.write('yes\n');
  assert.equal(await active, true);
  clear(io, retry.signal);

  const interrupted = confirm(question(controller));
  await once(io.stderr, 'written');
  await host.close();
  assert.equal(await interrupted, false);
  clear(io, controller.signal);
});

test('refuses a partial line still held by the terminal after revocation', async () => {
  const { confirm, io, controller } = await setup();
  const first = confirm(question(controller));
  await once(io.stderr, 'written');
  assert.equal(io.stdin.isRaw, false);
  controller.abort();
  assert.equal(await first, false);
  clear(io, controller.signal);

  // The driver withholds the prefix in line mode. Only raw input exposes it before Enter.
  let pending = 'ye';
  io.stdin.setRawMode = function (value) {
    this.isRaw = value;
    if (value && pending) {
      setImmediate(() => {
        if (!this.isRaw) return;
        this.write(pending);
        pending = '';
      });
    }
  };
  const stale = question();
  const result = confirm(stale);
  const oldPrompt = () => io.stdin.write(pending + 's\n');
  io.stderr.once('written', oldPrompt);
  assert.equal(await result, false);
  io.stderr.off('written', oldPrompt);
  assert.equal(pending, '');
  assert.equal(io.stderr.lines.length, 1);
  clear(io, stale.signal);
  const retry = question();
  const next = confirm(retry);
  await once(io.stderr, 'written');
  io.stdin.write('s\n');
  assert.equal(await next, false);
  clear(io, retry.signal);
});

test('cannot accept a line when the operation is revoked before resolution', async () => {
  const { confirm, io, controller } = await setup();
  const pending = confirm(question(controller));
  await once(io.stderr, 'written');
  io.stdin.write('yes\n');
  controller.abort();
  assert.equal(await pending, false);
  clear(io, controller.signal);
});

test('fails closed on EOF, input error, output error or a closed terminal', async () => {
  for (const interrupt of [
    (io) => io.stdin.end('yes'),
    (io) => io.stdin.destroy(new Error('private-value')),
    (io) => io.stderr.destroy(new Error('private-value')),
    (io) => io.stderr.destroy(),
  ]) {
    const { io, confirm } = await setup();
    const q = question();
    const pending = confirm(q);
    await once(io.stderr, 'written');
    interrupt(io);
    assert.equal(await pending, false);
    clear(io, q.signal);
    assert.ok(!io.stderr.lines.join('').includes('private-value'));
  }
});
