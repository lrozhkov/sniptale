const { location, history, document, navigator } = globalThis;
const russian = navigator.language.startsWith('ru');
const status = document.createElement('div');
status.style.cssText =
  'position:fixed;inset:0;display:grid;place-items:center;background:#141417;padding:24px;text-align:center';
status.textContent = russian ? 'Подключение к Sniptale…' : 'Connecting to Sniptale…';
const view = document.createElement('img');
view.alt = 'Sniptale';
view.draggable = false;
view.style.cssText =
  'display:block;width:100vw;height:100dvh;object-fit:contain;touch-action:none;user-select:none';
document.body.append(view, status);
const address = new URL(location.href);
const key = address.hash.slice(1);
const buttons = ['left', 'middle', 'right'];
const failed = russian
  ? 'Откройте свежую приватную ссылку через sniptale-editor show.'
  : 'Open a fresh private link with sniptale-editor show.';
function connect(token) {
  // Reload and history restoration follow the live session, even before the next URL update.
  const navigation = globalThis.performance.getEntriesByType('navigation')[0];
  let projectId = navigation?.type === 'navigate' ? address.searchParams.get('mediaId') : null;
  let socket;
  let leaving = false;
  let retry;
  let delay = 300;
  let ready = false;
  let interactive = false;
  let problem;
  const send = (data) => {
    if (ready && socket.readyState === 1 && (data.type !== 'move' || socket.bufferedAmount < 16384))
      socket.send(JSON.stringify(data));
  };
  function open() {
    socket = new WebSocket('ws://' + location.host + '/view');
    socket.onopen = () => socket.send(JSON.stringify({ type: 'join', key: token, projectId }));
    socket.onmessage = receive;
    socket.onclose = () => {
      ready = false;
      interactive = false;
      if (view.src) URL.revokeObjectURL(view.src);
      view.removeAttribute('src');
      held.clear();
      if (leaving) return;
      status.style.display = 'grid';
      if (problem) {
        status.textContent = problem;
        return;
      }
      status.textContent = russian ? 'Восстанавливаем соединение…' : 'Reconnecting…';
      retry = setTimeout(open, delay);
      delay = Math.min(5000, delay * 2);
    };
  }
  function resize() {
    const { innerWidth: width, innerHeight: height } = globalThis;
    if (width && height) send({ type: 'resize', width, height });
  }
  function receive({ data }) {
    if (typeof data === 'string') {
      const message = JSON.parse(data);
      if (message.pcm) return playAudio(message.pcm);
      if (message.picker) return choose(message);
      if (message.download) {
        const anchor = document.createElement('a');
        anchor.href = '/download/' + message.download;
        anchor.download = '';
        anchor.click();
        return;
      }
      if (message.error) {
        problem = message.error === 'denied' ? failed : 'Sniptale · ' + message.error;
        return;
      }
      if (!ready) {
        ready = true;
        projectId = null;
        delay = 300;
        token = message.key ?? token;
        resize();
      }
      const query = message.projectId
        ? '?mediaId=' + encodeURIComponent(message.projectId) + '&mode=edit'
        : '?managed';
      history.replaceState(null, '', location.pathname + query + '#' + token);
      return;
    }
    const previous = view.src;
    view.src = URL.createObjectURL(data);
    if (previous) URL.revokeObjectURL(previous);
  }
  view.onload = () => {
    if (ready && socket.readyState === 1) {
      interactive = true;
      status.style.display = 'none';
    }
  };
  function position(event) {
    const w = view.naturalWidth,
      h = view.naturalHeight;
    if (!w || !h || !view.clientWidth || !view.clientHeight) return null;
    const scale = Math.min(view.clientWidth / w, view.clientHeight / h);
    const bound = (v) => Math.max(0, Math.min(1, v));
    return {
      x: bound(0.5 + (event.clientX - view.clientWidth / 2) / (w * scale)),
      y: bound(0.5 + (event.clientY - view.clientHeight / 2) / (h * scale)),
    };
  }
  function pointer(event, data) {
    if (!interactive) return;
    const point = position(event);
    if (point) send({ ...data, ...point });
    else if (data.type === 'up') reset();
  }
  let count = 1,
    last = -Infinity,
    lastX = 0,
    lastY = 0;
  view.onpointerdown = (event) => {
    if (!buttons[event.button]) return;
    view.setPointerCapture(event.pointerId);
    count =
      event.timeStamp - last < 350 &&
      count < 3 &&
      Math.hypot(event.clientX - lastX, event.clientY - lastY) < 5
        ? count + 1
        : 1;
    lastX = event.clientX;
    lastY = event.clientY;
    last = event.timeStamp;
    pointer(event, { type: 'down', button: buttons[event.button], count });
  };
  view.onpointermove = (event) => pointer(event, { type: 'move' });
  view.onpointerup = (event) => {
    if (buttons[event.button]) pointer(event, { type: 'up', button: buttons[event.button], count });
  };
  view.oncontextmenu = (event) => event.preventDefault();
  view.onwheel = (event) => {
    event.preventDefault();
    const limit = (n) => Math.min(10000, Math.max(-10000, n));
    pointer(event, { type: 'wheel', dx: limit(event.deltaX), dy: limit(event.deltaY) });
  };
  const held = new Map();
  document.onkeydown = (event) => {
    const shortcut = event.ctrlKey || event.metaKey;
    if (shortcut && event.code === 'KeyV') {
      if (event.repeat || !interactive || socket.readyState !== 1) event.preventDefault();
      return;
    }
    if (
      event.isComposing ||
      event.key === 'F5' ||
      (shortcut && ['KeyL', 'KeyR', 'KeyW', 'KeyT', 'KeyN'].includes(event.code))
    )
      return;
    event.preventDefault();
    if (!interactive || socket.readyState !== 1 || (event.repeat && !held.has(event.code))) return;
    if (event.key.length === 1 && !shortcut && !event.altKey && !/^[ -~]$/.test(event.key)) {
      held.set(event.code, null);
      return send({ type: 'text', text: event.key });
    }
    const key = shortcut && /^Key[A-Z]$/.test(event.code) ? event.code : event.key;
    held.set(event.code, key);
    send({ type: 'press', key });
  };
  document.onkeyup = (event) => {
    const key = held.get(event.code);
    if (key) send({ type: 'release', key });
    held.delete(event.code);
  };
  document.onpaste = (event) => {
    event.preventDefault();
    if (!interactive) return;
    send({ type: 'text', text: event.clipboardData.getData('text/plain').slice(0, 32768) });
  };
  const reset = () => {
    held.clear();
    send({ type: 'reset' });
  };
  view.onpointercancel = reset;
  globalThis.addEventListener('blur', reset);
  globalThis.addEventListener('resize', resize);
  globalThis.addEventListener(
    'pagehide',
    () => {
      leaving = true;
      clearTimeout(retry);
      socket.close();
    },
    { once: true }
  );
  globalThis.addEventListener('pageshow', (event) => {
    if (event.persisted) location.reload();
  });
  globalThis.addEventListener('hashchange', () => location.reload());
  open();
}
if (/^[a-f0-9]{64}$/.test(key ?? '')) connect(key);
else status.textContent = failed;

let audio;
let nextSample = 0;
function enableAudio() {
  audio ??= new globalThis.AudioContext({ latencyHint: 'interactive' });
  if (audio.state === 'suspended') void audio.resume();
}
function playAudio(pcm) {
  if (audio?.state !== 'running') return;
  const now = audio.currentTime;
  if (nextSample > now + 0.2) return;
  const samples = new Int16Array(Uint8Array.from(atob(pcm), (ch) => ch.charCodeAt(0)).buffer);
  const buffer = audio.createBuffer(2, 1024, 48000);
  for (let c = 0; c < 2; c++) {
    const channel = buffer.getChannelData(c);
    for (let i = 0; i < 1024; i++) channel[i] = samples[2 * i + c] / 32768;
  }
  const source = audio.createBufferSource();
  source.buffer = buffer;
  source.connect(audio.destination);
  if (nextSample < now) nextSample = now + 0.04;
  source.start(nextSample);
  nextSample += buffer.duration;
}
globalThis.addEventListener('pointerdown', enableAudio);
globalThis.addEventListener('keydown', enableAudio);

function choose({ picker, multiple, accept }) {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = multiple;
  input.accept = accept ?? '';
  input.onchange = async () => {
    try {
      for (const [index, file] of Array.from(input.files).entries()) {
        const response = await fetch('/upload/' + picker, {
          method: 'POST',
          credentials: 'omit',
          redirect: 'error',
          body: file,
          headers: {
            'x-sniptale-filename': encodeURIComponent(file.name),
            'x-sniptale-last': String(index === input.files.length - 1),
          },
        });
        if (!response.ok) throw Error('upload');
      }
    } catch {
      globalThis.alert(
        russian ? 'Не удалось передать файл в редактор.' : 'Could not send the file to the editor.'
      );
    }
  };
  input.click();
}
