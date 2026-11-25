// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { drawReviewAnnotationText } from '../../workflows/video-review/draw-annotation-text';
import {
  ReviewAnnotationPresetPreview,
  ReviewMediaPresetPreview,
  ReviewTextPresetPreview,
} from './preset-preview';

vi.mock('../../workflows/video-review/draw-annotation-text', () => ({
  drawReviewAnnotationText: vi.fn(),
}));

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it('loads a reel only for an active built-in animation and leaves the fallback icon usable', () => {
  const collection = JSON.parse(
    readFileSync('apps/extension/public/video-effects/collection.json', 'utf8')
  ) as {
    documents: { id: string; sha256: string }[];
  };
  const sourceDigest = collection.documents.find(({ id }) => id === 'sniptale-arrow')!.sha256;
  act(() =>
    root.render(
      <ReviewAnnotationPresetPreview
        template="sniptale-arrow"
        sourceDigest={sourceDigest}
        control="motionStyle"
        value="draw"
        playing={false}
      />
    )
  );
  expect(host.querySelector('img')?.src).toContain('posters/sniptale-arrow-draw.webp');
  expect(host.querySelectorAll('img')).toHaveLength(1);
  act(() =>
    root.render(
      <ReviewAnnotationPresetPreview
        template="sniptale-arrow"
        sourceDigest={sourceDigest}
        control="motionStyle"
        value="fade"
        playing
      />
    )
  );
  const reel = host.querySelector<HTMLImageElement>('.review-preset-reel')!;
  expect(reel.src).toContain('reels/sniptale-arrow-fade.webp');
  act(() => reel.dispatchEvent(new Event('load')));
  expect(reel.hasAttribute('data-ready')).toBe(true);
  const poster = host.querySelector<HTMLImageElement>('.review-preset-poster')!;
  act(() => poster.dispatchEvent(new Event('error')));
  expect(poster.hidden).toBe(true);
  act(() => root.render(<ReviewMediaPresetPreview playing />));
  expect(host.querySelectorAll('img')).toHaveLength(0);
  act(() =>
    root.render(
      <ReviewAnnotationPresetPreview
        sourceDigest={undefined}
        template="custom"
        control="motionStyle"
        value="draw"
        playing
      />
    )
  );
  expect(host.querySelectorAll('img')).toHaveLength(0);
});

it('does not show a built-in reel for a retained document with different bytes', () => {
  const imported = {
    template: 'sniptale-arrow',
    control: 'motionStyle',
    value: 'draw',
    sourceDigest: '0'.repeat(64),
    playing: true,
  };
  act(() => root.render(<ReviewAnnotationPresetPreview {...imported} />));
  expect(host.querySelector('img')).toBeNull();
});

it('samples entrance and exit times on the Gallery canvas and cancels unfinished frames', () => {
  const ctx = { clearRect: vi.fn() };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    ctx as unknown as CanvasRenderingContext2D
  );
  const frames = new Map<number, FrameRequestCallback>();
  let next = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++next, callback);
    return next;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  const tick = (now: number) => {
    const pending = [...frames.values()];
    frames.clear();
    act(() => pending.forEach((callback) => callback(now)));
  };
  act(() => root.render(<ReviewTextPresetPreview phase="entrance" preset="slide" playing />));
  tick(0);
  tick(60);
  tick(61);
  tick(900);
  expect(drawReviewAnnotationText).toHaveBeenLastCalledWith(
    ctx,
    expect.objectContaining({
      entrance: expect.objectContaining({ preset: 'slide' }),
    }),
    0.6,
    expect.anything(),
    expect.anything()
  );
  expect(frames.size).toBe(0);
  act(() => root.render(<ReviewTextPresetPreview phase="exit" preset="fade" playing />));
  tick(0);
  expect(drawReviewAnnotationText).toHaveBeenLastCalledWith(
    ctx,
    expect.objectContaining({
      exit: expect.objectContaining({ preset: 'fade' }),
    }),
    1.4,
    expect.anything(),
    expect.anything()
  );
  expect(frames.size).toBe(1);
  act(() => root.render(<ReviewTextPresetPreview phase="exit" preset="none" playing />));
  expect(frames.size).toBe(0);
});
