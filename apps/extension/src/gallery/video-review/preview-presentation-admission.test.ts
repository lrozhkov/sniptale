// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import {
  createPresentationAdmission,
  reviewPreviewReadyFrameCapacity,
} from './preview-presentation-admission';
import type { Description } from './preview-presentation-state';

afterEach(() => vi.unstubAllGlobals());

it('limits extra ready frames by the real publication raster', () => {
  expect(reviewPreviewReadyFrameCapacity({ width: 1920, height: 1080 })).toBe(7);
  expect(reviewPreviewReadyFrameCapacity({ width: 2100, height: 1200 })).toBe(5);
  expect(reviewPreviewReadyFrameCapacity({ width: 3840, height: 2160 })).toBeUndefined();
  expect(reviewPreviewReadyFrameCapacity({ width: 1920, height: 1080 }, 'image')).toBe(12);
  expect(reviewPreviewReadyFrameCapacity({ width: 2100, height: 1200 }, 'image')).toBe(9);
  expect(reviewPreviewReadyFrameCapacity({ width: 3840, height: 2160 }, 'image')).toBeUndefined();
});

it.each(['gpu-surface', 'bitmap'] as const)(
  'describes a %s front independently of the current backend',
  (kind) => {
    vi.stubGlobal('navigator', { gpu: {} });
    const description: Description = {
      renderer: 'gpu',
      scene: {
        source: { width: 10, height: 10 },
        background: { enabled: false },
        zoomRegions: [],
        comments: [],
        keys: [],
        clicks: [],
      },
      dimensions: { canonical: { width: 10, height: 10 }, backing: { width: 10, height: 10 } },
      sourceTime: 0,
      cameraTransform: undefined,
    };
    let retired = false;
    const canvas = document.createElement('canvas');
    const front = {
      canvas,
      outputKind: 'gpu-surface' as const,
      ...(kind === 'bitmap' ? { publishImage: () => canvas } : {}),
      retainedProviderBytes: () => 1200,
      isRetiredProvider: () => retired,
    };
    front.canvas.width = front.canvas.height = 10;
    const admission = createPresentationAdmission(
      () => ({ playing: false, video: null }),
      () => description,
      () => 0,
      () => front
    );
    expect(admission.graph().publication).toMatchObject({
      outputKind: 'gpu-surface',
      previousFrontKind: kind,
      previousProviderBytes: 0,
    });
    retired = true;
    expect(admission.graph().publication.previousProviderBytes).toBe(1200);
    description.renderer = 'legacy';
    expect(admission.graph().publication).toMatchObject({
      outputKind: 'canvas2d',
      previousFrontKind: kind,
      previousProviderBytes: 1200,
    });
    admission.resources.dispose();
  }
);

it('accounts for both captured frames and releases only the frame whose lease settles', () => {
  const description: Description = {
    scene: {
      source: { width: 10, height: 10 },
      background: { enabled: false },
      zoomRegions: [],
      comments: [],
      keys: [],
      clicks: [],
    },
    dimensions: { canonical: { width: 10, height: 10 }, backing: { width: 10, height: 10 } },
    sourceTime: 0,
    cameraTransform: undefined,
  };
  const admission = createPresentationAdmission(
    () => ({ playing: true, video: null }),
    () => description,
    () => 0,
    () => null
  );
  const assets = {
    headerBitmap: null,
    backgroundBitmap: null,
    watermark: null,
    previousWatermarkCache: null,
  };
  const first = admission.reserveSource(16, assets);
  const second = admission.reserveSource(24, assets);
  const firstCamera = admission.cameraResources.bytes('webcam.active', 32);
  const secondCamera = admission.cameraResources.bytes('webcam.active', 48);
  expect(admission.graph().admission.camera.active).toEqual({
    kind: 'video-frame',
    allocationBytes: 80,
  });
  firstCamera.release();
  firstCamera.release();
  expect(admission.graph().admission.camera.active).toEqual({
    kind: 'video-frame',
    allocationBytes: 48,
  });
  secondCamera.release();
  expect(admission.graph().admission.camera.active).toBeNull();
  expect(admission.graph().admission.source).toEqual({ kind: 'video-frame', allocationBytes: 40 });
  first.release();
  expect(admission.graph().admission.source).toEqual({ kind: 'video-frame', allocationBytes: 24 });
  first.release();
  expect(admission.graph().admission.source).toEqual({ kind: 'video-frame', allocationBytes: 24 });
  second.release();
  expect(admission.graph().admission.source).toBeNull();
});

it('uses prepared renderer capacity for annotated allocation and keeps legacy serial', () => {
  const description: Description = {
    renderer: 'gpu',
    scene: {
      source: { width: 10, height: 10 },
      background: { enabled: false },
      zoomRegions: [],
      comments: [],
      keys: [],
      clicks: [],
    },
    dimensions: { canonical: { width: 10, height: 10 }, backing: { width: 10, height: 10 } },
    sourceTime: 0,
    cameraTransform: undefined,
  };
  let capacity: 1 | 2 = 1;
  const maximumInFlight = vi.fn(() => capacity);
  const admission = createPresentationAdmission(
    () => ({ playing: true, video: null }),
    () => description,
    () => 0,
    () => null,
    maximumInFlight
  );
  expect(admission.graph().publication.maximumInFlight).toBe(1);
  capacity = 2;
  expect(admission.graph().publication.maximumInFlight).toBe(2);
  expect(maximumInFlight).toHaveBeenLastCalledWith(description.scene);
  description.renderer = 'legacy';
  expect(admission.graph().publication.maximumInFlight).toBe(1);
  admission.resources.dispose();
});
