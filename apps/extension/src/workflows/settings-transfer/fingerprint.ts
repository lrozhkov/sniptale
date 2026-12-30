import type { SettingsTransferDomainPayload } from '../../contracts/settings-transfer';

export function fingerprintSettingsTransferDomains(
  domains: Record<string, SettingsTransferDomainPayload>,
  paletteIdentity?: string
): Promise<string> {
  return fingerprintTransferValue(
    paletteIdentity === undefined ? domains : { domains, paletteIdentity }
  );
}

/** Hash the canonical JSON representation before crossing the worker boundary. */
export async function fingerprintTransferValue(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(stableStringify(value));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  return `{${Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`)
    .join(',')}}`;
}
