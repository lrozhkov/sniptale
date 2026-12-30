import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import JSZip from 'jszip';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { PRIMARY_BROWSER_VIEWPORTS } from '../../support/browser-viewport';
import { launchExtensionBrowser } from '../../support/extension-browser-launch';
import { grantProviderOrigin } from '../browser-origin';
import { createLabClient } from './client';
import { type LabIdentity, loadCertificate, loadIdentity } from './lab-state';
import { startS3Proxy } from './proxy';

type Proxy = Awaited<ReturnType<typeof startS3Proxy>>;
type Profile = { page: Page; id: string; variant: 'security' | 'release' };
type Setup = {
  identity: LabIdentity;
  prefix: string;
  proxy: Proxy;
  info: TestInfo;
};

const fileName = 'field-note.wav';
const folder = 'Полевые записи';
const partSize = 8 * 1024 * 1024;
const settings = '/apps/extension/src/settings/index.html?section=saving&view=connection';
const gallery = '/apps/extension/src/gallery/index.html';

function button(owner: Page | Locator, name: string) {
  return owner.getByRole('button', { name, exact: true });
}

function wav() {
  const bytes = Buffer.alloc(2 * partSize + 192_044);
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(2, 22);
  bytes.writeUInt32LE(48_000, 24);
  bytes.writeUInt32LE(192_000, 28);
  bytes.writeUInt16LE(4, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(bytes.length - 44, 40);
  // Distinct samples at one-second intervals also distinguish the full parts from one another.
  for (let offset = 44; offset < bytes.length; offset += 192_000)
    bytes.writeUInt16LE((offset - 44) / 192_000, offset);
  return bytes;
}

async function shot(page: Page, info: TestInfo, file: string) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: info.outputPath(file), fullPage: false, animations: 'disabled' });
}

async function withProfile<T>(
  info: TestInfo,
  variant: Profile['variant'],
  use: (profile: Profile) => Promise<T>
) {
  const userDataDir = info.outputPath(variant + '-profile');
  await mkdir(userDataDir, { recursive: true, mode: 0o700 });
  try {
    const browser = await launchExtensionBrowser({
      userDataDir,
      extensionBuildDir: '.tmp/e2e-builds/' + variant,
      viewport: PRIMARY_BROWSER_VIEWPORTS[variant === 'release' ? 0 : 1].size,
      ignoreHTTPSErrors: true,
    });
    try {
      const page = await browser.context.newPage();
      const id = browser.extensionId;
      await page.goto('chrome-extension://' + id + settings);
      await page.evaluate(() =>
        chrome.storage.local.set({
          'sniptale-locale-preference': 'en',
          'sniptale-theme-preference': 'light',
        })
      );
      return await use({ page, id, variant });
    } finally {
      await browser.context.close();
    }
  } finally {
    await rm(userDataDir, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function openFolders({ page, id }: Profile) {
  await page.goto('chrome-extension://' + id + gallery);
  await button(page, 'Folders').click();
  const tree = page.getByRole('navigation', { name: 'Folders' });
  await button(tree, 'Files').click();
  return { tree, card: page.getByRole('group', { name: fileName, exact: true }) };
}

async function prepareSource(profile: Profile, buffer: Buffer) {
  const { page } = profile;
  const { tree, card } = await openFolders(profile);
  await page.locator('input[type="file"][multiple]').setInputFiles({
    name: fileName,
    mimeType: 'audio/wav',
    buffer,
  });
  await expect(card).toBeVisible({ timeout: 30_000 });
  const mediaId = await card.getAttribute('data-gallery-keyboard-id');
  if (!mediaId) throw new Error('Imported file identity missing.');
  const dialog = page.getByRole('dialog');
  await button(tree, 'Create a folder in Files').click();
  await dialog.getByRole('textbox', { name: 'Folder name' }).fill(folder);
  await dialog.locator('button[type="submit"]').click();
  await expect(dialog).toHaveCount(0);
  await button(tree, 'Files').click();
  await button(card, 'Select item').click();
  await button(page.locator('[data-ui="gallery.selection.toolbar"]'), 'Move…').click();
  await button(dialog, folder).click();
  await dialog.locator('button[type="submit"]').click();
  await expect(dialog).toHaveCount(0);
  await button(tree, folder).click();
  await expect(card).toBeVisible();
  return mediaId;
}

async function findWorkspace(section: Locator, proxy: Proxy) {
  const redirect = proxy.faultNext('GET', 'redirect');
  await button(section, 'Find workspaces').click();
  const results = section.locator('[data-ui="settings.sync-discovery"]');
  await expect(results.getByRole('status')).toContainText('Results are incomplete', {
    timeout: 30_000,
  });
  expect(proxy.counts).toEqual({ rejected: 0, redirects: 1, sink: 0 });
  await redirect;
  await expect(results.getByRole('radio')).toHaveCount(0);
  await button(section, 'Repeat search').click();
  await expect(results.getByRole('radio')).toHaveCount(1, { timeout: 30_000 });
  await results.getByRole('radio').check();
  await button(section, 'Select workspace').click();
}

async function connect(profile: Profile, setup: Setup, expectedRoot?: string) {
  const { page, id, variant } = profile;
  const { identity, prefix, proxy, info } = setup;
  const before = proxy.transfers.length;
  await page.goto('chrome-extension://' + id + settings);
  const section = page.locator('[data-ui="settings.sync-connection"]');
  const field = (label: string) => section.getByLabel(label, { exact: true });
  await button(section, 'S3').click();
  await button(section, expectedRoot ? 'Join workspace' : 'Create workspace').click();
  await button(section, 'S3-compatible').click();
  await field('Endpoint').fill(proxy.endpoint);
  await field('Bucket').fill(identity.bucket);
  await field('Region').fill('us-east-1');
  const prefixField = field('Prefix');
  await prefixField.fill(prefix);
  await prefixField.hover();
  await expect
    .poll(() =>
      prefixField.evaluate((input) => {
        const clear = input.parentElement?.querySelector('.sniptale-field-clear');
        if (!clear) throw new Error('Missing prefix clear control.');
        const edge = input.getBoundingClientRect().right;
        const padding = Number.parseFloat(getComputedStyle(input).paddingInlineEnd);
        return edge - padding - clear.getBoundingClientRect().left;
      })
    )
    .toBeLessThanOrEqual(0);
  const scope = section.locator('[data-ui="settings.sync-s3-scope"]');
  await expect(scope.locator('dd')).toHaveText([
    new URL(proxy.endpoint).host,
    identity.bucket,
    prefix,
  ]);
  await scope.scrollIntoViewIfNeeded();
  await shot(page, info, variant + '-scope.png');
  if (variant === 'release') {
    const viewport = PRIMARY_BROWSER_VIEWPORTS[0].size;
    const panel = page.locator('[data-ui="settings.page.content-scroll"]');
    for (const width of [719, 720, 721, 959, 960, 961, 1100]) {
      await page.setViewportSize({ width, height: viewport.height });
      await scope.scrollIntoViewIfNeeded();
      await expect(scope).toBeInViewport();
      await expect
        .poll(() => panel.evaluate((node) => node.scrollWidth - node.clientWidth))
        .toBeLessThanOrEqual(1);
    }
    await page.setViewportSize(viewport);
  }
  await grantProviderOrigin(page, id, proxy.endpoint);
  await page.bringToFront();
  for (const name of ['Access Key ID', 'Secret Access Key', 'Session Token'])
    await expect(field(name)).toHaveAttribute('type', 'password');
  await field('Access Key ID').fill(identity.accessKeyId);
  await field('Secret Access Key').fill(identity.secretAccessKey);
  if (expectedRoot) await findWorkspace(section, proxy);
  else await button(section, 'Create in selected prefix').click();

  const policy = section.getByRole('checkbox', {
    name: 'I confirm on-demand file storage on this device',
    exact: true,
  });
  await expect(policy).toBeVisible({ timeout: 30_000 });
  const root = section.locator('[data-ui="settings.sync-root-url"]');
  const rootUrl = await root.innerText();
  const base = proxy.endpoint + '/' + identity.bucket + '/' + prefix;
  expect(decodeURIComponent(rootUrl).startsWith(base + 'Sniptale-')).toBe(true);
  if (expectedRoot) expect(rootUrl === expectedRoot).toBe(true);
  const finish = button(section, 'Finish connection');
  await expect(finish).toBeDisabled();
  await policy.check();
  await expect(finish).toBeEnabled();
  await finish.scrollIntoViewIfNeeded();
  await expect(finish).toBeInViewport({ ratio: 1 });
  if (expectedRoot)
    expect(
      proxy.transfers.slice(before).every(({ method }) => method === 'HEAD' || method === 'GET')
    ).toBe(true);
  await finish.click();
  await expect(section.getByText('Storage connected', { exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await expect(section.getByText('Catalog refreshed', { exact: true })).toBeVisible({
    timeout: 30_000,
  });
  expect((await root.innerText()) === rootUrl).toBe(true);
  await expect(section.locator('input[type="password"]')).toHaveCount(0);
  const visible = await section.innerText();
  expect(visible.includes(identity.accessKeyId) || visible.includes(identity.secretAccessKey)).toBe(
    false
  );
  return rootUrl;
}

async function verifyPublication(profile: Profile, setup: Setup, size: number) {
  const { page } = profile;
  const { transfers } = setup.proxy;
  await button(page, 'Sync now').click();
  await expect
    .poll(
      () =>
        transfers.some(
          (item) => item.record && item.method === 'PUT' && item.finished && item.status === 200
        ) &&
        transfers.some(
          (item) => item.folders && item.method === 'PUT' && item.finished && item.status === 200
        ),
      { timeout: 90_000 }
    )
    .toBe(true);
  const { tree, card } = await openFolders(profile);
  await button(tree, folder).click();
  await expect(card).toBeVisible();
  await expect(tree.getByText('Pending folder changes', { exact: false })).toHaveCount(0, {
    timeout: 60_000,
  });
  const markers = transfers.filter((item) => item.marker && item.method === 'PUT');
  expect(markers).toHaveLength(1);
  expect(markers[0]).toMatchObject({ status: 200, conditional: true, finished: true });
  const upload = transfers.filter((item) => item.original && ['PUT', 'POST'].includes(item.method));
  expect(
    upload.map(({ initiating, completing, part }) =>
      initiating ? 'start' : completing ? 'finish' : part
    )
  ).toEqual(['start', 1, 2, 3, 'finish']);
  expect(upload.every((item) => item.status === 200 && item.finished)).toBe(true);
  const lengths = upload.filter((item) => item.part !== null).map((item) => item.sent);
  expect(lengths).toEqual([partSize, partSize, size - 2 * partSize]);
  await shot(page, setup.info, 'release-published.png');
}

async function downloadFolder(page: Page, tree: Locator) {
  // Keep the native ZIP writer. Only the operating system file chooser uses an isolated destination.
  await page.evaluate(() => {
    Object.defineProperty(window, 'showSaveFilePicker', {
      configurable: true,
      value: async () =>
        (await navigator.storage.getDirectory()).getFileHandle('proof.zip', { create: true }),
    });
  });
  await button(tree, 'Folder actions for ' + folder).click();
  await page.getByRole('menuitem', { name: 'Download folder', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Download files' });
  await dialog.locator('button[type="submit"]').click();
  await expect(dialog).toHaveCount(0, { timeout: 60_000 });
  const encoded = await page.evaluate(async () => {
    const handle = await (await navigator.storage.getDirectory()).getFileHandle('proof.zip');
    const blob = await handle.getFile();
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string')
          resolve(reader.result.slice(reader.result.indexOf(',') + 1));
        else reject(new Error('Missing ZIP bytes.'));
      };
      reader.onerror = () => reject(new Error('Could not read the test ZIP.'));
      reader.readAsDataURL(blob);
    });
  });
  const archive = await JSZip.loadAsync(encoded, { base64: true });
  expect(Object.keys(archive.files)).toEqual([fileName]);
  const result = await archive.file(fileName)!.async('nodebuffer');
  return { bytes: result.length, sha256: createHash('sha256').update(result).digest('hex') };
}

test('S3 delivers a multipart audio file in its folder to a second profile', async ({}, info) => {
  const address = process.env['SNIPTALE_S3_LAB_ADDRESS'];
  if (!address) throw new Error('Start the isolated S3 lab through its runner.');
  const directory = '.tmp/s3-lab';
  const identity = await loadIdentity(directory);
  const tls = await loadCertificate(directory);
  const prefix = 'Пример + 10%/' + randomUUID() + '/';
  const client = createLabClient(address, identity, tls.certPath);
  const original = wav();
  const expected = {
    bytes: original.length,
    sha256: createHash('sha256').update(original).digest('hex'),
  };
  const proxy = await startS3Proxy({ identity, address, tls, prefix });
  const setup = { proxy, identity, info, prefix };
  const started = Date.now();
  let stage = 'prepare release Library';
  let failedAtLine: number | undefined;
  try {
    const source = await withProfile(info, 'release', async (profile) => {
      const mediaId = await prepareSource(profile, original);
      stage = 'create workspace';
      const root = await connect(profile, setup);
      stage = 'publish multipart file and folder';
      await verifyPublication(profile, setup, original.length);
      return { mediaId, root };
    });
    stage = 'read the completed object independently';
    expect(await client.readOriginal(proxy.originalPath(), prefix)).toEqual({
      status: 200,
      ...expected,
    });
    const joined = proxy.transfers.length;
    stage = 'refuse redirect and join from the security profile';
    await withProfile(info, 'security', async (profile) => {
      await connect(profile, setup, source.root);
      stage = 'open cold Library';
      const { tree, card } = await openFolders(profile);
      await button(tree, folder).click();
      await expect(card).toBeVisible();
      const key: unknown = JSON.parse(
        (await card.getAttribute('data-gallery-keyboard-id')) ?? 'null'
      );
      expect(
        Array.isArray(key) && key[0] === 'remote' && key[1] === 'media' && key[2] === source.mediaId
      ).toBe(true);
      await shot(profile.page, info, 'security-catalog.png');
      const originals = () =>
        proxy.transfers.slice(joined).filter((item) => item.original && item.method === 'GET');
      expect(originals()).toHaveLength(0);
      stage = 'download folder and compare original';
      expect(await downloadFolder(profile.page, tree)).toEqual(expected);
      expect(originals()).toHaveLength(1);
      expect(originals()[0]).toMatchObject({
        status: 200,
        received: expected.bytes,
        finished: true,
      });
    });
    expect(proxy.counts).toEqual({ rejected: 0, redirects: 1, sink: 0 });
    stage = 'verified';
  } catch (error) {
    // Playwright's raw action logs can contain credential field values. Keep a location only.
    if (error instanceof Error) {
      const match = /library\.spec\.ts:(\d+):/u.exec(error.stack ?? '');
      if (match) failedAtLine = Number(match[1]);
    }
  } finally {
    await proxy.close();
    const evidence = {
      stage,
      failedAtLine,
      elapsedMs: Date.now() - started,
      expected,
      ...proxy.counts,
      transfers: proxy.transfers,
    };
    await writeFile(info.outputPath('provider-proof.json'), JSON.stringify(evidence, null, 2), {
      mode: 0o600,
    });
  }
  if (stage !== 'verified') throw new Error('S3 lab failed at ' + stage + '.');
});
