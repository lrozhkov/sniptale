import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { editingToolSchemas } from '@sniptale/runtime-contracts/video/editing';
import { describeFields, describeRates } from '../../../apps/editor/requests.mjs';
import { REVIEW_SPEED_RATES } from '../../../apps/extension/src/features/video/review/speed';
import { describeEditorTracks } from './editor-tracks.mjs';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

it('keeps edits.rate as an arbitrary number and publishes canonical ReviewSpeedRate command metadata', () => {
  const model = describeEditorTracks();
  expect(model.commands.speed.rates).toEqual([...REVIEW_SPEED_RATES]);

  const [editRate] = describeFields(model, 'edits.rate');
  expect(editRate).toEqual({
    type: 'number',
    values: undefined,
    additional: undefined,
    fields: undefined,
  });

  for (const path of ['edits', 'clips', 'sequence.tracks.clips', 'sequence.sounds']) {
    const goal = describeFields(model, path + '.ramp.duration');
    expect(goal).toContainEqual(expect.objectContaining({ type: 'number' }));
    expect(() => describeFields(model, path + '.ramp.windowStart')).toThrow(
      'unknown-field:windowStart'
    );
  }
  const [clipRate] = describeFields(model, 'sequence.tracks.clips.rate');
  expect(clipRate).toEqual({
    type: 'number',
    values: undefined,
    additional: undefined,
    fields: undefined,
  });

  const [soundRate] = describeFields(model, 'sequence.sounds.rate');
  expect(soundRate).toEqual({
    type: 'number',
    values: undefined,
    additional: undefined,
    fields: undefined,
  });

  const [editStart] = describeFields(model, 'edits.start');
  expect(editStart).toEqual({
    type: 'number',
    values: undefined,
    additional: undefined,
    fields: undefined,
  });

  const tools = describeRates(editingToolSchemas(), model);
  const timelineSpeed = tools
    .find((tool) => tool.name === 'timeline.edit')
    .inputSchema.properties.edit.oneOf.find((item) => item.properties.kind?.const === 'speed');
  const batchSpeed = tools
    .find((tool) => tool.name === 'edit.batch')
    .inputSchema.properties.timeline.items.oneOf.find(
      (item) => item.properties.kind?.const === 'speed'
    );
  for (const speed of [timelineSpeed, batchSpeed]) {
    expect(speed.properties.rate.examples).toEqual([...REVIEW_SPEED_RATES]);
    expect(speed.properties.rate.enum).toBeUndefined();
    expect(speed.allOf).toContainEqual({
      if: { not: { required: ['ramp'] } },
      then: { properties: { rate: { enum: [...REVIEW_SPEED_RATES] } } },
    });
    expect(
      speed.properties.ramp.oneOf.map(
        (item: { properties: { mode: { const: string } } }) => item.properties.mode.const
      )
    ).toEqual(['speed', 'duration']);
  }
});

it('uses the root @modelcontextprotocol/server version without a literal', async () => {
  const rootPkg = JSON.parse(await fs.readFile('package.json', 'utf8'));
  const expectedVersion =
    rootPkg.dependencies?.['@modelcontextprotocol/server'] ??
    rootPkg.devDependencies?.['@modelcontextprotocol/server'];
  expect(expectedVersion).toMatch(/^\d+\.\d+\.\d+$/);
  expect(rootPkg.dependencies?.['@modelcontextprotocol/sdk']).toBeUndefined();
  expect(rootPkg.devDependencies?.['@modelcontextprotocol/sdk']).toBeUndefined();
  expect(rootPkg.dependencies?.['@modelcontextprotocol/client']).toBeUndefined();
  expect(rootPkg.devDependencies?.['@modelcontextprotocol/client']).toBeUndefined();
  const generatorSource = await fs.readFile('tooling/release/package/editor.mjs', 'utf8');
  expect(generatorSource).toContain("'@modelcontextprotocol/server'");
  expect(generatorSource).not.toContain('@modelcontextprotocol/sdk');
  expect(generatorSource).not.toContain('@modelcontextprotocol/client');
  expect(generatorSource).not.toContain(`'${expectedVersion}'`);
  expect(generatorSource).not.toContain(`"${expectedVersion}"`);
});

it('fails fast when ReviewSpeedRate is missing or contains invalid values', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sniptale-editor-tracks-'));
  tempDirs.push(dir);
  // The positive case covers Gallery. Each negative case needs only a valid document and its alias.
  const typesPath = path.join(dir, 'types.ts');
  await fs.writeFile(typesPath, 'export interface ReviewDocument { advancedContent: {} }');
  const cases = [
    ['missing-alias.ts', 'export const OTHER = [0.5, 2] as const;'],
    ['non-literal.ts', 'export type ReviewSpeedRate = number;'],
    ['mixed-string.ts', "export type ReviewSpeedRate = 0.5 | '2';"],
    ['non-positive.ts', 'export type ReviewSpeedRate = 0 | 2;'],
    ['negative.ts', 'export type ReviewSpeedRate = -1 | 2;'],
  ];

  for (const [name, source] of cases) {
    const speedPath = path.join(dir, name);
    await fs.writeFile(speedPath, source, 'utf8');
    expect(() => describeEditorTracks({ typesPath, speedPath })).toThrow(
      name === 'missing-alias.ts' ? 'missing-review-speed-rate' : 'invalid-review-speed-rates'
    );
  }
});
