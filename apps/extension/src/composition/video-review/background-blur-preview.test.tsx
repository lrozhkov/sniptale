// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { ReviewStageBackground, ReviewBackgroundBlurPreview } from './background-blur-preview';
import { drawReviewBackgroundPaint } from '../../workflows/video-review/scene-background';
vi.mock('../../workflows/video-review/scene-background', () => ({
  drawReviewBackgroundPaint: vi.fn(),
}));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('paints animated backgrounds at programme time and cancels the playback callback on unmount', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let callback: FrameRequestCallback | undefined;
  const cancel = vi.fn();
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn((next: FrameRequestCallback) => {
      callback = next;
      return 7;
    })
  );
  vi.stubGlobal('cancelAnimationFrame', cancel);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    {} as CanvasRenderingContext2D
  );
  const host = document.createElement('div');
  const root = createRoot(host);
  let programmeTime = 3;
  await act(async () =>
    root.render(
      <ReviewBackgroundBlurPreview
        background={{
          enabled: true,
          type: 'image',
          assetId: 'a',
          imageFit: 'cover',
          layout: { padding: 40, cornerRadius: 12 },
          motion: { mode: 'waves', speed: 50, intensity: 75 },
        }}
        imageUrl={undefined}
        width={1280}
        height={720}
        playing
        getCurrentTime={() => programmeTime}
      />
    )
  );
  expect(drawReviewBackgroundPaint).toHaveBeenLastCalledWith(
    expect.anything(),
    expect.objectContaining({ currentTime: 3 })
  );
  programmeTime = 9;
  await act(async () => callback?.(999999));
  expect(drawReviewBackgroundPaint).toHaveBeenLastCalledWith(
    expect.anything(),
    expect.objectContaining({ currentTime: 9 })
  );
  await act(async () => root.unmount());
  expect(cancel).toHaveBeenCalledWith(7);
});
it('retains the decoded image during blur edits and cancels old URL loads', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const images: HTMLImageElement[] = [];
  vi.stubGlobal('Image', function () {
    const image = document.createElement('img');
    images.push(image);
    return image;
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    {} as CanvasRenderingContext2D
  );
  const host = document.createElement('div');
  const root = createRoot(host);
  const show = (imageUrl: string | undefined, blur: number) =>
    act(() =>
      root.render(
        <ReviewBackgroundBlurPreview
          background={{
            enabled: true,
            type: 'image',
            assetId: 'a',
            imageFit: 'cover',
            layout: { padding: 40, cornerRadius: 12, blur },
          }}
          imageUrl={imageUrl}
          width={4096}
          height={2160}
        />
      )
    );
  show('blob:first', 12);
  await act(async () => images[0]!.dispatchEvent(new Event('load')));
  show('blob:first', 20);
  expect(images).toHaveLength(1);
  expect(drawReviewBackgroundPaint).toHaveBeenLastCalledWith(
    expect.anything(),
    expect.objectContaining({
      image: images[0],
      width: 2048,
      background: expect.objectContaining({ layout: expect.objectContaining({ blur: 10 }) }),
    })
  );
  show('blob:second', 20);
  expect(images[0]!.onload).toBeNull();
  expect(drawReviewBackgroundPaint).toHaveBeenLastCalledWith(
    expect.anything(),
    expect.objectContaining({ image: null })
  );
  show(undefined, 0);
  expect(images[1]!.onload).toBeNull();
  await act(async () => root.unmount());
});

it('switches the solid stage from CSS to one animated paint without a stale color beneath it', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    {} as CanvasRenderingContext2D
  );
  const host = document.createElement('div');
  const root = createRoot(host);
  const base = {
    enabled: true as const,
    type: 'solid' as const,
    color: '#110011ff',
    layout: { padding: 0, cornerRadius: 0 },
  };
  const preset = { mode: 'none' as const, speed: 30, intensity: 30 };
  const props = {
    motion: { x: 0, y: 0, backgroundScale: 1 },
    imageUrl: undefined,
    sceneSize: { width: 200, height: 100 },
  };
  for (const motion of [
    undefined,
    preset,
    {
      ...preset,
      keys: { solidColor: [{ at: 0, id: 'id', transition: 'hold' as const, value: '#112233ff' }] },
    },
  ]) {
    await act(async () =>
      root.render(
        <ReviewStageBackground
          {...props}
          background={{ ...base, ...(motion ? { motion } : {}) }}
          paint="red"
        />
      )
    );
    expect(!!host.querySelector('canvas')).toBe('keys' in (motion ?? {}));
    expect(host.querySelector('div')!.style.background).toBe('keys' in (motion ?? {}) ? '' : 'red');
  }
  await act(async () =>
    root.render(<ReviewStageBackground {...props} background={undefined} paint={null} />)
  );
  expect(host.querySelector('canvas')).toBeNull();
  await act(async () => root.unmount());
});
