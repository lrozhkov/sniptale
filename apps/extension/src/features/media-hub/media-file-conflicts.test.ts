// @vitest-environment jsdom

import { expect, it, vi } from 'vitest';
import { blobsHaveSameContent, matchesMediaFile } from './media-file-conflicts';

it('compares the normalized name and exact size before reading media', () => {
  const file = new File(['video'], 'CAFÉ.WEBM');
  const matches = matchesMediaFile(file);
  expect(matches({ filename: 'cafe\u0301.webm', size: file.size })).toBe(true);
  expect(matches({ filename: file.name, size: file.size + 1 })).toBe(false);
  expect(matches({ filename: 'different.webm', size: file.size })).toBe(false);
});

it('checks content beyond the first block before accepting a duplicate', async () => {
  const prefix = new Uint8Array(1024 * 1024);
  const original = new Blob([prefix, 'a']);
  await expect(blobsHaveSameContent(original, new Blob([prefix, 'b']))).resolves.toBe(false);
  await expect(blobsHaveSameContent(original, new Blob([prefix, 'a']))).resolves.toBe(true);
  await expect(blobsHaveSameContent(original, new Blob([prefix]))).resolves.toBe(false);
});

function withoutArrayBuffer(text: string): Blob {
  const blob = new Blob([text]);
  const slice = blob.slice();
  Object.defineProperty(slice, 'arrayBuffer', { value: undefined });
  vi.spyOn(blob, 'slice').mockReturnValue(slice);
  return blob;
}

it('compares bytes with FileReader when a slice has no arrayBuffer method', async () => {
  const original = withoutArrayBuffer('ab');
  await expect(blobsHaveSameContent(original, withoutArrayBuffer('ab'))).resolves.toBe(true);
  await expect(blobsHaveSameContent(original, withoutArrayBuffer('ac'))).resolves.toBe(false);
});

it.each(['error', 'load'])('rejects a FileReader %s without content', async (event) => {
  const read = vi.spyOn(FileReader.prototype, 'readAsArrayBuffer');
  try {
    read.mockImplementation(function (this: FileReader) {
      this.dispatchEvent(new ProgressEvent(event));
    });
    await expect(
      blobsHaveSameContent(withoutArrayBuffer('x'), withoutArrayBuffer('x'))
    ).rejects.toThrow('Could not compare media files.');
  } finally {
    read.mockRestore();
  }
});
