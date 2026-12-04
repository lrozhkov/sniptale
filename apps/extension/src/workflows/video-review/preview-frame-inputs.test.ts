import { expect, it } from 'vitest';
import { createQuickEditWebcam } from '../../features/video/review/advanced/webcam';
import { buildReviewCameraTimeMap } from '../../features/video/review/timeline';
import { projectReviewWebcam } from '../../features/video/review/timeline-placement';
import { planReviewPreviewFrameInputs } from './preview-frame-inputs';

const size = { width: 1280, height: 720 };

it.each([true, false])(
  'declares camera samples for a recording hold with shiftCamera=%s',
  (shiftCamera) => {
    const webcam = createQuickEditWebcam('camera', size, size);
    webcam.offsetSeconds = 0.75;
    const segments = buildReviewCameraTimeMap(20, [
      {
        kind: 'freeze',
        id: 'hold',
        start: 5,
        end: 5,
        requestedStart: 5,
        requestedEnd: 5,
        frameTime: 5,
        frameDuration: 1 / 30,
        duration: 1.5,
        shiftCamera,
      },
    ]);
    const settings = projectReviewWebcam(webcam, segments)!;
    const first = planReviewPreviewFrameInputs(5, 5.2, { settings, duration: 20 }, null);
    const later = planReviewPreviewFrameInputs(5, 5.7, { settings, duration: 20 }, null);

    expect([first.sourceTime, later.sourceTime]).toEqual([5, 5]);
    expect([first.resultTime, later.resultTime]).toEqual([5.2, 5.7]);
    expect(first.camera).toMatchObject({
      kind: 'sample',
      assetId: 'camera',
      sample: { time: shiftCamera ? 4.25 : 4.45 },
    });
    expect(later.camera).toMatchObject({
      kind: 'sample',
      assetId: 'camera',
      sample: { time: shiftCamera ? 4.25 : 4.95 },
    });
  }
);

it('distinguishes unresolved camera metadata from an authored hidden phase', () => {
  const settings = createQuickEditWebcam('camera', size, size);
  settings.hiddenRanges = [{ id: 'hidden', start: 0, end: 2 }];
  expect(
    planReviewPreviewFrameInputs(1, 1, { settings, duration: undefined }, null).camera
  ).toEqual({ kind: 'metadata', assetId: 'camera' });
  expect(planReviewPreviewFrameInputs(1, 1, { settings, duration: 20 }, null).camera).toBeNull();
  expect(planReviewPreviewFrameInputs(3, 3, { settings, duration: 20 }, null).camera).toMatchObject(
    { kind: 'sample', assetId: 'camera', sample: { time: 3 } }
  );
});
