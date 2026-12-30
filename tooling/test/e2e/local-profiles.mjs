import { isBrowserSpecFile } from '../../qa/composition/scope/qa-scope.mjs';

export const SECURITY_SPECS = [
  'tooling/test/e2e/security/production-surface.spec.ts',
  'tooling/test/e2e/security/ipc-authorization.spec.ts',
  'tooling/test/e2e/security/permission-revocation.spec.ts',
  'tooling/test/e2e/security/mv3-lifecycle.spec.ts',
  'tooling/test/e2e/security/secret-retention.spec.ts',
  'tooling/test/e2e/security/privacy-erasure.spec.ts',
  'tooling/test/e2e/security/hostile-page.spec.ts',
];
export const SMOKE_SPECS = ['tooling/test/e2e/extension-smoke/extension-smoke.spec.ts'];
export const CRITICAL_SPECS = [
  'tooling/test/e2e/extension-critical/extension-critical-frozen-selection.spec.ts',
  'tooling/test/e2e/extension-critical/extension-critical-scenario-viewing.spec.ts',
  'tooling/test/e2e/extension-critical/extension-critical-full-page.spec.ts',
  'tooling/test/e2e/extension-critical/extension-critical-highlighter-geometry.spec.ts',
  'tooling/test/e2e/extension-critical/extension-critical-page-toolbar-fit.spec.ts',
  'tooling/test/e2e/extension-critical/extension-critical-gallery-video-review.spec.ts',
  'tooling/test/e2e/extension-critical/extension-critical-gallery-speed-ramps.spec.ts',
  'tooling/test/e2e/extension-critical/extension-critical-gallery-header-gpu.spec.ts',
  'tooling/test/e2e/extension-critical/extension-critical-click-lens-overflow.spec.ts',
  'tooling/test/e2e/extension-critical/extension-critical-gallery-export-cancellation.spec.ts',
  'tooling/test/e2e/extension-critical/extension-critical-gallery-focus-border.spec.ts',
  'tooling/test/e2e/extension-critical/extension-critical-image-editor-persistence.spec.ts',
  'tooling/test/e2e/extension-critical/extension-critical-media.spec.ts',
  'tooling/test/e2e/extension-critical/extension-critical-offscreen.spec.ts',
  'tooling/test/e2e/extension-critical/extension-critical-popup.spec.ts',
  'tooling/test/e2e/extension-critical/extension-critical-recording-restart.spec.ts',
  'tooling/test/e2e/extension-critical/extension-critical-unified-video-editor.spec.ts',
  'tooling/test/e2e/extension-critical/extension-critical-video-effects.spec.ts',
];

export const E2E_BUILD_DIRS = {
  release: '.tmp/e2e-builds/release',
  security: '.tmp/e2e-builds/security',
  test: '.tmp/e2e-builds/test',
};
export const BUILD_SCRIPTS = {
  test: 'qa:e2e:build',
  release: 'qa:e2e:build:release',
  security: 'qa:e2e:build:security',
};

export function buildScriptsForSuite(suite) {
  const { test, release, security } = BUILD_SCRIPTS;
  if (suite === 'security') return [release, security];
  if (suite === 'all') return [test, release, security];
  return suite === 'critical' ? [release, test] : [test];
}

const RELEASE_UI = new Set([
  'tooling/test/e2e/extension-smoke/editor-start-pages.spec.ts',
  'tooling/test/e2e/extension-smoke/gallery-loading-menu.spec.ts',
  'tooling/test/e2e/extension-critical/extension-critical-image-design.spec.ts',
]);
const LOCAL_EXTENSION_FILES = new Set([
  'tooling/test/e2e/security/vector-catalog-requests.spec.ts',
  'tooling/test/e2e/security/vector-catalog.spec.ts',
  'tooling/test/e2e/security/vector-svg-sanitization.spec.ts',
]);
const LOCAL_EXTENSION_FAMILIES = new Set(['extension-critical', 'scenario-editor-visual']);
const PLAYER_FILES = new Set([
  'tooling/test/e2e/tour-player/tour-player-chrome.spec.ts',
  'tooling/test/e2e/tour-player/tour-player-sequence.spec.ts',
]);

function classifySpec(file) {
  const segments = file.split('/');
  if (segments.includes('live')) return { reason: 'live requires explicit selection' };
  if (segments.includes('providers')) return { reason: 'provider lab requires explicit selection' };
  const name = segments.at(-1);
  if (name.startsWith('preview-performance'))
    return { reason: 'performance requires explicit selection' };
  if (RELEASE_UI.has(file)) return { profiles: ['test', 'release'] };
  if (SECURITY_SPECS.includes(file)) return { profiles: ['security'] };
  if (SMOKE_SPECS.includes(file)) return { profiles: ['smoke'] };
  if (PLAYER_FILES.has(file)) return { profiles: ['player'] };
  if (
    LOCAL_EXTENSION_FILES.has(file) ||
    (segments.length === 5 &&
      LOCAL_EXTENSION_FAMILIES.has(segments[3]) &&
      /^[a-z0-9][a-z0-9_-]*\.spec\.ts$/u.test(name))
  )
    return { profiles: ['test'] };
  return { reason: 'unknown browser profile' };
}

// The release UI config exercises a release-only subset. The full file still needs the test artifact.
const PROFILES = {
  test: { builds: ['test'], requiresDisplay: true },
  smoke: { builds: ['test'], requiresDisplay: false },
  release: {
    builds: ['release'],
    requiresDisplay: false,
    config: 'tooling/test/e2e/release-ui.config.ts',
  },
  security: { builds: ['release', 'security'], requiresDisplay: true },
  player: { builds: [], requiresDisplay: false },
};

/** Select by repository path only. Never load a provider, performance or live config for discovery. */
export function selectBrowserProfiles(files) {
  const omitted = [];
  const selected = new Map();
  for (const file of new Set(files.filter(isBrowserSpecFile))) {
    const { reason, profiles } = classifySpec(file);
    if (reason) {
      omitted.push({ file, reason });
      continue;
    }
    for (const profile of profiles) {
      if (!selected.has(profile)) selected.set(profile, []);
      selected.get(profile).push(file);
    }
  }
  const waves = Array.from(selected, ([profile, specs]) => ({
    ...PROFILES[profile],
    profile,
    specs,
  }));
  return { omitted, waves };
}
