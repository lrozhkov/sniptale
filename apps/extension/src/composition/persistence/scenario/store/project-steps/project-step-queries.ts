import { getScenarioProject, readCommittedScenarioCurrentDocument } from '../../projects';
import type {
  ScenarioRecentStep,
  ScenarioPreviewStep,
} from '../../../../../features/scenario/contracts/types/project';
import { getScenarioAssetBlob, readCommittedScenarioAssetBlob } from '../project-records/assets';
import {
  buildRecentScenarioSteps,
  buildGuidePreviewSteps,
} from '../../../../../features/scenario/project/step-projections';

/** Lists recent capture steps with preview data. */
export async function listRecentScenarioSteps(
  projectId: string,
  limit = 7
): Promise<ScenarioRecentStep[]> {
  const project = await getScenarioProject(projectId);
  if (!project) {
    return [];
  }

  return buildRecentScenarioSteps({
    getAssetBlob: getScenarioAssetBlob,
    limit,
    project,
  });
}

/** Read session previews without starting journal replay. */
export async function readCommittedScenarioRecentSteps(
  projectId: string,
  limit = 7
): Promise<ScenarioRecentStep[]> {
  const entry = await readCommittedScenarioCurrentDocument(projectId);
  if (!entry) return [];
  return buildRecentScenarioSteps({
    getAssetBlob: readCommittedScenarioAssetBlob,
    limit,
    project: entry.project,
  });
}

/** Reads the saved preview steps. An unavailable revision has no preview. */
export async function readCommittedScenarioPreviewSteps(
  projectId: string,
  expectedRevision: number | undefined
): Promise<ScenarioPreviewStep[] | null> {
  const entry = await readCommittedScenarioCurrentDocument(projectId);
  if (!entry || (expectedRevision !== undefined && entry.workspaceRevision !== expectedRevision)) {
    return null;
  }

  return buildGuidePreviewSteps({ project: entry.project });
}
