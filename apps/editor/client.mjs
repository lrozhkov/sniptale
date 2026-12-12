import { executeEditing, waitForProject } from './commands.mjs';

const host = globalThis;
const { document, location, history, localStorage, sessionStorage, navigator } = host;
const storageKey = 'sniptale.pair';
const supplied = location.hash.slice(1);
history.replaceState(null, '', location.pathname + location.search);
localStorage.removeItem(storageKey);
const token = supplied || sessionStorage.getItem(storageKey);
const lifetime = new AbortController();
const russian = navigator.language.startsWith('ru');
const pairing = russian
  ? 'Откройте редактор через sniptale-editor show или используйте ссылку из sniptale-editor url.'
  : 'Open the editor with sniptale-editor show or use the link from sniptale-editor url.';

function notice(text) {
  const box = document.createElement('div');
  box.style.cssText =
    'position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:2147483647;' +
    'padding:14px 22px;background:#172238;color:white;border-radius:12px;font:15px/1.5 system-ui';
  box.textContent = text;
  document.body.append(box);
}

async function untilMounted(property) {
  const deadline = Date.now() + 60000;
  while (!host[property]) {
    if (Date.now() > deadline) throw new Error('editor-unavailable');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function editing(command) {
  const result = await executeEditing(command);
  if (result.error) throw new Error(result.error);
  return result.value;
}

async function invoke(type, payload) {
  if (type === 'provider') return host.sniptaleTakeProviderRequest?.(payload);
  if (type === 'active') return host.sniptaleLibraryCommand?.session();
  if (type === 'show') {
    host.focus();
    if (payload) host.dispatchEvent(new Event('sniptale-open-settings'));
    return true;
  }
  if (type !== 'command') throw new Error('invalid-request');
  if (payload.type === 'editor.import') {
    const file = await loadFile(payload.file);
    const active = await host.sniptaleLibraryCommand.importVideo(file, payload.version);
    await untilMounted('sniptaleGalleryCommand');
    await waitForProject(editing, active);
    return { active };
  }
  const result = await editing(payload);
  if (payload.type === 'project.open') {
    await untilMounted('sniptaleGalleryCommand');
    await waitForProject(editing, payload.projectId);
  }
  return result;
}

async function loadFile({ key, name, mime }) {
  const response = await host.fetch('/input/' + key, {
    headers: { 'x-sniptale-session': host.sniptaleResourceToken },
    signal: lifetime.signal,
    credentials: 'omit',
    redirect: 'error',
  });
  if (!response.ok) throw new Error('input-unavailable');
  return new File([await response.blob()], name, { type: mime });
}

async function start({ profile, files, projectId, settings, restore }) {
  const bound = localStorage.getItem('sniptale.profile');
  if (bound && bound !== profile) throw new Error('profile-conflict');
  localStorage.setItem('sniptale.profile', profile);
  await import('/assets/gallery.js');
  await untilMounted('sniptaleOpenReview');
  const archives = [];
  for (const file of files) archives.push(await loadFile(file));
  const target = await host.sniptaleOpenReview(
    restore
      ? { archives, projectId }
      : archives.length
        ? { file: archives[0] }
        : projectId
          ? { projectId }
          : null
  );
  if (target) {
    await untilMounted('sniptaleGalleryCommand');
    await waitForProject(editing, target);
  }
  if (settings) await invoke('show', true);
  return target;
}

function connect(release) {
  const socket = new WebSocket('ws://' + location.host + '/session', ['sniptale', token]);
  let admitted = false;
  socket.onmessage = async ({ data }) => {
    const { id, type, payload } = JSON.parse(data);
    try {
      if (type === 'start') {
        sessionStorage.setItem(storageKey, payload.reconnect);
        const resource = payload.resource;
        Object.defineProperty(host, 'sniptaleResourceToken', {
          get: () => (!lifetime.signal.aborted && socket.readyState === 1 ? resource : null),
        });
        Object.defineProperty(host, 'sniptaleResourceSignal', { value: lifetime.signal });
        admitted = true;
      }
      const value = type === 'start' ? await start(payload) : await invoke(type, payload);
      if (socket.readyState === 1) socket.send(JSON.stringify({ id, value }));
    } catch (error) {
      const code = /^[a-z0-9:-]{1,100}$/.test(error.message) ? error.message : 'unknown-result';
      if (socket.readyState === 1) socket.send(JSON.stringify({ id, error: code }));
      if (type === 'start') {
        lifetime.abort();
        notice('Sniptale · ' + code);
        socket.close();
      }
    }
  };
  socket.onerror = () => lifetime.abort();
  socket.onclose = () => {
    lifetime.abort();
    if (!admitted) release();
    notice(admitted ? (russian ? 'Связь с CLI потеряна' : 'CLI disconnected') : pairing);
  };
  host.addEventListener(
    'pagehide',
    () => {
      lifetime.abort();
      socket.close();
      release();
    },
    { once: true }
  );
  host.addEventListener('pageshow', (event) => {
    if (event.persisted) location.reload();
  });
}

if (!/^[0-9a-f]{64}$/.test(token ?? '')) notice(pairing);
else
  void navigator.locks.request('sniptale-editor', { ifAvailable: true }, (lock) => {
    if (!lock)
      return notice(
        russian ? 'Редактор уже открыт в другой вкладке' : 'Editor already open in another tab'
      );
    return new Promise((resolve) => connect(() => resolve()));
  });
