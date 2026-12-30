import { defineConfig } from '@playwright/test';
import base from '../../../playwright.config';

export default defineConfig({
  ...base,
  testDir: '.',
  globalSetup: './support/require-release-ui-artifact.mjs',
  testMatch: [
    '**/editor-start-pages.spec.ts',
    '**/gallery-loading-menu.spec.ts',
    '**/extension-critical-image-design.spec.ts',
  ],
  grep: /(?:^|\s)@release-[\w-]+(?:\s|$)/u,
  forbidOnly: true,
  outputDir: '../../../.tmp/release-ui-results',
  reporter: [['list'], ['./execution-reporter.mjs', { fullRelease: true }]],
});
