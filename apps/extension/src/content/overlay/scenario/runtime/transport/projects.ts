import { getContentRuntimeServices } from '../../../../application/runtime-services/services';
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import { scenarioPickerSnapshot } from '../../../../../contracts/messaging/scenario/validators/session';

export async function listScenarioRecordingTargets(folderMode?: boolean) {
  const response = await getContentRuntimeServices().messaging.sendRuntimeMessage({
    type: MessageType.SCENARIO_LIST_PROJECTS,
    ...(folderMode !== undefined && { folderMode }),
  });
  if (!response.success || !response.projectPicker) throw Error('Project picker unavailable');
  const { projects, enabled } = response.projectPicker;
  return { projects, enabled, snapshot: scenarioPickerSnapshot(response.projectPicker) };
}

export function setScenarioActiveProject(args: {
  projectId: string | null;
  rememberProjectSelection: boolean;
}) {
  return getContentRuntimeServices().messaging.sendRuntimeMessage({
    type: MessageType.SCENARIO_SET_ACTIVE_PROJECT,
    projectId: args.projectId,
    rememberProjectSelection: args.rememberProjectSelection,
  });
}

export function createScenarioProject(args: { name: string; rememberProjectSelection: boolean }) {
  return getContentRuntimeServices().messaging.sendRuntimeMessage({
    type: MessageType.SCENARIO_CREATE_PROJECT,
    name: args.name,
    rememberProjectSelection: args.rememberProjectSelection,
  });
}

export async function openScenarioEditor(args: {
  projectId: string | null;
  stepId?: string | null;
}): Promise<void> {
  const response = await getContentRuntimeServices().messaging.sendRuntimeMessage({
    type: MessageType.SCENARIO_OPEN_EDITOR,
    projectId: args.projectId,
    ...(args.stepId === undefined ? {} : { stepId: args.stepId }),
  });
  if (!response.success) throw new Error('Scenario editor could not be opened');
}
