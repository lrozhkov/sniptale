import { createReadStream } from 'node:fs';
import { access, readFile, realpath, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { SURFACE_PROFILES } from './profiles.mjs';

const launcherPath = '/tooling/test/harness/dev-surface.html';
const prodGalleryRoute = '/apps/extension/src/gallery/index.html';
const prodAdapterPath = '/__dev_surface/adapter.js';
const prodAdapterSourcePath = fileURLToPath(new URL('./prod-adapter.ts', import.meta.url));
const prodSeedRoute = '/__dev_surface/seed';
const prodSeedScriptPath = '/__dev_surface/seed.js';
const prodSeedConfigPath = '/__dev_surface/seed-config';
const prodSeedArchivePath = '/__dev_surface/seed-archive';
const prodSeedSourcePath = fileURLToPath(new URL('./prod-seed.ts', import.meta.url));
const maxSeedArchiveBytes = 64 * 1024 * 1024;
const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const prodDistProfiles = new Set(['gallery-editor', 'library']);
const profileNames = new Set(Object.keys(SURFACE_PROFILES));
const pageProfiles = new Map(
  Object.entries(SURFACE_PROFILES).map(([name, profile]) => [profile.route, name])
);
const contentTypes = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.map', 'application/json; charset=utf-8'],
  ['.wasm', 'application/wasm'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.woff2', 'font/woff2'],
  ['.woff', 'font/woff'],
  ['.ttf', 'font/ttf'],
  ['.mp4', 'video/mp4'],
  ['.webm', 'video/webm'],
  ['.wav', 'audio/wav'],
  ['.mp3', 'audio/mpeg'],
  ['.ogg', 'audio/ogg'],
  ['.zip', 'application/zip'],
]);

function isWithin(root, path) {
  const offset = relative(root, path);
  return (
    offset === '' || (!isAbsolute(offset) && offset !== '..' && !offset.startsWith(`..${sep}`))
  );
}

function admitOptions(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options))
    throw new Error('Dev surface options must be an object.');
  if (typeof options.root !== 'string' || !isAbsolute(options.root))
    throw new Error('Dev surface root must be an absolute path.');
  if (!['source', 'built'].includes(options.mode))
    throw new Error('Dev surface mode must be source or built.');
  if (!Number.isInteger(options.port) || options.port < 0 || options.port > 65535)
    throw new Error('Dev surface port must be an integer from 0 through 65535.');
  if (!profileNames.has(options.profile)) throw new Error('Unknown dev surface profile.');
  if (typeof options.token !== 'string' || options.token.length < 16)
    throw new Error('Dev surface token must contain at least 16 characters.');
  for (const name of ['fixture', 'buildDir', 'seedArchive']) {
    if (
      options[name] !== undefined &&
      (typeof options[name] !== 'string' || !isAbsolute(options[name]))
    )
      throw new Error(`Dev surface ${name} must be an absolute path.`);
  }
  if (options.fixture && !/^(?:sha256:)?[a-f0-9]{64}$/u.test(options.fixtureDigest ?? ''))
    throw new Error('Dev surface fixture requires a SHA-256 digest.');
  if (options.seedArchive && !/^(?:sha256:)?[a-f0-9]{64}$/u.test(options.seedArchiveDigest ?? ''))
    throw new Error('Dev surface seed archive requires a SHA-256 digest.');
  if (options.seedArchive && options.mode !== 'built')
    throw new Error('Dev surface --seed-archive requires built production dist mode.');
  if (options.seedArchive && options.fixture)
    throw new Error('Dev surface --seed-archive cannot be combined with --fixture.');
  for (const name of ['id', 'locale', 'theme']) {
    if (options[name] !== undefined && typeof options[name] !== 'string')
      throw new Error(`Dev surface ${name} must be a string.`);
  }
}

function send(response, status, body, type = 'text/plain; charset=utf-8') {
  if (status === 403) response.removeHeader('Access-Control-Allow-Origin');
  response.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  response.end(body);
}

function sendJson(response, status, value) {
  send(response, status, JSON.stringify(value), 'application/json; charset=utf-8');
}

function requestPath(request) {
  const path = decodeURIComponent((request.url ?? '/').split(/[?#]/u, 1)[0]);
  if (!path.startsWith('/') || /[\\\0]/u.test(path) || /(?:^|\/)\.{1,2}(?:\/|$)/u.test(path))
    return null;
  const optimizedDependency =
    path.startsWith('/.tmp/dev-surface/vite-cache/deps/') &&
    ['.js', '.map'].includes(extname(path));
  if (!optimizedDependency && path.split('/').some((part) => part.startsWith('.'))) return null;
  return path;
}

function isPage(path) {
  return (
    path === '/' ||
    path === launcherPath ||
    path === '/apps/extension/src/gallery/index.html' ||
    pageProfiles.has(path)
  );
}

function chooseProfile(request, url, origin, initialProfile) {
  let page = new URL('/', origin);
  const location = url.searchParams.get('page') ?? request.headers.referer;
  if (location) {
    page = new URL(location, origin);
    if (page.origin !== origin && page.origin !== origin.replace('127.0.0.1', 'localhost'))
      throw new Error('Invalid dev surface page origin.');
  }
  const selected =
    url.searchParams.get('profile') ??
    url.searchParams.get('surface') ??
    page.searchParams.get('profile') ??
    page.searchParams.get('surface');
  if (selected !== null) {
    if (!profileNames.has(selected)) throw new Error('Unknown dev surface profile.');
    return selected;
  }
  if (page.pathname === '/apps/extension/src/gallery/index.html')
    return page.searchParams.get('mode') === 'edit' ? 'gallery-editor' : 'library';
  return pageProfiles.get(page.pathname) ?? initialProfile;
}

async function serveFile(request, response, file, root) {
  let canonical;
  try {
    canonical = await realpath(file);
  } catch {
    send(response, 404, 'Not found');
    return;
  }
  if (!isWithin(root, canonical)) {
    send(response, 403, 'Forbidden');
    return;
  }
  const info = await stat(canonical);
  if (!info.isFile()) {
    send(response, 404, 'Not found');
    return;
  }
  const sandboxAsset = ['.js', '.mjs', '.wasm', '.woff', '.woff2', '.ttf'].includes(
    extname(canonical)
  );
  response.writeHead(200, {
    'content-type': contentTypes.get(extname(canonical)) ?? 'application/octet-stream',
    'content-length': info.size,
    ...(sandboxAsset ? { Vary: 'Origin' } : {}),
    ...(sandboxAsset && request.headers.origin === 'null'
      ? {
          'Access-Control-Allow-Origin': 'null',
          'Cross-Origin-Resource-Policy': 'cross-origin',
        }
      : {}),
  });
  if (request.method === 'HEAD') {
    response.end();
    return;
  }
  await pipeline(createReadStream(canonical), response);
}

function extractSingleModuleScript(html) {
  const matches = [];
  const pattern = /<script\b([^>]*)>\s*<\/script>/giu;
  for (const match of html.matchAll(pattern)) {
    const attributes = match[1] ?? '';
    if (!/\btype\s*=\s*["']module["']/iu.test(attributes)) continue;
    const srcMatch = /\bsrc\s*=\s*["']([^"']+)["']/iu.exec(attributes);
    if (!srcMatch?.[1]) continue;
    matches.push({ tag: match[0], src: srcMatch[1] });
  }
  return matches.length === 1 ? matches[0] : null;
}

async function prepareProdHtml(buildRoot, route) {
  let canonical;
  try {
    canonical = await realpath(resolve(buildRoot, route.slice(1)));
  } catch {
    throw new Error(`Production dist page is missing: ${route}. Run npm run build.`);
  }
  if (!isWithin(buildRoot, canonical) || !(await stat(canonical)).isFile())
    throw new Error(`Production dist page is invalid: ${route}. Run npm run build.`);
  const rawHtml = await readFile(canonical, 'utf8');
  const script = extractSingleModuleScript(rawHtml);
  if (!script)
    throw new Error(`Production dist page ${route} must contain a single module entry script.`);
  const entryPath = new URL(script.src, `http://127.0.0.1${route}`).pathname;
  if (
    !entryPath.startsWith('/assets/') ||
    !entryPath.endsWith('.js') ||
    entryPath.includes('/harness-assets/')
  )
    throw new Error(`Production dist entry module is invalid: ${entryPath}.`);
  let entryCanonical;
  try {
    entryCanonical = await realpath(resolve(buildRoot, entryPath.slice(1)));
  } catch {
    throw new Error(`Production dist entry module is missing: ${entryPath}. Run npm run build.`);
  }
  if (!isWithin(buildRoot, entryCanonical) || !(await stat(entryCanonical)).isFile())
    throw new Error(`Production dist entry module is invalid: ${entryPath}.`);
  return {
    entryPath,
    html: rawHtml.replace(
      script.tag,
      `<script type="module" src="${prodAdapterPath}" data-sniptale-entry="${entryPath}"></script>`
    ),
  };
}

async function compileProdAdapter() {
  try {
    await access(prodAdapterSourcePath);
  } catch {
    throw new Error('Production dev surface adapter source is missing.');
  }
  const { build } = await import('esbuild');
  const result = await build({
    absWorkingDir: repoRoot,
    entryPoints: [prodAdapterSourcePath],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    target: 'es2024',
    metafile: true,
  });
  const output = result.outputFiles?.[0]?.text;
  if (!output) throw new Error('Production dev surface adapter compilation produced no output.');
  const appInputs = Object.keys(result.metafile?.inputs ?? {}).filter(
    (input) => input.startsWith('apps/extension/src/') || input.includes('/apps/extension/src/')
  );
  if (appInputs.length > 0)
    throw new Error(
      `Production dev surface adapter must not bundle app sources: ${appInputs.join(', ')}.`
    );
  return output;
}

async function compileProdSeed() {
  try {
    await access(prodSeedSourcePath);
  } catch {
    throw new Error('Production dev surface seed source is missing.');
  }
  const { build } = await import('esbuild');
  const exactAliases = new Map([
    ['jszip', resolve(repoRoot, 'node_modules/jszip/lib/index.js')],
    ['readable-stream', resolve(repoRoot, 'tooling/build/shims/readable-stream-browser-empty.cjs')],
    ['setimmediate', resolve(repoRoot, 'tooling/build/shims/set-immediate-function-only.cjs')],
    ['zod', resolve(repoRoot, 'tooling/build/shims/zod-jitless.ts')],
  ]);
  const seedDefine = {
    __TRACE_MESSAGES__: 'false',
    __SNIPTALE_SECURITY_E2E__: 'false',
    __SNIPTALE_TRACE_WS_URL__: '""',
    __ENABLE_DESIGN_SYSTEM__: 'false',
    'globalThis.__SNIPTALE_RELEASE_BUILD__': 'false',
    __SNIPTALE_CONTENT_RUNTIME_BUILD_ID__: '"dev-surface"',
  };
  const exactAliasPlugin = {
    name: 'sniptale:prod-seed-exact-aliases',
    setup(pluginBuild) {
      pluginBuild.onResolve({ filter: /^(?:jszip|readable-stream|setimmediate|zod)$/ }, (args) => {
        const target = exactAliases.get(args.path);
        return target ? { path: target } : null;
      });
    },
  };
  const inlineWorkerPlugin = {
    name: 'sniptale:prod-seed-inline-worker',
    setup(pluginBuild) {
      pluginBuild.onResolve({ filter: /\?worker(?:&inline)?$/ }, async (args) => {
        if (!args.path.endsWith('?worker&inline')) {
          return {
            errors: [
              {
                text: `Unsupported non-inline worker import in production seed bundle: ${args.path}`,
              },
            ],
          };
        }
        const resolved = await pluginBuild.resolve(args.path.replace(/\?worker&inline$/u, ''), {
          kind: args.kind,
          resolveDir: args.resolveDir,
        });
        if (resolved.errors.length > 0) return { errors: resolved.errors };
        return { namespace: 'sniptale-prod-seed-inline-worker', path: resolved.path };
      });
      pluginBuild.onLoad(
        { filter: /.*/, namespace: 'sniptale-prod-seed-inline-worker' },
        async (args) => {
          const workerResult = await build({
            absWorkingDir: repoRoot,
            entryPoints: [args.path],
            bundle: true,
            write: false,
            format: 'iife',
            platform: 'browser',
            target: 'es2024',
            plugins: [exactAliasPlugin],
            define: seedDefine,
          });
          const workerCode = workerResult.outputFiles?.[0]?.text;
          if (!workerCode) {
            throw new Error(
              `Production dev surface inline worker compilation produced no output: ${args.path}`
            );
          }
          return {
            contents: [
              `const jsContent = ${JSON.stringify(workerCode)};`,
              'export default function WorkerWrapper(options) {',
              "  const blob = new Blob([jsContent], { type: 'text/javascript;charset=utf-8' });",
              '  const url = URL.createObjectURL(blob);',
              '  try {',
              '    return new Worker(url, { name: options?.name });',
              '  } finally {',
              '    URL.revokeObjectURL(url);',
              '  }',
              '}',
            ].join('\n'),
            loader: 'js',
          };
        }
      );
    },
  };
  const result = await build({
    absWorkingDir: repoRoot,
    entryPoints: [prodSeedSourcePath],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    target: 'es2024',
    plugins: [exactAliasPlugin, inlineWorkerPlugin],
    define: seedDefine,
  });
  const output = result.outputFiles?.[0]?.text;
  if (!output) throw new Error('Production dev surface seed compilation produced no output.');
  return output;
}

function buildProdSeedHtml(locale, theme) {
  const safeLocale = locale === 'ru' ? 'ru' : 'en';
  const safeTheme = theme === 'light' ? 'light' : 'dark';
  const title = safeLocale === 'ru' ? 'Sniptale — загрузка проекта' : 'Sniptale Showcase Seed';
  const heading = safeLocale === 'ru' ? 'Демо-проект Sniptale' : 'Sniptale Showcase Seed';
  const initialStatus =
    safeLocale === 'ru' ? 'Подготовка демонстрационного проекта…' : 'Preparing showcase project…';
  return [
    '<!doctype html>',
    `<html lang="${safeLocale}" data-theme="${safeTheme}">`,
    '  <head>',
    '    <meta charset="utf-8" />',
    '    <meta name="viewport" content="width=device-width, initial-scale=1" />',
    `    <title>${title}</title>`,
    '    <style>',
    '      :root { color-scheme: dark light; font-family: system-ui, -apple-system, sans-serif; }',
    '      body { margin: 0; min-height: 100vh; display: grid; place-items: center; ' +
      'background: #111318; color: #f3f4f6; }',
    '      html[data-theme="light"] body { background: #f8fafc; color: #111827; }',
    '      main { max-width: 520px; padding: 24px; border-radius: 12px; border: 1px solid rgba(148,163,184,0.28); }',
    '      h1 { margin: 0 0 12px; font-size: 18px; }',
    '      p { margin: 0 0 16px; line-height: 1.5; }',
    '      .actions { display: flex; gap: 12px; align-items: center; }',
    '      button, a { font: inherit; padding: 8px 14px; border-radius: 8px; text-decoration: none; }',
    '      button { cursor: pointer; border: 1px solid rgba(148,163,184,0.4); background: #2563eb; color: #fff; }',
    '      a { color: inherit; border: 1px solid rgba(148,163,184,0.4); }',
    '    </style>',
    '  </head>',
    '  <body>',
    '    <main data-sniptale-prod-seed>',
    `      <h1>${heading}</h1>`,
    `      <p id="dev-surface-seed-status" role="status">${initialStatus}</p>`,
    '      <div id="dev-surface-seed-actions" class="actions" hidden></div>',
    '    </main>',
    `    <script type="module" src="${prodSeedScriptPath}"></script>`,
    '  </body>',
    '</html>',
  ].join('\n');
}

async function resolveBuiltTarget(buildRoot, options) {
  try {
    await access(resolve(buildRoot, launcherPath.slice(1)));
    if (options.seedArchive)
      throw new Error(
        'Harness built dev surface does not support --seed-archive. Use --fixture or a production dist build.'
      );
    return { kind: 'harness' };
  } catch (error) {
    if (error instanceof Error && error.message.includes('--seed-archive')) throw error;
    // Fall through to check whether buildRoot is a production dist directory.
  }
  try {
    await access(resolve(buildRoot, 'manifest.json'));
  } catch {
    throw new Error('Built dev surface is missing. Run npm run qa:e2e:build.');
  }
  if (options.fixture)
    throw new Error(
      'Production dist dev surface does not support --fixture. Import archives in the Gallery UI or use --mode source.'
    );
  if (!prodDistProfiles.has(options.profile)) {
    const supported = [...prodDistProfiles].join(', ');
    throw new Error(
      `Profile ${options.profile} is not supported in production dist mode. ` +
        `Supported profiles: ${supported}.`
    );
  }
  let manifest;
  try {
    const parsed = JSON.parse(await readFile(resolve(buildRoot, 'manifest.json'), 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      throw new Error('Manifest is not an object.');
    manifest = parsed;
  } catch {
    throw new Error('Production dist manifest.json is invalid. Run npm run build.');
  }
  const { html: galleryHtml } = await prepareProdHtml(buildRoot, prodGalleryRoute);
  const adapterCode = await compileProdAdapter();
  const extensionPagesCsp =
    typeof manifest.content_security_policy?.extension_pages === 'string' &&
    manifest.content_security_policy.extension_pages.trim().length > 0
      ? manifest.content_security_policy.extension_pages.trim()
      : null;
  let seed = null;
  if (options.seedArchive) {
    let archivePath;
    try {
      archivePath = await realpath(options.seedArchive);
    } catch {
      throw new Error('Dev surface seed archive is missing.');
    }
    const seedInfo = await stat(archivePath);
    if (!seedInfo.isFile() || extname(archivePath).toLowerCase() !== '.zip')
      throw new Error('Dev surface seed archive must be a .zip file.');
    if (seedInfo.size <= 0 || seedInfo.size > maxSeedArchiveBytes)
      throw new Error(
        `Dev surface seed archive size must be between 1 byte and ${maxSeedArchiveBytes} bytes.`
      );
    const code = await compileProdSeed();
    const html = buildProdSeedHtml(options.locale, options.theme);
    seed = {
      archivePath,
      archiveDigest: options.seedArchiveDigest,
      html,
      code,
    };
  }
  return { kind: 'dist', manifest, galleryHtml, adapterCode, extensionPagesCsp, seed };
}

/** Start one loopback UI stand and retain ownership of its HTTP, Vite, and sandbox resources. */
export async function startSurfaceServer(options) {
  admitOptions(options);
  const root = await realpath(options.root);
  let buildRoot;
  let builtTarget;
  if (options.mode === 'built') {
    try {
      buildRoot = await realpath(options.buildDir ?? resolve(root, '.tmp/e2e-builds/test'));
    } catch {
      throw new Error('Built dev surface is missing. Run npm run qa:e2e:build.');
    }
    builtTarget = await resolveBuiltTarget(buildRoot, options);
  }
  if (options.fixture && !(await stat(options.fixture)).isFile())
    throw new Error('Dev surface fixture is not a file.');
  let origin = '';
  let actualPort = options.port;
  let server;
  let vite;
  let closing;
  const close = () => {
    closing ??= vite
      ? vite.close()
      : new Promise((done, reject) => server.close((error) => (error ? reject(error) : done())));
    return closing;
  };
  const handle = async (request, response, next) => {
    response.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    response.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    let path;
    try {
      path = requestPath(request);
    } catch {
      send(response, 400, 'Invalid request path');
      return;
    }
    if (path === null) {
      send(response, 403, 'Forbidden');
      return;
    }
    const host = request.headers.host;
    if (host !== `127.0.0.1:${actualPort}` && host !== `localhost:${actualPort}`) {
      send(response, 403, 'Forbidden host');
      return;
    }
    const url = new URL(request.url ?? '/', origin);
    const managementRequest = path.startsWith('/__dev_surface/');
    if (options.mode === 'source' || managementRequest) {
      const requestOrigin = request.headers.origin;
      if (
        (requestOrigin &&
          requestOrigin !== origin &&
          requestOrigin !== origin.replace('127.0.0.1', 'localhost')) ||
        request.headers['sec-fetch-site'] === 'cross-site'
      ) {
        send(response, 403, 'Forbidden origin');
        return;
      }
    }
    if (managementRequest) {
      if (request.method === 'POST' && path === '/__dev_surface/stop') {
        if (request.headers.authorization !== `Bearer ${options.token}`) {
          send(response, 403, 'Invalid server token');
          return;
        }
        response.once('finish', () => {
          void close();
        });
        sendJson(response, 200, { stopped: true });
        return;
      }
      if (!['GET', 'HEAD'].includes(request.method)) {
        send(response, 405, 'Method not allowed');
        return;
      }
      if (path === '/__dev_surface/status') {
        sendJson(response, 200, {
          root,
          pid: process.pid,
          mode: options.mode,
          port: actualPort,
          token: options.token,
          fixtureDigest: options.fixtureDigest ?? null,
          ...(builtTarget?.seed ? { seedArchiveDigest: builtTarget.seed.archiveDigest } : {}),
        });
        return;
      }
      if (path === '/__dev_surface/config') {
        let profile;
        try {
          profile = chooseProfile(request, url, origin, options.profile);
        } catch {
          send(response, 400, 'Invalid surface profile or page');
          return;
        }
        if (builtTarget?.kind === 'dist' && !prodDistProfiles.has(profile)) {
          send(response, 400, 'Unsupported production dev surface profile');
          return;
        }
        sendJson(response, 200, {
          profile,
          id: profile === options.profile ? (options.id ?? null) : null,
          locale: options.locale ?? 'en',
          theme: options.theme ?? 'light',
          ...(profile === 'library' && options.libraryDemo === true && options.mode === 'source'
            ? { libraryDemo: true }
            : {}),
          fixtureUrl: options.fixture ? '/__dev_surface/fixture' : null,
          fixtureDigest: options.fixtureDigest ?? null,
          ...(builtTarget?.kind === 'dist' ? { manifest: builtTarget.manifest } : {}),
        });
        return;
      }
      if (path === prodAdapterPath && builtTarget?.kind === 'dist') {
        send(
          response,
          200,
          request.method === 'HEAD' ? '' : builtTarget.adapterCode,
          'text/javascript; charset=utf-8'
        );
        return;
      }
      if (builtTarget?.kind === 'dist' && builtTarget.seed) {
        if (path === prodSeedRoute) {
          response.writeHead(200, {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store',
            'content-security-policy':
              builtTarget.extensionPagesCsp ??
              "default-src 'self'; script-src 'self'; style-src 'unsafe-inline'; " +
                "object-src 'none'; base-uri 'none'; frame-ancestors 'none';",
          });
          response.end(request.method === 'HEAD' ? undefined : builtTarget.seed.html);
          return;
        }
        if (path === prodSeedScriptPath) {
          send(
            response,
            200,
            request.method === 'HEAD' ? '' : builtTarget.seed.code,
            'text/javascript; charset=utf-8'
          );
          return;
        }
        if (path === prodSeedConfigPath) {
          sendJson(response, 200, {
            archiveUrl: prodSeedArchivePath,
            archiveDigest: builtTarget.seed.archiveDigest,
            locale: options.locale ?? 'en',
            theme: options.theme ?? 'dark',
            targetRoute: prodGalleryRoute,
            manifest: builtTarget.manifest,
          });
          return;
        }
        if (path === prodSeedArchivePath) {
          const seedArchiveInfo = await stat(builtTarget.seed.archivePath).catch(() => null);
          if (
            !seedArchiveInfo ||
            !seedArchiveInfo.isFile() ||
            seedArchiveInfo.size <= 0 ||
            seedArchiveInfo.size > maxSeedArchiveBytes
          ) {
            send(response, 404, 'Not found');
            return;
          }
          await serveFile(
            request,
            response,
            builtTarget.seed.archivePath,
            await realpath(resolve(builtTarget.seed.archivePath, '..'))
          );
          return;
        }
      }
      if (path === '/__dev_surface/fixture' && options.fixture) {
        await serveFile(
          request,
          response,
          options.fixture,
          await realpath(resolve(options.fixture, '..'))
        );
        return;
      }
      send(response, 404, 'Not found');
      return;
    }
    if (!['GET', 'HEAD'].includes(request.method)) {
      send(response, 405, 'Method not allowed');
      return;
    }
    if (options.mode === 'source') {
      if (path === '/') {
        const rootProfile =
          url.searchParams.get('profile') ?? url.searchParams.get('surface') ?? options.profile;
        if (rootProfile === 'settings') {
          response.writeHead(302, {
            location: SURFACE_PROFILES.settings.route + url.search,
            'cache-control': 'no-store',
          });
          response.end();
          return;
        }
      }
      if (isPage(path) && path !== SURFACE_PROFILES.settings.route)
        request.url = launcherPath + url.search;
      next();
      return;
    }
    if (builtTarget?.kind === 'dist') {
      if (
        path === '/harness-assets' ||
        path.startsWith('/harness-assets/') ||
        path === '/tooling/test/harness' ||
        path.startsWith('/tooling/test/harness/')
      ) {
        send(response, 404, 'Not found');
        return;
      }
      if (path === '/') {
        response.writeHead(302, {
          location: prodGalleryRoute + url.search,
          'cache-control': 'no-store',
        });
        response.end();
        return;
      }
      if (path === prodGalleryRoute) {
        response.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          ...(builtTarget.extensionPagesCsp
            ? { 'content-security-policy': builtTarget.extensionPagesCsp }
            : {}),
        });
        response.end(request.method === 'HEAD' ? undefined : builtTarget.galleryHtml);
        return;
      }
      if (isPage(path)) {
        send(response, 404, 'Not found');
        return;
      }
    } else if (isPage(path)) {
      const html = await readFile(resolve(buildRoot, launcherPath.slice(1)), 'utf8');
      send(
        response,
        200,
        html.replace('<head>', '<head><base href="/tooling/test/harness/">'),
        'text/html; charset=utf-8'
      );
      return;
    }
    if (['.ts', '.tsx', '.mts', '.cts'].includes(extname(path))) {
      send(response, 403, 'Built mode does not serve TypeScript sources');
      return;
    }
    await serveFile(request, response, resolve(buildRoot, path.slice(1)), buildRoot);
  };
  const middleware = (request, response, next) => {
    void handle(request, response, next).catch(() => {
      if (response.headersSent) response.destroy();
      else send(response, 500, 'Dev surface request failed');
    });
  };
  if (options.mode === 'source') {
    const { createServer: createViteServer } = await import('vite');
    vite = await createViteServer({
      configFile: resolve(root, 'tooling/dev-surface/vite.config.ts'),
      root,
      server: { host: '127.0.0.1', port: options.port, strictPort: true },
      plugins: [
        {
          name: 'sniptale:dev-surface-routes',
          enforce: 'pre',
          configureServer(instance) {
            instance.middlewares.use(middleware);
          },
        },
      ],
    });
    try {
      await vite.listen();
    } catch (error) {
      await vite.close();
      throw error;
    }
    server = vite.httpServer;
  } else {
    server = createServer((request, response) =>
      middleware(request, response, () => send(response, 404, 'Not found'))
    );
    await new Promise((done, reject) => {
      server.once('error', reject);
      server.listen(options.port, '127.0.0.1', () => {
        server.off('error', reject);
        done();
      });
    });
  }
  const address = server.address();
  if (!address || typeof address === 'string') {
    await close();
    throw new Error('Dev surface has no TCP address.');
  }
  actualPort = address.port;
  origin = `http://127.0.0.1:${actualPort}`;
  return { origin, close };
}
