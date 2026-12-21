import { beforeEach, expect, it, vi } from 'vitest';

const { executeDownloadBlobMock, getProjectExportMock, getRecordingMock, loadSettingsMock } =
  vi.hoisted(() => ({
    executeDownloadBlobMock: vi.fn(),
    getProjectExportMock: vi.fn(),
    getRecordingMock: vi.fn(),
    loadSettingsMock: vi.fn(),
  }));

vi.mock('../../../../../composition/persistence/recordings/index', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../../../../composition/persistence/recordings/index')
  >()),
  getRecording: getRecordingMock,
}));
vi.mock('../../../../../composition/persistence/projects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../composition/persistence/projects')>()),
  getProjectExport: getProjectExportMock,
}));
vi.mock('../../../../../composition/persistence/settings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../composition/persistence/settings')>()),
  loadSettings: loadSettingsMock,
}));
vi.mock('../../../../routing-contracts/download-port', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../routing-contracts/download-port')>()),
  executeDownloadBlob: executeDownloadBlobMock,
}));
import { handleDownloadProjectExport, handleDownloadRecording } from './export/download';
function createSendResponse() {
  return vi.fn<(response?: unknown) => void>();
}

beforeEach(() => {
  vi.clearAllMocks();
  executeDownloadBlobMock.mockResolvedValue(17);
  getRecordingMock.mockResolvedValue({ file: new Blob(['recording']) });
  getProjectExportMock.mockResolvedValue({ file: new Blob(['project-export']) });
  loadSettingsMock.mockResolvedValue({ defaultVideoPresetId: 'preset-1' });
});

it('downloads recordings and existing project exports', async () => {
  const sendResponse = createSendResponse();

  expect(
    handleDownloadRecording({ recordingId: 'recording-1', filename: 'clip.webm' }, sendResponse)
  ).toEqual({ handled: true, keepChannelOpen: true });
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));

  expect(executeDownloadBlobMock).toHaveBeenCalledWith(expect.any(Blob), 'clip.webm', 'preset-1');

  expect(
    handleDownloadProjectExport({ exportId: 'export-1', filename: 'project.mp4' }, sendResponse)
  ).toEqual({ handled: true, keepChannelOpen: true });
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));

  expect(getProjectExportMock).toHaveBeenCalledWith('export-1');
  expect(executeDownloadBlobMock).toHaveBeenCalledWith(expect.any(Blob), 'project.mp4', 'preset-1');
});
