import { useEffect, useLayoutEffect, useRef } from 'react';
import { createFrameReader, stepReviewFrame } from './review-frame-step';
import type { ReviewCommandContext, ReviewCommandPort } from './command-context';
import type { ReviewSequenceExecution } from '../../workflows/video-review/sequence-frames';

const FPS = 30;
const HOLD_MS = 180;
const RAMP_SECONDS = 0.8;
const START_SPEED = 0.2;

/** Integrate a linear speed ramp so key repeat settings cannot change playback speed. */
function heldFrames(seconds: number, fps: number) {
  const ramp = Math.min(seconds, RAMP_SECONDS);
  const distance =
    START_SPEED * ramp + ((1 - START_SPEED) * ramp * ramp) / (2 * RAMP_SECONDS) + (seconds - ramp);
  return 1 + Math.floor(distance * fps);
}

export function useFrameStep(
  step: (direction: -1 | 1, elapsed: number, delta: number) => void,
  blocked: boolean,
  fps = FPS
) {
  const latest = useRef(step);
  latest.current = step;
  const held = useRef('');
  const timer = useRef<number | null>(null);
  const stop = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => {
    if (blocked) return;
    const interrupt = (event: KeyboardEvent) => {
      if (!event.repeat) stop();
    };
    const release = (event: KeyboardEvent) => {
      if (event.key === held.current) stop();
    };
    window.addEventListener('keydown', interrupt, true);
    window.addEventListener('keyup', release, true);
    window.addEventListener('blur', stop, true);
    window.addEventListener('pointerdown', stop, true);
    return () => {
      stop();
      window.removeEventListener('keydown', interrupt, true);
      window.removeEventListener('keyup', release, true);
      window.removeEventListener('blur', stop, true);
      window.removeEventListener('pointerdown', stop, true);
    };
  }, [blocked]);
  return (event: Pick<KeyboardEvent, 'key' | 'repeat'>) => {
    if (blocked || event.repeat) return;
    stop();
    held.current = event.key;
    const direction = event.key === 'ArrowLeft' ? -1 : 1;
    const start = performance.now() + HOLD_MS;
    let frames = 1;
    const tick = () => {
      const next = heldFrames(Math.max(0, performance.now() - start) / 1000, fps);
      timer.current = window.setTimeout(tick, 1000 / fps);
      if (next === frames) return;
      latest.current(direction, next / fps, (next - frames) / fps);
      frames = next;
    };
    timer.current = window.setTimeout(tick, HOLD_MS);
    latest.current(direction, 1 / fps, 1 / fps);
  };
}

type PendingStep = { epoch: number; mapRevision: number; result: Promise<number> };

/** Serialize rapid taps from the requested frame. Only the latest request may move the playhead. */
export function useReviewFrameNavigation(
  commands: ReviewCommandPort,
  execution: ReviewSequenceExecution | undefined,
  blocked: boolean,
  fps: number,
  unavailable: (() => void) | undefined
) {
  const pending = useRef<PendingStep | null>(null);
  const reader = useRef<ReturnType<typeof createFrameReader> | null>(null);
  useLayoutEffect(() => {
    const cancel = () => {
      pending.current = null;
      reader.current?.close();
      reader.current = null;
    };
    const interrupt = (event: KeyboardEvent) => {
      if (event.shiftKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) cancel();
    };
    window.addEventListener('keydown', interrupt, true);
    window.addEventListener('pointerdown', cancel, true);
    window.addEventListener('blur', cancel, true);
    return () => {
      cancel();
      window.removeEventListener('keydown', interrupt, true);
      window.removeEventListener('pointerdown', cancel, true);
      window.removeEventListener('blur', cancel, true);
    };
  }, [commands, execution, blocked]);
  return (
    context: ReviewCommandContext,
    direction: -1 | 1,
    seek: (time: number) => void,
    repeatDelta: number
  ) => {
    const { epoch, mapRevision, resultTime } = context.position;
    if (blocked || resultTime === null) return;
    const previous = pending.current;
    const chained = previous?.epoch === epoch && previous.mapRevision === mapRevision;
    // Holding scrubs at the integrated wall-clock speed, even across a rate change.
    if (repeatDelta > 0) {
      if (!chained) seek(resultTime + direction * repeatDelta);
      return;
    }
    const source = (reader.current ??= createFrameReader());
    const origin = chained ? previous.result : Promise.resolve(resultTime);
    const current = () => {
      const position = commands.capture()?.position;
      return (
        position?.epoch === epoch &&
        position.mapRevision === mapRevision &&
        commands.isCurrent(context, 'temporal')
      );
    };
    const result: Promise<number> = origin.then(async (time) => {
      if (reader.current !== source || !current()) return time;
      try {
        return await stepReviewFrame(context, execution, time, direction, fps, source);
      } catch {
        if (pending.current === request && current()) {
          source.close();
          unavailable?.();
        }
        return time + direction / fps;
      }
    });
    const request = { epoch, mapRevision, result };
    pending.current = request;
    void result.then((time) => {
      if (pending.current !== request) return;
      pending.current = null;
      if (current()) seek(time);
    });
  };
}
