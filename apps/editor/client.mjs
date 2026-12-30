import { editorInputPath, executeEditing, openedProject, waitForProject } from './commands.mjs';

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
    'padding:14px 22px;border-radius:12px;font:15px/1.5 system-ui;' +
    'background:var(--sniptale-color-surface-panel,#172238);color:var(--sniptale-color-text-primary,white);' +
    'box-shadow:var(--sniptale-shadow-floating,none)';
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
    const active = await host.sniptaleLibraryCommand.importVideo(
      file,
      payload.version,
      payload.replace
    );
    await untilMounted('sniptaleGalleryCommand');
    await waitForProject(editing, active);
    return { active };
  }
  const result = await editing(payload);
  const target = openedProject(payload, result);
  if (target) {
    await untilMounted('sniptaleGalleryCommand');
    await waitForProject(editing, target);
  }
  return result;
}

async function loadFile({ key, name, mime }) {
  const response = await host.fetch(editorInputPath(key), {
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

const lockName = 'sniptale-editor';
const occupied = russian
  ? 'Завершите действие или сохраните правки в прежней вкладке и откройте новую ссылку.'
  : 'Finish the current action or save changes in the previous tab, then open a fresh link.';

function connect(release, resume) {
  const transfers = new BroadcastChannel(lockName);
  let leaving = false;
  let transferred = false;
  const socket = new WebSocket('ws://' + location.host + '/session', ['sniptale', token]);
  let admitted = false;
  transfers.onmessage = async ({ data }) => {
    if (!data?.request || leaving) return;
    leaving = true;
    const reply = (result) => transfers.postMessage({ reply: data.request, ...result });
    try {
      const response = await host.fetch('/handoff', {
        method: 'POST',
        headers: { 'x-sniptale-proof': data.proof },
        credentials: 'omit',
        redirect: 'error',
      });
      if (!response.ok) return reply({ error: 'expired' });
      const projectId = await host.sniptaleLibraryCommand.handoff();
      transferred = true;
      sessionStorage.removeItem(storageKey);
      lifetime.abort();
      if (socket.readyState !== WebSocket.CLOSED) {
        const closed = new Promise((resolve) =>
          socket.addEventListener('close', resolve, { once: true })
        );
        socket.close();
        await closed;
      }
      reply({ projectId });
      transfers.close();
      release();
      notice(russian ? 'Редактор открыт в другой вкладке' : 'Editor moved to another tab');
    } catch {
      reply({ error: 'busy' });
    } finally {
      leaving = false;
    }
  };
  socket.onmessage = async ({ data }) => {
    const { id, type, payload } = JSON.parse(data);
    try {
      if (transferred || (leaving && type === 'command')) throw new Error('busy');
      if (type === 'start') {
        if (!payload.files.length && !payload.projectId && resume) payload.projectId = resume;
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
    if (transferred) return;
    if (!admitted) {
      transfers.close();
      release();
    }
    notice(admitted ? (russian ? 'Связь с CLI потеряна' : 'CLI disconnected') : pairing);
  };
  host.addEventListener(
    'pagehide',
    () => {
      transfers.close();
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

async function acquire(retry = false, projectId = null) {
  return navigator.locks.request(lockName, { ifAvailable: true }, async (lock) => {
    if (lock) return new Promise((resolve) => connect(resolve, projectId));
    if (!supplied || retry) return notice(occupied);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(supplied));
    const proof = Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, '0')
    ).join('');
    const channel = new BroadcastChannel(lockName);
    const request = crypto.randomUUID();
    const result = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ error: 'busy' }), 15000);
      channel.onmessage = ({ data }) => {
        if (data?.reply !== request) return;
        clearTimeout(timer);
        resolve(data);
      };
      channel.postMessage({ request, proof });
    });
    channel.close();
    if (result.error) return notice(result.error === 'expired' ? pairing : occupied);
    return acquire(true, result.projectId);
  });
}

if (!/^[a-f0-9]{64}$/.test(token ?? '')) notice(pairing);
else void acquire();
