import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';

type PlayerError = 'media' | 'action' | null;

function isUserFocusTarget(
  target: EventTarget | null,
  button: HTMLButtonElement | null,
  player: HTMLDivElement | null
): target is Node {
  return (
    target instanceof Node &&
    target !== document.body &&
    target !== document.documentElement &&
    target !== button &&
    !(player !== null && target.contains(player))
  );
}

/** Owns fullscreen focus restoration and document-level state for one player. */
export function useVideoFullscreen({
  pending,
  setPending,
  setError,
}: {
  pending: boolean;
  setPending: Dispatch<SetStateAction<boolean>>;
  setError: Dispatch<SetStateAction<PlayerError>>;
}) {
  const container = useRef<HTMLDivElement>(null);
  const fullscreenButton = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(false);
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    let wasFullscreen = false;
    const onFocusIn = (event: FocusEvent) => {
      if (!restoreFocus.current) return;
      const button = fullscreenButton.current?.querySelector('button') ?? null;
      if (isUserFocusTarget(event.target, button, container.current)) {
        restoreFocus.current = false;
      }
    };
    const update = () => {
      const active = document.fullscreenElement === container.current;
      setFullscreen(active);
      if (active) restoreFocus.current = false;
      else if (wasFullscreen) restoreFocus.current = true;
      wasFullscreen = active;
    };
    document.addEventListener('fullscreenchange', update);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      restoreFocus.current = false;
      document.removeEventListener('fullscreenchange', update);
      document.removeEventListener('focusin', onFocusIn);
    };
  }, []);

  useEffect(() => {
    if (!restoreFocus.current || fullscreen || pending) return;
    restoreFocus.current = false;
    const button = fullscreenButton.current?.querySelector('button') ?? null;
    if (!button || button.disabled) return;
    const active = document.activeElement;
    if (
      isUserFocusTarget(active, button, container.current) &&
      !container.current?.contains(active)
    ) {
      return;
    }
    if (active !== button) button.focus();
  }, [fullscreen, pending]);

  const toggleFullscreen = async () => {
    if (pending) return;
    setPending(true);
    setError((current) => (current === 'media' ? current : null));
    try {
      if (document.fullscreenElement === container.current) await document.exitFullscreen();
      else await container.current?.requestFullscreen();
    } catch {
      setError((current) => (current === 'media' ? current : 'action'));
    } finally {
      setPending(false);
    }
  };

  return { container, fullscreenButton, fullscreen, toggleFullscreen };
}
