import { afterEach, expect, it, vi } from 'vitest';
import {
  readGalleryMaintenanceWake,
  writeGalleryMaintenanceWake,
} from './gallery-maintenance-wake';

const session = vi.hoisted(() => ({
  get: vi.fn(),
  set: vi.fn(),
}));
vi.mock('../infrastructure/browser-storage', () => ({ browserStorage: { session } }));

const key = 'sniptale_gallery_maintenance_wake_v1';

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it('reads and writes only the Gallery advisory record', async () => {
  vi.stubGlobal('chrome', {});
  const value = { nextAt: 10, blockedClaim: crypto.randomUUID() };
  session.get.mockResolvedValue({ [key]: { ...value, ignored: true } });
  await expect(readGalleryMaintenanceWake()).resolves.toEqual(value);
  expect(session.get).toHaveBeenCalledWith([key]);
  await writeGalleryMaintenanceWake(value);
  expect(session.set).toHaveBeenCalledExactlyOnceWith({ [key]: value });
});

it.each([
  null,
  {},
  { nextAt: 0.5 },
  { nextAt: 100, blockedClaim: true },
  { nextAt: 100, blockedClaim: 'bad' },
])('ignores unrecognized session data %j', async (value) => {
  vi.stubGlobal('chrome', {});
  session.get.mockResolvedValue({ [key]: value });
  await expect(readGalleryMaintenanceWake()).resolves.toBeUndefined();
});

it('reads a normal deadline with no release claim', async () => {
  vi.stubGlobal('chrome', {});
  session.get.mockResolvedValue({ [key]: { nextAt: 100 } });
  await expect(readGalleryMaintenanceWake()).resolves.toEqual({ nextAt: 100 });
});

it('does not read or write browser storage outside extension execution', async () => {
  vi.stubGlobal('chrome', undefined);
  await expect(readGalleryMaintenanceWake()).resolves.toBeUndefined();
  await writeGalleryMaintenanceWake({ nextAt: 10 });
  expect(session.get).not.toHaveBeenCalled();
  expect(session.set).not.toHaveBeenCalled();
});
