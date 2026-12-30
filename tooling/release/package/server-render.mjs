import { isolatedRenderProfile } from '@sniptale/runtime-contracts/video/render-jobs';
import { isolatedRenderPackage, publishDesktopPackage } from './desktop-render.mjs';

/** Package one offline page with an operation-scoped binding, separate from the editor origin. */
export async function buildEditorRender(output) {
  const { files, metadata } = await isolatedRenderPackage({
    profileId: isolatedRenderProfile.id,
    entry: 'apps/extension/src/composition/video-review/server-render.ts',
    startup: 'renderServerJob',
    binding: 'window.__sniptaleRenderExchange',
    build: 'build:editor',
    sources: ['tooling/release/package/server-render.mjs'],
    standalone: false,
  });
  await publishDesktopPackage(output, files);
  return metadata;
}
