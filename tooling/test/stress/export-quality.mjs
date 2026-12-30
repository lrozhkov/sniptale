import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isExecutedAsScript } from '../../qa/runtime/process/shared-cli.mjs';

export function referenceOnlyOption(args) {
  if (args.length === 0) return false;
  if (args.length === 1 && args[0] === '--reference') return true;
  throw Error('Use --reference or omit the option.');
}

function failed(row) {
  return Boolean(row.error || !row.metrics || !row.trials?.length);
}

/** Only generated data enters the report. Validate all image names before creating the directory. */
export async function saveResults(report, images) {
  if (
    !Array.isArray(report.results) ||
    !report.results.length ||
    !images ||
    typeof images !== 'object'
  )
    throw Error('Missing browser measurements.');
  const entries = Object.entries(images);
  for (const [name, data] of entries) {
    if (
      !/^[a-z0-9-]{1,48}$/.test(name) ||
      typeof data !== 'string' ||
      !data.startsWith('iVBORw0KGgo') ||
      data.length > 2_000_000
    )
      throw Error('Invalid comparison image.');
  }
  const folder = resolve('.tmp');
  await mkdir(folder, { recursive: true });
  const out = await mkdtemp(join(folder, 'export-quality-'));
  await writeFile(join(out, 'results.json'), JSON.stringify(report, null, 2) + '\n', {
    flag: 'wx',
  });
  for (const [name, data] of entries) {
    await writeFile(join(out, name + '.png'), Buffer.from(data, 'base64'), { flag: 'wx' });
  }
  return { out, ok: !report.results.some(failed) };
}

async function main() {
  const referenceOnly = referenceOnlyOption(process.argv.slice(2));
  const { build } = await import('esbuild');
  const { chromium } = await import('playwright');
  const script = await build({
    entryPoints: [fileURLToPath(new URL('../harness/export-quality/browser.ts', import.meta.url))],
    write: false,
    bundle: true,
    platform: 'browser',
    format: 'iife',
    globalName: 'exportQuality',
    target: 'chrome148',
  });
  const media = JSON.parse(await readFile('node_modules/mediabunny/package.json', 'utf8')).version;
  if (typeof media !== 'string') throw Error('Missing Mediabunny version.');
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--disable-gpu',
      '--disable-accelerated-video-encode',
      '--disable-accelerated-video-decode',
    ],
  });

  async function measure() {
    const page = await browser.newPage({
      viewport: { width: 1920, height: 900 },
      deviceScaleFactor: 1,
      serviceWorkers: 'block',
    });
    // Supply a secure context for WebCodecs. No requests reach the host or the internet.
    await page.route('**/*', (route) =>
      route.request().url() === 'http://localhost/'
        ? route.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><meta charset="utf-8"><title>Encoder calibration</title>',
          })
        : route.abort()
    );
    await page.goto('http://localhost/');
    await page.addScriptTag({ content: script.outputFiles[0].text });
    return page.evaluate((reference) => globalThis.exportQuality.run(reference), referenceOnly);
  }

  try {
    const { images, results, ...fixture } = await measure();
    const report = {
      chromium: browser.version(),
      mediabunny: media,
      referenceOnly,
      fixture,
      results,
    };
    const { out, ok } = await saveResults(report, images);
    console.log(out);
    if (!ok) process.exitCode = 1;
    for (const row of results) {
      if (failed(row)) {
        console.error(
          JSON.stringify({ profile: row.name, refusal: row.error ?? 'Missing measurements.' })
        );

        continue;
      }
      const { name, first, median, range, metrics, stableBytes } = row;
      const { y, worst, text, chroma, ssim } = metrics;
      console.log(
        JSON.stringify({
          name,
          bytes: row.trials[0].bytes,
          first,
          median,
          range,
          y,
          worst,
          text,
          chroma,
          ssim,
          stableBytes,
        })
      );
    }
  } finally {
    await browser.close();
  }
}

if (isExecutedAsScript(import.meta.url)) await main();
