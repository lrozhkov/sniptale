import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  getScenarioProjectMock,
  listScenarioProjectsMock,
  publishMediaHubLibraryChangedMock,
  saveScenarioProjectMock,
} = vi.hoisted(() => ({
  getScenarioProjectMock: vi.fn(),
  listScenarioProjectsMock: vi.fn(),
  publishMediaHubLibraryChangedMock: vi.fn(),
  saveScenarioProjectMock: vi.fn(),
}));

vi.mock('../../projects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../projects')>()),
  getScenarioProject: getScenarioProjectMock,
  listScenarioProjects: listScenarioProjectsMock,
  saveScenarioProject: saveScenarioProjectMock,
}));

vi.mock('../../../../../features/media-hub/events', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../features/media-hub/events')>()),
  publishMediaHubLibraryChanged: publishMediaHubLibraryChangedMock,
}));

import {
  createScenarioProjectRecord,
  getScenarioProjectRecord,
  listScenarioProjectSummaries,
  renameScenarioProjectRecord,
  saveScenarioProjectRecord,
  updateScenarioProjectRecordMetadata,
} from './store';
import { createScenarioStoreProjectFixture } from '../test.helpers.ts';

beforeEach(() => {
  vi.clearAllMocks();
  listScenarioProjectsMock.mockResolvedValue([]);
  saveScenarioProjectMock.mockImplementation(async (project) => ({
    project: project,
    workspaceRevision: 2,
  }));
  getScenarioProjectMock.mockResolvedValue(undefined);
});

async function verifyProjectCrudLifecycle() {
  const project = createScenarioStoreProjectFixture();
  listScenarioProjectsMock.mockResolvedValue([
    {
      availability: 'available' as const,
      id: 'project-1',
      name: 'Scenario',
      createdAt: 10,
      updatedAt: 20,
    },
  ]);
  getScenarioProjectMock.mockResolvedValue(project);

  await expect(createScenarioProjectRecord('Scenario')).resolves.toEqual({
    project: expect.objectContaining({ name: 'Scenario', version: 4, items: [] }),
    workspaceRevision: 2,
  });
  await expect(getScenarioProjectRecord('project-1')).resolves.toEqual(project);
  await expect(saveScenarioProjectRecord(project)).resolves.toEqual({
    project,
    workspaceRevision: 2,
  });
  await expect(listScenarioProjectSummaries()).resolves.toEqual([
    {
      availability: 'available' as const,
      id: 'project-1',
      name: 'Scenario',
      createdAt: 10,
      updatedAt: 20,
    },
  ]);

  expect(saveScenarioProjectMock).toHaveBeenCalled();
  expect(saveScenarioProjectMock).toHaveBeenCalledWith(
    expect.objectContaining({ name: 'Scenario' }),
    { expectedRevision: null, storageClass: 'library' }
  );
  expect(publishMediaHubLibraryChangedMock).toHaveBeenCalledWith('create', [
    expect.stringMatching(/^scenario:/),
  ]);
  expect(publishMediaHubLibraryChangedMock).toHaveBeenCalledWith('update', [
    `scenario:${project.id}`,
  ]);
}

async function verifyProjectRenameLifecycle() {
  const dateNowSpy = vi.spyOn(Date, 'now').mockReturnValue(50);
  const project = createScenarioStoreProjectFixture();
  getScenarioProjectMock.mockResolvedValue(project);

  try {
    const renamedProject = await renameScenarioProjectRecord(project.id, 'Renamed project');

    expect(renamedProject).toEqual(
      expect.objectContaining({
        id: project.id,
        name: 'Renamed project',
        updatedAt: 50,
      })
    );
    expect(saveScenarioProjectMock).toHaveBeenCalledWith(
      expect.objectContaining({
        id: project.id,
        name: 'Renamed project',
        updatedAt: 50,
      }),
      { baseUpdatedAt: project.updatedAt }
    );
    expect(publishMediaHubLibraryChangedMock).toHaveBeenCalledWith('update', [
      `scenario:${project.id}`,
    ]);
  } finally {
    dateNowSpy.mockRestore();
  }
}

async function verifyMissingRenameNoOp() {
  getScenarioProjectMock.mockResolvedValue(undefined);

  await expect(renameScenarioProjectRecord('missing', 'Renamed')).resolves.toBeUndefined();
  expect(saveScenarioProjectMock).not.toHaveBeenCalled();
}

async function verifyConcurrentMetadataMutationsPreserveEarlierWrites() {
  const project = createScenarioStoreProjectFixture();
  let storedProject = { ...project, tags: [] };
  getScenarioProjectMock.mockImplementation(async () => storedProject);
  saveScenarioProjectMock.mockImplementation(async (nextProject) => {
    storedProject = nextProject;
    return { project: storedProject, workspaceRevision: 2 };
  });

  await Promise.all([
    updateScenarioProjectRecordMetadata(project.id, { name: 'Renamed project' }),
    updateScenarioProjectRecordMetadata(project.id, { tags: ['draft'] }),
  ]);

  expect(storedProject).toEqual(
    expect.objectContaining({
      name: 'Renamed project',
      tags: ['draft'],
    })
  );
  expect(saveScenarioProjectMock).toHaveBeenCalledTimes(2);
}

async function verifyMetadataReturnsPersistedRevisionForFollowUpSave() {
  const project = createScenarioStoreProjectFixture();
  installRevisionCheckedProjectSaveMock(project);

  const renamedProject = await updateScenarioProjectRecordMetadata(project.id, {
    name: 'Renamed project',
  });
  if (!renamedProject) {
    throw new Error('Expected renamed project');
  }
  const { project: taggedProject } = await saveScenarioProjectRecord(
    { ...renamedProject, tags: ['draft'] },
    { baseUpdatedAt: renamedProject.updatedAt }
  );

  expect(renamedProject.updatedAt).toBe(project.updatedAt + 1);
  expect(taggedProject).toEqual(expect.objectContaining({ tags: ['draft'], updatedAt: 12 }));
  expect(saveScenarioProjectMock).toHaveBeenNthCalledWith(2, expect.any(Object), {
    baseUpdatedAt: renamedProject.updatedAt,
  });
}

function installRevisionCheckedProjectSaveMock(
  project: ReturnType<typeof createScenarioStoreProjectFixture>
) {
  let storedProject = project;
  getScenarioProjectMock.mockImplementation(async () => storedProject);
  saveScenarioProjectMock.mockImplementation(async (nextProject, options) => {
    if (options?.baseUpdatedAt !== storedProject.updatedAt) {
      throw new Error('stale test project save');
    }
    storedProject = { ...nextProject, updatedAt: storedProject.updatedAt + 1 };
    return { project: storedProject, workspaceRevision: 2 };
  });
}

describe('project records store', () => {
  it('proxies project create, load, save, and list operations', verifyProjectCrudLifecycle);
  it(
    'renames an existing project and persists the updated timestamp',
    verifyProjectRenameLifecycle
  );
  it('keeps missing-project rename as a no-op', verifyMissingRenameNoOp);
  it(
    'serializes metadata mutations against the latest stored project',
    verifyConcurrentMetadataMutationsPreserveEarlierWrites
  );
  it(
    'returns persisted revisions for immediate follow-up project saves',
    verifyMetadataReturnsPersistedRevisionForFollowUpSave
  );
});

it('excludes templates from ordinary gallery and capture project selection', async () => {
  const normal = { id: 'guide', name: 'Guide', availability: 'available' };
  listScenarioProjectsMock.mockResolvedValue([
    normal,
    { id: 'template', name: 'Template', purpose: 'step-template', availability: 'available' },
    { id: 'broken-template', name: 'Broken', purpose: 'step-template', availability: 'invalid' },
  ]);
  const options = { recoverPublications: false };
  await expect(listScenarioProjectSummaries(options)).resolves.toEqual([normal]);
  expect(listScenarioProjectsMock).toHaveBeenCalledExactlyOnceWith(options);
});

it('preserves the native receipt object through create and save acknowledgement wrappers', async () => {
  const project = createScenarioStoreProjectFixture();
  const checkpointReceipt = {
    rootKind: 'scenario-project',
    rootId: project.id,
    revision: '11111111-1111-4111-8111-111111111111',
  };
  const acknowledgement = { project, workspaceRevision: 3, checkpointReceipt };
  saveScenarioProjectMock.mockResolvedValue(acknowledgement);
  expect(await saveScenarioProjectRecord(project)).toBe(acknowledgement);
  expect(await createScenarioProjectRecord('Created')).toBe(acknowledgement);
  expect(project).not.toHaveProperty('checkpointReceipt');
});

it('creates an independent empty tour in the initial revision and retries with a new identity', async () => {
  saveScenarioProjectMock.mockRejectedValueOnce(new Error('refused'));
  await expect(createScenarioProjectRecord('Tour', 'tour')).rejects.toThrow('refused');
  const { project } = await createScenarioProjectRecord('Tour', 'tour');
  expect(project.tour?.slides).toEqual([]);
  expect(project.items).toEqual([]);
  const [failed, retry] = saveScenarioProjectMock.mock.calls.slice(-2);
  expect(failed![0].id).not.toBe(project.id);
  expect(retry![1]).toEqual({ expectedRevision: null, storageClass: 'library' });
});
