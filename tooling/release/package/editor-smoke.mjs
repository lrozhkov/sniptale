import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { createRequire } from 'node:module';

// Run after build:editor. Use a disposable home so this proof cannot open a user profile.
const cwd = await mkdtemp(join(tmpdir(), 'sniptale-editor-'));
const env = {
  ...process.env,
  HOME: cwd,
  PLAYWRIGHT_BROWSERS_PATH: resolve(process.env.PLAYWRIGHT_BROWSERS_PATH ?? '.playwright-browsers'),
};
const video = join(cwd, 'sample.webm');
const bin = join(cwd, 'node_modules/.bin/sniptale-editor');
const run = (file, args) => execFileSync(file, args, { cwd, encoding: 'utf8' });
let service;
let client;
try {
  run('ffmpeg', [
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    'testsrc2=size=640x360:rate=24:duration=5',
    '-c:v',
    'libvpx-vp9',
    '-speed',
    '8',
    video,
  ]);
  const name = run('npm', ['pack', resolve('.tmp/editor-package'), '--silent']).trim();
  run('npm', ['install', '--no-audit', '--no-fund', join(cwd, name)]);
  const require = createRequire(join(cwd, 'package.json'));
  const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
  service = spawn(bin, ['serve', video, '--headless'], {
    cwd,
    env,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const lines = createInterface({ input: service.stdout });
  const [ready] = await Promise.race([
    once(lines, 'line'),
    once(service, 'exit').then(() => {
      throw new Error('startup-failed');
    }),
  ]);
  assert.ok(JSON.parse(ready).ready);
  client = new Client({ name: 'gallery-proof', version: '1' });
  await client.connect(new StdioClientTransport({ command: bin, args: ['mcp'], cwd, env }));
  const tools = await client.listTools();
  assert.deepEqual(tools.tools, JSON.parse(run(bin, ['tools'])).tools);
  async function call(name, args = {}) {
    const reply = await client.callTool({ name, arguments: args });
    assert.ok(!reply.isError, JSON.stringify(reply.content));
    return reply.structuredContent;
  }
  const initial = await call('project.inspect');
  const args = {
    version: initial.version,
    requestId: crypto.randomUUID(),
    timeDomain: 'result',
    start: 1,
    end: 3,
    text: 'Test',
  };
  const created = await call('text.create', args);
  assert.deepEqual(await call('text.create', args), created);
  const project = await call('project.inspect');
  assert.equal(project.text.length, 1);
  assert.equal(project.text[0].id, created.id);
  assert.equal(project.undo, initial.undo + 1);
  assert.equal(
    (await call('project.save', { version: project.version, requestId: crypto.randomUUID() }))
      .dirty,
    false
  );
  const stale = await client.callTool({
    name: 'text.create',
    arguments: { ...args, requestId: crypto.randomUUID() },
  });
  assert.equal(stale.isError, true);
  const batch = await call('edit.batch', {
    version: project.version,
    requestId: crypto.randomUUID(),
    operations: [
      { type: 'chapter.create', timeDomain: 'result', start: 0, end: 2, text: 'First' },
      { type: 'titles.style', color: '#abcdef' },
      {
        type: 'focus.create',
        timeDomain: 'source',
        start: 1,
        end: 3,
        centerX: 0.5,
        centerY: 0.5,
        scale: 2,
      },
    ],
  });
  assert.equal(batch.results.length, 3);
  const saved = await call('project.save', {
    version: batch.version,
    requestId: crypto.randomUUID(),
  });
  const rendered = await client.callTool({
    name: 'frames.render',
    arguments: { version: saved.version, times: [0.75, 2] },
  });
  const images = rendered.content.filter((block) => block.type === 'image');
  assert.equal(images.length, 2, JSON.stringify(rendered.content[0]).slice(0, 200));
  for (const image of images)
    assert.equal(Buffer.from(image.data, 'base64').toString('ascii', 1, 4), 'PNG');
  const { fps, frames } = rendered.structuredContent;
  assert.ok(Math.abs(frames[0].time - 0.75) <= 1 / fps);
  const undone = await call('history.undo', {
    version: saved.version,
    requestId: crypto.randomUUID(),
  });
  assert.equal((await call('project.inspect')).titles.length, 0);
  await call('history.redo', { version: undone.version, requestId: crypto.randomUUID() });
  const restored = await call('project.inspect');
  assert.equal(restored.titles[0].color, '#abcdef');
  assert.equal(restored.focus.length, 1);
  console.log(
    'Installed editor, MCP catalog, replay, stale requests, batch history, frames and save passed.'
  );
} finally {
  await client?.close();
  if (service && service.exitCode === null && service.signalCode === null) {
    const exited = once(service, 'exit');
    service.kill();
    await exited;
  }
  await rm(cwd, { recursive: true, force: true });
}
