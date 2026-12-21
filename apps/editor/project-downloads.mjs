import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';

// A completed export belongs to the requesting browser even if the project changes.
export function projectDownloads() {
  const files = new Map();
  function discard(id) {
    const item = files.get(id);
    if (!item) return;
    files.delete(id);
    clearTimeout(item.timer);
    void item.handle.dispose().catch(() => undefined);
  }
  async function publish(handle, onDownloaded) {
    try {
      if (files.size >= 4) throw Error('busy');
      const { name, size, omitted } = await handle.evaluate(({ file, omitted }) => ({
        name: file.name,
        size: file.size,
        omitted,
      }));
      if (!name || /[\\/:\p{Cc}]/u.test(name) || !Number.isSafeInteger(size) || size <= 0)
        throw Error('invalid');
      const id = randomUUID();
      files.set(id, {
        handle,
        name,
        size,
        onDownloaded,
        timer: setTimeout(() => discard(id), 120000).unref(),
      });
      return { id, omitted };
    } catch (error) {
      await handle.dispose().catch(() => undefined);
      throw error;
    }
  }
  async function handle(req, res) {
    const id = req.url.slice('/download/'.length);
    const item = files.get(id);
    if (
      !item ||
      req.method !== 'GET' ||
      req.headers['sec-fetch-site'] !== 'same-origin' ||
      (req.headers.origin !== undefined && req.headers.origin !== 'http://' + req.headers.host)
    )
      return res.writeHead(403).end();
    files.delete(id);
    clearTimeout(item.timer);
    try {
      res.setHeader('content-type', 'application/octet-stream');
      res.setHeader('content-length', item.size);
      res.setHeader(
        'content-disposition',
        "attachment; filename*=UTF-8''" + encodeURIComponent(item.name).replaceAll("'", '%27')
      );
      await pipeline(
        (async function* () {
          for (let start = 0; start < item.size && !res.destroyed; start += 256 * 1024) {
            const end = Math.min(start + 256 * 1024, item.size);
            const chunk = await item.handle.evaluate(
              async ({ file }, { start, end }) =>
                new Uint8Array(await file.slice(start, end).arrayBuffer()),
              { start, end }
            );
            if (!(chunk instanceof Uint8Array) || chunk.length !== end - start) throw Error('read');
            yield chunk;
          }
        })(),
        res
      );
      item.onDownloaded?.();
    } catch {
      res.destroy();
    } finally {
      await item.handle.dispose().catch(() => undefined);
    }
  }
  return {
    publish,
    handle,
    close() {
      for (const id of files.keys()) discard(id);
    },
  };
}
