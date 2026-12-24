import { useEffect, useState } from 'react';
import { ArrowUpRight, Files, FileAudio, FileImage, FileVideo, File } from 'lucide-react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { InspectorDisclosureView } from '../../../ui/compact-inspector-controls/disclosure';
import { translate } from '../../../platform/i18n';
import { formatBytes } from '../../../platform/i18n/format-bytes';
import { openGalleryPage } from '../../../platform/navigation/extension-pages';
import type { GalleryItem } from '../items';
import type { ProjectMaterial } from '../../../composition/persistence/media-library/project-materials';
import { subscribeToPreviewProjectUsageInvalidation } from '../../../composition/persistence/media-library/usage';

function Material({
  row,
  allowOpen,
  number,
}: {
  row: ProjectMaterial;
  allowOpen: boolean;
  number: number;
}) {
  const { mediaId, mimeType, role, state } = row;
  const Icon = mimeType?.startsWith('image/')
    ? FileImage
    : mimeType?.startsWith('audio/')
      ? FileAudio
      : mimeType?.startsWith('video/')
        ? FileVideo
        : File;
  const title = row.generatedName
    ? translate(
        mimeType?.startsWith('audio/')
          ? 'gallery.preview.materialAudio'
          : 'gallery.preview.materialImage'
      ) +
      ' ' +
      number
    : row.filename ||
      translate(
        role === 'background'
          ? 'gallery.preview.materialBackground'
          : role === 'icon'
            ? 'gallery.preview.materialIcon'
            : role === 'source'
              ? 'gallery.preview.materialSource'
              : 'gallery.preview.materialAttachment'
      );
  const detail = [
    row.filename && role === 'source' ? translate('gallery.preview.materialSource') : null,
    state === 'embedded'
      ? translate('gallery.preview.materialEmbedded')
      : state === 'trash'
        ? translate('gallery.preview.materialTrash')
        : state === 'missing'
          ? translate('gallery.preview.materialMissing')
          : null,
    mimeType?.split('/')[1]?.toUpperCase(),
    row.size !== undefined ? formatBytes(row.size, 2) : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const content = (
    <>
      <Icon size={16} className="shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 text-left">
        <span title={row.generatedName ? row.filename : undefined} className="block truncate">
          {title}
        </span>
        <span className="block text-xs text-[var(--sniptale-color-text-secondary)]">{detail}</span>
      </span>
    </>
  );
  return allowOpen && mediaId ? (
    <ProductActionButton
      tone="secondary"
      compact
      data-command-layout="multiline"
      className="gallery-preview-related [&>.sniptale-command-content]:w-full"
      onClick={() => void openGalleryPage({ mediaId })}
    >
      {content}
      <ArrowUpRight size={16} className="shrink-0" aria-hidden />
    </ProductActionButton>
  ) : (
    <div className="flex items-center gap-2 px-2 py-1.5 text-[13px]">{content}</div>
  );
}

export function ProjectMaterials({ item, trashMode }: { item: GalleryItem; trashMode: boolean }) {
  const [open, setOpen] = useState(false);
  const [revision, retry] = useState(0);
  const [rows, setRows] = useState<ProjectMaterial[] | 'loading' | 'failed'>('loading');
  const kind =
    item.type === 'image-project'
      ? 'image'
      : item.type === 'quick-edit-project'
        ? 'review'
        : item.type === 'video-project'
          ? 'video'
          : item.type === 'scenario'
            ? 'scenario'
            : null;
  const id = item.entityId;
  useEffect(() => {
    if (!open || !kind || !id) return;
    let current: AbortController;
    const refresh = () => {
      current?.abort();
      current = new AbortController();
      const { signal } = current;
      void import('../../../composition/persistence/media-library/project-materials')
        .then(({ listProjectMaterials }) => listProjectMaterials({ kind, id }, signal))
        .then((result) => {
          if (!signal.aborted) setRows(result);
        })
        .catch(() => {
          if (!signal.aborted) setRows('failed');
        });
    };
    setRows('loading');
    refresh();
    const unsubscribe = subscribeToPreviewProjectUsageInvalidation(refresh);
    return () => {
      current.abort();
      unsubscribe();
    };
  }, [open, kind, id, revision]);
  if (!id || !kind) return null;
  return (
    <InspectorDisclosureView
      dataUi="gallery.preview.projectMaterials"
      level="section"
      icon={Files}
      label={translate('gallery.preview.projectMaterials')}
      open={open}
      onOpenChange={setOpen}
      bodyClassName="gallery-preview-disclosure-body"
    >
      {rows === 'failed' ? (
        <div role="alert" className="text-xs">
          {translate('gallery.preview.materialsFailed')}
          <ProductActionButton compact tone="secondary" onClick={() => retry((r) => r + 1)}>
            {translate('common.actions.retry')}
          </ProductActionButton>
        </div>
      ) : rows === 'loading' || !rows.length ? (
        <p role="status" className="text-xs text-[var(--sniptale-color-text-secondary)]">
          {translate(
            rows === 'loading'
              ? 'gallery.preview.materialsLoading'
              : 'gallery.preview.materialsEmpty'
          )}
        </p>
      ) : (
        rows.map((row, index) => (
          <Material
            key={row.key}
            number={index + 1}
            row={row}
            allowOpen={!trashMode && import.meta.env.MODE !== 'standalone'}
          />
        ))
      )}
    </InspectorDisclosureView>
  );
}
