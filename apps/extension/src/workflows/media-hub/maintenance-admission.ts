/** Keep each housekeeping scope single-flight across extension contexts. */
export async function tryRunLibraryMaintenance(
  scope: 'gallery' | 'drafts',
  operation: () => Promise<void>
): Promise<boolean> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (!locks) {
    if (typeof chrome !== 'undefined') return false;
    await operation();
    return true;
  }
  return locks.request(
    scope === 'gallery' ? 'sniptale:library-maintenance' : 'sniptale:library-drafts',
    { mode: 'exclusive', ifAvailable: true },
    async (lock) => {
      if (!lock) return false;
      await operation();
      return true;
    }
  );
}
