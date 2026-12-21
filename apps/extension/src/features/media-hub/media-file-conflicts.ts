const BLOB_COMPARE_CHUNK_BYTES = 1024 * 1024;

function normalizeImportFilename(filename: string): string {
  return filename.normalize('NFC').toLowerCase();
}

function readBlobSlice(blob: Blob, start: number, end: number): Promise<ArrayBuffer> {
  const slice = blob.slice(start, end);
  if (typeof slice.arrayBuffer === 'function') return slice.arrayBuffer();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error('Could not compare media files.'));
    reader.onload = () =>
      reader.result instanceof ArrayBuffer
        ? resolve(reader.result)
        : reject(new Error('Could not compare media files.'));
    reader.readAsArrayBuffer(slice);
  });
}

export async function blobsHaveSameContent(left: Blob, right: Blob): Promise<boolean> {
  if (left.size !== right.size) return false;
  for (let offset = 0; offset < left.size; offset += BLOB_COMPARE_CHUNK_BYTES) {
    const end = Math.min(left.size, offset + BLOB_COMPARE_CHUNK_BYTES);
    const [leftBytes, rightBytes] = await Promise.all([
      readBlobSlice(left, offset, end),
      readBlobSlice(right, offset, end),
    ]);
    const rightView = new Uint8Array(rightBytes);
    if (new Uint8Array(leftBytes).some((value, index) => value !== rightView[index])) return false;
  }
  return true;
}

export function matchesMediaFile(file: File) {
  const normalizedFilename = normalizeImportFilename(file.name);
  return (item: { size: number; filename: string }) =>
    item.size === file.size && normalizeImportFilename(item.filename) === normalizedFilename;
}
