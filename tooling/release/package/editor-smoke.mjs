import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { createRequire } from 'node:module';

// Run after build:editor. Use a disposable home so this proof cannot open a user profile.
const cwd = await mkdtemp(join(tmpdir(), 'sniptale-editor-'));
const env = {
  ...process.env,
  HOME: join(cwd, 'home'.repeat(22)),
  CODEX_HOME: join(cwd, 'codex'),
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
  const rootPackage = JSON.parse(await readFile(resolve('package.json'), 'utf8'));
  const editorPackage = JSON.parse(
    await readFile(resolve('.tmp/editor-package/package.json'), 'utf8')
  );
  assert.equal(
    editorPackage.dependencies['@modelcontextprotocol/sdk'],
    rootPackage.dependencies?.['@modelcontextprotocol/sdk'] ??
      rootPackage.devDependencies?.['@modelcontextprotocol/sdk']
  );
  const name = run('npm', ['pack', resolve('.tmp/editor-package'), '--silent']).trim();
  run('npm', ['install', '--no-audit', '--no-fund', join(cwd, name)]);
  const require = createRequire(join(cwd, 'package.json'));
  const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
  const background = (...args) =>
    JSON.parse(
      execFileSync(bin, [...args, '--profile', 'background'], {
        cwd,
        env,
        encoding: 'utf8',
        timeout: 30000,
        stdio: 'pipe',
      })
    );
  const port = String(42000 + (process.pid % 12000));
  const launchArgs = ['serve', '--background', '--no-open', '--port', port];
  const launch = () => background(...launchArgs);
  assert.equal(background('doctor').server, false);
  await assert.rejects(readdir(join(env.HOME, '.sniptale-editor', 'background')), {
    code: 'ENOENT',
  });
  const started = launch();
  assert.equal(started.ready, true);
  assert.ok(Number.isSafeInteger(started.pid) && started.pid > 1);
  try {
    assert.equal(background('doctor').server, true);
    assert.throws(launch, /profile-in-use/);
    assert.equal(background('doctor').server, true);
  } finally {
    const command = run('/bin/ps', ['-ww', '-p', String(started.pid), '-o', 'command=']);
    assert.ok(command.trim().endsWith([bin, ...launchArgs, '--profile', 'background'].join(' ')));
    process.kill(started.pid);
  }
  const skill = join(env.CODEX_HOME, 'skills', 'sniptale-editor');
  const install = () =>
    execFileSync(bin, ['skill', 'install'], { cwd, env, encoding: 'utf8', stdio: 'pipe' }).trim();
  assert.equal(install(), skill);
  const helper = join(skill, 'scripts', 'editor.mjs');
  const catalog = JSON.parse(run(bin, ['tools'])).tools;
  assert.deepEqual(
    JSON.parse(run(process.execPath, [helper, 'tools'])).result,
    catalog.map((tool) => tool.name)
  );
  const offline = (...args) =>
    execFileSync(bin, args, { cwd, env, encoding: 'utf8', stdio: 'pipe' });
  assert.throws(() => offline('serve', '--managed', '--port', '51847'), /omit --port/);
  for (const mode of ['--managed', '--browser-storage'])
    assert.throws(() => offline('serve', '--editor-only', mode), /invalid-input/);
  assert.throws(() => offline('doctor', '--editor-only'), /invalid-input/);
  assert.throws(() => offline('fields', 'zoom.unknown'), /available: .*regions/);
  assert.throws(() => offline('fields', 'clips'), /unknown-field:clips available: .*sequence/);
  assert.deepEqual(
    JSON.parse(offline('fields', 'focus')),
    JSON.parse(offline('fields', 'zoom.regions'))
  );
  for (const args of [
    ['tools', 'title.create'],
    ['fields', 'annotationEffects.textClips.entrance'],
  ]) {
    const compact = offline(...args, '--compact');
    assert.ok(compact.length < offline(...args).length);
    assert.ok(JSON.parse(compact));
  }
  const transitions = JSON.parse(run(bin, ['fields', 'annotationEffects.textClips.entrance']));
  assert(transitions[0].fields.preset.values.includes('slide'));
  assert(JSON.parse(run(bin, ['fields', 'zoom.regions']))[0].fields.border);
  assert.match(run(bin, ['guide', 'style']), /camera plan/);
  const instructions = await readFile(join(skill, 'SKILL.md'), 'utf8');
  for (const tool of catalog) assert.ok(instructions.includes(tool.name));
  assert.match(await readFile(join(skill, 'agents', 'openai.yaml'), 'utf8'), /sniptale-editor/);
  await writeFile(join(skill, 'SKILL.md'), 'user content');
  assert.throws(install, /already exists/);
  assert.equal(await readFile(join(skill, 'SKILL.md'), 'utf8'), 'user content');

  async function stop() {
    await client?.close();
    if (service && service.exitCode === null && service.signalCode === null) {
      const exited = once(service, 'exit');
      service.kill();
      await exited;
    }
  }
  async function start(...args) {
    const mode = args.includes('--no-open') ? [] : ['--headless'];
    service = spawn(bin, ['serve', ...args, ...mode], {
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
    await client.connect(
      new StdioClientTransport({
        command: bin,
        args: ['mcp', '--audio', take],
        cwd,
        env,
      })
    );
  }
  const take = join(cwd, 'take.wav');
  run('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'anullsrc', '-t', '0.1', take]);
  const picture = join(cwd, 'test image.png');
  run('ffmpeg', ['-loglevel', 'error', '-i', video, '-frames:v', '1', picture]);
  // Keep the normal editor port available to a running user session. Restarts reuse this origin.
  await start(video, '--port', String(54000 + (process.pid % 6000)));
  const tools = await client.listTools();
  const expected = JSON.parse(run(bin, ['tools'])).tools;
  const frame = expected.find((t) => t.name === 'frames.render').outputSchema.properties.frames
    .items;
  assert.ok(frame.properties.png);
  delete frame.properties.png;
  frame.required = frame.required.filter((name) => name !== 'png');
  assert.deepEqual(tools.tools, expected);
  async function call(name, args = {}) {
    const reply = await client.callTool({ name, arguments: args });
    assert.ok(!reply.isError, JSON.stringify(reply.content));
    return reply.structuredContent;
  }
  const catalogIndex = JSON.parse(run(bin, ['tools', 'index']));
  assert.deepEqual(
    JSON.parse((await client.readResource({ uri: 'sniptale://tools/index' })).contents[0].text),
    catalogIndex
  );
  assert.ok(
    catalogIndex.find((item) => item.name === 'edit.batch').actions.includes('track.patch')
  );
  const detail = JSON.parse(run(bin, ['tools', 'timeline.edit', 'animation']));
  assert.equal(detail.dryRun, false);
  assert.deepEqual(
    JSON.parse(
      (await client.readResource({ uri: 'sniptale://tools/timeline.edit/animation' })).contents[0]
        .text
    ),
    detail
  );
  const initial = await call('project.inspect');
  const cli = (...args) => JSON.parse(execFileSync(bin, args, { cwd, env, encoding: 'utf8' }));
  assert.equal(cli('inspect').version, initial.version);
  assert.deepEqual(cli('tools', 'title.create'), cli('tools', 'edit.batch', 'title.create'));
  // Check routes against the installed package, including fields from the generated document model.
  const topics = catalogIndex.find((item) => item.name === 'tracks.read').topics;
  const roots = new Set(Object.keys(cli('fields', '--compact')[0].fields));
  for (const topic of Object.keys(topics)) {
    const route = cli('tools', topic, '--compact');
    assert.deepEqual(
      JSON.parse((await call('editor.guide', { action: topic })).guide),
      route,
      topic
    );
    for (const field of Object.values(route.fields).flat()) {
      const result = await call('editor.guide', { field });
      assert.ok(JSON.parse(result.guide).length, topic + ' missing field ' + field);
      roots.delete(field.split('.')[0]);
    }
    if (!route.example) continue;
    const plan = { ...route.example, version: initial.version };
    const check = cli('check', JSON.stringify(plan));
    if (topic === 'webcam') {
      assert.equal(check.issues?.[0]?.code, 'missing-field');
    } else {
      assert.ok(!check.issues?.length, topic + ' ' + JSON.stringify(check.issues));
    }
    assert.equal(check.version, initial.version);
  }
  assert.deepEqual([...roots], [], 'Missing track routes: ' + [...roots].join(', '));
  assert.deepEqual(cli('tools', 'sequence'), cli('tools', 'timing'));
  assert.deepEqual(cli('tools', 'clips'), cli('tools', 'timing'));
  assert.deepEqual(cli('tools', 'split', 'screen'), cli('tools', 'webcam'));
  assert.deepEqual(
    cli('tools', 'tap'),
    JSON.parse((await call('editor.guide', { action: 'key' })).guide)
  );
  const speeds = cli('tools', 'speed');
  assert.equal(speeds.length, 2);
  const tracksModel = JSON.parse(
    await readFile(join(cwd, 'node_modules/@sniptale/editor/tracks.json'), 'utf8')
  );
  const speedRates = tracksModel.commands?.speed?.rates;
  assert.ok(
    Array.isArray(speedRates) &&
      speedRates.length > 0 &&
      speedRates.every((value) => typeof value === 'number' && Number.isFinite(value) && value > 0)
  );
  for (const item of speeds) assert.deepEqual(item.schema.properties.rate.enum, speedRates);
  const editRate = cli('fields', 'edits.rate')[0];
  assert.equal(editRate.type, 'number');
  assert.equal(editRate.values, undefined);
  const clipRate = cli('fields', 'sequence.tracks.clips.rate')[0];
  assert.equal(clipRate.type, 'number');
  assert.equal(clipRate.values, undefined);
  const check = {
    type: 'edit.batch',
    version: initial.version,
    dryRun: false,
    operations: [
      { type: 'title.create', start: 0, end: 1, timeDomain: 'result', text: 'Preview only' },
    ],
  };
  assert.equal(cli('check', JSON.stringify(check)).applied, false);
  assert.equal(cli('inspect').version, initial.version);
  const overview = cli(
    'frames',
    '--sample',
    '9',
    '--from',
    '1',
    '--to',
    '4',
    '--sheet',
    '--out',
    cwd
  );
  assert.equal(overview.frames.length, 2);
  const original = cli('frames', '--source', '--sample', '3', '--sheet', '--out', cwd);
  assert.equal(original.frames[0].mapping.length, 3);
  assert.ok(original.sourceId);
  assert.equal(original.timeDomain, 'source');
  const times = overview.frames.flatMap((frame) => frame.times);
  assert.equal(times.length, 9);
  assert.ok(times[0] >= 1 && times.at(-1) < 4);
  assert.throws(() => offline('frames', '--sample', '513', '--out', cwd), /expected-sample-count/);
  assert.equal(cli('tracks', 'audio.original').value.volume, 1);
  assert.deepEqual(cli('tracks', 'focus').value, cli('tracks', 'zoom.regions').value);
  const names = cli('tracks', 'transitions').value;
  assert(names.length);
  assert.equal(cli('tracks', 'transitions', names[0]).value.selection.name, names[0]);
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
  const style = await readFile(join(skill, 'references/editing-style.md'), 'utf8');
  const examples = Array.from(style.matchAll(/```json\n([\s\S]+?)```/g), (match) =>
    JSON.parse(match[1])
  );
  const example = examples.find(
    (item) => item[0]?.type === 'background.style' && item[1]?.type === 'track.patch'
  );
  assert.ok(example, 'Missing background and shadow example');
  const styled = await call('edit.batch', {
    version: (await call('project.inspect')).version,
    requestId: crypto.randomUUID(),
    operations: example,
    dryRun: true,
  });
  assert.equal(styled.results.length, example.length);
  assert.equal(styled.issues, undefined);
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
  assert.equal(cli('inspect', '--rhythm').emphasisSeconds, 3);
  const objectList = cli('tracks', 'objects').value;
  const title = objectList.find((item) => item.path[1] === 'textClips');
  assert.equal(cli('tracks', 'objects', title.id).value.value.text, 'First');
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
  assert.equal(Object.hasOwn(frames[0], 'png'), false);
  assert.equal(JSON.stringify(rendered.structuredContent).includes(images[0].data), false);
  assert.deepEqual(JSON.parse(rendered.content[0].text), rendered.structuredContent);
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
  await call('project.save', { version: restored.version, requestId: crypto.randomUUID() });
  const invoke = async (type, data) =>
    call(type, {
      version: (await call('project.inspect')).version,
      requestId: crypto.randomUUID(),
      ...data,
    });
  const operations = [
    {
      type: 'highlight.create',
      kind: 'border',
      timeDomain: 'result',
      start: 1,
      end: 3,
      area: { x: 0.1, y: 0.1, width: 0.5, height: 0.5 },
    },
    {
      type: 'track.patch',
      changes: [
        {
          path: ['annotationEffects', 'textClips', 0, 'entrance'],
          action: 'merge',
          value: { preset: 'slide' },
        },
        {
          path: ['canvas'],
          action: 'set',
          value: { width: 640, height: 360, crop: { x: 0, y: 0.1, width: 1, height: 0.9 } },
        },
      ],
    },
  ];
  await invoke('edit.batch', { operations, dryRun: true });
  assert.equal(cli('inspect').focus.length, 1);
  await invoke('edit.batch', { operations });
  assert.equal(cli('tracks', 'annotationEffects.textClips.0.entrance').value.preset, 'slide');
  assert.equal(cli('inspect').focus[1].family, 'border');
  await invoke('tracks.switch', { enabled: { music: false, voiceover: true } });
  const standalone = await invoke('timeline.edit', {
    edit: { kind: 'transition', start: 3, end: 4, effect: { type: 'dissolve' } },
  });
  await invoke('timeline.edit', {
    edit: {
      kind: 'update',
      id: standalone.id,
      changes: [{ action: 'set', path: ['split'], value: 3.3 }],
    },
  });
  assert.equal(cli('tracks', 'edits.0').value.split, 3.3);
  await invoke('timeline.edit', { edit: { kind: 'delete', id: standalone.id } });
  const animations = cli('tracks', 'animations').value;
  assert(animations.length);
  const { packId, documentId, sha256 } = animations[0];
  const definition = cli('tracks', 'animation', packId, documentId).value;
  assert.equal(definition.sha256, sha256);
  await invoke('timeline.edit', {
    edit: { kind: 'animation', packId, documentId, sha256, timeDomain: 'result', start: 2, end: 4 },
  });
  await invoke('project.save', {});
  if (process.env.DISPLAY || process.platform !== 'linux') {
    const saved = cli('inspect');
    execFileSync(bin, ['show'], { cwd, env });
    const reopened = cli('inspect');
    assert.equal(reopened.projectId, saved.projectId);
    assert.notEqual(reopened.version, saved.version);
    assert.deepEqual(reopened.text, saved.text);
    assert.equal(cli('list').projects.length, 1);
  }
  await stop();
  await start(video);
  const second = await call('project.inspect');
  assert.notEqual(second.projectId, initial.projectId);
  const navigate = async (projectId) => {
    const { version } = await call('project.list');
    return call(projectId ? 'project.open' : 'project.close', {
      version,
      requestId: crypto.randomUUID(),
      ...(projectId ? { projectId } : {}),
    });
  };
  await navigate(initial.projectId);
  assert.equal((await call('project.inspect')).text[0].id, created.id);
  const tracks = await call('tracks.read');
  assert.equal(tracks.value.annotationEffects.instances.length, 1);
  assert.equal(tracks.value.canvas.crop.y, 0.1);
  assert.equal(tracks.enabled.music, false);
  assert.equal((await client.callTool({ name: 'text.create', arguments: args })).isError, true);
  await navigate();
  assert.equal((await call('project.list')).active, null);
  await stop();
  // A long POSIX socket path changes the CLI working directory to the profile.
  await writeFile(join(env.HOME, '.sniptale-editor', 'default', 'test image.png'), 'wrong file');
  await start('--media', 'test image.png');
  const library = await call('project.list');
  assert.equal(library.active, null);
  assert.equal(library.projects.length, 2);
  await navigate(second.projectId);
  assert.equal((await call('project.inspect')).text.length, 0);
  await navigate(initial.projectId);
  assert.equal((await call('project.inspect')).titles[0].color, '#abcdef');
  const voice = await call('voice.attach', {
    version: (await call('project.inspect')).version,
    requestId: crypto.randomUUID(),
    takes: [{ textId: created.id, file: 'take.wav' }],
  });
  assert.equal(voice.ids.length, 1);
  await rm(take);
  const imageRequest = {
    version: (await call('project.inspect')).version,
    requestId: crypto.randomUUID(),
    target: 'background',
    file: 'test image.png',
  };
  assert.ok(
    (
      await client.callTool({
        name: 'media.import',
        arguments: { ...imageRequest, file: '../test image.png' },
      })
    ).isError
  );
  const animated = join(cwd, 'animated.png');
  run('ffmpeg', ['-loglevel', 'error', '-i', video, '-frames:v', '2', '-f', 'apng', animated]);
  assert.throws(
    () => offline('media', 'watermark', '--version', imageRequest.version, '--file', animated),
    /static-logo:animated/
  );
  assert.equal((await call('project.inspect')).version, imageRequest.version);
  const attached = await call('media.import', imageRequest);
  assert.deepEqual(await call('media.import', imageRequest), attached);
  assert.equal((await call('project.inspect')).background.assetId, attached.assetId);
  process.env.PLAYWRIGHT_BROWSERS_PATH = env.PLAYWRIGHT_BROWSERS_PATH;
  const viewer = await require('playwright').chromium.launch({ channel: 'chromium' });
  try {
    const address = offline('url').trim();
    const privateUrl = new URL(address);
    const current = await call('project.inspect');
    assert.equal(privateUrl.searchParams.get('mediaId'), current.projectId);
    assert.equal(privateUrl.searchParams.get('mode'), 'edit');
    assert.equal(privateUrl.hash.length, 65);
    const agent = await call('review.attach', {
      version: current.version,
      client: 'other',
      requestId: crypto.randomUUID(),
    });
    const view = async (page) => page.waitForSelector('canvas[data-preview-front=true]');
    const a = await viewer.newPage({ viewport: { width: 1280, height: 560 } });
    const b = await viewer.newPage({ viewport: { width: 1920, height: 900 } });
    const deny = await viewer.newPage();
    privateUrl.hash = '';
    assert.equal((await deny.goto(privateUrl.href)).status(), 200);
    await deny.getByText('sniptale-editor show', { exact: false }).waitFor();
    assert.equal(await deny.locator('canvas,video').count(), 0);
    const wrong = new URL(address);
    wrong.hash = 'f'.repeat(64);
    wrong.searchParams.set('mediaId', second.projectId);
    await deny.goto(wrong.href);
    await deny.getByText('sniptale-editor show', { exact: false }).waitFor();
    assert.equal((await call('project.inspect')).projectId, current.projectId);
    await a.addInitScript(() => {
      globalThis.WebSocket = class extends globalThis.WebSocket {
        constructor(...args) {
          super(...args);
          globalThis.viewerSocket = this;
        }
        send(raw) {
          if (typeof raw === 'string' && raw.includes('qa-private-marker')) {
            globalThis.privateAttempts = (globalThis.privateAttempts ?? 0) + 1;
            return;
          }
          super.send(raw);
        }
      };
    });
    await a.goto(address);
    await view(a);
    await a.evaluate(() => {
      const height = Object.getOwnPropertyDescriptor(globalThis, 'innerHeight');
      Object.defineProperty(globalThis, 'innerHeight', { configurable: true, value: 0 });
      globalThis.dispatchEvent(new Event('resize'));
      Object.defineProperty(globalThis, 'innerHeight', height);
    });
    await a.setViewportSize({ width: 1366, height: 600 });
    await a.waitForFunction(
      () => globalThis.innerWidth === 1366 && globalThis.document.querySelector('video')
    );
    await a.keyboard.down('Backspace');
    const reconnect = a.waitForEvent('websocket');
    await a.evaluate(() => {
      globalThis.history.replaceState(null, '', '?mediaId=stale' + globalThis.location.hash);
      const connection = globalThis.sniptaleConnectedGallery;
      const { generation, version } = connection.current();
      void connection
        .request(generation, version(), {
          kind: 'configure',
          grant: 'sentinel',
          input: {
            action: 'ai',
            settings: true,
            message: { value: 'qa-private-marker' },
          },
        })
        .catch((error) => {
          globalThis.settingsFailure = error.message;
        });
      globalThis.viewerSocket.close();
    });
    await reconnect;
    await a.waitForFunction((id) => {
      const url = new URL(globalThis.location.href);
      return (
        url.searchParams.get('mediaId') === id &&
        Boolean(globalThis.sniptaleConnectedGallery.current())
      );
    }, current.projectId);
    await view(a);
    assert.deepEqual(
      await a.evaluate(() => [globalThis.privateAttempts, globalThis.settingsFailure]),
      [1, 'unknown-result']
    );
    const repeat = await a.evaluate(() => {
      const sent = [];
      const socket = globalThis.viewerSocket;
      const send = socket.send;
      socket.send = (raw) => sent.push(JSON.parse(raw).type);
      try {
        for (const [key, code] of [
          ['Backspace', 'Backspace'],
          ['я', 'KeyZ'],
        ]) {
          const dispatch = (type, repeat) =>
            globalThis.document.dispatchEvent(
              new globalThis.KeyboardEvent(type, { code, key, repeat, cancelable: true })
            );
          dispatch('keydown', true);
          dispatch('keyup', false);
          dispatch('keydown', false);
          dispatch('keydown', true);
          dispatch('keyup', false);
        }
        const paste = (repeat) =>
          globalThis.document.dispatchEvent(
            new globalThis.KeyboardEvent('keydown', {
              code: 'KeyV',
              key: 'v',
              ctrlKey: true,
              repeat,
              cancelable: true,
            })
          );
        return { sent, repeatedPaste: paste(true), freshPaste: paste(false) };
      } finally {
        socket.send = send;
      }
    });
    assert.deepEqual(repeat.sent, []);
    await a.keyboard.up('Backspace');
    await a.reload();
    await view(a);
    await b.goto(address);
    await view(b);
    await a.close();
    await b.close();
    const connectionId = agent.connectionId;
    assert.equal((await call('review.read', { connectionId })).version, current.version);
    await call('review.detach', { connectionId });
    const changed = await call('text.create', {
      ...args,
      version: current.version,
      requestId: crypto.randomUUID(),
      start: 3,
      end: 4,
      text: 'Without a viewer',
    });
    await call('project.save', { requestId: crypto.randomUUID(), version: changed.version });
    await deny.goto('about:blank');
    await deny.goto(address);
    await view(deny);
    assert.ok(
      (await call('project.inspect')).text.some((item) => item.text === 'Without a viewer')
    );
    await navigate();
    await deny.waitForFunction(() => globalThis.location.search === '?managed');
    // Simulate reload before the closing project's URL update reaches this viewer.
    const closed = await call('project.list');
    await deny.evaluate((old) => globalThis.history.replaceState(null, '', old), address);
    await deny.reload();
    await deny.waitForSelector('article');
    assert.equal((await call('project.list')).version, closed.version);
    assert.equal(new URL(deny.url()).search, '?managed');
    await deny.goto('about:blank');
    await deny.goto(address);
    await view(deny);
    assert.equal((await call('project.inspect')).projectId, current.projectId);
  } finally {
    await viewer.close();
  }
  await stop();
  await start(video, '--no-open', '--browser-storage');
  assert.throws(
    () => execFileSync(bin, ['serve', video, '--headless'], { cwd, env, stdio: 'pipe' }),
    /profile-in-use/
  );
  const issue = () => execFileSync(bin, ['url'], { cwd, env, encoding: 'utf8' }).trim();
  const staleLink = issue();
  const link = issue();
  process.env.PLAYWRIGHT_BROWSERS_PATH = env.PLAYWRIGHT_BROWSERS_PATH;
  const browser = await require('playwright').chromium.launch({ channel: 'chromium' });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 560 } });
    const page = await context.newPage();
    const denied = await context.newPage();
    await denied.goto(staleLink);
    await denied.getByText('sniptale-editor show', { exact: false }).waitFor();
    await denied.waitForFunction(
      async () => !(await globalThis.navigator.locks.query()).held.length
    );
    await page.goto(link);
    await page.waitForFunction(() => !!globalThis.sniptaleGalleryCommand);
    assert.equal(new URL(page.url()).hash, '');
    assert.equal(await page.evaluate(() => globalThis.localStorage.getItem('sniptale.pair')), null);
    const deadline = Date.now() + 30000;
    let info;
    do {
      const result = await client.callTool({ name: 'project.inspect', arguments: {} });
      if (!result.isError) info = result.structuredContent;
      else await new Promise((resolve) => setTimeout(resolve, 100));
    } while (!info && Date.now() < deadline);
    assert.ok(info?.projectId);
    await page.evaluate(async () => {
      const audio = new globalThis.AudioContext();
      try {
        await audio.audioWorklet.addModule('/audio-effects/worklet.mjs');
      } finally {
        await audio.close();
      }
    });
    const asset = cli('media', 'watermark', '--version', info.version, '--file', picture);
    info = await call('project.inspect');
    assert.equal(info.watermark.image.assetId, asset.assetId);
    await call('text.create', { ...args, version: info.version, requestId: crypto.randomUUID() });
    const visible = await page.evaluate(() =>
      globalThis.sniptaleGalleryCommand({ type: 'project.inspect' })
    );
    assert.equal(visible.text[0].text, args.text);
    await call('project.save', { version: visible.version, requestId: crypto.randomUUID() });
    const savedVersion = (await call('project.inspect')).version;
    const next = await context.newPage();
    await next.goto(staleLink);
    await next.getByText('sniptale-editor show', { exact: false }).waitFor({ timeout: 5000 });
    assert.equal((await call('project.inspect')).version, savedVersion);
    await next.goto('about:blank');
    await next.goto(issue());
    await next.waitForFunction(() => !!globalThis.sniptaleGalleryCommand);
    await page.waitForFunction(() => globalThis.sniptaleResourceSignal.aborted);
    const transferred = await next.evaluate(() =>
      globalThis.sniptaleGalleryCommand({ type: 'project.inspect' })
    );
    assert.equal(transferred.projectId, info.projectId);
    assert.notEqual(transferred.version, visible.version);
    assert.equal(transferred.text[0].text, args.text);
    assert.equal(transferred.watermark.image.assetId, asset.assetId);
    await next.reload();
    await next.waitForFunction(() => !!globalThis.sniptaleLibraryCommand);
    const list = await next.evaluate(() =>
      globalThis.sniptaleLibraryCommand({ type: 'project.list' })
    );
    assert.equal(list.active, null);
    await stop();
    await next.waitForFunction(() => globalThis.sniptaleResourceSignal.aborted);
    assert.equal(await next.evaluate(() => globalThis.sniptaleResourceToken), null);
    assert.deepEqual(
      list.projects.map((project) => project.id),
      [info.projectId]
    );
  } finally {
    await browser.close();
  }
  await start();
  assert.deepEqual((await call('project.list')).projects, library.projects);
  const fresh = cli('new', video);
  assert.equal(fresh.width, 640);
  assert.equal(fresh.projectId, (await call('project.inspect')).projectId);
  const mixed = {
    version: fresh.version,
    timeline: [
      { kind: 'cut', start: 1, end: 2 },
      { kind: 'freeze', at: 3, duration: 1 },
    ],
    operations: [{ type: 'title.create', start: 2, end: 3, timeDomain: 'result', text: 'Proof' }],
  };
  const proposal = await call('edit.batch', {
    ...mixed,
    requestId: crypto.randomUUID(),
    dryRun: true,
  });
  assert.equal(proposal.rhythm.holdSeconds, 1);
  assert.equal((await call('project.inspect')).version, fresh.version);
  // Check source mapping without an overlay. A title over the hold protects that source frame.
  const timing = await call('edit.batch', {
    ...mixed,
    operations: [],
    requestId: crypto.randomUUID(),
  });
  const mapping = cli('frames', '--source', '1.5,3', '--sheet', '--out', cwd).frames[0].mapping;
  assert.deepEqual(mapping[0].resultSlices, []);
  assert.ok(mapping[1].resultSlices.some((range) => range.end - range.start === 1));
  const reset = await call('history.undo', {
    version: timing.version,
    requestId: crypto.randomUUID(),
  });
  const applied = await call('edit.batch', {
    ...mixed,
    version: reset.version,
    requestId: crypto.randomUUID(),
  });
  assert.throws(
    () => offline('frames', '--source', '1.5,3', '--sheet', '--out', cwd),
    /protected-source:overlay:ms:3000/
  );
  const savedBatch = await call('project.save', {
    version: applied.version,
    requestId: crypto.randomUUID(),
  });
  assert.equal(savedBatch.dirty, false);
  let exported = await call('export.start', {
    version: savedBatch.version,
    requestId: crypto.randomUUID(),
    format: 'video',
    verify: true,
  });
  for (let poll = 0; exported.state === 'running' && poll < 300; poll++) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    exported = await call('export.status', { jobId: exported.jobId });
  }
  assert.equal(exported.state, 'ready', JSON.stringify(exported));
  assert.equal(exported.verification.samples.length, 3);
  assert.ok(exported.verification.duration > 0);
  assert.equal(typeof exported.verification.audio, 'boolean');
  const another = cli('new', video);
  assert.notEqual(fresh.projectId, another.projectId);
  await client.close();
  client = new Client({ name: 'gallery-grant', version: '1' });
  await client.connect(
    new StdioClientTransport({ command: bin, args: ['mcp', '--video', video], cwd, env })
  );
  const granted = await call('project.new', { version: another.version });
  assert.notEqual(granted.projectId, another.projectId);
  assert.equal(
    (await client.callTool({ name: 'project.new', arguments: { version: another.version } }))
      .isError,
    true
  );
  assert.equal((await call('project.inspect')).projectId, granted.projectId);
  const lottie = examples.find((item) => item.v && Array.isArray(item.layers));
  assert.ok(lottie, 'Missing Lottie example');
  const json = JSON.stringify(lottie);
  const marker = { kind: 'lottie', timeDomain: 'result', start: 1, end: 3, attachment: 'content' };
  const annotation = { version: granted.version, requestId: crypto.randomUUID() };
  const invalid = await client.callTool({
    name: 'timeline.edit',
    arguments: { ...annotation, edit: { ...marker, json: '{}' } },
  });
  assert.equal(invalid.isError, true);
  assert.match(invalid.content[0].text, /^lottie:/);
  const capture = async () =>
    (
      await client.callTool({
        name: 'frames.render',
        arguments: {
          version: (await call('project.inspect')).version,
          times: [2],
        },
      })
    ).content.find((block) => block.type === 'image').data;
  const before = await capture();
  const inserted = await call('timeline.edit', {
    ...annotation,
    requestId: crypto.randomUUID(),
    edit: { ...marker, json },
  });
  const instances = () => call('tracks.read', { path: ['annotationEffects', 'instances'] });
  assert.equal((await instances()).value[0].id, inserted.id);
  assert.ok((await capture()) !== before, 'Lottie must change visible pixels');
  const removed = await call('history.undo', {
    version: inserted.version,
    requestId: crypto.randomUUID(),
  });
  assert.ok((await capture()) === before, 'Undo restores the original frame');
  await writeFile(join(cwd, 'marker.json'), json);
  const appliedMarker = cli(
    'call',
    JSON.stringify({
      type: 'timeline.edit',
      requestId: crypto.randomUUID(),
      version: removed.version,
      edit: marker,
    }),
    '--lottie',
    join(cwd, 'marker.json')
  );
  await call('project.save', { version: appliedMarker.version, requestId: crypto.randomUUID() });
  await stop();
  await start('--project', granted.projectId);
  assert.equal((await instances()).value[0].id, appliedMarker.id);
  assert.ok((await capture()) !== before);
  await stop();
  await start('--project', fresh.projectId);
  const retained = await call('project.inspect');
  assert.equal(retained.titles[0].text, 'Proof');
  assert.equal(retained.edits.length, 2);
  await call('history.undo', { version: retained.version, requestId: crypto.randomUUID() });
  const unedited = await call('project.inspect');
  assert.equal(unedited.edits.length, 0);
  assert.equal(unedited.titles.length, 0);
  const sound = join(cwd, 'sound.webm');
  run('ffmpeg', [
    '-loglevel',
    'error',
    '-i',
    video,
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=450:duration=5',
    '-c:v',
    'copy',
    '-c:a',
    'libopus',
    sound,
  ]);
  await stop();
  await start(sound);
  const demo = await call('project.inspect');
  const proof = await require('playwright').chromium.launch({ channel: 'chromium' });
  try {
    const tab = await proof.newPage({ viewport: { width: 1280, height: 560 } });
    const forbidden = [];
    tab.on('websocket', (socket) => {
      socket.on('framereceived', ({ payload }) => {
        if (typeof payload !== 'string' || 'pcm' in JSON.parse(payload))
          forbidden.push('remote playback');
      });
      socket.on('framesent', ({ payload }) => {
        if (!['join', 'read', 'editing', 'edit'].includes(JSON.parse(payload).type))
          forbidden.push('remote input');
      });
    });
    const capture = () => {
      globalThis.taps = [];
      const original = globalThis.AudioNode.prototype.connect;
      globalThis.AudioNode.prototype.connect = function (destination, ...args) {
        if (destination === this.context.destination && !this.context.startRendering) {
          const analyser = this.context.createAnalyser();
          original.call(this, analyser);
          globalThis.taps.push(analyser);
        }
        return original.call(this, destination, ...args);
      };
    };
    const readPlayback = () => {
      globalThis.readPlayback = () => {
        const toggle = globalThis.document.querySelector(
          '[data-ui="gallery.videoReview.toolbar"] [data-play-toggle]'
        );
        const plane = globalThis.document.querySelector(
          '[data-ui="gallery.videoReview.timePlane"]'
        );
        const head = plane?.querySelector('[data-ui="gallery.videoReview.playhead"]');
        if (!toggle || !plane || !head) return null;
        const duration = Number(plane.getAttribute('aria-valuemax'));
        const valueNow = Number(plane.getAttribute('aria-valuenow'));
        const gutter =
          Number.parseFloat(plane.style.getPropertyValue('--review-track-gutter')) || 0;
        const planeRect = plane.getBoundingClientRect();
        const headRect = head.getBoundingClientRect();
        const span = planeRect.width - gutter;
        if (!(duration > 0) || !(span > 0) || !Number.isFinite(valueNow)) return null;
        const playhead =
          ((headRect.left + headRect.width / 2 - planeRect.left - gutter) / span) * duration;
        return {
          playing: toggle.getAttribute('data-playing') === 'true',
          playhead,
          valueNow,
          duration,
        };
      };
    };
    const address = offline('url').trim();
    const other = await proof.newPage({ viewport: { width: 1920, height: 900 } });
    for (const page of [other, tab]) {
      await page.addInitScript(capture);
      await page.addInitScript(readPlayback);
      await page.goto(address);
      await page.waitForSelector('canvas[data-preview-front=true]');
    }
    const audible = () =>
      globalThis.taps.some((tap) => {
        const samples = new Float32Array(tap.fftSize);
        tap.getFloatTimeDomainData(samples);
        return samples.some((value) => Math.abs(value) > 0.001);
      });
    await tab.locator('[data-ui="gallery.videoReview.toolbar"] [data-play-toggle]').click();
    await tab.waitForFunction(audible);
    await tab.waitForFunction(() => {
      const state = globalThis.readPlayback();
      return Boolean(state?.playing && state.playhead > 0.3 && state.playhead < state.duration);
    });
    assert.equal(await other.evaluate(audible), false);
    const otherState = await other.evaluate(() => globalThis.readPlayback());
    assert.equal(otherState?.playing, false);
    assert.equal(otherState?.valueNow, 0);
    assert.ok(Math.abs(otherState.playhead) <= 0.05, JSON.stringify(otherState));
    assert.deepEqual(forbidden, []);
    await other.close();
    await tab.keyboard.press('Space');
    await tab.waitForFunction(() => globalThis.readPlayback()?.playing === false);
    const paused = await tab.evaluate(() => globalThis.readPlayback());
    assert.ok(paused.playhead > 0.3 && paused.playhead < paused.duration, JSON.stringify(paused));
    assert.ok(paused.valueNow > 0.3 && paused.valueNow < paused.duration, JSON.stringify(paused));
    assert.ok(Math.abs(paused.playhead - paused.valueNow) <= 0.05, JSON.stringify(paused));
    await tab.waitForTimeout(300);
    const afterPause = await tab.evaluate(() => globalThis.readPlayback());
    assert.equal(afterPause?.playing, false);
    assert.equal(await tab.evaluate(audible), false);
    assert.ok(
      Math.abs(afterPause.playhead - paused.playhead) <= 0.02,
      JSON.stringify({ paused, afterPause })
    );
    assert.ok(
      Math.abs(afterPause.valueNow - paused.valueNow) <= 0.02,
      JSON.stringify({ paused, afterPause })
    );
    assert.deepEqual(forbidden, []);
    await tab.close();
    assert.equal((await call('project.inspect')).projectId, demo.projectId);
  } finally {
    await proof.close();
  }
  await stop();
  await start('--editor-only', '--no-open');
  const editor = await require('playwright').chromium.launch({ channel: 'chromium' });
  try {
    const page = await editor.newPage({ viewport: { width: 1280, height: 560 } });
    const address = offline('url').trim();
    assert.ok(new URL(address).searchParams.has('editor-only'));
    await page.addInitScript(() => {
      globalThis.WebSocket = class extends globalThis.WebSocket {
        constructor(...args) {
          super(...args);
          globalThis.viewerSocket = this;
        }
      };
    });
    await page.goto(address);
    const startPage = page.locator('[data-ui="editor.start"]');
    const card = startPage.locator('[data-ui="editor.start.project"]:enabled').first();
    const canvas = page.locator('canvas[data-preview-front=true]').first();
    const assertEditor = async () => {
      assert.ok(new URL(page.url()).searchParams.has('editor-only'));
      assert.equal(await page.locator('[data-ui="gallery.page.root"]').count(), 0);
    };
    await card.waitFor();
    await assertEditor();
    assert.equal((await call('project.list')).active, null);
    await startPage.locator('[data-ui="gallery.videoReview.editorSettings"]').click();
    await page.locator('iframe[data-editor-settings]').waitFor();
    await page.reload();
    await card.waitFor();
    const reconnect = page.waitForEvent('websocket');
    await page.evaluate(() => {
      globalThis.history.replaceState(null, '', '?managed' + globalThis.location.hash);
      globalThis.viewerSocket.close();
    });
    await reconnect;
    await page.waitForFunction(() =>
      new URL(globalThis.location.href).searchParams.has('editor-only')
    );
    await card.click();
    await canvas.waitFor();
    const opened = await call('project.inspect');
    assert.equal(new URL(page.url()).searchParams.get('mediaId'), opened.projectId);
    await page.reload();
    await canvas.waitFor();
    await assertEditor();
    assert.equal((await call('project.inspect')).projectId, opened.projectId);
    await navigate();
    await card.waitFor();
    await assertEditor();
    await startPage.locator('[data-ui="editor.start.actions"] button').first().click();
    await page.locator('[data-ui="video.start.picker"] input[type=file]').setInputFiles({
      name: 'new-source.webm',
      mimeType: 'video/webm',
      buffer: await readFile(video),
    });
    await canvas.waitFor();
    assert.notEqual((await call('project.inspect')).projectId, opened.projectId);
    await assertEditor();
    await navigate();
    await card.waitFor();
    await page.reload();
    await card.waitFor();
    await startPage.locator('[data-ui="editor.start.actions"] button').first().click();
    const picker = page.locator('[data-ui="video.start.picker"]');
    await picker.locator('button[title="new-source.webm"]').click();
    await picker.locator('button').filter({ hasText: 'new-source.webm' }).first().click();
    await canvas.waitFor();
    await navigate();
    await card.waitFor();
    await navigate(demo.projectId);
    await canvas.waitFor();
    await assertEditor();
    assert.equal((await call('project.inspect')).projectId, demo.projectId);
  } finally {
    await editor.close();
  }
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
