import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

import { desktopPackage } from '../../../release/package/desktop-render.mjs';

const root = 'https://sniptale-render.invalid';
const samples = 'packages/runtime-contracts/src/video/render-jobs/fixtures/';
const policy =
  "default-src 'none'; script-src 'self'; connect-src 'self'; " +
  "base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

test('renders only the admitted 360 ordered RGBA frames under the Desktop policy', async ({
  page,
}) => {
  const traces: string[] = [];
  const { files: engine } = await desktopPackage();
  const files = new Map<string, readonly [string, Buffer]>([
    ['/index.html', ['text/html', Buffer.from(engine.get('index.html'))] as const],
    ['/engine.js', ['text/javascript', Buffer.from(engine.get('engine.js'))] as const],
    [
      '/job/prepare',
      [
        'application/json',
        Buffer.from(
          JSON.stringify(JSON.parse(await readFile(samples + 'prepare.json', 'utf8')).request)
        ),
      ] as const,
    ],
    ['/job/recipe', ['application/json', await readFile(samples + 'recipe.json')] as const],
    [
      '/job/source',
      ['video/mp4', await readFile('tooling/test/e2e/fixtures/review-avc-aac.mp4')] as const,
    ],
  ]);
  let ended = '';
  let pending = false;
  const frames: string[] = [];
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.name));
  page.on('worker', () => errors.push('worker'));
  await page.addInitScript(() => {
    const messages: string[] = [];
    Reflect.set(window, 'desktopViolations', messages);
    window.addEventListener('securitypolicyviolation', (event) =>
      messages.push(event.violatedDirective)
    );
    for (const [object, operation] of [
      [indexedDB, 'open'],
      [URL, 'createObjectURL'],
    ] as const) {
      const original = Reflect.get(object, operation);
      Reflect.set(
        object,
        operation,
        new Proxy(original, {
          apply(target, receiver, args) {
            messages.push(operation);
            return Reflect.apply(target, receiver, args);
          },
        })
      );
    }
  });
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (
      url.origin !== root ||
      url.search ||
      request.headers()['range'] ||
      request.headers()['cookie']
    ) {
      errors.push('unexpected request');
      await route.abort();
      return;
    }
    const asset = files.get(path);
    if (request.method() === 'GET' && asset) {
      traces.push(path);
      await route.fulfill({
        contentType: asset[0],
        body: asset[1],
        headers: { 'Content-Security-Policy': policy },
      });
      return;
    }
    if (request.method() === 'POST' && path === '/job/frame') {
      const bytes = request.postDataBuffer();
      const ordinal = request.headers()['x-frame-index'];
      if (
        pending ||
        ended ||
        String(frames.length) !== ordinal ||
        request.headers()['content-type'] !== 'application/octet-stream' ||
        !bytes ||
        bytes.length !== 160 * 90 * 4
      ) {
        errors.push('invalid or out of order frame');
        await route.fulfill({ status: 400 });
        return;
      }
      pending = true;
      for (let offset = 3; offset < bytes.length; offset += 4)
        if (bytes[offset] !== 255) {
          errors.push('alpha');
          break;
        }
      if (!bytes.subarray(0, 4).equals(Buffer.from([32, 48, 64, 255]))) errors.push('background');
      frames.push(createHash('sha256').update(bytes).digest('hex'));
      await route.fulfill({ status: 204 });
      pending = false;
      return;
    }
    if (request.method() === 'POST' && (path === '/job/complete' || path === '/job/failed')) {
      if (ended || request.postDataBuffer()?.length)
        errors.push('duplicate or invalid terminal response');
      ended = path;
      await route.fulfill({ status: 204 });
      return;
    }
    errors.push('unexpected endpoint');
    await route.abort();
  });
  await page.goto(root + '/index.html', { waitUntil: 'commit' });
  await expect.poll(() => ended || errors[0], { timeout: 45000 }).toBeTruthy();
  expect(errors.slice(0, 4)).toEqual([]);
  expect(traces).toEqual([...files.keys()]);
  expect(ended, 'delivered frames ' + frames.length).toBe('/job/complete');
  expect(frames).toHaveLength(360);
  expect(new Set(frames).size).toBeGreaterThan(1);
  expect(await page.evaluate(() => Reflect.get(window, 'desktopViolations'))).toEqual([]);
});
