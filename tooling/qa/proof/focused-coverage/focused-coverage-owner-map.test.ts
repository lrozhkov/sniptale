import { expect, it } from 'vitest';

import { createTempRoot, importFresh, withCwd, writeFile } from '../../test-support/test-helpers';

async function importOwnerMap() {
  return importFresh<typeof import('./focused-coverage-owner-map.mjs')>(
    './focused-coverage-owner-map.mjs',
    import.meta.url
  );
}

it('keeps committed focused coverage owner maps valid', async () => {
  const module = await importOwnerMap();

  expect(module.collectFocusedCoverageOwnerMappingViolations()).toEqual([]);
});

it.each([
  ['color-selector/picker-toolbar.tsx', 'color-selector/picker-sections.test.tsx'],
  ['curve-fields.tsx', 'background-keys.test.tsx'],
  ['surface-style-selector/preset-grid.tsx', 'surface-style-selector/index.test.tsx'],
  ['surface-style-selector/trigger.tsx', 'surface-style-selector/index.test.tsx'],
])('selects the interaction suite for %s', async (production, consumer) => {
  const module = await importOwnerMap();
  const root = 'apps/extension/src/ui';
  expect(module.resolveMappedCoverageOwnerTests(`${root}/${production}`)).toContain(
    `${root}/${consumer}`
  );
});

it.each([
  ['ai/pick/runtime/overlay.controller.ts', 'ai/pick/runtime/overlay.test.ts'],
  ['design-review/action-catalog.ts', 'design-review/popover/view.test.tsx'],
])('selects the page overlay suite for %s', async (owner, test) => {
  const module = await importOwnerMap();
  const root = 'apps/extension/src/content/overlay';
  expect(module.resolveMappedCoverageOwnerTests(`${root}/${owner}`)).toContain(`${root}/${test}`);
});

it.each([
  {
    input: 'packages/ui/src/styles/design-tokens.css',
    readers: [
      'apps/extension/src/content/overlay/annotation-markers/view.test.tsx',
      'apps/extension/src/content/overlay/design-review/popover/comment.test.tsx',
      'apps/extension/src/design-system/catalog/registry/token-groups.test.ts',
      'packages/ui/src/styles/overlays/ai-modal-overrides/root.contract.test.ts',
      'packages/ui/src/styles/toolbar/menu-surface.contract.test.ts',
    ],
  },
  {
    input: 'apps/extension/src/composition/library-preview/video-player.css',
    readers: ['apps/extension/src/design-system/catalog/registry/token-groups.test.ts'],
  },
  {
    input: 'apps/extension/src/composition/video-review/structure.css',
    readers: ['apps/extension/src/design-system/catalog/registry/token-groups.test.ts'],
  },
  {
    input: 'apps/extension/src/settings/shell/page/interface.css',
    readers: [
      'apps/extension/src/settings/shell/page/interface.contract.test.ts',
      'apps/extension/src/settings/section-surface/subpage-tabs.test.tsx',
    ],
  },
  {
    input: 'apps/extension/src/ui/color-selector/picker.css',
    readers: [
      'apps/extension/src/design-system/catalog/registry/token-groups.test.ts',
      'apps/extension/src/content/public/preparation-surface/styles.test.ts',
    ],
  },
  {
    input: 'packages/ui/src/default-colors/constants.ts',
    readers: [
      'apps/extension/src/ui/drawing-tools/selection-chrome.test.ts',
      'apps/extension/src/content/drawing/simplify-layer.test.tsx',
      'apps/extension/src/editor/drawing/object/simplify.test.ts',
      'apps/extension/src/editor/drawing/object/controls/chrome.test.ts',
      'apps/extension/src/editor/controller/document/interaction-border-controls.test.ts',
      'apps/extension/src/editor/controller/instance/actions/lifecycle/selection-chrome.test.ts',
    ],
  },
  {
    input: 'apps/extension/public/popup-theme-paint.js',
    readers: ['apps/extension/src/ui/theme/paint-hint.test.ts'],
  },
  {
    input: 'apps/extension/src/contracts/settings/palette-colors.ts',
    readers: [
      'apps/extension/src/design-system/catalog/registry/token-groups.test.ts',
      'apps/extension/src/ui/theme/paint-hint.test.ts',
    ],
  },
  {
    input: 'apps/extension/src/ui/theme/paint-hint.ts',
    readers: ['apps/extension/src/design-system/catalog/registry/token-groups.test.ts'],
  },
])('selects every palette consumer for $input', async ({ input, readers }) => {
  const module = await importOwnerMap();
  expect(module.resolveMappedCoverageOwnerTests(input)).toEqual([...readers].sort());
});

it('selects discard, loading and badge tests for settings classes', async () => {
  const module = await importOwnerMap();
  const root = 'apps/extension/src/settings/section-surface';
  expect(module.resolveMappedCoverageOwnerTests(`${root}/classes.ts`)).toEqual(
    expect.arrayContaining([
      `${root}/editor-dialog.test.tsx`,
      `${root}/loading-state.test.tsx`,
      'apps/extension/src/design-system/catalog/registry/token-groups.test.ts',
    ])
  );
});

it('selects Scenario archive publication and native identity proof despite a generic exclusive mapping', async () => {
  const module = await importOwnerMap();
  const tests = module.resolveMappedCoverageOwnerTests(
    'apps/extension/src/workflows/media-hub-backup/v6/root-publication/scenario-project-publication.ts'
  );
  expect(tests).toEqual(
    expect.arrayContaining([
      'apps/extension/src/workflows/media-hub-backup/v6/root-publication/scenario-project.test.ts',
      'apps/extension/src/workflows/media-hub-backup/v6/root-publication/scenario-project.security.test.ts',
      'apps/extension/src/workflows/media-hub-backup/v6/root-publication/scenario-project.frozen-roundtrip.test.ts',
      'apps/extension/src/composition/persistence/scenario/backup-restore.test.ts',
      'apps/extension/src/composition/persistence/scenario/aggregate-mutations.identity.test.ts',
    ])
  );
});

it.each([
  ['scenario/resource-references.ts', 'scenario/aggregate-mutations.identity.test.ts'],
  ['scenario/resource-references.ts', 'assets/editing-resources.test.ts'],
  ['scenario/projects/entry.ts', 'scenario/editing-history.test.ts'],
  ['scenario/projects/entry.ts', 'scenario/aggregate-mutations.test.ts'],
  ['scenario/projects/entry.ts', 'scenario/aggregate-mutations.identity.test.ts'],
  ['scenario/projects/entry.ts', 'scenario/projects/project.capture-format.test.ts'],
  ['assets/ready-media-claims.ts', 'media-library/delete-cascade.pending-publication.test.ts'],
  ['sync-capture/project-snapshot.ts', 'sync-capture/capture.integration.test.ts'],
  [
    'infrastructure/indexed-db/database-migrations.ts',
    'infrastructure/indexed-db/upgrade/branch-integration.test.ts',
  ],
  ['projects/mutation-stores.ts', 'sync-capture/checkpoint-schedule.test.ts'],
  ['sync-capture/test-support/apply-video-project.ts', 'sync-capture/capture.integration.test.ts'],
  ['sync-capture/test-support/freeze.ts', 'sync-capture/freeze.test.ts'],
  ['sync-capture/apply-video-project.ts', 'sync-capture/apply-video-project.binary.test.ts'],
  ['sync-capture/apply-video-project.ts', 'sync-capture/apply-video-project.scenario.test.ts'],
])('selects the native consumer for %s', async (production, consumer) => {
  const module = await importOwnerMap();
  const root = 'apps/extension/src/composition/persistence';
  expect(module.resolveMappedCoverageOwnerTests(`${root}/${production}`)).toContain(
    `${root}/${consumer}`
  );
});

it('selects recording snapshot and native publication tests for telemetry', async () => {
  const module = await importOwnerMap();
  const root = 'apps/extension/src/composition/persistence/recordings';
  expect(module.resolveMappedCoverageOwnerTests(`${root}/telemetry.ts`)).toEqual(
    expect.arrayContaining([
      `${root}/telemetry.snapshot.test.ts`,
      `${root}/native-history/publication.test.ts`,
    ])
  );
});

it('selects native history and actual archive publication for project replacement', async () => {
  const module = await importOwnerMap();
  expect(
    module.resolveMappedCoverageOwnerTests(
      'apps/extension/src/composition/persistence/projects/backup-restore.ts'
    )
  ).toEqual(
    expect.arrayContaining([
      'apps/extension/src/composition/persistence/projects/history-publication.test.ts',
      'apps/extension/src/workflows/media-hub-backup/v6/root-publication/video-project.test.ts',
    ])
  );
});

it.each(['action-kernel/owned-route-handlers.ts', 'authorization/owned.ts'])(
  'selects registered editor catalog and Simplify proof for %s',
  async (owner) => {
    const module = await importOwnerMap();
    const root = 'apps/extension/src/background/runtime/routing';
    expect(module.resolveMappedCoverageOwnerTests(`${root}/${owner}`)).toEqual(
      expect.arrayContaining([
        `${root}/action-kernel/owned-route-handlers.simplify.test.ts`,
        `${root}/action-kernel/owned-route-handlers.vector-catalog.test.ts`,
      ])
    );
  }
);

it.each(['controller.ts', 'context.tsx', 'view.tsx', 'dialog.tsx'])(
  'selects direct and participant composition proof for the common Settings protection %s owner',
  async (owner) => {
    const module = await importOwnerMap();
    const root = 'apps/extension/src/settings/secret-protection';
    expect(module.resolveMappedCoverageOwnerTests(`${root}/${owner}`)).toEqual(
      expect.arrayContaining([
        `${root}/controller.test.tsx`,
        `${root}/context.test.tsx`,
        `${root}/view.test.tsx`,
        `${root}/dialog.test.tsx`,
        `${root}/integration.test.tsx`,
        'apps/extension/src/settings/sections/capture/saving/sync-connection.test.tsx',
        'apps/extension/src/settings/sections/system/access-data/index.test.tsx',
      ])
    );
  }
);

it('keeps the shared protection client and retained AI mutations on their real wire proof', async () => {
  const module = await importOwnerMap();
  const test = 'apps/extension/src/settings/runtime/secret-protection.test.ts';
  expect(
    module.resolveMappedCoverageOwnerTests(
      'apps/extension/src/settings/runtime/secret-protection.ts'
    )
  ).toEqual([test]);
  expect(
    module.resolveMappedCoverageOwnerTests(
      'apps/extension/src/settings/runtime/ai-settings/mutations.ts'
    )
  ).toEqual([test]);
});

it.each(['core.ts', 'settings.ts', 'graph-mutations.ts'])(
  'retains AI settings aggregation and queued command proof for %s',
  async (owner) => {
    const module = await importOwnerMap();
    const root = 'apps/extension/src/composition/persistence/ai-settings';
    expect(module.resolveMappedCoverageOwnerTests(`${root}/${owner}`)).toEqual(
      expect.arrayContaining([
        `${root}/index.test.ts`,
        `${root}/graph-mutations.test.ts`,
        `${root}/graph-mutations.settings.test.ts`,
      ])
    );
  }
);

it.each(['parser', 'store'])(
  'selects unlock persistence and protected-provider route proof for the %s owner',
  async (owner) => {
    const module = await importOwnerMap();
    expect(
      module.resolveMappedCoverageOwnerTests(
        `apps/extension/src/composition/persistence/secret-protection/secret-unlock-requests.${owner}.ts`
      )
    ).toEqual([
      'apps/extension/src/background/ai/settings/authorization/secret-unlock.test.ts',
      'apps/extension/src/background/ai/settings/secret-unlock-route.lifecycle.test.ts',
      'apps/extension/src/background/ai/settings/secret-unlock-route.review-text.test.ts',
      'apps/extension/src/composition/persistence/secret-protection/secret-unlock-requests.store.test.ts',
    ]);
  }
);

it('includes conditional locale initialization without dropping preference IO owner proof', async () => {
  const module = await importOwnerMap();
  const root = 'apps/extension/src/composition/persistence/infrastructure/preference-service';
  expect(module.resolveMappedCoverageOwnerTests(`${root}/browser-io.ts`)).toEqual([
    `${root}/accessors.test.ts`,
    `${root}/helpers.test.ts`,
    `${root}/index.test.ts`,
    'apps/extension/src/platform/i18n/locale/initialization.test.ts',
  ]);
});

it('includes retained Scenario consumers in canonical media deletion proof', async () => {
  const module = await importOwnerMap();
  const root = 'apps/extension/src/composition/persistence/media-library';
  expect(module.resolveMappedCoverageOwnerTests(`${root}/delete-cascade.ts`)).toEqual([
    `${root}/delete-cascade.scenario.test.ts`,
    `${root}/delete-cascade.sources.test.ts`,
    `${root}/delete-cascade.test.ts`,
    `${root}/dependencies.test.ts`,
  ]);
});

it('keeps offscreen lifecycle recovery and saved-result proof despite the runtime export mapping', async () => {
  const module = await importOwnerMap();
  const root = 'apps/extension/src/background/media/video/runtime/handlers/state';
  expect(module.resolveMappedCoverageOwnerTests(`${root}/offscreen-lifecycle.ts`)).toEqual([
    `${root}/offscreen-lifecycle.project-export.test.ts`,
    `${root}/offscreen-lifecycle.ready.test.ts`,
    `${root}/offscreen-lifecycle.saved-replay.test.ts`,
    `${root}/offscreen-lifecycle.stop-error.test.ts`,
    `${root}/offscreen-lifecycle.test.ts`,
    `${root}/recording-state.terminal-recovery.test.ts`,
  ]);
});

it('keeps the sender policy on its dedicated focused owner suite', async () => {
  const module = await importOwnerMap();

  expect(
    module.resolveMappedCoverageOwnerTests(
      'apps/extension/src/background/media/video/runtime/sender-policy.ts'
    )
  ).toEqual(['apps/extension/src/background/media/video/runtime/sender-policy.test.ts']);
});

it('keeps popup runtime owners on their adjacent proof instead of the broad popup fallback', async () => {
  const module = await importOwnerMap();
  const runtimeRoot = 'apps/extension/src/popup/shell/runtime';

  expect(module.resolveMappedCoverageOwnerTests(`${runtimeRoot}/start/run.ts`)).toEqual([
    `${runtimeRoot}/start/run.test.tsx`,
  ]);
  expect(module.resolveMappedCoverageOwnerTests(`${runtimeRoot}/actions.ts`)).toEqual([
    `${runtimeRoot}/actions.test.tsx`,
  ]);
});

it('keeps selection-mode event bridge changes on bounded owner proof', async () => {
  const module = await importOwnerMap();

  expect(
    module.resolveMappedCoverageOwnerTests(
      'apps/extension/src/content/selection/selection-mode/events/bridge/index.ts'
    )
  ).toEqual([
    'apps/extension/src/content/selection/selection-mode/events/bridge/root.test.ts',
    'apps/extension/src/content/selection/selection-mode/runtime/composition.test.ts',
  ]);
});

it('keeps a migration prefix non-exclusive so exact owner proof remains authoritative', async () => {
  const module = await importOwnerMap();
  const file = 'apps/extension/src/composition/persistence/projects/index.ts';

  expect(
    module.resolveMappedCoverageOwnerTests(file, {
      mappings: [
        {
          owner: 'migration-prefix',
          productionPrefix: 'apps/extension/src/composition/persistence/projects/',
          reason: 'broad migration integration proof',
          testFiles: ['apps/extension/src/composition/persistence/projects/index.test.ts'],
        },
        {
          owner: 'canonical-delete-owner',
          productionFile: file,
          reason: 'exact persistence retention proof',
          testFiles: ['apps/extension/src/composition/persistence/projects/index.delete.test.ts'],
        },
      ],
    })
  ).toEqual(['apps/extension/src/composition/persistence/projects/index.delete.test.ts']);
});

it('maps each moved extension UI entrypoint to its app-root smoke proof', async () => {
  const module = await importOwnerMap();

  expect(
    module.resolveMappedCoverageOwnerTests('apps/extension/src/design-system/index.tsx')
  ).toEqual(['apps/extension/src/design-system/shell/entry/index.test.tsx']);
  expect(module.resolveMappedCoverageOwnerTests('apps/extension/src/gallery/index.tsx')).toEqual([
    'apps/extension/src/gallery/shell/app-shell/entrypoint.test.tsx',
  ]);

  expect(
    module.resolveMappedCoverageOwnerTests(
      'apps/extension/src/design-system/previews/popup-shell/select/design-system.tsx'
    )
  ).toEqual(['apps/extension/src/design-system/previews/support/builders.test.tsx']);
  expect(
    module.resolveMappedCoverageOwnerTests(
      'apps/extension/src/features/editor/document/rich-shape/catalog/geometry/arrows.ts'
    )
  ).toEqual(['apps/extension/src/features/editor/document/rich-shape/catalog/geometry.test.ts']);
  expect(
    module.resolveMappedCoverageOwnerTests(
      'apps/extension/src/features/scenario/project/factories/index.ts'
    )
  ).toEqual(['apps/extension/src/features/scenario/project/factories.test.ts']);
  expect(
    module.resolveMappedCoverageOwnerTests(
      'apps/extension/src/features/editor/document/rich-shape/catalog/unrelated.ts'
    )
  ).toEqual([]);
  expect(module.resolveMappedCoverageOwnerTests('apps/extension/src/settings/index.tsx')).toEqual([
    'apps/extension/src/settings/shell/page/entrypoint.test.tsx',
  ]);
  expect(
    module.resolveMappedCoverageOwnerTests('apps/extension/src/web-snapshot-viewer/index.tsx')
  ).toEqual(['apps/extension/src/web-snapshot-viewer/shell/app/index.test.tsx']);
});

it('keeps direct geometry and Review consumers in the video composition map', async () => {
  const module = await importOwnerMap();
  const root = 'apps/extension/src/features/video/composition';
  expect(module.resolveMappedCoverageOwnerTests(`${root}/action-occurrence-geometry.ts`)).toEqual([
    `${root}/action-occurrence-geometry.test.ts`,
  ]);
  expect(module.resolveMappedCoverageOwnerTests(`${root}/canvas/gpu-preview.ts`)).toEqual(
    expect.arrayContaining([
      `${root}/canvas/gpu-preview.test.ts`,
      'apps/extension/src/workflows/video-review/gpu-preview.test.ts',
      'apps/extension/src/workflows/video-review/gpu-preview-annotations.test.ts',
    ])
  );
});

it('flags mapped production files that no longer exist', async () => {
  const root = createTempRoot('focused-coverage-missing-production-');
  writeFile(root, 'src/shared/example/owner.test.ts', 'export const test = 1;\n');

  const violations = await withCwd(root, async () => {
    const module = await importOwnerMap();
    return module.collectFocusedCoverageOwnerMappingViolations({
      mappings: [
        {
          owner: 'example',
          productionFile: 'src/shared/example/owner.ts',
          reason: 'example owner proof',
          testFiles: ['src/shared/example/owner.test.ts'],
        },
      ],
    });
  });

  expect(violations).toContainEqual(
    expect.objectContaining({
      file: 'src/shared/example/owner.ts',
      rule: 'focused-coverage-owner-mapping-missing-production-file',
    })
  );
});

it('flags mapped production files excluded by the coverage registry', async () => {
  const root = createTempRoot('focused-coverage-excluded-production-');
  writeFile(
    root,
    'packages/foundation/src/example/owner.test-support.ts',
    'export const value = 1;\n'
  );
  writeFile(root, 'packages/foundation/src/example/owner.test.ts', 'export const test = 1;\n');

  const violations = await withCwd(root, async () => {
    const module = await importOwnerMap();
    return module.collectFocusedCoverageOwnerMappingViolations({
      mappings: [
        {
          allowMissingProductionTarget: true,
          owner: 'example',
          productionFile: 'packages/foundation/src/example/owner.test-support.ts',
          reason: 'example owner proof',
          testFiles: ['packages/foundation/src/example/owner.test.ts'],
        },
      ],
    });
  });

  expect(violations).toContainEqual(
    expect.objectContaining({
      file: 'packages/foundation/src/example/owner.test-support.ts',
      rule: 'focused-coverage-owner-mapping-excluded-production-file',
    })
  );
});

it('flags mapped production files outside the coverage target population', async () => {
  const root = createTempRoot('focused-coverage-non-target-production-');
  writeFile(root, 'packages/foundation/src/example/owner.mjs', 'export const value = 1;\n');
  writeFile(root, 'packages/foundation/src/example/owner.test.ts', 'export const test = 1;\n');

  const violations = await withCwd(root, async () => {
    const module = await importOwnerMap();
    return module.collectFocusedCoverageOwnerMappingViolations({
      mappings: [
        {
          owner: 'example',
          productionFile: 'packages/foundation/src/example/owner.mjs',
          reason: 'example owner proof',
          testFiles: ['packages/foundation/src/example/owner.test.ts'],
        },
      ],
    });
  });

  expect(violations).toContainEqual(
    expect.objectContaining({
      file: 'packages/foundation/src/example/owner.mjs',
      rule: 'focused-coverage-owner-mapping-non-coverage-production-file',
    })
  );
});

it('flags mapped production prefixes that no longer match production files', async () => {
  const root = createTempRoot('focused-coverage-empty-prefix-');
  writeFile(root, 'src/shared/example/owner.test.ts', 'export const test = 1;\n');

  const violations = await withCwd(root, async () => {
    const module = await importOwnerMap();
    return module.collectFocusedCoverageOwnerMappingViolations({
      mappings: [
        {
          owner: 'example',
          productionPrefix: 'src/shared/example/moved/',
          reason: 'example owner proof',
          testFiles: ['src/shared/example/owner.test.ts'],
        },
      ],
    });
  });

  expect(violations).toContainEqual(
    expect.objectContaining({
      file: 'src/shared/example/moved/',
      rule: 'focused-coverage-owner-mapping-empty-production-prefix',
    })
  );
});

it('flags mapped production prefixes with only excluded coverage targets', async () => {
  const root = createTempRoot('focused-coverage-excluded-prefix-');
  writeFile(
    root,
    'packages/foundation/src/example/owner.types.ts',
    'export type Value = string;\n'
  );
  writeFile(root, 'packages/foundation/src/example/owner.test.ts', 'export const test = 1;\n');

  const violations = await withCwd(root, async () => {
    const module = await importOwnerMap();
    return module.collectFocusedCoverageOwnerMappingViolations({
      mappings: [
        {
          allowMissingProductionTarget: true,
          owner: 'example',
          productionPrefix: 'packages/foundation/src/example/',
          reason: 'example owner proof',
          testFiles: ['packages/foundation/src/example/owner.test.ts'],
        },
      ],
    });
  });

  expect(violations).toContainEqual(
    expect.objectContaining({
      file: 'packages/foundation/src/example/',
      rule: 'focused-coverage-owner-mapping-empty-production-prefix',
    })
  );
});

it('allows mapped production prefixes with at least one production file', async () => {
  const root = createTempRoot('focused-coverage-live-prefix-');
  writeFile(root, 'packages/foundation/src/example/owner.ts', 'export const value = 1;\n');
  writeFile(root, 'packages/foundation/src/example/owner.test.ts', 'export const test = 1;\n');

  const violations = await withCwd(root, async () => {
    const module = await importOwnerMap();
    return module.collectFocusedCoverageOwnerMappingViolations({
      mappings: [
        {
          owner: 'example',
          productionPrefix: 'packages/foundation/src/example/',
          reason: 'example owner proof',
          testFiles: ['packages/foundation/src/example/owner.test.ts'],
        },
      ],
    });
  });

  expect(violations).toEqual([]);
});

it('routes the guide page to semantic document and persistence interaction proof', async () => {
  const module = await importOwnerMap();
  expect(
    module.resolveMappedCoverageOwnerTests(
      'apps/extension/src/scenario-editor/page-shell/guide-document.tsx'
    )
  ).toEqual(['apps/extension/src/scenario-editor/page-shell/ScenarioEditorPage.test.tsx']);
});

it.each([
  'apps/extension/src/composition/persistence/review-workspaces/project-commands.ts',
  'apps/extension/src/composition/persistence/review-workspaces/store.ts',
  'apps/extension/src/composition/persistence/assets/resource-sessions.ts',
  'apps/extension/src/workflows/video-review/session.ts',
  'apps/extension/src/workflows/video-review/session-durable-access.ts',
])('retains the actual delayed-writer regression for %s', async (file) => {
  const module = await importOwnerMap();
  expect(module.resolveMappedCoverageOwnerTests(file)).toContain(
    'apps/extension/src/workflows/video-review/session.project-purge.test.ts'
  );
});

it('retains existing authorization policy proof when mapping editor catalog callers', async () => {
  const module = await importOwnerMap();
  const root = 'apps/extension/src/background/runtime/routing/authorization';
  expect(module.resolveMappedCoverageOwnerTests(`${root}/owned.ts`)).toEqual(
    expect.arrayContaining([
      `${root}/background-owned-route.test.ts`,
      `${root}/background-owned.matrix.test.ts`,
      `${root}/background-owned.query.test.ts`,
      `${root}/background-owned.wakeup.test.ts`,
      `${root}/index.test.ts`,
      `${root}/policy-registry.test.ts`,
    ])
  );
});

it('retains pending-opening, cancellation and disposal proof for the Gallery reader owner', async () => {
  const module = await importOwnerMap();
  expect(
    module.resolveMappedCoverageOwnerTests(
      'apps/extension/src/composition/video-review/use-session.ts'
    )
  ).toEqual(
    expect.arrayContaining([
      'apps/extension/src/composition/video-review/use-session.purge.test.tsx',
      'apps/extension/src/composition/video-review/use-session.loaded.test.tsx',
      'apps/extension/src/composition/video-review/use-session.resources.test.tsx',
    ])
  );
});

it('keeps actual Stop and startup concurrency proof on the completion owner', async () => {
  const module = await importOwnerMap();
  const root = 'apps/extension/src/background/media/video';
  expect(module.resolveMappedCoverageOwnerTests(`${root}/runtime/recording-completion.ts`)).toEqual(
    expect.arrayContaining([
      `${root}/runtime/handlers/state/recording-state.terminal-recovery.test.ts`,
      `${root}/runtime/recording-completion.stop.test.ts`,
      `${root}/manager/start-owner.test.ts`,
      `${root}/capture-surface.recovery.window-only.test.ts`,
    ])
  );
});

it('selects completion refresh, body states, and native clock response proof', async () => {
  const module = await importOwnerMap();
  const root = 'apps/extension/src';
  expect(module.resolveMappedCoverageOwnerTests(`${root}/popup/shell/runtime/handlers.ts`)).toEqual(
    [`${root}/popup/shell/runtime/handlers.test.tsx`]
  );
  expect(
    module.resolveMappedCoverageOwnerTests(`${root}/popup/recording/video/setup/body.tsx`)
  ).toContain(`${root}/popup/recording/video/setup/body.states.test.tsx`);
  expect(
    module.resolveMappedCoverageOwnerTests(
      `${root}/background/media/video/runtime/handlers/state/recording-state-response.ts`
    )
  ).toContain(
    `${root}/background/media/video/runtime/handlers/state/recording-state.clock.test.ts`
  );
});

it.each([
  'document-settings.tsx',
  'mask-settings.tsx',
  'transition-settings.tsx',
  'playback-settings.tsx',
  'camera-settings.tsx',
])('routes tour %s to stage appearance and inherited settings proof', async (file) => {
  const module = await importOwnerMap();
  expect(
    module.resolveMappedCoverageOwnerTests(
      `apps/extension/src/scenario-editor/page-shell/tour/${file}`
    )
  ).toEqual([
    'apps/extension/src/scenario-editor/page-shell/ScenarioEditorPage.test.tsx',
    'apps/extension/src/scenario-editor/page-shell/tour/inspector-styles.test.tsx',
  ]);
});

it('executes real tour library and workspace proof when the page test substitutes tour UI', async () => {
  const module = await importOwnerMap();
  const root = 'apps/extension/src/scenario-editor/page-shell';
  expect(module.resolveMappedCoverageOwnerTests(`${root}/tour/library.tsx`)).toEqual([
    `${root}/ScenarioEditorPage.test.tsx`,
    `${root}/tour/library.test.tsx`,
    `${root}/tour/workspace.test.tsx`,
  ]);
});

it('includes linked clip proof in the exclusive duration owner scope', async () => {
  const module = await importOwnerMap();
  expect(
    module.resolveMappedCoverageOwnerTests(
      'apps/extension/src/features/video/project/timeline/basics.ts'
    )
  ).toContain('apps/extension/src/features/video/project/timeline/basics.waveforms.test.ts');
});

it('keeps concurrent project publication proof in root contract validation selection', async () => {
  const module = await importOwnerMap();
  expect(
    module.resolveMappedCoverageOwnerTests(
      'apps/extension/src/features/video/project/validation/root.ts'
    )
  ).toContain('apps/extension/src/composition/persistence/projects/index.stale-save.test.ts');
});

it('selects canonical scoped history and marker replay proof', async () => {
  const module = await importOwnerMap();
  const tests = module.resolveMappedCoverageOwnerTests(
    'apps/extension/src/content/parser/page-preparation/history/snapshot-delta.ts'
  );
  expect(tests).toEqual(
    expect.arrayContaining([
      'apps/extension/src/content/parser/page-preparation/history/scoped-reset.test.ts',
      'apps/extension/src/content/parser/page-preparation/history/domain-navigation.test.ts',
      'apps/extension/src/content/parser/page-preparation/annotations/history.integration.test.ts',
      'apps/extension/src/content/selection/quick-edit-runtime/annotation.history.integration.test.ts',
      'apps/extension/src/content/selection/quick-edit-runtime/text-marker.test.ts',
    ])
  );
});

it('retains serialized pin and toolbar visibility write proof for the content session owner', async () => {
  const module = await importOwnerMap();
  const root = 'apps/extension/src/content/overlay/app/content-mode/state';
  expect(module.resolveMappedCoverageOwnerTests(`${root}/pin-session.ts`)).toEqual(
    expect.arrayContaining([`${root}/pin-session.test.ts`, `${root}/pin-session-writes.test.ts`])
  );
});

it.each(['core.stores.ts', 'upgrade/core.ts'])(
  'selects legacy-to-current upgrade consumers when %s changes',
  async (owner) => {
    const module = await importOwnerMap();
    const root = 'apps/extension/src/composition/persistence/infrastructure/indexed-db';
    expect(module.resolveMappedCoverageOwnerTests(`${root}/${owner}`)).toEqual(
      expect.arrayContaining([
        'apps/extension/src/composition/persistence/diagnostics/index.test.ts',
        'apps/extension/src/composition/persistence/projects/index.read-guards.test.ts',
        'apps/extension/src/composition/persistence/scenario/projects/assets.test.ts',
        'apps/extension/src/composition/persistence/scenario/projects/exports.test.ts',
        'apps/extension/src/composition/persistence/scenario/projects/project.test.ts',
        'apps/extension/src/composition/persistence/effect-bundles/index.test.ts',
        `${root}/upgrade/review-history.test.ts`,
        `${root}/upgrade/scenario-history.test.ts`,
        `${root}/upgrade/scenario-units.test.ts`,
      ])
    );
  }
);

it('selects the Review attachment adapter suites for the asset retention index', async () => {
  const module = await importOwnerMap();
  const owner = 'apps/extension/src/composition/persistence/assets/retention-index.ts';
  expect(module.resolveMappedCoverageOwnerTests(owner)).toEqual([
    'apps/extension/src/workflows/video-review/presentation-attachment.test.ts',
    'apps/extension/src/workflows/video-review/watermark-image.test.ts',
  ]);
});

it('selects the asset operations consumers', async () => {
  const module = await importOwnerMap();
  const owner = 'apps/extension/src/composition/persistence/assets/operations.ts';
  expect(module.resolveMappedCoverageOwnerTests(owner)).toEqual([
    'apps/extension/src/composition/persistence/asset-publication-recovery/maintenance.integration.test.ts',
    'apps/extension/src/composition/persistence/assets/private-source-retention.test.ts',
    'apps/extension/src/composition/persistence/vector-elements/backing.test.ts',
    'apps/extension/src/composition/persistence/vector-elements/library.test.ts',
    'apps/extension/src/workflows/sync-transfer/native-residency.test.ts',
    'apps/extension/src/workflows/video-review/presentation-attachment.test.ts',
    'apps/extension/src/workflows/video-review/watermark-image.test.ts',
  ]);
});

it.each(['en', 'ru'])('selects exact product proof for the %s catalog data', async (locale) => {
  const module = await importOwnerMap();
  const files = module.resolveMappedCoverageOwnerTests(
    `apps/extension/src/platform/i18n/catalogs/${locale}.json`
  );
  expect(files).toHaveLength(14);
  expect(files).toContain('apps/extension/src/platform/i18n/catalog-reader.test.ts');
  expect(files).toContain('apps/extension/src/platform/i18n/catalog-store.test.ts');
  expect(files).toContain('apps/extension/src/platform/i18n/catalog-transport.test.ts');
  expect(files).toContain('apps/extension/src/platform/i18n/locale/state.test.ts');
  expect(files).toContain('apps/extension/src/content/runtime/shim/launcher.test.ts');
  expect(files.every((file) => file.startsWith('apps/extension/src/'))).toBe(true);
  expect(
    module.resolveMappedCoverageOwnerTests('apps/extension/src/platform/i18n/catalogs/de.json')
  ).toEqual([]);
});

it.each([
  { paths: [], rule: 'focused-coverage-owner-mapping-data-files' },
  { paths: ['data/en.json', 'data/en.json'], rule: 'focused-coverage-owner-mapping-data-files' },
  { paths: ['data/missing.json'], rule: 'focused-coverage-owner-mapping-missing-data-file' },
  { paths: ['data/*.json'], rule: 'focused-coverage-owner-mapping-data-path' },
  { paths: ['data/en.ts'], rule: 'focused-coverage-owner-mapping-data-path' },
  { paths: ['data/theme.css'], rule: 'focused-coverage-owner-mapping-data-path' },
  { paths: ['data/theme.js'], rule: 'focused-coverage-owner-mapping-data-path' },
  { paths: ['apps/extension/src/view.ts'], rule: 'focused-coverage-owner-mapping-data-path' },
  {
    paths: ['packages/ui/src/default-colors/other.constants.ts'],
    rule: 'focused-coverage-owner-mapping-data-path',
  },
  {
    paths: ['packages/ui/src/default-colors/constants.test.ts'],
    rule: 'focused-coverage-owner-mapping-data-path',
  },
  { paths: ['apps/extension/src/theme.d.ts'], rule: 'focused-coverage-owner-mapping-data-path' },
  { paths: ['packages/ui/src/styles/*.css'], rule: 'focused-coverage-owner-mapping-data-path' },
  {
    paths: ['packages/ui/src/default-colors/../default-colors/constants.ts'],
    rule: 'focused-coverage-owner-mapping-data-path',
  },
  { paths: ['data/../en.json'], rule: 'focused-coverage-owner-mapping-data-path' },
])('rejects invalid data proof targets: $paths', async ({ paths, rule }) => {
  const root = createTempRoot('focused-data-target-');
  writeFile(root, 'data/en.json', '{}');
  writeFile(root, 'data/en.ts', 'export const value = 1;');
  writeFile(root, 'data/owner.test.ts', 'export const test = 1;');
  const violations = await withCwd(root, async () => {
    const module = await importOwnerMap();
    return module.collectFocusedCoverageOwnerMappingViolations({
      mappings: [
        {
          owner: 'catalog-data',
          productionDataFiles: paths,
          allowMissingProductionTarget: true,
          reason: 'Exact data proof does not bypass missing input validation.',
          testFiles: ['data/owner.test.ts'],
        },
      ],
    });
  });
  expect(violations).toContainEqual(expect.objectContaining({ rule }));
});

it('requires exactly one mapping target kind without treating JSON as covered code', async () => {
  const root = createTempRoot('focused-data-target-kind-');
  writeFile(root, 'data/en.json', '{}');
  writeFile(root, 'data/owner.test.ts', 'export const test = 1;');
  const results = await withCwd(root, async () => {
    const module = await importOwnerMap();
    const base = {
      owner: 'catalog-data',
      reason: 'Data proof stays distinct from code coverage eligibility.',
      testFiles: ['data/owner.test.ts'],
    };
    return {
      data: module.collectFocusedCoverageOwnerMappingViolations({
        mappings: [{ ...base, productionDataFiles: ['data/en.json'] }],
      }),
      ambiguous: module.collectFocusedCoverageOwnerMappingViolations({
        mappings: [
          { ...base, productionDataFiles: ['data/en.json'], productionFile: 'data/en.json' },
        ],
      }),
      code: module.collectFocusedCoverageOwnerMappingViolations({
        mappings: [{ ...base, productionFile: 'data/en.json' }],
      }),
    };
  });
  expect(results.data).toEqual([]);
  expect(results.ambiguous).toContainEqual(
    expect.objectContaining({ rule: 'focused-coverage-owner-mapping-target' })
  );
  expect(results.code).toContainEqual(
    expect.objectContaining({ rule: 'focused-coverage-owner-mapping-non-coverage-production-file' })
  );
});

it('keeps existing layer contract proof when adjacent publication proof is added', async () => {
  const { resolveLocalFocusedCoverageOwnerTests } =
    await import('./focused-coverage-owner-tests.mjs');
  const root = 'apps/extension/src/editor/controller';
  expect(resolveLocalFocusedCoverageOwnerTests(`${root}/core/controller-layer-actions.ts`)).toEqual(
    expect.arrayContaining([
      `${root}/core/controller-layer-actions.test.ts`,
      `${root}/core/controller.instance-delegation.test.ts`,
    ])
  );
  expect(
    resolveLocalFocusedCoverageOwnerTests(`${root}/public-api/layer-selection-actions.ts`)
  ).toEqual(
    expect.arrayContaining([
      `${root}/core/controller-layer-actions.test.ts`,
      `${root}/public-api/layer-selection-actions.test.ts`,
      `${root}/public-api/actions.coverage.test.ts`,
      `${root}/public-api/actions.callbacks.coverage.test.ts`,
    ])
  );
});

it('retains raster and vector resource publication proof for the document codec owner', async () => {
  const module = await importOwnerMap();
  const root = 'apps/extension/src/composition/persistence';
  expect(module.resolveMappedCoverageOwnerTests(`${root}/document-assets/codec.ts`)).toEqual(
    expect.arrayContaining([
      `${root}/document-assets/codec.test.ts`,
      `${root}/document-assets/codec.vector-elements.test.ts`,
      `${root}/document-assets/ownership.test.ts`,
      `${root}/image-aggregates/mutations.test.ts`,
      `${root}/image-aggregates/mutations.reused-assets.test.ts`,
      `${root}/image-aggregates/mutations.root-lifecycle.test.ts`,
      `${root}/image-aggregates/mutations.vector-assets.test.ts`,
    ])
  );
});

it('selects native lifetime and delayed acknowledgement proof for Image source restore', async () => {
  const module = await importOwnerMap();
  expect(
    module.resolveMappedCoverageOwnerTests(
      'apps/extension/src/editor/document/page-session/index.ts'
    )
  ).toEqual(
    expect.arrayContaining([
      'apps/extension/src/editor/document/page-session/index.test.ts',
      'apps/extension/src/editor/shell/page/runtime.bootstrap.test.ts',
      'apps/extension/src/composition/persistence/image-aggregates/mutations.history.integration.test.ts',
      'apps/extension/src/editor/document/session-autosave/durable-history.test.ts',
    ])
  );
});

it('selects local acceptance, publication recovery and native purge proof for the review session', async () => {
  const module = await importOwnerMap();
  const root = 'apps/extension/src/workflows/video-review';
  expect(module.resolveMappedCoverageOwnerTests(`${root}/session.ts`)).toEqual(
    expect.arrayContaining([
      `${root}/session-buffer-autosave.test.ts`,
      `${root}/session.project-purge.test.ts`,
      `${root}/session.autosave.test.ts`,
      `${root}/session.checkpoint-publication.test.ts`,
      `${root}/session.checkpoint-receipt.test.ts`,
    ])
  );
});

it('selects snapshot acknowledgement, retry and late ACK proof for the review writer', async () => {
  const module = await importOwnerMap();
  expect(
    module.resolveMappedCoverageOwnerTests(
      'apps/extension/src/composition/persistence/review-workspaces/store.ts'
    )
  ).toEqual(
    expect.arrayContaining([
      'apps/extension/src/composition/persistence/review-workspaces/store-history-retention.test.ts',
      'apps/extension/src/workflows/video-review/session-buffer-autosave.test.ts',
      'apps/extension/src/workflows/video-review/session.autosave.test.ts',
    ])
  );
});

it.each([
  {
    owner: 'native checkpoint',
    production: 'apps/extension/src/composition/persistence/scenario/editing-history.ts',
    expected: [
      'apps/extension/src/composition/persistence/scenario/aggregate-checkpoint-write.test.ts',
      'apps/extension/src/composition/persistence/scenario/aggregate-mutations.identity.test.ts',
      'apps/extension/src/composition/persistence/scenario/aggregate-mutations.test.ts',
    ],
  },
  {
    owner: 'native unit storage',
    production: 'apps/extension/src/composition/persistence/scenario/storage-units.ts',
    expected: [
      'apps/extension/src/composition/persistence/scenario/aggregate-checkpoint-write.test.ts',
      'apps/extension/src/composition/persistence/scenario/aggregate-mutations.identity.test.ts',
      'apps/extension/src/composition/persistence/scenario/aggregate-mutations.test.ts',
      'apps/extension/src/composition/persistence/scenario/storage.test.ts',
    ],
  },
  {
    owner: 'page snapshot',
    production: 'apps/extension/src/scenario-editor/page-shell/runtime/use-state.ts',
    expected: [
      'apps/extension/src/scenario-editor/page-shell/ScenarioEditorPage.autosave.test.tsx',
      'apps/extension/src/scenario-editor/page-shell/ScenarioEditorPage.image-framing.test.tsx',
      'apps/extension/src/scenario-editor/page-shell/reader.test.tsx',
    ],
  },
])(
  'selects Scenario $owner consumers for runtime checkpoint activation',
  async ({ production, expected }) => {
    const module = await importOwnerMap();
    expect(module.resolveMappedCoverageOwnerTests(production)).toEqual(
      expect.arrayContaining(expected)
    );
  }
);

it('selects all four native publishers when the common editor history budget changes', async () => {
  const module = await importOwnerMap();
  expect(
    module.resolveMappedCoverageOwnerTests('apps/extension/src/features/editor-history/policy.ts')
  ).toEqual(
    expect.arrayContaining([
      'apps/extension/src/composition/persistence/image-aggregates/mutations.history.integration.test.ts',
      'apps/extension/src/composition/persistence/projects/history-publication.test.ts',
      'apps/extension/src/composition/persistence/scenario/aggregate-mutations.identity.test.ts',
      'apps/extension/src/composition/persistence/review-workspaces/store.test.ts',
    ])
  );
});

it('keeps source-style timeline changes on exact mounted gesture and commit proof', async () => {
  const module = await importOwnerMap();
  const { resolveLocalFocusedCoverageOwnerTests } =
    await import('./focused-coverage-owner-tests.mjs');
  const root = 'apps/extension/src/composition/video-review';
  const expected = [`${root}/timeline-selection.test.tsx`, `${root}/use-source-styles.test.tsx`];

  expect(module.resolveMappedCoverageOwnerTests(`${root}/source-style-timeline.tsx`)).toEqual(
    expected
  );
  expect(resolveLocalFocusedCoverageOwnerTests(`${root}/source-style-timeline.tsx`)).toEqual(
    expected
  );
});

it.each([
  [
    'focus-keyframe-panel.tsx',
    ['selected-properties.test.tsx', 'zoom-editor.test.tsx', 'zoom-inspector.test.tsx'],
  ],
  [
    'keyframe-markers.tsx',
    [
      'cursor-motion-editor.test.tsx',
      'keyframe-markers.test.tsx',
      'review-selection.integration.test.tsx',
      'use-review-selection.test.ts',
      'zoom-track.test.tsx',
    ],
  ],
] as const)('selects exact Gallery proof for %s', async (file, tests) => {
  const { resolveLocalFocusedCoverageOwnerTests } =
    await import('./focused-coverage-owner-tests.mjs');
  const root = 'apps/extension/src/composition/video-review';
  expect(resolveLocalFocusedCoverageOwnerTests(`${root}/${file}`)).toEqual(
    tests.map((test) => `${root}/${test}`)
  );
});

it('selects source-style retained-byte, retry and future-version admission proof for database migrations', async () => {
  const module = await importOwnerMap();
  const root = 'apps/extension/src/composition/persistence/infrastructure/indexed-db';

  expect(module.resolveMappedCoverageOwnerTests(`${root}/database-migrations.ts`)).toEqual(
    expect.arrayContaining([
      `${root}/schema-contracts.test.ts`,
      `${root}/core.stores.fixture.test.ts`,
      `${root}/source-style-admission.test.ts`,
      `${root}/upgrade/core.test.ts`,
      `${root}/upgrade/branch-integration.test.ts`,
    ])
  );
});

it('routes live tracking and source access to the inspector and protected frame tests', async () => {
  const { resolveMappedCoverageOwnerTests: tests } = await importOwnerMap();
  const review = 'apps/extension/src/composition/video-review';
  const workflow = 'apps/extension/src/workflows/video-review';
  const tracking = `${workflow}/track-region.test.ts`;
  expect(tests(`${review}/live-region-follow.tsx`)).toEqual(
    expect.arrayContaining([tracking, `${review}/annotation-shape-inspector.test.tsx`])
  );
  expect(tests(`${workflow}/source-access.ts`)).toEqual(
    expect.arrayContaining([
      tracking,
      'apps/extension/src/gallery/video-review/agent-output.test.ts',
    ])
  );
});

it('keeps track control request queue changes on exact mounted and persistence proof', async () => {
  const module = await importOwnerMap();
  const { resolveLocalFocusedCoverageOwnerTests } =
    await import('./focused-coverage-owner-tests.mjs');
  const review = 'apps/extension/src/composition/video-review';
  const workflow = 'apps/extension/src/workflows/video-review';
  const expected = [
    `${review}/annotation-effects-editor.test.tsx`,
    `${review}/review-selection.integration.test.tsx`,
    `${review}/timeline-binding.test.tsx`,
    `${review}/track-row.test.tsx`,
    `${review}/use-advanced.autosave.test.tsx`,
    `${review}/use-advanced.test.tsx`,
    'apps/extension/src/gallery/video-review/connected-edits.test.ts',
    `${workflow}/session-buffer-autosave.test.ts`,
    `${workflow}/session.autosave.test.ts`,
    `${workflow}/session.project-purge.test.ts`,
    `${workflow}/session.test.ts`,
  ];

  const file = `${review}/use-track-control-requests.ts`;
  expect(module.resolveMappedCoverageOwnerTests(file)).toEqual(expected);
  expect(resolveLocalFocusedCoverageOwnerTests(file)).toEqual(expected);
});
