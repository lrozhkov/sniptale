import { ImageEditorIcon } from '@sniptale/ui/editor-chrome';
import { useMediaThumbUrl } from './thumbnail-provider';
import {
  Globe2,
  AudioLines,
  BookOpen,
  Clapperboard,
  FileText,
  Image as ImageIcon,
  Library,
  Video,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { translate } from '../../../platform/i18n';
import type { FolderFilter } from '../types';
import { FOLDER_FILTER_KIND_MAP, SIDEBAR_FOLDERS } from '../constants';
import type { RecordingGroupMemberRole } from '../../../features/media-hub/recording-groups';
import { type GalleryItem, type GalleryItemKind } from '../items';
import { createMediaThumbFallbackItem } from './fallback-items';
import { formatDurationLabel } from '../../../composition/audio-recording/format';

/** Preserve the complete archive suffix on rename, but only show the file format. */
export function galleryFilenameParts(filename: string) {
  const archive = '.sniptale-page-package.zip';
  const dot = filename.lastIndexOf('.');
  const start = filename.toLowerCase().endsWith(archive) ? filename.length - archive.length : dot;
  const stem = start > 0 && dot < filename.length - 1 ? filename.slice(0, start) : filename;
  return {
    stem,
    suffix: filename.slice(stem.length),
    extension: stem === filename ? '' : filename.slice(dot),
  };
}

const GALLERY_THUMB_FALLBACK_CLASS_NAME =
  'flex h-full w-full items-center justify-center text-[var(--sniptale-color-text-secondary)]';

const GALLERY_THUMB_FALLBACK_SURFACE_CLASS_NAME = [
  'bg-[radial-gradient(circle_at_top,',
  'color-mix(in_srgb,var(--sniptale-color-accent-soft)_90%,transparent),',
  'color-mix(in_srgb,var(--sniptale-color-surface-panel)_60%,var(--sniptale-color-surface-canvas)_40%)_38%,',
  'var(--sniptale-color-surface-canvas))]',
].join('');

export const FOLDER_LABELS: Record<FolderFilter, string> = {
  get all() {
    return translate('gallery.preview.folderAll');
  },
  get audio() {
    return translate('gallery.preview.kindAudio');
  },
  get screenshot() {
    return translate('gallery.preview.folderScreenshot');
  },
  get recording() {
    return translate('gallery.preview.folderRecording');
  },
  get export() {
    return translate('gallery.preview.folderExport');
  },
  get 'web-snapshot'() {
    return translate('gallery.preview.folderWebSnapshot');
  },
  get scenario() {
    return translate('gallery.preview.folderScenario');
  },
  get 'video-project'() {
    return translate('gallery.preview.folderVideoProject');
  },
  get 'image-project'() {
    return translate('gallery.preview.folderImageProject');
  },
};

export function getGalleryFolderIcon(folder: FolderFilter) {
  if (folder === 'all') {
    return Library;
  }

  if (folder === 'scenario') {
    return BookOpen;
  }

  if (folder === 'export') {
    return FileText;
  }

  if (folder === 'web-snapshot') {
    return Globe2;
  }

  if (folder === 'image-project') {
    return ImageEditorIcon;
  }

  return getKindIcon(folder);
}

/** Resolves the item's category independently of the currently selected library filter. */
export function getGalleryItemFolder(item: Pick<GalleryItem, 'kind' | 'type'>): FolderFilter {
  if (item.type === 'image-project') return 'image-project';
  return (
    SIDEBAR_FOLDERS.find((folder) => {
      if (folder === 'all' || folder === 'image-project') return false;
      if (folder === 'scenario') return item.kind === 'scenario';
      return FOLDER_FILTER_KIND_MAP[folder].includes(item.kind);
    }) ?? 'all'
  );
}

export function getGalleryItemKindLabel(kind: GalleryItemKind): string {
  switch (kind) {
    case 'screenshot':
      return translate('gallery.preview.kindImage');
    case 'recording':
      return translate('gallery.preview.kindVideo');
    case 'export':
      return translate('gallery.preview.kindVideo');
    case 'audio':
      return translate('gallery.preview.kindAudio');
    case 'image':
      return translate('gallery.preview.kindImage');
    case 'video':
      return translate('gallery.preview.kindVideo');
    case 'video-project':
      return translate('gallery.preview.kindVideoProject');
    case 'scenario':
      return translate('gallery.preview.kindScenarioProject');
    case 'scenario-export':
      return translate('gallery.preview.kindScenarioExport');
    case 'web-archive':
      return translate('gallery.preview.kindWebSnapshot');
  }
}

export function getRecordingGroupRoleLabel(role: RecordingGroupMemberRole): string {
  switch (role) {
    case 'display':
      return translate('gallery.preview.recordingRoleDisplay');
    case 'webcam':
      return translate('gallery.preview.recordingRoleWebcam');
    case 'microphone':
      return translate('gallery.preview.recordingRoleMicrophone');
  }
}

export { formatDate } from './date';

export function getGalleryItemIcon(item: Pick<GalleryItem, 'kind' | 'type'>) {
  return item.type === 'image-project' ? getGalleryFolderIcon(item.type) : getKindIcon(item.kind);
}

export function getKindIcon(kind: GalleryItemKind) {
  switch (kind) {
    case 'recording':
    case 'export':
    case 'video':
      return Video;
    case 'video-project':
      return Clapperboard;
    case 'audio':
      return AudioLines;
    case 'scenario':
      return BookOpen;
    case 'scenario-export':
      return FileText;
    case 'web-archive':
      return Globe2;
    default:
      return ImageIcon;
  }
}

export function isImageKind(kind: GalleryItemKind): boolean {
  return kind === 'screenshot' || kind === 'image';
}

export function isVideoKind(kind: GalleryItemKind): boolean {
  return kind === 'recording' || kind === 'export' || kind === 'video' || kind === 'video-project';
}

type MediaThumbProps = {
  assetId?: string;
  deferUntilVisible?: boolean;
  fit?: 'contain' | 'cover';
  showProjectHint?: boolean;
  item?: GalleryItem;
  kind?: GalleryItemKind;
};

function useResolvedMediaThumbItem(props: MediaThumbProps): GalleryItem {
  const syntheticItemRef = useRef<GalleryItem | null>(null);
  const syntheticKeyRef = useRef<string | null>(null);

  if (props.item) {
    syntheticItemRef.current = null;
    syntheticKeyRef.current = null;
    return props.item;
  }

  const kind = props.kind ?? 'image';
  const id = props.assetId ?? 'thumb-item';
  const nextSyntheticKey = `${kind}:${id}`;

  if (syntheticKeyRef.current !== nextSyntheticKey || syntheticItemRef.current === null) {
    syntheticKeyRef.current = nextSyntheticKey;
    syntheticItemRef.current = createMediaThumbFallbackItem(kind, id);
  }

  return syntheticItemRef.current;
}

export function MediaThumb(props: MediaThumbProps) {
  const item = useResolvedMediaThumbItem(props);
  const deferUntilVisible =
    props.deferUntilVisible === true &&
    (item.type === 'scenario' ||
      item.type === 'video-project' ||
      item.type === 'quick-edit-project' ||
      item.type === 'remote-root');
  const visibilityRoot = useRef<HTMLDivElement>(null);
  const [visibility, setVisibility] = useState({ visible: false, epoch: 0 });
  const visible = !deferUntilVisible || visibility.visible;
  const epoch = deferUntilVisible ? visibility.epoch : 0;
  useEffect(() => {
    if (!deferUntilVisible) return;
    const root = visibilityRoot.current;
    if (!root) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisibility((current) => ({ visible: true, epoch: current.epoch + 1 }));
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const nextVisible = entries.some((entry) => entry.isIntersecting);
        setVisibility((current) =>
          current.visible === nextVisible
            ? current
            : { visible: nextVisible, epoch: current.epoch + 1 }
        );
      },
      { rootMargin: '300px 0px' }
    );
    observer.observe(root);
    return () => observer.disconnect();
  }, [deferUntilVisible]);

  const thumbUrl = useMediaThumbUrl(item, visible, epoch);
  const content = thumbUrl ? (
    <img
      src={thumbUrl}
      alt={translate('gallery.preview.thumbnailAlt')}
      className={`pointer-events-none h-full w-full ${
        item.kind === 'web-archive'
          ? 'object-cover object-top'
          : props.fit === 'contain'
            ? 'object-contain'
            : 'object-cover'
      }`}
      data-fit={props.fit ?? 'cover'}
    />
  ) : (
    <MediaThumbFallback item={item} showProjectHint={props.showProjectHint ?? true} />
  );

  return deferUntilVisible ? (
    <div
      ref={visibilityRoot}
      className="pointer-events-none h-full w-full"
      data-ui="gallery.thumb.visibility-root"
    >
      {content}
    </div>
  ) : (
    content
  );
}

function MediaThumbFallback(props: { item: GalleryItem; showProjectHint: boolean }) {
  const { item } = props;
  const Icon = getGalleryItemIcon(item);
  const isProject =
    item.type === 'scenario' ||
    item.type === 'video-project' ||
    item.type === 'quick-edit-project' ||
    item.type === 'remote-root';
  const isAudio = item.kind === 'audio';
  const duration =
    isAudio && item.duration !== null && Number.isFinite(item.duration) ? item.duration : null;
  return (
    <div
      className={[
        'pointer-events-none',
        GALLERY_THUMB_FALLBACK_CLASS_NAME,
        GALLERY_THUMB_FALLBACK_SURFACE_CLASS_NAME,
      ].join(' ')}
    >
      <div className="max-w-full space-y-1 px-2 text-center">
        <Icon
          className={
            isAudio
              ? 'mx-auto h-4 w-4 opacity-80'
              : isProject
                ? 'mx-auto h-6 w-6 opacity-80'
                : 'h-10 w-10 opacity-80'
          }
          aria-hidden="true"
        />
        {isAudio ? (
          <div data-ui="gallery.thumb.audio" className="min-w-0 space-y-1">
            <p className="line-clamp-2 break-words text-xs font-medium" title={item.filename}>
              {item.filename}
            </p>
            {duration !== null ? (
              <p className="text-[12px] tabular-nums">{formatDurationLabel(duration)}</p>
            ) : null}
          </div>
        ) : null}
        {props.showProjectHint && isProject ? (
          <p className="text-xs">{translate('gallery.preview.projectPreviewMissing')}</p>
        ) : null}
      </div>
    </div>
  );
}
