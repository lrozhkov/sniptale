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
        'diagnostics.logs',
        'diagnostics.doctor',
        'review.list',
        'review.read',
        'review.next',
        'review.detach',
        'project.list',
        'project.inspect',
        'frames.render',
        'export.status',
        'export.cancel',
      ].includes(tool.name)
    )
      expect(tool.inputSchema.required).toEqual(expect.arrayContaining(['requestId', 'version']));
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
