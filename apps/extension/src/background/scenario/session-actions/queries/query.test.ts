import { beforeEach, expect, it, vi } from 'vitest';
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import { emptyFolderSnapshot } from '../../../../features/media-hub/folders/model';

const { buildScenarioPayloadResponseMock, projects, folders, mode, save } = vi.hoisted(() => ({
  buildScenarioPayloadResponseMock: vi.fn(),
  projects: vi.fn(),
  folders: vi.fn(),
  mode: vi.fn(),
  save: vi.fn(),
}));

vi.mock('../../../../composition/persistence/scenario/store/public', () => ({
  listScenarioProjectSummaries: projects,
}));
vi.mock('../../../../composition/persistence/library-folders/commands', () => ({
  readLibraryFolders: folders,
  readFolderMode: mode,
  saveFolderMode: save,
}));

vi.mock('../../router/action-helpers', () => ({
  buildScenarioPayloadResponse: buildScenarioPayloadResponseMock,
}));

import { createScenarioSessionServiceStub } from '../../../../../../../tooling/test/support/scenario-session-service.stub';
import { handleScenarioSessionQuery } from './query';

beforeEach(() => {
  vi.clearAllMocks();
  buildScenarioPayloadResponseMock.mockResolvedValue({ success: true });
});

it('returns the shared payload for session queries', async () => {
  const scenarioSessionService = createScenarioSessionServiceStub();

  await handleScenarioSessionQuery({
    resolvedTabId: 12,
    scenarioSessionService,
    message: { type: MessageType.SCENARIO_GET_SESSION },
  });

  expect(buildScenarioPayloadResponseMock).toHaveBeenCalledWith({
    resolvedTabId: 12,
    scenarioSessionService,
    message: { type: MessageType.SCENARIO_GET_SESSION },
  });
  expect(folders).not.toHaveBeenCalled();
  expect(mode).not.toHaveBeenCalled();
});

it('reveals only writable recorder projects and their required ancestors on explicit request', async () => {
  const guide = { id: 'guide', name: 'Guide', availability: 'available', tags: ['private'] };
  projects.mockResolvedValue([
    guide,
    { ...guide, id: 'trashed', lifecycle: { trashedAt: 0 } },
    { ...guide, id: 'unsupported', availability: 'unsupported' },
    { ...guide, id: 'broken', availability: 'invalid' },
    { ...guide, id: 'template', purpose: 'step-template' },
  ]);
  const root = { tree: 'projects', id: 'root', name: 'Course', revision: 'secret', parentId: null };
  folders.mockResolvedValue({
    ...emptyFolderSnapshot(),
    folders: [
      root,
      { ...root, id: 'week', name: 'Week', parentId: 'root' },
      { ...root, id: 'private', name: 'Other' },
      { ...root, id: 'sources', name: 'Originals', tree: 'files' },
    ],
    placements: [
      { item: { kind: 'scenario-project', id: 'guide' }, folderId: 'week' },
      { item: { kind: 'scenario-project', id: 'trashed' }, folderId: 'private' },
      { item: { kind: 'image-project', id: 'guide' }, folderId: 'private' },
      { item: { kind: 'media', id: 'guide' }, folderId: 'sources' },
    ],
  });
  mode.mockResolvedValue(true);
  const args = { resolvedTabId: 12, scenarioSessionService: createScenarioSessionServiceStub() };
  const type = MessageType.SCENARIO_LIST_PROJECTS;
  expect(await handleScenarioSessionQuery({ ...args, message: { type } })).toEqual({
    success: true,
    projectPicker: {
      enabled: true,
      incomplete: false,
      folders: [
        { id: 'root', name: 'Course', parentId: null },
        { id: 'week', name: 'Week', parentId: 'root' },
      ],
      projects: [{ id: 'guide', name: 'Guide', folderId: 'week' }],
    },
  });
  expect(save).not.toHaveBeenCalled();
  expect(buildScenarioPayloadResponseMock).not.toHaveBeenCalled();
  folders.mockRejectedValueOnce(Error('read'));
  expect(
    await handleScenarioSessionQuery({ ...args, message: { type, folderMode: false } })
  ).toEqual({
    success: true,
    projectPicker: {
      enabled: false,
      incomplete: true,
      folders: [],
      projects: [{ id: 'guide', name: 'Guide', folderId: null }],
    },
  });
  expect(save).toHaveBeenCalledExactlyOnceWith('scenario-recorder', false);
});
