import { expect, it, vi } from 'vitest';
import { reviewCaptionReservations } from './caption-reservations';
import type { PreviewScene } from './preview-scene';
import { planReviewCaptions } from '../../features/video/review/caption-plan';
import { createReviewCaptionSettings } from '../../features/video/review/text-document';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { createQuickEditWebcam } from '../../features/video/review/advanced/webcam';
import { createQuickEditWatermark } from '../../features/video/project/scene/watermark';
import { createCanvasComment } from '../../features/video/review/comments';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { measureReviewComment } from './render-comments';
import {
  computeQuickEditSceneLayout,
  evaluateQuickEditCameraAtTime,
} from '../../features/video/review/advanced/scene';
import { REVIEW_KEY_DEFAULT } from '../../features/video/project/action-feedback/key-animation';
import { drawReviewKeys } from './render-key-animation';

const output = { width: 640, height: 360 };
function fixture() {
  const context = {
    save: vi.fn(),
    restore: vi.fn(),
    measureText: vi.fn((text: string) => ({ width: text.length * 6 })),
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    fill: vi.fn(),
    fillText: vi.fn(),
    globalAlpha: 1,
  } as unknown as CanvasRenderingContext2D;
  const scene: PreviewScene = {
    source: output,
    background: { enabled: false },
    zoomRegions: [],
    keys: [],
    comments: [],
    clicks: [],
    captions: {
      document: undefined,
      settings: createReviewCaptionSettings(),
      segments: buildReviewTimeMap(10, []),
    },
  };
  return { context, scene, output, watermarkBounds: { x: 280, y: 300, width: 80, height: 24 } };
}
const contains = (
  outer: { x: number; y: number; width: number; height: number },
  inner: { x: number; y: number; width: number; height: number }
) =>
  outer.x <= inner.x &&
  outer.y <= inner.y &&
  outer.x + outer.width >= inner.x + inner.width - 1e-8 &&
  outer.y + outer.height >= inner.y + inner.height - 1e-8;
it('reserves actual watermark paint and its rotated tiled bounds', () => {
  const args = fixture();
  args.scene.watermark = createQuickEditWatermark('Mark');
  args.scene.watermark.mode = 'text';
  expect(reviewCaptionReservations(args)).toEqual([{ ...args.watermarkBounds, start: 0, end: 10 }]);
  args.scene.watermark.layout = 'tiled';
  args.scene.watermark.tile.rotation = 45;
  const areas = reviewCaptionReservations(args);
  expect(areas.length).toBeGreaterThan(1);
  expect(
    areas.every(
      (area) => area.conservative && area.width > 0 && area.height > 0 && area.x >= 0 && area.y >= 0
    )
  ).toBe(true);
});
it('uses the key painter scale and latest-key lifetime, including equal-start replacement', () => {
  const args = fixture();
  const settings = {
    ...REVIEW_KEY_DEFAULT,
    enabled: true,
    style: { ...REVIEW_KEY_DEFAULT.style, entrance: 'none' as const },
  };
  args.scene.keys = [
    { label: 'Old', settings, start: 0, end: 5 },
    { label: 'Replaced', settings, start: 2, end: 7 },
    { label: 'New', settings, start: 2, end: 3 },
  ];
  const areas = reviewCaptionReservations(args);
  expect(areas.map((area) => [area.start, area.end]).sort((a, b) => a[0]! - b[0]!)).toEqual([
    [0, 2],
    [2, 3],
  ]);
  drawReviewKeys(args.context, args.scene.keys, 2.5, output);
  const painted = vi.mocked(args.context.roundRect).mock.calls.at(-1)!;
  const area = areas.find((entry) => entry.start === 2)!;
  for (const [index, key] of (['x', 'y', 'width', 'height'] as const).entries())
    expect(area[key]).toBeCloseTo(painted[index] as number);
});
it.each(['floating', 'bottom', 'right'] as const)(
  'does not reserve %s camera areas so fitting text over camera matches camera-off parity',
  (layout) => {
    const off = fixture();
    const on = fixture();
    const document = {
      version: 1 as const,
      fragments: [
        {
          id: 'fit',
          start: 0,
          end: 5,
          text: 'Hello',
          originalText: 'Hello',
          timeDomain: 'result' as const,
          revision: 0,
          timingRevision: 0,
          alignment: 'manual' as const,
          showInVideo: true,
        },
      ],
    };
    const settings = { ...createReviewCaptionSettings(), enabled: true };
    off.scene.captions = { document, settings, segments: off.scene.captions!.segments };
    on.scene.captions = { document, settings, segments: on.scene.captions!.segments };
    const webcam = createQuickEditWebcam('camera', output, output);
    if (layout === 'floating') webcam.placement = { x: 0.35, y: 0.72, width: 0.3, height: 0.25 };
    else webcam.split = layout;
    on.scene.webcam = webcam;
    on.scene.webcamDuration = 10;
    const offReservations = reviewCaptionReservations(off);
    const onReservations = reviewCaptionReservations(on);
    expect(offReservations).toEqual([]);
    expect(onReservations).toEqual([]);
    const plan = (reservations: ReturnType<typeof reviewCaptionReservations>) =>
      planReviewCaptions({
        document,
        settings,
        segments: off.scene.captions!.segments,
        output,
        measure: (text) => text.length * 6,
        reservations,
      });
    expect(plan(offReservations).conflicts).toEqual([]);
    expect(plan(onReservations).conflicts).toEqual([]);
  }
);
it('uses the existing comment geometry and ignores comments excluded from burn-in', () => {
  const args = fixture();
  const comment = {
    ...createCanvasComment({ id: 'comment', start: 2, end: 5, position: { x: 0.5, y: 0.7 } }),
    attachment: 'viewport' as const,
    renderToVideo: true,
    resolvedText: 'Comment',
  };
  args.scene.comments = [comment, { ...comment, id: 'hidden', renderToVideo: false }];
  const measured = measureReviewComment(args.context, comment, {
    canvas: output,
    videoTransform: null,
    scale: 1,
  });
  const areas = reviewCaptionReservations(args);
  expect(areas).toHaveLength(1);
  expect(areas[0]).toMatchObject({ start: 2, end: 5 });
  expect(contains(areas[0]!, measured.box!)).toBe(true);
});
it('conservatively bounds content comments across a linked camera translation and scale', () => {
  const args = fixture();
  const first = createQuickEditZoomRegion({ id: 'first', at: 2, duration: 3 });
  first.transform = { scale: 1.6, centerX: 0.3, centerY: 0.5 };
  const second = createQuickEditZoomRegion({ id: 'second', at: 6, duration: 3 });
  second.transform = { scale: 2, centerX: 0.7, centerY: 0.6 };
  first.linkTo = second.id;
  args.scene.zoomRegions = [first, second];
  const comment = {
    ...createCanvasComment({ id: 'comment', start: 1, end: 9, position: { x: 0.5, y: 0.6 } }),
    renderToVideo: true,
    resolvedText: 'Many words in the comment to wrap',
  };
  args.scene.comments = [comment];
  const areas = reviewCaptionReservations(args);
  for (let time = 1; time < 9; time += 0.1) {
    const camera = evaluateQuickEditCameraAtTime(args.scene.zoomRegions, time);
    const layout = computeQuickEditSceneLayout({
      output,
      source: output,
      background: args.scene.background,
      camera,
    });
    const box = measureReviewComment(args.context, comment, {
      canvas: output,
      videoTransform: layout.videoTransform,
      scale: camera.scale,
    }).box!;
    const clipped = {
      x: Math.max(0, box.x),
      y: Math.max(0, box.y),
      width: Math.min(output.width, box.x + box.width) - Math.max(0, box.x),
      height: Math.min(output.height, box.y + box.height) - Math.max(0, box.y),
    };
    if (clipped.width > 0 && clipped.height > 0)
      expect(
        areas.some((area) => area.start <= time && time < area.end && contains(area, clipped))
      ).toBe(true);
  }
});

it('keeps a short moving comment near the top from reserving the unrelated bottom caption area', () => {
  const args = fixture();
  const zoom = createQuickEditZoomRegion({ id: 'zoom', at: 2, duration: 4 });
  zoom.transform = { scale: 1.6, centerX: 0.5, centerY: 0.5 };
  args.scene.zoomRegions = [zoom];
  args.scene.comments = [
    {
      ...createCanvasComment({
        id: 'comment',
        start: 1,
        end: 7,
        position: { x: 0.5, y: 0.1 },
        placement: 'below',
      }),
      renderToVideo: true,
      resolvedText: 'Hi',
    },
  ];
  expect(reviewCaptionReservations(args).every((area) => area.y + area.height < 200)).toBe(true);
});
