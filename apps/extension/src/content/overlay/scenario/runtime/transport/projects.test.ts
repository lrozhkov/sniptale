// @vitest-environment jsdom

import { afterEach, expect, it, vi } from 'vitest';
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import {
  installContentRuntimeMessagingMock,
  resetContentRuntimeMessagingMock,
} from '../../../../application/runtime-services/services.test-support';
import { listScenarioRecordingTargets } from './projects';

afterEach(resetContentRuntimeMessagingMock);

it('requests a recording target in folder mode and keeps the selected project placement', async () => {
  const sendRuntimeMessageMock = vi.fn();
  installContentRuntimeMessagingMock(sendRuntimeMessageMock);
  const project = { id: 'guide', name: 'Guide', folderId: 'instructions' };
  const response = {
    success: true,
    projectPicker: {
      enabled: true,
      incomplete: false,
      folders: [{ id: 'instructions', name: 'Instructions', parentId: null }],
      projects: [project],
    },
  };
  sendRuntimeMessageMock.mockResolvedValueOnce(response);
  await expect(listScenarioRecordingTargets(true)).resolves.toMatchObject({
    projects: [project],
    enabled: true,
    snapshot: {
      folders: [{ tree: 'projects', id: 'instructions', parentId: null }],
      placements: [{ item: { kind: 'scenario-project', id: 'guide' }, folderId: 'instructions' }],
    },
  });
  expect(sendRuntimeMessageMock).toHaveBeenCalledExactlyOnceWith({
    type: MessageType.SCENARIO_LIST_PROJECTS,
    folderMode: true,
  });
  sendRuntimeMessageMock.mockResolvedValueOnce({ success: false });
  await expect(listScenarioRecordingTargets()).rejects.toThrow('Project picker unavailable');
  expect(sendRuntimeMessageMock).toHaveBeenLastCalledWith({
    type: MessageType.SCENARIO_LIST_PROJECTS,
  });
});
