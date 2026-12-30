import { afterEach, expect, it, vi } from 'vitest';
import { libraryFontFamily } from '@sniptale/runtime-contracts/validation/text';
import { reviewAnnotationTextFont } from '../../features/video/composition/draw/annotation-text-fonts';
import { createQuickEditWatermark } from '../../features/video/project/scene/watermark';
import { createQuickEditAdvancedContent } from '../../features/video/review/advanced/defaults';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import { legacyReviewTextAppearance } from '../../features/video/review/annotation-effects/text-appearance';
import { excludeLayerVisuals } from '../../features/video/review/montage/layer-content';
import type { ReviewSequence } from '../../features/video/review/montage/model';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { createReviewCaptionSettings } from '../../features/video/review/text-document';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { LibraryFontUnavailable } from '../fonts/prepare';
import { prepareReviewExportFonts, prepareReviewTitleFonts } from './render-fonts';
import { prepareSequenceExecution } from './sequence-frames';

const load = vi.hoisted(() => vi.fn());
vi.mock('../fonts/prepare', () => ({
  prepareLibraryFonts: load,
  getPreparedFont: () => ({ minWeight: 300, maxWeight: 700, italic: false }),
  LibraryFontUnavailable: class extends Error {},
}));

afterEach(() => {
  vi.unstubAllGlobals();
  load.mockReset();
});

function title() {
  return {
    ...createReviewAnnotationTextClip('title', 'Новая глава', 1, 3, 0),
    appearance: { ...legacyReviewTextAppearance, family: 'face-oswald' as const, weight: 530 },
  };
}

it('uses the loaded title weight and a distinct layout key after registration', async () => {
  vi.stubGlobal('document', { fonts: {} });
  const clip = title();
  const before = reviewAnnotationTextFont(clip.appearance, 24);
  const face = Promise.withResolvers<void>();
  load.mockReturnValueOnce(face.promise);
  const prepare = prepareReviewTitleFonts([clip], new AbortController().signal);
  expect(reviewAnnotationTextFont(clip.appearance, 24)).toBe(before);
  face.resolve();
  await prepare;
  expect(reviewAnnotationTextFont(clip.appearance, 24)).toContain(
    `530 24px ${libraryFontFamily('face-oswald')}`
  );
  expect(reviewAnnotationTextFont(clip.appearance, 24)).not.toBe(before);
});

it('does not publish the stale font resolution after the editor changes selection', async () => {
  vi.stubGlobal('document', { fonts: {} });
  const clip = title();
  const controller = new AbortController();
  const face = Promise.withResolvers<void>();
  load.mockReturnValueOnce(face.promise);
  const pending = prepareReviewTitleFonts([clip], controller.signal);
  controller.abort();
  face.resolve();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(reviewAnnotationTextFont(clip.appearance, 24)).not.toContain('face-oswald');
});

it('admits active titles, inherited or local captions and watermark on the selected global clock', async () => {
  const settings = createReviewCaptionSettings();
  settings.enabled = true;
  settings.style.font = 'face-literata';
  const watermark = createQuickEditWatermark('Знак');
  watermark.mode = 'text';
  watermark.text.font = 'face-marck';
  const fragment = {
    id: 'local',
    start: 0,
    end: 1,
    text: 'Intro',
    originalText: 'Intro',
    timeDomain: 'result' as const,
    revision: 0,
    timingRevision: 0,
    alignment: 'manual' as const,
    showInVideo: true,
  };
  const input: Parameters<typeof prepareReviewExportFonts>[0] = {
    annotationEffects: { enabled: true, instances: [], textClips: [title()] },
    text: {
      version: 1,
      fragments: [
        { ...fragment, style: { ...settings.style, font: 'face-jetbrains' } },
        {
          ...fragment,
          id: 'hidden',
          showInVideo: false,
          style: { ...settings.style, font: 'face-golos' },
        },
        { ...fragment, id: 'scene', start: 1, end: 2 },
      ],
    },
    captions: settings,
    watermark,
  };
  const segments = buildReviewTimeMap(3, []);
  const signal = new AbortController().signal;
  await prepareReviewExportFonts(input, segments, { start: 0, end: 1 }, signal);
  expect(load).toHaveBeenLastCalledWith(['face-marck', 'face-jetbrains'], { strict: true, signal });
  await prepareReviewExportFonts(input, segments, { time: 1 }, signal);
  expect(load).toHaveBeenLastCalledWith(['face-marck', 'face-literata', 'face-oswald'], {
    strict: true,
    signal,
  });
  await prepareReviewExportFonts(input, segments, 'bookend', signal);
  expect(load).toHaveBeenLastCalledWith(['face-marck'], { strict: true, signal });
  watermark.mode = 'none';
  settings.enabled = false;
  await prepareReviewExportFonts(input, segments, { time: 0 }, signal);
  expect(load).toHaveBeenCalledTimes(3);
});

const missing = `face-file-${'d'.repeat(64)}` as const;

function layerExport(sequence: ReviewSequence) {
  const first = title();
  const second = {
    ...first,
    id: 'moved',
    appearance: { ...first.appearance, family: missing },
  };
  const lane = { enabled: true, instances: [], textClips: [first, second] };
  const content = { ...createQuickEditAdvancedContent(), annotationEffects: lane };
  const montage = prepareSequenceExecution(
    sequence,
    sequence.sources[0]!,
    { read: vi.fn() },
    content
  );
  const canvas = excludeLayerVisuals({ zoomRegions: [], annotationEffects: { lane } }, sequence);
  const effective = {
    annotationEffects: canvas.annotationEffects.lane,
    captions: undefined,
    text: undefined,
    watermark: undefined,
  };
  const signal = new AbortController().signal;
  load.mockImplementation(async (ids: string[]) => {
    if (ids.includes(missing)) throw new LibraryFontUnavailable();
  });
  return (range: Parameters<typeof prepareReviewExportFonts>[2], times: number[] = []) =>
    prepareReviewExportFonts(effective, buildReviewTimeMap(4, []), range, signal, {
      montage,
      positions: times.map((resultTime) => ({ resultTime })),
    });
}

function twoTracks(hidden: 'graphics' | 'track' | 'none'): ReviewSequence {
  const base = sequenceFixture(4);
  const source = base.tracks[0]!;
  const clip = source.clips[0]!;
  return {
    ...base,
    tracks: [
      {
        ...source,
        bindings: [
          { id: 'own', kind: 'label', itemId: 'title', time: 'project', position: 'layer' },
        ],
        clips: [
          {
            ...clip,
            bindings: [
              {
                id: 'other',
                kind: 'label',
                itemId: 'moved',
                time: 'material',
                position: 'layer',
                positionTrackId: 'second',
                anchor: [{ start: 1, end: 3, offset: 0, rate: 1 }],
              },
            ],
          },
        ],
      },
      {
        ...source,
        id: 'second',
        visible: hidden !== 'track',
        hiddenLanes: hidden === 'graphics' ? ['annotationEffects'] : [],
        hidden: [{ start: 2, end: 2.5 }],
        clips: [{ ...clip, id: 'b', occurrenceId: 'next', start: 2, sourceEnd: 2 }],
      },
    ],
  };
}

it.each(['graphics', 'track'] as const)(
  'keeps the first title exportable when the destination %s is hidden',
  async (hidden) => {
    const prepare = layerExport(twoTracks(hidden));
    await prepare({ start: 0, end: 4 }, [0, 1.5, 2.5, 3]);
    expect(load).toHaveBeenCalledExactlyOnceWith(['face-oswald'], {
      strict: true,
      signal: expect.any(AbortSignal),
    });
  }
);

it('requires a retargeted title only during the visible destination occurrence', async () => {
  const prepare = layerExport(twoTracks('none'));
  await prepare({ start: 0, end: 2.5 }, [0, 1.5, 2, 2.5]);
  expect(load.mock.calls[0]![0]).toEqual(['face-oswald']);
  await prepare({ time: 3 });
  expect(load).toHaveBeenCalledTimes(1);
  await expect(prepare({ time: 2.5 })).rejects.toMatchObject({ reasons: ['font-unavailable'] });
  await expect(prepare({ start: 2.5, end: 4 }, [2.5, 3])).rejects.toMatchObject({
    reasons: ['font-unavailable'],
  });
  expect(load.mock.calls.at(-1)![0]).toEqual(['face-oswald', missing]);
});

it('requires an outgoing title retained in a join beyond its own clip', async () => {
  const sequence = sequenceFixture(4);
  const source = sequence.tracks[0]!;
  const clip = source.clips[0]!;
  const prepare = layerExport({
    ...sequence,
    tracks: [
      {
        ...source,
        clips: [
          {
            ...clip,
            sourceEnd: 2,
            bindings: [
              {
                id: 'out',
                kind: 'label',
                itemId: 'moved',
                time: 'material',
                position: 'layer',
                anchor: [{ start: 1, end: 2, offset: 0, rate: 1 }],
              },
            ],
          },
          { ...clip, id: 'right', start: 2, sourceStart: 2, occurrenceId: 'second' },
        ],
        joins: [
          {
            leftId: clip.id,
            rightId: 'right',
            settings: { type: 'dissolve', before: 0.25, after: 0.25 },
          },
        ],
      },
    ],
  });
  await expect(prepare({ time: 2.125 })).rejects.toMatchObject({ reasons: ['font-unavailable'] });
  await prepare({ time: 2.5 });
  expect(load.mock.calls.at(-1)![0]).toEqual(['face-oswald']);
});
