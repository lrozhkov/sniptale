import { paletteWarnings, parseInterfacePalette } from '../../contracts/settings/interface-palette';
import {
  SettingsTransferPackageError,
  type SettingsTransferConflict,
  type SettingsTransferConflictDecision,
  type SettingsTransferDomainPayload,
  type SettingsTransferPackageV1,
  type SettingsTransferStrategy,
  type SettingsTransferTreeNode,
} from '../../contracts/settings-transfer';
import { fingerprintTransferValue } from './fingerprint';
import { asSettingsRecord } from './json-value';
import { closeSettingsTransferSelection, flattenSettingsTransferTree } from './selection';

export const INTERFACE_PALETTE_NODE_ID = 'interface.preferences.palettes';

interface ImportChoice {
  strategy: SettingsTransferStrategy;
  selectedNodeIds: readonly string[];
  decisions: Readonly<Record<string, SettingsTransferConflictDecision>>;
}

/** Recheck the portable pair, including dormant edits, before presenting or accepting it. */
export function reviewImportedPalettes(domains: Record<string, SettingsTransferDomainPayload>) {
  const preferences = asSettingsRecord(domains['interface.preferences']?.data);
  if (!Object.hasOwn(preferences, 'palettes')) return null;
  const palettes = parseInterfacePalette(preferences['palettes']);
  if (!palettes) {
    throw new SettingsTransferPackageError('invalid-package', 'Invalid interface palettes');
  }
  return { palettes, warnings: paletteWarnings(palettes) };
}

/** Safe merge keeps an identical pair. Explicit overwrite and restore replace its generation. */
export function replacesImportedPalettes(
  args: ImportChoice & { conflicts: readonly Pick<SettingsTransferConflict, 'id'>[] }
): boolean {
  const id = INTERFACE_PALETTE_NODE_ID;
  if (args.selectedNodeIds.length && !args.selectedNodeIds.includes(id)) return false;
  if (args.strategy === 'exact-restore') return true;
  return (
    args.decisions[id] !== 'keep-local' &&
    (args.strategy === 'overwrite-matching' ||
      args.conflicts.some((conflict) => conflict.id === id))
  );
}

/** Bind the explicit choice to the checked file, effective selection and destination version. */
export function fingerprintPaletteAcceptance(
  args: ImportChoice & {
    package: SettingsTransferPackageV1;
    tree: readonly SettingsTransferTreeNode[];
    fingerprint: string;
  }
): Promise<string> {
  const ids = args.selectedNodeIds.length
    ? args.selectedNodeIds
    : flattenSettingsTransferTree(args.tree).map((node) => node.id);
  return fingerprintTransferValue({
    purpose: 'settings-transfer.palette-contrast',
    package: args.package,
    fingerprint: args.fingerprint,
    strategy: args.strategy,
    selectedNodeIds: closeSettingsTransferSelection(ids, args.tree),
    decisions: args.decisions,
  });
}
