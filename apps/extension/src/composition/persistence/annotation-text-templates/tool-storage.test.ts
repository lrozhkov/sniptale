import { beforeEach, expect, it, vi } from 'vitest';
import { listBuiltInAudioPresets } from '../../../features/video/audio/effects/presets';
import { reviewBuiltinTextTemplates } from '../../../features/video/review/annotation-effects/text-templates';
import { asAudioPreset, audioSnapshot } from '../../../features/video/review/templates/audio';
import type {
  TemplateSnapshot,
  TemplateTool,
} from '../../../features/video/review/templates/contract';
import { parseTemplateSnapshot } from '../../../features/video/review/templates/registry';
import { asTextTemplate, textSnapshot } from '../../../features/video/review/templates/text';
import { createBrowserAudioPresetCatalogOwner } from '../audio-presets';
import { AUDIO_PRESET_STORAGE_KEY, restoreAudioPresetCatalog } from '../audio-presets/catalog';
import {
  isActivePersistenceMutationPermit,
  runWithPersistentDataErasureBarrier,
} from '../infrastructure/mutation-barrier';
import {
  ANNOTATION_TEXT_TEMPLATES_KEY,
  createBrowserReviewTextTemplateStorage,
  TOOL_TEMPLATE_KEY_PREFIX,
} from './storage';
import { createBrowserToolTemplateStorage } from './tool-storage';

const local = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock('../infrastructure/browser-storage', () => ({ browserStorage: { local } }));

const backdrop: TemplateSnapshot = {
  tool: 'background',
  version: 1,
  groups: { sourceFilters: null },
};
const bypass: TemplateSnapshot = { tool: 'audio', version: 1, groups: { bypass: false } };
let values: Record<string, unknown>;

beforeEach(() => {
  values = {};
  local.get.mockReset().mockImplementation(async () => structuredClone(values));
  local.set
    .mockReset()
    .mockImplementation(async (items: Record<string, unknown>, permit: unknown) => {
      expect(isActivePersistenceMutationPermit(permit)).toBe(true);
      Object.assign(values, structuredClone(items));
    });
});

function open(tool: TemplateTool = 'background') {
  return createBrowserToolTemplateStorage(tool, {
    parseTemplateSnapshot,
    asTextTemplate,
    textSnapshot,
    asAudioPreset,
    audioSnapshot,
  }).load();
}

function create(snapshot: TemplateSnapshot = backdrop, name = 'Shared') {
  return { type: 'create' as const, id: crypto.randomUUID(), name, snapshot };
}

function pauseWrite() {
  const started = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  local.set.mockImplementationOnce(async (items: Record<string, unknown>, permit: unknown) => {
    started.resolve();
    await gate.promise;
    expect(isActivePersistenceMutationPermit(permit)).toBe(true);
    Object.assign(values, structuredClone(items));
  });
  return { started: started.promise, release: gate.resolve };
}

it('parallel writers keep both templates', async () => {
  const first = await open();
  const second = await open();
  expect(local.set).not.toHaveBeenCalled();
  const gate = pauseWrite();
  const pending = first.submit(create());
  await gate.started;
  const queued = second.submit(create());
  expect((await open()).records).toEqual([]);
  gate.release();
  await expect(Promise.all([pending, queued])).resolves.toEqual(['saved', 'saved']);
  const reopened = await open();
  expect(reopened.records.map(({ name }) => name)).toEqual(['Shared', 'Shared']);
  expect(new Set(reopened.records.map(({ id }) => id)).size).toBe(2);
  expect(reopened.records.map(({ snapshot }) => snapshot)).toEqual([backdrop, backdrop]);
});

it('delayed writes after deletion or restore', async () => {
  const original = await open();
  const command = create();
  await original.submit(command);
  const loaded = await open();
  const previous = loaded.records[0]!;
  const gate = pauseWrite();
  const pending = loaded.submit({ type: 'delete', previous });
  await gate.started;
  const replay = original.submit(command);
  const update = loaded.submit({ type: 'update', previous, name: 'Late', snapshot: backdrop });
  gate.release();
  await expect(Promise.all([pending, replay, update])).resolves.toEqual([
    'saved',
    'conflict',
    'conflict',
  ]);
  expect((await open()).records).toEqual([]);

  const preset = listBuiltInAudioPresets()[0]!.preset;
  await (await open('audio')).submit(create(audioSnapshot(preset)));
  const old = await open('audio');
  const current = await createBrowserAudioPresetCatalogOwner().read();
  const restored = restoreAudioPresetCatalog(current, { preferences: current.preferences });
  values[AUDIO_PRESET_STORAGE_KEY] = restored;
  await expect(old.submit({ type: 'delete', previous: old.records[0]! })).resolves.toBe('conflict');
  expect(values[AUDIO_PRESET_STORAGE_KEY]).toEqual(restored);
});

it('recreated identity rejects stale revisions', async () => {
  const command = create();
  await (await open()).submit(command);
  const basis = await open();
  const previous = basis.records[0]!;
  await basis.submit({ type: 'delete', previous });
  expect(await (await open()).submit(command)).toBe('saved');
  const recreated = (await open()).records[0]!;
  expect(recreated.id).toBe(previous.id);
  expect(recreated.revision).not.toBe(previous.revision);
  await expect(basis.submit({ type: 'delete', previous })).resolves.toBe('conflict');
  await expect(
    basis.submit({ type: 'update', previous, name: 'Old', snapshot: backdrop })
  ).resolves.toBe('conflict');
  expect((await open()).records).toEqual([recreated]);
});

it('retry after failure or refusal', async () => {
  const basis = await open('audio');
  const command = create(bypass);
  local.set.mockRejectedValueOnce(new Error('quota'));
  await expect(basis.submit(command)).rejects.toThrow('quota');
  expect((await open('audio')).records).toEqual([]);
  expect(await basis.submit(command)).toBe('saved');
  expect(await basis.submit(command)).toBe('saved');
  expect(local.set).toHaveBeenCalledTimes(2);
  const current = await open('audio');
  const previous = current.records[0]!;
  await expect(
    current.submit({ type: 'update', previous, name: ' ', snapshot: bypass })
  ).resolves.toBe('failed');
  expect((await open('audio')).records).toEqual([previous]);
  await expect(
    current.submit({ type: 'update', previous, name: 'Changed', snapshot: bypass })
  ).resolves.toBe('saved');
  expect((await open('audio')).records).toMatchObject([{ name: 'Changed', snapshot: bypass }]);
  expect(values[AUDIO_PRESET_STORAGE_KEY]).toBeUndefined();
  expect(await current.submit(create(bypass, 'A'.repeat(120)))).toBe('saved');
  expect(await current.submit(create(bypass, 'A'.repeat(121)))).toBe('failed');
});

it('refuses writes to all three profile stores during factory reset', async () => {
  const background = await open();
  const text = await open('text');
  const audio = await open('audio');
  const speech = audioSnapshot(listBuiltInAudioPresets()[0]!.preset);
  const started = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  const reset = runWithPersistentDataErasureBarrier(async () => {
    started.resolve();
    await gate.promise;
  });
  await started.promise;
  const attempts = [
    background.submit(create()),
    text.submit(create(textSnapshot(reviewBuiltinTextTemplates.marker))),
    audio.submit(create(speech)),
  ];
  const refusals = Promise.all(
    attempts.map((attempt) => expect(attempt).rejects.toThrow('erasure'))
  );
  gate.resolve();
  await Promise.all([reset, refusals]);
  expect(local.set).not.toHaveBeenCalled();
});

it('refuses unknown snapshots and preserves unreadable data while other sources remain usable', async () => {
  const initial = await open();
  for (const snapshot of [
    bypass,
    { ...backdrop, groups: {} },
    { ...backdrop, groups: { sourceFilters: null, clipId: 'private' } },
  ])
    expect(await initial.submit(create(snapshot))).toBe('failed');
  const key = TOOL_TEMPLATE_KEY_PREFIX + 'background';
  const corrupt = {
    version: 1,
    records: [
      { id: crypto.randomUUID(), revision: crypto.randomUUID(), name: 'Unknown', template: bypass },
    ],
    deletionRevision: null,
  };
  values[key] = corrupt;
  await expect(initial.submit(create())).rejects.toThrow('catalog is unavailable');
  const unsupported = await open();
  expect(unsupported.status).toBe('unavailable');
  expect(await unsupported.submit(create())).toBe('failed');
  expect(values[key]).toEqual(corrupt);
  expect(local.set).not.toHaveBeenCalled();
  const partialAudio = await open('audio');
  expect(partialAudio.status).toBe('ready');
  expect(await partialAudio.submit(create(bypass))).toBe('saved');
  values[AUDIO_PRESET_STORAGE_KEY] = { version: 9 };
  const stillAvailable = await open('audio');
  expect(stillAvailable.status).toBe('unavailable');
  expect(stillAvailable.records).toMatchObject([{ snapshot: bypass }]);
  expect(await stillAvailable.submit(create(bypass))).toBe('saved');
  expect(values[AUDIO_PRESET_STORAGE_KEY]).toEqual({ version: 9 });
});

it('uses the original text records without migrating them or expanding sparse selections', async () => {
  const legacy = createBrowserReviewTextTemplateStorage();
  const template = reviewBuiltinTextTemplates.marker;
  const command = create(textSnapshot(template));
  expect(await (await open('text')).submit(command)).toBe('saved');
  expect((await legacy.load()).records).toMatchObject([{ id: command.id, template }]);
  const catalog = await open('text');
  const previous = catalog.records[0]!;
  const [first] = Object.entries(previous.snapshot.groups);
  const partial = { ...previous.snapshot, groups: Object.fromEntries([first!]) };
  expect(await catalog.submit(create(partial))).toBe('saved');
  await expect(
    catalog.submit({ type: 'update', previous, name: 'Narrow', snapshot: partial })
  ).resolves.toBe('conflict');
  const updated = textSnapshot(reviewBuiltinTextTemplates.clean);
  await expect(
    catalog.submit({ type: 'update', previous, name: 'Edit', snapshot: updated })
  ).resolves.toBe('saved');
  const next = await open('text');
  expect(next.records.map(({ snapshot }) => snapshot)).toEqual([updated, partial]);
  expect((await legacy.load()).records).toMatchObject([{ id: previous.id, name: 'Edit' }]);
  expect(await next.submit({ type: 'delete', previous: next.records[0]! })).toBe('saved');
  expect((await legacy.load()).records).toEqual([]);
  expect((await open('text')).records).toEqual([next.records[1]]);
  expect(Object.keys(values).sort()).toEqual([
    ANNOTATION_TEXT_TEMPLATES_KEY,
    TOOL_TEMPLATE_KEY_PREFIX + 'text',
  ]);
});
