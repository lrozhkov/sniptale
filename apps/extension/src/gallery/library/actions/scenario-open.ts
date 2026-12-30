import { readScenarioViewingSnapshot } from '../../../composition/persistence/scenario/projects/viewing';
import { openLibraryTab, type LaunchLibraryPage } from './library-page';

/** Opens a local Scenario only after checking its active committed revision. */
export async function openGalleryScenarioRevision(
  projectId: string,
  expectedRevision: number | undefined,
  launch: LaunchLibraryPage = openLibraryTab
): Promise<boolean> {
  const snapshot = await readScenarioViewingSnapshot(projectId);
  if (!snapshot || (expectedRevision !== undefined && snapshot.revision !== expectedRevision))
    return false;

  await launch({ kind: 'scenario', projectId });
  return true;
}
