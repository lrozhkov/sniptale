// @vitest-environment jsdom
import {
  createQuickEditBorder,
  createQuickEditSpotlight,
} from '../../features/video/project/scene/focus-appearance';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import {
  ReviewStageFocusControl,
  reviewStagePickRegions,
  ReviewStageFocusTargets,
} from './stage-focus';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { withReviewFocusType } from './zoom-editor';
import { computeQuickEditSceneLayout } from '../../features/video/review/advanced/scene';
import { DEFAULT_CAMERA_PERSPECTIVE } from '../../features/video/project/motion/spatial';

import { buildReviewTimeMap } from '../../features/video/review/timeline';

it('picks the authored region after cut and speed slices, excluding cut-hidden and dormant regions', () => {
  const map = buildReviewTimeMap(10, [
    { id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 },
    {
      id: 'speed',
      kind: 'speed',
      start: 4,
      end: 8,
      requestedStart: 4,
      requestedEnd: 8,
      rate: 2,
      audio: 'speed',
    },
  ]);
  const border = {
    ...createQuickEditZoomRegion({ id: 'authored', at: 0, duration: 8 }),
    border: createQuickEditBorder(),
    sourceAnchor: { start: 0, end: 8 },
  };
  const hidden = { ...border, id: 'hidden', sourceAnchor: { start: 2, end: 4 } };
  expect(
    reviewStagePickRegions(
      [border, hidden, { ...border, id: 'dormant', dormant: true }],
      map,
      3
    ).map((region) => region.id)
  ).toEqual(['authored']);
  expect(reviewStagePickRegions([border], map, 5)).toEqual([]);
});
it('places keyboard-accessible targets over the decorated window and excludes the selected object', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'),
    root = createRoot(host),
    select = vi.fn();
  const a = {
    ...createQuickEditZoomRegion({ id: 'a', at: 0 }),
    border: { ...createQuickEditBorder(), area: { x: 0, y: 0, width: 0.5, height: 0.2 } },
  };
  try {
    act(() =>
      root.render(
        <ReviewStageFocusTargets
          video={{ x: 30, y: 10, width: 400, height: 300 }}
          output={{ width: 500, height: 400 }}
          clip={{ rect: { x: 30, y: 10, width: 400, height: 300 }, radius: 8 }}
          selectedId="selected"
          picker={{
            regions: [
              a,
              { ...a, id: 'selected' },
              createQuickEditZoomRegion({ id: 'camera', at: 0 }),
            ],
            onSelect: select,
          }}
        />
      )
    );
    const button = host.querySelectorAll('button')[1]!;
    expect(host.querySelectorAll('button')).toHaveLength(2);
    expect(host.querySelector('div')!.style.clipPath).toBe('inset(10px 70px 90px 30px round 8px)');
    expect(host.querySelector('button')!.style.width).toBe('400px');
    expect([button.style.left, button.style.top, button.style.width, button.style.height]).toEqual([
      '30px',
      '10px',
      '200px',
      '60px',
    ]);
    act(() => button.click());
    expect(select).toHaveBeenCalledWith('a');
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('matches the unselected circular lens target to its physical circle bounds', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'),
    root = createRoot(host);
  const region = {
    ...createQuickEditZoomRegion({ id: 'circle', at: 0 }),
    spotlight: {
      ...createQuickEditSpotlight(),
      effect: 'magnify' as const,
      lensShape: 'circle' as const,
    },
  };
  try {
    act(() =>
      root.render(
        <ReviewStageFocusTargets
          video={{ x: 0, y: 0, width: 400, height: 200 }}
          output={{ width: 400, height: 200 }}
          picker={{ regions: [region], onSelect: vi.fn() }}
        />
      )
    );
    const button = host.querySelector('button')!;
    expect([button.style.left, button.style.top, button.style.width, button.style.height]).toEqual([
      '150px',
      '50px',
      '100px',
      '100px',
    ]);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('renders 3D stage controls, hides cut-hidden keys, and shows Follow key ghost', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const output = { width: 400, height: 225 };
  const layout = computeQuickEditSceneLayout({
    source: { width: 400, height: 225 },
    background: { enabled: false },
    output,
    camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
  });
  const onChange = vi.fn();
  const onPreview = vi.fn();
  const onInteract = vi.fn();
  const spatialBase = withReviewFocusType(
    createQuickEditZoomRegion({ id: 'spatial-1', at: 0, duration: 4 }),
    '3d'
  );
  const spatialRegion = {
    ...spatialBase,
    perspective: { ...DEFAULT_CAMERA_PERSPECTIVE, enabled: true, rotateX: -12, rotateY: 18 },
    keys: [
      {
        id: 'k1',
        at: 0.25,
        family: '3d' as const,
        perspective: { ...DEFAULT_CAMERA_PERSPECTIVE, enabled: true, rotateX: -12, rotateY: 18 },
      },
    ],
  };
  try {
    // 1. Selected keyed 3D renders spatial tilt handle rather than 2D zoomTarget.
    act(() =>
      root.render(
        <ReviewStageFocusControl
          scene={{ source: { width: 400, height: 225 }, background: { enabled: false } }}
          layout={layout}
          output={output}
          focus={{
            region: spatialRegion,
            selectedKeyId: 'k1',
            spatialTool: 'tilt',
            spatialAxis: 'both',
            onPreview,
            onChange,
            onInteract,
          }}
        />
      )
    );
    expect(host.querySelector('[data-ui="gallery.videoReview.stageSpatialTarget"]')).not.toBeNull();
    expect(host.querySelector('[data-spatial-handle="tilt"]')).not.toBeNull();
    expect(host.querySelector('[data-ui="gallery.videoReview.zoomTarget"]')).toBeNull();

    // 1b. Legacy no-key 3D preserves legacy stage behavior instead of mounting stageSpatialTarget.
    act(() =>
      root.render(
        <ReviewStageFocusControl
          scene={{ source: { width: 400, height: 225 }, background: { enabled: false } }}
          layout={layout}
          output={output}
          focus={{
            region: spatialBase,
            spatialTool: 'tilt',
            spatialAxis: 'both',
            onPreview,
            onChange,
            onInteract,
          }}
        />
      )
    );
    expect(host.querySelector('[data-ui="gallery.videoReview.stageSpatialTarget"]')).toBeNull();
    expect(host.querySelector('[data-spatial-handle="tilt"]')).toBeNull();

    // 2. Cut-hidden key renders no interactive stage handles.
    act(() =>
      root.render(
        <ReviewStageFocusControl
          scene={{ source: { width: 400, height: 225 }, background: { enabled: false } }}
          layout={layout}
          output={output}
          focus={{
            region: spatialRegion,
            selectedKeyId: 'k1',
            unreachable: true,
            onPreview,
            onChange,
            onInteract,
          }}
        />
      )
    );
    expect(host.querySelector('[data-ui="gallery.videoReview.stageSpatialTarget"]')).toBeNull();
    expect(host.querySelector('[data-ui="gallery.videoReview.zoomTarget"]')).toBeNull();

    // 3. Keyed Zoom under Follow shows dashed manual key ghost without interactive pan target.
    const zoomRegion = {
      ...createQuickEditZoomRegion({ id: 'zoom-1', at: 0, duration: 4 }),
      followCursor: true,
      transform: { scale: 2, centerX: 0.25, centerY: 0.75 },
    };
    act(() =>
      root.render(
        <ReviewStageFocusControl
          scene={{ source: { width: 400, height: 225 }, background: { enabled: false } }}
          layout={layout}
          output={output}
          focus={{
            region: zoomRegion,
            selectedKeyId: 'zk1',
            followCursor: true,
            onPreview,
            onChange,
            onInteract,
          }}
        />
      )
    );
    const ghost = host.querySelector(
      '[data-ui="gallery.videoReview.manualKeyGhost"]'
    ) as HTMLElement;
    expect(ghost).not.toBeNull();
    expect(host.querySelector('[data-ui="gallery.videoReview.zoomTarget"]')).toBeNull();
    expect(ghost.style.left).toBe('100px');
    expect(ghost.style.top).toBe('168.75px');
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
