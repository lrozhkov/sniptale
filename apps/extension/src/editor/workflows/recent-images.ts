import {
  getMediaLibraryEntry,
  getMediaThumbnail,
  listMediaLibrary,
} from '../../composition/persistence/media-library';
import {
  pickerMediaRows,
  pickerProjects,
  pickerSyncActive,
  preparePickerMedia,
  readPickerRemote,
} from '../../composition/library-preview/catalog';
import type { EditorStartSourceItem } from '../../ui/editor-start';
import { getAggregatePresentation } from '../../composition/persistence/aggregate-presentations';
import { formatDateTime, getCurrentLocale, translate, type AppLocale } from '../../platform/i18n';

/** Lists reusable image metadata for the start page and transient recent chooser. */
export async function listRecentEditorImages(
  detail: 'dimensions' | 'source' = 'dimensions',
  locale: AppLocale = getCurrentLocale()
): Promise<EditorStartSourceItem[]> {
  const [media, cards, active, projects] = await Promise.all([
    listMediaLibrary(),
    readPickerRemote(),
    pickerSyncActive(),
    typeof indexedDB === 'undefined'
      ? []
      : import('../../composition/persistence/image-workspaces/read').then((owner) =>
          owner.listImageWorkspaceProjectSummaries()
        ),
  ]);
  const images = pickerMediaRows(media, cards, active);
  const files = images
    .filter(
      (item) =>
        (item.kind === 'image' || item.kind === 'screenshot') &&
        item.lifecycle?.trashedAt === undefined
    )
    .map((item) => ({
      id: item.id,
      ...(item.folderItem && { folderItem: item.folderItem }),
      ...((item.remote || item.prepareNative) && {
        unavailable: !!item.remote?.conflict,
        prepare: (signal: AbortSignal) => preparePickerMedia(item, signal),
      }),
      title: item.filename,
      detail:
        detail === 'source'
          ? `${recentImageSource(item.sourceUrl, item.kind, locale)}\n${formatDateTime(
              item.updatedAt,
              { dateStyle: 'short', timeStyle: 'short' },
              locale
            )}`
          : [item.width, item.height].every((value) => typeof value === 'number')
            ? `${item.width} × ${item.height}`
            : '',
      updatedAt: item.updatedAt,
      ...(!item.folderItem && { thumbnailId: item.id }),
    }));
  const titles = new Map(media.map((item) => [item.id, item.filename]));
  const local = projects.filter((item) => item.lifecycle.trashedAt === undefined);
  const remote = pickerProjects(
    cards,
    'image-project',
    local.map((project) => project.aggregateId)
  );
  return [
    ...files,
    ...local.map((project) => ({
      id: project.aggregateId,
      folderItem: { kind: 'image-project' as const, id: project.aggregateId },
      title: project.name ?? titles.get(project.sourceMediaId) ?? project.aggregateId,
      detail:
        detail === 'source'
          ? formatDateTime(project.updatedAt, undefined, locale)
          : `${project.width} × ${project.height}`,
      updatedAt: project.updatedAt,
      async loadThumbnail(signal: AbortSignal) {
        const presentation = await getAggregatePresentation(
          { kind: 'image', id: project.aggregateId },
          { signal }
        );
        return presentation?.presentationRevision === project.revision
          ? presentation.thumbnailBlob
          : undefined;
      },
      async prepare(signal: AbortSignal) {
        const { readStoredImageWorkspace } =
          await import('../../composition/persistence/image-workspaces/read');
        const current = await readStoredImageWorkspace(project.aggregateId, { signal });
        if (
          current?.revision !== project.revision ||
          current.sourceMediaId !== project.sourceMediaId ||
          current.lifecycle?.trashedAt !== undefined
        )
          throw Error('Project changed');
        return project.aggregateId;
      },
    })),
    ...remote.map((item) => ({
      ...item,
      detail: translate(
        item.unavailable ? 'shared.libraryPicker.conflict' : 'shared.libraryPicker.remote',
        locale
      ),
    })),
  ];
}

function recentImageSource(url: string | null | undefined, kind: string, locale: AppLocale) {
  if (url) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.hostname;
    } catch {
      // Missing or invalid provenance uses the local source label.
    }
  }
  return translate(
    kind === 'screenshot' ? 'editor.recentImages.screenCapture' : 'editor.recentImages.file',
    locale
  );
}

/** Browsing a folder never reads an original to synthesize a missing thumbnail. */
export async function readRecentEditorThumbnail(id: string): Promise<Blob | undefined> {
  const entry = await getMediaLibraryEntry(id);
  if (!entry || entry.lifecycle?.trashedAt !== undefined) return undefined;
  const revision = entry.workspaceRevision ?? 0;
  const presentation = await getAggregatePresentation({ kind: 'image', id });
  const blob =
    (presentation?.presentationRevision === revision
      ? (presentation.previewBlob ?? presentation.thumbnailBlob)
      : undefined) ?? (await getMediaThumbnail(id))?.blob;
  const latest = await getMediaLibraryEntry(id);
  return latest &&
    latest.lifecycle?.trashedAt === undefined &&
    (latest.workspaceRevision ?? 0) === revision
    ? blob
    : undefined;
}
