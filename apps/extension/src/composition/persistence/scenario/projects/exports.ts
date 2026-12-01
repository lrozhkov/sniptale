import { captureScenarioProjectInTransaction } from '../../sync-capture/capture';
import { SCENARIO_CAPTURE_STORES } from '../../sync-capture/scenario-snapshot';
import {
  initDB,
  SCENARIO_EXPORTS_STORE,
  ASSET_REFS_STORE,
  ASSET_OWNERS_STORE,
  ASSET_OPERATIONS_STORE,
} from '../../infrastructure/indexed-db/core';
import {
  abortIndexedDbMutation,
  readUntilIndexedDbTransactionEnds,
} from '../../infrastructure/indexed-db/transaction';
import { runWithIndexedDbMutation } from '../../infrastructure/indexed-db/mutation';
import { parseDbEntries } from '../../infrastructure/indexed-db/read-primitives';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { parseScenarioExportEntry } from '../read-guards';
import type { ScenarioExportEntry } from '../contracts';
import { normalizeHtmlExportFilename } from '../../../../features/file-naming/rules';
import { recoverScenarioHtmlPublications, unlinkScenarioHtmlOwnership } from '../export-artifacts';
import { buildPhysicalDeleteOperation, completePhysicalDeleteOperation } from '../../assets';

/** Reloads the selected row inside its atomic mutation; resources and lifecycle remain intact. */
export async function renameScenarioHtmlExport(id: string, filename: string): Promise<void> {
  await runWithIndexedDbMutation(async (db) => {
    const tx = db.transaction([...SCENARIO_CAPTURE_STORES], 'readwrite');
    try {
      const entry = parseScenarioExportEntry(await tx.objectStore(SCENARIO_EXPORTS_STORE).get(id));
      if (!entry || entry.format !== 'html' || entry.trashState?.trashedAt !== undefined) {
        tx.abort();
        throw new Error('Scenario HTML export is unavailable.');
      }
      await tx.objectStore(SCENARIO_EXPORTS_STORE).put({
        ...entry,
        filename: normalizeHtmlExportFilename(filename, entry.filename),
      });
      await captureScenarioProjectInTransaction(tx, entry.projectId);
      await tx.done;
    } finally {
      await tx.done.catch(() => undefined);
    }
  });
}

export async function saveScenarioExport(entry: ScenarioExportEntry): Promise<void> {
  await runWithIndexedDbMutation(async (db) => {
    const tx = db.transaction([...SCENARIO_CAPTURE_STORES], 'readwrite');
    try {
      await tx.objectStore(SCENARIO_EXPORTS_STORE).put(entry);
      await captureScenarioProjectInTransaction(tx, entry.projectId);
      await tx.done;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        /* The transaction can already be closed. */
      }
      await tx.done.catch(() => undefined);
      throw error;
    }
  });
}

export async function listScenarioExports(projectId: string): Promise<ScenarioExportEntry[]> {
  const db = await initDB();
  return parseDbEntries(
    await db.getAllFromIndex(SCENARIO_EXPORTS_STORE, 'projectId', projectId),
    parseScenarioExportEntry
  );
}

/** Read one export snapshot for the parent IDs admitted by a catalogue listing. */
export async function listScenarioExportsByProject(
  projectIds: readonly string[]
): Promise<Map<string, ScenarioExportEntry[]>> {
  const byProject = new Map<string, ScenarioExportEntry[]>(projectIds.map((id) => [id, []]));
  if (!byProject.size) return byProject;

  const db = await initDB();
  const tx = db.transaction(SCENARIO_EXPORTS_STORE, 'readonly');
  const store = tx.objectStore(SCENARIO_EXPORTS_STORE);
  const firstProject = projectIds[0];
  const rows: unknown[] = await readUntilIndexedDbTransactionEnds(tx, () =>
    byProject.size === 1 && firstProject !== undefined
      ? store.index('projectId').getAll(firstProject)
      : store.getAll()
  );
  for (const row of rows) {
    if (!isRecord(row) || typeof row['projectId'] !== 'string') continue;
    const group = byProject.get(row['projectId']);
    if (!group) continue;
    const entry = parseScenarioExportEntry(row);
    if (entry) group.push(entry);
  }
  return byProject;
}

export async function deleteScenarioExport(id: string): Promise<void> {
  await recoverScenarioHtmlPublications();
  const physicalDelete = buildPhysicalDeleteOperation([]);
  await runWithIndexedDbMutation(async (db) => {
    const tx = db.transaction([...SCENARIO_CAPTURE_STORES, ASSET_OPERATIONS_STORE], 'readwrite');
    try {
      const previous = parseScenarioExportEntry(
        await tx.objectStore(SCENARIO_EXPORTS_STORE).get(id)
      );
      await unlinkScenarioHtmlOwnership(
        id,
        {
          owners: tx.objectStore(ASSET_OWNERS_STORE),
          refs: tx.objectStore(ASSET_REFS_STORE),
        },
        physicalDelete
      );
      await tx.objectStore(SCENARIO_EXPORTS_STORE).delete(id);
      if (physicalDelete.assetIds.length)
        await tx.objectStore(ASSET_OPERATIONS_STORE).put(physicalDelete);
      if (previous) await captureScenarioProjectInTransaction(tx, previous.projectId);
      await tx.done;
    } catch (error) {
      return abortIndexedDbMutation(tx, error);
    }
  });
  if (physicalDelete.assetIds.length)
    await completePhysicalDeleteOperation(physicalDelete).catch(() => undefined);
}
