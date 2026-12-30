import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, it } from 'vitest';

const repoRoot = process.cwd();
const inventoryRoots = [
  'apps/extension/src/background/capture/native-app/persistence',
  'apps/extension/src/composition/persistence',
  'apps/extension/src/editor/objects/custom-shapes',
  'apps/extension/src/workflows/media-hub-backup/v6/root-publication',
] as const;
const delegatedMutationHelpers = new Set([
  'apps/extension/src/composition/persistence/aggregate-presentations/backup-restore.ts',
  // Advisory database commits are admitted by event-history.append's active caller permit.
  'apps/extension/src/composition/persistence/diagnostics/event-history-database.ts',
  'apps/extension/src/composition/persistence/editor-bootstrap/retention-cleanup.ts',
  'apps/extension/src/composition/persistence/effect-bundles/backup-restore.ts',
  // Each GL and animation writer delegates admission to runVisualCatalogMutation and awaits its transaction.
  'apps/extension/src/composition/persistence/effect-bundles/gl-presets.ts',
  'apps/extension/src/composition/persistence/effect-bundles/index.ts',
  // The catalog mutation owner acquires the domain lock or validates its caller's active permit.
  'apps/extension/src/composition/persistence/effect-bundles/preferences.ts',
  // Validates the caller's active permit before returning its transaction writer.
  'apps/extension/src/composition/persistence/effect-bundles/settings-transfer.ts',
  // Validates the active atomic permit from font-library/cleanup before reading templates and mutating.
  'apps/extension/src/composition/persistence/font-library/retention.ts',
  'apps/extension/src/composition/persistence/image-workspaces/backup-restore.ts',
  // Both projections write only through the admitted native versionchange transaction.
  'apps/extension/src/composition/persistence/infrastructure/indexed-db/deletion-index-migration.ts',
  'apps/extension/src/composition/persistence/infrastructure/indexed-db/draft-expiry-index.ts',
  // Installed only by admitted initDB; delegates writes to the caller's native transaction.
  'apps/extension/src/composition/persistence/infrastructure/indexed-db/indexed-row-projections.ts',
  // The v72 upgrade writes only through its caller's native upgrade transaction.
  'apps/extension/src/composition/persistence/infrastructure/indexed-db/legacy-library-projects-migration.ts',
  // The project-original index backfill writes only through its caller's native upgrade transaction.
  'apps/extension/src/composition/persistence/infrastructure/indexed-db/project-original-index-migration.ts',
  // Project saves supply both stores from their admitted native transaction.
  'apps/extension/src/composition/persistence/library-lifecycle/project-recordings.ts',
  // repairTemporaryProjectLifecycles admits all repair pages under its active permit.
  'apps/extension/src/composition/persistence/library-lifecycle/quick-edit-retention-repair.ts',
  'apps/extension/src/composition/persistence/projects/asset-references.ts',
  'apps/extension/src/composition/persistence/recordings/backup-restore.ts',
  // Facts update only the source store's admitted caller transaction.
  'apps/extension/src/composition/persistence/recordings/recording-events/facts.ts',
  // Recording publication writes only its caller's admitted transaction.
  'apps/extension/src/composition/persistence/recordings/recovery/publication.ts',
  // Recovery and cascade owners acquire mutation admission before requesting strict transactions.
  'apps/extension/src/composition/persistence/recordings/recovery/transaction.ts',
  // Duplicate writes a cover only inside runReviewWorkspaceWriteTransaction.
  'apps/extension/src/composition/persistence/review-workspaces/duplicate.ts',
  // Uses only the caller's transaction under its existing active mutation permit.
  'apps/extension/src/composition/persistence/review-workspaces/storage.ts',
  // Projects only in the caller's native transaction; has no admission or commit authority.
  'apps/extension/src/composition/persistence/review-workspaces/index-projection.ts',
  // All mutations delegate to runReviewWorkspaceWriteTransaction (runWithIndexedDbMutation).
  'apps/extension/src/composition/persistence/review-workspaces/store.ts',
  // Reads and writes only the existing caller transaction; caller owns its active permit/commit/abort.
  'apps/extension/src/composition/persistence/scenario/storage.ts',
  // Appends only through the admitted domain transaction; the caller owns permit and commit/abort.
  'apps/extension/src/composition/persistence/sync-capture/capture.ts',
  // Uses only the caller's admitted transaction; the caller owns commit and abort.
  'apps/extension/src/composition/persistence/sync-capture/checkpoints.ts',
  // Requires the caller's active mutation permit before its delivery cursor transaction.
  'apps/extension/src/composition/persistence/sync-capture/queue-history.ts',
  'apps/extension/src/composition/persistence/video-preview-cache/database.ts',
  // VoiceHistoryOwner.mutate owns the active caller permit and awaits catalog transaction completion.
  'apps/extension/src/composition/persistence/voice-input-history/catalog.ts',
  'apps/extension/src/composition/persistence/web-snapshots/backup-restore.ts',
  // Called only from media root publication under its active mutation permit.
  'apps/extension/src/workflows/media-hub-backup/v6/root-publication/media-owner-release.ts',
  // Restore and checkpoint publication use runVisualCatalogMutation for their complete native transaction.
  'apps/extension/src/workflows/media-hub-backup/v6/root-publication/effect-bundle.ts',
]);
const indexedDbMutationPattern =
  /(?:\b(?:db|tx|store|cursor)|\b\w+Store)\.(?:put|delete|clear)\s*\(|\.transaction\([\s\S]{0,180}?["']readwrite["']/m;
const pageLocalStorageErasureFile =
  'apps/extension/src/composition/persistence/privacy-erasure/page-local-storage.ts';

function listProductionTypeScriptFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      return listProductionTypeScriptFiles(path);
    }
    return entry.name.endsWith('.ts') &&
      !entry.name.endsWith('.test.ts') &&
      !entry.name.endsWith('.test-support.ts')
      ? [path]
      : [];
  });
}

it('keeps every IndexedDB mutation leaf behind the persistent mutation barrier', () => {
  const mutationFiles = inventoryRoots
    .flatMap((root) => listProductionTypeScriptFiles(join(repoRoot, root)))
    .filter((path) => indexedDbMutationPattern.test(readFileSync(path, 'utf8')));
  const unguardedMutationFiles = mutationFiles
    .filter((path) => {
      const source = readFileSync(path, 'utf8');
      return (
        !source.includes('runWithIndexedDbMutation') &&
        !source.includes('runWithPersistenceMutationPermit')
      );
    })
    .map((path) => relative(repoRoot, path))
    .sort();

  expect(unguardedMutationFiles).toEqual([...delegatedMutationHelpers].sort());
});

it('keeps project duplication under the admitted Review write transaction', () => {
  const review = join(repoRoot, 'apps/extension/src/composition/persistence/review-workspaces');
  const duplicate = readFileSync(join(review, 'duplicate.ts'), 'utf8');
  const writer = readFileSync(join(review, 'write-transaction.ts'), 'utf8');
  expect(duplicate).toContain('runReviewWorkspaceWriteTransaction(lifecyclePermit, async (tx) =>');
  expect(duplicate).not.toMatch(/\.transaction\s*\(/u);
  expect(writer).toContain('await runWithIndexedDbMutation(async (db) =>');
  expect(writer).toContain('await execute(tx, physicalDelete)');
});

it('commits project assets and their media rows inside one admitted transaction', () => {
  const source = readFileSync(
    join(repoRoot, 'apps/extension/src/composition/persistence/projects/asset-publication.ts'),
    'utf8'
  );

  expect(source).not.toContain('upsertMediaEntry');
  expect(source).toContain(
    'args.storeName,\n        MEDIA_LIBRARY_STORE,\n        ASSET_REFS_STORE'
  );
  expect(source).toContain('await domainStore.put(args.entry)');
  expect(source).toContain('await tx.objectStore(MEDIA_LIBRARY_STORE).put(mediaEntry)');
});

it('keeps the complete extension-page localStorage writer inventory behind the same barrier', () => {
  const files = listProductionTypeScriptFiles(join(repoRoot, 'apps/extension/src'));
  const localStorageMutationFiles = files
    .filter((path) =>
      /(?:localStorage|storage)\.(?:removeItem|setItem)\s*\(/.test(readFileSync(path, 'utf8'))
    )
    .map((path) => relative(repoRoot, path))
    .sort();

  expect(localStorageMutationFiles).toEqual([
    pageLocalStorageErasureFile,
    'apps/extension/src/editor/inspector/presets/view-mode.ts',
    'apps/extension/src/gallery/library/sidebar/disclosure-preferences.ts',
    'apps/extension/src/gallery/state/filter-preferences.ts',
    'apps/extension/src/platform/i18n/locale/state.ts',
    'apps/extension/src/settings/sections/general/interface-browser/content/context-menu-draft-recovery.ts',
    'apps/extension/src/ui/theme/preference-service.ts',
  ]);
  for (const path of localStorageMutationFiles.filter(
    (path) => path !== pageLocalStorageErasureFile
  )) {
    expect(readFileSync(join(repoRoot, path), 'utf8')).toMatch(
      /runWithPersist(?:enceMutationPermit|entDataErasureBarrier)/
    );
  }

  const cleanupSource = readFileSync(
    join(repoRoot, 'apps/extension/src/composition/persistence/privacy-erasure/cleanup.ts'),
    'utf8'
  );
  const offscreenHandlerSource = readFileSync(
    join(repoRoot, 'apps/extension/src/offscreen/runtime/privacy-erasure.ts'),
    'utf8'
  );
  expect(cleanupSource).toContain('runWithPersistentDataErasureBarrier');
  expect(cleanupSource).toContain('extensionPageLocalStorage');
  expect(offscreenHandlerSource).toContain('eraseExtensionPageLocalStorage');
});
