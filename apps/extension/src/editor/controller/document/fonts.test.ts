// @vitest-environment jsdom

import { cache, Canvas, Group, Textbox } from 'fabric';
import { beforeEach, expect, it, vi } from 'vitest';
import { showToast } from '@sniptale/ui/product-feedback/toast-service';
import { libraryFontFamily, type LibraryFont } from '@sniptale/runtime-contracts/validation/text';
import { translate } from '../../../platform/i18n';
import { createDefaultRichShapeObject } from '../../../features/editor/document/rich-shape';
import { createDefaultFrameCallout } from '../../../features/highlighter/frame-annotation/defaults';
import { createEditorDrawingFabricObject } from '../../drawing/object/vector';
import { createFrameAnnotationProxy } from '../../frame-annotation/proxy';
import { createRichShapeTextObject } from '../../objects/rich-shape/text';
import { createRichShapeObject } from '../../objects/rich-shape/object';
import { resolveFrameCalloutFontFamily } from '../../../features/highlighter/frame-annotation/callout/font-family';
import { renderEditorWithFrameAnnotations } from '../public-api/document/frame-annotation-export';
import {
  getEditorExportFonts,
  prepareEditorDocumentFonts,
  stopEditorFontRecovery,
  watchEditorMissingFonts,
} from './fonts';

const fonts = vi.hoisted(() => ({
  installed: new Set<LibraryFont>(),
  listeners: new Set<(id: LibraryFont) => void>(),
  prepare: vi.fn<() => Promise<void>>(async () => undefined),
  render: vi.fn(async () => new Blob(['image'], { type: 'image/png' })),
}));

vi.mock('@sniptale/ui/product-feedback/toast-service', () => ({ showToast: vi.fn() }));
vi.mock('../../../workflows/fonts/prepare', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../workflows/fonts/prepare')>()),
  getPreparedFont: (id: LibraryFont) =>
    fonts.installed.has(id) ? { minWeight: 400, maxWeight: 400, italic: false } : undefined,
  prepareLibraryFonts: fonts.prepare,
  subscribeFontReady(listener: (id: LibraryFont) => void) {
    fonts.listeners.add(listener);
    return () => fonts.listeners.delete(listener);
  },
}));
vi.mock('./export', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./export')>()),
  renderEditorCanvasToBlob: fonts.render,
}));

beforeEach(() => {
  vi.clearAllMocks();
  fonts.installed.clear();
  fonts.listeners.clear();
});

it('preserves editable references and warns once when a restored font is unavailable', async () => {
  const unavailable = 'face-file-' + '0'.repeat(64);
  const families = new Set(['sans', unavailable, 'face-literata']);
  await prepareEditorDocumentFonts(families);
  expect([...families]).toEqual(['sans', unavailable, 'face-literata']);
  expect(showToast).toHaveBeenCalledExactlyOnceWith(
    translate('fonts.unavailable'),
    'warning',
    5000
  );
  await prepareEditorDocumentFonts(new Set(['mono']));
  expect(showToast).toHaveBeenCalledOnce();
});

it('uses the same CSS face in Fabric drawings and shape text while preserving the original ID', () => {
  const fontFamily = 'face-literata';
  const drawing = createEditorDrawingFabricObject(
    {
      id: 'text',
      kind: 'text',
      fontFamily,
      text: 'Пример Aa',
      fontSize: 24,
      bounds: { x: 10, y: 10, width: 140, height: 40 },
      color: '#222',
      backgroundColor: null,
    },
    1
  );
  const base = createDefaultRichShapeObject();
  const shape = createRichShapeTextObject({
    ...base,
    text: { ...base.text, content: 'Пример Aa', fontFamily },
  });
  if (!(drawing instanceof Textbox && shape instanceof Textbox)) throw new Error('Missing textbox');
  const stack = `${libraryFontFamily(fontFamily)}, "Sniptale Text"`;
  expect(resolveFrameCalloutFontFamily(fontFamily)).toBe(stack);
  for (const object of [drawing, shape]) {
    expect(object.fontFamily).toBe(stack);
    expect(object._getFontDeclaration()).toContain(stack);
    expect(object._getFontDeclaration({}, true)).toContain(stack);
  }
  const group = new Group([drawing]);
  expect(getEditorExportFonts([group])).toEqual([fontFamily]);
  group.visible = false;
  expect(getEditorExportFonts([group])).toEqual([]);
  expect(drawing.sniptaleDrawingJson).toContain(fontFamily);
  group.dispose();
  shape.dispose();
});

function shapeTextMetrics(group: Group) {
  const text = group.getObjects().find((object) => object instanceof Textbox);
  if (!(text instanceof Textbox)) throw new Error('Missing shape text');
  return {
    lines: [...text.textLines],
    width: text.width,
    height: text.height,
    left: text.left,
    top: text.top,
  };
}

function installFont(id: LibraryFont) {
  fonts.installed.add(id);
  for (const listener of fonts.listeners) listener(id);
}

it.each(['field', 'focus', 'export', 'during hydration'])(
  'reflows the open narrow shape exactly like a fresh document after recovery via %s',
  async (source) => {
    const canvas = new Canvas(document.createElement('canvas'), { renderOnAddRemove: false });
    const id: LibraryFont = `face-file-${'a'.repeat(64)}`;
    const family = `${libraryFontFamily(id)}, "Sniptale Text"`;
    const base = createDefaultRichShapeObject();
    const shape = {
      ...base,
      frame: { left: 10, top: 20, width: 110, height: 260 },
      text: {
        ...base.text,
        fontSize: 22,
        fontFamily: id,
        content: 'WW WW WW WW WW WW WW WW',
        verticalAlign: 'bottom' as const,
      },
    };
    const missing = await prepareEditorDocumentFonts(new Set([id]));
    // Simulate the cached widths of a much narrower substitute without relying on OS fonts.
    const advances = cache.getFontCache({
      fontFamily: family,
      fontWeight: 'normal',
      fontStyle: 'normal',
    });
    for (const chars of ['W', ' ', 'WW', ' W', 'W ']) advances.set(chars, 40 * chars.length);
    const open = createRichShapeObject(shape)!;
    const before = shapeTextMetrics(open);
    canvas.add(open);
    canvas.setActiveObject(open);
    try {
      if (source === 'during hydration') installFont(id);
      watchEditorMissingFonts(canvas, missing);
      if (source === 'field') {
        installFont('face-marck');
        expect(shapeTextMetrics(open)).toEqual(before);
        installFont(id);
      }
      if (source === 'focus') {
        fonts.prepare.mockImplementationOnce(async () => installFont(id));
        window.dispatchEvent(new Event('focus'));
        expect(fonts.prepare).toHaveBeenLastCalledWith([id]);
      }
      if (source === 'export') {
        fonts.prepare.mockImplementationOnce(async () => installFont(id));
        fonts.render.mockImplementationOnce(async () => {
          expect(shapeTextMetrics(open).lines.length).toBeGreaterThan(before.lines.length);
          return new Blob(['image'], { type: 'image/png' });
        });
        await renderEditorWithFrameAnnotations({
          canvas,
          canvasDocumentSize: { width: 320, height: 320 },
          renderOptions: { format: 'png', quality: 100 },
        });
        expect(fonts.prepare).toHaveBeenLastCalledWith([id], { strict: true });
        expect(fonts.render).toHaveBeenCalledOnce();
      }
      const restored = shapeTextMetrics(open);
      expect(restored.lines.length).toBeGreaterThan(before.lines.length);
      expect(restored.top).not.toBe(before.top);
      cache.clearFontCache(family);
      const fresh = createRichShapeObject(shape)!;
      expect(restored).toEqual(shapeTextMetrics(fresh));
      expect(canvas.getActiveObject()).toBe(open);
      expect(open.sniptaleRichShape.text.fontFamily).toBe(id);
      expect(fonts.listeners.size).toBe(0);
      fresh.dispose();
    } finally {
      stopEditorFontRecovery(canvas);
      cache.clearFontCache(family);
      await canvas.dispose();
    }
  }
);

it('refreshes current drawing geometry and stops listening on document replacement', async () => {
  const canvas = new Canvas(document.createElement('canvas'), { renderOnAddRemove: false });
  const id = 'face-literata';
  const drawing = createEditorDrawingFabricObject(
    {
      id: 'grouped',
      kind: 'text',
      fontFamily: id,
      text: 'Aa текст',
      fontSize: 20,
      bounds: { x: 10, y: 20, width: 200, height: 60 },
      color: '#222',
      backgroundColor: null,
    },
    1
  );
  if (!(drawing instanceof Textbox)) throw new Error('Missing drawing');
  const group = new Group([drawing]);
  canvas.add(group);
  const height = drawing.height;
  drawing.height = 1;
  try {
    watchEditorMissingFonts(canvas, [id, 'face-marck']);
    installFont(id);
    expect(drawing.height).toBe(height);
    expect(fonts.listeners.size).toBe(1);
    watchEditorMissingFonts(canvas, []);
    expect(fonts.listeners.size).toBe(0);
    window.dispatchEvent(new Event('focus'));
    expect(fonts.prepare).not.toHaveBeenCalled();
  } finally {
    stopEditorFontRecovery(canvas);
    await canvas.dispose();
  }
});

it('requires a shape font only for visible, nonempty shape text', () => {
  const base = createDefaultRichShapeObject();
  const shape = createRichShapeObject({
    ...base,
    text: { ...base.text, content: 'Пример', fontFamily: 'face-oswald' },
  })!;
  expect(getEditorExportFonts([shape])).toEqual(['face-oswald']);
  shape.opacity = 0;
  expect(getEditorExportFonts([shape])).toEqual([]);
  shape.opacity = 1;
  shape.sniptaleRichShape.text.content = '   ';
  expect(getEditorExportFonts([shape])).toEqual([]);
  shape.dispose();
});

it('requires enabled secondary callout titles but skips disabled callouts and title styles', () => {
  const primary = createDefaultFrameCallout();
  primary.enabled = false;
  primary.style.typography.fontFamily = 'face-marck';
  const note = createDefaultFrameCallout();
  note.style.title.enabled = true;
  note.style.title.fontFamily = 'face-literata';
  note.content.titleText = 'Title';
  const proxy = createFrameAnnotationProxy({
    frame: {
      id: 'frame',
      x: 0,
      y: 0,
      width: 80,
      height: 80,
      callout: primary,
      additionalCallouts: [note],
    },
    ordering: 0,
    label: 'frame',
  });
  expect(getEditorExportFonts([proxy])).toEqual(['face-literata']);
  proxy.visible = false;
  expect(getEditorExportFonts([proxy])).toEqual([]);
  proxy.dispose();
});
