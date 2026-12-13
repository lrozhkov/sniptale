import { expect, it } from 'vitest';
import { BlobSource, UrlSource } from 'mediabunny';
import { originalSource, type ConnectedOriginal } from './original-source';

it('keeps extension files local and opens the connected original through the range decoder', () => {
  const descriptor: ConnectedOriginal = {
    name: 'movie.webm',
    type: 'video/webm',
    size: 247140355,
    url: 'http://127.0.0.1/original/test',
    index: {
      duration: 7200,
      boundaries: [0, 3600],
      videoCodec: 'vp9',
      audioCodec: null,
      container: 'webm',
      rotation: 0,
    },
  };
  expect(originalSource(new File(['video'], descriptor.name))).toBeInstanceOf(BlobSource);
  expect(originalSource(descriptor)).toBeInstanceOf(UrlSource);
});
