import { expect, it } from 'vitest';
import { editingToolSchemas, editorTools, parseEditingRequest } from './editing';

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
        keys: [{ at: 0, property: 'fill', value: '#ffffff00' }],
      },
    ],
  };
  expect(parseEditingRequest(batch)).toEqual(batch);
  for (const patch of [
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
