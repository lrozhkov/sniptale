import { randomUUID } from 'node:crypto';

// Keep a one-use File handle in the project runtime. Only a command can adopt it.
export function projectUploads(generation, stream) {
  const pending = new Map();
  function release(id) {
    const entry = pending.get(id);
    if (!entry) return;
    pending.delete(id);
    clearTimeout(entry.timer);
    entry.controller.abort();
    if (entry.file) void entry.file.dispose().catch(() => undefined);
  }
  function issue(opening, size, purpose = 'image', owner) {
    const archive = purpose === 'archive';
    const effect = purpose === 'effect';
    const media =
      purpose === 'media' ||
      purpose === 'presentation' ||
      purpose === 'sequence-video' ||
      archive ||
      effect;
    if (media && [...pending.values()].some((entry) => entry.purpose !== 'image'))
      throw Error('busy');
    if (
      pending.size >= 8 ||
      !Number.isSafeInteger(size) ||
      size <= 0 ||
      size >
        (archive ? 16384 : effect ? 100 : media ? 512 : purpose === 'audio' ? 64 : 16) * 1024 * 1024
    )
      throw Error('upload-limit');
    const id = randomUUID();
    pending.set(id, {
      opening,
      owner,
      size,
      purpose,
      controller: new AbortController(),
      timer: setTimeout(() => release(id), archive ? 3600000 : media ? 600000 : 120000).unref(),
    });
    return id;
  }
  async function receive(id, req) {
    const entry = pending.get(id);
    if (!entry || entry.started || String(entry.size) !== req.headers['content-length'])
      throw Error('invalid-upload');
    entry.started = true;
    try {
      const file = await stream(req, entry.controller.signal);
      entry.file = file;
      if (pending.get(id) !== entry) {
        await file.dispose();
        throw Error('expired');
      }
      if ((await generation()) !== entry.opening || entry.controller.signal.aborted)
        throw Error('expired');
      entry.ready = true;
    } catch (error) {
      release(id);
      throw error;
    }
  }
  function take(opening, id, purpose = 'image', owner) {
    const entry = pending.get(id);
    if (!entry?.ready || entry.purpose !== purpose || entry.opening !== opening) return;
    if (purpose === 'sequence-video' && (!owner || entry.owner !== owner)) return;
    const file = entry.file;
    entry.file = undefined;
    release(id);
    return file;
  }
  return {
    issue,
    receive,
    take,
    discard: release,
    disconnect(owner) {
      for (const [id, entry] of pending) if (entry.owner === owner) release(id);
    },
    close() {
      for (const id of pending.keys()) release(id);
    },
  };
}
