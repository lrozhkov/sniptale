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
  grep: /editor starts and creates|recent project reopens|gallery storage menu stays readable|image raster filter catalog stays visible/u,
  outputDir: '../../../.tmp/release-ui-results',
  reporter: 'list',
});
