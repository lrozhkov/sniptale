import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { collectCoverageViolations, resolveCoverageTargetFiles } from './check.mjs';
import {
  collectCoverageRolloutInventoryViolations,
  collectCoverageRolloutFiles,
  COVERAGE_ROLLOUT_GROUPS,
  COVERAGE_THRESHOLDS,
  findCoverageRolloutGroup,
} from './registry.mjs';
import { resolveCoverageThreshold } from './thresholds.mjs';
import {
  createTempRoot,
  importFresh,
  initGitRepo,
  runGit,
  withCwd,
  writeFile,
} from '../../../test-support/test-helpers';
const EXACT_ROLLOUT_FILES = COVERAGE_ROLLOUT_GROUPS.flatMap((group) => group.files ?? []);
const CORE_THRESHOLD = { branches: 70, lines: 80 };
const UI_THRESHOLD = { branches: 60, lines: 70 };

it('returns the stricter core thresholds for shared and orchestration ownership areas', () => {
  expect(resolveCoverageThreshold('apps/extension/src/background/worker.ts')).toEqual(
    CORE_THRESHOLD
  );
  expect(resolveCoverageThreshold('apps/extension/src/editor/controller/session.ts')).toEqual(
    CORE_THRESHOLD
  );
});

it('returns the UI thresholds for product surface files', () => {
  expect(
    resolveCoverageThreshold('apps/extension/src/gallery/shell/app-shell/GalleryApp.tsx')
  ).toEqual(UI_THRESHOLD);
  expect(resolveCoverageThreshold('apps/extension/src/gallery/shell/app-shell/index.tsx')).toEqual(
    UI_THRESHOLD
  );
  expect(
    resolveCoverageThreshold('apps/extension/src/editor/workspace/toolbar/Toolbar.tsx')
  ).toEqual(UI_THRESHOLD);
  expect(
    resolveCoverageThreshold('apps/extension/src/scenario-editor/ScenarioEditorPage.tsx')
  ).toEqual(UI_THRESHOLD);
});

it('preserves mandatory coverage for the shared preview presentation owner', () => {
  const file = 'apps/extension/src/workflows/video/preview-presentation.ts';
  expect(findCoverageRolloutGroup(file, { exactOnly: true })?.id).toBe('ui-product-surfaces');
  expect(resolveCoverageThreshold(file)).toEqual(UI_THRESHOLD);
  expect(collectCoverageRolloutFiles({ groupIds: ['ui-product-surfaces'] })).toContain(file);
});

it('resolves thresholds for every rollout file enumerated from the registry', () => {
  const rolloutFiles = collectCoverageRolloutFiles();

  expect(rolloutFiles.length).toBeGreaterThan(0);

  for (const file of rolloutFiles) {
    const rolloutGroup = findCoverageRolloutGroup(file);

    expect(rolloutGroup).not.toBeNull();
    expect(resolveCoverageThreshold(file)).toEqual(COVERAGE_THRESHOLDS[rolloutGroup!.threshold]);
  }
});

it('enumerates at least one rollout file for every registry group', () => {
  for (const group of COVERAGE_ROLLOUT_GROUPS) {
    expect(collectCoverageRolloutFiles({ groupIds: [group.id] }).length).toBeGreaterThan(0);
  }
});

it('skips excluded and out-of-scope files', () => {
  expect(
    resolveCoverageThreshold(
      'apps/extension/src/content/selection/highlighter-runtime/controller.types.ts'
    )
  ).toEqual(UI_THRESHOLD);
  expect(
    resolveCoverageThreshold('apps/extension/src/platform/i18n/messages/gallery/app.ts')
  ).toBeNull();
  expect(resolveCoverageThreshold('tooling/test/harness/editor.tsx')).toBeNull();
  expect(resolveCoverageThreshold('src/shared/contracts/runtime.types.ts')).toBeNull();
  expect(resolveCoverageThreshold('@sniptale/ui/default-colors/constants')).toBeNull();
  expect(resolveCoverageThreshold('apps/extension/src/content/components/Callout.tsx')).toBeNull();
  expect(resolveCoverageThreshold('apps/extension/src/content/logic/ai-dom-apply.ts')).toBeNull();
  expect(
    resolveCoverageThreshold(
      'apps/extension/src/content/parser/pipelines/direct-extractors/index.test.helpers.ts'
    )
  ).toBeNull();
  expect(
    resolveCoverageThreshold(
      'apps/extension/src/settings/sections/capture/quick-actions/test-helpers.tsx'
    )
  ).toBeNull();
});

it('enrolls every new eligible production file without enrolling unchanged legacy files', () => {
  const file = 'apps/extension/src/content/unrolled/new-production-owner.ts';
  expect(resolveCoverageThreshold(file)).toBeNull();
  expect(resolveCoverageThreshold(file, { isNew: true })).toEqual(UI_THRESHOLD);
  expect(
    resolveCoverageThreshold('apps/extension/src/content/unrolled/new-owner.types.ts', {
      isNew: true,
    })
  ).toBeNull();
});

it('targets and fails missing coverage for an added production file outside rollout', () => {
  const file = 'apps/extension/src/content/unrolled/new-production-owner.ts';
  const changedTargets = {
    addedFiles: [file],
    changedFiles: [file],
    changedLineMap: new Map([[file, new Set([1])]]),
    untrackedFiles: new Set<string>(),
  };
  expect(
    resolveCoverageTargetFiles({
      changedTargets,
      codeFileCollector: () => [file],
      files: [file],
      sourceReader: () => 'export const value = 1;',
    })
  ).toEqual([file]);
  expect(collectCoverageViolations([file], new Map(), { changedTargets })).toEqual([
    expect.objectContaining({ file, rule: 'test-coverage-missing-file' }),
  ]);
});

it('references only existing exact rollout files', () => {
  for (const file of EXACT_ROLLOUT_FILES) {
    expect(existsSync(file)).toBe(true);
  }
});

it('owner-validates the exact rollout inventory', () => {
  expect(collectCoverageRolloutInventoryViolations()).toEqual([]);
});

it('rejects malformed, missing, duplicate, and out-of-scope exact rollout entries', () => {
  const violations = collectCoverageRolloutInventoryViolations({
    exactFiles: {
      contentHighlighterAndQuickEdit: [],
      contentParserExport: ['docs/not-product-code.ts'],
      contentSelectionAndCapture: ['apps/extension/src/content/missing.ts'],
      uiProductSurfaces: ['apps/extension/src/workflows/video/missing.ts'],
      coreRuntimeOwners: [
        'apps/extension/src/background/missing.ts',
        'apps/extension/src/background/missing.ts',
        42,
      ],
      unexpectedGroup: [],
    },
    fileExists: () => false,
  });

  expect(violations).toEqual(
    expect.arrayContaining([
      expect.stringContaining('Unexpected exact coverage rollout group'),
      expect.stringContaining('must not be empty'),
      expect.stringContaining('outside product TypeScript scope'),
      expect.stringContaining('does not exist'),
      expect.stringContaining('Duplicate exact coverage rollout path'),
      expect.stringContaining('contains a non-path entry'),
    ])
  );
});

it('does not enumerate duplicate rollout files from the registry', () => {
  const rolloutFiles = collectCoverageRolloutFiles();

  expect(rolloutFiles).toEqual([...new Set(rolloutFiles)]);
});

function createThresholdSummaries() {
  return new Map([
    [
      'apps/extension/src/background/session.ts',
      {
        branches: { pct: 69.5 },
        lines: { pct: 79.9 },
      },
    ],
    [
      'apps/extension/src/gallery/shell/app-shell/GalleryApp.tsx',
      {
        branches: { pct: 60 },
        lines: { pct: 70 },
      },
    ],
  ]);
}

function registerThresholdViolationTests() {
  it('flags files below the configured thresholds', () => {
    expect(
      collectCoverageViolations(
        [
          'apps/extension/src/background/session.ts',
          'apps/extension/src/gallery/shell/app-shell/GalleryApp.tsx',
        ],
        createThresholdSummaries()
      )
    ).toEqual([
      expect.objectContaining({
        file: 'apps/extension/src/background/session.ts',
        rule: 'test-coverage-lines',
      }),
      expect.objectContaining({
        file: 'apps/extension/src/background/session.ts',
        rule: 'test-coverage-branches',
      }),
    ]);
  });

  it('flags changed rollout files that are missing from the coverage artifact', () => {
    expect(
      collectCoverageViolations(['apps/extension/src/settings/shell/page/index.tsx'], new Map())
    ).toEqual([
      expect.objectContaining({
        file: 'apps/extension/src/settings/shell/page/index.tsx',
        rule: 'test-coverage-missing-file',
      }),
    ]);
  });
}

function createSettingsPageCoverageDetails() {
  return new Map([
    [
      'apps/extension/src/settings/shell/page/index.tsx',
      {
        data: {
          b: { '0': [0, 1] },
          branchMap: {
            '0': {
              locations: [
                { end: { line: 3 }, start: { line: 3 } },
                { end: { line: 4 }, start: { line: 4 } },
              ],
            },
          },
          f: { '0': 0 },
          fnMap: {
            '0': {
              loc: { end: { line: 5 }, start: { line: 1 } },
              name: 'renderSettings',
            },
          },
          s: { '0': 0 },
          statementMap: { '0': { end: { line: 3 }, start: { line: 3 } } },
        },
      },
    ],
  ]);
}

async function collectSettingsPageCoverageFeedback(root: string) {
  return withCwd(root, async () => {
    const module = await importFresh<typeof import('./check.mjs')>(
      '../proof/coverage/test-coverage/check.mjs'
    );
    return module.collectCoverageViolations(
      ['apps/extension/src/settings/shell/page/index.tsx'],
      new Map([
        [
          'apps/extension/src/settings/shell/page/index.tsx',
          { branches: { pct: 55 }, lines: { pct: 60 } },
        ],
      ]),
      {
        changedTargets: {
          changedFiles: ['apps/extension/src/settings/shell/page/index.tsx'],
          changedLineMap: new Map([
            ['apps/extension/src/settings/shell/page/index.tsx', new Set([3])],
          ]),
          untrackedFiles: new Set(),
        },
        coverageDetails: createSettingsPageCoverageDetails(),
      }
    );
  });
}

function registerCoverageFeedbackTest() {
  it('adds uncovered changed lines and suggested proof files to threshold failures', async () => {
    const root = createTempRoot('coverage-feedback-');
    writeFile(
      root,
      'apps/extension/src/settings/shell/page/index.test.tsx',
      "it('covers settings', () => {});\n"
    );

    const result = await collectSettingsPageCoverageFeedback(root);

    expect(result[0]?.message).toContain('Uncovered changed lines: 3 near renderSettings');
    expect(result[0]?.message).toContain('Uncovered changed branches near lines: 3');
    expect(result[0]?.message).toContain(
      'Suggested proof: apps/extension/src/settings/shell/page/index.test.tsx'
    );
  });
}

describe('collectCoverageViolations', () => {
  registerThresholdViolationTests();
  registerCoverageFeedbackTest();
});

describe('resolveCoverageTargetFiles basics', () => {
  it('filters explicit files down to rollout-covered production targets', () => {
    expect(
      resolveCoverageTargetFiles({
        files: [
          'apps/extension/src/settings/SettingsPage.tsx',
          'apps/extension/src/settings/shell/page/index.tsx',
          'apps/extension/src/content/components/Callout.tsx',
          'docs/tooling/code-quality.md',
        ],
        changedTargets: {
          changedFiles: [],
          changedLineMap: new Map(),
          untrackedFiles: new Set(),
        },
      })
    ).toEqual(['apps/extension/src/settings/shell/page/index.tsx']);
  });

  it('uses changed workspace files when explicit files are absent', () => {
    expect(
      resolveCoverageTargetFiles({
        changedWorkspaceFiles: [
          'apps/extension/src/gallery/shell/app-shell/index.tsx',
          'apps/extension/src/platform/i18n/messages/gallery/app.ts',
          'tooling/qa/proof/coverage/test-coverage/check.mjs',
        ],
      })
    ).toEqual(['apps/extension/src/gallery/shell/app-shell/index.tsx']);
  });
});

it('reports a remapped changed branch above the threshold and flags invalid locations', async () => {
  const root = createTempRoot('coverage-branch-feedback-');
  const file = 'apps/extension/src/background/worker.ts';
  initGitRepo(root);
  writeFile(root, file, 'export function choose(input:boolean) {\nreturn 1;\n}\n');
  runGit(root, 'add', '.');
  runGit(root, 'commit', '-m', 'baseline');
  writeFile(root, file, 'export function choose(input:boolean) {\nreturn input ? 1 : 0;\n}\n');
  const key = root + '/' + file;
  const pos = (line: number) => ({ start: { line, column: 0 }, end: { line, column: 12 } });
  const report = (line: number) =>
    JSON.stringify({
      [key]: {
        path: key,
        statementMap: { 0: pos(2) },
        s: { 0: 1 },
        f: {},
        fnMap: {},
        b: { 0: [1, 0], 1: [1, 1] },
        branchMap: {
          0: { type: 'cond-expr', line: 2, locations: [pos(2), pos(line)] },
          1: { type: 'cond-expr', line: 1, locations: [pos(1), pos(1)] },
        },
      },
    });
  await withCwd(root, async () => {
    const module = await importFresh<typeof import('./check.mjs')>('./check.mjs', import.meta.url);
    const check = (line: number) =>
      module.runTestCoverageCheck({
        files: [file],
        coverageReportText: report(line),
        baseline: { schemaVersion: 2, rationales: [], allowances: [] },
      });
    const result = check(2);
    expect(result.violations).toEqual([]);
    expect(result.consoleOutput).toContain(file + ': uncovered changed branches near lines 2');
    expect(check(1).consoleOutput).toBeUndefined();
    expect(check(121).consoleOutput).toContain('unknown');
  });
});
