import path from 'node:path';
import { defineConfig } from '@playwright/test';
import base from '../playwright.config';

// Keep SeaweedFS separate from both ordinary Playwright runs and the Nextcloud tests.
export default defineConfig({
  ...base,
  testDir: '.',
  testMatch: ['library.spec.ts'],
  outputDir: path.resolve('.tmp/s3-provider-results'),
  timeout: 240_000,
  use: { ...base.use, trace: 'off', screenshot: 'off', video: 'off' },
});
