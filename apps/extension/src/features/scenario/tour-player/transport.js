const SVG = 'http://www.w3.org/2000/svg';
const FACES = {
  play: {
    fill: 'currentColor',
    d: 'M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z',
  },
  pause: {
    fill: 'currentColor',
    shapes: [
      ['rect', { x: '14', y: '3', width: '5', height: '18', rx: '1' }],
      ['rect', { x: '5', y: '3', width: '5', height: '18', rx: '1' }],
    ],
  },
  retry: { fill: 'none', d: 'M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6' },
  volume: { fill: 'none', d: 'M11 5 6 9H3v6h3l5 4V5zm4 3a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14' },
  volumeMuted: { fill: 'none', d: 'M11 5 6 9H3v6h3l5 4V5zm11 4-6 6m0-6 6 6' },
  contents: { fill: 'none', d: 'M3 4h18v16H3zM14 4v16M17 8h1M17 12h1M17 16h1' },
  previous: { fill: 'none', d: 'm15 18-6-6 6-6' },
  next: { fill: 'none', d: 'm9 18 6-6-6-6' },
  hints: {
    fill: 'none',
    d:
      'M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7' +
      'a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5Z',
  },
};

// Lucide Play, Pause, RotateCcw and X geometry matches the surrounding editor controls.
const NARRATION_FACES = {
  play: {
    fill: 'none',
    d: 'M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z',
  },
  pause: {
    fill: 'none',
    shapes: [
      ['rect', { x: '14', y: '3', width: '5', height: '18', rx: '1' }],
      ['rect', { x: '5', y: '3', width: '5', height: '18', rx: '1' }],
    ],
  },
  replay: { fill: 'none', d: 'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5' },
  close: { fill: 'none', d: 'M18 6 6 18m0-12 12 12' },
};

/** Disposable transport DOM; elapsed time and navigation remain owned by the player. */
export function createTourTransport(root, labels, signal, onToggle, onSeek) {
  const document = root.ownerDocument;
  const close = root.querySelector('[data-tour-hint-close]');
  close?.replaceChildren(createIcon(document, NARRATION_FACES.close));
  for (const name of ['contents', 'previous', 'next', 'hints', 'hint-previous', 'hint-next']) {
    const control = root.querySelector(`[data-tour-${name}]`);
    if (!control) continue;
    control.replaceChildren(createIcon(document, FACES[name.replace('hint-', '')]));
    control.classList.add('tour-icon-button');
    if (name !== 'hints') {
      control.setAttribute('aria-label', labels[name.replace('hint-', '')]);
      control.title = labels[name.replace('hint-', '')];
    }
  }
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tour-button tour-icon-button tour-play-button';
  button.dataset.tourPlay = '';
  button.addEventListener('click', onToggle, { signal });
  const label = document.createElement('span');
  label.className = 'tour-playback-label';
  const time = document.createElement('span');
  time.className = 'tour-time';
  time.dataset.tourTime = '';
  const currentTime = document.createElement('span');
  currentTime.className = 'tour-time-current';
  const totalTime = document.createElement('span');
  totalTime.className = 'tour-time-total';
  time.append(currentTime, totalTime);
  const range = document.createElement('input');
  range.type = 'range';
  range.min = '0';
  range.step = 'any';
  range.className = 'tour-scrub';
  range.dataset.tourSeek = '';
  range.setAttribute('aria-label', labels.seek);
  const rail = document.createElement('span');
  rail.className = 'tour-rail';
  const hint = document.createElement('span');
  hint.className = 'tour-rail-hint';
  hint.hidden = true;
  hint.setAttribute('aria-hidden', 'true');
  rail.append(range, hint);
  const updateRail = bindSections(range, hint, signal, onSeek);
  const status = root.querySelector('[data-tour-status]');
  const playback = root.querySelector('[data-tour-playback]');
  playback.append(button, time, rail);
  let lastSurface;
  const syncPalette = () => {
    const surface = root.style.getPropertyValue('--tour-surface').trim();
    if (surface === lastSurface) return;
    lastSurface = surface;
    root.dataset.playerTheme = (parseHexLuminance(surface) ?? 0) > 0.18 ? 'light' : 'dark';
  };
  syncPalette();
  signal.addEventListener('abort', () => playback.replaceChildren(), { once: true });
  return ({ elapsed, duration, playing, state, mode, sections, section }) => {
    root.dataset.tourMode = mode;
    syncPalette();
    const face = transportFace(state, playing);
    const text =
      state === 'error' || state === 'audio-error'
        ? labels.retry
        : playing
          ? labels.pause
          : labels.play;
    if (button.dataset.tourFace !== face) {
      button.dataset.tourFace = face;
      button.replaceChildren(createIcon(document, FACES[face]), label);
    }
    label.textContent = text;
    button.setAttribute('aria-label', text);
    button.title = text;
    button.disabled = state === 'empty';
    button.setAttribute('aria-pressed', String(playing));
    range.disabled = state === 'empty';
    updateRail(sections, section, elapsed, duration);
    const currentText = formatTime(elapsed);
    const totalText = formatTime(duration);
    const value = `${currentText} / ${totalText}`;
    range.setAttribute('aria-valuetext', value);
    currentTime.textContent = currentText;
    totalTime.textContent = ` / ${totalText}`;
    status.textContent =
      state === 'blocked'
        ? (labels.audioBlocked ?? labels.play)
        : state === 'loading'
          ? labels.loading
          : state === 'audio-error'
            ? (labels.audioError ?? labels.mediaError)
            : state === 'error'
              ? labels.mediaError
              : state === 'choice'
                ? labels.choose
                : '';
    status.hidden = !status.textContent;
  };
}
/** One transport face per playback state; the icon carries meaning, the label stays accessible. */
function transportFace(state, playing) {
  if (state === 'error' || state === 'audio-error') return 'retry';
  return playing ? 'pause' : 'play';
}
function createIcon(document, face) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', face.fill);
  svg.setAttribute('aria-hidden', 'true');
  if (face.fill === 'none') {
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
  }
  for (const [tag, attributes] of face.shapes ?? [['path', { d: face.d }]]) {
    const shape = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attributes)) shape.setAttribute(name, value);
    svg.append(shape);
  }
  return svg;
}
function formatTime(milliseconds) {
  const seconds = Math.floor(milliseconds / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
function parseHexLuminance(value) {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/iu.exec(value);
  if (!match) return null;
  const hex = match[1].length === 3 ? match[1].replace(/./gu, '$&$&') : match[1];
  const channels = [0, 2, 4].map((offset) => {
    const channel = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}
/** Uses the transport icon and accessible vocabulary for explicit narration activation. */
export function createTourNarrationButton(document, label) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tour-button tour-icon-button';
  button.setAttribute('aria-label', label);
  button.title = label;
  button.append(createIcon(document, NARRATION_FACES.play));
  return button;
}

/** Attachment controls contain only command identity; media snapshots project their current face. */
export function createTourNarrationControls(document, labels, id) {
  const group = document.createElement('span');
  group.className = 'tour-narration-controls';
  const toggle = createTourNarrationButton(document, labels.narrationReplay ?? labels.play);
  toggle.dataset.tourNarrationAction = 'replay';
  const replay = createTourNarrationButton(document, labels.narrationReplay ?? labels.retry);
  replay.replaceChildren(createIcon(document, NARRATION_FACES.replay));
  group.append(toggle, replay);
  setTourNarrationIdentity(group, id);
  return group;
}

/** Hint pagination changes the attachment without creating a second audio state. */
export function setTourNarrationIdentity(group, id) {
  group.dataset.tourNarrationControls = id;
  const [toggle, replay] = group.children;
  toggle.dataset.tourNarrationToggle = id;
  toggle.dataset.tourNarration = id;
  replay.dataset.tourNarrationReplay = id;
}

/** Master controls share the mounted transport lifetime; playback owns all input commands. */
export function createTourVolumeControls(root, labels, signal) {
  const document = root.ownerDocument;
  const group = document.createElement('span');
  group.className = 'tour-audio-controls';
  group.dataset.tourAudioControls = '';
  group.hidden = true;
  const mute = createTourNarrationButton(document, labels.mute ?? 'Mute');
  mute.dataset.tourMute = '';
  mute.dataset.tourFace = 'volume';
  mute.replaceChildren(createIcon(document, FACES.volume));
  const volume = document.createElement('input');
  volume.type = 'range';
  volume.min = '0';
  volume.max = '1';
  volume.step = '0.01';
  volume.value = '1';
  volume.dataset.tourVolume = '';
  volume.style.setProperty('--tour-scrub-fill', '100%');
  volume.setAttribute('aria-label', labels.volume ?? 'Volume');
  volume.title = labels.volume ?? 'Volume';
  volume.addEventListener(
    'input',
    () =>
      volume.style.setProperty(
        '--tour-scrub-fill',
        `${Math.round(Math.min(1, Math.max(0, Number(volume.value))) * 100)}%`
      ),
    { signal }
  );
  group.append(mute, volume);
  root.querySelector('[data-tour-playback]').append(group);
  signal.addEventListener('abort', () => group.remove(), { once: true });
  return (available) => {
    group.hidden = !available;
  };
}

/** Re-project after media changes or scene reconstruction; no snapshot is cached in the view. */
export function projectTourAudioControls(root, labels, snapshot) {
  for (const group of root.querySelectorAll('[data-tour-narration-controls]')) {
    const current =
      snapshot.objectId !== null && snapshot.objectId === group.dataset.tourNarrationControls;
    const pausable = current && ['playing', 'loading'].includes(snapshot.status);
    const action = pausable ? 'pause' : current && snapshot.canResume ? 'resume' : 'replay';
    const text =
      action === 'pause'
        ? (labels.narrationPause ?? labels.pause)
        : action === 'resume'
          ? (labels.narrationResume ?? labels.play)
          : (labels.narrationReplay ?? labels.play);
    const toggle = group.querySelector('[data-tour-narration-toggle]');
    toggle.dataset.tourNarrationAction = action;
    group.dataset.tourNarrationStatus = current ? snapshot.status : 'idle';
    toggle.setAttribute('aria-label', text);
    toggle.title = text;
    toggle.setAttribute('aria-pressed', String(pausable));
    const face = pausable ? 'pause' : 'play';
    if (toggle.dataset.tourFace !== face) {
      toggle.dataset.tourFace = face;
      toggle.replaceChildren(createIcon(root.ownerDocument, NARRATION_FACES[face]));
    }
  }
  const volume = root.querySelector('[data-tour-volume]');
  if (volume) {
    const audible = snapshot.muted ? 0 : snapshot.volume;
    volume.value = String(snapshot.volume);
    volume.setAttribute('aria-valuetext', `${Math.round(snapshot.volume * 100)}%`);
    volume.style.setProperty('--tour-scrub-fill', `${Math.round(audible * 100)}%`);
  }
  const mute = root.querySelector('[data-tour-mute]');
  if (mute) {
    const text = snapshot.muted ? (labels.unmute ?? 'Unmute') : (labels.mute ?? 'Mute');
    mute.setAttribute('aria-label', text);
    mute.title = text;
    mute.setAttribute('aria-pressed', String(snapshot.muted));
    const face = snapshot.muted || snapshot.volume === 0 ? 'volumeMuted' : 'volume';
    if (mute.dataset.tourFace !== face) {
      mute.dataset.tourFace = face;
      mute.replaceChildren(createIcon(root.ownerDocument, FACES[face]));
    }
  }
}

/** Music uses one channel-local command group alongside the existing master controls. */
export function createTourMusicControls(root, labels, signal) {
  const document = root.ownerDocument;
  const group = document.createElement('span');
  group.className = 'tour-music-controls';
  group.dataset.tourMusicControls = '';
  group.hidden = true;
  const mute = createTourNarrationButton(document, labels.musicMute ?? 'Mute music');
  mute.dataset.tourMusicMute = '';
  mute.replaceChildren(
    createIcon(document, {
      fill: 'none',
      d: 'M9 18V5l12-2v13M9 8l12-2M9 18a3 3 0 1 1-3-3c2 0 3 1 3 3Zm12-2a3 3 0 1 1-3-3c2 0 3 1 3 3Z',
    })
  );
  const retry = createTourNarrationButton(document, labels.musicRetry ?? 'Retry music');
  retry.dataset.tourMusicRetry = '';
  retry.replaceChildren(createIcon(document, FACES.retry));
  retry.hidden = true;
  group.append(mute, retry);
  const feedback = document.createElement('span');
  feedback.className = 'tour-playback-status';
  feedback.dataset.tourMusicStatus = '';
  feedback.setAttribute('role', 'status');
  feedback.hidden = true;
  root.querySelector('[data-tour-audio-controls]').append(group);
  root.querySelector('.tour-feedback').append(feedback);
  signal.addEventListener(
    'abort',
    () => {
      group.remove();
      feedback.remove();
    },
    { once: true }
  );
}

/** The media snapshot is the sole authority for music availability, mute and failure feedback. */
export function projectTourMusicControls(root, labels, snapshot) {
  const group = root.querySelector('[data-tour-music-controls]');
  if (!group) return;
  group.hidden = !snapshot.available;
  const mute = group.querySelector('[data-tour-music-mute]');
  const label = snapshot.muted
    ? (labels.musicUnmute ?? 'Unmute music')
    : (labels.musicMute ?? 'Mute music');
  mute.setAttribute('aria-label', label);
  mute.title = label;
  mute.setAttribute('aria-pressed', String(snapshot.muted));
  const failed = snapshot.available && ['blocked', 'error'].includes(snapshot.status);
  group.querySelector('[data-tour-music-retry]').hidden = !failed;
  const feedback = root.querySelector('[data-tour-music-status]');
  feedback.hidden = !failed;
  feedback.textContent = failed
    ? snapshot.status === 'blocked'
      ? (labels.musicBlocked ?? 'Music playback was blocked.')
      : (labels.musicError ?? 'Music could not be played.')
    : '';
  feedback.title = feedback.textContent;
}

/** Keep the native range in absolute milliseconds. Freeze its viewport during pointer capture. */
function bindSections(range, hint, signal, onSeek) {
  const win = range.ownerDocument.defaultView ?? globalThis;
  let bounds = [];
  let first = 0;
  let last = 0;
  let dragging = false;
  let latest;
  const strip = range.ownerDocument.createElement('span');
  strip.className = 'tour-rail-sections';
  strip.setAttribute('aria-hidden', 'true');
  range.before(strip);
  let hovered;
  let intervals = [];
  function highlight(node) {
    if (node === hovered) return;
    hovered?.removeAttribute('data-hover');
    node?.setAttribute('data-hover', '');
    hovered = node;
  }
  const draw = (sections, section, elapsed, duration) => {
    latest = { sections, section, elapsed, duration };
    if (!dragging && sections !== bounds) {
      bounds = sections;
      first = Math.max(0, Math.min(section - 2, bounds.length - 5));
      last = Math.min(first + 5, bounds.length);
      const start = bounds[first] ?? 0;
      const end = bounds[last] ?? duration;
      range.min = String(start);
      range.max = String(end);
      range.dataset.sections = bounds.length ? `${first + 1}–${last}` : '';
      intervals = bounds.slice(first, last).map((from, i) => {
        const to = bounds[first + i + 1] ?? end;
        const line = range.ownerDocument.createElement('span');
        line.className = 'tour-rail-section';
        line.style.flexGrow = String(Math.max(0, to - from));
        return { line, from, to };
      });
      strip.replaceChildren(...intervals.map(({ line }) => line));
      clear();
    }
    range.value = String(elapsed);
    for (const interval of intervals) {
      const { from, to, line } = interval;
      const ratio = Math.max(0, Math.min(1, (elapsed - from) / Math.max(1, to - from)));
      if (interval.fill === ratio) continue;
      line.style.setProperty('--tour-progress', String(ratio));
      interval.fill = ratio;
    }
    if (range.disabled) clear();
  };
  function clear() {
    highlight(null);
    hint.hidden = true;
  }
  function release() {
    if (!dragging) return;
    dragging = false;
    clear();
    if (latest) draw(latest.sections, latest.section, latest.elapsed, latest.duration);
  }
  range.addEventListener(
    'pointerdown',
    (event) => {
      if (event.button === 0 || event.button === undefined) dragging = true;
    },
    { signal }
  );
  for (const type of ['pointerup', 'pointercancel', 'blur'])
    win.addEventListener(type, release, { signal });
  range.addEventListener('input', () => onSeek(Number(range.value)), { signal });
  range.addEventListener(
    'pointermove',
    (event) => {
      if (range.disabled) return;
      const rect = range.getBoundingClientRect();
      if (!rect.width) return;
      const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
      const at = Number(range.min) + ratio * (Number(range.max) - Number(range.min));
      const index = Math.max(
        first,
        Math.min(
          last - 1,
          bounds.findLastIndex((offset) => offset <= at)
        )
      );
      highlight(intervals[index - first]?.line);
      hint.style.left = `clamp(54px, ${ratio * 100}%, calc(100% - 54px))`;
      hint.textContent = `${index + 1} / ${bounds.length} · ${formatTime(at)}`;
      hint.hidden = false;
    },
    { signal, passive: true }
  );
  range.addEventListener('pointerleave', clear, { signal });
  return draw;
}
