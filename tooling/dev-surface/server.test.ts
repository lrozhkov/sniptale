import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { legacyQuickEditProjectId } from '../../apps/extension/src/composition/persistence/media-library/legacy-projects';
import {
  clearStoredItems,
  getStoredItemsSnapshot,
} from '../test/harness/browser-mocks/browser-mocks.shared';
import { applyProdSurfacePageState, parseProdSurfaceConfig } from './prod-adapter';
import { installProdChromeShim } from './prod-chrome-shim';
import {
  buildSeedGalleryCandidates,
  buildSeedTargetUrl,
  executeProdSeed,
  parseProdSeedConfig,
  verifyProdSeedArchiveDigest,
} from './prod-seed';
import { startSurfaceServer } from './server.mjs';

let root: string;
const servers: Array<{ origin: string; close(): Promise<void> }> = [];
const token = 'surface-test-token-123456789';

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'sniptale-dev-surface-'));
  await mkdir(join(root, 'build/tooling/test/harness'), { recursive: true });
  await mkdir(join(root, 'build/assets'), { recursive: true });
  await writeFile(
    join(root, 'build/tooling/test/harness/dev-surface.html'),
    '<!doctype html><html><head><script type="module" src="../../../assets/page.js"></script></head></html>'
  );
  await writeFile(join(root, 'build/assets/page.js'), 'export const built = true;');
});
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
  await rm(root, { recursive: true, force: true });
});

async function start(extra: Record<string, unknown> = {}) {
  const server = await startSurfaceServer({
    root,
    buildDir: join(root, 'build'),
    mode: 'built',
    port: 0,
    profile: 'library',
    token,
    ...extra,
  });
  servers.push(server);
  return server;
}

function rawStatus(origin: string, path: string): Promise<number | undefined> {
  return new Promise((resolve, reject) => {
    const request = get(origin + path, (response) => {
      response.resume();
      response.once('end', () => resolve(response.statusCode));
    });
    request.once('error', reject);
  });
}

it('serves built production routes with stable asset resolution and exact process identity', async () => {
  const server = await start();
  const response = await fetch(server.origin + '/apps/extension/src/gallery/index.html?mode=edit');
  expect(response.status).toBe(200);
  expect(await response.text()).toContain('<base href="/tooling/test/harness/">');
  expect(response.headers.get('cross-origin-embedder-policy')).toBe('require-corp');
  expect(await (await fetch(server.origin + '/assets/page.js')).text()).toContain('built = true');
  const status = await (await fetch(server.origin + '/__dev_surface/status')).json();
  expect(status).toEqual({
    root,
    pid: process.pid,
    mode: 'built',
    port: Number(new URL(server.origin).port),
    token,
    fixtureDigest: null,
  });
});

it('selects profiles from explicit options and production routes without exposing fixture paths', async () => {
  const fixture = join(root, 'project.zip');
  await writeFile(fixture, 'exact fixture bytes');
  const server = await start({
    fixture,
    fixtureDigest: 'a'.repeat(64),
    id: 'chosen-root',
    profile: 'gallery-editor',
  });
  const url =
    server.origin +
    '/__dev_surface/config?page=' +
    encodeURIComponent('/apps/extension/src/gallery/index.html?mode=edit&mediaId=original');
  const config = await (await fetch(url)).json();
  expect(config).toEqual({
    profile: 'gallery-editor',
    id: 'chosen-root',
    locale: 'en',
    theme: 'light',
    fixtureUrl: '/__dev_surface/fixture',
    fixtureDigest: 'a'.repeat(64),
  });
  expect(JSON.stringify(config)).not.toContain(root);
  expect(await (await fetch(server.origin + config.fixtureUrl)).text()).toBe('exact fixture bytes');
  expect((await fetch(server.origin + '/__dev_surface/fixture/other.zip')).status).toBe(404);
  const explicit = await (
    await fetch(server.origin + '/__dev_surface/config?profile=settings')
  ).json();
  expect(explicit.profile).toBe('settings');
  expect(explicit.id).toBeNull();
  const contentPrep = await (
    await fetch(
      server.origin +
        '/__dev_surface/config?page=' +
        encodeURIComponent('/tooling/test/harness/content-preparation.html?mode=highlighter')
    )
  ).json();
  expect(contentPrep.profile).toBe('content-preparation');
  expect((await fetch(server.origin + '/__dev_surface/config?profile=unknown')).status).toBe(400);
});

it('refuses traversal, secret paths, source files, and symlinks outside the built root', async () => {
  await writeFile(join(root, 'private.txt'), 'private fixture data');
  await writeFile(join(root, 'build/assets/source.ts'), 'source must not be served');
  await symlink(join(root, 'private.txt'), join(root, 'build/assets/escape.txt'));
  const server = await start();
  for (const path of [
    '/assets/%2e%2e%2f%2e%2e%2fprivate.txt',
    '/.git/config',
    '/.env',
    '/.tmp/private.zip',
    '/assets/source.ts',
    '/assets/escape.txt',
  ])
    expect(await rawStatus(server.origin, path), path).toBe(403);
  expect(
    (
      await fetch(server.origin + '/__dev_surface/status', {
        headers: { Origin: 'https://unrelated.example' },
      })
    ).status
  ).toBe(403);
});

it('requires the owned token and same origin before stopping the server', async () => {
  const server = await start();
  const stop = server.origin + '/__dev_surface/stop';
  expect((await fetch(stop, { method: 'POST' })).status).toBe(403);
  expect(
    (
      await fetch(stop, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Origin: 'https://unrelated.example',
        },
      })
    ).status
  ).toBe(403);
  expect((await fetch(server.origin + '/__dev_surface/status')).status).toBe(200);
  expect(
    (
      await fetch(stop, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Origin: server.origin,
        },
      })
    ).status
  ).toBe(200);
  await vi.waitFor(async () => {
    await expect(fetch(server.origin + '/__dev_surface/status')).rejects.toThrow();
  });
});

it('admits opaque sandbox modules while keeping private fixture endpoints closed', async () => {
  const fixture = join(root, 'project.zip');
  await writeFile(fixture, 'private fixture bytes');
  const server = await start({ fixture, fixtureDigest: 'b'.repeat(64) });
  const module = await fetch(server.origin + '/assets/page.js', { headers: { Origin: 'null' } });
  expect(module.status).toBe(200);
  expect(module.headers.get('access-control-allow-origin')).toBe('null');
  expect(module.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
  expect(module.headers.get('vary')).toBe('Origin');
  const ordinary = await fetch(server.origin + '/assets/page.js');
  expect(ordinary.headers.get('access-control-allow-origin')).toBeNull();
  expect(ordinary.headers.get('vary')).toBe('Origin');
  const archive = await fetch(server.origin + '/__dev_surface/fixture', {
    headers: { Origin: 'null' },
  });
  expect(archive.status).toBe(403);
  expect(archive.headers.get('access-control-allow-origin')).toBeNull();
});

it('reports the required build command when the built launcher is absent', async () => {
  await rm(join(root, 'build/tooling/test/harness/dev-surface.html'));
  await expect(start()).rejects.toThrow('npm run qa:e2e:build');
});

it('keeps the settings HTML shell in source mode', async () => {
  const settingsDir = join(root, 'apps/extension/src/settings');
  const harnessDir = join(root, 'tooling/test/harness');
  const configDir = join(root, 'tooling/dev-surface');
  await Promise.all(
    [settingsDir, harnessDir, configDir].map((directory) => mkdir(directory, { recursive: true }))
  );
  await Promise.all([
    writeFile(
      join(settingsDir, 'index.html'),
      '<html><head><title>Settings shell</title></head></html>'
    ),
    writeFile(
      join(harnessDir, 'dev-surface.html'),
      '<html><head><title>Dev launcher</title></head></html>'
    ),
    writeFile(join(configDir, 'vite.config.ts'), 'export default { publicDir: false };'),
  ]);
  const { origin } = await start({ mode: 'source', profile: 'settings' });
  const rootQuery = '?locale=ru&theme=dark&section=screen-sizes&view=compact';
  const rootRedirect = await fetch(origin + '/' + rootQuery, { redirect: 'manual' });
  const rootSettings = await fetch(origin + '/' + rootQuery);
  const rootOther = await fetch(origin + '/?profile=library', { redirect: 'manual' });
  const settings = await fetch(
    origin + '/apps/extension/src/settings/index.html?section=screen-sizes'
  );
  const gallery = await fetch(origin + '/apps/extension/src/gallery/index.html');
  expect(rootRedirect.status).toBe(302);
  expect(rootRedirect.headers.get('location')).toBe(
    '/apps/extension/src/settings/index.html' + rootQuery
  );
  expect(rootSettings.status).toBe(200);
  expect(rootSettings.url).toBe(origin + '/apps/extension/src/settings/index.html' + rootQuery);
  expect(await rootSettings.text()).toContain('<title>Settings shell</title>');
  expect(rootOther.status).toBe(200);
  expect(await rootOther.text()).toContain('<title>Dev launcher</title>');
  expect(settings.status).toBe(200);
  expect(await settings.text()).toContain('<title>Settings shell</title>');
  expect(gallery.status).toBe(200);
  expect(await gallery.text()).toContain('<title>Dev launcher</title>');
});

it('refuses foreign source access to ordinary archives and JSON before real Vite serves them', async () => {
  await mkdir(join(root, 'tooling/dev-surface'), { recursive: true });
  await mkdir(join(root, 'fixtures'), { recursive: true });
  await writeFile(
    join(root, 'tooling/dev-surface/vite.config.ts'),
    "export default { publicDir: false, server: { cors: { origin: ['null'] } } };"
  );
  const fixture = join(root, 'fixtures/private.zip');
  await writeFile(fixture, 'private archive bytes');
  await writeFile(join(root, 'fixtures/private.json'), '{"private":"project metadata"}');
  const server = await start({ mode: 'source', fixture, fixtureDigest: 'c'.repeat(64) });
  for (const path of [
    '/fixtures/private.zip',
    '/fixtures/private.json',
    '/fixtures/private.json?import',
    '/@fs' + fixture,
  ]) {
    for (const headers of [
      { Origin: 'null' },
      { Origin: 'https://unrelated.example' },
      { 'Sec-Fetch-Site': 'cross-site' },
    ]) {
      const response = await fetch(server.origin + path, { headers });
      expect(response.status, `${path} ${JSON.stringify(headers)}`).toBe(403);
      expect(response.headers.get('access-control-allow-origin')).toBeNull();
      expect(await response.text()).not.toContain('private archive bytes');
    }
  }
  const local = await fetch(server.origin + '/fixtures/private.json', {
    headers: { Origin: server.origin, 'Sec-Fetch-Site': 'same-origin' },
  });
  expect(local.status).toBe(200);
  expect(await local.text()).toBe('{"private":"project metadata"}');
});

async function createProdDistFixture(baseDir: string) {
  const distDir = join(baseDir, 'dist');
  await mkdir(join(distDir, 'apps/extension/src/gallery'), { recursive: true });
  await mkdir(join(distDir, 'apps/extension/src/effect-runtime-sandbox'), { recursive: true });
  await mkdir(join(distDir, 'apps/extension/src/video-editor'), { recursive: true });
  await mkdir(join(distDir, 'assets'), { recursive: true });
  await mkdir(join(distDir, 'harness-assets'), { recursive: true });
  const manifest = {
    manifest_version: 3,
    name: 'Sniptale',
    version: '0.5.3',
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';",
    },
  };
  await writeFile(join(distDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  await writeFile(
    join(distDir, 'apps/extension/src/gallery/index.html'),
    [
      '<!doctype html>',
      '<html lang="ru">',
      '  <head>',
      '    <style>@layer theme,base,components,utilities;</style>',
      '    <script type="module" crossorigin src="../../../../assets/gallery.js"></script>',
      '    <link rel="stylesheet" crossorigin href="../../../../assets/gallery.css">',
      '  </head>',
      '  <body><div id="root"></div></body>',
      '</html>',
    ].join('\n')
  );
  await writeFile(
    join(distDir, 'apps/extension/src/effect-runtime-sandbox/index.html'),
    [
      '<!doctype html><html><head>',
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\';">',
      '<script type="module" crossorigin src="../../../../assets/sandbox-chunk.js"></script>',
      '</head><body></body></html>',
    ].join('')
  );
  await writeFile(
    join(distDir, 'apps/extension/src/video-editor/index.html'),
    '<!doctype html><html><head><script type="module" src="../../../../assets/video.js"></script></head></html>'
  );
  await writeFile(
    join(distDir, 'assets/gallery.js'),
    'export const prodMode = "production"; // exact-bytes-тест\n'
  );
  await writeFile(join(distDir, 'assets/gallery.css'), '.gallery-root { color: #123456; }\n');
  await writeFile(join(distDir, 'assets/sandbox-chunk.js'), 'export const sandboxChunk = 42;\n');
  await writeFile(join(distDir, 'harness-assets/fake.js'), 'export const forbidden = true;\n');
  return { distDir, manifest };
}

it('serves production dist assets byte-for-byte with external adapter and no harness-assets', async () => {
  const { distDir, manifest } = await createProdDistFixture(root);
  const server = await start({
    buildDir: distDir,
    profile: 'gallery-editor',
    locale: 'ru',
    theme: 'dark',
  });

  const rootRedirect = await fetch(
    server.origin + '/?gpuPreviewSync=direct&gpuPreviewCadenceExperiment=1',
    { redirect: 'manual' }
  );
  expect(rootRedirect.status).toBe(302);
  expect(rootRedirect.headers.get('location')).toBe(
    '/apps/extension/src/gallery/index.html?gpuPreviewSync=direct&gpuPreviewCadenceExperiment=1'
  );

  const page = await fetch(
    server.origin +
      '/apps/extension/src/gallery/index.html?mode=edit&gpuPreviewSync=direct&gpuPreviewCadenceExperiment=1'
  );
  expect(page.status).toBe(200);
  expect(page.headers.get('cache-control')).toBe('no-store');
  expect(page.headers.get('content-security-policy')).toBe(
    manifest.content_security_policy.extension_pages
  );
  const html = await page.text();
  expect(html).toContain('<style>@layer theme,base,components,utilities;</style>');
  expect(html).toContain(
    '<link rel="stylesheet" crossorigin href="../../../../assets/gallery.css">'
  );
  expect(html).toContain(
    '<script type="module" src="/__dev_surface/adapter.js" data-sniptale-entry="/assets/gallery.js"></script>'
  );
  expect(html).not.toContain('harness-assets');
  expect(html).not.toContain('<base href=');

  for (const assetPath of [
    '/assets/gallery.js',
    '/assets/gallery.css',
    '/assets/sandbox-chunk.js',
  ]) {
    const expected = await readFile(join(distDir, assetPath.slice(1)));
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await fetch(server.origin + assetPath);
      expect(response.status, `${assetPath} attempt ${attempt}`).toBe(200);
      expect(Buffer.from(await response.arrayBuffer()).equals(expected)).toBe(true);
    }
  }

  const adapter = await fetch(server.origin + '/__dev_surface/adapter.js');
  expect(adapter.status).toBe(200);
  expect(adapter.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
  expect(adapter.headers.get('cache-control')).toBe('no-store');
  const adapterSource = await adapter.text();
  expect(adapterSource).toContain('data-sniptale-entry');
  expect(adapterSource).not.toContain('clearHarnessMediaLibrary');
  expect(adapterSource).not.toContain('showSaveFilePicker');
  expect(adapterSource).not.toContain('composition/persistence');
  expect(adapterSource).not.toContain('indexedDB');
  expect(adapterSource).not.toContain('importMediaHubBackup');

  const config = await (
    await fetch(
      server.origin +
        '/__dev_surface/config?page=' +
        encodeURIComponent('/apps/extension/src/gallery/index.html?mode=edit')
    )
  ).json();
  expect(config).toEqual({
    profile: 'gallery-editor',
    id: null,
    locale: 'ru',
    theme: 'dark',
    fixtureUrl: null,
    fixtureDigest: null,
    manifest,
  });
  expect((await fetch(server.origin + '/__dev_surface/config?profile=video-editor')).status).toBe(
    400
  );
  expect((await fetch(server.origin + '/harness-assets/fake.js')).status).toBe(404);
  expect((await fetch(server.origin + '/tooling/test/harness/dev-surface.html')).status).toBe(404);
  expect((await fetch(server.origin + '/apps/extension/src/video-editor/index.html')).status).toBe(
    404
  );
});

it('preserves opaque sandbox headers in production dist while keeping adapter and config closed', async () => {
  const { distDir } = await createProdDistFixture(root);
  const server = await start({ buildDir: distDir, profile: 'gallery-editor' });

  const sandboxHtml = await fetch(
    server.origin + '/apps/extension/src/effect-runtime-sandbox/index.html'
  );
  expect(sandboxHtml.status).toBe(200);
  expect(sandboxHtml.headers.get('cross-origin-embedder-policy')).toBe('require-corp');
  expect(sandboxHtml.headers.get('cross-origin-opener-policy')).toBe('same-origin');
  expect(
    Buffer.from(await sandboxHtml.arrayBuffer()).equals(
      await readFile(join(distDir, 'apps/extension/src/effect-runtime-sandbox/index.html'))
    )
  ).toBe(true);

  const sandboxModule = await fetch(server.origin + '/assets/sandbox-chunk.js', {
    headers: { Origin: 'null' },
  });
  expect(sandboxModule.status).toBe(200);
  expect(sandboxModule.headers.get('access-control-allow-origin')).toBe('null');
  expect(sandboxModule.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
  expect(sandboxModule.headers.get('vary')).toBe('Origin');

  for (const closedPath of ['/__dev_surface/adapter.js', '/__dev_surface/config']) {
    for (const headers of [{ Origin: 'null' }, { Origin: 'https://unrelated.example' }]) {
      const response = await fetch(server.origin + closedPath, { headers });
      expect(response.status, `${closedPath} ${JSON.stringify(headers)}`).toBe(403);
      expect(response.headers.get('access-control-allow-origin')).toBeNull();
    }
  }
});

it('refuses invalid production dist builds, fixtures, and unsupported profiles before listening', async () => {
  const { distDir } = await createProdDistFixture(root);
  const fixture = join(root, 'archive.zip');
  await writeFile(fixture, 'zip bytes');

  await expect(
    start({
      buildDir: distDir,
      profile: 'gallery-editor',
      fixture,
      fixtureDigest: 'a'.repeat(64),
    })
  ).rejects.toThrow('does not support --fixture');

  await expect(start({ buildDir: distDir, profile: 'video-editor' })).rejects.toThrow(
    'not supported in production dist mode'
  );

  await rm(join(distDir, 'assets/gallery.js'));
  await expect(start({ buildDir: distDir, profile: 'gallery-editor' })).rejects.toThrow(
    'Production dist entry module is missing'
  );

  await writeFile(join(distDir, 'manifest.json'), '{broken');
  await expect(start({ buildDir: distDir, profile: 'gallery-editor' })).rejects.toThrow(
    'manifest.json is invalid'
  );
});

it('validates production adapter configuration boundaries without fixture admission', () => {
  const url = new URL(
    'http://127.0.0.1:4188/apps/extension/src/gallery/index.html?profile=gallery-editor&locale=ru&theme=dark&mediaId=item-7'
  );
  const manifest = { manifest_version: 3, name: 'Sniptale', version: '0.5.3' };
  expect(
    parseProdSurfaceConfig(
      { profile: 'gallery-editor', id: null, locale: 'en', theme: 'light', manifest },
      url
    )
  ).toEqual({
    profile: 'gallery-editor',
    id: 'item-7',
    locale: 'ru',
    theme: 'dark',
    manifest,
  });

  expect(() =>
    parseProdSurfaceConfig(
      {
        profile: 'gallery-editor',
        fixtureUrl: '/__dev_surface/fixture',
        locale: 'en',
        theme: 'dark',
      },
      url
    )
  ).toThrow('Fixture import is not supported');

  expect(() =>
    parseProdSurfaceConfig(
      { profile: 'video-editor', locale: 'en', theme: 'dark' },
      new URL('http://127.0.0.1:4188/apps/extension/src/gallery/index.html?profile=video-editor')
    )
  ).toThrow('not supported');
});

function withBrowserLocation(
  initialHref: string,
  run: (nav: { read(): URL; set(href: string): void }) => void
) {
  let current = new URL(initialHref);
  const originalLocation = Object.getOwnPropertyDescriptor(globalThis, 'location');
  const originalHistory = Object.getOwnPropertyDescriptor(globalThis, 'history');
  Object.defineProperty(globalThis, 'location', {
    configurable: true,
    value: {
      get href() {
        return current.href;
      },
    },
  });
  Object.defineProperty(globalThis, 'history', {
    configurable: true,
    value: {
      state: null,
      replaceState(_state: unknown, _unused: string, nextUrl?: string | URL | null) {
        if (nextUrl) current = new URL(String(nextUrl), current.origin);
      },
    },
  });
  try {
    run({
      read: () => new URL(current.href),
      set: (href: string) => {
        current = new URL(href);
      },
    });
  } finally {
    if (originalLocation) Object.defineProperty(globalThis, 'location', originalLocation);
    else delete (globalThis as Record<string, unknown>)['location'];
    if (originalHistory) Object.defineProperty(globalThis, 'history', originalHistory);
    else delete (globalThis as Record<string, unknown>)['history'];
  }
}

it('consumes one-shot launch selectors so production open, reload, and close remain authoritative', () => {
  const manifest = { manifest_version: 3, name: 'Sniptale', version: '0.5.3' };
  const libraryServerConfig = {
    profile: 'library',
    id: null,
    locale: 'en',
    theme: 'light',
    manifest,
  };

  withBrowserLocation(
    'http://127.0.0.1:4188/apps/extension/src/gallery/index.html?profile=library&locale=ru&theme=dark&gpuPreviewSync=direct',
    (nav) => {
      // 1. Initial library launch consumes profile selector and preserves locale/theme/prod params.
      const initial = parseProdSurfaceConfig(libraryServerConfig, nav.read());
      expect(initial).toMatchObject({ profile: 'library', id: null, locale: 'ru', theme: 'dark' });
      applyProdSurfacePageState(initial);
      const afterLaunch = nav.read();
      expect(afterLaunch.searchParams.get('profile')).toBeNull();
      expect(afterLaunch.searchParams.get('surface')).toBeNull();
      expect(afterLaunch.searchParams.get('id')).toBeNull();
      expect(afterLaunch.searchParams.get('mode')).toBeNull();
      expect(afterLaunch.searchParams.get('mediaId')).toBeNull();
      expect(afterLaunch.searchParams.get('locale')).toBe('ru');
      expect(afterLaunch.searchParams.get('theme')).toBe('dark');
      expect(afterLaunch.searchParams.get('gpuPreviewSync')).toBe('direct');

      // 2. Production Gallery opens an item via canonical mode/mediaId while keeping unrelated params.
      const opened = nav.read();
      opened.searchParams.set('mode', 'edit');
      opened.searchParams.set('mediaId', 'item-42');
      nav.set(opened.href);

      // 3. Reload while editing keeps mode/mediaId authoritative even if config defaults to library.
      const onEditorReload = parseProdSurfaceConfig(libraryServerConfig, nav.read());
      expect(onEditorReload).toMatchObject({
        profile: 'gallery-editor',
        id: 'item-42',
        locale: 'ru',
        theme: 'dark',
      });
      applyProdSurfacePageState(onEditorReload);
      const afterEditorReload = nav.read();
      expect(afterEditorReload.searchParams.get('mode')).toBe('edit');
      expect(afterEditorReload.searchParams.get('mediaId')).toBe('item-42');
      expect(afterEditorReload.searchParams.get('locale')).toBe('ru');
      expect(afterEditorReload.searchParams.get('theme')).toBe('dark');
      expect(afterEditorReload.searchParams.get('gpuPreviewSync')).toBe('direct');

      // 4. Production Gallery closes the editor by clearing mode/mediaId.
      const closed = nav.read();
      closed.searchParams.delete('mode');
      closed.searchParams.delete('mediaId');
      nav.set(closed.href);

      // 5. Reload after close stays in library and retains locale/theme/prod params.
      const onCloseReload = parseProdSurfaceConfig(libraryServerConfig, nav.read());
      expect(onCloseReload).toMatchObject({
        profile: 'library',
        id: null,
        locale: 'ru',
        theme: 'dark',
      });
      applyProdSurfacePageState(onCloseReload);
      const afterCloseReload = nav.read();
      expect(afterCloseReload.searchParams.get('mode')).toBeNull();
      expect(afterCloseReload.searchParams.get('mediaId')).toBeNull();
      expect(afterCloseReload.searchParams.get('locale')).toBe('ru');
      expect(afterCloseReload.searchParams.get('theme')).toBe('dark');
      expect(afterCloseReload.searchParams.get('gpuPreviewSync')).toBe('direct');
    }
  );
});

it('treats CLI --id launch as one-shot and does not re-apply config id after close and reload', () => {
  const manifest = { manifest_version: 3, name: 'Sniptale', version: '0.5.3' };
  const cliEditorServerConfig = {
    profile: 'gallery-editor',
    id: 'cli-item-9',
    locale: 'en',
    theme: 'dark',
    manifest,
  };

  withBrowserLocation(
    'http://127.0.0.1:4188/apps/extension/src/gallery/index.html?profile=gallery-editor&id=cli-item-9&locale=ru&theme=light&gpuPreviewSync=direct',
    (nav) => {
      // 1. Initial CLI launch normalizes profile/id into canonical mode=edit&mediaId=cli-item-9.
      const initial = parseProdSurfaceConfig(cliEditorServerConfig, nav.read());
      expect(initial).toMatchObject({
        profile: 'gallery-editor',
        id: 'cli-item-9',
        locale: 'ru',
        theme: 'light',
      });
      applyProdSurfacePageState(initial);
      const afterLaunch = nav.read();
      expect(afterLaunch.searchParams.get('profile')).toBeNull();
      expect(afterLaunch.searchParams.get('surface')).toBeNull();
      expect(afterLaunch.searchParams.get('id')).toBeNull();
      expect(afterLaunch.searchParams.get('mode')).toBe('edit');
      expect(afterLaunch.searchParams.get('mediaId')).toBe('cli-item-9');
      expect(afterLaunch.searchParams.get('locale')).toBe('ru');
      expect(afterLaunch.searchParams.get('theme')).toBe('light');
      expect(afterLaunch.searchParams.get('gpuPreviewSync')).toBe('direct');

      // 2. Reload while editor is open preserves canonical mediaId.
      const onEditorReload = parseProdSurfaceConfig(cliEditorServerConfig, nav.read());
      expect(onEditorReload).toMatchObject({ profile: 'gallery-editor', id: 'cli-item-9' });
      applyProdSurfacePageState(onEditorReload);
      expect(nav.read().searchParams.get('mediaId')).toBe('cli-item-9');

      // 3. Close editor clears mode/mediaId.
      const closed = nav.read();
      closed.searchParams.delete('mode');
      closed.searchParams.delete('mediaId');
      nav.set(closed.href);

      // 4. Reload after close does NOT fall back to server config profile/id.
      const onCloseReload = parseProdSurfaceConfig(cliEditorServerConfig, nav.read());
      expect(onCloseReload).toMatchObject({
        profile: 'library',
        id: null,
        locale: 'ru',
        theme: 'light',
      });
      applyProdSurfacePageState(onCloseReload);
      const afterCloseReload = nav.read();
      expect(afterCloseReload.searchParams.get('mode')).toBeNull();
      expect(afterCloseReload.searchParams.get('mediaId')).toBeNull();
      expect(afterCloseReload.searchParams.get('id')).toBeNull();
      expect(afterCloseReload.searchParams.get('locale')).toBe('ru');
      expect(afterCloseReload.searchParams.get('theme')).toBe('light');
      expect(afterCloseReload.searchParams.get('gpuPreviewSync')).toBe('direct');
    }
  );
});

it('keeps seed endpoints closed when --seed-archive is not configured in production dist mode', async () => {
  const { distDir } = await createProdDistFixture(root);
  const server = await start({ buildDir: distDir, profile: 'gallery-editor' });
  for (const seedPath of [
    '/__dev_surface/seed',
    '/__dev_surface/seed.js',
    '/__dev_surface/seed-config',
    '/__dev_surface/seed-archive',
  ]) {
    expect((await fetch(server.origin + seedPath)).status, seedPath).toBe(404);
  }
});

it('serves isolated production seed endpoints with digest, same-origin guard, and untouched dist assets', async () => {
  const { distDir, manifest } = await createProdDistFixture(root);
  const archivePath = join(root, 'showcase.zip');
  const archiveBytes = Buffer.from('PK\x05\x06' + '\x00'.repeat(18));
  await writeFile(archivePath, archiveBytes);
  const archiveDigest = createHash('sha256').update(archiveBytes).digest('hex');

  const server = await start({
    buildDir: distDir,
    profile: 'gallery-editor',
    locale: 'ru',
    theme: 'dark',
    seedArchive: archivePath,
    seedArchiveDigest: archiveDigest,
  });

  // Production Gallery page, adapter, and /__dev_surface/config stay completely untouched.
  const galleryHtml = await (
    await fetch(server.origin + '/apps/extension/src/gallery/index.html')
  ).text();
  expect(galleryHtml).not.toContain('/__dev_surface/seed');
  const adapterSource = await (await fetch(server.origin + '/__dev_surface/adapter.js')).text();
  expect(adapterSource).not.toContain('importMediaHubBackup');
  expect(adapterSource).not.toContain('seed-archive');
  const prodAsset = await fetch(server.origin + '/assets/gallery.js');
  expect(
    Buffer.from(await prodAsset.arrayBuffer()).equals(
      await readFile(join(distDir, 'assets/gallery.js'))
    )
  ).toBe(true);

  // Status includes seedArchiveDigest for server identity compatibility.
  const status = await (await fetch(server.origin + '/__dev_surface/status')).json();
  expect(status.seedArchiveDigest).toBe(archiveDigest);

  // Direct local click / navigation works on /__dev_surface/seed without cross-site headers.
  const seedPage = await fetch(server.origin + '/__dev_surface/seed');
  expect(seedPage.status).toBe(200);
  expect(seedPage.headers.get('content-type')).toBe('text/html; charset=utf-8');
  expect(seedPage.headers.get('cache-control')).toBe('no-store');
  expect(seedPage.headers.get('content-security-policy')).toBe(
    manifest.content_security_policy.extension_pages
  );
  const seedHtml = await seedPage.text();
  expect(seedHtml).toContain('data-sniptale-prod-seed');
  expect(seedHtml).toContain('<script type="module" src="/__dev_surface/seed.js"></script>');

  // Isolated seed JS compiles cleanly and bundles canonical backup import only on the seed route.
  const seedScript = await fetch(server.origin + '/__dev_surface/seed.js');
  expect(seedScript.status).toBe(200);
  expect(seedScript.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
  expect(seedScript.headers.get('cache-control')).toBe('no-store');
  const seedScriptText = await seedScript.text();
  expect(seedScriptText).toContain('seed-config');
  expect(seedScriptText).not.toContain('?worker&inline');
  expect(seedScriptText).not.toContain('data-sniptale-entry');
  expect(seedScriptText).not.toContain('startProdDevSurface');
  expect(seedScriptText).not.toContain('ensureMediaDevices');
  expect(seedScriptText.length).toBeGreaterThan(1000);

  // Seed config exposes only fixed same-origin endpoints and digest, never filesystem paths.
  const seedConfig = await (await fetch(server.origin + '/__dev_surface/seed-config')).json();
  expect(seedConfig).toEqual({
    archiveUrl: '/__dev_surface/seed-archive',
    archiveDigest,
    locale: 'ru',
    theme: 'dark',
    targetRoute: '/apps/extension/src/gallery/index.html',
    manifest,
  });
  expect(JSON.stringify(seedConfig)).not.toContain(root);

  // Seed archive streams only the exact selected file; subpaths are rejected.
  const seedArchiveResponse = await fetch(server.origin + '/__dev_surface/seed-archive');
  expect(seedArchiveResponse.status).toBe(200);
  expect(Buffer.from(await seedArchiveResponse.arrayBuffer()).equals(archiveBytes)).toBe(true);
  expect((await fetch(server.origin + '/__dev_surface/seed-archive/other.zip')).status).toBe(404);

  // Management same-origin/loopback guard blocks foreign/opaque/cross-site requests and POST.
  for (const seedPath of [
    '/__dev_surface/seed',
    '/__dev_surface/seed.js',
    '/__dev_surface/seed-config',
    '/__dev_surface/seed-archive',
  ]) {
    for (const headers of [
      { Origin: 'null' },
      { Origin: 'https://unrelated.example' },
      { 'Sec-Fetch-Site': 'cross-site' },
    ]) {
      const blocked = await fetch(server.origin + seedPath, { headers });
      expect(blocked.status, `${seedPath} ${JSON.stringify(headers)}`).toBe(403);
      expect(blocked.headers.get('access-control-allow-origin')).toBeNull();
    }
    expect((await fetch(server.origin + seedPath, { method: 'POST' })).status).toBe(405);
  }
});

it('refuses --seed-archive in source/harness modes, with --fixture, or with invalid files', async () => {
  const { distDir } = await createProdDistFixture(root);
  const validZip = join(root, 'valid.zip');
  const emptyZip = join(root, 'empty.zip');
  const nonZip = join(root, 'other.txt');
  await writeFile(validZip, 'zip bytes');
  await writeFile(emptyZip, '');
  await writeFile(nonZip, 'not zip');
  const digest = createHash('sha256').update('zip bytes').digest('hex');

  await expect(
    start({ mode: 'source', seedArchive: validZip, seedArchiveDigest: digest })
  ).rejects.toThrow('--seed-archive requires built production dist mode');

  await expect(start({ seedArchive: validZip, seedArchiveDigest: digest })).rejects.toThrow(
    'Harness built dev surface does not support --seed-archive'
  );

  await expect(
    start({
      buildDir: distDir,
      profile: 'gallery-editor',
      fixture: validZip,
      fixtureDigest: digest,
      seedArchive: validZip,
      seedArchiveDigest: digest,
    })
  ).rejects.toThrow('--seed-archive cannot be combined with --fixture');

  await expect(
    start({ buildDir: distDir, profile: 'gallery-editor', seedArchive: validZip })
  ).rejects.toThrow('requires a SHA-256 digest');

  await expect(
    start({
      buildDir: distDir,
      profile: 'gallery-editor',
      seedArchive: emptyZip,
      seedArchiveDigest: digest,
    })
  ).rejects.toThrow('size must be between');

  await expect(
    start({
      buildDir: distDir,
      profile: 'gallery-editor',
      seedArchive: nonZip,
      seedArchiveDigest: digest,
    })
  ).rejects.toThrow('must be a .zip file');
});

it('validates prod-seed config, digest, idempotent reopen, stale-marker recovery, and safe failure', async () => {
  const bytes = new TextEncoder().encode('synthetic showcase archive');
  const digest = createHash('sha256').update(bytes).digest('hex');
  const blob = new Blob([bytes], { type: 'application/zip' });
  const config = parseProdSeedConfig({
    archiveUrl: '/__dev_surface/seed-archive',
    archiveDigest: digest,
    locale: 'ru',
    theme: 'dark',
    targetRoute: '/apps/extension/src/gallery/index.html',
    manifest: { manifest_version: 3 },
  });

  expect(() => parseProdSeedConfig({ ...config, archiveUrl: '/__dev_surface/other.zip' })).toThrow(
    'archive endpoint is invalid'
  );
  expect(() => parseProdSeedConfig({ ...config, targetRoute: 'https://evil.example/' })).toThrow(
    'target route is invalid'
  );
  expect(buildSeedTargetUrl(config.targetRoute, 'demo-project-1', 'http://127.0.0.1:4188')).toBe(
    'http://127.0.0.1:4188/apps/extension/src/gallery/index.html?mode=edit&mediaId=demo-project-1'
  );

  await expect(verifyProdSeedArchiveDigest(blob, digest)).resolves.toBeUndefined();
  await expect(verifyProdSeedArchiveDigest(blob, '0'.repeat(64))).rejects.toThrow(
    'seed archive changed'
  );

  // 1. First-time import (or after project deletion despite any stale localStorage state):
  //    canonical storage is empty -> runs canonical skip import -> redirects to restored mediaId.
  const redirects: string[] = [];
  let storageItems: Array<{
    id: string;
    backupRootKey: string;
    kind: 'video-review' | 'video-media';
  }> = [];
  const importSkip = vi.fn(async () => {
    storageItems = [
      {
        id: 'showcase-review-1',
        backupRootKey: 'media:library-item:showcase-review-1',
        kind: 'video-review',
      },
    ];
    return {
      committedRoots: ['media:library-item:showcase-review-1'],
      skippedRoots: [],
    };
  });
  const firstRun = await executeProdSeed(config, 'http://127.0.0.1:4188', {
    prepareAdapters: vi.fn(),
    fetchArchive: async () => blob,
    verifyDigest: verifyProdSeedArchiveDigest,
    inspectArchive: async () => ({
      rootKeys: ['media:library-item:showcase-review-1'],
      videoReviewRootKeys: ['media:library-item:showcase-review-1'],
    }),
    readGalleryInventory: async () => storageItems,
    importArchiveSkip: importSkip,
    redirect: (url) => redirects.push(url),
  });
  expect(importSkip).toHaveBeenCalledOnce();
  expect(firstRun).toEqual({
    outcome: 'imported',
    selectedId: 'showcase-review-1',
    targetUrl:
      'http://127.0.0.1:4188/apps/extension/src/gallery/index.html?mode=edit&mediaId=showcase-review-1',
  });
  expect(redirects).toEqual([firstRun.targetUrl]);

  // 2. Second click while matching project exists in canonical storage:
  //    reopens existing project directly WITHOUT calling importArchiveSkip (no overwrite/duplicate).
  const secondRun = await executeProdSeed(config, 'http://127.0.0.1:4188', {
    prepareAdapters: vi.fn(),
    fetchArchive: async () => blob,
    verifyDigest: verifyProdSeedArchiveDigest,
    inspectArchive: async () => ({
      rootKeys: ['media:library-item:showcase-review-1'],
      videoReviewRootKeys: ['media:library-item:showcase-review-1'],
    }),
    readGalleryInventory: async () => storageItems,
    importArchiveSkip: importSkip,
    redirect: (url) => redirects.push(url),
  });
  expect(importSkip).toHaveBeenCalledOnce();
  expect(secondRun.outcome).toBe('reopened');
  expect(secondRun.selectedId).toBe('showcase-review-1');

  // 3. Failure when existing identity is unavailable/in Trash (skipped conflict):
  //    throws safe error preserving data and does not redirect.
  const redirectOnFail = vi.fn();
  await expect(
    executeProdSeed(config, 'http://127.0.0.1:4188', {
      prepareAdapters: vi.fn(),
      fetchArchive: async () => blob,
      verifyDigest: verifyProdSeedArchiveDigest,
      inspectArchive: async () => ({
        rootKeys: ['media:library-item:trashed-id'],
        videoReviewRootKeys: ['media:library-item:trashed-id'],
      }),
      readGalleryInventory: async () => [],
      importArchiveSkip: async () => ({
        committedRoots: ['media:library-item:trashed-id'],
        skippedRoots: ['media:library-item:trashed-id'],
      }),
      redirect: redirectOnFail,
    })
  ).rejects.toThrow('Existing local data remains preserved');
  expect(redirectOnFail).not.toHaveBeenCalled();
});

it('requires exact linked project P when source S or another workspace Q on S exists locally', async () => {
  const bytes = new TextEncoder().encode('linked v6 showcase archive');
  const digest = createHash('sha256').update(bytes).digest('hex');
  const blob = new Blob([bytes], { type: 'application/zip' });
  const config = parseProdSeedConfig({
    archiveUrl: '/__dev_surface/seed-archive',
    archiveDigest: digest,
    locale: 'en',
    theme: 'dark',
    targetRoute: '/apps/extension/src/gallery/index.html',
    manifest: { manifest_version: 3 },
  });
  const origin = 'http://127.0.0.1:4188';
  const sourceMedia = {
    id: 'source-video-S',
    mimeType: 'video/mp4',
    source: { kind: 'stored-asset' as const, assetId: 'asset-S' },
    savedIndependently: true,
  };
  const projectP = { aggregateId: 'linked-project-P', sourceMediaId: sourceMedia.id };
  const projectQ = { aggregateId: 'aaa-other-project-Q', sourceMediaId: sourceMedia.id };
  const linkedInspection = {
    rootKeys: [
      `media:library-item:${sourceMedia.id}`,
      `media:library-item:${projectP.aggregateId}`,
    ],
    videoReviewRootKeys: [`media:library-item:${projectP.aggregateId}`],
  };

  // 1. Existing source S only: pre-import does NOT reopen S; canonical skip imports and selects P.
  {
    const media = [sourceMedia];
    const reviews: Array<{ aggregateId: string; sourceMediaId?: string }> = [];
    const redirects: string[] = [];
    const importSkip = vi.fn(async () => {
      reviews.push(projectP);
      return {
        committedRoots: [`media:library-item:${projectP.aggregateId}`],
        skippedRoots: [`media:library-item:${sourceMedia.id}`],
      };
    });
    const result = await executeProdSeed(config, origin, {
      prepareAdapters: vi.fn(),
      fetchArchive: async () => blob,
      verifyDigest: verifyProdSeedArchiveDigest,
      inspectArchive: async () => linkedInspection,
      readGalleryInventory: async () =>
        buildSeedGalleryCandidates(media, reviews, legacyQuickEditProjectId),
      importArchiveSkip: importSkip,
      redirect: (url) => redirects.push(url),
    });
    expect(importSkip).toHaveBeenCalledOnce();
    expect(result).toEqual({
      outcome: 'imported',
      selectedId: projectP.aggregateId,
      targetUrl: `${origin}/apps/extension/src/gallery/index.html?mode=edit&mediaId=${projectP.aggregateId}`,
    });
    expect(redirects).toEqual([result.targetUrl]);
  }

  // 2. Existing source S + different project Q on S: pre-import does NOT reopen Q or S;
  //    canonical skip imports P; repeated open reopens exact P without calling importSkip again.
  {
    const media = [sourceMedia];
    const reviews: Array<{ aggregateId: string; sourceMediaId?: string }> = [projectQ];
    const initialCandidates = buildSeedGalleryCandidates(media, reviews, legacyQuickEditProjectId);
    expect(initialCandidates.find((entry) => entry.id === projectQ.aggregateId)).toEqual({
      id: projectQ.aggregateId,
      backupRootKey: `media:library-item:${projectQ.aggregateId}`,
      kind: 'video-review',
    });

    const redirects: string[] = [];
    const importSkip = vi.fn(async () => {
      reviews.push(projectP);
      return {
        committedRoots: [`media:library-item:${projectP.aggregateId}`],
        skippedRoots: [`media:library-item:${sourceMedia.id}`],
      };
    });
    const ports = {
      prepareAdapters: vi.fn(),
      fetchArchive: async () => blob,
      verifyDigest: verifyProdSeedArchiveDigest,
      inspectArchive: async () => linkedInspection,
      readGalleryInventory: async () =>
        buildSeedGalleryCandidates(media, reviews, legacyQuickEditProjectId),
      importArchiveSkip: importSkip,
      redirect: (url: string) => redirects.push(url),
    };

    const imported = await executeProdSeed(config, origin, ports);
    expect(importSkip).toHaveBeenCalledOnce();
    expect(imported.outcome).toBe('imported');
    expect(imported.selectedId).toBe(projectP.aggregateId);

    const reopened = await executeProdSeed(config, origin, ports);
    expect(importSkip).toHaveBeenCalledOnce();
    expect(reopened.outcome).toBe('reopened');
    expect(reopened.selectedId).toBe(projectP.aggregateId);
    expect(redirects).toEqual([imported.targetUrl, reopened.targetUrl]);
  }

  // 3. Skipped Trash/conflict where P is missing while S and Q exist:
  //    must fail with safe error and NEVER fall back to S or Q.
  {
    const media = [sourceMedia];
    const reviews: Array<{ aggregateId: string; sourceMediaId?: string }> = [projectQ];
    const redirectOnFail = vi.fn();
    await expect(
      executeProdSeed(config, origin, {
        prepareAdapters: vi.fn(),
        fetchArchive: async () => blob,
        verifyDigest: verifyProdSeedArchiveDigest,
        inspectArchive: async () => linkedInspection,
        readGalleryInventory: async () =>
          buildSeedGalleryCandidates(media, reviews, legacyQuickEditProjectId),
        importArchiveSkip: async () => ({
          committedRoots: [],
          skippedRoots: [
            `media:library-item:${sourceMedia.id}`,
            `media:library-item:${projectP.aggregateId}`,
          ],
        }),
        redirect: redirectOnFail,
      })
    ).rejects.toThrow('unavailable or in Trash');
    expect(redirectOnFail).not.toHaveBeenCalled();
  }

  // 4. Partial recovery and retry: attempt 1 commits S while P is skipped/missing -> fails without
  //    redirecting to S; attempt 2 retries with S already local -> imports P and redirects to P.
  {
    const media: Array<typeof sourceMedia> = [];
    const reviews: Array<{ aggregateId: string; sourceMediaId?: string }> = [];
    const redirects: string[] = [];
    let attempt = 0;
    const importSkip = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) {
        media.push(sourceMedia);
        return {
          committedRoots: [`media:library-item:${sourceMedia.id}`],
          skippedRoots: [`media:library-item:${projectP.aggregateId}`],
        };
      }
      reviews.push(projectP);
      return {
        committedRoots: [`media:library-item:${projectP.aggregateId}`],
        skippedRoots: [`media:library-item:${sourceMedia.id}`],
      };
    });
    const ports = {
      prepareAdapters: vi.fn(),
      fetchArchive: async () => blob,
      verifyDigest: verifyProdSeedArchiveDigest,
      inspectArchive: async () => linkedInspection,
      readGalleryInventory: async () =>
        buildSeedGalleryCandidates(media, reviews, legacyQuickEditProjectId),
      importArchiveSkip: importSkip,
      redirect: (url: string) => redirects.push(url),
    };

    await expect(executeProdSeed(config, origin, ports)).rejects.toThrow('unavailable or in Trash');
    expect(redirects).toEqual([]);
    expect(media).toHaveLength(1);

    const recovered = await executeProdSeed(config, origin, ports);
    expect(importSkip).toHaveBeenCalledTimes(2);
    expect(recovered.outcome).toBe('imported');
    expect(recovered.selectedId).toBe(projectP.aggregateId);
    expect(redirects).toEqual([recovered.targetUrl]);
  }
});

it('maps canonical legacy quick-edit identity only and prevents unrelated workspaces from preempting it', async () => {
  const bytes = new TextEncoder().encode('legacy unlinked showcase archive');
  const digest = createHash('sha256').update(bytes).digest('hex');
  const blob = new Blob([bytes], { type: 'application/zip' });
  const config = parseProdSeedConfig({
    archiveUrl: '/__dev_surface/seed-archive',
    archiveDigest: digest,
    locale: 'en',
    theme: 'dark',
    targetRoute: '/apps/extension/src/gallery/index.html',
    manifest: { manifest_version: 3 },
  });
  const origin = 'http://127.0.0.1:4188';
  const legacySource = {
    id: 'recording:legacy-showcase-1',
    mimeType: 'video/webm',
    source: { kind: 'recording' as const, recordingId: 'legacy-showcase-1' },
    savedIndependently: false,
  };
  const canonicalLegacyId = legacyQuickEditProjectId(legacySource);
  const independentWorkspace = {
    aggregateId: 'aaa-independent-workspace',
    sourceMediaId: legacySource.id,
  };
  const canonicalLegacyWorkspace = {
    aggregateId: canonicalLegacyId,
    sourceMediaId: legacySource.id,
  };
  const legacyInspection = {
    rootKeys: [`media:library-item:${legacySource.id}`],
    videoReviewRootKeys: [],
  };

  // Independent workspace on S does NOT get legacySourceBackupRootKey and does NOT preempt import.
  const media = [{ ...legacySource }];
  const reviews: Array<{ aggregateId: string; sourceMediaId?: string }> = [independentWorkspace];
  const beforeImportCandidates = buildSeedGalleryCandidates(
    media,
    reviews,
    legacyQuickEditProjectId
  );
  expect(beforeImportCandidates).toEqual([
    {
      id: independentWorkspace.aggregateId,
      backupRootKey: `media:library-item:${independentWorkspace.aggregateId}`,
      kind: 'video-review',
    },
  ]);

  const redirects: string[] = [];
  const importSkip = vi.fn(async () => {
    media[0] = { ...legacySource, savedIndependently: true };
    reviews.push(canonicalLegacyWorkspace);
    return {
      committedRoots: [`media:library-item:${legacySource.id}`],
      skippedRoots: [],
    };
  });
  const ports = {
    prepareAdapters: vi.fn(),
    fetchArchive: async () => blob,
    verifyDigest: verifyProdSeedArchiveDigest,
    inspectArchive: async () => legacyInspection,
    readGalleryInventory: async () =>
      buildSeedGalleryCandidates(media, reviews, legacyQuickEditProjectId),
    importArchiveSkip: importSkip,
    redirect: (url: string) => redirects.push(url),
  };

  const imported = await executeProdSeed(config, origin, ports);
  expect(importSkip).toHaveBeenCalledOnce();
  expect(imported.outcome).toBe('imported');
  expect(imported.selectedId).toBe(canonicalLegacyId);

  // Repeated open reopens exact canonical legacy project even though aaa-independent-workspace
  // sorts earlier lexicographically and the source media S is visible.
  const reopened = await executeProdSeed(config, origin, ports);
  expect(importSkip).toHaveBeenCalledOnce();
  expect(reopened.outcome).toBe('reopened');
  expect(reopened.selectedId).toBe(canonicalLegacyId);
  expect(redirects).toEqual([imported.targetUrl, reopened.targetUrl]);
});

async function withBrowserWindow(
  initialChrome: unknown,
  run: (win: Record<string, unknown>) => Promise<void>
): Promise<void> {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const win: Record<string, unknown> = {};
  if (initialChrome !== undefined) {
    win['chrome'] = initialChrome;
  }
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: win,
  });
  clearStoredItems();
  try {
    await run(win);
  } finally {
    clearStoredItems();
    if (originalWindow) {
      Object.defineProperty(globalThis, 'window', originalWindow);
    } else {
      delete (globalThis as Record<string, unknown>)['window'];
    }
  }
}

it('preserves a real chrome runtime and avoids seeding storage on early exit', async () => {
  const realManifest = { manifest_version: 3, name: 'Real Extension' };
  const realChrome = {
    runtime: {
      id: 'real-extension-id',
      getManifest: () => realManifest,
    },
  };

  await withBrowserWindow(realChrome, async (win) => {
    installProdChromeShim({
      manifest: { manifest_version: 3, name: 'Shim Extension' },
      resolveRuntimeResponse: () => ({ overridden: true }),
      storageSeed: { 'sniptale-locale-preference': 'ru' },
    });

    expect(win['chrome']).toBe(realChrome);
    expect((win['chrome'] as typeof realChrome).runtime.getManifest()).toBe(realManifest);
    expect(getStoredItemsSnapshot()).toEqual({});
  });
});

it('installs shim for absent or partial chrome, cloning manifest and options', async () => {
  const sourceManifest = {
    manifest_version: 3,
    name: 'Sniptale',
    nested: { mode: 'prod' },
  };

  // 1. Absent chrome with injected runtime response and storage seed (adapter path).
  await withBrowserWindow(undefined, async (win) => {
    installProdChromeShim({
      manifest: sourceManifest,
      resolveRuntimeResponse: (message) =>
        typeof message === 'object' &&
        message !== null &&
        (message as Record<string, unknown>)['type'] === 'KNOWN'
          ? { success: true, source: 'adapter' }
          : undefined,
      storageSeed: {
        'sniptale-locale-preference': 'ru',
        'sniptale-theme-preference': 'dark',
      },
    });

    const installed = win['chrome'] as typeof chrome;
    expect(installed).toBeDefined();
    const firstManifest = installed.runtime.getManifest() as unknown as {
      name: string;
      nested: { mode: string };
    };
    expect(firstManifest).toEqual(sourceManifest);
    firstManifest.nested.mode = 'mutated';
    expect(sourceManifest.nested.mode).toBe('prod');
    expect(
      (installed.runtime.getManifest() as unknown as { nested: { mode: string } }).nested.mode
    ).toBe('prod');

    await expect(installed.runtime.sendMessage({ type: 'KNOWN' })).resolves.toEqual({
      success: true,
      source: 'adapter',
    });
    await expect(installed.runtime.sendMessage({ type: 'UNHANDLED' })).resolves.toEqual({
      success: true,
    });
    await expect(
      installed.storage.local.get(['sniptale-locale-preference', 'sniptale-theme-preference'])
    ).resolves.toEqual({
      'sniptale-locale-preference': 'ru',
      'sniptale-theme-preference': 'dark',
    });
  });

  // 2. Partial chrome without runtime.id, without custom runtime response or storage seed (seed path).
  const partialChrome: Record<string, unknown> = {
    existingMarker: 'keep-me',
    runtime: {},
  };
  await withBrowserWindow(partialChrome, async (win) => {
    installProdChromeShim({ manifest: null });

    expect(win['chrome']).toBe(partialChrome);
    expect(partialChrome['existingMarker']).toBe('keep-me');
    const installed = win['chrome'] as typeof chrome;
    expect(typeof installed.runtime.getManifest).toBe('function');
    await expect(installed.runtime.sendMessage({ type: 'GET_RECORDING_STATE' })).resolves.toEqual({
      success: true,
    });
    await expect(installed.storage.local.get(null)).resolves.toEqual({});
    await installed.storage.local.set({ seededLater: 'ok' });
    await expect(installed.storage.local.get('seededLater')).resolves.toEqual({
      seededLater: 'ok',
    });
  });
});
