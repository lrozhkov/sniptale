import { createCanvas } from 'canvas';
import { describe, expect, it } from 'vitest';
import type { DrawingObject } from '../../features/drawing/public';
import {
  assertValidEditorDrawingCanvasJson,
  parseEditorDrawingMetadata,
  serializeEditorDrawingMetadata,
} from './import-boundary';

it('roundtrips bounded freehand bends and rejects malformed or incompatible bend metadata', () => {
  const arrow = {
    kind: 'arrow' as const,
    id: 'bent',
    design: 'freehand' as const,
    start: { x: 0, y: 0 },
    end: { x: 200, y: 0 },
    bendPoints: [{ x: 100, y: 80 }],
    color: '#f00',
    width: 12,
    dynamicWidth: false,
  };
  expect(parseEditorDrawingMetadata(serializeEditorDrawingMetadata(arrow))).toEqual(arrow);
  for (const bendPoints of [
    null,
    {},
    'points',
    [{ x: NaN, y: 0 }],
    [{ x: 0, y: Infinity }],
    [{ x: 131073, y: 0 }],
    [{ x: '1', y: 0 }],
    Array.from({ length: 129 }, () => ({ x: 1, y: 2 })),
  ]) {
    expect(parseEditorDrawingMetadata({ version: 1, object: { ...arrow, bendPoints } })).toBeNull();
  }
  expect(
    parseEditorDrawingMetadata({ version: 1, object: { ...arrow, design: 'standard' } })
  ).toBeNull();
  expect(parseEditorDrawingMetadata({ version: 1, object: { ...arrow, bendPoints: [] } })).toEqual({
    ...arrow,
    bendPoints: [],
  });
});

const objects: readonly DrawingObject[] = [
  { id: 'p', kind: 'pencil', color: '#111', width: 4, samples: [{ x: 1, y: 2, t: 3 }] },
  {
    id: 'm',
    kind: 'marker',
    color: '#ff0',
    opacity: 0.3,
    width: 28,
    samples: [{ x: 2, y: 3, t: 4 }],
  },
  {
    id: 's',
    kind: 'rectangle',
    bounds: { x: 1, y: 2, width: 30, height: 20 },
    color: '#f00',
    fillColor: null,
    width: 4,
  },
  {
    id: 'a',
    kind: 'arrow',
    start: { x: 0, y: 0 },
    end: { x: 40, y: 20 },
    color: '#f00',
    dynamicWidth: true,
    width: 18,
  },
  { id: 'b', kind: 'blur', bounds: { x: 1, y: 2, width: 30, height: 20 } },
  {
    id: 't',
    kind: 'text',
    bounds: { x: 1, y: 2, width: 90, height: 30 },
    text: 'Hello',
    color: '#111',
    backgroundColor: null,
    fontFamily: 'handwritten',
    fontSize: 24,
  },
];

function fabricObject(object: DrawingObject) {
  const type = ['rectangle', 'ellipse', 'triangle', 'parallelogram'].includes(object.kind)
    ? 'shape'
    : object.kind;
  return {
    sniptaleId: object.id,
    sniptaleType: type,
    sniptaleDrawingJson: JSON.stringify({ version: 1, object }),
  };
}

describe('editor drawing import boundary', () => {
  it('round-trips font references and rejects forged identifiers without interpreting CSS', () => {
    const text = objects.find((object) => object.kind === 'text')!;
    const original = { ...text, fontFamily: 'face-literata' as const };
    const serialized = serializeEditorDrawingMetadata(original);
    expect(parseEditorDrawingMetadata(serialized)).toEqual(original);
    for (const fontFamily of [
      'face-missing',
      'face-file-bad',
      'face-golos", url(https://example.test/)',
    ]) {
      expect(
        parseEditorDrawingMetadata({ version: 2, object: { ...original, fontFamily } })
      ).toBeNull();
    }
  });
  it('accepts saved blur strength and rejects malformed strength', () => {
    const blur = objects[4]!;
    if (blur.kind !== 'blur') throw new Error('Expected blur fixture');
    expect(
      parseEditorDrawingMetadata(fabricObject({ ...blur, amount: 25 }).sniptaleDrawingJson)
    ).toMatchObject({ amount: 25 });
    for (const amount of [-1, 26, '20', null]) {
      expect(
        parseEditorDrawingMetadata(JSON.stringify({ version: 1, object: { ...blur, amount } }))
      ).toBeNull();
    }
    expect(parseEditorDrawingMetadata(fabricObject(blur).sniptaleDrawingJson)).toEqual(blur);
  });
  it('accepts every current shared drawing kind and parses its metadata', () => {
    expect(() =>
      assertValidEditorDrawingCanvasJson(JSON.stringify({ objects: objects.map(fabricObject) }))
    ).not.toThrow();
    expect(parseEditorDrawingMetadata(fabricObject(objects[0]!).sniptaleDrawingJson)).toEqual(
      objects[0]
    );
  });

  it('accepts pointer timestamps beyond the coordinate ceiling', () => {
    const pencil = objects[0]!;
    if (pencil.kind !== 'pencil') throw new Error('Expected pencil fixture');
    const elapsedPencil = {
      ...pencil,
      samples: [
        { x: 1, y: 2, t: 131_073 },
        { x: 4, y: 6, t: 180_000.5 },
      ],
    } satisfies DrawingObject;

    expect(parseEditorDrawingMetadata(fabricObject(elapsedPencil).sniptaleDrawingJson)).toEqual(
      elapsedPencil
    );
    expect(() =>
      assertValidEditorDrawingCanvasJson(JSON.stringify({ objects: [fabricObject(elapsedPencil)] }))
    ).not.toThrow();
  });

  it.each([-1, Number.MAX_SAFE_INTEGER + 1])(
    'rejects invalid drawing timestamp %s',
    (timestamp) => {
      const pencil = objects[0]!;
      if (pencil.kind !== 'pencil') throw new Error('Expected pencil fixture');
      expect(
        parseEditorDrawingMetadata(
          fabricObject({ ...pencil, samples: [{ x: 1, y: 2, t: timestamp }] }).sniptaleDrawingJson
        )
      ).toBeNull();
    }
  );

  it.each(['highlighter', 'line', 'callout', 'brush', 'eraser', 'fill'])(
    'rejects removed %s objects before Fabric hydration',
    (sniptaleType) => {
      expect(() =>
        assertValidEditorDrawingCanvasJson(JSON.stringify({ objects: [{ sniptaleType }] }))
      ).toThrow('Removed editor drawing object');
    }
  );

  it('rejects malformed, mismatched, and removed metadata', () => {
    const valid = fabricObject(objects[0]!);
    expect(() =>
      assertValidEditorDrawingCanvasJson(
        JSON.stringify({ objects: [{ ...valid, sniptaleId: 'other' }] })
      )
    ).toThrow('Mismatched');
    expect(() =>
      assertValidEditorDrawingCanvasJson(
        JSON.stringify({ objects: [{ ...valid, sniptaleDrawingJson: '{}' }] })
      )
    ).toThrow('Invalid editor drawing metadata');
    expect(() =>
      assertValidEditorDrawingCanvasJson(
        JSON.stringify({ objects: [{ sniptaleType: 'image', sniptaleBrushWidth: 10 }] })
      )
    ).toThrow('Removed editor drawing object');
  });

  it.each([
    { type: 'Group', objects: [{ sniptaleType: 'line' }] },
    { type: 'Rect', clipPath: { sniptaleTextCalloutMode: 'legacy' } },
    { type: 'Group', objects: [{ sniptaleType: 'pencil', sniptaleDrawingJson: '{}' }] },
    { type: 'Rect', clipPath: { sniptaleType: 'brush' } },
  ])('rejects removed or malformed drawing metadata throughout the Fabric tree', (object) => {
    expect(() =>
      assertValidEditorDrawingCanvasJson(JSON.stringify({ objects: [object] }))
    ).toThrow();
  });

  it('accepts current drawing metadata inside a Fabric group and clip path', () => {
    expect(() =>
      assertValidEditorDrawingCanvasJson(
        JSON.stringify({
          objects: [
            {
              type: 'Group',
              objects: [fabricObject(objects[0]!)],
              clipPath: fabricObject(objects[2]!),
            },
          ],
        })
      )
    ).not.toThrow();
  });

  it('enforces one aggregate Fabric node budget across all root objects', () => {
    const atLimit = Array.from({ length: 20_000 }, () => ({ type: 'Rect' }));
    expect(() =>
      assertValidEditorDrawingCanvasJson(JSON.stringify({ objects: atLimit }))
    ).not.toThrow();
    expect(() =>
      assertValidEditorDrawingCanvasJson(
        JSON.stringify({ objects: [...atLimit, { type: 'Rect' }] })
      )
    ).toThrow('Invalid editor canvas object tree');
  });

  it('accepts the depth limit and rejects the next nested Fabric level', () => {
    const nested = (depth: number) => {
      let object: Record<string, unknown> = { type: 'Rect' };
      for (let index = 0; index < depth; index += 1) {
        object = { type: 'Group', objects: [object] };
      }
      return object;
    };

    expect(() =>
      assertValidEditorDrawingCanvasJson(JSON.stringify({ objects: [nested(40)] }))
    ).not.toThrow();
    expect(() =>
      assertValidEditorDrawingCanvasJson(JSON.stringify({ objects: [nested(41)] }))
    ).toThrow('Invalid editor canvas object tree');
  });
});

it('round trips every admitted drawing kind through the document metadata serializer', () => {
  for (const object of objects) {
    const serialized = serializeEditorDrawingMetadata(object);
    expect(JSON.parse(serialized)).toEqual({ version: 1, object });
    expect(parseEditorDrawingMetadata(serialized)).toEqual(object);
  }
});

it('admits cleanup as a Blur layer only with validated Simplify erase metadata and PNG pixels', () => {
  const png = createCanvas(30, 20);
  const settings = {
    automatic: true,
    content: 'all',
    manualKind: 'text',
    sensitivity: 90,
    thickness: 0.5,
    lineSpacing: 1.5,
    textPattern: 'typical',
    textAlign: 'left',
    color: null,
    erase: true,
  };
  const object = {
    id: 'cleanup',
    kind: 'simplify' as const,
    bounds: { x: 10, y: 20, width: 30, height: 20 },
    settings,
  };
  const raster = {
    type: 'Image',
    sniptaleId: 'cleanup',
    sniptaleType: 'blur',
    width: 30,
    height: 20,
    src: png.toDataURL('image/png'),
    sniptaleDrawingJson: JSON.stringify({ version: 2, object }),
  };
  expect(() =>
    assertValidEditorDrawingCanvasJson(JSON.stringify({ objects: [raster] }))
  ).not.toThrow();
  expect(() =>
    assertValidEditorDrawingCanvasJson(
      JSON.stringify({ objects: [{ ...raster, src: 'data:image/png;base64,invalid' }] })
    )
  ).toThrow();
  expect(() =>
    assertValidEditorDrawingCanvasJson(
      JSON.stringify({
        objects: [
          {
            ...raster,
            sniptaleDrawingJson: JSON.stringify({
              version: 2,
              object: { ...object, settings: { ...settings, erase: false } },
            }),
          },
        ],
      })
    )
  ).toThrow('Mismatched editor drawing metadata');
});

it('admits optional text layout flags and rejects malformed values before restore', () => {
  const text = objects.find((object) => object.kind === 'text')!;
  const serialize = (flags: Record<string, unknown>) =>
    JSON.stringify({ objects: [{ ...fabricObject(text), ...flags }] });
  for (const flags of [
    {},
    { sniptaleDrawingTextAutoWidth: true, sniptaleDrawingTextMaxWidth: 640 },
    { sniptaleDrawingTextAutoWidth: false },
  ]) {
    expect(() => assertValidEditorDrawingCanvasJson(serialize(flags))).not.toThrow();
  }
  for (const flags of [
    { sniptaleDrawingTextAutoWidth: 'true' },
    { sniptaleDrawingTextAutoWidth: null },
    { sniptaleDrawingTextMaxWidth: '640' },
    { sniptaleDrawingTextMaxWidth: 0 },
    { sniptaleDrawingTextMaxWidth: -1 },
    { sniptaleDrawingTextMaxWidth: 131073 },
  ]) {
    expect(() => assertValidEditorDrawingCanvasJson(serialize(flags))).toThrow(
      'Invalid text layout metadata'
    );
  }
});

it('refuses malformed retained raster metadata before Fabric image loading', () => {
  expect(() =>
    assertValidEditorDrawingCanvasJson(
      JSON.stringify({
        objects: [
          {
            type: 'Image',
            src: 'data:image/png;base64,QUJDRA==',
            sniptaleRasterOriginalData: 'data:image/png;base64,QUJDRA==',
          },
        ],
      })
    )
  ).toThrow('Invalid editor raster metadata');
});

it('admits optional boolean content permission and rejects malformed permission on every object', () => {
  for (const marker of [undefined, false, true]) {
    expect(() =>
      assertValidEditorDrawingCanvasJson(
        JSON.stringify({ objects: [{ sniptaleContentLocked: marker }] })
      )
    ).not.toThrow();
  }
  for (const marker of [null, 0, 'false', {}]) {
    expect(() =>
      assertValidEditorDrawingCanvasJson(
        JSON.stringify({ objects: [{ objects: [{ sniptaleContentLocked: marker }] }] })
      )
    ).toThrow('Invalid editor content permission');
  }
});
