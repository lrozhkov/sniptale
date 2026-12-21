// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { createReviewReadyVideoLayer, type ReviewReadyVideoClock } from './preview-ready-video';

const media = {
  url: 'blob:ready',
  start: 1.4,
  end: 2.6,
  handoffEnd: 2.7,
  fps: 30,
  size: { width: 1920, height: 1080 },
};

function fixture() {
  const host = document.createElement('div');
  const video = document.createElement('video');
  const release = vi.fn();
  let latest: ReviewReadyVideoClock | undefined;
  let paused = true;
  let frame: VideoFrameRequestCallback;
  const request = vi.fn((next: VideoFrameRequestCallback) => {
    frame = next;
    return 17;
  });
  const cancel = vi.fn();
  const play = vi.fn(async () => {
    paused = false;
  });
  const pause = vi.fn(() => {
    paused = true;
  });
  const load = vi.fn();
  Object.defineProperties(video, {
    requestVideoFrameCallback: { value: request },
    cancelVideoFrameCallback: { value: cancel },
    paused: { get: () => paused },
    play: { value: play },
    pause: { value: pause },
    load: { value: load },
    readyState: { value: 2 },
    videoWidth: { value: media.size.width },
    videoHeight: { value: media.size.height },
  });
  vi.spyOn(document, 'createElement').mockReturnValueOnce(video);
  const layer = createReviewReadyVideoLayer({
    host,
    media,
    readClock: () => latest,
    reserve: () => ({ release }),
  });
  return {
    host,
    layer,
    video,
    play,
    pause,
    release,
    request,
    cancel,
    load,
    clock(time: number, epoch = 0) {
      latest = { time, epoch, mapRevision: 0, seekRevision: epoch };
      return latest;
    },
    receive(mediaTime: number) {
      frame(performance.now(), {
        expectedDisplayTime: performance.now(),
        presentationTime: performance.now(),
        mediaTime,
        width: media.size.width,
        height: media.size.height,
        presentedFrames: Math.round(mediaTime * media.fps) + 1,
      });
    },
  };
}

afterEach(() => vi.restoreAllMocks());

it('reveals the exact first frame and returns to a Canvas holding the same phase', () => {
  const f = fixture();
  f.receive(0);
  f.layer.publish(1.42, f.clock(1.39));
  expect(f.video.style.opacity).toBe('0');
  f.layer.publish(1.4, f.clock(1.37));
  expect(f.video.style.opacity).toBe('1');
  expect(f.play).not.toHaveBeenCalled();
  f.layer.advance(f.clock(1.4));
  expect(f.play).toHaveBeenCalledOnce();
  f.clock(2.567);
  f.receive(1.167);
  f.layer.publish(2.6, f.clock(2.57));
  expect(f.video.style.opacity).toBe('1');
  f.clock(2.6);
  f.receive(1.2);
  expect(f.video.style.opacity).toBe('0');
  expect(f.pause).toHaveBeenCalledOnce();
  f.layer.dispose();
  expect(f.release).toHaveBeenCalledOnce();
});

it('uses Canvas once the overlap ends when the layers did not accept the same frame', () => {
  const f = fixture();
  f.receive(0);
  f.layer.publish(1.4, f.clock(1.4));
  f.layer.publish(2.6, f.clock(2.57));
  f.clock(2.633);
  f.receive(1.233);
  expect(f.video.style.opacity).toBe('1');
  f.layer.publish(2.7, f.clock(2.67));
  expect(f.video.style.opacity).toBe('0');
  expect(f.pause).toHaveBeenCalledOnce();
  f.layer.dispose();
});

it('hides a stale layer after seek and ignores rejection of the old Play', async () => {
  const f = fixture();
  const latePlay = Promise.withResolvers<void>();
  f.play.mockReturnValueOnce(latePlay.promise);
  f.receive(0);
  f.layer.publish(1.4, f.clock(1.4));
  expect(f.video.style.opacity).toBe('1');
  f.video.currentTime = 0.4;
  f.clock(3.2, 1);
  f.receive(0.433);
  expect(f.video.style.opacity).toBe('0');
  expect(f.video.currentTime).toBe(0);
  latePlay.reject(new Error('Superseded'));
  await Promise.resolve();
  expect(f.host.contains(f.video)).toBe(true);
  expect(f.release).not.toHaveBeenCalled();
  f.receive(0);
  f.layer.publish(1.4, f.clock(1.4, 2));
  expect(f.video.style.opacity).toBe('1');
  expect(f.play).toHaveBeenCalledTimes(2);
  f.layer.dispose();
});

it('releases the decoder and reservation once after a media failure', () => {
  const f = fixture();
  f.receive(0);
  f.layer.publish(1.4, f.clock(1.4));
  f.video.dispatchEvent(new Event('error'));
  expect(f.video.style.opacity).toBe('0');
  expect(f.host.contains(f.video)).toBe(false);
  expect(f.video.hasAttribute('src')).toBe(false);
  expect(f.cancel).toHaveBeenCalledExactlyOnceWith(17);
  expect(f.load).toHaveBeenCalledOnce();
  f.layer.dispose();
  expect(f.release).toHaveBeenCalledOnce();
});
