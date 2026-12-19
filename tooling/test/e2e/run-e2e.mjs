import { isExecutedAsScript } from '../../qa/runtime/process/shared-cli.mjs';
import { runCommand, runNpm } from '../../qa/runtime/process/shared-process.mjs';
import {
  createBlockedStep,
  createProcessStep,
} from '../../qa/composition/checkpoint/focused-qa-results.mjs';
import { timeSyncStep } from '../../qa/runtime/observability/step-timing.helpers.mjs';
import { parseWrapperArguments } from '../../qa/wrappers/contracts/cli-contracts.mjs';
import { runObservedWrapper } from '../../qa/wrappers/observed/runner.mjs';

const SECURITY_SPECS = [
  'tooling/test/e2e/security/production-surface.spec.ts',
  'tooling/test/e2e/security/ipc-authorization.spec.ts',
  'tooling/test/e2e/security/permission-revocation.spec.ts',
  'tooling/test/e2e/security/mv3-lifecycle.spec.ts',
  'tooling/test/e2e/security/secret-retention.spec.ts',
  'tooling/test/e2e/security/privacy-erasure.spec.ts',
  'tooling/test/e2e/security/hostile-page.spec.ts',
];
const SMOKE_SPECS = ['tooling/test/e2e/extension-smoke/extension-smoke.spec.ts'];
const CRITICAL_SPECS = [
  'tooling/test/e2e/extension-critical/extension-critical-frozen-selection.spec.ts',
  'tooling/test/e2e/extension-critical/extension-critical-scenario-viewing.spec.ts',
  'tooling/test/e2e/extension-critical/extension-critical-full-page.spec.ts',
  'tooling/test/e2e/extension-critical/extension-critical-highlighter-geometry.spec.ts',
  'tooling/test/e2e/extension-critical/extension-critical-page-toolbar-fit.spec.ts',
  'tooling/test/e2e/extension-critical/extension-critical-gallery-video-review.spec.ts',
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
const E2E_BUILD_DIRS = {
  release: '.tmp/e2e-builds/release',
  security: '.tmp/e2e-builds/security',
  test: '.tmp/e2e-builds/test',
};

const SUITES = {
  'preview-performance': ['tooling/test/e2e/preview-performance'],
  smoke: SMOKE_SPECS,
  critical: CRITICAL_SPECS,
  security: SECURITY_SPECS,
  all: [...SMOKE_SPECS, ...CRITICAL_SPECS, ...SECURITY_SPECS],
};

export function parseE2eOptions(argv = []) {
  const parsed = parseWrapperArguments('qa:e2e', argv);
  const suite = parsed.values.suite ?? 'smoke';
  if (!Object.hasOwn(SUITES, suite)) {
    throw new Error(
      `Unsupported e2e suite "${suite}". Expected: ${Object.keys(SUITES).join(', ')}`
    );
  }

  const performance = suite === 'preview-performance';
  if (!performance && (parsed.values.case || parsed.values.list))
    throw new Error('--case and --list require --suite preview-performance');
  if (parsed.values.case && !/^[a-zA-Z0-9 :_.-]{1,160}$/u.test(parsed.values.case))
    throw new Error(
      '--case must be a performance test name (letters, digits, spaces, colon, dot, dash or underscore)'
    );

  return {
    ...(performance ? { case: parsed.values.case, list: parsed.values.list ?? false } : {}),
    headed: parsed.values.headed ?? false,
    suite,
    specs: SUITES[suite],
    ...(parsed.values.help ? { help: true, helpText: parsed.help } : {}),
  };
}

function shouldUseXvfb({ headed, list }, { requiresDisplay }) {
  return (
    !list && !headed && requiresDisplay && process.platform === 'linux' && !process.env.DISPLAY
  );
}

function createE2eEnv({ headed }, { requiresDisplay }) {
  return {
    ...process.env,
    TMPDIR: '/tmp',
    TMP: '/tmp',
    TEMP: '/tmp',
    PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? '.playwright-browsers',
    PLAYWRIGHT_HEADLESS: headed || requiresDisplay ? '0' : '1',
  };
}

function combineResults(results) {
  return {
    status: results.find((result) => result.status !== 0)?.status ?? 0,
    stdout: results
      .map((result) => result.stdout ?? '')
      .filter(Boolean)
      .join('\n'),
    stderr: results
      .map((result) => result.stderr ?? '')
      .filter(Boolean)
      .join('\n'),
  };
}

function buildScriptsForSuite(suite) {
  if (suite === 'security') return ['qa:e2e:build:release', 'qa:e2e:build:security'];
  if (suite === 'all') {
    return ['qa:e2e:build', 'qa:e2e:build:release', 'qa:e2e:build:security'];
  }
  return suite === 'critical' ? ['qa:e2e:build:release', 'qa:e2e:build'] : ['qa:e2e:build'];
}

function playwrightWavesForSuite(suite, specs) {
  if (suite === 'preview-performance')
    return [{ buildDir: E2E_BUILD_DIRS.test, requiresDisplay: true, specs, workers: 1 }];
  if (suite === 'security') {
    return [{ buildDir: E2E_BUILD_DIRS.security, requiresDisplay: true, specs, workers: 1 }];
  }
  const releaseUi = {
    buildDir: E2E_BUILD_DIRS.release,
    config: 'tooling/test/e2e/release-ui.config.ts',
    requiresDisplay: false,
    specs: [],
  };
  if (suite === 'all') {
    return [
      releaseUi,
      {
        buildDir: E2E_BUILD_DIRS.test,
        requiresDisplay: true,
        specs: [...SMOKE_SPECS, ...CRITICAL_SPECS],
      },
      {
        buildDir: E2E_BUILD_DIRS.security,
        requiresDisplay: true,
        specs: SECURITY_SPECS,
        workers: 1,
      },
    ];
  }
  const integration = {
    buildDir: E2E_BUILD_DIRS.test,
    requiresDisplay: suite === 'critical',
    specs,
  };
  return suite === 'critical' ? [releaseUi, integration] : [integration];
}

function createE2eContext(options) {
  return {
    mode: `${options.suite}-${options.headed ? 'headed' : 'headless'}`,
    scope: 'runtime-smoke',
    suite: options.suite,
    targetFiles: options.specs,
  };
}

export function runE2e({
  argv = process.argv.slice(2),
  buildRunner = runNpm,
  commandRunner = runCommand,
} = {}) {
  const options = parseE2eOptions(argv);
  if (options.help) return { help: true, helpText: options.helpText, options, steps: [] };
  if (options.headed && !options.list && process.platform === 'linux' && !process.env.DISPLAY) {
    throw new Error('Headed e2e requires DISPLAY. Start an X server or run a headless suite.');
  }

  const buildStep = timeSyncStep(() => {
    const results = [];
    for (const script of options.list ? [] : buildScriptsForSuite(options.suite)) {
      const result = buildRunner(['run', script], { stdio: 'pipe' });
      results.push(result);
      if (result.status !== 0) break;
    }
    return createProcessStep('E2E build', combineResults(results), {
      advice: 'fix the E2E artifact build before rerunning the browser suite',
    });
  });
  if (buildStep.status === 'failed') {
    return {
      context: createE2eContext(options),
      options,
      steps: [buildStep, createBlockedStep('Playwright', 'blocked by E2E build failure')],
    };
  }

  const playwrightStep = timeSyncStep(() => {
    const results = [];
    for (const wave of playwrightWavesForSuite(options.suite, options.specs)) {
      const playwrightArgs = [
        'exec',
        'playwright',
        '--',
        'test',
        ...(wave.config ? [`--config=${wave.config}`] : []),
        ...(options.suite === 'preview-performance'
          ? ['--config=tooling/test/e2e/preview-performance.config.ts']
          : []),
        ...(options.list ? ['--list'] : []),
        ...(options.case ? ['--grep', `(?:^| )${options.case.replaceAll('.', '\\.')}$`] : []),
        ...(wave.workers ? [`--workers=${wave.workers}`] : []),
        ...wave.specs,
      ];
      const env = {
        ...createE2eEnv(options, wave),
        SNIPTALE_EXTENSION_BUILD_DIR: wave.buildDir,
        ...(options.suite === 'preview-performance'
          ? {
              SNIPTALE_PREVIEW_PERFORMANCE_EDITORS:
                process.env.SNIPTALE_PREVIEW_PERFORMANCE_EDITORS ?? 'gallery',
              SNIPTALE_PREVIEW_PERFORMANCE_CASES:
                process.env.SNIPTALE_PREVIEW_PERFORMANCE_CASES ?? 'all',
              SNIPTALE_PREVIEW_PERFORMANCE_MODES:
                process.env.SNIPTALE_PREVIEW_PERFORMANCE_MODES ?? 'manual1080p30',
            }
          : {}),
      };
      const result = shouldUseXvfb(options, wave)
        ? commandRunner('xvfb-run', ['-a', 'npm', ...playwrightArgs], { env, stdio: 'pipe' })
        : commandRunner('npm', playwrightArgs, { env, stdio: 'pipe' });
      if (options.list && result.stdout) process.stdout.write(result.stdout);
      results.push(result);
      if (result.status !== 0) break;
    }

    return createProcessStep('Playwright', combineResults(results), {
      advice: 'inspect the Playwright report and the recorded QA log before rerunning',
    });
  });

  return {
    context: createE2eContext(options),
    options,
    steps: [buildStep, playwrightStep],
  };
}

if (isExecutedAsScript(import.meta.url)) {
  const argv = process.argv.slice(2);
  const outcome = await runObservedWrapper({
    wrapperId: 'qa:e2e',
    label: 'QA E2E',
    argv,
    execute: async () => runE2e({ argv }),
  });
  process.exitCode = outcome.exitCode;
}
