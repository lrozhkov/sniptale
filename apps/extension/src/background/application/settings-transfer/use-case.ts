import { withSecretProtectionWriter } from '../../../composition/persistence/secret-protection/service';
import { createOutputFilename } from '../../../workflows/file-naming/index';
import { initDB } from '../../../composition/persistence/infrastructure/indexed-db/core';
import { runtimeInfo } from '@sniptale/platform/browser/runtime';
import type {
  SettingsTransferCommitReport,
  SettingsTransferInspection,
  SettingsTransferMessage,
  SettingsTransferTreeNode,
} from '../../../contracts/settings-transfer';
import { parseSettingsTransferPackageText } from '../../../contracts/settings-transfer';
import {
  applySettingsTransferDomains,
  collectSettingsTransferDynamicItems,
  collectSettingsTransferDependencies,
  readSettingsTransferSnapshot,
  readSettingsTransferImportSnapshot,
} from '../../../composition/persistence/settings-transfer';
import {
  runWithExclusivePersistenceMutationPermit,
  type PersistenceMutationPermit,
} from '../../../composition/persistence/infrastructure/mutation-barrier';
import {
  assertDurableSettingsTransferCatalogs,
  buildSettingsTransferPackage,
  buildExactRestoreDomainsBySelection,
  buildSettingsTransferTree,
  filterSettingsTransferDomainsBySelection,
  fingerprintPaletteAcceptance,
  fingerprintSettingsTransferDomains,
  hasInterfacePalettes,
  isCompleteSettingsTransferBackup,
  parseSettingsTransferDomains,
  planSettingsTransfer,
  replacesImportedPalettes,
  reviewImportedPalettes,
} from '../../../workflows/settings-transfer';

export async function executeSettingsTransferOperation(message: SettingsTransferMessage) {
  switch (message.operation) {
    case 'read-export-tree': {
      const snapshot = await readSettingsTransferSnapshot();
      return {
        tree: buildSettingsTransferTree(
          snapshot.dynamicItems,
          snapshot.dependencies,
          snapshot.domains
        ),
      };
    }
    case 'build-export-package': {
      const snapshot = await readSettingsTransferSnapshot();
      const tree = buildSettingsTransferTree(
        snapshot.dynamicItems,
        snapshot.dependencies,
        snapshot.domains
      );
      const built = buildSettingsTransferPackage({
        appVersion: readAppVersion(),
        domains: snapshot.domains,
        exportKind: message.exportKind,
        selectedNodeIds: message.selectedNodeIds,
        tree,
      });
      return {
        filename: await createOutputFilename({
          category: 'resources',
          type: `settings-${message.exportKind}`,
          extension: 'sniptale-settings.json',
        }),
        fileText: built.fileText,
      };
    }
    case 'inspect-import':
      return { inspection: await inspectSettingsTransfer(message.fileText) };
    case 'commit-import':
      return {
        report: await commitSettingsTransfer(message),
      };
  }
}

async function importContext(
  imported: ReturnType<typeof parseSettingsTransferDomains>,
  permit?: PersistenceMutationPermit
) {
  const withPalettes = hasInterfacePalettes(imported);
  const guarded = withPalettes ? await readSettingsTransferImportSnapshot(permit) : null;
  if (withPalettes && !guarded) throw new SettingsTransferStalePlanError();
  const current = guarded?.snapshot ?? (await readSettingsTransferSnapshot(permit));
  const currentDomains = parseSettingsTransferDomains(current.domains);
  const fingerprint = await fingerprintSettingsTransferDomains(
    currentDomains,
    guarded?.paletteIdentity
  );
  if (guarded && !(await guarded.isCurrent())) throw new SettingsTransferStalePlanError();
  return { currentDomains, fingerprint, locale: current.locale };
}

async function inspectSettingsTransfer(fileText: string): Promise<SettingsTransferInspection> {
  const transferPackage = parseSettingsTransferPackageText(fileText);
  const imported = parseSettingsTransferDomains(transferPackage.domains);
  const { currentDomains, fingerprint, locale } = await importContext(imported);
  const tree = buildSettingsTransferTree(
    collectSettingsTransferDynamicItems(imported, locale),
    collectSettingsTransferDependencies(imported),
    imported
  );
  const plan = planSettingsTransfer({
    current: currentDomains,
    imported,
    strategy: 'safe-merge',
  });
  assertDurableSettingsTransferCatalogs(
    Object.fromEntries(Object.keys(imported).map((domainId) => [domainId, plan.domains[domainId]!]))
  );
  const exactRestoreAvailable =
    transferPackage.exportKind === 'backup' &&
    isCompleteSettingsTransferBackup({ imported, current: currentDomains });
  if (exactRestoreAvailable) assertDurableSettingsTransferCatalogs(imported);
  return {
    fingerprint,
    package: { ...transferPackage, domains: imported },
    tree,
    conflicts: plan.conflicts,
    summary: plan.summary,
    exactRestoreAvailable,
  };
}

async function commitSettingsTransfer(
  message: Extract<SettingsTransferMessage, { operation: 'commit-import' }>
): Promise<SettingsTransferCommitReport> {
  const transferPackage = parseSettingsTransferPackageText(message.fileText);
  if (
    message.strategy === 'exact-restore' &&
    (transferPackage.exportKind !== 'backup' || !message.destructiveConfirmed)
  ) {
    throw new Error('Exact restore requires a complete backup and destructive confirmation');
  }
  const imported = parseSettingsTransferDomains(transferPackage.domains);
  await initDB();
  return withSecretProtectionWriter((admissionPermit) =>
    runWithExclusivePersistenceMutationPermit(async (permit) => {
      const { currentDomains, fingerprint, locale } = await importContext(imported, permit);
      if (fingerprint !== message.fingerprint) throw new SettingsTransferStalePlanError();
      if (
        message.strategy === 'exact-restore' &&
        (transferPackage.exportKind !== 'backup' ||
          !isCompleteSettingsTransferBackup({ imported, current: currentDomains }))
      ) {
        throw new Error('Exact restore requires a complete backup and destructive confirmation');
      }
      const tree = buildSettingsTransferTree(
        collectSettingsTransferDynamicItems(imported, locale),
        collectSettingsTransferDependencies(imported),
        imported
      );
      const allIds = tree.flatMap(flattenTreeIds);
      const selectedNodeIds = message.selectedNodeIds.length > 0 ? message.selectedNodeIds : allIds;
      const selected =
        message.strategy === 'exact-restore'
          ? buildExactRestoreDomainsBySelection({
              current: currentDomains,
              imported,
              selectedNodeIds,
              tree,
            })
          : filterSettingsTransferDomainsBySelection({
              domains: imported,
              selectedNodeIds,
              tree,
            });
      const plan = planSettingsTransfer({
        current: currentDomains,
        imported: selected,
        strategy: message.strategy,
        decisions: message.decisions,
      });
      const affectedDomains = Object.fromEntries(
        Object.keys(selected).map((domainId) => [domainId, plan.domains[domainId]!])
      );
      assertDurableSettingsTransferCatalogs(affectedDomains);
      const validatedDomains = parseSettingsTransferDomains(affectedDomains);
      // The merged domain can contain local siblings. Only a reviewed replacement starts a generation.
      const choice = { selectedNodeIds, strategy: message.strategy, decisions: message.decisions };
      const replacement = replacesImportedPalettes({ ...choice, conflicts: plan.conflicts })
        ? reviewImportedPalettes(imported)
        : null;
      const preferences = validatedDomains['interface.preferences']?.data;
      if (
        !replacement &&
        preferences &&
        typeof preferences === 'object' &&
        !Array.isArray(preferences)
      )
        delete preferences['palettes'];
      const acceptedPalettes = replacement?.warnings.length ? replacement.palettes : null;
      if (acceptedPalettes) {
        const expected = await fingerprintPaletteAcceptance({
          ...choice,
          package: { ...transferPackage, domains: imported },
          tree,
          fingerprint,
        });
        if (message.contrastAcceptance !== expected) {
          throw new Error('Unconfirmed palette replacement');
        }
      } else if ('contrastAcceptance' in message) {
        throw new Error('Unexpected palette acceptance');
      }
      await applySettingsTransferDomains({
        domains: validatedDomains,
        summary: plan.summary,
        permit,
        admissionPermit,
        ...(acceptedPalettes ? { acceptedPalettes } : {}),
      });
      return {
        ...plan.summary,
        status: 'committed' as const,
        strategy: message.strategy,
        appliedNodeIds: message.selectedNodeIds.length > 0 ? [...message.selectedNodeIds] : allIds,
      };
    })
  );
}

function flattenTreeIds(node: SettingsTransferTreeNode): string[] {
  return [node.id, ...node.children.flatMap((child) => flattenTreeIds(child))];
}

function readAppVersion(): string {
  try {
    return runtimeInfo.getManifest().version || '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export class SettingsTransferStalePlanError extends Error {}
