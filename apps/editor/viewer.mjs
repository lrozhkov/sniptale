const { location, history, document, navigator } = globalThis;
const russian = navigator.language.startsWith('ru');
const status = document.createElement('div');
status.style.cssText =
  'position:fixed;inset:0;display:grid;place-items:center;background:#141417;padding:24px;text-align:center';
status.textContent = russian ? 'Подключение к Sniptale…' : 'Connecting to Sniptale…';
document.body.append(status);
const listeners = new Set();
let opening;
let current = null;
let factory;
let pending;
const updates = [];
const connection = {
  current: () => current,
  install(create) {
    factory = create;
    publish(pending);
    pending = undefined;
    for (const update of updates.splice(0)) current?.receive(update);
  },
  subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
function publish(message) {
  if (!factory) {
    pending = message;
    updates.length = 0;
    if (!globalThis.sniptaleConnectedGallery) {
      globalThis.sniptaleConnectedGallery = connection;
      void import('/assets/gallery.js');
    }
    return;
  }
  const refreshLibrary = !current && opening && !message.projectId;
  opening = message.generation;
  if (refreshLibrary) {
    globalThis.dispatchEvent(new Event('sniptale-library-changed'));
    globalThis.dispatchEvent(new Event('sniptale-views-changed'));
  }
  if ('resume' in message) {
    if (!current || current.generation !== opening || current.media?.url !== message.media?.url)
      throw Error('stale');
    if (message.resume) current.receive(message.resume);
    status.style.display = 'none';
    return;
  }
  if (
    current &&
    current.generation === message.generation &&
    current.media?.url === message.media?.url &&
    message.view
  ) {
    current.replace(message.view);
    status.style.display = 'none';
    return;
  }
  if (current) void current.resource.session.dispose();
  current =
    (message.media || message.view?.workspaceOnly) && message.view
      ? {
          generation: message.generation,
          projectId: message.projectId,
          media: message.media,
          view: { audioAssets: message.view.audioAssets },
          ...factory(
            message,
            connection.request,
            connection.editing,
            connection.video,
            connection.voice
          ),
        }
      : null;
  status.style.display = 'none';
  for (const listener of listeners) listener();
}
const address = new URL(location.href);
const key = address.hash.slice(1);
const failed = russian
  ? 'Откройте свежую приватную ссылку через sniptale-editor show.'
  : 'Open a fresh private link with sniptale-editor show.';
function connect(token) {
  // Reload and history restoration follow the live session, even before the next URL update.
  const navigation = globalThis.performance.getEntriesByType('navigation')[0];
  let projectId = navigation?.type === 'navigate' ? address.searchParams.get('mediaId') : null;
  const tab = crypto.randomUUID();
  let socket;
  const calls = new Map();
  function forgetPrivate(grant) {
    for (const [id, pending] of calls) {
      if (pending.raw !== undefined || (grant !== undefined && pending.grant !== grant)) continue;
      clearTimeout(pending.timeout);
      calls.delete(id);
      pending.reject(Error('unknown-result'));
    }
  }
  connection.openSettings = address.searchParams.has('settings');
  connection.idleGeneration = () => (current ? null : opening);
  connection.editorOnly = address.searchParams.has('editor-only');
  const preferences = new Set();
  connection.onPreference = (listener) => {
    preferences.add(listener);
    return () => preferences.delete(listener);
  };
  const cached = new Map();
  let settings;
  function refreshSettings() {
    const frame = document.querySelector('iframe[data-editor-settings]');
    if (!frame) return;
    if (settings) forgetPrivate(settings.grant);
    settings = undefined;
    frame.setAttribute('src', frame.src);
  }
  const owned = (frame) =>
    frame &&
    frame === document.querySelector('iframe[data-editor-settings]')?.contentWindow &&
    frame.location.pathname === '/apps/extension/src/settings/index.html' &&
    frame.location.origin === location.origin;
  const closeSettings = () => {
    if (!settings) return;
    const { grant } = settings;
    forgetPrivate(grant);
    settings = undefined;
    void connection.read({ kind: 'settings-close', grant }).catch(() => undefined);
  };
  connection.closeSettings = closeSettings;
  connection.enterSettings = async (frame, challenge) => {
    if (!owned(frame)) throw Error('denied');
    closeSettings();
    const grant = await connection.read({ kind: 'settings-open', challenge });
    if (!owned(frame)) throw Error('denied');
    settings = { frame, grant };
    frame.addEventListener(
      'pagehide',
      () => {
        if (settings?.grant === grant) closeSettings();
      },
      { once: true }
    );
    const { catalog, onPreference, transitions } = connection;
    return {
      catalog,
      onPreference,
      transitions,
      journal: () => connection.read({ kind: 'journal', grant }),
      journalFile: () => connection.read({ kind: 'journal-file', grant }),
      configure: (input) => configure(input, grant),
      effect: (input) =>
        call({
          type: 'edit',
          generation: opening,
          version: current?.version() ?? opening,
          change: { kind: 'effect', input, grant },
        }),
      importEffect: (file, signal) =>
        connection.request(opening, current?.version() ?? opening, {
          kind: 'effect',
          file,
          signal,
          grant,
        }),
    };
  };
  connection.settingsMessage = (message, frame) => {
    if (!owned(frame) || settings?.frame !== frame) return Promise.reject(Error('denied'));
    return configure({ action: 'ai', settings: true, message }, settings.grant);
  };
  connection.configure = (input) => configure(input);
  const configure = (input, grant) => {
    if (input.action === 'appearance' || input.action === 'preferences') {
      const key = input.action;
      if (!cached.has(key)) {
        const result = connection.read({ kind: 'preferences', action: key }).catch((error) => {
          if (cached.get(key) === result) cached.delete(key);
          throw error;
        });
        cached.set(key, result);
      }
      return cached.get(key).then((value) => structuredClone(value));
    }
    if (input.action === 'ai' && input.message?.type === 'AI_SETTINGS_QUERY')
      return connection.read({ kind: 'ai-query', input, grant });
    return call({
      type: 'edit',
      generation: opening,
      version: current?.version() ?? opening,
      change: { kind: 'configure', input, grant },
    });
  };
  connection.dictate = async ({ audio, durationSeconds, preferences, signal }) => {
    if (!current) throw Error('stale');
    const { generation } = current;
    const job = crypto.randomUUID();
    const version = current.version();
    const cancel = () => {
      void connection
        .voice(generation, version, { action: 'stop-dictation', job })
        .catch(() => undefined);
    };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      const answer = await connection.voice(
        generation,
        version,
        { action: 'dictate', job, durationSeconds, preferences },
        new File([audio], 'dictation.wav', { type: audio.type }),
        signal
      );
      signal.throwIfAborted();
      if (answer.error) throw Error(answer.error);
      return answer.text;
    } finally {
      signal.removeEventListener('abort', cancel);
    }
  };
  connection.voice = (generation, version, input, file, signal) =>
    input.kind === 'voice-status'
      ? call({ type: 'read', generation, query: input })
      : connection.request(generation, version, {
          kind: 'voice',
          input,
          ...(file ? { file, signal } : {}),
        });
  connection.video = (generation, version, input) =>
    call(
      input.kind === 'video-start' || input.kind === 'video-cancel'
        ? { type: 'edit', generation, version, change: input }
        : { type: 'read', generation, query: input }
    );
  connection.read = (query) => call({ type: 'read', generation: opening, query });
  connection.navigate = (projectId) =>
    call({
      type: 'edit',
      generation: opening,
      version: current?.version() ?? opening,
      change: { kind: 'navigate', projectId },
    });
  connection.newProject = (generation, version, sourceId) =>
    call({ type: 'edit', generation, version, change: { kind: 'new-project', sourceId } });
  connection.create = (id) =>
    call({ type: 'edit', generation: opening, version: opening, change: { kind: 'create', id } });
  connection.archive = (change) =>
    call({ type: 'edit', generation: opening, version: current?.version() ?? opening, change });
  connection.restore = (ticket, strategy) =>
    call({
      type: 'edit',
      generation: opening,
      version: opening,
      change: { kind: 'restore', ticket, strategy },
    });
  connection.retention = (input) =>
    connection.request(opening, opening, { kind: 'retention', input });
  connection.views = (input) => connection.request(opening, opening, { kind: 'views', input });
  connection.libraryChange = (input) =>
    connection.request(opening, opening, { kind: 'library-change', input });
  connection.libraryFile = (file, action, signal) =>
    connection.request(opening, opening, { kind: 'library-media', file, action, signal });
  connection.request = async (generation, version, change) => {
    if (
      ['audio', 'presentation', 'image', 'sequence-video'].includes(change.kind) &&
      change.libraryId
    ) {
      const { assertCurrent, signal, ...fields } = change;
      if (change.kind !== 'sequence-video') assertCurrent();
      signal.throwIfAborted();
      change = fields;
    } else if (
      (change.kind === 'voice' && change.file) ||
      ['audio', 'image', 'presentation', 'sequence-video', 'library-media', 'effect'].includes(
        change.kind
      )
    ) {
      const { file, signal, assertCurrent, ...fields } = change;
      assertCurrent?.();
      signal.throwIfAborted();
      const upload = await call({
        type: 'read',
        generation,
        query: {
          kind: 'upload',
          grant: change.grant,
          size: file.size,
          purpose:
            change.kind === 'voice' || change.kind === 'audio'
              ? 'audio'
              : change.kind === 'effect'
                ? 'effect'
                : change.action === 'inspect-archive'
                  ? 'archive'
                  : change.kind === 'image' ||
                      change.kind === 'presentation' ||
                      change.kind === 'sequence-video'
                    ? change.kind
                    : 'media',
        },
      });
      try {
        const response = await fetch('/upload/' + upload, {
          method: 'POST',
          body: file,
          signal,
          redirect: 'error',
          headers: {
            'x-sniptale-filename': encodeURIComponent(file.name),
            'x-sniptale-last-modified': String(file.lastModified),
          },
        });
        if (!response.ok) throw Error('upload-failed');
        signal.throwIfAborted();
        assertCurrent?.();
        change =
          change.kind === 'effect'
            ? { kind: 'effect', grant: change.grant, input: { action: 'import', upload } }
            : { ...fields, upload };
        return await call({ type: 'edit', generation, version, change });
      } catch (error) {
        // A stale local selection may never dispatch an edit. Taken files belong to the command.
        await fetch('/upload/' + upload, {
          method: 'DELETE',
          redirect: 'error',
          keepalive: true,
        }).catch(() => undefined);
        throw error;
      }
    }
    return call({ type: 'edit', generation, version, change });
  };
  const call = (payload) =>
    new Promise((resolve, reject) => {
      const { generation } = payload;
      if (opening !== generation || !generation) return reject(Error('stale'));
      if (calls.size >= 32) return reject(Error('busy'));
      if (!ready || socket.readyState !== 1) return reject(Error('closed'));
      const requestId = crypto.randomUUID();
      const packet = { ...payload, requestId };
      const raw = JSON.stringify(packet);
      if (new Blob([raw]).size > 4 * 1024 * 1024) return reject(Error('too-large'));
      const timeout = setTimeout(
        () => {
          calls.delete(requestId);
          reject(Error('unknown-result'));
        },
        payload.change?.input?.action === 'dictate'
          ? 180000
          : ['restore', 'archive'].includes(payload.change?.kind) ||
              payload.query?.kind === 'archive-pending'
            ? 3600000
            : payload.change?.kind === 'configure' ||
                payload.query?.kind === 'waveform' ||
                payload.change?.kind === 'library-media' ||
                payload.change?.kind === 'presentation' ||
                payload.change?.kind === 'sequence-video'
              ? 600000
              : 30000
      );
      const grant = payload.change?.grant ?? payload.query?.grant;
      const privateCall =
        grant !== undefined ||
        payload.change?.kind === 'configure' ||
        payload.query?.kind === 'settings-open';
      calls.set(requestId, {
        resolve,
        reject,
        timeout,
        generation,
        raw: privateCall ? undefined : raw,
        grant,
        edit: payload.type === 'edit',
        restore: payload.change?.kind === 'restore',
        navigation: ['navigate', 'create', 'new-project'].includes(payload.change?.kind),
      });
      socket.send(raw);
    });
  let leaving = false;
  let retry;
  let delay = 300;
  let ready = false;
  let problem;
  let baseline = false;
  const send = (data) => {
    if (ready && socket.readyState === 1) socket.send(JSON.stringify(data));
  };
  connection.editing = (generation, active, navigation) => {
    if (generation === opening) send({ type: 'editing', generation, active, navigation });
  };
  function open() {
    socket = new WebSocket('ws://' + location.host + '/view');
    socket.onopen = () => {
      const resume =
        current && !baseline
          ? { generation: current.generation, sequence: current.sequence() }
          : undefined;
      socket.send(
        JSON.stringify({ type: 'join', protocol: 1, tab, key: token, projectId, resume })
      );
    };
    socket.onmessage = receive;
    socket.onclose = () => {
      ready = false;
      forgetPrivate();
      settings = undefined;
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
  function receive({ data }) {
    if (typeof data === 'string') {
      const message = JSON.parse(data);
      if (message.catalogChanged) {
        const event = 'sniptale-effect-catalog-changed';
        globalThis.dispatchEvent(new Event(event));
        document
          .querySelector('iframe[data-editor-settings]')
          ?.contentWindow?.dispatchEvent(new Event(event));
        return;
      }
      if (message.journalChanged) {
        if (settings && owned(settings.frame))
          settings.frame.dispatchEvent(new Event('sniptale-journal-changed'));
        return;
      }
      if (message.preferences) {
        const { values, area } = message.preferences;
        cached.delete(area === 'local' ? 'appearance' : 'preferences');
        const changes = Object.fromEntries(
          Object.entries(values).map(([key, newValue]) => [key, { newValue }])
        );
        for (const listener of preferences) listener(changes, area);
        return;
      }
      if (message.reply) {
        const { requestId, generation, error, accepted } = message.reply;
        const call = calls.get(requestId);
        if (!call || call.generation !== generation) return;
        calls.delete(requestId);
        clearTimeout(call.timeout);
        if (call.restore && opening === generation && accepted?.generation)
          opening = accepted.generation;
        if (error === 'denied' && settings && call.grant === settings.grant) refreshSettings();
        if (error || (opening !== generation && !call.restore))
          call.reject(Error(error ?? 'stale'));
        else call.resolve(accepted);
        return;
      }
      if (message.videoStarted) {
        if (opening === message.generation)
          globalThis.dispatchEvent(new Event('sniptale-video-status'));
        return;
      }
      if (message.maintenanceFailed) {
        if (!current && message.generation === opening)
          globalThis.dispatchEvent(new Event('sniptale-maintenance-failed'));
        return;
      }
      if (message.viewsChanged) {
        if (!current && message.generation === opening)
          globalThis.dispatchEvent(new Event('sniptale-views-changed'));
        return;
      }
      if (message.libraryChanged) {
        if (!current && message.generation === opening)
          globalThis.dispatchEvent(new Event('sniptale-library-changed'));
        return;
      }
      if (message.update) {
        if (message.generation !== (pending ?? current)?.generation) return;
        if (!factory && updates.length < 64) updates.push(message.update);
        else if (!factory || !current) socket.close();
        else {
          try {
            current.receive(message.update);
          } catch {
            baseline = true;
            socket.close();
          }
        }
        return;
      }
      if (message.error) {
        problem = message.error === 'denied' ? failed : 'Sniptale · ' + message.error;
        return;
      }
      const refreshFrame = opening && (!ready || opening !== message.generation);
      const outstanding = [...calls];
      const rejoining = !ready;
      if (!ready) {
        const reconnect = Boolean(opening);
        cached.clear();
        ready = true;
        if (reconnect) {
          queueMicrotask(() => globalThis.dispatchEvent(new Event('sniptale-video-status')));
          queueMicrotask(
            () =>
              void connection
                .configure({ action: 'appearance' })
                .then((values) => {
                  for (const listener of preferences)
                    listener(
                      Object.fromEntries(
                        Object.entries(values).map(([key, newValue]) => [key, { newValue }])
                      ),
                      'local'
                    );
                })
                .catch(() => undefined)
          );
        }
        projectId = null;
        delay = 300;
        token = message.key ?? token;
      }
      const query = message.projectId
        ? '?mediaId=' + encodeURIComponent(message.projectId) + '&mode=edit'
        : '?managed';
      const view = connection.editorOnly ? '&editor-only' : '';
      history.replaceState(null, '', location.pathname + query + view + '#' + token);
      delete message.key;
      try {
        publish(message);
        baseline = false;
      } catch {
        baseline = true;
        socket.close();
        return;
      }
      if (refreshFrame) refreshSettings();
      if (rejoining && current) globalThis.dispatchEvent(new Event('sniptale-project-resumed'));
      for (const [id, call] of outstanding) {
        if (!calls.has(id)) continue;
        if (message.generation === call.generation || call.restore) {
          if (rejoining)
            socket.send(
              call.edit ? JSON.stringify({ ...JSON.parse(call.raw), recover: true }) : call.raw
            );
        } else {
          clearTimeout(call.timeout);
          calls.delete(id);
          if (call.navigation) call.resolve();
          else call.reject(Error('stale'));
        }
      }
    } else socket.close();
  }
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
