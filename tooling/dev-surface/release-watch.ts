import { existsSync, watch } from 'node:fs';
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { getSurfaceProfile } from './profiles.mjs';
import type { launchExtensionBrowser } from '../test/e2e/support/extension-browser-launch';

type BrowserSession = Awaited<ReturnType<typeof launchExtensionBrowser>>;

const releaseProfiles = [
  'image-editor',
  'video-editor',
  'scenario-editor',
  'gallery-editor',
  'library',
  'popup',
  'settings',
];
const watchedDirectories = [
  'apps/extension',
  'packages/foundation/src',
  'packages/platform/src',
  'packages/runtime-contracts/src',
  'packages/ui/src',
  'tooling/build/shims',
];

async function reloadExtension(session: BrowserSession, unpacked: string, route: string) {
  const origin = `chrome-extension://${session.extensionId}`;
  const tabs = session.context.pages().filter((tab) => tab.url().startsWith(`${origin}/`));
  const opened = tabs.map((tab) => ({ tab, url: tab.url() }));
  const connection = await session.browser.newBrowserCDPSession();
  try {
    const result = await connection.send('Extensions.loadUnpacked', { path: unpacked });
    if (result.id !== session.extensionId) throw new Error('Extension identity changed on reload.');
  } finally {
    await connection.detach();
  }
  for (const { tab, url } of opened) {
    const target = tab.isClosed() ? await session.context.newPage() : tab;
    await target.goto(url);
  }
  if (opened.length === 0) await (await session.context.newPage()).goto(origin + route);
}

async function watchRelease(route: string) {
  const cache = resolve('.tmp/dev-surface');
  await mkdir(cache, { recursive: true });
  const workspace = await mkdtemp(join(cache, 'release-'));
  const unpacked = join(workspace, 'unpacked');
  const staging = join(workspace, 'staging');
  const previous = join(workspace, 'previous');
  const localBrowsers = resolve('.playwright-browsers');
  if (!process.env.PLAYWRIGHT_BROWSERS_PATH && existsSync(localBrowsers))
    process.env.PLAYWRIGHT_BROWSERS_PATH = localBrowsers;
  const { launchExtensionBrowser: launch, closeExtensionBrowser } =
    await import('../test/e2e/support/extension-browser-launch');

  let browser: BrowserSession | undefined;
  let published = false;
  let building: Promise<void> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let changed = false;
  const { promise: stopped, resolve: stop } = Promise.withResolvers<void>();
  let closing = false;
  const close = () => {
    closing = true;
    stop();
  };

  async function rebuild() {
    try {
      await build({
        configFile: resolve('apps/extension/vite.config.ts'),
        mode: 'release',
        build: { outDir: staging },
      });
    } catch (error) {
      process.stderr.write(`Release build failed: ${String(error)}\n`);
      return;
    }
    if (closing) return;
    if (published) await rename(unpacked, previous);
    try {
      await rename(staging, unpacked);
    } catch (error) {
      if (published) await rename(previous, unpacked);
      throw error;
    }
    if (published) await rm(previous, { recursive: true });
    published = true;
    if (browser) {
      await reloadExtension(browser, unpacked, route);
      process.stdout.write('Release UI reloaded.\n');
      return;
    }
    browser = await launch({
      extensionBuildDir: unpacked,
      userDataDir: join(workspace, 'chrome-profile'),
      headless: process.env.PLAYWRIGHT_HEADLESS === '1',
    });
    browser.context.once('close', close);
    await (
      await browser.context.newPage()
    ).goto(`chrome-extension://${browser.extensionId}${route}`);
    process.stdout.write('Release UI ready. Watching for changes.\n');
  }

  function run() {
    if (closing || building) return;
    changed = false;
    building = rebuild()
      .catch((error: unknown) => {
        process.stderr.write(`Release UI could not start or reload: ${String(error)}\n`);
        if (!browser) {
          process.exitCode = 1;
          close();
        }
      })
      .finally(() => {
        building = undefined;
        if (changed && !timer) run();
      });
  }

  const watchers = watchedDirectories.map((directory) =>
    watch(directory, { recursive: true }, () => {
      changed = true;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        run();
      }, 250);
    })
  );
  process.on('SIGINT', close);
  process.on('SIGTERM', close);
  try {
    run();
    await stopped;
  } finally {
    for (const watcher of watchers) watcher.close();
    if (timer) clearTimeout(timer);
    await building;
    if (browser) await closeExtensionBrowser(browser);
    await rm(workspace, { recursive: true, force: true });
    process.removeListener('SIGINT', close);
    process.removeListener('SIGTERM', close);
  }
}

const [profile = 'image-editor', ...extra] = process.argv.slice(2);
const usage = `Usage: npm run dev:ui -- [${releaseProfiles.join('|')}]\n`;
if (profile === '--help') process.stdout.write(usage);
else if (extra.length > 0 || !releaseProfiles.includes(profile)) {
  process.stderr.write(usage);
  process.exitCode = 1;
} else await watchRelease(getSurfaceProfile(profile).route);
