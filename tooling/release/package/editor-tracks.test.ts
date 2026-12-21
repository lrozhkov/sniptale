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

it('extracts canonical ReviewSpeedRate values for edits.rate without narrowing sequence clip rates', () => {
  const types = describeEditorTracks();
  const [editRate] = describeFields(types, 'edits.rate');
  expect(editRate.values).toEqual([...REVIEW_SPEED_RATES]);

  const [clipRate] = describeFields(types, 'sequence.tracks.clips.rate');
  expect(clipRate).toEqual({
    type: 'number',
    values: undefined,
    additional: undefined,
    fields: undefined,
  });

  const [soundRate] = describeFields(types, 'sequence.sounds.rate');
  expect(soundRate).toEqual({
    type: 'number',
    values: undefined,
    additional: undefined,
    fields: undefined,
  });

  const [editStart] = describeFields(types, 'edits.start');
  expect(editStart).toEqual({
    type: 'number',
    values: undefined,
    additional: undefined,
    fields: undefined,
  });

  const tools = describeRates(editingToolSchemas(), types);
  const timelineSpeed = tools
    .find((tool) => tool.name === 'timeline.edit')
    .inputSchema.properties.edit.oneOf.find((item) => item.properties.kind?.const === 'speed');
  const batchSpeed = tools
    .find((tool) => tool.name === 'edit.batch')
    .inputSchema.properties.timeline.items.oneOf.find(
      (item) => item.properties.kind?.const === 'speed'
    );
  expect(timelineSpeed.properties.rate.enum).toEqual([...REVIEW_SPEED_RATES]);
  expect(batchSpeed.properties.rate.enum).toEqual([...REVIEW_SPEED_RATES]);
});

it('fails fast when ReviewSpeedRate is missing or contains invalid values', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sniptale-editor-tracks-'));
  tempDirs.push(dir);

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
    expect(() => describeEditorTracks({ speedPath })).toThrow();
  }
});
