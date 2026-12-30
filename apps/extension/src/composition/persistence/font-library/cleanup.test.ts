import {
  createVectorLibraryTestHarness,
  vectorTestState as state,
} from '../vector-elements/test-support';
import { openDB } from 'idb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createGuideProject } from '../../../features/scenario/project/factories';
import { TOOL_TEMPLATE_KEY_PREFIX } from '../annotation-text-templates/storage';
import * as opfs from '../assets/opfs-store';
import { completePhysicalDeleteOperation } from '../assets/operations';
import { acquireAssetResourceSession, runWithAssetResourceRead } from '../assets/resource-sessions';
import { runWithPersistenceMutationPermit } from '../infrastructure/mutation-barrier';
import * as core from '../infrastructure/indexed-db/core';
import { createScenarioProjectEntry } from '../scenario/projects/entry';
import { cleanupRetiredFonts } from './cleanup';
import { fontPublicationAdapter } from './publication';
import * as retention from './retention';
import {
  beginFontPreference,
  beginFontPublication,
  fontFavorites,
  readFontAsset,
  storedFont,
  storedFonts,
  updateFont,
} from './store';
import type { FontMetadata } from '../../../features/fonts/types';
import type { FontRecord } from './contracts';

let harness: Awaited<ReturnType<typeof createVectorLibraryTestHarness>>;
let templates: Record<string, unknown>;
beforeEach(async () => {
  harness = await createVectorLibraryTestHarness(openDB);
  vi.spyOn(core, 'capturePreparedDatabase').mockReturnValue(harness.db);
  templates = {};
  vi.stubGlobal('chrome', {
    runtime: {},
    storage: {
      local: { get: (_keys: string[], callback: (result: unknown) => void) => callback(templates) },
    },
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  harness.close();
});

const metadata: FontMetadata = {
  family: 'Example',
  fullName: 'Example regular',
  style: 'Regular',
  minWeight: 400,
  maxWeight: 400,
  italic: false,
  format: 'ttf',
  embedding: true,
  notice: 'Notice',
};
const bytes = new Uint8Array([5, 6, 7, 8]).buffer;

async function retire() {
  await beginFontPublication().publish(bytes, metadata);
  const [record] = await storedFonts();
  await beginFontPreference()(`star:${record!.key}`, true);
  await updateFont(record!.key, record!.incarnation, { retired: true });
  return record!;
}

function beforeDeletion(action: () => Promise<void>) {
  const prepare = retention.prepareFontRetention;
  vi.spyOn(retention, 'prepareFontRetention').mockImplementationOnce(async (db) => {
    const collect = await prepare(db);
    await action();
    return collect;
  });
}

async function journal(record: FontRecord) {
  const ref = await harness.db.get('asset_refs', record.assetId);
  return {
    journalId: 'original',
    domain: fontPublicationAdapter.domain,
    assetRefs: [ref],
    payload: record,
    createdAt: 1,
  };
}

it('retains active files and releases the last retired file', async () => {
  const retired = await retire();
  await beginFontPublication().publish(new Uint8Array([1]).buffer, metadata);
  const [active] = await storedFonts();
  await beginFontPreference()('star:face-golos', true);
  await cleanupRetiredFonts();
  await cleanupRetiredFonts();
  expect(await storedFont(retired.key)).toBeNull();
  expect(await fontFavorites()).toEqual(['face-golos']);
  await expect(beginFontPreference()(`star:${retired.key}`, true)).rejects.toThrow();
  expect([...state.bytes.keys()]).toEqual([active!.assetId]);
  expect(await harness.db.get('asset_refs', retired.assetId)).toBeUndefined();
  expect(await harness.db.count('asset_owners')).toBe(1);
  expect(await harness.db.count('asset_operations')).toBe(0);
  expect((await readFontAsset(active!.key)).row).toMatchObject(active!);
});

it('concurrent save or template creation cancels cleanup', async () => {
  const { key } = await retire();
  beforeDeletion(async () => {
    const project = createGuideProject('Copy', 'copy', 1);
    project.style.font = key;
    await harness.db.put(
      'scenario_projects',
      createScenarioProjectEntry({ existing: undefined, project, updatedAt: 2 })
    );
  });
  await cleanupRetiredFonts();
  expect((await readFontAsset(key)).bytes).toEqual(bytes);
  await harness.db.clear('scenario_projects');
  beforeDeletion(async () => {
    templates[TOOL_TEMPLATE_KEY_PREFIX + 'text'] = {
      version: 1,
      deletionRevision: null,
      records: [
        {
          id: crypto.randomUUID(),
          revision: crypto.randomUUID(),
          name: 'Template',
          template: { version: 1, tool: 'text', groups: { font: { family: key } } },
        },
      ],
    };
  });
  await cleanupRetiredFonts();
  expect((await readFontAsset(key)).bytes).toEqual(bytes);
  templates = {};
  await cleanupRetiredFonts();
  expect(state.bytes.size).toBe(0);
});

it('retains the last reference in a custom shape until the definition is deleted', async () => {
  const { key } = await retire();
  const definition = {
    id: 'custom',
    label: 'Imported',
    geometry: {
      type: 'path',
      viewBox: { minX: 0, minY: 0, width: 10, height: 10 },
      paths: [
        {
          commands: [
            ['M', 0, 0],
            ['L', 10, 10],
          ],
        },
      ],
    },
    richShapeDefaults: { text: { content: 'Label', fontFamily: key } },
  };
  for (const enabled of [true, false]) {
    beforeDeletion(async () => {
      await harness.db.put('editor_custom_shapes', { ...definition, enabled });
    });
    await cleanupRetiredFonts();
    expect((await readFontAsset(key)).bytes).toEqual(bytes);
  }
  await harness.db.delete('editor_custom_shapes', definition.id);
  await cleanupRetiredFonts();
  expect(state.bytes.size).toBe(0);
});

it('yields to a sync writer before its resource read and retries after release', async () => {
  const { key } = await retire();
  await runWithPersistenceMutationPermit(async () => {
    await cleanupRetiredFonts();
    const asset = await runWithAssetResourceRead(() =>
      runWithPersistenceMutationPermit(() => readFontAsset(key))
    );
    expect(asset.bytes).toEqual(bytes);
  });
  await cleanupRetiredFonts();
  expect(state.bytes.size).toBe(0);
});

it('late cleanup cannot undo restore or reimport', async () => {
  const { key } = await retire();
  beforeDeletion(async () => {
    expect(await beginFontPublication().publish(bytes, metadata)).toBe('restored');
    const restored = await storedFont(key);
    await updateFont(key, restored!.incarnation, { retired: true });
  });
  await cleanupRetiredFonts();
  expect((await readFontAsset(key)).bytes).toEqual(bytes);
  await cleanupRetiredFonts();
  expect(state.bytes.size).toBe(0);
});

it('defers for opening readers, unreplayed publications and other resource owners', async () => {
  const reader = await acquireAssetResourceSession();
  const record = await retire();
  const prepare = vi.spyOn(retention, 'prepareFontRetention');
  await cleanupRetiredFonts();
  expect(prepare).not.toHaveBeenCalled();
  await reader.release();
  state.journals.set('original', await journal(record));
  await cleanupRetiredFonts();
  expect((await readFontAsset(record.key)).bytes).toEqual(bytes);
  state.journals.clear();
  await harness.db.put('asset_owners', {
    ownerKind: 'image-workspace',
    ownerId: 'another',
    role: 'body',
    assetId: record.assetId,
  });
  await cleanupRetiredFonts();
  expect((await readFontAsset(record.key)).bytes).toEqual(bytes);
  await harness.db.delete('asset_owners', ['image-workspace', 'another', 'body']);
  await cleanupRetiredFonts();
  expect(state.bytes.size).toBe(0);
});

it('retries after malformed history, cancellation and database replacement', async () => {
  const { key } = await retire();
  await harness.db.put('scenario_project_history', { id: 'unowned' });
  await expect(cleanupRetiredFonts()).rejects.toThrow();
  await harness.db.clear('scenario_project_history');
  const controller = new AbortController();
  beforeDeletion(async () => controller.abort());
  await expect(cleanupRetiredFonts(controller.signal)).rejects.toThrow();
  beforeDeletion(async () => {
    vi.mocked(core.capturePreparedDatabase).mockReturnValueOnce(null);
  });
  await cleanupRetiredFonts();
  expect((await readFontAsset(key)).bytes).toEqual(bytes);
  await cleanupRetiredFonts();
  expect(state.bytes.size).toBe(0);
});

it('refuses a prepared retirement after the caller releases its mutation permit', async () => {
  const record = await retire();
  const collect = await retention.prepareFontRetention(harness.db);
  const expired = await runWithPersistenceMutationPermit((permit) => permit);
  const row = await storedFont(record.key);
  await expect(collect([row!], expired)).rejects.toThrow('Inactive font cleanup permit.');
  expect((await readFontAsset(record.key)).bytes).toEqual(bytes);
  expect(await harness.db.count('asset_operations')).toBe(0);
});

it('rolls back the face, favorite, binding and bytes if the delete intent fails', async () => {
  const record = await retire();
  const fail = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementationOnce(function (
    this: IDBObjectStore
  ) {
    expect(this.name).toBe('asset_operations');
    throw new Error('Intent refused');
  });
  await expect(cleanupRetiredFonts()).rejects.toThrow('Intent refused');
  fail.mockRestore();
  expect(await fontFavorites()).toEqual([record.key]);
  expect((await readFontAsset(record.key)).bytes).toEqual(bytes);
  expect(await harness.db.count('asset_operations')).toBe(0);
  await cleanupRetiredFonts();
  expect(state.bytes.size).toBe(0);
});

it('stale journal cannot recreate a collected face or delete its replacement', async () => {
  const oldCommand = beginFontPublication();
  const record = await retire();
  const original = await journal(record);
  const lateRestore = beginFontPublication();
  vi.spyOn(opfs, 'deleteAssetObject').mockRejectedValueOnce(new Error('Interrupted'));
  await expect(cleanupRetiredFonts()).rejects.toThrow();
  expect(state.bytes.has(record.assetId)).toBe(true);
  expect(await storedFont(record.key)).toBeNull();
  await expect(fontPublicationAdapter.publish(original)).rejects.toThrow();
  await expect(oldCommand.publish(bytes, metadata)).rejects.toThrow();
  await expect(lateRestore.publish(bytes, metadata)).rejects.toThrow();
  expect(await beginFontPublication().publish(bytes, metadata)).toBe('added');
  const next = await storedFont(record.key);
  expect(next?.license).toBe('');
  expect(next?.assetId).not.toBe(record.assetId);
  const [pending] = await harness.db.getAll('asset_operations');
  await completePhysicalDeleteOperation(pending);
  expect(state.bytes.has(record.assetId)).toBe(false);
  expect((await readFontAsset(record.key)).bytes).toEqual(bytes);
  expect(await harness.db.count('asset_operations')).toBe(0);
});
