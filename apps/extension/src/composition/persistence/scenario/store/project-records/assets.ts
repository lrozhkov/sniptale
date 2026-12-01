import { getScenarioAsset, readCommittedScenarioAsset } from '../../projects';
import type { HydratedScenarioAssetEntry } from '../../contracts';
import type { ScenarioAssetEntry } from '@sniptale/runtime-contracts/scenario/types/session';
import { mapScenarioAssetEntry } from './helpers';

/** Resolves the stored blob for a scenario-local asset. */
export async function getScenarioAssetBlob(assetId: string): Promise<Blob | undefined> {
  return toScenarioAssetBlob(await getScenarioAsset(assetId));
}

/** Resolves committed bytes without starting publication recovery. */
export async function readCommittedScenarioAssetBlob(assetId: string): Promise<Blob | undefined> {
  return toScenarioAssetBlob(await readCommittedScenarioAsset(assetId));
}

function toScenarioAssetBlob(entry: HydratedScenarioAssetEntry | undefined): Blob | undefined {
  if (!entry) return undefined;
  return entry.file.type ? entry.file : entry.file.slice(0, entry.file.size, entry.mimeType);
}

/** Resolves metadata for a scenario-local asset. */
export async function getScenarioAssetEntry(
  assetId: string
): Promise<ScenarioAssetEntry | undefined> {
  const entry = await getScenarioAsset(assetId);
  return entry ? mapScenarioAssetEntry(entry) : undefined;
}
