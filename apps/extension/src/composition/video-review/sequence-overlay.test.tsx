// @vitest-environment jsdom
import { ReviewFeedbackHost, ReviewFeedbackProvider } from './feedback';
import { translate } from '../../platform/i18n';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import {
  invertQuickEditProjection,
  projectQuickEditPoint,
} from '../../features/video/composition/motion/spatial-geometry';
import { createQuickEditAdvancedContent } from '../../features/video/review/advanced/defaults';
import { createQuickEditZoomRegion, spatialFocus } from '../../features/video/review/advanced/zoom';
import { createQuickEditWebcam } from '../../features/video/review/advanced/webcam';
import { createReviewRectangle } from '../../features/video/review/annotation-effects/shape';
import type { SequenceTrack } from '../../features/video/review/montage/model';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { prepareSequenceExecution } from '../../workflows/video-review/sequence-frames';
import {
  createReviewAnnotationGeometry,
  reviewAnnotationCanonicalPointer,
} from './annotation-effects-geometry';
import type { ReviewAnnotationEditing } from './annotation-effects-overlay';
import { monitorExecution, originalView } from './preview-monitor';
import {
  ReviewSequenceOverlay,
  selectedSequenceGeometry,
  sequenceCursorPlane,
} from './sequence-overlay';
import { ReviewSequenceContext } from './use-sequence';

const size = { width: 960, height: 540 };
const output = { width: 1920, height: 1080 };
const geometry = createReviewAnnotationGeometry({
  source: output,
  output,
  camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
  background: { enabled: false },
})!;

function fixture(
  header = false,
  shape: 'rounded' | 'circle' = 'rounded',
  fit?: 'contain' | 'cover'
) {
  const sequence = sequenceFixture();
  const screen = sequence.tracks[0]!;
  const source = {
    ...sequence.sources[0]!,
    id: 'B',
    assetId: 'camera',
    mediaId: 'portrait',
    width: 540,
    height: 960,
  };
  const camera = createQuickEditWebcam(source.assetId, source, output);
  const local = createReviewRectangle(0, 8, 1);
  const global = createReviewRectangle(0, 8, 2);
  const lane = { enabled: true, instances: [], shapeClips: [local, global] };
  const content = { ...createQuickEditAdvancedContent(), annotationEffects: lane };
  const video: SequenceTrack = {
    ...screen,
    id: 'camera',
    hidden: [{ start: 3, end: 4 }],
    ...(header
      ? { appearance: { ...screen.appearance, windowHeader: DEFAULT_WINDOW_HEADER } }
      : {}),
    position: { layout: { kind: 'window' }, placement: { x: 0.5, y: 0, width: 0.5, height: 1 } },
    decoration: { appearance: { ...camera.appearance, shape }, mirrored: true },
    clips: [
      {
        ...screen.clips[0]!,
        id: 'B1',
        occurrenceId: 'camera-1',
        sourceId: 'B',
        bindings: [
          { kind: 'shape', id: 'linked', itemId: local.id, position: 'layer', time: 'material' },
        ],
      },
    ],
  };
  const exec = prepareSequenceExecution(
    {
      ...sequence,
      tracks: [screen, video],
      ...(fit ? { composition: { initial: { items: [{ id: video.id, fit }] }, points: [] } } : {}),
      sources: [...sequence.sources, source],
    },
    output,
    { read: vi.fn() },
    content
  );
  const binding: ReviewAnnotationEditing = {
    editor: {
      previewLane: lane,
      bodyMeasurements: new Map(),
      cancelGesture: vi.fn(),
    } as unknown as ReviewAnnotationEditing['editor'],
    selectedId: local.id,
    segments: [],
    snapshots: [],
    time: 1,
    busy: false,
    onSelect: vi.fn(),
  };
  return { exec, binding, local, global };
}

it('uses the isolated portrait source for both graphics and path points', () => {
  const { exec, binding } = fixture(true);
  const content = exec.layerContext!.content!;
  const motion = {
    id: 'motion',
    start: 0,
    end: 8,
    enabled: true,
    shape: 'arrow' as const,
    size: 32,
    color: '#000000',
    outline: '#ffffff',
    shadow: false,
    easing: 'linear' as const,
    points: [
      { id: 'start', at: 0, x: 0.2, y: 0.3 },
      { id: 'end', at: 1, x: 0.8, y: 0.7 },
    ],
  };
  const tracks = exec.sequence.tracks.map((track) =>
    track.id === 'camera'
      ? {
          ...track,
          bindings: [
            { kind: 'cursor', id: 'path', itemId: motion.id, time: 'project', position: 'layer' },
          ] as const,
        }
      : track
  );
  const full = prepareSequenceExecution({ ...exec.sequence, tracks }, output, exec.media, {
    ...content,
    cursorMotions: [motion],
  });
  const view = { ...originalView('camera'), graphics: true, actions: true };
  const isolated = monitorExecution(full, view);
  const local = selectedSequenceGeometry(isolated, binding, geometry, size, 1)!;
  const center = projectQuickEditPoint(local.layer!.matrix, {
    x: local.viewport.width / 2,
    y: local.viewport.height / 2,
  })!;
  expect(center.x).toBeCloseTo(480, 8);
  expect(center.y).toBeCloseTo(270, 8);
  const plane = sequenceCursorPlane(isolated, motion.id, geometry, size, 1)!;
  const point = projectQuickEditPoint(plane.projection, { x: 270, y: 480 })!;
  expect(point.x).toBeCloseTo(center.x, 8);
  expect(point.y).toBeCloseTo(center.y, 8);
  const inverse = invertQuickEditProjection(plane.projection)!;
  const moved = projectQuickEditPoint(inverse, { x: 480, y: 135 })!;
  expect(moved.x / plane.video.width).toBeCloseTo(0.5, 8);
  expect(moved.y / plane.video.height).toBeCloseTo(0.25, 8);
  expect(sequenceCursorPlane(isolated, motion.id, geometry, size, 8)).toBeNull();
  expect(sequenceCursorPlane(full, motion.id, geometry, size, 3.5)).toBeNull();
  const mirrored = sequenceCursorPlane(full, motion.id, geometry, size, 4)!;
  const left = projectQuickEditPoint(mirrored.projection, { x: 200, y: 480 })!;
  const right = projectQuickEditPoint(mirrored.projection, { x: 340, y: 480 })!;
  expect(left.x).toBeGreaterThan(right.x);
  const covered = prepareSequenceExecution(
    { ...full.sequence, tracks: [...tracks].reverse() },
    output,
    full.media,
    full.layerContext!.content
  );
  expect(sequenceCursorPlane(covered, motion.id, geometry, size, 4)).toBeNull();
  const other = monitorExecution(full, { ...view, trackId: 'screen' });
  expect(sequenceCursorPlane(other, motion.id, geometry, size, 1)).toBeNull();
});

it('selects and drags a shape in the isolated view without the composition mirror', () => {
  const { exec, binding, local } = fixture();
  const isolated = monitorExecution(exec, { ...originalView('camera'), graphics: true });
  const host = document.createElement('div');
  host.setAttribute('data-ui', 'gallery.videoReview.stage');
  vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 960, 540));
  const root = createRoot(host);
  const previewGesture = vi.fn();
  const commitGesture = vi.fn(async () => true);
  const editor = {
    ...binding.editor,
    beginGesture: vi.fn(() => true),
    previewGesture,
    commitGesture,
  };
  const draw = (selectedId: string | null) =>
    act(() =>
      root.render(
        <ReviewSequenceContext.Provider value={isolated}>
          <ReviewSequenceOverlay
            binding={{ ...binding, editor, selectedId }}
            geometry={geometry}
            size={size}
            time={1}
          />
        </ReviewSequenceContext.Provider>
      )
    );
  try {
    draw(null);
    const target = host.querySelector<SVGElement>('[data-shape-id="' + local.id + '"]')!;
    const svg = target.ownerSVGElement!;
    svg.setPointerCapture = vi.fn();
    svg.hasPointerCapture = () => false;
    const pointer = (kind: string, clientX: number) => {
      const event = new MouseEvent(kind, { bubbles: true, clientX, clientY: 270, button: 0 });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      act(() => {
        target.dispatchEvent(event);
      });
    };
    pointer('pointerdown', 480);
    expect(binding.onSelect).toHaveBeenCalledWith(local.id);
    draw(local.id);
    expect(target.getAttribute('aria-pressed')).toBe('true');
    pointer('pointermove', 576);
    pointer('pointerup', 576);
    expect(previewGesture.mock.lastCall?.[0].x).toBeCloseTo(local.x + 0.1, 8);
    expect(commitGesture).toHaveBeenCalledTimes(1);
  } finally {
    act(() => root.unmount());
  }
});

it('maps the selected layer through portrait cover, mirror, CSS fitting and the inverse pointer transform', () => {
  const { exec, binding, global } = fixture();
  const local = selectedSequenceGeometry(exec, binding, geometry, size, 1)!;
  expect(local.viewport).toEqual({ width: 540, height: 960 });
  const center = projectQuickEditPoint(local.layer!.matrix, { x: 270, y: 480 })!;
  expect(center.x).toBeCloseTo(720, 8);
  expect(center.y).toBeCloseTo(270, 8);
  const host = document.createElement('div');
  host.setAttribute('data-ui', 'gallery.videoReview.stage');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  expect(reviewAnnotationCanonicalPointer(svg, local, { clientX: 0, clientY: 0 })).toBeNull();
  host.append(svg);
  vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 480, 270));
  const pointer = reviewAnnotationCanonicalPointer(svg, local, {
    clientX: 10 + 400,
    clientY: 20 + 135,
  })!;
  expect(pointer.x).toBeCloseTo(180, 8);
  expect(pointer.y).toBeCloseTo(480, 8);
  expect(
    selectedSequenceGeometry(exec, { ...binding, selectedId: global.id }, geometry, size, 1)
  ).toBe(geometry);
});

it('fits the camera into a styled window without placing controls on its title bar', () => {
  const { exec, binding } = fixture(true, 'rounded', 'contain');
  const local = selectedSequenceGeometry(exec, binding, geometry, size, 1)!;
  const toStage = (x: number, y: number) =>
    projectQuickEditPoint(
      local.layer!.matrix,
      projectQuickEditPoint(local.contentToViewport, { x, y })!
    )!;
  const topLeft = toStage(540, 0);
  const bottomRight = toStage(0, 960);
  expect(topLeft.x).toBeLessThan(bottomRight.x);
  expect(topLeft.y).toBeGreaterThan(0);
  expect(topLeft.x).toBeGreaterThan(480);
  expect(bottomRight.x).toBeLessThan(960);
  expect(bottomRight.y).toBeLessThanOrEqual(540.000001);
});

it('keeps the visible crop below the local title bar when the portrait fills the cell', () => {
  const { exec, binding } = fixture(true);
  const local = selectedSequenceGeometry(exec, binding, geometry, size, 1)!;
  const crop = local.clip.crop!;
  expect(crop.y).toBeGreaterThan(local.clip.rect.y);
  expect(crop.y + crop.height).toBeCloseTo(local.clip.rect.y + local.clip.rect.height, 6);
});

it.each(['rounded', 'circle'] as const)(
  'clips local overlays to the %s camera and hides them with the layer',
  (shape) => {
    const { exec, binding, local, global } = fixture(false, shape);
    const host = document.createElement('div');
    const root = createRoot(host);
    const draw = (time: number) =>
      act(() =>
        root.render(
          <ReviewFeedbackProvider>
            <ReviewSequenceContext.Provider value={exec}>
              <ReviewSequenceOverlay
                binding={{ ...binding, time }}
                geometry={geometry}
                size={size}
                time={time}
              />
            </ReviewSequenceContext.Provider>
            <ReviewFeedbackHost />
          </ReviewFeedbackProvider>
        )
      );
    const targets = (id: string) => host.querySelectorAll('[data-shape-id="' + id + '"]');
    vi.useFakeTimers();
    try {
      draw(1);
      expect(targets(local.id)).toHaveLength(1);
      expect(targets(global.id)).toHaveLength(1);
      const layer = host.querySelector('[data-review-annotation-layer="camera"]')!;
      expect(layer.contains(targets(local.id)[0]!)).toBe(true);
      expect(layer.contains(targets(global.id)[0]!)).toBe(false);
      expect(targets(local.id)[0]?.getAttribute('aria-pressed')).toBe('true');
      draw(3.1);
      expect(host.querySelector('.sniptale-toast-info[role="status"]')?.textContent).toBe(
        translate('gallery.videoReview.graphicWithoutVideo')
      );
      expect(binding.editor.cancelGesture).not.toHaveBeenCalled();
      expect(targets(local.id)).toHaveLength(0);
      expect(targets(global.id)).toHaveLength(1);
      act(() => {
        vi.advanceTimersByTime(3300);
      });
      expect(host.querySelector('[role="status"]')).toBeNull();
      draw(4);
      expect(host.querySelector('[role="status"]')).toBeNull();
      expect(targets(local.id)).toHaveLength(1);
    } finally {
      act(() => root.unmount());
      vi.useRealTimers();
    }
  }
);

it('turns the graphic and its inverse pointer mapping with the layer camera only', () => {
  const { exec, binding, global } = fixture();
  const orbit = spatialFocus(createQuickEditZoomRegion({ id: 'turn', at: 0, duration: 3 }));
  orbit.perspective = { ...orbit.perspective!, rotateY: 18 };
  const tracks = exec.sequence.tracks.map((track) =>
    track.id === 'camera'
      ? {
          ...track,
          bindings: [
            {
              kind: 'focus',
              id: 'focus-link',
              itemId: orbit.id,
              time: 'project',
              position: 'layer',
            },
          ] as const,
        }
      : track
  );
  const turned = prepareSequenceExecution({ ...exec.sequence, tracks }, output, exec.media, {
    ...exec.layerContext!.content!,
    zoom: { enabled: true, regions: [orbit] },
  });
  const local = selectedSequenceGeometry(turned, binding, geometry, size, 1)!.layer!;
  const point = { x: 180, y: 370 };
  expect(local.matrix).not.toEqual(
    selectedSequenceGeometry(exec, binding, geometry, size, 1)!.layer!.matrix
  );
  const pointer = projectQuickEditPoint(
    local.inverse,
    projectQuickEditPoint(local.matrix, point)!
  )!;
  expect(pointer.x).toBeCloseTo(point.x, 8);
  expect(pointer.y).toBeCloseTo(point.y, 8);
  expect(
    selectedSequenceGeometry(turned, { ...binding, selectedId: global.id }, geometry, size, 1)
  ).toBe(geometry);
});
