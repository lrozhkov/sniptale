import { readScenarioViewingSnapshot } from '../../../composition/persistence/scenario/projects/viewing';
import { openScenarioEditorPage } from '../../../platform/navigation/extension-pages/index';

/** Opens a local Scenario only after checking its active committed revision. */
export async function openGalleryScenarioRevision(
  projectId: string,
  expectedRevision: number | undefined
): Promise<boolean> {
  const snapshot = await readScenarioViewingSnapshot(projectId);
  if (!snapshot || (expectedRevision !== undefined && snapshot.revision !== expectedRevision))
    return false;

  await openScenarioEditorPage(projectId);
  return true;
}
