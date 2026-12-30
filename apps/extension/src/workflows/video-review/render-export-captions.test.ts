import { argsFixture, contextFixture, state } from './render-export.test-support';
import { beforeEach, expect, it, vi } from 'vitest';
import { writeReviewFrames } from './render-export';
import { createReviewCaptionSettings } from '../../features/video/review/text-document';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import type { ReviewTextFragment } from '../../features/video/review/text-types';
import { libraryFontFamily } from '@sniptale/runtime-contracts/validation/text';

vi.mock('../fonts/prepare', () => {
  class LibraryFontUnavailable extends Error {}
  return {
    LibraryFontUnavailable,
    getPreparedFont: (id: string) =>
      id.startsWith('face-file-') ? undefined : { minWeight: 400, maxWeight: 700 },
    async prepareLibraryFonts(ids: string[], options: { strict?: boolean }) {
      if (options.strict && ids.some((id) => id.startsWith('face-file-')))
        throw new LibraryFontUnavailable();
    },
  };
});

const phrase = (id: string, start: number, end: number, text = 'Caption'): ReviewTextFragment => ({
  id,
  start,
  end,
  text,
  originalText: text,
  timeDomain: 'result',
  revision: 0,
  timingRevision: 0,
  alignment: 'manual',
  showInVideo: true,
});
const paints: { text: string; x: number; y: number; font: string }[] = [];
const font = vi.fn(async () => [{ status: 'loaded' }]);
beforeEach(() => {
  paints.length = 0;
  state.configurations.length = 0;
  font.mockClear();
  vi.stubGlobal('document', {
    fonts: { load: font, ready: Promise.resolve() },
    createElement: () => {
      const context = contextFixture();
      context.fillText = vi.fn((text, x, y) => {
        paints.push({ text, x, y, font: context.font });
      });
      return { width: 0, height: 0, getContext: () => context };
    },
  });
});
function captionArgs(fragments = [phrase('caption', 0, 2)]) {
  const args = argsFixture();
  args.advanced.captions = { ...createReviewCaptionSettings(), enabled: true };
  args.advanced.text = { version: 1, fragments };
  return args;
}
it('renders authored text on every applicable final frame without rewriting text or audio', async () => {
  const args = captionArgs();
  const original = structuredClone(args.advanced);
  await writeReviewFrames(args);
  expect(state.encoded.length).toBeGreaterThan(0);
  expect(paints.filter((paint) => paint.text === 'Caption')).toHaveLength(state.encoded.length);
  expect(font).toHaveBeenCalledOnce();
  expect(args.advanced).toEqual(original);
});
it('rejects a missing face before encoding, then renders an independent fragment with its local face', async () => {
  const args = captionArgs([phrase('one', 0, 1), phrase('two', 1, 2, 'Два')]);
  args.advanced.captions!.style.font = `face-file-${'d'.repeat(64)}`;
  args.advanced.text!.fragments[1]!.style = {
    ...args.advanced.captions!.style,
    font: 'face-literata',
  };
  await expect(writeReviewFrames(args)).rejects.toMatchObject({ reasons: ['font-unavailable'] });
  expect(state.encoded).toHaveLength(0);
  expect(paints).toHaveLength(0);
  await writeReviewFrames({
    ...args,
    edits: [{ id: 'selection', kind: 'cut', start: 0, end: 1, requestedStart: 0, requestedEnd: 1 }],
    fragmentOffset: 1,
    captionTimeMap: buildReviewTimeMap(2, []),
  });
  expect(paints.length).toBeGreaterThan(0);
  expect(
    paints.every(
      (paint) => paint.text === 'Два' && paint.font.includes(libraryFontFamily('face-literata'))
    )
  ).toBe(true);
});
it.each(['off', 'hidden'] as const)(
  'does not paint or load fonts when captions are %s',
  async (kind) => {
    const args = captionArgs();
    if (kind === 'off') args.advanced.captions!.enabled = false;
    else args.advanced.text!.fragments[0]!.showInVideo = false;
    await writeReviewFrames(args);
    expect(paints).toEqual([]);
    expect(font).not.toHaveBeenCalled();
  }
);
const fullExportOverflowTitle =
  'continues full Gallery export when captions overflow safe bounds without masking font or codec errors';
it(fullExportOverflowTitle, async () => {
  const args = captionArgs([phrase('too-long', 0, 2, 'word '.repeat(200))]);
  await expect(writeReviewFrames(args)).resolves.toMatchObject({ videoReencoded: true });
  expect(state.encoded.length).toBeGreaterThan(0);

  state.encoded.length = 0;
  font.mockResolvedValueOnce([{ status: 'error' }]);
  await expect(
    writeReviewFrames(captionArgs([phrase('too-long', 0, 2, 'word '.repeat(200))]))
  ).rejects.toThrow('Caption font is unavailable.');
  expect(state.encoded).toEqual([]);

  const mismatch = captionArgs([phrase('too-long', 0, 2, 'word '.repeat(200))]);
  await expect(
    writeReviewFrames({ ...mismatch, index: { ...mismatch.index, videoCodec: 'avc' } })
  ).rejects.toThrow('Source tracks changed.');
  expect(state.encoded).toEqual([]);
});
it('preserves full-export caption coordinates in a fragment with a global time offset', async () => {
  const args = captionArgs([phrase('a', 0, 1.5, 'A'), phrase('b', 0.5, 2, 'B')]);
  args.advanced.captions!.style.margin = 0.2;
  await writeReviewFrames(args);
  const first = paints.find((paint) => paint.text === 'A')!;
  const height = state.encoded[0]!.height;
  const pixels = height * args.advanced.captions!.style.fontSize;
  expect(first.y).toBeCloseTo(height * 0.8 - pixels * (0.35 + 1.25 / 2), 10);
  const baseline = paints.find((paint) => paint.text === 'B')!;
  paints.length = 0;
  args.edits = [
    { id: 'fragment', kind: 'cut', start: 0, end: 1, requestedStart: 0, requestedEnd: 1 },
  ];
  await writeReviewFrames({
    ...args,
    fragmentOffset: 1,
    captionTimeMap: buildReviewTimeMap(2, []),
  });
  const fragment = paints.filter((paint) => paint.text === 'B');
  expect(fragment.length).toBeGreaterThan(0);
  expect(fragment.every((paint) => paint.x === baseline.x && paint.y === baseline.y)).toBe(true);
});
const fragmentOverflowTitle =
  'requires the full fragment map and continues selected-range or quick-preview render on caption overflow';
it(fragmentOverflowTitle, async () => {
  const args = captionArgs([
    phrase('excluded-conflict', 0, 0.5, 'word '.repeat(200)),
    phrase('caption', 1, 2),
  ]);
  args.edits = [
    { id: 'fragment', kind: 'cut', start: 0, end: 1, requestedStart: 0, requestedEnd: 1 },
  ];
  await expect(writeReviewFrames({ ...args, fragmentOffset: 1 })).rejects.toThrow(
    'full document time map'
  );
  await expect(
    writeReviewFrames({ ...args, fragmentOffset: 1, captionTimeMap: buildReviewTimeMap(2, []) })
  ).resolves.toMatchObject({ videoReencoded: true });
  expect(paints.some((paint) => paint.text === 'Caption')).toBe(true);

  const probed: unknown[] = [];
  const quickPreview = captionArgs([phrase('included-conflict', 0, 2, 'word '.repeat(200))]);
  quickPreview.edits = [
    { id: 'fragment', kind: 'cut', start: 0, end: 1, requestedStart: 0, requestedEnd: 1 },
  ];
  await expect(
    writeReviewFrames({
      ...quickPreview,
      fragmentOffset: 1,
      captionTimeMap: buildReviewTimeMap(2, []),
      frameProbe: {
        add: vi.fn(async (sample) => {
          probed.push(sample);
        }),
      },
    })
  ).resolves.toMatchObject({ videoReencoded: true });
  expect(probed.length).toBeGreaterThan(0);
});
