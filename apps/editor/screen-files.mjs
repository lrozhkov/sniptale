import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';

// Stream into a browser Blob. The client never supplies a path on the service machine.
async function receive(element, req, signal) {
  const filename = decodeURIComponent(req.headers['x-sniptale-filename'] ?? '');
  if (!filename || filename.length > 255 || /[\\/:\p{Cc}]/u.test(filename))
    throw Error('invalid-name');
  const type = req.headers['content-type'] ?? '';
  const sink = await element.evaluateHandle(() => {
    const stream = new TransformStream();
    return { writer: stream.writable.getWriter(), blob: new Response(stream.readable).blob() };
  });
  try {
    for await (const chunk of req) {
      signal.throwIfAborted();
      await sink.evaluate(
        ({ writer }, data) => writer.write(Uint8Array.from(atob(data), (c) => c.charCodeAt(0))),
        chunk.toString('base64')
      );
    }
    signal.throwIfAborted();
    return await sink.evaluateHandle(
      async ({ writer, blob }, { filename, type }) => {
        await writer.close();
        return new File([await blob], filename, { type });
      },
      { filename, type }
    );
  } catch (error) {
    await sink.evaluate(({ writer }) => writer.abort()).catch(() => undefined);
    throw error;
  } finally {
    await sink.dispose();
  }
}

export function screenFiles(page, clients) {
  let chooser;
  const downloads = new Map();
  let operator;
  const active = () => (clients.has(operator) ? operator : undefined);
  function cancel() {
    chooser?.controller.abort();
    chooser = undefined;
  }
  page.on('filechooser', async (picker) => {
    cancel();
    const client = active();
    if (!client) return;
    const item = { id: randomUUID(), client, picker, controller: new AbortController() };
    chooser = item;
    const accept = await picker
      .element()
      .getAttribute('accept')
      .catch(() => null);
    if (chooser === item && client.readyState === 1)
      client.send(JSON.stringify({ picker: item.id, accept, multiple: picker.isMultiple() }));
  });
  page.on('download', (download) => {
    const client = active();
    if (!client || client.readyState !== 1) return;
    const id = randomUUID();
    downloads.set(id, download);
    setTimeout(() => downloads.delete(id), 60000).unref();
    client.send(JSON.stringify({ download: id }));
  });
  async function handle(req, res) {
    const url = req.url;
    if (req.method === 'GET' && url.startsWith('/download/')) {
      const id = url.slice(10);
      const download = downloads.get(id);
      if (!download) throw Error('unavailable');
      downloads.delete(id);
      const name = encodeURIComponent(download.suggestedFilename()).replaceAll("'", '%27');
      res.setHeader('content-type', 'application/octet-stream');
      res.setHeader('content-disposition', "attachment; filename*=UTF-8''" + name);
      await pipeline(await download.createReadStream(), res);
      return;
    }
    const current = chooser;
    if (!current || current.busy || req.method !== 'POST' || url !== '/upload/' + current.id)
      throw Error('unavailable');
    current.busy = true;
    const { picker, controller } = current;
    const element = picker.element();
    try {
      const file = await receive(element, req, controller.signal);
      try {
        controller.signal.throwIfAborted();
        if (current.client.readyState !== 1) throw Error('closed');
        const last = !picker.isMultiple() || req.headers['x-sniptale-last'] === 'true';
        await element.evaluate(
          (input, { file, append, last }) => {
            const selection = new globalThis.DataTransfer();
            if (append) for (const previous of input.files) selection.items.add(previous);
            selection.items.add(file);
            input.files = selection.files;
            if (last) {
              input.dispatchEvent(new Event('input', { bubbles: true }));
              input.dispatchEvent(new Event('change', { bubbles: true }));
            }
          },
          { file, append: !!current.append, last }
        );
        current.append = true;
        if (last && chooser === current) cancel();
        res.writeHead(204).end();
      } finally {
        await file.dispose();
      }
    } finally {
      current.busy = false;
    }
  }
  return {
    handle,
    activate(socket) {
      operator = socket;
    },
    disconnect(socket) {
      if (socket === chooser?.client) cancel();
      if (socket === operator) operator = undefined;
    },
  };
}
