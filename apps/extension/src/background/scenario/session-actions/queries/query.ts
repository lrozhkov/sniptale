import type {
  ScenarioGetRestoreSnapshotMessage,
  ScenarioGetSessionMessage,
  ScenarioListProjectsMessage,
} from '../../../../contracts/messaging/contracts/types';
import type { ScenarioRouteContext } from '../../router/action-helpers';
import { buildScenarioPayloadResponse } from '../../router/action-helpers';
import { listWritableScenarioProjects } from '../../router/helpers';
import type { ScenarioProjectPickerData } from '../../../../contracts/messaging/scenario/types';
import { indexFolders } from '../../../../features/media-hub/folders/model';
import {
  readLibraryFolders,
  readFolderMode,
  saveFolderMode,
} from '../../../../composition/persistence/library-folders/commands';

type ScenarioSessionQueryMessage =
  | ScenarioGetSessionMessage
  | ScenarioGetRestoreSnapshotMessage
  | ScenarioListProjectsMessage;

export async function handleScenarioSessionQuery(
  args: ScenarioRouteContext & { message: ScenarioSessionQueryMessage }
) {
  if (args.message.type === 'SCENARIO_LIST_PROJECTS')
    return { success: true, projectPicker: await recordingTargets(args.message.folderMode) };
  return buildScenarioPayloadResponse(args);
}

/** Limit the page projection to the projects it can record into and the paths it can visit. */
async function recordingTargets(mode?: boolean): Promise<ScenarioProjectPickerData> {
  const surface = 'scenario-recorder';
  const writable = await listWritableScenarioProjects();
  try {
    if (mode !== undefined) await saveFolderMode(surface, mode);
    const [snapshot, enabled] = await Promise.all([readLibraryFolders(), readFolderMode(surface)]);
    const index = indexFolders(snapshot);
    const visible = new Set<string>();
    const projects = writable.map(({ id, name }) => {
      const folderId = index.location({ kind: 'scenario-project', id });
      let next = folderId;
      while (next && !visible.has(next)) {
        visible.add(next);
        next = index.byId.get(next)?.parentId ?? null;
      }
      return { id, name, folderId };
    });
    const folders = snapshot.folders.flatMap(({ id, name, parentId, tree }) =>
      tree === 'projects' && visible.has(id) ? [{ id, name, parentId }] : []
    );
    return { enabled, projects, folders, incomplete: snapshot.incomplete };
  } catch {
    return {
      enabled: false,
      incomplete: true,
      folders: [],
      projects: writable.map(({ id, name }) => ({ id, name, folderId: null })),
    };
  }
}
