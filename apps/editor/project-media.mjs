import { createHmac, randomUUID, randomBytes } from 'node:crypto';
import { once } from 'node:events';

function extent(range, size) {
  if (range === undefined) return [0, size];
  const parts = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (!parts || (!parts[1] && !parts[2])) return null;
  const start = parts[1] ? Number(parts[1]) : Math.max(0, size - Number(parts[2]));
  // Bound speculative reads on seeks. Both the video element and UrlSource resume from Content-Range.
  const end = parts[2]
    ? parts[1]
      ? Math.min(size, Number(parts[2]) + 1)
      : size
    : Math.min(size, start + 512 * 1024);
  return start < end ? [start, end] : null;
}

export function projectMedia(read) {
  const grants = new Map();
  const secret = randomBytes(32);
  const clients = new Map();
  function disconnect(client) {
    const current = clients.get(client);
    if (!current) return;
    clients.delete(client);
    for (const attachment of current.attachments.values()) grants.delete(attachment.url);
    if (grants.get(current.url) === current) grants.delete(current.url);
    for (const response of current.active) if (response.headersSent) response.destroy();
  }
  function grant(client, source, tab = randomUUID()) {
    disconnect(client);
    if (!source) return null;
    const { size, generation } = source;
    const type = source.type.split(';')[0].toLowerCase();
    if (
      !generation ||
      !Number.isSafeInteger(size) ||
      size <= 0 ||
      !['video/mp4', 'video/webm', 'video/quicktime'].includes(type)
    )
      return null;
    const url =
      '/original/' +
      createHmac('sha256', secret)
        .update(generation + '/' + tab)
        .digest('hex');
    const entry = { url, generation, size, type, active: new Set(), attachments: new Map() };
    clients.set(client, entry);
    grants.set(url, entry);
    return { url, type, size };
  }
  function library(client, generation, tab, project = false) {
    disconnect(client);
    clients.set(client, {
      url: generation + '/' + tab,
      generation,
      library: !project,
      active: new Set(),
      attachments: new Map(),
    });
  }
  function attach(client, { generation, reference, size, type }) {
    const parent = clients.get(client);
    if (
      !parent ||
      parent.generation !== generation ||
      !reference ||
      !Number.isSafeInteger(size) ||
      size <= 0
    )
      return null;
    const url =
      '/original/' +
      createHmac('sha256', secret)
        .update(JSON.stringify([parent.url, reference, size, type]))
        .digest('hex');
    if (!parent.attachments.has(url)) {
      if (parent.attachments.size >= 512) {
        const oldest = parent.attachments.keys().next().value;
        parent.attachments.delete(oldest);
        grants.delete(oldest);
      }
      const preview =
        !parent.library && reference.startsWith('sequence:')
          ? /^(?:video\/(?:mp4|webm|quicktime)|audio\/webm)$/.test(type)
          : parent.library &&
            /^(?:video\/(?:mp4|webm|quicktime)|audio\/(?:mpeg|mp4|webm|wav|ogg)|image\/(?:png|jpeg|webp|gif))$/.test(
              type
            );
      const entry = {
        url,
        reference,
        generation,
        size,
        type: preview ? type : 'application/octet-stream',
        active: parent.active,
      };
      parent.attachments.set(url, entry);
      grants.set(url, entry);
    }
    return { url, type, size };
  }
  async function handle(req, res) {
    const source = grants.get(req.url);
    const { origin, host } = req.headers;
    const deny = () => (res.headersSent ? res.destroy() : res.writeHead(403).end());
    if (
      !source ||
      req.headers['sec-fetch-site'] !== 'same-origin' ||
      (origin !== undefined && origin !== 'http://' + host) ||
      !['GET', 'HEAD'].includes(req.method)
    )
      return deny();
    if (source.active.size >= 8) return res.writeHead(429).end();
    const { size, type, generation } = source;
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Accept-Ranges', 'bytes');
    const range = req.method === 'HEAD' ? undefined : req.headers.range;
    const selection = extent(range, size);
    if (!selection) return res.writeHead(416, { 'Content-Range': 'bytes */' + size }).end();
    const [start, end] = selection;
    res.statusCode = range ? 206 : 200;
    if (range) res.setHeader('Content-Range', 'bytes ' + start + '-' + (end - 1) + '/' + size);
    res.setHeader('Content-Type', type);
    res.setHeader('Content-Length', end - start);
    if (req.method === 'HEAD') return res.end();
    const stopped = new AbortController();
    res.once('close', () => stopped.abort());
    source.active.add(res);
    try {
      for (let offset = start; offset < end && !res.destroyed;) {
        const next = Math.min(end, offset + 256 * 1024);
        const bytes = await read(generation, offset, next, source.reference);
        if (res.destroyed) return;
        if (
          grants.get(req.url) !== source ||
          !(bytes instanceof Uint8Array) ||
          bytes.length !== next - offset
        ) {
          res.removeHeader('Content-Length');
          res.removeHeader('Content-Range');
          return deny();
        }
        if (!res.write(bytes)) await once(res, 'drain', { signal: stopped.signal });
        offset = next;
      }
      res.end();
    } catch {
      res.destroy();
    } finally {
      source.active.delete(res);
    }
  }
  return { grant, library, attach, disconnect, handle };
}

export function originalMedia(page) {
  return projectMedia((generation, start, end, reference) =>
    page.evaluate(
      async (slice) => {
        const command = globalThis.sniptaleGalleryCommand;
        const library = globalThis.sniptaleLibraryCommand;
        if (library.session() !== slice.generation) return null;
        if (!command)
          return library.previewBytes(slice.generation, slice.reference, slice.start, slice.end);
        const file = slice.reference
          ? await command.resources.asset(slice.reference)
          : command.source()?.file;
        if (!file || file.size < slice.end) return null;
        const bytes = await file.slice(slice.start, slice.end).arrayBuffer();
        return (!slice.reference || command.resources.owns(slice.reference)) &&
          command === globalThis.sniptaleGalleryCommand &&
          globalThis.sniptaleLibraryCommand.session() === slice.generation
          ? new Uint8Array(bytes)
          : null;
      },
      { generation, start, end, reference }
    )
  );
}
