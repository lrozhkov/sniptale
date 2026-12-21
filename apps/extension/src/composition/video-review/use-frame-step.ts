import { useEffect, useRef } from 'react';

const FPS = 30;
const HOLD_MS = 180;
const RAMP_SECONDS = 0.8;
const START_SPEED = 0.2;

/** Integrate a linear speed ramp so key repeat settings cannot change playback speed. */
function heldFrames(seconds: number) {
  const ramp = Math.min(seconds, RAMP_SECONDS);
  const distance =
    START_SPEED * ramp + ((1 - START_SPEED) * ramp * ramp) / (2 * RAMP_SECONDS) + (seconds - ramp);
  return 1 + Math.floor(distance * FPS);
}

export function useFrameStep(
  step: (direction: -1 | 1, elapsed: number, delta: number) => void,
  blocked: boolean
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
      const next = heldFrames(Math.max(0, performance.now() - start) / 1000);
      timer.current = window.setTimeout(tick, 1000 / FPS);
      if (next === frames) return;
      latest.current(direction, next / FPS, (next - frames) / FPS);
      frames = next;
    };
    timer.current = window.setTimeout(tick, HOLD_MS);
    latest.current(direction, 1 / FPS, 1 / FPS);
  };
}
