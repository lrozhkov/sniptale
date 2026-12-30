import type { ImageWorkspaceEntry, StoredImageWorkspaceEntry } from './contracts';
import { recoverImageWorkspacePublications } from '../image-aggregates/mutations';
import {
  hydrateImageWorkspaces,
  type ImageWorkspaceReadOptions,
  readImageWorkspace,
  readStoredImageWorkspace,
  readStoredImageWorkspaces,
} from './read';

export type { ImageWorkspaceEntry, StoredImageWorkspaceEntry } from './contracts';
export { readImageOriginalSource } from './read';

export async function recoverAndGetImageWorkspace(
  aggregateId: string,
  options?: ImageWorkspaceReadOptions
): Promise<ImageWorkspaceEntry | undefined> {
  await recoverImageWorkspacePublications();
  return readImageWorkspace(aggregateId, options);
}

export async function recoverAndGetStoredImageWorkspace(
  aggregateId: string,
  options?: ImageWorkspaceReadOptions
): Promise<StoredImageWorkspaceEntry | undefined> {
  await recoverImageWorkspacePublications();
  return readStoredImageWorkspace(aggregateId, options);
}

export async function recoverAndListStoredImageWorkspaces(): Promise<StoredImageWorkspaceEntry[]> {
  await recoverImageWorkspacePublications();
  return readStoredImageWorkspaces();
}

/** Enumerates persisted workspaces without running publication recovery. */
export async function listStoredImageWorkspaces(): Promise<StoredImageWorkspaceEntry[]> {
  return readStoredImageWorkspaces();
}

export async function recoverAndListImageWorkspaces(): Promise<ImageWorkspaceEntry[]> {
  return hydrateImageWorkspaces(await recoverAndListStoredImageWorkspaces());
}
