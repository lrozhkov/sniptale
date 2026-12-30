import { readFile, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { referenceOnlyOption, saveResults } from '../../stress/export-quality.mjs';
import { createScene, width, yBytes } from './scene';
import { compare, summarize } from './browser';

it('reproduces the one-frame pulse and the moving inset independent of frame order', () => {
  const render = createScene();
  const pulse = 272 * width + 1054;
  const inset = 314 * width + 876;
  const current = render(41);
  expect(current[pulse]).toBe(100);
  expect(render(40)[pulse]).not.toBe(100);
  expect(render(42)[pulse]).not.toBe(100);
  const a = render(136).slice(inset, inset + 40);
  expect(render(135).slice(inset, inset + 40)).not.toEqual(a);
  expect(render(136).slice(inset, inset + 40)).toEqual(a);
  expect(current[pulse]).toBe(100);
});

it('distinguishes identical planes from known text, luma and chroma errors', () => {
  const original = createScene()(0);
  const same = compare(original, original);
  expect(summarize([same])).toMatchObject({
    y: null,
    chroma: null,
    text: null,
    worst: null,
    ssim: 1,
    maxError: 0,
  });
  const changed = original.slice();
  changed[width * 120 + 352] = original[width * 120 + 352]! - 3;
  changed[width * 120 + 351] = original[width * 120 + 351]! - 4;
  changed[yBytes] = original[yBytes]! - 2;
  const different = compare(original, changed);
  const result = summarize([same, different]);
  expect(different).toMatchObject({ sse: 25, eye: 9, color: 4, maxError: 4 });
  expect(result.ssim).toBeLessThan(1);
  expect(result.y).toBeCloseTo(10 * Math.log10((255 ** 2 * yBytes * 2) / 25), 8);
  expect(result.worst).toBeCloseTo(10 * Math.log10((255 ** 2 * yBytes) / 25), 8);
  expect(result.chroma).toBeCloseTo(10 * Math.log10((255 ** 2 * yBytes) / 4), 8);
  expect(result.text).toBeCloseTo(10 * Math.log10((255 ** 2 * 608 * 88 * 2) / 9), 8);
});

it('admits only generated inputs and safe comparison image names', async () => {
  expect(referenceOnlyOption([])).toBe(false);
  expect(referenceOnlyOption(['--reference'])).toBe(true);
  expect(() => referenceOnlyOption(['--reference', 'input.mp4'])).toThrow('--reference');
  expect(() => referenceOnlyOption(['--out=elsewhere'])).toThrow('--reference');
  const data = { results: [{ name: 'high', metrics: {}, trials: [{}] }] };
  await expect(saveResults(data, { '../unsafe': 'iVBORw0KGgo' })).rejects.toThrow(
    'Invalid comparison image'
  );
  await expect(saveResults(data, { high: 'other data' })).rejects.toThrow(
    'Invalid comparison image'
  );
  await expect(saveResults({ results: [] }, {})).rejects.toThrow('Missing browser measurements');
});

it('keeps successful measurements in a separate report when another profile fails', async () => {
  const row = { name: 'high', trials: [{ bytes: 80 }], metrics: { decoded: 150 } };
  const report = { results: [row, { name: 'av1', error: 'unsupported' }] };
  const png =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFgAI/ScL1WQAAAABJRU5ErkJggg==';
  const written: string[] = [];
  try {
    for (const input of [{ results: [row] }, report]) {
      const { out, ok } = await saveResults(input, { reference: png });
      expect(dirname(out)).toBe(resolve('.tmp'));
      expect(basename(out)).toMatch(/^export-quality-[a-zA-Z0-9]+$/);
      expect(written).not.toContain(out);
      written.push(out);
      expect(ok).toBe(input !== report);
      expect(JSON.parse(await readFile(join(out, 'results.json'), 'utf8'))).toEqual(input);
      expect(await readFile(join(out, 'reference.png'), 'base64')).toBe(png);
    }
  } finally {
    for (const path of written) await rm(path, { recursive: true, force: true });
  }
});
