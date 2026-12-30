import { expect, it } from 'vitest';
import {
  layoutIssuePaths,
  editingToolSchemas,
  editorTools,
  parseEditingRequest,
  exportCapabilitiesTool,
  localRenderProfile,
  localRenderRate,
} from './editing';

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
it('admits optional caption margins in frame-height units and rejects unbounded values', () => {
  const request = (fields: object) => ({
    type: 'edit.batch',
    requestId: crypto.randomUUID(),
    version: crypto.randomUUID(),
    operations: [
      {
        type: 'captions.style',
        enabled: true,
        style: {
          position: 'bottom',
          fontSize: 0.04,
          color: '#ffffff',
          background: '#000000',
          ...fields,
        },
      },
    ],
  });
  for (const fields of [
    {},
    { margin: 0 },
    { margin: 0.125 },
    { margin: 0.5 },
    { margin: 0.125, font: 'face-literata' },
    { margin: 0, font: 'face-file-' + 'b'.repeat(64) },
  ]) {
    const command = request(fields);
    expect(parseEditingRequest(command)).toEqual(command);
  }
  for (const margin of [-0.01, 0.501, Infinity, NaN, null, '0.1'])
    expect(() => parseEditingRequest(request({ margin }))).toThrow('invalid-request');
  expect(() => parseEditingRequest(request({ marginTop: 0.1 }))).toThrow('invalid-request');
  for (const font of ['face-missing', 'file:///local.ttf', 'face-system-4142-' + 'a'.repeat(64)]) {
    expect(() => parseEditingRequest(request({ font }))).toThrow('invalid-request');
  }
  for (const mcp of [false, true]) {
    const tools = editingToolSchemas(false, mcp);
    const input = tools.find(({ name }) => name === 'edit.batch')!.inputSchema;
    const output = tools.find(({ name }) => name === 'project.inspect')!.outputSchema;
    for (const schema of [input, output]) {
      expect(JSON.stringify(schema)).toContain('"margin"');
      expect(JSON.stringify(schema)).toContain('literata');
    }
  }
});

it('reserves style and composition for track locks', () => {
  const write = {
    type: 'tracks.switch',
    requestId: crypto.randomUUID(),
    version: crypto.randomUUID(),
  };
  const locked = { style: true, composition: false };
  expect(parseEditingRequest({ ...write, locked })).toEqual({ ...write, locked });
  for (const key of ['enabled', 'outputVisible'])
    expect(() => parseEditingRequest({ ...write, [key]: locked })).toThrow('invalid-request');
});

it('separates montage commands, material grants and original selection from project storage', () => {
  const write = { requestId: crypto.randomUUID(), version: crypto.randomUUID() };
  const split = { kind: 'split', trackId: 'other', clipId: 'second', time: 1 };
  const montage = { ...write, type: 'montage.edit', edit: split };
  const source = { version: write.version, type: 'montage.source', mediaId: 'recording:two' };
  const video = { ...write, type: 'media.import', target: 'clip', file: 'second.webm' };
  const capture = { type: 'tracks.read', catalog: { kind: 'captured', sourceId: 'B' } };
  const frame = {
    type: 'frames.render',
    version: write.version,
    times: [1],
    sourceId: 'B',
    timeDomain: 'source',
  };
  const audio = {
    type: 'preview.range',
    ...write,
    start: 0,
    end: 1,
    mode: 'audio',
    timeDomain: 'source',
    sourceId: 'B',
  };
  const transfer = {
    ...write,
    type: 'templates.apply',
    tool: 'text',
    target: 'left',
    source: { target: 'right' },
    groups: ['color'],
  };
  const settings = { muted: false, volume: 0.6 };
  const track = { kind: 'track-audio', trackId: 'screen', audio: settings };
  const sound = { kind: 'sound', soundId: 'effect', edit: { kind: 'settings', audio: settings } };
  for (const edit of [track, sound])
    expect(parseEditingRequest({ ...montage, edit })).toEqual({ ...montage, edit });
  for (const command of [montage, source, video, capture, frame, audio, transfer])
    expect(parseEditingRequest(command)).toEqual(command);
  for (const command of [
    { ...montage, edit: { ...split, source: {} } },
    { ...montage, edit: { ...split, time: -1 } },
    { ...montage, edit: { kind: 'binding', before: null, after: {} } },
    { ...montage, edit: { kind: 'structure' } },
    { ...montage, edit: { ...track, audio: { ...settings, ranges: [] } } },
    {
      ...montage,
      edit: { ...sound, edit: { kind: 'settings', audio: { ...settings, mutes: [] } } },
    },
    { ...montage, review: { connectionId: crypto.randomUUID(), noteId: 'task', revision: 1 } },
    { ...video, file: '../foreign.webm' },
    { ...video, muted: true },
    { ...source, path: 'media.webm' },
    { ...frame, timeDomain: 'result' },
    { ...audio, mode: 'video' },
    { ...transfer, source: { snapshot: {} } },
    { ...transfer, groups: ['color', 'color'] },
  ])
    expect(() => parseEditingRequest(command)).toThrow('invalid-request');
});

it('requires one speed goal and rejects internal ramp fields at every editing entry', () => {
  const write = { version: crypto.randomUUID(), requestId: crypto.randomUUID() };
  const edges = { curve: 'smooth', inSeconds: 0.4, outSeconds: 0.8 };
  const source = { kind: 'speed', start: 2, end: 10, audio: 'speed', clipId: 'placed' };
  const commands = (goal: object) => [
    { ...write, type: 'timeline.edit', edit: { ...source, ...goal } },
    { ...write, type: 'edit.batch', timeline: [{ ...source, ...goal }], operations: [] },
    {
      ...write,
      type: 'montage.edit',
      edit: {
        kind: 'speed',
        range: { start: 2, end: 10 },
        trackIds: ['screen'],
        microphoneSoundIds: ['mic'],
        spacing: 'ripple',
        ...goal,
      },
    },
  ];
  const byTime = { ramp: { mode: 'duration', duration: 2, ...edges } };
  const bySpeed = { rate: 1.3, ramp: { mode: 'speed', ...edges } };
  for (const goal of [
    bySpeed,
    byTime,
    { rate: 0.5, ramp: { ...edges, mode: 'speed', curve: 'linear', inSeconds: 0 } },
  ])
    for (const request of commands(goal)) expect(parseEditingRequest(request)).toEqual(request);
  for (const goal of [
    {},
    { ramp: bySpeed.ramp },
    { ...byTime, rate: 4 },
    { ...bySpeed, rate: 17 },
    ...[
      { duration: 2 },
      { version: 1 },
      { windowStart: 0 },
      { curve: 'bezier' },
      { outSeconds: -1 },
      { inSeconds: Infinity },
    ].map((extra) => ({ ...bySpeed, ramp: { ...bySpeed.ramp, ...extra } })),
  ])
    for (const request of commands(goal))
      expect(() => parseEditingRequest(request)).toThrow('invalid-request');
  for (const request of commands(bySpeed))
    expect(() =>
      parseEditingRequest({ ...request, dryRun: true, confirmSpeed: crypto.randomUUID() })
    ).toThrow('invalid-request');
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

it('publishes exclusive saved and direct speech inputs and keeps paid approval in both clients', () => {
  const request = {
    type: 'voice.generate',
    version: crypto.randomUUID(),
    requestId: crypto.randomUUID(),
    selection: {
      modelId: crypto.randomUUID(),
      approvedProviderId: crypto.randomUUID(),
      approvedModelCode: 'speech',
      approvedDestination: 'sha256:' + 'a'.repeat(64),
    },
  };
  const draft = { text: 'Open settings.\r\n\nChoose a language.', at: 0 };
  const options = {
    ...draft,
    end: 9,
    subtitles: true,
    voiceId: 'narrator',
    speed: 0.75,
    responseFormat: 'wav',
    instructions: 'Speak slowly.',
    reuseRequestId: crypto.randomUUID(),
  };
  for (const input of [{ draft }, { draft: options, volume: 0, muteSource: true }]) {
    const command = { ...request, ...input };
    expect(parseEditingRequest(command)).toEqual(command);
  }
  for (const change of [
    {},
    { draft, textId: 'cue' },
    { draft, requestId: undefined },
    { draft, version: undefined },
    { draft, selection: undefined },
    { draft, selection: { ...request.selection, apiKey: 'key' } },
    { draft, volume: 2.1 },
    ...[
      { text: ' \r\n\t' },
      { text: 'x'.repeat(2 ** 20 + 1) },
      { at: -1 },
      { at: 1, end: 1 },
      { subtitles: 1 },
      { speed: 0 },
      { voiceId: '  ' },
      { instructions: 'x'.repeat(10_001) },
      { responseFormat: 'ogg' },
      { endpoint: 'https://example.invalid' },
      { generateRemaining: 1 },
      { reuseRequestId: options.reuseRequestId, generateRemaining: 0 },
      { reuseRequestId: options.reuseRequestId, generateRemaining: 128 },
      { reuseRequestId: request.requestId },
      { reuseRequestId: 'missing' },
    ].map((values) => ({ draft: { ...draft, ...values } })),
  ])
    expect(() => parseEditingRequest({ ...request, ...change })).toThrow('invalid-request');
  for (const mcp of [false, true]) {
    const tool = editingToolSchemas(false, mcp).find((item) => item.name === request.type);
    expect(tool?.inputSchema).toMatchObject({
      required: expect.arrayContaining(['version', 'requestId', 'selection']),
      oneOf: [{ required: ['textId'] }, { required: ['draft'] }],
      properties: {
        draft: {
          required: ['text', 'at'],
          additionalProperties: false,
          properties: { subtitles: { type: 'boolean' }, speed: { minimum: 0.25, maximum: 4 } },
        },
      },
    });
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

it('publishes the same privacy rectangle constraints for CLI and MCP', () => {
  const shape = { type: 'shape.create', start: 0, end: 2, timeDomain: 'result' };
  const batch = {
    type: 'edit.batch',
    version: crypto.randomUUID(),
    requestId: crypto.randomUUID(),
  };
  for (const privacy of [{ mode: 'cover' }, { mode: 'blur', blurRadius: 40 }]) {
    const input = { ...batch, operations: [{ ...shape, privacy, graphicTrack: 'screen' }] };
    expect(parseEditingRequest(input)).toEqual(input);
  }
  for (const privacy of [
    {},
    { mode: 'pixelate' },
    { mode: 'blur', text: 'extra' },
    ...[0, 1.5, 41].map((blurRadius) => ({ mode: 'blur', blurRadius })),
  ]) {
    expect(() => parseEditingRequest({ ...batch, operations: [{ ...shape, privacy }] })).toThrow(
      'invalid-request'
    );
  }
  for (const mcp of [true, false]) {
    const tool = editingToolSchemas(false, mcp).find((item) => item.name === batch.type);
    expect(tool?.inputSchema).toMatchObject({
      properties: {
        operations: {
          items: {
            oneOf: expect.arrayContaining([
              expect.objectContaining({
                properties: expect.objectContaining({
                  type: { const: 'shape.create', type: 'string' },
                  privacy: expect.objectContaining({
                    required: ['mode'],
                    properties: expect.objectContaining({
                      blurRadius: expect.objectContaining({
                        type: 'integer',
                        minimum: 1,
                        maximum: 40,
                      }),
                    }),
                  }),
                }),
              }),
            ]),
          },
        },
      },
    });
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

it('validates export options, visible channels and client waits without accepting transport', () => {
  const request = {
    type: 'export.start',
    requestId: '01234567-89ab-1def-8123-456789012345',
    version: crypto.randomUUID(),
    format: 'video',
  };
  const range = { start: 1.25, end: 2.5 };
  const material = { kind: 'audio', scope: 'selection', selection: range };
  const cut = { ...request, selection: range, waitMs: 30000 };
  expect(parseEditingRequest(request)).toEqual(request);
  expect(parseEditingRequest(cut)).toEqual(cut);
  for (const extra of [
    { container: 'webm', verify: true, settings: { frameRateMode: 'constant', frameRate: 30 } },
    { format: 'archive', waitMs: 0 },
    { format: 'archive', verify: false },
    { destination: 'gallery' },
    { destination: 'preview', selection: range },
    ...[
      material,
      { kind: 'frame', time: 0 },
      { kind: 'animation', format: 'gif', fps: 15, resolution: '480P', selection: range },
      { kind: 'subtitles', format: 'vtt', onlyShown: true },
      { kind: 'chapters', format: 'csv', source: 'markers' },
      { kind: 'markers', format: 'txt' },
      { kind: 'report' },
    ].map((item) => ({ format: 'material', material: item })),
  ])
    expect(parseEditingRequest({ ...request, ...extra })).toEqual({ ...request, ...extra });
  for (const extra of [
    { waitMs: 30001 },
    { waitMs: -1 },
    { url: 'https://example.test' },
    { render: { token: 'abc' } },
    { settings: { codec: 'avc' } },
    { selection: { start: 3, end: 2 } },
    { format: 'archive', container: 'mp4' },
    { format: 'archive', verify: true },
    { destination: 'gallery', selection: range },
    { destination: 'preview' },
    { format: 'archive', selection: range },
    { material },
    { format: 'material' },
    { format: 'material', material, destination: 'gallery' },
    { format: 'material', material: { kind: 'audio', scope: 'selection' } },
    { format: 'material', material: { ...material, scope: 'full' } },
    {
      format: 'material',
      material: {
        kind: 'animation',
        fps: 24,
        resolution: '480P',
        format: 'webp',
        selection: range,
      },
    },
  ])
    expect(() => parseEditingRequest({ ...request, ...extra })).toThrow('invalid-request');
  for (const mcp of [true, false]) {
    const tool = editingToolSchemas(true, mcp).find((item) => item.name === 'export.start');
    expect(tool?.inputSchema.properties).toHaveProperty('material');
    expect(tool?.inputSchema.properties).not.toHaveProperty('out');
  }
});

it.each([
  { type: 'frames.render', times: [1] },
  { type: 'export.start', requestId: crypto.randomUUID(), format: 'video' },
])('admits supported rates and rejects retired sampling for $type', (input) => {
  const request = { ...input, version: crypto.randomUUID() };
  for (const frameRate of [0, 24, 30, 60]) {
    for (const settings of [{ frameRate }, { frameRate, frameRateMode: 'constant' }]) {
      const current = { ...request, settings };
      expect(parseEditingRequest(current)).toEqual(current);
    }
    expect(() =>
      parseEditingRequest({ ...request, settings: { frameRate, frameRateMode: 'adaptive' } })
    ).toThrow('unsupported-frame-rate-mode');
  }
  expect(() => parseEditingRequest({ ...request, settings: { frameRate: 31 } })).toThrow();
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

it('accepts a listed material or a copy of the active project and refuses navigation overrides', () => {
  const version = crypto.randomUUID();
  const requestId = crypto.randomUUID();
  for (const input of [
    { type: 'project.copy', version, requestId },
    { type: 'project.fromLibrary', version, requestId, mediaId: 'one' },
    { type: 'project.list', materials: true },
  ]) {
    expect(parseEditingRequest(input)).toEqual(input);
    expect(() => parseEditingRequest({ ...input, projectId: 'foreign' })).toThrow(
      'invalid-request'
    );
  }
});

it('accepts a local font only through its own grant and rejects paths and image targets', () => {
  const input = {
    type: 'media.import',
    requestId: crypto.randomUUID(),
    version: crypto.randomUUID(),
    target: 'font',
    file: 'title.woff2',
  };
  expect(parseEditingRequest(input)).toEqual(input);
  for (const patch of [
    { file: '../title.ttf' },
    { file: 'poster.png' },
    { target: 'background' },
    { target: 'clip' },
    { muted: true },
  ]) {
    expect(() => parseEditingRequest({ ...input, ...patch })).toThrow('invalid-request');
  }
});

it('admits bounded per-clip placement requests and rejects empty batches and out-of-source masks', () => {
  const write = {
    type: 'montage.edit',
    requestId: crypto.randomUUID(),
    version: crypto.randomUUID(),
  };
  const change = { clipId: 'header', value: { crop: { x: 0, y: 0, width: 1, height: 0.2 } } };
  for (const edit of [
    { kind: 'framing-default', fit: 'auto' },
    { kind: 'canvas-layout', enabled: true },
    { kind: 'clip-framing', changes: [change, { clipId: 'other', value: null }] },
  ])
    expect(parseEditingRequest({ ...write, edit })).toEqual({ ...write, edit });
  for (const changes of [
    [],
    [{ ...change, value: { scale: -1 } }],
    [{ ...change, value: { crop: { ...change.value.crop, x: 0.5 } } }],
  ]) {
    expect(() =>
      parseEditingRequest({ ...write, edit: { kind: 'clip-framing', changes } })
    ).toThrow('invalid-request');
  }
});

it('exposes one typed render intent for saved video in CLI and MCP', () => {
  const base = {
    type: 'export.start',
    version: crypto.randomUUID(),
    requestId: '01902bd1-cde4-7154-8895-7dfd27a669a4',
    format: 'video',
  };
  const render = { preset: 'size', targetBytes: 1_000_000, codec: 'av1', provider: 'browser' };
  const requested = {
    ...base,
    container: 'webm',
    settings: { frameRate: 30 },
    render,
    verify: true,
    waitMs: 400,
  };
  for (const input of [base, requested, { ...base, render: {} }, { ...base, format: 'archive' }])
    expect(parseEditingRequest(input)).toEqual(input);
  for (const invalid of [
    { ...base, format: 'archive', render: {} },
    { ...base, format: 'material', material: { kind: 'report' }, render },
    { ...base, render: { preset: 'size' } },
    { ...base, render: { targetBytes: 100 } },
    { ...base, render: { ...render, targetBytes: 0 } },
    { ...base, render: { ...render, codec: 'vp10' } },
    { ...base, settings: { codec: 'av1' } },
    { ...base, render: { ...render, endpoint: 'https://example.invalid' } },
    { type: 'frames.render', version: base.version, times: [0], render },
  ])
    expect(() => parseEditingRequest(invalid)).toThrow('invalid-request');
  for (const mcp of [false, true]) {
    const tools = editingToolSchemas(false, mcp);
    const guide = tools.find((t) => t.name === 'editor.guide');
    for (const recipe of ['narration', 'render', 'privacy'])
      expect(guide?.description).toContain(recipe);
    const schema = tools.find((t) => t.name === 'export.start')?.inputSchema;
    expect(schema).toMatchObject({
      properties: {
        render: {
          additionalProperties: false,
          properties: {
            provider: { enum: ['auto', 'browser', 'desktop', 'server'] },
            codec: { enum: expect.arrayContaining(['av1', 'avc']) },
            preset: { enum: ['balanced', 'fast', 'compact', 'quality', 'compatible', 'size'] },
            targetBytes: { exclusiveMinimum: 0, maximum: 8 * 1024 ** 3 },
          },
        },
      },
    });
    expect(
      tools.find((t) => t.name === 'frames.render')?.inputSchema.properties
    ).not.toHaveProperty('render');
  }
});

it('keeps a version-only export capability read with a bounded public result in both catalogs', () => {
  const request = { type: 'export.capabilities', version: crypto.randomUUID() };
  expect(parseEditingRequest(request)).toEqual(request);
  for (const extra of [
    { version: 'latest' },
    { requestId: crypto.randomUUID() },
    { waitMs: 1 },
    { settings: {} },
    { file: 'sample.mp4' },
    { destination: 'gallery' },
    { review: {} },
  ])
    expect(() => parseEditingRequest({ ...request, ...extra })).toThrow('invalid-request');
  for (const mcp of [false, true]) {
    const tool = editingToolSchemas(false, mcp).find(({ name }) => name === request.type);
    expect(tool?.inputSchema).toMatchObject({ required: ['version'], additionalProperties: false });
    expect(Object.keys(tool?.inputSchema.properties ?? {})).toEqual([
      'version',
      'container',
      'render',
    ]);
  }
  const output = editorTools.find(({ name }) => name === request.type)!.output;
  const profile = { container: 'webm', codec: 'vp9', audio: 'opus' };
  const available = { provider: 'browser', status: 'available', profiles: [profile] };
  const absent = { provider: 'server', status: 'unavailable', reason: 'not-configured' };
  const accepts = (providers: unknown[]) =>
    output.safeParse({ version: request.version, providers }).success;
  expect(accepts([available, absent])).toBe(true);
  for (const providers of [
    [],
    [available, available],
    [{ ...available, provider: 'auto' }],
    [{ ...available, provider: 'desktop' }],
    [{ ...absent, provider: 'desktop' }],
    [{ ...available, profiles: [] }],
    [{ ...available, profiles: [profile, profile] }],
    [{ ...available, profiles: [{ ...profile, address: 'private' }] }],
    [{ ...available, profiles: [{ ...profile, audio: 'unknown' }] }],
    [{ ...available, profiles: Array(33).fill(profile) }],
    [{ ...absent, reason: 'unknown' }],
    [{ ...absent, token: 'private' }],
    [{ ...absent, profiles: [profile] }],
  ])
    expect(accepts(providers)).toBe(false);
});

it('accepts only the two local timings and keeps the private ticket outside export.start', () => {
  const command = {
    type: 'export.start',
    requestId: crypto.randomUUID(),
    version: crypto.randomUUID(),
    format: 'video',
    render: { provider: 'server' },
  };
  const rate = (extra: object) => {
    const value = parseEditingRequest({ ...command, ...extra });
    if (value.type !== 'export.start') throw Error();
    return localRenderRate(value);
  };
  expect(rate({})).toBe(10);
  expect(
    rate({
      settings: { frameRate: 30, resolution: 'SOURCE', detailEnhancement: 'off' },
      container: 'webm',
    })
  ).toBe(30);
  for (const extra of [
    { settings: { frameRate: 60 } },
    { settings: { quality: 'LOW' } },
    { render: { provider: 'browser' } },
    { render: { provider: 'server', codec: 'av1' } },
    { render: { provider: 'server', preset: 'compact' } },
    { container: 'mp4' },
    { destination: 'gallery' },
  ])
    expect(rate(extra)).toBeNull();
  expect(() => rate({ renderTicket: crypto.randomUUID() })).toThrow();
});

it('requires explicit MP4 and AVC for local AAC copy, with only the source clock', () => {
  const render = { provider: 'server', codec: 'avc' };
  const select = (extra: object) => {
    const request = parseEditingRequest({
      type: 'export.start',
      requestId: crypto.randomUUID(),
      version: crypto.randomUUID(),
      format: 'video',
      container: 'mp4',
      render,
      ...extra,
    });
    if (request.type !== 'export.start') throw Error();
    return localRenderProfile(request);
  };
  const expected = { fps: 10, profile: { container: 'mp4', video: 'avc', audio: 'aac' } };
  expect(select({})).toMatchObject(expected);
  expect(
    select({
      destination: 'download',
      render: { ...render, preset: 'balanced' },
      settings: { frameRate: 0 },
    })
  ).toMatchObject(expected);
  for (const extra of [
    { container: undefined },
    { render: { provider: 'server' } },
    { render: { ...render, codec: 'vp9' } },
    { container: 'webm' },
    { settings: { frameRate: 30 } },
    { settings: { quality: 'HIGH' } },
    { destination: 'gallery' },
  ])
    expect(select(extra)).toBeNull();
});

it('requires a complete size filter in both capability schemas without changing the saved version read', () => {
  const version = crypto.randomUUID();
  const render = { provider: 'server', codec: 'avc', preset: 'size', targetBytes: 8874171 };
  const command = (fields: object) => ({ type: 'export.capabilities', version, ...fields });
  for (const fields of [
    {},
    ...[1, 8874171, 16777216, 16777217, 8 * 1024 ** 3].map((targetBytes) => ({
      container: 'mp4',
      render: { ...render, targetBytes },
    })),
  ]) {
    expect(exportCapabilitiesTool.input.parse({ version, ...fields })).toEqual({
      version,
      ...fields,
    });
    expect(parseEditingRequest(command(fields))).toEqual(command(fields));
  }
  for (const fields of [
    { container: 'mp4' },
    { render },
    { container: 'webm', render },
    ...[
      { provider: 'auto' },
      { provider: 'browser' },
      { codec: 'vp9' },
      { preset: 'balanced' },
      { preset: undefined },
      { targetBytes: 0 },
      { targetBytes: 0.5 },
      { targetBytes: 8 * 1024 ** 3 + 1 },
      { targetBytes: undefined },
      { quality: 'HIGH' },
    ].map((change) => ({ container: 'mp4', render: { ...render, ...change } })),
  ]) {
    expect(exportCapabilitiesTool.input.safeParse({ version, ...fields }).success).toBe(false);
    expect(exportCapabilitiesTool.request.safeParse(command(fields)).success).toBe(false);
    expect(() => parseEditingRequest(command(fields))).toThrow('invalid-request');
  }
});

it('reserves the local size request for one full AVC download without a quality override', () => {
  const render = { provider: 'server', preset: 'size', codec: 'avc', targetBytes: 16777216 };
  const select = (extras: object) => {
    const command = parseEditingRequest({
      type: 'export.start',
      requestId: crypto.randomUUID(),
      version: crypto.randomUUID(),
      format: 'video',
      container: 'mp4',
      render,
      ...extras,
    });
    if (command.type !== 'export.start') throw Error();
    return localRenderProfile(command);
  };
  for (const settings of [undefined, { frameRate: 0 }, { frameRate: 30 }])
    expect(select({ settings })).toMatchObject({ fps: 30, profile: { id: 'webcodecs-avc-aac' } });
  for (const extras of [
    { container: undefined },
    { container: 'webm' },
    { render: { ...render, targetBytes: 16777217 } },
    { render: { ...render, codec: undefined } },
    { settings: { frameRate: 24 } },
    { settings: { quality: 'LOW' } },
    { destination: 'gallery' },
    { selection: { start: 0, end: 1 } },
  ])
    expect(select(extras)).toBeNull();
});
