// @vitest-environment jsdom

import { Canvas, Group, Rect } from 'fabric';
import { createCompoundObjectFixture } from '../../../composition/persistence/document-assets/test-support';
import { createEditorVectorInstance } from '../../../features/editor/document/vector-element';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_EDITOR_TOOL_SETTINGS } from '../../../features/editor/document/constants';
import { DEFAULT_BORDER_PRESET } from '../../../features/highlighter/style/public';

const mocks = vi.hoisted(() => ({
  readEditorDrawingObject: vi.fn(),
  replaceEditorDrawingFabricGeometry: vi.fn(),
}));

vi.mock('../../drawing/object/metadata', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../drawing/object/metadata')>()),
  readEditorDrawingObject: mocks.readEditorDrawingObject,
}));
vi.mock('../../drawing/object/vector', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../drawing/object/vector')>()),
  replaceEditorDrawingFabricGeometry: mocks.replaceEditorDrawingFabricGeometry,
}));

import { applySelectionToolSettingsToObjects } from './apply/dispatch';

const settings = {
  ...DEFAULT_EDITOR_TOOL_SETTINGS(DEFAULT_BORDER_PRESET),
  arrow: {
    color: '#aa0000',
    design: 'standard' as const,
    drawFromTip: false,
    dynamicWidth: true,
    width: 7,
  },
  marker: { color: '#00aa00', opacity: 0.5, width: 18 },
  pencil: { color: '#0000aa', width: 5 },
  shape: {
    color: '#333333',
    fillColor: '#eeeeee',
    kind: 'ellipse' as const,
    width: 4,
  },
  text: {
    backgroundColor: null,
    color: '#111111',
    fontFamily: 'handwritten' as const,
    fontSize: 24,
  },
};

function createCanvasWithObject(object: Rect) {
  const surface = new Canvas(document.createElement('canvas'));
  surface.add(object);
  Object.defineProperties(surface, {
    discardActiveObject: { configurable: true, value: vi.fn(() => surface) },
    insertAt: { configurable: true, value: vi.fn() },
    remove: { configurable: true, value: vi.fn() },
    setActiveObject: { configurable: true, value: vi.fn(() => true) },
  });
  return surface;
}

describe('drawing selection settings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.replaceEditorDrawingFabricGeometry.mockImplementation(() => new Rect());
  });

  it.each([
    ['pencil', { color: '#old', id: 'p', kind: 'pencil', points: [], width: 1 }],
    ['marker', { color: '#old', id: 'm', kind: 'marker', opacity: 1, points: [], width: 10 }],
    [
      'arrow',
      {
        color: '#old',
        dynamicWidth: false,
        end: { x: 10, y: 10 },
        id: 'a',
        kind: 'arrow',
        start: { x: 0, y: 0 },
        width: 2,
      },
    ],
    [
      'text',
      {
        backgroundColor: '#fff',
        bounds: { height: 40, width: 100, x: 0, y: 0 },
        color: '#old',
        fontSize: 12,
        id: 't',
        kind: 'text',
        text: 'Text',
      },
    ],
  ] as const)('replaces a selected %s object with current shared settings', (type, drawing) => {
    const object = new Rect();
    const surface = createCanvasWithObject(object);
    const prepareObject = vi.fn();
    mocks.readEditorDrawingObject.mockReturnValueOnce(drawing);

    const modes = {
      ...settings,
      pencil: { ...settings.pencil, manual: true },
      marker: { ...settings.marker, manual: false, manualOpacity: true },
      text: { ...settings.text, manual: true },
    };
    applySelectionToolSettingsToObjects(surface, [object], type, modes, prepareObject);
    const updated = mocks.replaceEditorDrawingFabricGeometry.mock.lastCall?.[1];
    expect(updated).not.toHaveProperty('manual');
    expect(updated).not.toHaveProperty('manualOpacity');

    expect(mocks.replaceEditorDrawingFabricGeometry).toHaveBeenCalledWith(
      object,
      expect.objectContaining(
        type === 'arrow'
          ? {
              color: settings.arrow.color,
              design: settings.arrow.design,
              dynamicWidth: settings.arrow.dynamicWidth,
              width: settings.arrow.width,
            }
          : settings[type]
      )
    );
    if (type === 'arrow') {
      expect(mocks.replaceEditorDrawingFabricGeometry.mock.lastCall?.[1]).not.toHaveProperty(
        'drawFromTip'
      );
    }
    expect(surface.remove).toHaveBeenCalledWith(object);
    expect(surface.insertAt).toHaveBeenCalledWith(0, expect.any(Rect));
    expect(prepareObject).toHaveBeenCalledOnce();
  });

  it('updates the shared contour paint while preserving original styles', async () => {
    const object = new Rect();
    const surface = createCanvasWithObject(object);
    const shape = createCompoundObjectFixture().sniptaleCompoundShape;
    object.sniptaleCompoundShape = shape;
    applySelectionToolSettingsToObjects(surface, [object], 'compound-shape', settings);
    expect(object.sniptaleCompoundShape.style).toMatchObject({
      stroke: '#333333',
      fill: '#eeeeee',
      strokeWidth: 4,
    });
    expect(object.stroke).toBe('#333333');
    expect(object.sniptaleCompoundShape.parts).toBe(shape.parts);
    expect(object.sniptaleCompoundShape.parts[0]!.style.stroke).toBe('#002299');
    await surface.dispose();
  });

  it('applies shared shape style while retaining an existing parallelogram kind', () => {
    const object = new Rect();
    const surface = createCanvasWithObject(object);
    mocks.readEditorDrawingObject.mockReturnValueOnce({
      bounds: { height: 20, width: 40, x: 0, y: 0 },
      color: '#old',
      fillColor: null,
      id: 'shape',
      kind: 'parallelogram',
      skewX: 20,
      width: 2,
    });

    applySelectionToolSettingsToObjects(surface, [object], 'shape', {
      ...settings,
      shape: { ...settings.shape, kind: 'rectangle' },
    });

    expect(mocks.replaceEditorDrawingFabricGeometry).toHaveBeenCalledWith(
      object,
      expect.objectContaining({ kind: 'parallelogram', color: '#333333', width: 4 })
    );
  });

  it('leaves blur and objects without shared drawing metadata untouched', () => {
    const object = new Rect();
    const surface = createCanvasWithObject(object);
    mocks.readEditorDrawingObject.mockReturnValueOnce({ kind: 'blur' }).mockReturnValueOnce(null);

    applySelectionToolSettingsToObjects(surface, [object], 'blur', settings);
    applySelectionToolSettingsToObjects(surface, [object], 'pencil', settings);

    expect(surface.remove).not.toHaveBeenCalled();
    expect(mocks.replaceEditorDrawingFabricGeometry).not.toHaveBeenCalled();
  });

  it('writes the chosen strength into a selected blur drawing', () => {
    const object = new Rect();
    const surface = createCanvasWithObject(object);
    mocks.readEditorDrawingObject.mockReturnValue({
      id: 'blur-1',
      kind: 'blur',
      bounds: { x: 0, y: 0, width: 20, height: 20 },
      amount: 20,
    });

    applySelectionToolSettingsToObjects(surface, [object], 'blur', {
      ...settings,
      blur: { amount: 2 },
    });

    expect(JSON.parse(object.sniptaleDrawingJson ?? '{}')).toMatchObject({
      object: { id: 'blur-1', amount: 2 },
    });
    expect(surface.remove).not.toHaveBeenCalled();
  });

  it('preserves selected layer indices and interleaving during a mass update', () => {
    const first = new Rect();
    const between = new Rect();
    const second = new Rect();
    const after = new Rect();
    const surface = new Canvas(document.createElement('canvas'));
    surface.add(first, between, second, after);
    const firstReplacement = new Rect();
    const secondReplacement = new Rect();
    mocks.replaceEditorDrawingFabricGeometry
      .mockReturnValueOnce(firstReplacement)
      .mockReturnValueOnce(secondReplacement);
    mocks.readEditorDrawingObject.mockReturnValue({
      bounds: { height: 20, width: 40, x: 0, y: 0 },
      color: '#old',
      fillColor: null,
      id: 'shape',
      kind: 'rectangle',
      width: 2,
    });
    const insertAt = vi.spyOn(surface, 'insertAt');

    applySelectionToolSettingsToObjects(surface, [second, first], 'shape', settings);

    expect(insertAt).toHaveBeenNthCalledWith(1, 0, firstReplacement);
    expect(insertAt).toHaveBeenNthCalledWith(2, 2, secondReplacement);
    expect(surface.getObjects()).toEqual([firstReplacement, between, secondReplacement, after]);
  });

  it('preserves a selected Simplify layer when generic tool settings are applied', () => {
    const object = new Rect();
    const surface = new Canvas(document.createElement('canvas'));
    surface.add(object);
    surface.setActiveObject(object);
    const original = object.toObject();
    const prepareObject = vi.fn();

    applySelectionToolSettingsToObjects(surface, [object], 'simplify', settings, prepareObject);

    expect(surface.getObjects()).toEqual([object]);
    expect(surface.getActiveObject()).toBe(object);
    expect(object.toObject()).toEqual(original);
    expect(prepareObject).not.toHaveBeenCalled();
    expect(mocks.replaceEditorDrawingFabricGeometry).not.toHaveBeenCalled();
    surface.dispose();
  });
});

it('keeps the layer name, lock and visibility when cleanup returns to Blur', () => {
  const object = new Rect();
  object.sniptaleLabel = 'Private account';
  object.sniptaleLocked = false;
  object.visible = false;
  const canvas = createCanvasWithObject(object);
  mocks.readEditorDrawingObject.mockReturnValue({
    id: 'cleanup',
    kind: 'simplify',
    bounds: { x: 10, y: 20, width: 30, height: 40 },
    settings: { erase: true },
    blurAmount: 6,
  });
  applySelectionToolSettingsToObjects(canvas, [object], 'blur', {
    ...settings,
    blur: { amount: 6, clean: false },
  });
  const replacement = vi.mocked(canvas.insertAt).mock.calls[0]?.[1];
  expect(replacement).toMatchObject({
    sniptaleId: 'cleanup',
    sniptaleLabel: 'Private account',
    sniptaleLocked: false,
    visible: false,
  });
});

it('leaves vector palette, artwork and accepted geometry to the dedicated vector style owner', async () => {
  vi.clearAllMocks();
  const artwork = new Rect({
    left: 5,
    top: 6,
    width: 30,
    height: 20,
    fill: '#ff0000',
    stroke: '#0000ff',
    strokeWidth: 2,
  });
  const object = new Group([artwork], { left: 40, top: 50, opacity: 0.7 });
  object.sniptaleType = 'vector-element';
  object.sniptaleVectorElement = createEditorVectorInstance('a'.repeat(64));
  const canvas = new Canvas(document.createElement('canvas'), { renderOnAddRemove: false });
  canvas.add(object);
  canvas.setActiveObject(object);
  const geometry = object.toObject();
  const instance = structuredClone(object.sniptaleVectorElement);
  const prepare = vi.fn();
  try {
    applySelectionToolSettingsToObjects(canvas, [object], 'vector-element', settings, prepare);
    expect(canvas.getObjects()).toEqual([object]);
    expect(canvas.getActiveObject()).toBe(object);
    expect(object.toObject()).toEqual(geometry);
    expect(object.sniptaleVectorElement).toEqual(instance);
    expect(mocks.readEditorDrawingObject).not.toHaveBeenCalled();
    expect(mocks.replaceEditorDrawingFabricGeometry).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
  } finally {
    await canvas.dispose();
  }
});
