import { afterEach, expect, it, vi } from 'vitest';
import { resolvePreparedPreviewRollout } from './preview-rollout';

afterEach(() => vi.unstubAllEnvs());

it.each([
  [undefined, undefined, undefined, true, true],
  ['0', undefined, undefined, false, false],
  ['1', '0', undefined, true, false],
  [undefined, '1', undefined, false, true],
  ['0', '0', '1', true, true],
  ['1', '1', '0', false, false],
] as const)(
  'resolves shared scene %s, images %s, diagnostic %s',
  (scene, images, override, preparedScene, readyImages) => {
    vi.stubEnv('VITE_SNIPTALE_PREPARED_PREVIEW', scene);
    vi.stubEnv('VITE_SNIPTALE_PREPARED_PREVIEW_IMAGES', images);
    expect(resolvePreparedPreviewRollout(override)).toEqual({ preparedScene, readyImages });
  }
);
