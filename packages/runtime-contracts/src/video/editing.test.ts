import { expect, it } from 'vitest';
import { layoutIssuePaths, editingToolSchemas, editorTools, parseEditingRequest } from './editing';

it('publishes unique strict object tools and versioned writes', () => {
  const catalog = editingToolSchemas();
  expect(new Set(catalog.map((t) => t.name)).size).toBe(editorTools.length);
  for (const tool of catalog) {
    expect(tool.inputSchema).toMatchObject({ type: 'object', additionalProperties: false });
    expect(tool.outputSchema).toMatchObject({ type: 'object' });
    if (
      ![
        'editor.guide',
        'tracks.read',
        'diagnostics.logs',
        'diagnostics.doctor',
        'session.show',
        'review.list',
        'review.read',
        'review.next',
        'review.detach',
        'project.list',
        'project.inspect',
        'voice.profile',
        'frames.render',
        'export.status',
        'export.cancel',
      ].includes(tool.name)
    )
      expect(tool.inputSchema.required).toEqual(expect.arrayContaining(['version']));
  }
});
it('accepts a bounded video clip id on timeline edits and rejects foreign selectors', () => {
  const write = { version: crypto.randomUUID(), requestId: crypto.randomUUID() };
  const edit = { kind: 'cut', start: 1, end: 2, clipId: 'part-a' };
  const single = { ...write, type: 'timeline.edit', edit };
  expect(parseEditingRequest(single)).toEqual(single);
  const batch = {
    ...write,
    type: 'edit.batch',
    timeline: [edit, { kind: 'delete', clipId: edit.clipId, id: 'existing' }],
    operations: [],
  };
  expect(parseEditingRequest(batch)).toEqual(batch);
  for (const clipId of [1, null, '', ' A', 'A ', 'x'.repeat(257)])
    expect(() => parseEditingRequest({ ...single, edit: { ...edit, clipId } })).toThrow();
  expect(() => parseEditingRequest({ ...single, edit: { ...edit, mediaId: 'other' } })).toThrow();
});
it('refuses arbitrary snapshots and unrecognized operations', () => {
  expect(() => parseEditingRequest({ type: 'project.inspect', history: [] })).toThrow(
    'invalid-request'
  );
  expect(() => parseEditingRequest({ type: 'eval' })).toThrow('invalid-request');
});

it('keeps transport configuration out of review contracts', () => {
  const connectionId = crypto.randomUUID();
  expect(() => parseEditingRequest({ type: 'review.next', connectionId, waitMs: 30001 })).toThrow(
    'invalid-request'
  );
  expect(() =>
    parseEditingRequest({
      type: 'review.attach',
      requestId: crypto.randomUUID(),
      version: crypto.randomUUID(),
      client: 'codex',
      url: 'http://example.test/',
    })
  ).toThrow('invalid-request');
  expect(parseEditingRequest({ type: 'review.next', connectionId })).toEqual({
    type: 'review.next',
    connectionId,
  });
});

it('requires a bound speech selection and refuses provider secrets or endpoint overrides', () => {
  const selection = {
    modelId: crypto.randomUUID(),
    approvedProviderId: crypto.randomUUID(),
    approvedModelCode: 'speech',
    approvedDestination: 'sha256:' + '1'.repeat(64),
  };
  const command = {
    type: 'voice.generate',
    textId: 'cue',
    version: crypto.randomUUID(),
    requestId: crypto.randomUUID(),
    selection,
  };
  expect(parseEditingRequest(command)).toEqual(command);
  for (const invalid of [
    undefined,
    { ...selection, apiKey: 'secret' },
    { ...selection, approvedDestination: 'http://localhost' },
  ]) {
    expect(() => parseEditingRequest({ ...command, selection: invalid })).toThrow(
      'invalid-request'
    );
  }
});

it('limits Desktop sessions to the explicit MCP catalog and rejects thread arguments', () => {
  const ordinary = editingToolSchemas(false, true);
  expect(ordinary.some((item) => item.name === 'session.open')).toBe(false);
  const catalog = editingToolSchemas(false, true, true);
  expect(new Set(catalog.map((item) => item.name)).size).toBe(catalog.length);
  for (const name of [
    'session.open',
    'session.attach',
    'session.resume',
    'session.detach',
    'review.read',
    'review.next',
  ]) {
    const schema = catalog.find((item) => item.name === name)?.inputSchema;
    expect(schema).toMatchObject({ type: 'object', additionalProperties: false });
    expect(schema?.properties).not.toHaveProperty('threadId');
    expect(schema?.properties).not.toHaveProperty('connectionId');
  }
  expect(catalog.some((item) => item.name === 'review.attach')).toBe(false);
  expect(() => parseEditingRequest({ type: 'session.open' })).toThrow('invalid-request');
});
it('limits audio imports to basenames and keeps paid IDs mandatory', () => {
  const audio = {
    type: 'audio.import',
    target: 'sfx',
    at: 1,
    version: crypto.randomUUID(),
    requestId: crypto.randomUUID(),
    file: 'hit.wav',
  };
  expect(parseEditingRequest(audio)).toEqual(audio);
  expect(() => parseEditingRequest({ ...audio, file: '../hit.wav' })).toThrow();
  const catalog = editingToolSchemas(true, true, true);
  expect(catalog.find((t) => t.name === 'audio.import')?.inputSchema.required).not.toContain(
    'requestId'
  );
  expect(catalog.find((t) => t.name === 'voice.generate')?.inputSchema.required).toContain(
    'requestId'
  );
});

it('publishes the same result clock for CLI and MCP point inspection', () => {
  const request = { type: 'project.inspect', at: 0 };
  expect(parseEditingRequest(request)).toEqual(request);
  expect(() => parseEditingRequest({ ...request, rhythm: true })).toThrow('invalid-request');
  for (const at of [-1, Infinity, '0', null])
    expect(() => parseEditingRequest({ ...request, at })).toThrow('invalid-request');
  for (const mcp of [true, false]) {
    const tool = editingToolSchemas(false, mcp).find((item) => item.name === request.type);
    expect(tool?.inputSchema).toMatchObject({ properties: { at: { type: 'number', minimum: 0 } } });
  }
});

it('accepts a plate and a linked change but rejects unsupported curves and values', () => {
  const shape = { type: 'shape.create', start: 0, end: 2, timeDomain: 'result', ref: 'plate' };
  const batch = {
    type: 'edit.batch',
    version: crypto.randomUUID(),
    requestId: crypto.randomUUID(),
    operations: [
      shape,
      { type: 'object.split', id: '$plate', at: 1, ref: 'second' },
      {
        type: 'object.edit',
        id: '$plate',
        action: 'update',
        keys: [{ at: 0, property: 'fill', value: '#ffffff00', speed: { start: 0, end: 1 } }],
      },
    ],
  };
  expect(parseEditingRequest(batch)).toEqual(batch);
  for (const patch of [
    { keys: [{ at: 0, property: 'x', value: 0, speed: { start: 1.5, end: 1 } }] },
    { keys: [{ at: 0, property: 'x', value: 0, speed: { start: 0, end: 1 }, transition: 'hold' }] },
    { keys: [{ at: 0, property: 'x', value: 0, speed: { start: -1, end: 1 } }] },
    { kind: 'spiral' },
    { kind: 'line', strokeWidth: 33 },
    { kind: 'arrow', strokeWidth: 0 },
    { values: { opacity: 2 } },
    { values: { fill: 'red' } },
    { keys: [{ at: 0, property: 'id', value: 1 }] },
    { ref: '$invalid' },
  ]) {
    expect(() => parseEditingRequest({ ...batch, operations: [{ ...shape, ...patch }] })).toThrow(
      'invalid-request'
    );
  }
});

it('accepts named creation and explicit camera unlink only in supported fields', () => {
  const range = { start: 1, end: 2, timeDomain: 'result' };
  const remove = { type: 'object.edit', action: 'delete', id: '$shot', onDependents: 'unlink' };
  const batch = {
    type: 'edit.batch',
    requestId: crypto.randomUUID(),
    version: crypto.randomUUID(),
    operations: [
      { type: 'focus.create', ref: 'shot', ...range, scale: 2, centerX: 0.5, centerY: 0.5 },
      ...['chapter.create', 'title.create', 'text.create'].map((type, i) => ({
        type,
        ...range,
        text: 'Hello',
        ref: 'line' + i,
      })),
      {
        type: 'highlight.create',
        ref: 'mark',
        ...range,
        kind: 'border',
        area: { x: 0, y: 0, width: 0.2, height: 0.3 },
      },
      remove,
    ],
  };
  expect(parseEditingRequest(batch)).toEqual(batch);
  expect(() =>
    parseEditingRequest({ ...batch, operations: [{ ...remove, onDependents: 'cascade' }] })
  ).toThrow();
});

it('requires a target for standalone tracking and separate timeline edits', () => {
  const batch = {
    type: 'edit.batch',
    version: crypto.randomUUID(),
    requestId: crypto.randomUUID(),
    operations: [],
  };
  expect(() => parseEditingRequest(batch)).toThrow('invalid-request');
  const follow = { id: 'annotationEffects/shapeClips/@row', at: 2 };
  expect(parseEditingRequest({ ...batch, follow })).toMatchObject({ follow });
  expect(() =>
    parseEditingRequest({ ...batch, follow, timeline: [{ kind: 'cut', start: 1, end: 2 }] })
  ).toThrow();
});

it('advertises a link only in a batch and rejects unknown easing', () => {
  const zoom = {
    type: 'focus.create',
    timeDomain: 'result',
    start: 4,
    end: 6,
    scale: 1.5,
    centerX: 0.6,
    centerY: 0.5,
  };
  const batch = {
    type: 'edit.batch',
    version: crypto.randomUUID(),
    requestId: crypto.randomUUID(),
  };
  const linked = { ...zoom, connect: { from: '$first', easing: 'linear' } };
  expect(parseEditingRequest({ ...batch, operations: [linked] })).toMatchObject({
    operations: [linked],
  });
  expect(() => parseEditingRequest({ ...batch, ...linked })).toThrow();
  expect(() =>
    parseEditingRequest({
      ...batch,
      operations: [{ ...zoom, connect: { from: '$first', easing: 'bounce' } }],
    })
  ).toThrow();
});

it('validates manual pose and window focus on the same batch schema', () => {
  const pose = {
    type: 'spatial.create',
    timeDomain: 'result',
    start: 1,
    end: 4,
    perspective: { rotateX: -60, rotateZ: 180 },
    depthOfField: { mode: 'area', softness: 0.01 },
  };
  const batch = {
    type: 'edit.batch',
    version: crypto.randomUUID(),
    requestId: crypto.randomUUID(),
    operations: [pose],
  };
  expect(parseEditingRequest(batch)).toEqual(batch);
  for (const invalid of [
    { perspective: { rotateX: 61 } },
    { depthOfField: { softness: 0 } },
    { depthOfField: { mode: 'random' } },
  ]) {
    expect(() => parseEditingRequest({ ...batch, operations: [{ ...pose, ...invalid }] })).toThrow(
      'operation:0:invalid-request'
    );
  }
});
it('limits beat analysis to an object address and an optional file position', () => {
  const catalog = { kind: 'beats', id: 'audio/music/@song', start: 1 };
  const read = (value: object) => parseEditingRequest({ type: 'tracks.read', catalog: value });
  expect(read(catalog)).toMatchObject({ catalog });
  for (const extra of [
    { assetId: 'other' },
    { start: -1 },
    { start: Infinity },
    { end: 500 },
    { id: '' },
  ])
    expect(() => read({ ...catalog, ...extra })).toThrow();
});

it('describes camera moves on spatial.create and rejects unknown names', () => {
  const pose = { type: 'spatial.create', start: 1, end: 3, timeDomain: 'result', preset: 'shift' };
  const batch = {
    type: 'edit.batch',
    version: crypto.randomUUID(),
    requestId: crypto.randomUUID(),
    operations: [pose],
  };
  expect(parseEditingRequest(batch)).toEqual(batch);
  expect(() =>
    parseEditingRequest({ ...batch, operations: [{ ...pose, preset: 'spin' }] })
  ).toThrow('operation:0:invalid-request');
});

it('accepts shape binding and timed release on the existing title operations', () => {
  const command = {
    type: 'edit.batch',
    requestId: crypto.randomUUID(),
    version: crypto.randomUUID(),
    operations: [
      {
        type: 'title.create',
        timeDomain: 'result',
        start: 0,
        end: 3,
        text: 'Row',
        parent: { id: '$row', at: 0 },
      },
      { type: 'titles.style', ids: ['label'], parent: { id: null, at: 2 } },
    ],
  };
  expect(parseEditingRequest(command)).toEqual(command);
  for (const parent of [{ id: 'x', at: -1 }, { id: 'x' }, { id: 'x', at: 0, pose: {} }])
    expect(() =>
      parseEditingRequest({ ...command, operations: [{ ...command.operations[0], parent }] })
    ).toThrow('invalid-request');
});

it('accepts a group copy with replacement text and rejects invalid placement or extra fields', () => {
  const operation = {
    type: 'object.edit',
    action: 'duplicate',
    id: '$plate',
    group: { at: 4, titles: [{ id: '$name', text: 'Next' }] },
  };
  const command = {
    type: 'edit.batch',
    requestId: crypto.randomUUID(),
    version: crypto.randomUUID(),
    operations: [operation],
  };
  expect(parseEditingRequest(command)).toEqual(command);
  for (const group of [
    { at: -1 },
    { at: 1, id: 'extra' },
    { at: 2, titles: [{ id: '$name', text: 'x'.repeat(4097) }] },
  ]) {
    expect(() =>
      parseEditingRequest({ ...command, operations: [{ ...operation, group }] })
    ).toThrow('invalid-request');
  }
});

it('shares export settings with result frames and refuses them on the original', () => {
  const request = {
    type: 'frames.render',
    version: crypto.randomUUID(),
    times: [13],
    settings: { frameRate: 30, frameRateMode: 'constant', detailEnhancement: 'bicubic-sharpen' },
  };
  expect(parseEditingRequest(request)).toEqual(request);
  expect(() => parseEditingRequest({ ...request, timeDomain: 'source' })).toThrow();
  expect(() => parseEditingRequest({ ...request, settings: { frameRate: 31 } })).toThrow();
  const tools = editingToolSchemas(true, true);
  const fields = (name: string) => tools.find((tool) => tool.name === name)?.inputSchema.properties;
  const settings = fields('export.start')?.['settings'];
  const shared = typeof settings === 'object' ? settings.properties : undefined;
  expect(shared).toHaveProperty('frameRate');
  expect(fields('frames.render')).toHaveProperty('settings.properties', shared);
});

it('admits authorized image names for both presentation edges without accepting paths', () => {
  const input = {
    type: 'media.import',
    requestId: crypto.randomUUID(),
    version: crypto.randomUUID(),
    file: 'card.png',
  };
  for (const target of ['intro', 'outro']) {
    expect(parseEditingRequest({ ...input, target })).toMatchObject({ target });
    for (const file of ['../card.png', 'private/movie.png', 'private/movie.mp4'])
      expect(() => parseEditingRequest({ ...input, target, file })).toThrow();
  }
  expect(() => parseEditingRequest({ ...input, target: 'source' })).toThrow();
});

it('accepts video only at presentation edges and mute only on video', () => {
  const input = {
    type: 'media.import',
    requestId: crypto.randomUUID(),
    version: crypto.randomUUID(),
    file: 'intro.MP4',
    muted: true,
  };
  for (const target of ['intro', 'outro']) {
    for (const file of ['intro.MP4', 'end.mov', 'trailer.webm'])
      expect(parseEditingRequest({ ...input, target, file })).toMatchObject({
        target,
        file,
        muted: true,
      });
    expect(() => parseEditingRequest({ ...input, target, file: 'card.png' })).toThrow();
  }
  for (const target of ['background', 'watermark'])
    expect(() => parseEditingRequest({ ...input, target })).toThrow();
});

it('limits pages to list requests and keeps full rhythm calculations separate', () => {
  const project = { type: 'project.inspect', limit: 1 };
  const tracks = { type: 'tracks.read', limit: 128, catalog: { kind: 'objects' } };
  for (const request of [project, tracks, { ...project, at: 0 }])
    expect(parseEditingRequest(request)).toEqual(request);
  for (const request of [
    { ...project, limit: 0 },
    { ...tracks, limit: 129 },
    { ...tracks, limit: 1.5 },
    { ...project, cursor: '' },
    { ...project, rhythm: true },
    { ...project, scenes: [{ seconds: 1, source: [] }] },
    { ...tracks, catalog: { kind: 'objects', id: 'audio' } },
    { ...tracks, catalog: { kind: 'objects', at: 2 } },
    { ...tracks, path: ['audio'] },
    { ...tracks, catalog: { kind: 'animations' } },
  ])
    expect(() => parseEditingRequest(request)).toThrow('invalid-request');
});

it('accepts addressable recuts with no styling operations and rejects malformed revisions', () => {
  const id = 'edits/@take~1one';
  const changes = [{ action: 'set', path: ['start'], value: 2 }];
  const batch = {
    type: 'edit.batch',
    requestId: crypto.randomUUID(),
    version: crypto.randomUUID(),
    operations: [],
    timeline: [
      { kind: 'duplicate', id, changes },
      { kind: 'update', id, changes },
      { kind: 'delete', id: 'other' },
    ],
  };
  expect(parseEditingRequest(batch)).toEqual(batch);
  for (const timeline of [
    [],
    [{ kind: 'delete' }],
    [{ kind: 'update', id }],
    [{ kind: 'delete', id, changes }],
  ]) {
    expect(() => parseEditingRequest({ ...batch, timeline })).toThrow();
  }
});

it('keeps waiting for a preview optional and bounded', () => {
  const request = {
    type: 'preview.range',
    mode: 'audio',
    timeDomain: 'source',
    version: crypto.randomUUID(),
    requestId: crypto.randomUUID(),
    start: 1,
    end: 3,
    waitMs: 30000,
  };
  expect(parseEditingRequest(request)).toEqual(request);
  for (const waitMs of [30001, -1, 1.5])
    expect(() => parseEditingRequest({ ...request, waitMs })).toThrow();
});

it('accepts a source window of captured references without a document path', () => {
  const request = { type: 'tracks.read', catalog: { kind: 'captured', start: 16 }, limit: 8 };
  expect(parseEditingRequest(request)).toEqual(request);
  expect(() => parseEditingRequest({ ...request, path: ['audio'] })).toThrow('invalid-request');
  for (const start of [-1, Infinity, '0'])
    expect(() => parseEditingRequest({ ...request, catalog: { kind: 'captured', start } })).toThrow(
      'invalid-request'
    );
});

it('expands one layout into ordinary independently addressable result-time rows and a live region', () => {
  const group = {
    at: 55.4,
    duration: 14,
    area: { x: 0.064, y: 0.332, width: 0.466, height: 0.264 },
    gap: 0.014,
    style: { template: 'clean', fontSize: 0.082, color: '#ffffff' },
    rows: [
      { ref: 'favorite', text: 'Избранное' },
      { ref: 'carry', text: 'всегда с собой', delay: 0.28, color: '#60CCFF' },
    ],
    detail: {
      ref: 'live',
      source: { x: 0, y: 0.8, width: 0.4, height: 0.1 },
      box: { x: 0.6, y: 0.4, width: 0.4, height: 0.1 },
      shadow: 0.25,
    },
  };
  const request = {
    type: 'edit.batch',
    version: crypto.randomUUID(),
    requestId: crypto.randomUUID(),
    recipe: { kind: 'titleRows', groups: [group] },
  };
  expect(layoutIssuePaths(request.recipe)).toEqual([
    ['groups', 0, 'rows', 0],
    ['groups', 0, 'rows', 1],
    ['groups', 0, 'detail'],
  ]);
  expect(layoutIssuePaths(null)).toEqual([]);
  const command = parseEditingRequest(request);
  expect(command).not.toHaveProperty('recipe');
  expect(command).toMatchObject({
    operations: [
      {
        type: 'title.create',
        ref: 'favorite',
        timeDomain: 'result',
        start: 55.4,
        end: 69.4,
        color: '#ffffff',
        box: { y: 0.332, height: 0.125 },
        clipToBox: true,
      },
      {
        type: 'title.create',
        ref: 'carry',
        timeDomain: 'result',
        start: 55.68,
        end: 69.4,
        color: '#60CCFF',
        box: { y: expect.closeTo(0.471, 12) },
        clipToBox: true,
      },
      {
        type: 'shape.create',
        ref: 'live',
        timeDomain: 'result',
        start: 55.4,
        end: 69.4,
        source: group.detail.source,
        values: group.detail.box,
        shadow: 0.25,
      },
    ],
  });
  expect(parseEditingRequest(command)).toEqual(command);
  expect(parseEditingRequest(structuredClone(request))).toEqual(command);
  expect(() => parseEditingRequest({ ...request, operations: [] })).toThrow();
  for (const patch of [
    { duration: Infinity },
    { at: -1 },
    { area: { ...group.area, x: 0.8 } },
    { gap: 0.27 },
    { rows: [] },
    { rows: [{ text: 'Missing' }] },
    { rows: [{ ref: 'late', text: 'Late', delay: 14 }] },
    { detail: { ...group.detail, ref: 'favorite' } },
    { rows: [{ ref: 'bad', text: 'Bad', x: 0 }] },
    { detail: { ...group.detail, source: { ...group.detail.source, y: 0.99 } } },
    { detail: { ...group.detail, box: { ...group.detail.box, width: 1e-7 } } },
    { detail: { ...group.detail, box: { ...group.detail.box, height: 1e-7 } } },
  ])
    expect(() =>
      parseEditingRequest({
        ...request,
        recipe: { ...request.recipe, groups: [{ ...group, ...patch }] },
      })
    ).toThrow();
  expect(() =>
    parseEditingRequest({ ...request, recipe: { ...request.recipe, groups: [group, group] } })
  ).toThrow();
});

it('refuses oversized layouts and degenerate coordinates before applying a batch', () => {
  const groups = Array.from({ length: 32 }, (_, i) => ({
    at: 0,
    duration: 1,
    area: { x: 0, y: 0, width: 1, height: 1 },
    rows: Array.from({ length: 16 }, (_, j) => ({
      ref: 'r' + i + '_' + j,
      text: 'x'.repeat(2048),
    })),
  }));
  const layout = (items: unknown[]) =>
    parseEditingRequest({
      type: 'edit.batch',
      requestId: crypto.randomUUID(),
      version: crypto.randomUUID(),
      recipe: { kind: 'titleRows', groups: items },
    });
  expect(() => layout(groups)).toThrow('invalid-request:recipe.groups');
  const area = groups[0]!.area;
  expect(() =>
    layout(groups.map((g) => ({ ...g, detail: { source: area, box: area, ref: 'extra' } })))
  ).toThrow('invalid-request:recipe.groups');
  for (const patch of [
    { at: Number.MAX_VALUE, duration: Number.MAX_VALUE },
    { area: { ...area, y: 1, height: Number.MIN_VALUE }, rows: [{ text: 'X', ref: 'x' }] },
  ])
    expect(() => layout([{ ...groups[0], ...patch }])).toThrow();
});

it('accepts source and result times for review task intervals while rejecting unknown clocks', () => {
  const schema = editorTools.find((tool) => tool.name === 'review.list')!.output;
  const validate = (timeDomain: string) =>
    schema.safeParse({
      version: crypto.randomUUID(),
      total: 2,
      tasks: [
        { kind: 'point', time: 10, timeDomain },
        { kind: 'range', start: 10, end: 12, timeDomain },
      ].map((context, i) => ({
        noteId: 'n' + i,
        state: 'draft',
        text: 'Task',
        context,
        missing: false,
        resultSlices: [],
        messages: [],
      })),
    }).success;
  expect(validate('source')).toBe(true);
  expect(validate('result')).toBe(true);
  expect(validate('unknown')).toBe(false);
});
