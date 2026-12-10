import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

export default function requireReleaseUiArtifact() {
  const root = resolve(process.env.SNIPTALE_EXTENSION_BUILD_DIR ?? 'dist');
  if (
    !existsSync(resolve(root, 'manifest.json')) ||
    existsSync(resolve(root, 'tooling/test/harness')) ||
    existsSync(resolve(root, 'harness-assets')) ||
    existsSync(resolve(root, 'apps/extension/src/design-system/index.html'))
  ) {
    throw new Error('Release UI tests require a release build. Run npm run build:release first.');
  }
}
