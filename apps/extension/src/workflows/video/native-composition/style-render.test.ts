// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { createVideoProjectFromRecording } from '../../../features/video/project/factories/creation';
import { resolveVideoSourceStyleFrame } from '../../../features/video/project/scene/source-style-frame';
import { createStyleRenderer } from './style-render';

it('does not publish an aborted style transition and returns both scratch surfaces for retry', async () => {
  const project = createVideoProjectFromRecording({
    recordingId: 'id',
    filename: 'movie.webm',
    width: 320,
    height: 180,
    size: 100,
    mimeType: 'video/webm',
    duration: 4,
  });
  const clip = project.clips.find((clip) => clip.type === 'VIDEO')!;
  clip.sourceStyles = [
    { id: 'one', start: 0, end: 2, enter: { type: 'dissolve', duration: 1 }, windowHeader: null },
  ];
  const frame = resolveVideoSourceStyleFrame(project, 0.5);
  const target = {
    drawImage: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    setTransform: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
  const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(target);
  const renderer = createStyleRenderer(document, project);
  const controller = new AbortController();
  try {
    await expect(
      renderer.draw(frame, target, controller.signal, async () => controller.abort())
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(target.drawImage).not.toHaveBeenCalled();
    await renderer.draw(frame, target, new AbortController().signal, async () => {});
    expect(target.drawImage).toHaveBeenCalledTimes(2);
  } finally {
    renderer.dispose();
    spy.mockRestore();
  }
});

it('paints a single scene and the configured full fade at the style midpoint', async () => {
  const project = createVideoProjectFromRecording({
    recordingId: 'id',
    filename: 'movie.webm',
    width: 320,
    height: 180,
    size: 100,
    mimeType: 'video/webm',
    duration: 4,
  });
  const clip = project.clips.find((c) => c.type === 'VIDEO')!;
  clip.sourceStyles = [
    {
      id: 'one',
      start: 0,
      end: 2,
      enter: { type: 'fade-black', duration: 1, color: '#112233' },
      windowHeader: null,
    },
  ];
  const target = {
    canvas: { width: 320, height: 180 },
    save: vi.fn(),
    restore: vi.fn(),
    setTransform: vi.fn(),
    fillRect: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
  const renderer = createStyleRenderer(document, project);
  const paint = vi.fn(async () => 42);
  const signal = new AbortController().signal;
  try {
    expect(
      await renderer.draw(resolveVideoSourceStyleFrame(project, 3), target, signal, paint)
    ).toBe(42);
    expect(target.fillRect).not.toHaveBeenCalled();
    const frame = resolveVideoSourceStyleFrame(project, 0.5);
    expect(await renderer.draw(frame, target, signal, paint)).toBe(42);
    expect(paint).toHaveBeenCalledTimes(2);
    expect(target.fillRect).toHaveBeenCalledWith(0, 0, 320, 180);
    expect(target.globalAlpha).toBe(1);
    expect(target.fillStyle).toBe('#112233');
  } finally {
    renderer.dispose();
  }
});
