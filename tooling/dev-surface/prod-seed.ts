import { createChromeMock } from '../test/harness/browser-mocks/browser-mocks.chrome';
import { ChromeEvent } from '../test/harness/browser-mocks/browser-mocks.shared';
import { attachHarnessStorageArea } from '../test/harness/browser-mocks/browser-mocks.storage';
import {
  DEFAULT_ACTIVE_TAB,
  createHarnessApiBehavior,
} from '../test/harness/browser-mocks/browser-mocks.types';

export const MAX_SEED_ARCHIVE_BYTES = 64 * 1024 * 1024;

const SEED_ARCHIVE_URL = '/__dev_surface/seed-archive';
const PROD_GALLERY_ROUTE = '/apps/extension/src/gallery/index.html';
const SHA256_DIGEST_PATTERN = /^(?:sha256:)?[a-f0-9]{64}$/u;

export interface ProdSeedConfig {
  archiveUrl: typeof SEED_ARCHIVE_URL;
  archiveDigest: string;
  locale: 'en' | 'ru';
  theme: 'light' | 'dark' | 'system';
  targetRoute: typeof PROD_GALLERY_ROUTE;
  manifest: Record<string, unknown> | null;
}

export interface ProdSeedStatus {
  status: 'preparing' | 'ready' | 'error';
  outcome: 'reopened' | 'imported' | null;
  selectedId: string | null;
  error: string | null;
}

export interface SeedGalleryCandidate {
  id: string;
  backupRootKey: string;
  legacySourceBackupRootKey?: string;
  kind: 'video-review' | 'video-media';
}

export interface SeedArchiveInspection {
  rootKeys: readonly string[];
  videoReviewRootKeys: readonly string[];
}

export interface SeedImportOutcome {
  committedRoots: readonly string[];
  skippedRoots: readonly string[];
}

export interface ProdSeedPorts {
  prepareAdapters(config: ProdSeedConfig): void;
  fetchArchive(url: string): Promise<Blob>;
  verifyDigest(blob: Blob, digest: string): Promise<void>;
  inspectArchive(blob: Blob): Promise<SeedArchiveInspection>;
  readGalleryInventory(): Promise<readonly SeedGalleryCandidate[]>;
  importArchiveSkip(blob: Blob): Promise<SeedImportOutcome>;
  redirect(url: string): void;
}

declare global {
  interface Window {
    __sniptaleProdSeed?: ProdSeedStatus;
  }
}

export class ProdSeedError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertSafeText(value: unknown, message: string): string {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > 1024 ||
    [...value].some((character) => character.charCodeAt(0) < 32)
  ) {
    throw new ProdSeedError(message);
  }
  return value;
}

/** Validate the server-provided seed configuration before fetching or mutating storage. */
export function parseProdSeedConfig(value: unknown): ProdSeedConfig {
  if (!isRecord(value)) {
    throw new ProdSeedError('Production seed configuration is invalid.');
  }
  if (value['archiveUrl'] !== SEED_ARCHIVE_URL) {
    throw new ProdSeedError('Production seed archive endpoint is invalid.');
  }
  const archiveDigest = assertSafeText(
    value['archiveDigest'],
    'Production seed archive digest is invalid.'
  );
  if (!SHA256_DIGEST_PATTERN.test(archiveDigest)) {
    throw new ProdSeedError('Production seed archive digest is invalid.');
  }
  if (value['targetRoute'] !== PROD_GALLERY_ROUTE) {
    throw new ProdSeedError('Production seed target route is invalid.');
  }
  const locale = value['locale'] ?? 'en';
  const theme = value['theme'] ?? 'dark';
  if (
    (locale !== 'en' && locale !== 'ru') ||
    (theme !== 'light' && theme !== 'dark' && theme !== 'system')
  ) {
    throw new ProdSeedError('Production seed locale or theme is unsupported.');
  }
  const manifest = isRecord(value['manifest']) ? value['manifest'] : null;
  return {
    archiveUrl: SEED_ARCHIVE_URL,
    archiveDigest,
    locale,
    theme,
    targetRoute: PROD_GALLERY_ROUTE,
    manifest,
  };
}

/** Build the canonical same-origin Gallery editor URL for a verified project ID. */
export function buildSeedTargetUrl(targetRoute: string, mediaId: string, origin: string): string {
  if (targetRoute !== PROD_GALLERY_ROUTE) {
    throw new ProdSeedError('Production seed target route is invalid.');
  }
  const safeId = assertSafeText(mediaId, 'Resolved project identity is invalid.');
  const url = new URL(targetRoute, origin);
  url.searchParams.set('mode', 'edit');
  url.searchParams.set('mediaId', safeId);
  return url.href;
}

/** Verify archive byte bounds and SHA-256 digest before inspecting or importing. */
export async function verifyProdSeedArchiveDigest(blob: Blob, digest: string): Promise<void> {
  if (blob.size <= 0 || blob.size > MAX_SEED_ARCHIVE_BYTES) {
    throw new ProdSeedError(
      'The configured seed archive size is outside the allowed bounds. Existing local data remains preserved.'
    );
  }
  const actual = Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())),
    (byte) => byte.toString(16).padStart(2, '0')
  ).join('');
  if (actual !== digest.replace(/^sha256:/u, '')) {
    throw new ProdSeedError(
      'The configured seed archive changed. Restart the server before importing it.'
    );
  }
}

function findMatchingCandidate(
  inventory: readonly SeedGalleryCandidate[],
  preferredReviewKeys: readonly string[],
  libraryKeys: readonly string[]
): SeedGalleryCandidate | null {
  const sorted = [...inventory].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  if (preferredReviewKeys.length > 0) {
    const preferredSet = new Set(preferredReviewKeys);
    return (
      sorted.find((item) => item.kind === 'video-review' && preferredSet.has(item.backupRootKey)) ??
      null
    );
  }
  const librarySet = new Set(libraryKeys);
  const exactReview = sorted.find(
    (item) => item.kind === 'video-review' && librarySet.has(item.backupRootKey)
  );
  if (exactReview) return exactReview;
  const canonicalLegacyReview = sorted.find(
    (item) =>
      item.kind === 'video-review' &&
      item.legacySourceBackupRootKey !== undefined &&
      librarySet.has(item.legacySourceBackupRootKey)
  );
  if (canonicalLegacyReview) return canonicalLegacyReview;
  return (
    sorted.find((item) => item.kind === 'video-media' && librarySet.has(item.backupRootKey)) ?? null
  );
}

/**
 * Map canonical Gallery media and readable video workspaces into seed candidates.
 * Linked V6 review roots keep their exact workspace aggregate identity; legacy source mapping
 * applies only when the workspace aggregate ID matches the canonical legacy quick-edit identity.
 */
export function buildSeedGalleryCandidates<
  TMedia extends {
    id: string;
    mimeType: string;
    savedIndependently?: boolean;
    lifecycle?: { trashedAt?: number };
  },
>(
  media: readonly TMedia[],
  reviews: readonly {
    aggregateId: string;
    sourceMediaId?: string;
  }[],
  resolveLegacyProjectId: (source: TMedia) => string
): SeedGalleryCandidate[] {
  const mediaById = new Map(media.map((entry) => [entry.id, entry]));
  const candidates: SeedGalleryCandidate[] = [];
  for (const workspace of reviews) {
    const sourceMedia = workspace.sourceMediaId
      ? mediaById.get(workspace.sourceMediaId)
      : undefined;
    const isCanonicalLegacy =
      sourceMedia !== undefined && workspace.aggregateId === resolveLegacyProjectId(sourceMedia);
    candidates.push({
      id: workspace.aggregateId,
      backupRootKey: `media:library-item:${workspace.aggregateId}`,
      ...(isCanonicalLegacy
        ? { legacySourceBackupRootKey: `media:library-item:${sourceMedia.id}` }
        : {}),
      kind: 'video-review',
    });
  }
  const visibleMedia = media.filter(
    (item) =>
      item.savedIndependently !== false &&
      item.lifecycle?.trashedAt === undefined &&
      item.mimeType.startsWith('video/')
  );
  for (const item of visibleMedia) {
    if (!candidates.some((candidate) => candidate.id === item.id)) {
      candidates.push({
        id: item.id,
        backupRootKey: `media:library-item:${item.id}`,
        kind: 'video-media',
      });
    }
  }
  return candidates;
}

/**
 * Inspect the verified seed archive, reopen an existing matching project from canonical storage
 * without overwriting, or import it once via canonical skip mode and redirect to the editor.
 */
export async function executeProdSeed(
  config: ProdSeedConfig,
  origin: string,
  ports: ProdSeedPorts
): Promise<{ outcome: 'reopened' | 'imported'; selectedId: string; targetUrl: string }> {
  ports.prepareAdapters(config);
  const blob = await ports.fetchArchive(config.archiveUrl);
  await ports.verifyDigest(blob, config.archiveDigest);
  const inspection = await ports.inspectArchive(blob);
  const libraryRootKeys = inspection.rootKeys.filter((key) =>
    key.startsWith('media:library-item:')
  );
  if (libraryRootKeys.length === 0) {
    throw new ProdSeedError(
      'The seed archive contains no Gallery project to open. Existing local data remains preserved.'
    );
  }

  const existingInventory = await ports.readGalleryInventory();
  const existing = findMatchingCandidate(
    existingInventory,
    inspection.videoReviewRootKeys,
    libraryRootKeys
  );
  if (existing) {
    const targetUrl = buildSeedTargetUrl(config.targetRoute, existing.id, origin);
    ports.redirect(targetUrl);
    return { outcome: 'reopened', selectedId: existing.id, targetUrl };
  }

  const restore = await ports.importArchiveSkip(blob);
  const restoredInventory = await ports.readGalleryInventory();
  const committedLibraryKeys = libraryRootKeys.filter((key) =>
    restore.committedRoots.includes(key)
  );
  const committedReviewKeys = inspection.videoReviewRootKeys.filter((key) =>
    restore.committedRoots.includes(key)
  );
  const selected = findMatchingCandidate(
    restoredInventory,
    committedReviewKeys.length > 0 ? committedReviewKeys : inspection.videoReviewRootKeys,
    committedLibraryKeys.length > 0 ? committedLibraryKeys : libraryRootKeys
  );
  if (!selected) {
    const requiredKeys =
      inspection.videoReviewRootKeys.length > 0 ? inspection.videoReviewRootKeys : libraryRootKeys;
    const skippedConflict = requiredKeys.some((key) => restore.skippedRoots.includes(key));
    throw new ProdSeedError(
      skippedConflict
        ? 'The seed project could not be opened because an existing item with the same identity ' +
            'is unavailable or in Trash. Existing local data remains preserved.'
        : 'The seed archive did not restore an openable Gallery video project. Existing local data remains preserved.'
    );
  }

  const targetUrl = buildSeedTargetUrl(config.targetRoute, selected.id, origin);
  ports.redirect(targetUrl);
  return { outcome: 'imported', selectedId: selected.id, targetUrl };
}

function installSeedChromeShim(manifest: Record<string, unknown> | null): void {
  const existingChrome = (window as typeof window & { chrome?: typeof chrome }).chrome;
  if (existingChrome?.runtime?.id && typeof existingChrome.runtime.getManifest === 'function') {
    return;
  }

  const runtimeOnMessage = new ChromeEvent<[unknown, unknown?, ((response?: unknown) => void)?]>();
  const tabsOnActivated = new ChromeEvent<[unknown]>();
  const tabsOnUpdated = new ChromeEvent<[number, unknown, unknown]>();
  const permissionsOnAdded = new ChromeEvent<[unknown]>();
  const permissionsOnRemoved = new ChromeEvent<[unknown]>();
  const apiBehavior = createHarnessApiBehavior({ runtimeFallback: 'typed-success' });
  let nextTabId = 2;

  const chromeMock = createChromeMock({
    runtimeOnMessage,
    tabsOnActivated,
    tabsOnUpdated,
    permissionsOnAdded,
    permissionsOnRemoved,
    controller: {
      getActiveTab: () => ({ ...DEFAULT_ACTIVE_TAB }),
      handleRuntimeSendMessage: async () => ({ success: true }),
      handleTabCreate: async (createProperties: chrome.tabs.CreateProperties) =>
        ({
          id: nextTabId++,
          url: createProperties.url ?? '',
        }) as chrome.tabs.Tab,
    },
    getBehavior: () => apiBehavior,
  });

  if (manifest) {
    Object.defineProperty(chromeMock.runtime, 'getManifest', {
      configurable: true,
      value: () => structuredClone(manifest),
    });
  }

  attachHarnessStorageArea(chromeMock.storage.local, 'local', chromeMock.storage.onChanged);
  attachHarnessStorageArea(chromeMock.storage.sync, 'sync', chromeMock.storage.onChanged);

  if (!existingChrome) {
    Object.defineProperty(window, 'chrome', {
      configurable: true,
      value: chromeMock,
    });
    return;
  }

  for (const [key, value] of Object.entries(chromeMock)) {
    Object.defineProperty(existingChrome, key, {
      configurable: true,
      value,
    });
  }
}

function prepareAdapters(config: ProdSeedConfig): void {
  document.documentElement.lang = config.locale;
  const resolvedTheme =
    config.theme === 'system'
      ? matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
      : config.theme;
  document.documentElement.dataset['theme'] = resolvedTheme;
  document.documentElement.style.colorScheme = resolvedTheme;
  installSeedChromeShim(config.manifest);
}

async function fetchArchive(url: string): Promise<Blob> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new ProdSeedError(
      'The configured seed archive is unavailable. Existing local data remains preserved.'
    );
  }
  return response.blob();
}

async function inspectArchive(blob: Blob): Promise<SeedArchiveInspection> {
  const { inspectMediaHubBackupV6 } =
    await import('../../apps/extension/src/workflows/media-hub-backup/v6/inspect');
  const { MediaBackupFailure } =
    await import('../../apps/extension/src/workflows/media-hub-backup');
  const inspection = await inspectMediaHubBackupV6(blob).catch((error: unknown) => {
    const category =
      error instanceof MediaBackupFailure
        ? `${error.phase}:${error.reason}`
        : 'archive-inspect-failed';
    throw new ProdSeedError(`${category}: Existing local data remains preserved.`);
  });
  const videoReviewRootKeys: string[] = [];
  if (inspection.linkedProjectKinds) {
    for (const [rootId, kind] of inspection.linkedProjectKinds.entries()) {
      if (kind === 'video-review') {
        videoReviewRootKeys.push(`media:library-item:${rootId}`);
      }
    }
  }
  return {
    rootKeys: inspection.rootKeys,
    videoReviewRootKeys,
  };
}

async function readGalleryInventory(): Promise<readonly SeedGalleryCandidate[]> {
  const [
    { listMediaLibrary },
    { legacyQuickEditProjectId },
    { listVideoWorkspaceSummaries },
    { readVideoWorkspace },
  ] = await Promise.all([
    import('../../apps/extension/src/composition/persistence/media-library'),
    import('../../apps/extension/src/composition/persistence/media-library/legacy-projects'),
    import('../../apps/extension/src/composition/persistence/review-workspaces/summaries'),
    import('../../apps/extension/src/composition/persistence/review-workspaces/store'),
  ]);
  const [media, reviews] = await Promise.all([
    listMediaLibrary({ includeProjectRetained: true }),
    listVideoWorkspaceSummaries(),
  ]);
  const readableWorkspaces: Array<{ aggregateId: string; sourceMediaId?: string }> = [];
  for (const item of reviews) {
    if (item.lifecycle.trashedAt !== undefined || item.unavailableReason || !item.source) continue;
    const snapshot = await readVideoWorkspace(item.aggregateId).catch(() => null);
    if (!snapshot) continue;
    readableWorkspaces.push({
      aggregateId: snapshot.workspace.aggregateId,
      ...(snapshot.workspace.sourceMediaId
        ? { sourceMediaId: snapshot.workspace.sourceMediaId }
        : {}),
    });
  }
  return buildSeedGalleryCandidates(media, readableWorkspaces, legacyQuickEditProjectId);
}

async function importArchiveSkip(blob: Blob): Promise<SeedImportOutcome> {
  const [{ importMediaHubBackup, MediaBackupFailure }, { readArchiveRestoreSession }] =
    await Promise.all([
      import('../../apps/extension/src/workflows/media-hub-backup'),
      import('../../apps/extension/src/composition/persistence/assets'),
    ]);
  const result = await importMediaHubBackup(blob, 'skip').catch((error: unknown) => {
    const category =
      error instanceof MediaBackupFailure
        ? `${error.phase}:${error.reason}`
        : error instanceof Error && error.name === 'AbortError'
          ? 'archive-import-aborted'
          : 'archive-import-failed';
    throw new ProdSeedError(`${category}: Existing local data remains preserved.`);
  });
  const session = await readArchiveRestoreSession(result.operationId);
  if (!session || session.status !== 'completed') {
    throw new ProdSeedError(
      'Seed archive import did not complete. Existing local data remains preserved.'
    );
  }
  return {
    committedRoots: session.committedRoots,
    skippedRoots: session.skippedRoots,
  };
}

/** Run the isolated one-click production seed page and redirect to the opened Gallery project. */
export async function startProdSeed(): Promise<void> {
  const status: ProdSeedStatus = {
    status: 'preparing',
    outcome: null,
    selectedId: null,
    error: null,
  };
  window.__sniptaleProdSeed = status;
  const feedback = document.getElementById('dev-surface-seed-status');
  const actions = document.getElementById('dev-surface-seed-actions');
  try {
    const response = await fetch('/__dev_surface/seed-config');
    if (!response.ok) {
      throw new ProdSeedError(
        'Production seed configuration is unavailable. Existing local data remains preserved.'
      );
    }
    const payload: unknown = await response.json();
    const config = parseProdSeedConfig(payload);
    if (feedback) {
      feedback.textContent =
        config.locale === 'ru'
          ? 'Проверка и импорт демонстрационного проекта…'
          : 'Checking and importing showcase project…';
    }
    const result = await executeProdSeed(config, location.origin, {
      prepareAdapters,
      fetchArchive,
      verifyDigest: verifyProdSeedArchiveDigest,
      inspectArchive,
      readGalleryInventory,
      importArchiveSkip,
      redirect: (url) => location.replace(url),
    });
    status.status = 'ready';
    status.outcome = result.outcome;
    status.selectedId = result.selectedId;
  } catch (error) {
    console.error('[dev-surface:seed] Preparation failed:', error);
    status.status = 'error';
    status.error =
      error instanceof ProdSeedError
        ? error.message
        : 'Production seed preparation failed. Existing local data remains preserved.';
    if (feedback) {
      feedback.textContent = status.error;
    }
    if (actions) {
      actions.hidden = false;
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.textContent = document.documentElement.lang === 'ru' ? 'Повторить' : 'Retry';
      retry.addEventListener('click', () => location.reload());
      const openGallery = document.createElement('a');
      openGallery.href = PROD_GALLERY_ROUTE;
      openGallery.textContent =
        document.documentElement.lang === 'ru' ? 'Открыть галерею' : 'Open Gallery';
      actions.replaceChildren(retry, openGallery);
    }
  }
}

if (
  typeof document !== 'undefined' &&
  document.querySelector('[data-sniptale-prod-seed]') !== null
) {
  void startProdSeed();
}
