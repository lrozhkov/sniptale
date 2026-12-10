import {
  getScenarioStoredProject,
  getAllScenarioStoredProjects,
  getScenarioStoredCurrentDocument,
} from '../storage';
import type { GuideProject } from '@sniptale/runtime-contracts/scenario/types/guide';
import { parseDbEntries } from '../../infrastructure/indexed-db/read-primitives';
import {
  parseScenarioCatalogueHead,
  parseScenarioProjectEntry,
  parseScenarioProjectSummary,
} from '../read-guards';
import type {
  ScenarioCatalogueSummary,
  ScenarioProjectSummary,
} from '../../../../features/scenario/contracts/types/project';
import { initDB } from '../../infrastructure/indexed-db/core';
import { SCENARIO_PROJECTS_STORE } from '../../infrastructure/indexed-db/core.stores';
import type {
  ScenarioProjectEntry,
  ScenarioProjectSnapshot,
  ScenarioEditingHistory,
} from '../contracts';
import {
  commitScenarioAggregateMutation,
  recoverScenarioAssetPublications,
} from '../aggregate-mutations';
import { deleteScenarioAggregate } from '../aggregate-cleanup';

export interface SaveScenarioProjectOptions {
  /** Compatibility predicate for callers outside the versioned editor session. */
  baseUpdatedAt?: number | null;
  /** Captured owner revision; null admits only a new root. */
  expectedRevision?: number | null;
  storageClass?: import('../../library-lifecycle/contracts').LibraryStorageClass;
  /** A captured page action may coalesce only under the accompanying exact owner revision. */
  historyActionId?: string;
  /** Exact editing branches published atomically under expectedRevision. */
  editingHistory?: ScenarioEditingHistory;
}

/** Returns the aggregate owner ACK, including an optional transient checkpoint receipt. */
export async function saveScenarioProject(
  project: GuideProject,
  options: SaveScenarioProjectOptions = {}
): Promise<ScenarioProjectSnapshot> {
  const result = await commitScenarioAggregateMutation(project, {
    ...(options.baseUpdatedAt === undefined ? {} : { expectedUpdatedAt: options.baseUpdatedAt }),
    ...(options.expectedRevision === undefined
      ? {}
      : { expectedRevision: options.expectedRevision }),
    ...(options.storageClass === undefined ? {} : { storageClass: options.storageClass }),
    ...(options.historyActionId === undefined ? {} : { historyActionId: options.historyActionId }),
    ...(options.editingHistory === undefined ? {} : { editingHistory: options.editingHistory }),
  });
  return result;
}

export async function getScenarioProject(id: string): Promise<GuideProject | undefined> {
  await recoverScenarioAssetPublications();
  const db = await initDB();
  const raw: unknown = await getScenarioStoredProject(db, id);
  if (raw === undefined) return undefined;
  const entry = parseScenarioProjectEntry(raw);
  if (!entry) throw new Error('Scenario project content is unavailable.');
  return entry.project;
}

export async function getScenarioProjectEntry(
  id: string
): Promise<ScenarioProjectEntry | undefined> {
  await recoverScenarioAssetPublications();
  return readCommittedScenarioProjectEntry(id);
}

/** Reads the committed document and revision without starting publication recovery. */
export async function readCommittedScenarioProjectEntry(
  id: string
): Promise<ScenarioProjectEntry | undefined> {
  const db = await initDB();
  return parseScenarioProjectEntry(await getScenarioStoredProject(db, id)) ?? undefined;
}

/** Reads the current saved document for presentation without starting recovery. */
export async function readCommittedScenarioCurrentDocument(
  id: string
): Promise<Pick<ScenarioProjectEntry, 'project' | 'lifecycle' | 'workspaceRevision'> | undefined> {
  const db = await initDB();
  return parseScenarioProjectEntry(await getScenarioStoredCurrentDocument(db, id)) ?? undefined;
}

/** Lists the committed Scenario heads for the Gallery catalogue. */
export async function listCommittedScenarioCatalogue(): Promise<ScenarioCatalogueSummary[]> {
  const db = await initDB();
  return parseDbEntries(await db.getAll(SCENARIO_PROJECTS_STORE), parseScenarioCatalogueHead)
    .filter((project) => project.purpose !== 'step-template')
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export interface ScenarioTrashHead {
  id: string;
  updatedAt: number;
  lifecycle?: ScenarioProjectEntry['lifecycle'];
  workspaceRevision: number;
}

/** Lists committed Scenario head metadata eligible for Trash expiration checks. */
export async function listCommittedScenarioTrashHeads(): Promise<ScenarioTrashHead[]> {
  const db = await initDB();
  return parseDbEntries(await db.getAll(SCENARIO_PROJECTS_STORE), parseScenarioCatalogueHead)
    .filter(
      (head): head is ScenarioCatalogueSummary & { workspaceRevision: number } =>
        head.availability === 'pending' && head.workspaceRevision !== undefined
    )
    .sort((left, right) => right.updatedAt - left.updatedAt)
    .map(({ id, updatedAt, lifecycle, workspaceRevision }) => ({
      id,
      updatedAt,
      workspaceRevision,
      ...(lifecycle ? { lifecycle } : {}),
    }));
}

export interface ScenarioProjectListOptions {
  /** Committed catalogue reads leave journal replay to the existing recovery owners. */
  recoverPublications?: boolean;
}

export async function listScenarioProjects(
  options: ScenarioProjectListOptions = {}
): Promise<ScenarioProjectSummary[]> {
  if (options.recoverPublications !== false) await recoverScenarioAssetPublications();
  const db = await initDB();
  return parseDbEntries(await getAllScenarioStoredProjects(db), parseScenarioProjectSummary).sort(
    (a, b) => b.updatedAt - a.updatedAt
  );
}

export async function listScenarioProjectEntries(): Promise<ScenarioProjectEntry[]> {
  await recoverScenarioAssetPublications();
  const db = await initDB();
  return parseDbEntries(await getAllScenarioStoredProjects(db), parseScenarioProjectEntry).sort(
    (left, right) => right.updatedAt - left.updatedAt
  );
}

export function deleteScenarioProject(id: string): Promise<string[]> {
  return deleteScenarioAggregate(id);
}
