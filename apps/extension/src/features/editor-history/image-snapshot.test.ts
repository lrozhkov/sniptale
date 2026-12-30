import { expect, it, vi } from 'vitest';
import { createPixelMaskedImageFixture } from '../../composition/persistence/document-assets/test-support';
import { createEditorDocumentFixture } from '../../editor/document/page-session/document.test-support';
import { DEFAULT_BROWSER_FRAME_STATE } from '../editor/document/constants';
import type { EditorDocument } from '../editor/document/types';
import {
  decodeEditorImageHistorySnapshot,
  encodeEditorImageHistorySnapshot,
  IMAGE_HISTORY_VALUE_TOKEN_PREFIX,
} from './image-snapshot';

it('restores nested mask coverage independently of image tiles and limits expanded metadata', () => {
  const coverage = 'data:image/png;base64,' + 'QUJD'.repeat(1600);
  const favicon = 'data:image/png;base64,' + 'AAAA'.repeat(1600);
  const source = createEditorDocumentFixture();
  const image = {
    ...createPixelMaskedImageFixture(source.sourceImageData, coverage),
    sniptaleRasterTiles: { tiles: ['tile bytes'] },
  };
  const document: EditorDocument = {
    ...source,
    version: 7,
    browserFrame: { ...DEFAULT_BROWSER_FRAME_STATE, faviconDataUrl: favicon },
    canvasJson: JSON.stringify({ objects: [{ type: 'Group', objects: [image] }] }),
    richShapes: [],
    vectorDefinitions: {},
  };
  const values = new Map<string, string>();
  const tokens = new Set<string>();
  const snapshot = encodeEditorImageHistorySnapshot(
    document,
    {
      intern(value, kind) {
        const token = IMAGE_HISTORY_VALUE_TOKEN_PREFIX + kind + values.size;
        values.set(token, value);
        return token;
      },
    },
    tokens
  );
  expect(tokens).toEqual(new Set(values.keys()));
  expect([...values.values()]).toContain(coverage);
  expect([...values.values()].filter((value) => value.includes(coverage))).toEqual([coverage]);
  const visitFaviconReference = vi.fn();
  const options = {
    requirePooledObjects: true,
    visitFaviconReference,
    bounds: { maxDepth: 12, maxNodes: 40, maxObjectCharacters: 4096 },
  };
  const read = (token: string) => values.get(token);
  expect(decodeEditorImageHistorySnapshot(snapshot, read, options)).toEqual(document);
  expect(read(visitFaviconReference.mock.calls[0]![0] as string)).toBe(favicon);
  expect(() =>
    decodeEditorImageHistorySnapshot(snapshot, read, {
      ...options,
      bounds: { ...options.bounds, maxObjectCharacters: 1 },
    })
  ).toThrow('expanded metadata');
  expect(() =>
    decodeEditorImageHistorySnapshot(
      snapshot,
      (token) => (read(token) === 'tile bytes' ? undefined : read(token)),
      options
    )
  ).toThrow('Raster tile history resource');
});
