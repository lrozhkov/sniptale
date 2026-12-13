// Stream into a browser Blob. The client never supplies a path on the service machine.
export async function receive(element, req, signal) {
  const filename = decodeURIComponent(req.headers['x-sniptale-filename'] ?? '');
  if (!filename || filename.length > 255 || /[\\/:\p{Cc}]/u.test(filename))
    throw Error('invalid-name');
  const type = req.headers['content-type'] ?? '';
  const lastModified = Number(req.headers['x-sniptale-last-modified'] ?? Date.now());
  if (!Number.isSafeInteger(lastModified) || lastModified < 0 || lastModified > 8640000000000000)
    throw Error('invalid-date');
  const sink = await element.evaluateHandle(() => {
    const stream = new TransformStream();
    return { writer: stream.writable.getWriter(), blob: new Response(stream.readable).blob() };
  });
  try {
    for await (const chunk of req) {
      signal.throwIfAborted();
      await sink.evaluate(({ writer }, data) => writer.write(data), new Uint8Array(chunk));
    }
    signal.throwIfAborted();
    return await sink.evaluateHandle(
      async ({ writer, blob }, { filename, type, lastModified }) => {
        await writer.close();
        return new File([await blob], filename, { type, lastModified });
      },
      { filename, type, lastModified }
    );
  } catch (error) {
    await sink.evaluate(({ writer }) => writer.abort()).catch(() => undefined);
    throw error;
  } finally {
    await sink.dispose();
  }
}
