import { expect, it } from 'vitest';
import type { VideoProjectExportSettings } from '../../../../features/video/project/types';
import { createProjectExportSettingsFingerprint } from './export-settings-fingerprint';

it('rejects stale modes and canonicalizes the legacy constant default', () => {
  const settings = { fps: 60, format: 'MP4' } as VideoProjectExportSettings;
  const legacy = createProjectExportSettingsFingerprint(settings);
  expect(createProjectExportSettingsFingerprint({ ...settings, frameRateMode: 'constant' })).toBe(
    legacy
  );
  expect(() =>
    Reflect.apply(createProjectExportSettingsFingerprint, undefined, [
      { ...settings, frameRateMode: 'adaptive' },
    ])
  ).toThrow('Unsupported frame rate mode');
  expect(createProjectExportSettingsFingerprint({ ...settings, fps: 30 })).not.toBe(legacy);
});
