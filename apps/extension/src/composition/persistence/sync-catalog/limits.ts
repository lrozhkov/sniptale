/** Bound display and selection independently from the number of historical attempts. */
export const MAX_CATALOG_ROOTS = 10_000;
export const MAX_CATALOG_METADATA_BYTES = 64 * 1024 * 1024;
// Charge at least 512 bytes per physical entry, including tiny or malformed records.
// This bounds allocation for keys, sizes and object references before domain parsing.
export const MAX_CATALOG_HISTORY_ENTRIES = Math.floor(MAX_CATALOG_METADATA_BYTES / 512);

export const MAX_CATALOG_MANIFEST_BYTES = 4 * 1024 * 1024;
export const MAX_CATALOG_HISTORY_PARTS = 1024;
