// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { it, vi, expect } from 'vitest';
import {
  createReviewRectangle,
  editRectangleKeys,
} from '../../features/video/review/annotation-effects/shape';
import { createReviewAnnotationGeometry } from './annotation-effects-geometry';
import type { ReviewAnnotationEditing } from './annotation-effects-overlay';
import { LiveRegionArea, resizeLiveArea } from './live-region-area';
it('moves the sample on its curve independently of the destination and releases handles at the end', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const size = { x: 350, y: 0, width: 640, height: 360 };
  const geometry = createReviewAnnotationGeometry({
    source: size,
    output: size,
    background: { enabled: false },
    camera: { scale: 2, centerX: 0.5, centerY: 0.5 },
  })!;
  let clip = editRectangleKeys(createReviewRectangle(1, 4, 0, true), [
    { at: 0, property: 'sourceX', value: 0.15 },
  ]);
  const host = document.createElement('div'),
    root = createRoot(host);
  const changeShape: ReviewAnnotationEditing['editor']['changeShape'] = (_, edit) => {
    clip = edit(structuredClone(clip));
  };
  let source = true;
  const render = (time: number) => {
    const binding = {
      editor: { previewLane: { enabled: true, shapeClips: [clip] }, changeShape },
      liveView: {
        source,
        blocked: false,
        select: (value: boolean) => {
          source = value;
          render(time);
        },
      },
      selectedId: clip.id,
      segments: [],
      time,
    } as unknown as ReviewAnnotationEditing;
    act(() => root.render(<LiveRegionArea binding={binding} geometry={geometry} size={size} />));
  };
  const move = () =>
    act(() => {
      host
        .querySelector('[data-focus-frame]')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
  try {
    render(2);
    expect(
      parseFloat(host.querySelector<HTMLElement>('[data-focus-frame]')!.style.left)
    ).toBeCloseTo(15, 5);
    move();
    expect(clip.keys?.sourceX?.[1]?.at).toBe(1);
    expect(clip.x).toBe(0.1);
    render(2);
    act(() => host.querySelectorAll('button')[1]!.click());
    move();
    expect(clip.x).toBeGreaterThan(0.1);
    expect(clip.sourceX).toBe(0.15);
    clip = { ...clip, x: -0.1, width: 1.2, sourceHeight: 0.005 };
    render(2);
    move();
    expect(clip.width).toBe(1.2);
    expect(clip.x).toBeCloseTo(-0.09);
    act(() => host.querySelectorAll('button')[0]!.click());
    move();
    expect(clip.sourceHeight).toBe(0.005);
    render(4);
    expect(host.childElementCount).toBe(0);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('resizes a rotated copy in its local axes and keeps the opposite corner fixed', () => {
  const box = { x: 0.25, y: 0.25, width: 0.5, height: 0.5 };
  const plane = { width: 640, height: 360 };
  const after = resizeLiveArea(box, 'se', 36 / 640, 0, plane, 90, false);
  expect(after.width).toBeCloseTo(0.5);
  expect(after.height).toBeCloseTo(0.4);
  expect(after.x).toBeCloseTo(0.25 + 18 / 640);
  expect(after.y).toBeCloseTo(0.3);
  expect(resizeLiveArea(box, 'nw', -0.5, -0.5, plane, 0, true)).toEqual({
    x: 0,
    y: 0,
    width: 0.75,
    height: 0.75,
  });
});
