import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';

const identity = ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs'];

/** Use one regular file for package bytes and mode, and reject links and changes during the read. */
export async function readPackageInput(file, reason) {
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
  const handle = await open(file, flags).catch((error) => {
    if (['EISDIR', 'ELOOP', 'ENXIO'].includes(error.code)) throw Error(reason, { cause: error });
    throw error;
  });
  try {
    const info = await handle.stat({ bigint: true });
    if (!info.isFile() || info.nlink !== 1n) throw Error(reason);
    const confirm = async () => {
      const current = await lstat(file, { bigint: true });
      if (
        !current.isFile() ||
        current.nlink !== 1n ||
        identity.some((key) => info[key] !== current[key])
      )
        throw Error(reason);
    };
    await confirm();
    const contents = await handle.readFile();
    if (BigInt(contents.length) !== info.size) throw Error(reason);
    await confirm();
    return { contents, mode: Number(info.mode) };
  } finally {
    await handle.close();
  }
}
