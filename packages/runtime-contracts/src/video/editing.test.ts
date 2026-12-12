import { expect, it } from 'vitest';
import { editingToolSchemas, editingTools, parseEditingRequest } from './editing';

it('publishes unique strict object tools and versioned writes', () => {
  const catalog = editingToolSchemas();
  expect(new Set(catalog.map((t) => t.name)).size).toBe(editingTools.length);
  for (const tool of catalog) {
    expect(tool.inputSchema).toMatchObject({ type: 'object', additionalProperties: false });
    expect(tool.outputSchema).toMatchObject({ type: 'object' });
    if (
      ![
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
