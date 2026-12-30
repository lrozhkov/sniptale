import type { SettingsTransferDomainPayload } from '../../contracts/settings-transfer';
import { SETTINGS_TRANSFER_DOMAIN_IDS } from './registry';
import { parseViewportPresetCatalog } from '../../features/viewport-presets/parser';

export function isCompleteSettingsTransferBackup(args: {
  imported: Record<string, SettingsTransferDomainPayload>;
  current: Record<string, SettingsTransferDomainPayload>;
}): boolean {
  const viewport = asRecord(args.imported['capture.viewport-presets']?.data);
  if (!viewport || !parseViewportPresetCatalog(viewport['items'])) return false;
  return SETTINGS_TRANSFER_DOMAIN_IDS.every((domainId) => {
    const importedData = asRecord(args.imported[domainId]?.data);
    const currentData = asRecord(args.current[domainId]?.data);
    return (
      importedData !== null &&
      currentData !== null &&
      // A complete v1 backup from before interface palettes has no such field.
      Object.keys(currentData).every(
        (key) =>
          (domainId === 'interface.preferences' && key === 'palettes') ||
          Object.hasOwn(importedData, key)
      )
    );
  });
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
