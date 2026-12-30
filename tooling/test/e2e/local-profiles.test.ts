import { expect, it } from 'vitest';

import { selectBrowserProfiles } from './local-profiles.mjs';

const root = 'tooling/test/e2e/';
const image = root + 'extension-critical/extension-critical-image-design.spec.ts';
const editor = root + 'extension-critical/editor-compound-shapes.spec.ts';
const security = root + 'security/production-surface.spec.ts';

it('assigns real local editor changes and a new neighboring mask test to one test build', () => {
  const files = [
    editor,
    ...[
      'editor-layer-masks',
      'extension-critical-image-editor-persistence',
      'extension-critical-raster-tools',
    ].map((name) => root + 'extension-critical/' + name + '.spec.ts'),
  ];
  expect(
    selectBrowserProfiles([...files, editor, root + 'run-e2e.test.ts', 'tooling/other.spec.ts'])
  ).toEqual({
    omitted: [],
    waves: [{ profile: 'test', requiresDisplay: true, builds: ['test'], specs: files }],
  });
});

it('selects only the requested files for the default and release UI profiles', () => {
  const menu = root + 'extension-smoke/gallery-loading-menu.spec.ts';
  const vector = root + 'security/vector-catalog.spec.ts';
  const { waves } = selectBrowserProfiles([image, menu, vector, security]);
  expect(waves).toEqual([
    expect.objectContaining({ profile: 'test', specs: [image, menu, vector] }),
    expect.objectContaining({
      profile: 'release',
      builds: ['release'],
      specs: [image, menu],
      config: 'tooling/test/e2e/release-ui.config.ts',
    }),
    expect.objectContaining({
      profile: 'security',
      builds: ['release', 'security'],
      specs: [security],
    }),
  ]);
});

it('does not infer an automatic profile from a basename or a browser suffix', () => {
  const files = [
    'other/editor-start-pages.spec.ts',
    'extension-critical/live/test.spec.ts',
    'providers/s3/library.spec.ts',
    'preview-performance.spec.ts',
    'extension-critical/preview-performance-extra.spec.ts',
    'extension-critical/../other.spec.ts',
    'extension-critical/test[1].spec.ts',
    'new.spec.ts',
  ].map((name) => root + name);
  const { waves, omitted } = selectBrowserProfiles(files);
  expect(waves).toEqual([]);
  expect(omitted.map((item) => item.file)).toEqual(files);
  expect(omitted.every((item) => Boolean(item.reason))).toBe(true);
});
