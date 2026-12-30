import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';

const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);

async function checkEntry(path, opened, reason) {
  const entry = await lstat(path, { bigint: true });
  if (
    !entry.isFile() ||
    entry.dev !== opened.dev ||
    entry.ino !== opened.ino ||
    entry.size !== opened.size ||
    entry.nlink !== opened.nlink ||
    entry.mtimeNs !== opened.mtimeNs ||
    entry.ctimeNs !== opened.ctimeNs
  )
    throw Error(reason);
}

/** Keep the same input open until the caller has finished reading its private copy. */
export async function withEditorInput(path, reason, consume) {
  const input = await open(path, flags).catch((error) => {
    if (['ELOOP', 'EISDIR', 'ENXIO'].includes(error.code)) throw Error(reason, { cause: error });
    throw error;
  });
  try {
    const opened = await input.stat({ bigint: true });
    if (!opened.isFile() || !opened.size) throw Error(reason);
    await checkEntry(path, opened, reason);
    const result = await consume(input, opened);
    await checkEntry(path, opened, reason);
    return result;
  } finally {
    await input.close();
  }
}
