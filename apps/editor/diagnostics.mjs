import {
  diagnosticTools,
  editingTools,
  editorLogEntry,
  editorHealth,
} from '@sniptale/runtime-contracts/video/editing';

const commands = new Set(editingTools.map((tool) => tool.name));
const limit = 512;
const ttl = 14 * 86400000;

// Service lifetime only. Gallery owns durable history and its privacy controls.
export function createDiagnostics(build) {
  const recent = [];
  let publish;
  let pending = [];
  let flushing = false;
  let online = false;
  async function snapshot(read, key, fallback) {
    let timer;
    try {
      return await Promise.race([
        read(key),
        new Promise((resolve) => {
          timer = setTimeout(() => resolve(fallback), 2000);
          timer.unref();
        }),
      ]);
    } catch {
      return fallback;
    } finally {
      clearTimeout(timer);
    }
  }
  function record(source, message, level = 'info', duration) {
    const entry = editorLogEntry.safeParse({
      time: new Date().toISOString(),
      source,
      message,
      level,
      context:
        duration === undefined
          ? 'editor'
          : Math.min(99999999, Math.max(0, Math.round(duration))) + ' ms',
    });
    if (!entry.success) return;
    recent.push(entry.data);
    if (recent.length > limit) recent.shift();
    if (pending.length < 64) pending.push(entry.data);
    if (online && publish && !flushing) void flush();
  }
  async function flush() {
    flushing = true;
    try {
      while (online && pending.length && publish) {
        const batch = pending;
        pending = [];
        await publish(batch);
      }
    } catch {
      // A closed tab cannot hold up the IPC owner. Its last events remain available in memory.
    } finally {
      flushing = false;
    }
  }
  function connected(ready) {
    online = ready;
    record('server', ready ? 'connected' : 'disconnected', ready ? 'info' : 'warn');
  }
  async function observe(request, via, execute) {
    const name = request?.type;
    const known = commands.has(name);
    const started = performance.now();
    let level = 'info';
    try {
      return await execute();
    } catch (error) {
      level = 'error';
      throw error;
    } finally {
      const elapsed = performance.now() - started;
      if (via === 'mcp') record('mcp', known ? name : 'invalid-request', level, elapsed);
      if (via === 'ai') record('ai', 'configuration', level, elapsed);
      else if (
        known &&
        (![
          'review.read',
          'review.next',
          'review.list',
          'project.list',
          'project.inspect',
          'tracks.read',
        ].includes(name) ||
          level === 'error')
      ) {
        const source =
          name === 'review.attach' || name === 'review.detach'
            ? 'agent'
            : name.startsWith('review.')
              ? 'tasks'
              : name === 'voice.attach' || name === 'voice.generate'
                ? 'ai'
                : 'editor';
        record(source, name, level, elapsed);
      }
    }
  }
  async function query(raw, read, includeVersion = false) {
    const tool = diagnosticTools.find((item) => item.name === raw?.type);
    const parsed = tool?.request.safeParse(raw);
    if (!parsed?.success) throw new Error('invalid-request');
    const input = parsed.data;
    if (input.type === 'diagnostics.doctor') {
      const session = await snapshot(read, 'health', null)
        .then((value) => editorHealth.parse(value))
        .catch(() => null);
      return {
        server: true,
        browser: session !== null,
        session,
        ...(build && { buildId: build.buildId }),
        ...(build &&
          includeVersion && {
            packageVersion: build.version,
            editorApiVersion: build.protocol,
          }),
      };
    }
    const history = await snapshot(read, 'logs', []);
    const unique = new Map();
    for (const candidate of [...(Array.isArray(history) ? history.slice(-limit) : []), ...recent]) {
      const result = editorLogEntry.safeParse(candidate);
      if (!result.success) continue;
      const row = result.data;
      if (
        Date.parse(row.time) < Date.now() - ttl ||
        (input.level && row.level !== input.level) ||
        (input.source && row.source !== input.source)
      )
        continue;
      unique.set(JSON.stringify(row), row);
    }
    return {
      entries: [...unique.values()]
        .sort((a, b) => a.time.localeCompare(b.time))
        .slice(-(input.limit ?? 100)),
    };
  }
  record('server', 'started');
  return {
    record,
    observe,
    query,
    connected,
    bind(send) {
      publish = send;
    },
  };
}
