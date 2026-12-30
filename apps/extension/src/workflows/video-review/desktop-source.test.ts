import { readFile } from 'node:fs/promises';
import { InputVideoTrack } from 'mediabunny';
import { afterEach, expect, it, vi } from 'vitest';
import { sizeMp4PlanSchema } from '@sniptale/runtime-contracts/video/render-jobs';
import { inspectDesktopSource, inspectSizeSource } from './desktop-source';

const plan = sizeMp4PlanSchema.parse({
  profileId: 'webcodecs-avc-aac',
  targetBytes: 8874171,
  preset: 'size',
  audioMode: 'copy',
  videoMode: 'render',
  fps: { numerator: 30, denominator: 1 },
  presetVersion: 1,
  width: 1920,
  height: 1080,
  durationUs: 12000000,
});
afterEach(() => vi.restoreAllMocks());

it('does not widen the Desktop input or admit a declared size plan over a different source', async () => {
  const file = await readFile('tooling/test/e2e/fixtures/review-avc-aac.mp4');
  const signal = new AbortController().signal;
  vi.spyOn(InputVideoTrack.prototype, 'canDecode').mockResolvedValue(true);
  await inspectDesktopSource(new Blob([file]), signal);
  await expect(inspectSizeSource(new Blob([file]), signal, plan)).rejects.toThrow();
  await expect(
    inspectSizeSource(new Blob([file]), AbortSignal.abort(Error('stop')), plan)
  ).rejects.toThrow('stop');
  // A non-zero original edit-list origin can account for B frames. An extra second cannot.
  for (const start of [file.indexOf('elst'), file.lastIndexOf('elst')]) {
    expect(start).toBeGreaterThan(0);
    const changed = Buffer.from(file);
    const position = start + 16;
    changed.writeUInt32BE(changed.readUInt32BE(position) + 10240, position);
    await expect(inspectDesktopSource(new Blob([changed]), signal)).rejects.toThrow();
  }
  const clock = Buffer.from(file);
  const runs = clock.indexOf('stts');
  expect(runs).toBeGreaterThan(0);
  clock.writeUInt32BE(0xffffffff, runs + 12);
  await expect(inspectDesktopSource(new Blob([clock]), signal)).rejects.toThrow();
  await expect(inspectSizeSource(new Blob([clock]), signal, plan)).rejects.toThrow();
});
