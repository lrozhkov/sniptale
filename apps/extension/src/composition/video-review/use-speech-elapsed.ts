import { useCallback, useEffect, useRef, useState } from 'react';

/** Owns the 250ms elapsed-second ticker for a mounted speech operation attempt. */
export function useSpeechElapsed() {
  const [elapsed, setElapsed] = useState(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const mountedRef = useRef(true);

  const stop = useCallback(() => {
    if (timerRef.current !== null) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stop();
    };
  }, [stop]);

  const start = useCallback(() => {
    stop();
    const started = performance.now();
    if (mountedRef.current) setElapsed(0);
    const timer = setInterval(() => {
      if (mountedRef.current) {
        setElapsed(Math.floor((performance.now() - started) / 1000));
      }
    }, 250);
    timerRef.current = timer;
    return () => {
      if (timerRef.current === timer) {
        clearInterval(timer);
        timerRef.current = null;
      }
    };
  }, [stop]);

  return { elapsed, start, stop };
}
