import { useCallback, useEffect, useMemo, useRef, useState, type VideoHTMLAttributes } from 'react';
import { useVideoFullscreen } from './video-fullscreen';
import { clampPlayerTime, type PlayerLiveClock } from './video-player-controller';

/** Owns playback events, commands, and imperative live clock for one mounted source. */
export function useVideoPlayer(initialFit = true) {
  const video = useRef<HTMLVideoElement>(null);
  const probe = useRef(false);
  const timeRef = useRef(0);
  const durationRef = useRef(0);
  const playingRef = useRef(false);
  const listenersRef = useRef(new Set<() => void>());
  const [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [buffering, setBuffering] = useState(false);
  const [error, setError] = useState<'media' | 'action' | null>(null);
  const [fit, setFit] = useState(initialFit);
  const [pending, setPending] = useState(false);
  const ready = duration > 0 && error !== 'media';
  durationRef.current = duration;
  playingRef.current = playing;

  const notifyClock = useCallback(() => {
    for (const listener of listenersRef.current) listener();
  }, []);

  const syncTime = useCallback(
    (rawTime: number, nextDuration = durationRef.current) => {
      if (probe.current) return;
      const next =
        nextDuration > 0
          ? clampPlayerTime(rawTime, nextDuration)
          : Math.max(0, Number.isFinite(rawTime) ? rawTime : 0);
      timeRef.current = next;
      notifyClock();
    },
    [notifyClock]
  );

  const liveClock = useMemo<PlayerLiveClock>(
    () => ({
      subscribe(listener) {
        listenersRef.current.add(listener);
        return () => {
          listenersRef.current.delete(listener);
        };
      },
      isPlaying: () => playingRef.current,
      readTime: () => timeRef.current,
    }),
    []
  );

  useEffect(() => {
    if (!playing || buffering || !ready) return;
    let frame = 0;
    const updatePosition = () => {
      const element = video.current;
      if (!element || element.paused || element.ended) return;
      if (!element.seeking && !probe.current) {
        const next = clampPlayerTime(element.currentTime, durationRef.current);
        if (next !== timeRef.current) {
          timeRef.current = next;
          notifyClock();
        }
      }
      frame = requestAnimationFrame(updatePosition);
    };
    frame = requestAnimationFrame(updatePosition);
    return () => cancelAnimationFrame(frame);
  }, [playing, buffering, ready, duration, notifyClock]);

  const readDuration = (element: HTMLVideoElement) => {
    if (!Number.isFinite(element.duration) || element.duration <= 0) return;
    if (probe.current) {
      probe.current = false;
      element.currentTime = 0;
      timeRef.current = 0;
      notifyClock();
    }
    durationRef.current = element.duration;
    setDuration(element.duration);
  };

  const mediaEvents: VideoHTMLAttributes<HTMLVideoElement> = {
    onLoadedMetadata: (event) => {
      const element = event.currentTarget;
      if (!Number.isFinite(element.duration) || element.duration <= 0) {
        probe.current = true;
        element.currentTime = Number.MAX_SAFE_INTEGER;
      } else readDuration(element);
    },
    onDurationChange: (event) => readDuration(event.currentTarget),
    onTimeUpdate: (event) => syncTime(event.currentTarget.currentTime),
    onPlay: () => {
      playingRef.current = true;
      setPlaying(true);
    },
    onPlaying: () => setBuffering(false),
    onWaiting: (event) => {
      syncTime(event.currentTarget.currentTime);
      setBuffering(true);
    },
    onPause: (event) => {
      syncTime(event.currentTarget.currentTime);
      playingRef.current = false;
      setPlaying(false);
    },
    onEnded: (event) => {
      syncTime(event.currentTarget.currentTime);
      playingRef.current = false;
      setPlaying(false);
      setBuffering(false);
    },
    onSeeking: (event) => syncTime(event.currentTarget.currentTime),
    onSeeked: (event) => syncTime(event.currentTarget.currentTime),
    onVolumeChange: (event) => {
      setVolume(event.currentTarget.volume);
      setMuted(event.currentTarget.muted);
    },
    onRateChange: (event) => setSpeed(event.currentTarget.playbackRate),
    onError: () => setError('media'),
  };

  const { container, fullscreenButton, fullscreen, toggleFullscreen } = useVideoFullscreen({
    pending,
    setPending,
    setError,
  });

  const togglePlayback = async () => {
    if (!video.current || pending || !ready) return;
    setError((current) => (current === 'media' ? current : null));
    if (!video.current.paused) {
      video.current.pause();
      return;
    }
    setPending(true);
    try {
      await video.current.play();
    } catch {
      setError((current) => (current === 'media' ? current : 'action'));
    } finally {
      setPending(false);
    }
  };
  const seek = (value: number) => {
    if (!video.current || !ready || !Number.isFinite(value)) return;
    const clamped = clampPlayerTime(value, duration);
    video.current.currentTime = clamped;
    timeRef.current = clamped;
    notifyClock();
  };

  return {
    video,
    mediaEvents,
    container,
    fullscreenButton,
    duration,
    time: timeRef.current,
    liveClock,
    playing,
    volume,
    muted,
    speed,
    fit,
    fullscreen,
    pending,
    buffering,
    error,
    ready,
    setFit,
    togglePlayback,
    toggleFullscreen,
    seek,
  };
}
