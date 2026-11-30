import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  listScenarioExportsByProjectMock,
  renameExportMock,
  publishMediaHubLibraryChangedMock,
  randomUuidMock,
  saveScenarioExportMock,
  saveArtifactMock,
} = vi.hoisted(() => ({
  listScenarioExportsByProjectMock: vi.fn(),
  renameExportMock: vi.fn(),
  publishMediaHubLibraryChangedMock: vi.fn(),
  randomUuidMock: vi.fn(),
  saveScenarioExportMock: vi.fn(),
  saveArtifactMock: vi.fn(),
}));

vi.mock('../../projects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../projects')>()),
  listScenarioExportsByProject: listScenarioExportsByProjectMock,
  saveScenarioExport: saveScenarioExportMock,
}));

vi.mock('../../../../../features/media-hub/events', () => ({
  publishMediaHubLibraryChanged: publishMediaHubLibraryChangedMock,
  publishMediaHubStorageAlert: vi.fn(),
  subscribeToMediaHubEvents: vi.fn(),
}));

vi.mock('../../projects/exports', async (original) => ({
  ...(await original<typeof import('../../projects/exports')>()),
  renameScenarioHtmlExport: renameExportMock,
}));

vi.mock('../../export-artifacts', () => ({ saveScenarioHtmlArtifact: saveArtifactMock }));

import {
  listScenarioExportRecordsByProject,
  renameScenarioHtmlExportRecord,
  saveScenarioExportRecord,
} from './exports';

beforeEach(() => {
  vi.clearAllMocks();
  renameExportMock.mockReset();
  vi.spyOn(Date, 'now').mockReturnValue(1000);
  vi.stubGlobal('crypto', { randomUUID: randomUuidMock });
  randomUuidMock.mockReturnValue('export-1');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('scenario project export records', () => {
  it('saves export metadata and publishes a gallery catalog event', async () => {
    await expect(
      saveScenarioExportRecord({
        filename: 'scenario.html',
        format: 'html',
        projectId: 'project-1',
        size: 123,
      })
    ).resolves.toMatchObject({ id: 'export-1', projectId: 'project-1' });

    expect(saveScenarioExportMock).toHaveBeenCalledWith({
      createdAt: 1000,
      filename: 'scenario.html',
      format: 'html',
      id: 'export-1',
      projectId: 'project-1',
      size: 123,
    });
    expect(publishMediaHubLibraryChangedMock).toHaveBeenCalledWith('create', [
      'scenario-export:export-1',
    ]);
  });
});

it('maps each catalogue group in recency order and preserves HTML and Trash metadata', async () => {
  const newer = {
    id: 'recent',
    projectId: 'project-1',
    createdAt: 20,
    format: 'html',
    filename: 'new.html',
    size: 40,
    html: { mode: 'guide', assetId: 'body' },
    trashState: { updatedAt: 30, trashedAt: 30 },
  };
  const older = {
    id: 'older',
    projectId: 'project-1',
    createdAt: 3,
    format: 'pdf',
    filename: 'old.pdf',
    size: 10,
  };
  listScenarioExportsByProjectMock.mockResolvedValue(
    new Map([
      ['project-1', [older, newer]],
      ['project-2', []],
    ])
  );

  await expect(listScenarioExportRecordsByProject(['project-1', 'project-2'])).resolves.toEqual(
    new Map([
      ['project-1', [newer, older]],
      ['project-2', []],
    ])
  );
  expect(listScenarioExportsByProjectMock).toHaveBeenCalledExactlyOnceWith([
    'project-1',
    'project-2',
  ]);
});

it('announces only a committed selected export rename', async () => {
  let finish!: () => void;
  renameExportMock.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    })
  );
  const pending = renameScenarioHtmlExportRecord('export-1', 'new.html');
  expect(publishMediaHubLibraryChangedMock).not.toHaveBeenCalled();
  finish();
  await pending;
  expect(renameExportMock).toHaveBeenCalledWith('export-1', 'new.html');
  expect(publishMediaHubLibraryChangedMock).toHaveBeenCalledWith('update', [
    'scenario-export:export-1',
  ]);
});

it('does not announce a failed rename as committed', async () => {
  renameExportMock.mockRejectedValueOnce(new Error('quota'));
  await expect(renameScenarioHtmlExportRecord('export-1', 'new.html')).rejects.toThrow('quota');
  expect(publishMediaHubLibraryChangedMock).not.toHaveBeenCalled();
});

it.each(['guide', 'tour'] as const)(
  'announces saved %s bytes only after durable artifact publication',
  async (mode) => {
    const ref = {
      assetId: 'body',
      createdAt: 1,
      location: { kind: 'opfs' as const, objectKey: 'objects/body' },
      mimeType: 'text/html',
      sha256: null,
      size: 4,
    };
    let finish!: () => void;
    saveArtifactMock.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finish = resolve;
      })
    );
    const pending = saveScenarioExportRecord({
      projectId: 'project-1',
      filename: 'saved.html',
      format: 'html',
      size: 4,
      html: { mode, ref },
    });
    expect(publishMediaHubLibraryChangedMock).not.toHaveBeenCalled();
    finish();
    expect(await pending).toMatchObject({ html: { mode, assetId: 'body' } });
    expect(saveArtifactMock).toHaveBeenCalledWith(
      expect.objectContaining({ html: { mode, assetId: 'body' }, size: 4 }),
      ref
    );
    expect(saveScenarioExportMock).not.toHaveBeenCalled();
    expect(publishMediaHubLibraryChangedMock).toHaveBeenCalledExactlyOnceWith('create', [
      'scenario-export:export-1',
    ]);
  }
);
it('does not advertise failed artifact publication', async () => {
  saveArtifactMock.mockRejectedValueOnce(new Error('quota'));
  const ref = {
    assetId: 'body',
    createdAt: 1,
    location: { kind: 'opfs' as const, objectKey: 'objects/body' },
    mimeType: 'text/html',
    sha256: null,
    size: 4,
  };
  await expect(
    saveScenarioExportRecord({
      projectId: 'project-1',
      filename: 'saved.html',
      format: 'html',
      size: 4,
      html: { mode: 'guide', ref },
    })
  ).rejects.toThrow('quota');
  expect(publishMediaHubLibraryChangedMock).not.toHaveBeenCalled();
});
