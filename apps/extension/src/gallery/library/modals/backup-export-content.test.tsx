// @vitest-environment jsdom

import { act, type KeyboardEventHandler, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type {
  MediaHubBackupExportOptions,
  MediaHubLocalBackupSummary,
} from '../../../workflows/media-hub-backup/index';

const { modalFramePropsMock, translateMock } = vi.hoisted(() => ({
  modalFramePropsMock: vi.fn(),
  translateMock: vi.fn((key: string) => key),
}));

vi.mock('../../../platform/i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../platform/i18n')>();
  return {
    includeDrafts: false,
    ...actual,
    translate: translateMock,
  };
});

vi.mock('./frame', () => ({
  GalleryModalFrame: (props: {
    children: ReactNode;
    onClose: () => void;
    title: ReactNode;
    labelledBy?: string;
    onKeyDown?: KeyboardEventHandler<HTMLDivElement>;
  }) => {
    modalFramePropsMock(props);
    return (
      <div
        data-ui="test.modal-frame"
        role="dialog"
        aria-labelledby={props.labelledBy}
        onKeyDown={props.onKeyDown}
      >
        <button type="button" onClick={props.onClose}>
          close
        </button>
        <div>{props.title}</div>
        {props.children}
      </div>
    );
  },
}));

import {
  emptyFolderSnapshot,
  indexFolders,
  type FolderSnapshot,
} from '../../../features/media-hub/folders/model';
import type { GalleryFolders } from '../../state/useGalleryFolders';
import { GalleryFolderContext, type FolderView } from '../folders/navigation';
import { createMediaItem } from '../test-support/items';
import { BackupExportModalContent } from './backup-export-content';
import type { BackupExportModalProps } from './types';
import en from '../../../platform/i18n/catalogs/en.json';
import ru from '../../../platform/i18n/catalogs/ru.json';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function createExportOptions(
  overrides: Partial<MediaHubBackupExportOptions> = {}
): MediaHubBackupExportOptions {
  return {
    ...overrides,
    includeDrafts: overrides.includeDrafts ?? false,
    includeSourceMetadata: overrides.includeSourceMetadata ?? true,
    includeTelemetry: overrides.includeTelemetry ?? true,
    includeWebSnapshots: overrides.includeWebSnapshots ?? true,
    scope: overrides.scope ?? 'all',
  };
}

function createLocalSummary(): MediaHubLocalBackupSummary {
  return {
    approximateSizeBytes: 4096,
    folderCount: 17,
    assetCount: 5,
    draftCount: 0,
    dataClasses: {
      drafts: false,
      mediaAssets: true,
      recordings: true,
      savedViews: true,
      scenarioProjects: true,
      sourceMetadata: true,
      telemetry: true,
      thumbnails: true,
      videoProjects: true,
      webSnapshots: true,
    },
    recordingCount: 3,
    savedViewCount: 2,
    scenarioProjectCount: 1,
    selectedCount: 0,
    sourceMetadataCount: 4,
    thumbnailCount: 5,
    videoProjectCount: 1,
    webSnapshotCount: 2,
  };
}

function createSupportBundleSummary(): MediaHubLocalBackupSummary {
  return {
    ...createLocalSummary(),
    approximateSizeBytes: 1024,
    sourceMetadataCount: 0,
    webSnapshotCount: 0,
  };
}

function findButton(label: string): HTMLButtonElement {
  const button = Array.from(container?.querySelectorAll('button') ?? []).find((candidate) =>
    candidate.textContent?.includes(label)
  );
  if (!button) {
    throw new Error(`Expected button ${label}`);
  }

  return button;
}

function renderBackupExportModal(args: {
  view?: FolderView;
  isExporting?: boolean;
  onClose?: () => void;
  onExport?: (options: MediaHubBackupExportOptions) => Promise<void>;
  onInspect?: (options: MediaHubBackupExportOptions) => Promise<MediaHubLocalBackupSummary>;
  options?: MediaHubBackupExportOptions;
  summary?: MediaHubLocalBackupSummary | null;
  omittedRootCount?: number;
  preparation?: BackupExportModalProps['preparation'];
}) {
  const onClose = args.onClose ?? vi.fn();
  const onExport = args.onExport ?? vi.fn(async () => undefined);
  const onInspect =
    args.onInspect ??
    vi.fn(async (options: MediaHubBackupExportOptions) =>
      options.includeSourceMetadata ? createLocalSummary() : createSupportBundleSummary()
    );

  act(() => {
    root?.render(
      <GalleryFolderContext.Provider value={args.view ?? null}>
        <BackupExportModalContent
          options={args.options ?? createExportOptions()}
          summary={args.summary === undefined ? createLocalSummary() : args.summary}
          {...(args.isExporting === undefined ? {} : { isExporting: args.isExporting })}
          {...(args.omittedRootCount === undefined
            ? {}
            : { omittedRootCount: args.omittedRootCount })}
          {...(args.preparation === undefined ? {} : { preparation: args.preparation })}
          onClose={onClose}
          onExport={onExport}
          onInspect={onInspect}
        />
      </GalleryFolderContext.Provider>
    );
  });

  return { onClose, onExport, onInspect };
}

beforeEach(() => {
  vi.clearAllMocks();
  translateMock.mockImplementation((key: string) => key);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

it('renders backup disclosure counts and requires an explicit export click', async () => {
  const { onExport } = renderBackupExportModal({});

  expect(modalFramePropsMock).toHaveBeenCalledWith(
    expect.objectContaining({ title: 'gallery.backupExportModal.title' })
  );
  expect(container?.textContent).toContain('gallery.folders.folders');
  expect(container?.textContent).toContain('17');
  expect(container?.textContent).toContain('gallery.backupExportModal.classMedia');
  expect(container?.textContent).toContain('gallery.backupExportModal.classTelemetry');
  expect(container?.textContent).toContain('gallery.backupExportModal.classSavedViews');
  expect(container?.textContent).toContain('5');
  expect(container?.textContent).toContain('4');
  expect(container?.textContent).toContain('3');
  expect(container?.textContent).toContain('2');
  expect(onExport).not.toHaveBeenCalled();

  await act(async () => {
    findButton('gallery.backupExportModal.supportBundle').dispatchEvent(
      new MouseEvent('click', { bubbles: true })
    );
    await Promise.resolve();
    await Promise.resolve();
  });

  expect(container?.textContent).toContain('1 shared.bytes.kb');
  expect(container?.textContent).toContain('0');
  expect(container?.textContent).not.toContain('gallery.backupExportModal.supportBundle');

  await act(async () => {
    const draftsToggle = container?.querySelector<HTMLInputElement>('input[type="checkbox"]');
    draftsToggle?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await Promise.resolve();
  });

  expect(container?.textContent).toContain('gallery.backupExportModal.supportBundle');

  await act(async () => {
    findButton('gallery.backupExportModal.export').dispatchEvent(
      new MouseEvent('click', { bubbles: true })
    );
    await Promise.resolve();
  });

  expect(onExport).toHaveBeenCalledWith(
    expect.objectContaining({
      includeSourceMetadata: false,
      includeFolders: false,
      includeTelemetry: false,
      includeWebSnapshots: false,
    })
  );
});

it('updates individual privacy toggles and closes through the modal frame', async () => {
  const { onClose, onExport } = renderBackupExportModal({
    options: createExportOptions({
      scope: 'selected',
      selected: { mediaAssetIds: ['asset-1'], scenarioProjectIds: [], videoProjectIds: [] },
    }),
  });

  expect(container?.textContent).toContain('gallery.backupExportModal.scopeSelected');
  expect(
    Array.from(container?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? []).every(
      (checkbox) => checkbox.classList.contains('sniptale-checkbox')
    )
  ).toBe(true);
  expect(
    Array.from(container?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? []).every(
      (checkbox) => checkbox.closest('label')?.classList.contains('cursor-pointer')
    )
  ).toBe(true);

  await act(async () => {
    const telemetryToggle = container?.querySelectorAll('input[type="checkbox"]')[1];
    telemetryToggle?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    findButton('gallery.backupExportModal.export').dispatchEvent(
      new MouseEvent('click', { bubbles: true })
    );
    findButton('close').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await Promise.resolve();
  });

  expect(onExport).toHaveBeenCalledWith(expect.objectContaining({ includeTelemetry: false }));
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('keeps catalog confirmation and privacy changes metadata-only before downloading a full backup', async () => {
  const onInspect = vi.fn();
  const onExport = vi.fn(async () => undefined);
  const options = createExportOptions();
  act(() =>
    root?.render(
      <BackupExportModalContent
        options={options}
        summary={null}
        preparation={{
          binding: {
            provider: 'webdav',
            rootUrl: 'https://dav.example/',
            accountId: 'user',
            spaceId: 'space',
            connectionGeneration: 1,
            profileCreatedAt: 1,
          },
          authorization: { incarnation: '10000000-0000-4000-8000-000000000001', revision: 1 },
          missing: [
            {
              rootKind: 'video-project',
              rootId: 'remote',
              operationId: 'op',
              sourceDigest: 'a'.repeat(64),
            },
          ],
          nativeRootCount: 2,
          remoteBytesUpperBound: 4096,
        }}
        onInspect={onInspect}
        onExport={onExport}
        onClose={vi.fn()}
      />
    )
  );
  await act(async () => {
    const toggle = container!.querySelector('input[type="checkbox"]');
    if (!(toggle instanceof HTMLInputElement)) throw new Error('Privacy toggle missing.');
    toggle.click();
  });
  expect(onInspect).not.toHaveBeenCalled();
  expect(onExport).not.toHaveBeenCalled();
  expect(container?.textContent).toContain('gallery.backupExportModal.remotePreparation');
  expect(container?.textContent).toContain('gallery.backupExportModal.scopeAll');
  await act(async () => findButton('gallery.backupExportModal.downloadAndExport').click());
  expect(onExport).toHaveBeenCalledWith(expect.objectContaining({ includeDrafts: true }));
});

function preparation(missingCount: 0 | 1): NonNullable<BackupExportModalProps['preparation']> {
  return {
    binding: {
      provider: 'webdav',
      rootUrl: 'https://dav.example/',
      accountId: 'fixture',
      spaceId: 'space',
      connectionGeneration: 1,
      profileCreatedAt: 1,
    },
    authorization: { incarnation: '10000000-0000-4000-8000-000000000001', revision: 1 },
    missing: missingCount
      ? [
          {
            rootKind: 'video-project',
            rootId: 'remote',
            operationId: 'op',
            sourceDigest: 'a'.repeat(64),
          },
        ]
      : [],
    nativeRootCount: 0,
    remoteBytesUpperBound: missingCount ? 4096 : 0,
  };
}

it.each(['en', 'ru'] as const)(
  'does not describe a selected backup as the whole Library or promise a stale size in %s',
  async (locale) => {
    translateMock.mockImplementation((key: string) =>
      key === 'gallery.backupExportModal.remotePreparation'
        ? { en, ru }[locale].gallery.backupExportModal.remotePreparation
        : key === 'gallery.backupExportModal.nativePreparation'
          ? { en, ru }[locale].gallery.backupExportModal.nativePreparation
          : key
    );
    const selected = {
      mediaAssetIds: ['chosen-media'],
      scenarioProjectIds: ['chosen-scenario'],
      videoProjectIds: [],
    };
    const onInspect = vi.fn();
    const onExport = vi.fn(async () => undefined);
    const onClose = vi.fn();
    renderBackupExportModal({
      options: createExportOptions({ scope: 'selected', selected }),
      summary: null,
      preparation: preparation(0),
      onInspect,
      onExport,
      onClose,
    });
    expect(container?.textContent).toContain('gallery.backupExportModal.scopeSelected');
    expect(container?.textContent).not.toMatch(/local library|текущего каталога сервера/iu);
    expect(container?.textContent).not.toContain('shared.bytes.zero');
    expect(container?.textContent).not.toContain('gallery.backupExportModal.remoteRoots');
    expect(container?.textContent).not.toContain('gallery.backupExportModal.remoteSize');
    expect(container?.textContent).not.toMatch(
      /not included above|не включён в оценку|at most|не более/iu
    );
    expect(container?.textContent).toMatch(
      locale === 'en'
        ? /chosen items.*related files/iu
        : /выбранные материалы.*связанные с ними файлы/iu
    );
    expect(container?.textContent).toMatch(
      locale === 'en'
        ? /Missing files download after confirmation/iu
        : /Недостающие файлы.*после подтверждения/iu
    );
    expect(container?.textContent).toMatch(
      locale === 'en'
        ? /Cancellation keeps completed downloads/iu
        : /Отмена сохранит уже скачанные данные/iu
    );
    await act(async () => {
      const toggles = container!.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
      toggles[0]!.click();
      toggles[3]!.click();
    });
    expect(onInspect).not.toHaveBeenCalled();
    expect(onExport).not.toHaveBeenCalled();
    await act(async () => findButton('gallery.backupExportModal.downloadAndExport').click());
    expect(onExport).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        scope: 'selected',
        selected,
        includeDrafts: true,
        includeWebSnapshots: false,
      })
    );
    await act(async () => findButton('common.actions.cancel').click());
    expect(onClose).toHaveBeenCalledOnce();
    expect(onExport).toHaveBeenCalledOnce();
  }
);

it('keeps full-library confirmation honest after options change while the old preparation plan remains', async () => {
  const onInspect = vi.fn();
  const onExport = vi.fn(async () => undefined);
  const onClose = vi.fn();
  const oldPlan = preparation(1);
  renderBackupExportModal({
    options: createExportOptions(),
    summary: null,
    preparation: oldPlan,
    onInspect,
    onExport,
    onClose,
  });
  expect(container?.textContent).toContain('gallery.backupExportModal.scopeAll');
  await act(async () => findButton('gallery.backupExportModal.supportBundle').click());
  expect(container?.textContent).not.toContain('4 shared.bytes.kb');
  expect(container?.textContent).not.toContain('gallery.backupExportModal.remoteSize');
  expect(onInspect).not.toHaveBeenCalled();
  expect(onExport).not.toHaveBeenCalled();
  await act(async () => findButton('common.actions.cancel').click());
  expect(onClose).toHaveBeenCalledOnce();
  expect(onExport).not.toHaveBeenCalled();
});

it('shows omissions in the backup summary and the actual count after completion', () => {
  const opener = document.createElement('button');
  document.body.appendChild(opener);
  opener.focus();
  translateMock.mockImplementation((key) =>
    key === 'gallery.backupExportModal.omittedRoots' ? 'Skipped: {count}' : key
  );
  const summary = { ...createLocalSummary(), omittedRootCount: 1 };
  renderBackupExportModal({ summary });
  expect(container?.querySelector('[role="status"]')?.textContent).toBe('Skipped: 1');

  const { onClose, onInspect } = renderBackupExportModal({
    summary: null,
    omittedRootCount: 2,
  });
  expect(modalFramePropsMock).toHaveBeenLastCalledWith(
    expect.objectContaining({
      description: 'Skipped: 2',
    })
  );
  expect(onInspect).not.toHaveBeenCalled();
  expect(container?.querySelector('[role="heading"]')?.textContent).toBe(
    'gallery.backupExportModal.completed'
  );
  const footer = findButton('common.actions.close');
  const header = findButton('close');
  expect(document.activeElement).toBe(footer);
  act(() => footer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })));
  expect(document.activeElement).toBe(header);
  act(() =>
    header.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true })
    )
  );
  expect(document.activeElement).toBe(footer);
  act(() => footer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(onClose).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(opener);
  opener.remove();
});

it('disables export controls with a spinner while export is running and keeps cancel active', async () => {
  let resolveExport: (() => void) | null = null;
  const onExport = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        resolveExport = resolve;
      })
  );
  const onClose = vi.fn();
  renderBackupExportModal({ onClose, onExport });

  const exportButton = findButton('gallery.backupExportModal.export');
  const supportButton = findButton('gallery.backupExportModal.supportBundle');
  const cancelButton = findButton('common.actions.cancel');
  const checkboxes = Array.from(
    container?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? []
  );

  await act(async () => {
    exportButton.click();
    exportButton.click();
    await Promise.resolve();
  });

  expect(onExport).toHaveBeenCalledTimes(1);
  expect(exportButton.disabled).toBe(true);
  expect(exportButton.getAttribute('aria-busy')).toBe('true');
  expect(exportButton.querySelector('svg.animate-spin')).toBeTruthy();
  expect(supportButton.disabled).toBe(true);
  expect(cancelButton.disabled).toBe(false);
  expect(checkboxes.every((checkbox) => checkbox.disabled)).toBe(true);

  await act(async () => {
    cancelButton.click();
  });
  expect(onClose).toHaveBeenCalledTimes(1);

  await act(async () => {
    resolveExport?.();
    await Promise.resolve();
  });

  expect(exportButton.disabled).toBe(false);
  expect(exportButton.getAttribute('aria-busy')).toBeNull();
  expect(supportButton.disabled).toBe(false);
  expect(checkboxes.every((checkbox) => !checkbox.disabled)).toBe(true);
});

it('respects external isExporting state while keeping cancel available', () => {
  const onClose = vi.fn();
  const onExport = vi.fn(async () => undefined);
  renderBackupExportModal({ isExporting: true, onClose, onExport });

  const exportButton = findButton('gallery.backupExportModal.export');
  const supportButton = findButton('gallery.backupExportModal.supportBundle');
  const cancelButton = findButton('common.actions.cancel');
  const checkboxes = Array.from(
    container?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? []
  );

  expect(exportButton.disabled).toBe(true);
  expect(exportButton.getAttribute('aria-busy')).toBe('true');
  expect(exportButton.querySelector('svg.animate-spin')).toBeTruthy();
  expect(supportButton.disabled).toBe(true);
  expect(cancelButton.disabled).toBe(false);
  expect(checkboxes.every((checkbox) => checkbox.disabled)).toBe(true);

  act(() => {
    exportButton.click();
    cancelButton.click();
  });

  expect(onExport).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('removes all structural metadata from the support preset for a selected branch', async () => {
  const { onExport } = renderBackupExportModal({
    options: createExportOptions({
      scope: 'selected',
      selected: { mediaAssetIds: ['a'], scenarioProjectIds: [], videoProjectIds: [] },
      includeFolders: true,
      folderIds: ['sensitive'],
      folderRevision: 'private',
      folderItems: [{ kind: 'media', id: 'a' }],
    }),
  });
  expect(container?.textContent).toContain('gallery.folders.changed');
  expect(findButton('gallery.backupExportModal.export').disabled).toBe(true);
  await act(async () => findButton('gallery.backupExportModal.supportBundle').click());
  await act(async () => findButton('gallery.backupExportModal.export').click());
  expect(onExport).toHaveBeenCalledWith(expect.objectContaining({ includeFolders: false }));
  const options = vi.mocked(onExport).mock.calls[0]![0];
  expect(options).not.toHaveProperty('folderItems');
  expect(options).not.toHaveProperty('folderIds');
  expect(options).not.toHaveProperty('folderRevision');
});

it('shows only selected paths and empty descendants until the support preset removes them', async () => {
  const snapshot: FolderSnapshot = {
    ...emptyFolderSnapshot(),
    folders: [
      { tree: 'files', id: 'a', name: 'Selected branch', parentId: null, revision: '1' },
      { tree: 'files', id: 'b', name: 'Empty child', parentId: 'a', revision: '2' },
      { tree: 'files', id: 'c', name: 'Other branch', parentId: null, revision: '3' },
    ],
    placements: [{ item: { kind: 'media', id: 'photo' }, folderId: 'a', revision: '4' }],
  };
  renderBackupExportModal({
    view: {
      folders: { snapshot, index: indexFolders(snapshot) } as GalleryFolders,
      allItems: [
        createMediaItem({ id: 'photo', filename: 'selected.png' }),
        createMediaItem({ id: 'other', filename: 'unrelated.png' }),
      ],
      busy: false,
      query: '',
      open: vi.fn(),
      backup: vi.fn(),
    },
    options: createExportOptions({
      scope: 'selected',
      selected: { mediaAssetIds: ['photo'], scenarioProjectIds: [], videoProjectIds: [] },
      includeFolders: true,
      folderIds: ['a'],
      folderRevision: snapshot.revision,
      folderItems: [{ kind: 'media', id: 'photo' }],
    }),
  });
  expect(container?.textContent).toContain('Selected branch › Empty child');
  expect(container?.textContent).toContain('Selected branch › selected.png');
  expect(container?.textContent).not.toContain('Other branch');
  expect(container?.textContent).not.toContain('unrelated.png');
  await act(async () => findButton('gallery.backupExportModal.supportBundle').click());
  expect(container?.textContent).not.toContain('Selected branch');
});
