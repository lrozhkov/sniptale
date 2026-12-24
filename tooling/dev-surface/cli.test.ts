import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { ChildProcess, spawn } from 'node:child_process';
import { afterEach, expect, it, vi } from 'vitest';
import {
  compatibleSurfaceServer,
  inspectSurfaceServer,
  parseSurfaceArguments,
  runSurfaceCli,
} from './cli.mjs';
import { SURFACE_PROFILES, getSurfaceProfile, surfaceUrl } from './profiles.mjs';

vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  spawn: vi.fn(),
}));

const roots: string[] = [];
function fixtureRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dev-surface-cli-'));
  roots.push(root);
  fs.mkdirSync(path.join(root, '.tmp/dev-surface'), { recursive: true });
  return root;
}
function saveState(root: string, state: { port: number } & Record<string, unknown>) {
  fs.writeFileSync(
    path.join(root, '.tmp/dev-surface', `server-${state.port}.json`),
    JSON.stringify(state)
  );
}
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

it('admits every closed profile and encodes page identity without changing its production route', () => {
  expect(Object.keys(SURFACE_PROFILES)).toHaveLength(10);
  expect(() => getSurfaceProfile('audio-preview')).toThrow('Unknown surface');
  for (const profile of Object.keys(SURFACE_PROFILES)) {
    expect(parseSurfaceArguments([profile]).profile).toBe(profile);
    const url = new URL(surfaceUrl('http://127.0.0.1:4188', { profile, id: 'a?b&c' }));
    expect(url.pathname).toBe(getSurfaceProfile(profile).route);
    expect(url.searchParams.get('id')).toBe('a?b&c');
    expect(url.searchParams.get('profile')).toBe(profile);
  }
});

it.each([
  ['unknown'],
  ['library', '--time', '3'],
  ['popup', '--tool', 'Select'],
  ['settings', '--inspector', 'Background'],
  ['image-editor', '--viewport', '1280x720'],
  ['library', '--port', '0'],
  ['library', '--mode', 'release'],
  ['library', '--fixture'],
  ['library', '--locale', 'xx'],
  ['library', '--theme', 'system'],
  ['library', '--port', '4188', '--port', '4189'],
  ['status', '--fixture', 'x.zip'],
  ['status', '--seed-archive', 'x.zip'],
  ['gallery-editor', '--seed-archive'],
  ['gallery-editor', '--seed-archive', 'x.zip'],
  ['gallery-editor', '--mode', 'built', '--fixture', 'a.zip', '--seed-archive', 'b.zip'],
])('refuses unsupported arguments before process or browser work: %j', (...args) => {
  expect(() => parseSurfaceArguments(args)).toThrow();
});

it('compares build and archive identity while permitting explicit page selection on one server', () => {
  const stored = { mode: 'source', fixtureDigest: 'archive', buildDir: undefined };
  expect(compatibleSurfaceServer(stored, { ...stored, profile: 'settings' })).toBe(true);
  expect(compatibleSurfaceServer(stored, { ...stored, libraryDemo: true })).toBe(false);
  expect(compatibleSurfaceServer(stored, { ...stored, fixtureDigest: 'other' })).toBe(false);
  expect(compatibleSurfaceServer(stored, { ...stored, mode: 'built' })).toBe(false);
});

it('treats stale PID state as stopped and never uses it to signal a process', async () => {
  const root = fixtureRoot();
  saveState(root, { port: 4188, pid: process.pid, root, token: 'a'.repeat(64) });
  const request = vi.fn(async () => {
    throw new Error('Connection refused');
  });
  const output: string[] = [];
  await runSurfaceCli(['stop'], { root, request, output: (value) => output.push(value) });
  expect(output).toEqual(['Server is stopped. No process was signalled.']);
  expect(fs.existsSync(path.join(root, '.tmp/dev-surface/server-4188.json'))).toBe(false);
  expect(request).toHaveBeenCalledOnce();
});

it('refuses shutdown when a listening process does not match the stored root and token', async () => {
  const root = fixtureRoot();
  saveState(root, { port: 4188, pid: process.pid, root, token: 'a'.repeat(64) });
  const request = vi.fn(
    async () =>
      new Response(
        JSON.stringify({
          root,
          port: 4188,
          pid: process.pid,
          token: 'b'.repeat(64),
          mode: 'source',
          fixtureDigest: null,
        })
      )
  );
  expect((await inspectSurfaceServer(root, 4188, request)).status).toBe('foreign');
  await expect(runSurfaceCli(['stop'], { root, request })).rejects.toThrow('unverified process');
  expect(request).toHaveBeenCalledTimes(2);
  expect(request).toHaveBeenNthCalledWith(
    2,
    'http://127.0.0.1:4188/__dev_surface/status',
    expect.objectContaining({ signal: expect.any(AbortSignal) })
  );
});

it('reuses a compatible authenticated server without a browser or process launch', async () => {
  const root = fixtureRoot();
  const state = {
    root,
    port: 4188,
    pid: process.pid,
    token: 'a'.repeat(64),
    mode: 'source',
    fixtureDigest: null,
  };
  saveState(root, state);
  const request = vi.fn(async () => new Response(JSON.stringify(state)));
  const output: string[] = [];
  await runSurfaceCli(['settings', '--id', 'retained'], {
    root,
    request,
    output: (value) => output.push(value),
  });
  expect(request).toHaveBeenCalledOnce();
  expect(output[0]).toContain(
    '/apps/extension/src/settings/index.html?profile=settings&id=retained'
  );
  expect(output[1]).toBe(`Worktree: ${root}`);
});

it('refuses an incompatible authenticated server that starts during the initial probe', async () => {
  const root = fixtureRoot();
  const launcher = path.join(root, '.tmp/e2e-builds/test/tooling/test/harness');
  fs.mkdirSync(launcher, { recursive: true });
  fs.writeFileSync(path.join(launcher, 'dev-surface.html'), '<!doctype html>');
  fs.writeFileSync(path.join(root, 'fixture-b.zip'), 'request B fixture bytes');
  const concurrent = {
    root,
    port: 4188,
    pid: process.pid,
    token: 'a'.repeat(64),
    mode: 'source',
    fixtureDigest: 'a'.repeat(64),
  };
  vi.mocked(spawn).mockReturnValueOnce(new ChildProcess());
  let probes = 0;
  const request = vi.fn(async () => {
    if (++probes === 1) {
      saveState(root, concurrent);
      throw new Error('Connection refused');
    }
    return new Response(JSON.stringify(concurrent));
  });
  const output = vi.fn();

  await expect(
    runSurfaceCli(['library', '--mode', 'built', '--fixture', 'fixture-b.zip'], {
      root,
      request,
      output,
    })
  ).rejects.toThrow('Server configuration differs.');
  expect(request).toHaveBeenCalledTimes(2);
  expect(output).not.toHaveBeenCalled();
});

it('refuses a missing built launcher before any network or browser operation', async () => {
  const root = fixtureRoot();
  const request = vi.fn();
  await expect(runSurfaceCli(['library', '--mode', 'built'], { root, request })).rejects.toThrow(
    'qa:e2e:build'
  );
  expect(request).not.toHaveBeenCalled();
});

it('refuses a port blocked by the Node runtime before server startup writes', async () => {
  const root = fixtureRoot();
  await expect(runSurfaceCli(['library', '--port', '4190'], { root })).rejects.toThrow(
    'blocked by this Node runtime'
  );
  expect(fs.readdirSync(path.join(root, '.tmp/dev-surface'))).toEqual([]);
});

it('stops a live authenticated server and removes only its state after HTTP shutdown', async () => {
  const root = fixtureRoot();
  const token = 'a'.repeat(64);
  let port = 0;
  let stopped = false;
  const server = http.createServer((request, response) => {
    if (request.url === '/__dev_surface/status') {
      response.setHeader('Content-Type', 'application/json');
      response.end(
        JSON.stringify({ root, pid: process.pid, port, token, mode: 'source', fixtureDigest: null })
      );
    } else if (
      request.url === '/__dev_surface/stop' &&
      request.headers.authorization === `Bearer ${token}`
    ) {
      stopped = true;
      response.end('stopping');
      server.close();
    } else {
      response.writeHead(403);
      response.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing test listener.');
  port = address.port;
  saveState(root, { root, port, pid: process.pid, token, mode: 'source', fixtureDigest: null });
  try {
    const output: string[] = [];
    await runSurfaceCli(['stop', '--port', String(port)], {
      root,
      output: (value) => output.push(value),
    });
    expect(stopped).toBe(true);
    expect(output).toEqual(['Server stopped.']);
    expect(fs.existsSync(path.join(root, '.tmp/dev-surface', `server-${port}.json`))).toBe(false);
  } finally {
    server.close();
  }
});

function createProdDist(root: string, name = 'dist') {
  const distDir = path.join(root, name);
  fs.mkdirSync(path.join(distDir, 'apps/extension/src/gallery'), { recursive: true });
  fs.mkdirSync(path.join(distDir, 'assets'), { recursive: true });
  fs.writeFileSync(
    path.join(distDir, 'manifest.json'),
    JSON.stringify({ manifest_version: 3, name: 'Sniptale', version: '0.5.3' })
  );
  fs.writeFileSync(
    path.join(distDir, 'apps/extension/src/gallery/index.html'),
    [
      '<!doctype html><html><head>',
      '<script type="module" crossorigin src="../../../../assets/gallery.js"></script>',
      '<link rel="stylesheet" crossorigin href="../../../../assets/gallery.css">',
      '</head><body><div id="root"></div></body></html>',
    ].join('')
  );
  fs.writeFileSync(path.join(distDir, 'assets/gallery.js'), 'export const prod = true;');
  fs.writeFileSync(path.join(distDir, 'assets/gallery.css'), 'body { color: #fff; }');
  return fs.realpathSync(distDir);
}

it('admits production dist builds on 127.0.0.1 and reuses a matching authenticated stand', async () => {
  const root = fixtureRoot();
  const buildDir = createProdDist(root);
  const state = {
    root: fs.realpathSync(root),
    port: 4188,
    pid: process.pid,
    token: 'c'.repeat(64),
    mode: 'built',
    buildDir,
    fixtureDigest: null,
  };
  saveState(root, state);
  const request = vi.fn(async () => new Response(JSON.stringify(state)));
  const output: string[] = [];
  await runSurfaceCli(
    [
      'gallery-editor',
      '--mode',
      'built',
      '--build-dir',
      'dist',
      '--locale',
      'ru',
      '--theme',
      'dark',
    ],
    { root, request, output: (value) => output.push(value) }
  );
  expect(request).toHaveBeenCalledOnce();
  expect(output[0]).toBe(
    'URL: http://127.0.0.1:4188/apps/extension/src/gallery/index.html?profile=gallery-editor&locale=ru&theme=dark'
  );
});

it('refuses --fixture and unsupported profiles in production dist mode before touching active stands', async () => {
  const root = fixtureRoot();
  createProdDist(root);
  fs.writeFileSync(path.join(root, 'archive.zip'), 'zip bytes');
  const request = vi.fn();

  await expect(
    runSurfaceCli(
      ['gallery-editor', '--mode', 'built', '--build-dir', 'dist', '--fixture', 'archive.zip'],
      { root, request }
    )
  ).rejects.toThrow('--fixture is not supported');
  await expect(
    runSurfaceCli(['video-editor', '--mode', 'built', '--build-dir', 'dist'], { root, request })
  ).rejects.toThrow('not supported with a production dist build');
  await expect(
    runSurfaceCli(['settings', '--mode', 'built', '--build-dir', 'dist'], { root, request })
  ).rejects.toThrow('not supported with a production dist build');
  expect(request).not.toHaveBeenCalled();
});

it('refuses invalid or incomplete production dist builds before any network or process work', async () => {
  const root = fixtureRoot();
  const request = vi.fn();

  const missingEntryDir = createProdDist(root, 'dist-missing-entry');
  fs.rmSync(path.join(missingEntryDir, 'assets/gallery.js'));
  await expect(
    runSurfaceCli(['gallery-editor', '--mode', 'built', '--build-dir', 'dist-missing-entry'], {
      root,
      request,
    })
  ).rejects.toThrow('Production dist entry module is missing');

  const missingHtmlDir = createProdDist(root, 'dist-missing-html');
  fs.rmSync(path.join(missingHtmlDir, 'apps/extension/src/gallery/index.html'));
  await expect(
    runSurfaceCli(['gallery-editor', '--mode', 'built', '--build-dir', 'dist-missing-html'], {
      root,
      request,
    })
  ).rejects.toThrow('Production dist page is missing');

  const badManifestDir = createProdDist(root, 'dist-bad-manifest');
  fs.writeFileSync(path.join(badManifestDir, 'manifest.json'), '{not-json');
  await expect(
    runSurfaceCli(['gallery-editor', '--mode', 'built', '--build-dir', 'dist-bad-manifest'], {
      root,
      request,
    })
  ).rejects.toThrow('manifest.json is invalid');

  expect(request).not.toHaveBeenCalled();
});

it('refuses reusing a harness built stand when switching to production dist on the same port', async () => {
  const root = fixtureRoot();
  createProdDist(root);
  const harnessDir = path.join(root, '.tmp/e2e-builds/test');
  fs.mkdirSync(harnessDir, { recursive: true });
  const runningHarness = {
    root: fs.realpathSync(root),
    port: 4188,
    pid: process.pid,
    token: 'd'.repeat(64),
    mode: 'built',
    buildDir: fs.realpathSync(harnessDir),
    fixtureDigest: null,
  };
  saveState(root, runningHarness);
  const request = vi.fn(async () => new Response(JSON.stringify(runningHarness)));

  await expect(
    runSurfaceCli(['gallery-editor', '--mode', 'built', '--build-dir', 'dist'], { root, request })
  ).rejects.toThrow('Server configuration differs.');
});

it('admits --seed-archive in production dist mode, tracks digest identity, and outputs the seed link', async () => {
  const root = fixtureRoot();
  const buildDir = createProdDist(root);
  const seedBytes = Buffer.from('PK\x05\x06' + '\x00'.repeat(18));
  fs.writeFileSync(path.join(root, 'showcase.zip'), seedBytes);
  const seedArchiveDigest = crypto.createHash('sha256').update(seedBytes).digest('hex');

  const stored = {
    mode: 'built',
    fixtureDigest: null,
    buildDir,
    seedArchiveDigest,
  };
  expect(compatibleSurfaceServer(stored, { ...stored, profile: 'library' })).toBe(true);
  expect(compatibleSurfaceServer(stored, { ...stored, seedArchiveDigest: null })).toBe(false);
  expect(compatibleSurfaceServer(stored, { ...stored, seedArchiveDigest: 'f'.repeat(64) })).toBe(
    false
  );

  const state = {
    root: fs.realpathSync(root),
    port: 4188,
    pid: process.pid,
    token: 'e'.repeat(64),
    mode: 'built',
    buildDir,
    fixtureDigest: null,
    seedArchiveDigest,
  };
  saveState(root, state);
  const request = vi.fn(async () => new Response(JSON.stringify(state)));
  const output: string[] = [];
  await runSurfaceCli(
    [
      'gallery-editor',
      '--mode',
      'built',
      '--build-dir',
      'dist',
      '--locale',
      'ru',
      '--theme',
      'dark',
      '--seed-archive',
      'showcase.zip',
    ],
    { root, request, output: (value) => output.push(value) }
  );
  expect(request).toHaveBeenCalledOnce();
  expect(output[0]).toBe(
    'URL: http://127.0.0.1:4188/apps/extension/src/gallery/index.html?profile=gallery-editor&locale=ru&theme=dark'
  );
  expect(output).toContain('Seed URL: http://127.0.0.1:4188/__dev_surface/seed');

  await expect(
    runSurfaceCli(['gallery-editor', '--mode', 'built', '--build-dir', 'dist'], { root, request })
  ).rejects.toThrow('Server configuration differs.');
});

it('refuses invalid --seed-archive inputs and harness built mode before starting or probing a server', async () => {
  const root = fixtureRoot();
  createProdDist(root);
  const harnessLauncher = path.join(root, '.tmp/e2e-builds/test/tooling/test/harness');
  fs.mkdirSync(harnessLauncher, { recursive: true });
  fs.writeFileSync(path.join(harnessLauncher, 'dev-surface.html'), '<!doctype html>');
  fs.writeFileSync(path.join(root, 'empty.zip'), '');
  fs.writeFileSync(path.join(root, 'not-zip.json'), '{}');
  fs.writeFileSync(path.join(root, 'valid.zip'), 'zip-bytes');
  const request = vi.fn();

  await expect(
    runSurfaceCli(
      ['gallery-editor', '--mode', 'built', '--build-dir', 'dist', '--seed-archive', 'missing.zip'],
      { root, request }
    )
  ).rejects.toThrow('--seed-archive file is missing');

  await expect(
    runSurfaceCli(
      [
        'gallery-editor',
        '--mode',
        'built',
        '--build-dir',
        'dist',
        '--seed-archive',
        'not-zip.json',
      ],
      { root, request }
    )
  ).rejects.toThrow('--seed-archive must name a .zip archive file');

  await expect(
    runSurfaceCli(
      ['gallery-editor', '--mode', 'built', '--build-dir', 'dist', '--seed-archive', 'empty.zip'],
      { root, request }
    )
  ).rejects.toThrow('--seed-archive size must be between');

  await expect(
    runSurfaceCli(['gallery-editor', '--mode', 'built', '--seed-archive', 'valid.zip'], {
      root,
      request,
    })
  ).rejects.toThrow('--seed-archive is only supported with a production dist build');

  expect(request).not.toHaveBeenCalled();
});

it('only adds demo materials to an explicit source library', () => {
  expect(parseSurfaceArguments(['library', '--library-demo']).libraryDemo).toBe(true);
  expect(() => parseSurfaceArguments(['library', '--mode', 'built', '--library-demo'])).toThrow();
  expect(() => parseSurfaceArguments(['gallery-editor', '--library-demo'])).toThrow();
});
