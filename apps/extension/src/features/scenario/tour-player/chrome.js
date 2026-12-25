const HIDE_DELAY_MS = 2000;

/**
 * One chrome controller owns the overlay visibility: playback updates only
 * re-evaluate state, while real user activity, hover, and pointer gestures
 * keep the toolbar visible and restart the countdown.
 */
export function createTourChrome(root, signal) {
  const document = root.ownerDocument;
  const win = document.defaultView ?? globalThis;
  let timer = 0;
  let playing = false;
  let state = 'ready';
  let hovering = false;
  let gesture = false;
  let pointerFocus = false;
  const toolbar = () => root.querySelector('.tour-toolbar');
  const isToolbarTarget = (target) => {
    const bar = toolbar();
    return Boolean(
      bar && target && typeof target === 'object' && 'nodeType' in target && bar.contains(target)
    );
  };
  const navigationOpen = () => root.querySelector('[data-tour-navigation]')?.open === true;
  const focused = () =>
    !pointerFocus && Boolean(toolbar()?.contains(root.getRootNode().activeElement));
  const pinned = () => hovering || gesture || navigationOpen() || focused();
  const interactive = () => playing && state === 'ready' && !document.hidden && !pinned();
  const cancel = () => {
    globalThis.clearTimeout(timer);
    timer = 0;
  };
  const schedule = () => {
    timer = globalThis.setTimeout(() => {
      timer = 0;
      if (interactive()) root.dataset.tourChromeHidden = 'true';
    }, HIDE_DELAY_MS);
  };
  const evaluate = () => {
    cancel();
    root.dataset.tourPlaying = String(playing);
    if (!interactive()) {
      root.dataset.tourChromeHidden = 'false';
      return;
    }
    schedule();
  };
  const activity = () => {
    root.dataset.tourChromeHidden = 'false';
    cancel();
    if (interactive()) schedule();
  };
  const onPointerMove = (event) => {
    hovering = event.pointerType !== 'touch' && isToolbarTarget(event.target);
    activity();
  };
  const onPointerDown = (event) => {
    hovering = isToolbarTarget(event.target);
    pointerFocus = hovering;
    gesture = hovering;
    if (event.pointerType === 'touch') hovering = false;
    activity();
  };
  const onPointerLeave = () => {
    hovering = false;
    cancel();
    if (interactive()) schedule();
  };
  const onPointerRelease = () => {
    if (!gesture) return;
    gesture = false;
    activity();
  };
  root.addEventListener('pointermove', onPointerMove, { signal, passive: true });
  root.addEventListener('pointerdown', onPointerDown, { signal, passive: true });
  root.addEventListener('pointerleave', onPointerLeave, { signal, passive: true });
  for (const type of ['touchstart', 'focusin'])
    root.addEventListener(type, activity, { signal, passive: true });
  root.addEventListener(
    'focusout',
    () =>
      queueMicrotask(() => {
        if (!signal.aborted) activity();
      }),
    { signal }
  );
  win.addEventListener(
    'blur',
    () => {
      hovering = false;
      onPointerRelease();
    },
    { signal }
  );
  win.addEventListener('pointerup', onPointerRelease, { signal, passive: true });
  win.addEventListener('pointercancel', onPointerRelease, { signal, passive: true });
  document.addEventListener(
    'keydown',
    () => {
      pointerFocus = false;
      activity();
    },
    { signal, capture: true }
  );
  document.addEventListener('visibilitychange', evaluate, { signal });
  signal.addEventListener('abort', cancel, { once: true });
  return {
    update(next) {
      const changed = next.playing !== playing || next.state !== state;
      playing = Boolean(next.playing);
      state = next.state;
      if (changed) evaluate();
    },
  };
}
