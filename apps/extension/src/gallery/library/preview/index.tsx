import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { ProjectMaterials } from './project-materials';
import { canEditVideo, canOpenReview } from '../review-target';
import { useGalleryFavicon } from '../use-gallery-favicon';
import { originalTarget } from './original';
import { ReviewProjectActions } from './review-actions';
import { useStandaloneNavigationBlock } from '../../../composition/video-review/standalone-navigation';
import { PreviewFloatingControl } from '../../../composition/library-preview/preview-floating-control';
import { ProductInput } from '@sniptale/ui/product-form-controls';
import { RemoteProjectActions } from './remote-project-actions';
import { NativeCacheActions } from './native-cache-actions';
import './preview.css';
import { BadgeCheck, Info, Pencil, Undo2 } from 'lucide-react';
import { InspectorDisclosureView } from '../../../ui/compact-inspector-controls/disclosure';
import { InspectorFieldClear } from '../../../ui/compact-inspector-controls/text-field';
import { hasGalleryKeyboardLayer } from '../keyboard/context';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { clearGalleryQuickEditUrl, setGalleryQuickEditUrl } from '../../platform/browser-driver';
import { VideoReview } from '../../../composition/video-review';
import { translate } from '../../../platform/i18n';
import { PreviewSourceField } from './source-field';
import {
  isGalleryMediaItem,
  isGalleryRemoteItem,
  isGalleryScenarioExportItem,
  isGalleryScenarioItem,
  isGalleryVideoProjectItem,
} from '../items';
import type { GalleryPreviewPresentation } from '../types';
import type { PreviewPanelProps } from './types';
import { hasPreviewBlob } from './resources';
import { PreviewInspectorControls } from './inspector-controls';
import { PreviewMedia } from './media';
import {
  PreviewActions,
  PreviewPromotionAction,
  PreviewMetadataCards,
  PreviewProjectUsage,
  PreviewReadFailure,
  PreviewTagEditor,
} from './sidebar-sections';
import {
  galleryFilenameParts,
  getGalleryItemKindLabel,
  formatDate,
  getGalleryFolderIcon,
  getGalleryItemFolder,
} from '../ui';

function isMetadataEditable(item: PreviewPanelProps['item']) {
  return (
    isGalleryMediaItem(item) ||
    item.type === 'quick-edit-project' ||
    isGalleryScenarioItem(item) ||
    (isGalleryScenarioExportItem(item) && item.format === 'html')
  );
}

function UnavailableProjectNotice({
  item,
  trashMode,
  onCreate,
}: Pick<PreviewPanelProps, 'item' | 'trashMode'> & {
  onCreate?: (() => void) | undefined;
}) {
  if (isGalleryVideoProjectItem(item) && !item.unavailableReason)
    return (
      <p
        className="rounded-[6px] border border-[var(--sniptale-color-border-soft)]
        bg-[var(--sniptale-color-field)] px-3 py-2 text-xs text-[var(--sniptale-color-text-secondary)]"
      >
        {translate('gallery.preview.legacyMontage')}
      </p>
    );
  if (
    (!isGalleryVideoProjectItem(item) && item.type !== 'quick-edit-project') ||
    !item.unavailableReason
  )
    return null;
  const reasonKey =
    item.unavailableReason === 'unsupported-engine1' ||
    item.unavailableReason === 'unsupported-version'
      ? 'gallery.preview.unavailableUnsupportedProject'
      : 'gallery.preview.unavailableInvalidProject';
  return (
    <div
      role="alert"
      className="space-y-2 rounded-[6px] border border-[var(--sniptale-color-danger)]
        bg-[var(--sniptale-color-danger-soft)] p-3 text-xs"
    >
      <p className="font-medium text-[var(--sniptale-color-text-primary)]">
        {translate(reasonKey)}
      </p>
      <p className="text-[var(--sniptale-color-text-secondary)]">
        {translate('gallery.preview.unavailableProjectRecovery')}
      </p>
      {item.type === 'quick-edit-project' &&
        item.unavailableReason === 'unsupported-version' &&
        !trashMode &&
        item.lifecycle?.trashedAt === undefined &&
        item.project.legacyOriginalId &&
        onCreate && (
          <ReviewProjectActions create id={item.project.legacyOriginalId} onOpen={onCreate} />
        )}
    </div>
  );
}

function PreviewPanelHeader(props: PreviewPanelProps & { pending?: boolean }) {
  const formatId = useId();
  const format =
    isGalleryMediaItem(props.item) || isGalleryScenarioExportItem(props.item)
      ? galleryFilenameParts(props.item.filename).extension
      : '';
  const isDraft = props.item.lifecycle?.storageClass === 'temporary';
  const projectRetainsOriginal =
    isGalleryMediaItem(props.item) && props.item.savedIndependently === false;
  const folder = getGalleryItemFolder(props.item);
  const CategoryIcon = getGalleryFolderIcon(folder);

  return (
    <div
      className="shrink-0 border-b border-[var(--sniptale-color-border-subtle)] pb-3"
      data-ui="gallery.preview.inspectorHeader"
    >
      <div className="min-w-0">
        <div className="-mt-1.5 flex min-h-9 min-w-0 items-center pr-20">
          {isGalleryRemoteItem(props.item) ? (
            <p className="truncate text-sm font-medium" title={props.item.filename}>
              {props.item.filename}
            </p>
          ) : (
            <div className="min-w-0 flex-1" inert={props.pending} aria-busy={props.pending}>
              <PreviewFilenameField
                key={props.item.id}
                item={props.item}
                filenameDraft={props.filenameDraft}
                onFilenameChange={props.onFilenameChange}
                trashMode={Boolean(props.trashMode)}
                reset={props.hasChanges ? props.onResetChanges : undefined}
                formatId={formatId}
              />
            </div>
          )}
        </div>
        <div
          className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs
          text-[var(--sniptale-color-text-secondary)]"
        >
          <div className="mr-auto flex min-w-0 items-center">
            <h2 className="flex min-w-0 items-center gap-1.5 text-xs font-normal">
              <CategoryIcon aria-hidden="true" className="size-3.5 shrink-0" />
              {props.item.type === 'image-project'
                ? translate('gallery.preview.imageProject')
                : getGalleryItemKindLabel(props.item.kind)}
            </h2>
            {format && (
              <span
                id={formatId}
                data-ui="gallery.preview.filenameExtension"
                className="gallery-format"
              >
                {format.slice(1)}
              </span>
            )}
          </div>
          <span>{formatDate(props.item.createdAt)}</span>
          {!props.trashMode &&
          !projectRetainsOriginal &&
          props.item.lifecycle?.storageClass === 'library' ? (
            <span
              title={translate('gallery.app.permanentStorage')}
              aria-label={translate('gallery.app.permanentStorage')}
              className="inline-flex items-center text-[var(--sniptale-color-text-secondary)]"
            >
              <BadgeCheck size={14} aria-hidden="true" />
            </span>
          ) : null}
          {projectRetainsOriginal ? <PreviewPromotionAction {...props} /> : null}
        </div>
        {isDraft && !props.trashMode ? (
          <div
            className="mt-1.5 grid grid-cols-[minmax(0,max-content)_auto] items-center justify-start gap-x-2
              text-xs font-medium text-[var(--sniptale-color-warning)]"
          >
            <span className="min-w-0 break-words">
              {props.item.expiresAt
                ? `${translate('gallery.app.draftExpires')} ${formatDate(props.item.expiresAt)}`
                : translate('gallery.app.draftNoExpiration')}
            </span>
            {!props.trashMode ? <PreviewPromotionAction {...props} /> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function selectName(input: HTMLInputElement | null) {
  input?.focus();
  input?.select();
}

function PreviewFilenameField(
  props: Pick<PreviewPanelProps, 'filenameDraft' | 'item' | 'onFilenameChange' | 'trashMode'> & {
    formatId: string;
    reset: (() => void) | undefined;
  }
) {
  const editable = !props.trashMode && isMetadataEditable(props.item);
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const beforeEdit = useRef(props.filenameDraft);
  const isFile = isGalleryMediaItem(props.item) || isGalleryScenarioExportItem(props.item);
  const extension = isFile ? galleryFilenameParts(props.item.filename).suffix : '';
  const stem =
    extension && props.filenameDraft.endsWith(extension)
      ? props.filenameDraft.slice(0, -extension.length)
      : props.filenameDraft;

  return (
    <div className="gallery-preview-filename">
      <span id={inputId} className={'gallery-preview-section-label sr-only'}>
        {isGalleryScenarioItem(props.item)
          ? translate('gallery.preview.scenarioName')
          : translate('gallery.preview.filename')}
      </span>
      {!editable ? (
        <p title={props.filenameDraft} className="truncate text-sm font-medium">
          {props.filenameDraft}
        </p>
      ) : (
        <div className="gallery-preview-filename-value">
          <div className="gallery-preview-filename-input sniptale-text-value" data-framed>
            <ProductInput
              ref={inputRef}
              aria-labelledby={inputId}
              placeholder={translate(
                isGalleryScenarioItem(props.item)
                  ? 'gallery.preview.scenarioName'
                  : 'gallery.preview.filename'
              )}
              value={stem}
              title={props.filenameDraft}
              onFocus={(event) => {
                beforeEdit.current = props.filenameDraft;
                event.currentTarget.select();
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === 'Escape') {
                  event.preventDefault();
                  event.stopPropagation();
                  event.currentTarget.blur();
                  props.onFilenameChange(beforeEdit.current);
                }
                if (event.key === 'Enter') {
                  event.preventDefault();
                  event.currentTarget.blur();
                }
              }}
              onChange={(event) =>
                props.onFilenameChange(
                  event.target.value.trim() ? event.target.value + extension : ''
                )
              }
              onBlur={() => {
                if (!stem.trim()) props.onFilenameChange(props.item.filename);
              }}
              aria-describedby={extension ? props.formatId : undefined}
              readOnly={!editable}
            />
            {stem && editable ? (
              <InspectorFieldClear
                target={inputRef}
                label={translate(
                  isGalleryScenarioItem(props.item)
                    ? 'gallery.preview.scenarioName'
                    : 'gallery.preview.filename'
                )}
              />
            ) : null}
          </div>
          {props.reset ? (
            <span className="shrink-0">
              <PreviewFloatingControl
                ariaLabel={translate('gallery.preview.resetChanges')}
                onClick={props.reset}
              >
                <Undo2 size={16} aria-hidden="true" />
              </PreviewFloatingControl>
            </span>
          ) : (
            <PreviewFloatingControl
              ariaLabel={translate('gallery.preview.renameItem')}
              aria-keyshortcuts="F2"
              onClick={() => selectName(inputRef.current)}
            >
              <Pencil size={16} aria-hidden="true" />
            </PreviewFloatingControl>
          )}
        </div>
      )}
    </div>
  );
}

function PreviewPropertiesDisclosure(props: {
  item: PreviewPanelProps['item'];
  trashMode?: boolean;
  includeSource?: boolean;
}) {
  const [open, setOpen] = useState(true);
  return (
    <InspectorDisclosureView
      dataUi="gallery.preview.properties"
      level="section"
      icon={Info}
      label={translate('gallery.preview.properties')}
      open={open}
      onOpenChange={setOpen}
      bodyClassName="gallery-preview-disclosure-body"
    >
      <PreviewMetadataCards item={props.item} />
      {props.includeSource ? (
        <PreviewSourceField item={props.item} trashMode={Boolean(props.trashMode)} />
      ) : null}
    </InspectorDisclosureView>
  );
}

function PreviewPanelSidebar(
  props: PreviewPanelProps & {
    onReview?: (projectId?: string, source?: PreviewPanelProps['item']) => void;
    pending?: boolean;
  }
) {
  if (isGalleryRemoteItem(props.item))
    return (
      <aside
        data-ui="gallery.preview.inspector"
        className={[
          'flex min-h-0 w-full flex-col overflow-hidden border-l p-3',
          'border-[var(--sniptale-color-border-soft)] bg-[var(--sniptale-color-surface-panel)]',
          'text-[var(--sniptale-color-text-primary)]',
        ].join(' ')}
      >
        <PreviewPanelHeader {...props} />
        <div
          data-ui="gallery.preview.inspectorContent"
          className="sniptale-scroll-compact mt-3 min-h-0 space-y-3 overflow-y-auto"
        >
          <div className="space-y-1.5">
            <p
              className={`rounded-[6px] border px-2.5 py-1.5 text-xs ${
                props.item.remote.conflict || props.item.remote.unavailable
                  ? 'border-[var(--sniptale-color-warning)] ' +
                    'bg-[var(--sniptale-color-warning-soft)] text-[var(--sniptale-color-text-primary)]'
                  : 'border-[var(--sniptale-color-border-soft)] ' +
                    'bg-[var(--sniptale-color-field)] text-[var(--sniptale-color-text-secondary)]'
              }`}
            >
              {translate(
                props.item.remote.conflict
                  ? 'gallery.app.remoteConflict'
                  : props.item.remote.unavailable
                    ? 'gallery.app.remoteUnavailable'
                    : 'gallery.app.remoteOnly'
              )}
            </p>
          </div>
          {props.item.remote.scenarioExport && !props.trashMode && !props.item.remote.conflict ? (
            props.item.remote.unavailable ? (
              <p role="status">{translate('gallery.folders.missing')}</p>
            ) : (
              <ProductActionButton
                type="button"
                compact
                tone="primary"
                disabled={props.pending}
                onClick={() => void props.onDownload()}
              >
                {translate('gallery.preview.downloadOriginal')}
              </ProductActionButton>
            )
          ) : (
            <RemoteProjectActions
              key={JSON.stringify(props.item.remote.selection)}
              request={props.trashMode ? undefined : props.reviewRequest?.id}
              onRequested={props.onReviewRequested}
              onVideo={(source, id) => props.onReview?.(id, source)}
              item={props.item}
            />
          )}
          <PreviewPropertiesDisclosure key={`metadata:${props.item.id}`} item={props.item} />
        </div>
      </aside>
    );
  return (
    <aside
      data-ui="gallery.preview.inspector"
      tabIndex={-1}
      className="flex min-h-0 w-full flex-col overflow-hidden border-l border-[var(--sniptale-color-border-soft)]
        outline-none bg-[var(--sniptale-color-surface-panel)] p-3 text-[var(--sniptale-color-text-primary)]"
    >
      <PreviewPanelHeader {...props} />
      <div
        data-ui="gallery.preview.inspectorContent"
        className="sniptale-scroll-compact mt-3 min-h-0 space-y-3 overflow-y-auto"
      >
        <div inert={props.pending} aria-busy={props.pending} className="space-y-3">
          <PreviewReadFailure {...props} />
          {isGalleryScenarioExportItem(props.item) && !props.item.exportEntry.html && (
            <p role="status">{translate('gallery.folders.missing')}</p>
          )}
          <UnavailableProjectNotice
            item={props.item}
            trashMode={Boolean(props.trashMode)}
            onCreate={props.onReview ? () => props.onReview?.() : undefined}
          />
          <PreviewActions key={props.item.id} {...props}>
            <PreviewTagEditor
              {...(props.allTags === undefined ? {} : { allTags: props.allTags })}
              item={props.item}
              trashMode={Boolean(props.trashMode)}
              tagDraft={props.tagDraft}
              tagDrafts={props.tagDrafts}
              onTagDraftChange={props.onTagDraftChange}
              onRemoveTag={props.onRemoveTag}
              onAddTag={props.onAddTag}
            />
            <div className="space-y-2 border-t border-[var(--sniptale-color-border-subtle)] pt-2.5">
              <ProjectMaterials
                key={props.item.id}
                item={props.item}
                trashMode={Boolean(props.trashMode)}
              />
              <PreviewPropertiesDisclosure
                key={`metadata:${props.item.id}`}
                item={props.item}
                trashMode={Boolean(props.trashMode)}
                includeSource
              />
              <PreviewProjectUsage
                onReview={props.onReview}
                item={props.item}
                trashMode={Boolean(props.trashMode)}
                {...(props.onRemoveFromOriginals
                  ? { onRemoveFromOriginals: props.onRemoveFromOriginals }
                  : {})}
              />
            </div>
          </PreviewActions>
        </div>
        {import.meta.env.MODE !== 'standalone' && !props.trashMode ? (
          <NativeCacheActions item={props.item} />
        ) : null}
      </div>
    </aside>
  );
}

function isPreviewEditingTarget(target: EventTarget | null) {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLElement &&
      Boolean(target.closest('[role="listbox"], [aria-haspopup="listbox"]'))) ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

function handlePreviewKeyDown(
  event: KeyboardEvent,
  navigation: PreviewPanelProps['navigation'],
  onClose: PreviewPanelProps['onClose']
) {
  if (event.defaultPrevented || document.fullscreenElement) return;
  if (event.key === 'Escape') {
    onClose();
    return;
  }
  if (isPreviewEditingTarget(event.target) || event.altKey || event.ctrlKey || event.metaKey) {
    return;
  }
  if (event.key === 'ArrowLeft' && navigation?.hasPrevious) {
    event.preventDefault();
    navigation.onPrevious();
  } else if (event.key === 'ArrowRight' && navigation?.hasNext) {
    event.preventDefault();
    navigation.onNext();
  }
}

const reviewRoute = {
  publish: setGalleryQuickEditUrl,
  clear: clearGalleryQuickEditUrl,
};

export function PreviewPanel(props: PreviewPanelProps) {
  const { item, navigation, onClose } = props;
  const connected = !!Reflect.get(globalThis, 'sniptaleConnectedGallery');
  const openConnected = useCallback(
    (projectId?: string, originalId?: string) => {
      window.dispatchEvent(
        new CustomEvent(projectId ? 'sniptale-open-project' : 'sniptale-create-project', {
          detail: projectId ?? originalId ?? item.id,
          cancelable: true,
        })
      );
    },
    [item.id]
  );
  const wantsReview =
    !props.trashMode && props.initialMode === 'edit' && (canEditVideo(item) || canOpenReview(item));
  const projectId = item.type === 'quick-edit-project' ? item.entityId : undefined;
  const initialReview = wantsReview && !connected;
  const requested = useRef<string | null>(null);
  useEffect(() => {
    if (!connected || !wantsReview) {
      requested.current = null;
      return;
    }
    if (requested.current !== item.id) {
      requested.current = item.id;
      openConnected(projectId);
    }
  }, [connected, wantsReview, item.id, openConnected, projectId]);
  type ReviewTarget = { aggregateId: string; sourceMediaId?: string; requireExisting?: boolean };
  const initialAggregateId = item.type === 'quick-edit-project' ? item.entityId : item.id;
  const initialTarget = initialReview
    ? { aggregateId: initialAggregateId, requireExisting: !!projectId }
    : null;
  const [reviewState, setReviewState] = useState<{
    itemId: string;
    target: ReviewTarget | null;
    returning?: boolean;
  }>(() => ({ itemId: item.id, target: initialTarget }));
  const review = reviewState.itemId === item.id ? reviewState.target : initialTarget;

  useEffect(() => {
    setReviewState((current) =>
      current.itemId === item.id
        ? current
        : {
            itemId: item.id,
            target: initialReview
              ? { aggregateId: initialAggregateId, requireExisting: !!projectId }
              : null,
          }
    );
  }, [initialAggregateId, initialReview, item.id, projectId]);

  useEffect(() => {
    if (review) return;
    const handleKeyDown = (event: KeyboardEvent) =>
      handlePreviewKeyDown(event, navigation, onClose);

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [navigation, onClose, review]);

  const enterReview = useCallback(
    (project?: string, source: PreviewPanelProps['item'] = item) => {
      const originalId =
        !project &&
        source.type === 'quick-edit-project' &&
        source.unavailableReason === 'unsupported-version'
          ? source.project.legacyOriginalId
          : undefined;
      if (
        props.trashMode ||
        item.lifecycle?.trashedAt !== undefined ||
        (!project && !originalId && !canEditVideo(source))
      )
        return;
      if (connected) return openConnected(project, originalId);
      const target = project
        ? { aggregateId: project, requireExisting: true }
        : originalId
          ? {
              aggregateId: originalId.split(':', 1)[0] + ':quick-project:' + crypto.randomUUID(),
              sourceMediaId: originalId,
            }
          : originalTarget(source);
      setReviewState({ itemId: item.id, target });
    },
    [connected, item, openConnected, props.trashMode]
  );

  const consumed = useRef<string | null>(null);
  const request = props.reviewRequest;
  const picker =
    request?.target === 'choose' && consumed.current !== request.id ? request : undefined;
  useEffect(() => {
    if (!request || consumed.current === request.id || props.trashMode) return;
    if (request.target === 'choose') return;
    consumed.current = request.id;
    if (canEditVideo(item) || canOpenReview(item))
      enterReview(request.target === 'new' ? undefined : request.target.projectId);
  }, [request, item, props.trashMode, enterReview]);

  // The pending filename and tags belong to Gallery even while VideoReview replaces its preview.
  useStandaloneNavigationBlock(!!props.hasChanges || !!props.tagDraft.trim());

  const visibleReview = props.trashMode ? null : review;
  useGalleryFavicon(visibleReview ? 'video-editor' : null);

  if (visibleReview) {
    // The managed viewer requires the exact query string to reconnect after reload.
    const managed = import.meta.env.MODE === 'standalone' && location.search === '?managed';
    return (
      <VideoReview
        {...visibleReview}
        {...(managed ? {} : { route: reviewRoute })}
        onClose={onClose}
        onBack={() => setReviewState({ itemId: item.id, target: null, returning: true })}
      />
    );
  }

  return (
    <PreviewPanelSurface
      {...props}
      returning={reviewState.itemId === item.id && !!reviewState.returning}
      onReview={enterReview}
      reviewRequest={picker}
      onReviewRequested={(id) => {
        consumed.current = id;
      }}
    />
  );
}

/** Keeps file-derived metadata disposable and scoped to the currently requested material. */
function usePreviewMediaDuration(
  item: PreviewPanelProps['item'],
  previewUrl: string | null,
  requestRevision: number
) {
  const [decodedDuration, setDecodedDuration] = useState<{
    itemId: string;
    url: string;
    requestRevision: number;
    duration: number;
  } | null>(null);
  const handleVideoDuration = useCallback(
    (itemId: string, url: string, duration: number) => {
      if (itemId !== item.id || url !== previewUrl || !Number.isFinite(duration) || duration <= 0)
        return;
      setDecodedDuration((current) =>
        current?.itemId === itemId &&
        current.url === url &&
        current.requestRevision === requestRevision &&
        current.duration === duration
          ? current
          : { itemId, url, requestRevision, duration }
      );
    },
    [item.id, previewUrl, requestRevision]
  );
  const inspectorItem =
    isGalleryMediaItem(item) &&
    decodedDuration?.itemId === item.id &&
    decodedDuration.url === previewUrl &&
    decodedDuration.requestRevision === requestRevision
      ? { ...item, duration: decodedDuration.duration }
      : item;
  return { inspectorItem, onVideoDuration: handleVideoDuration };
}

function usePreviewCommands({ onClose, onInspectorToggle, navigation }: PreviewPanelProps) {
  const latest = useRef({ onClose, onInspectorToggle, navigation });
  useLayoutEffect(() => {
    latest.current = { onClose, onInspectorToggle, navigation };
  }, [onClose, onInspectorToggle, navigation]);
  const [commands] = useState(() => ({
    close: () => latest.current.onClose(),
    toggle: () => latest.current.onInspectorToggle(),
    next: () => latest.current.navigation?.onNext(),
    previous: () => latest.current.navigation?.onPrevious(),
  }));
  return commands;
}

/** Preview-only layout; the parent owns editor mode and keyboard/focus lifecycle. */
function PreviewPanelSurface(
  props: PreviewPanelProps & { returning: boolean; onReview(projectId?: string): void }
) {
  const { returning, onReview, ...panel } = props;
  const commands = usePreviewCommands(props);
  const { item, previewUrl, onPresented } = panel;
  const { onInspectorToggle } = props;
  const inspectorCollapsed = !props.trashMode && props.inspectorCollapsed;
  const dialogRef = useRef<HTMLDivElement>(null);
  const renameRequested = useRef<string | null>(null);
  const [presentation, setPresentation] = useState<{
    itemId: string;
    requestRevision: number;
    url: string | null;
    outcome: 'presented' | 'terminal';
  } | null>(null);
  const { inspectorItem, onVideoDuration } = usePreviewMediaDuration(
    item,
    previewUrl,
    props.previewRequestRevision ?? 0
  );
  const handlePresented = useCallback(
    (next: GalleryPreviewPresentation) => {
      setPresentation({ ...next, itemId: item.id });
      onPresented?.(next);
    },
    [item.id, onPresented]
  );
  const pending =
    hasPreviewBlob(item) &&
    !(
      presentation?.itemId === item.id &&
      presentation.requestRevision === (props.previewRequestRevision ?? 0) &&
      (presentation.outcome === 'terminal' || presentation.url === previewUrl)
    );
  // The inspector is inert until the matching media presentation settles.
  const returnToItem = useRef(returning ? item.id : null);
  useEffect(() => {
    if (returnToItem.current === null) return;
    if (
      returnToItem.current !== item.id ||
      props.trashMode ||
      document.activeElement !== document.body
    ) {
      returnToItem.current = null;
      return;
    }
    if (pending && !inspectorCollapsed) return;
    returnToItem.current = null;
    const dialog = dialogRef.current;
    const edit = dialog?.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.enter"]:enabled'
    );
    const fallback = dialog?.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.preview.windowControls"] button:enabled'
    );
    (edit ?? fallback)?.focus();
  }, [inspectorCollapsed, item.id, pending, props.trashMode]);
  useEffect(() => {
    if (props.trashMode || !isMetadataEditable(item)) return;
    const select = () =>
      selectName(
        dialogRef.current?.querySelector<HTMLInputElement>('.gallery-preview-filename input') ??
          null
      );
    if (renameRequested.current !== item.id) renameRequested.current = null;
    if (!pending && !inspectorCollapsed && renameRequested.current === item.id) {
      renameRequested.current = null;
      select();
    }
    const rename = (event: KeyboardEvent) => {
      if (
        event.key !== 'F2' ||
        event.defaultPrevented ||
        event.repeat ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        isPreviewEditingTarget(event.target) ||
        document.fullscreenElement
      )
        return;
      event.preventDefault();
      if (inspectorCollapsed || pending) {
        renameRequested.current = item.id;
        if (inspectorCollapsed) onInspectorToggle();
      } else select();
    };
    window.addEventListener('keydown', rename);
    return () => window.removeEventListener('keydown', rename);
  }, [inspectorCollapsed, item, pending, props.trashMode, onInspectorToggle]);
  useEffect(() => {
    if (!props.trashMode) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const managedByList =
      props.listFocusReturn && Boolean(opener?.closest('[data-gallery-keyboard-id]'));
    return () => {
      queueMicrotask(() => {
        if (managedByList || hasGalleryKeyboardLayer()) return;
        const fallback = document.querySelector<HTMLElement>(
          '[data-ui="gallery.header.search"] input, [data-ui="gallery.sidebar.footer"] button'
        );
        (opener?.isConnected ? opener : fallback)?.focus();
      });
    };
  }, [props.trashMode, props.listFocusReturn]);
  useEffect(() => {
    if (props.trashMode) {
      dialogRef.current
        ?.querySelector<HTMLButtonElement>('[data-ui="gallery.preview.restore"]')
        ?.focus();
      return;
    }
    if (returnToItem.current !== null) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (document.activeElement instanceof Node && dialog.contains(document.activeElement)) return;
    dialog.focus({ preventScroll: true });
  }, [props.trashMode, item.id]);

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={item.filename}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key !== 'Tab') return;
        const controls = Array.from(
          event.currentTarget.querySelectorAll<HTMLElement>(
            'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), ' +
              'textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"]):not(:disabled)'
          )
        ).filter(
          (control) =>
            control.tabIndex >= 0 &&
            !control.closest('[inert], [hidden]') &&
            (control.checkVisibility?.({ visibilityProperty: true }) ?? true)
        );
        const first = controls[0];
        const last = controls.at(-1);
        if (!first || !last) return;
        const active = document.activeElement;
        const beforeFirst =
          active === event.currentTarget ||
          (active?.matches('[data-ui="gallery.preview.inspector"]') &&
            Boolean(active.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING));
        if (event.shiftKey && (active === first || beforeFirst)) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && (active === last || active === event.currentTarget)) {
          event.preventDefault();
          first.focus();
        }
      }}
      className="gallery-preview-panel fixed inset-0 z-40 flex outline-none
        bg-[color:color-mix(in_srgb,var(--sniptale-color-surface-overlay)_72%,black_20%)]
      "
    >
      <div className="flex min-h-0 flex-1 px-4 py-4">
        <div
          data-ui="gallery.preview.surface"
          data-inspector={!inspectorCollapsed}
          className={`relative grid h-full w-full min-w-0 overflow-hidden
            rounded-[8px]
            border border-[var(--sniptale-color-border-soft)]
            bg-[var(--sniptale-color-surface-panel)]
            text-[var(--sniptale-color-text-primary)] shadow-sm
            ${inspectorCollapsed ? 'grid-cols-[minmax(0,1fr)]' : 'grid-cols-[minmax(0,1fr)_360px]'}`}
        >
          <PreviewMedia
            selection={props.selection}
            onEdit={panel.onEdit}
            trashMode={Boolean(props.trashMode)}
            item={item}
            previewUrl={previewUrl}
            previewLoadStatus={props.previewLoadStatus}
            previewRequestRevision={props.previewRequestRevision}
            onPresented={handlePresented}
            onVideoDuration={onVideoDuration}
            inspectorCollapsed={inspectorCollapsed}
            {...(props.navigation
              ? {
                  navigation: {
                    ...props.navigation,
                    onNext: commands.next,
                    onPrevious: commands.previous,
                  },
                }
              : {})}
          />
          {inspectorCollapsed ? null : (
            <PreviewPanelSidebar
              {...panel}
              item={inspectorItem}
              pending={pending}
              {...(!props.trashMode && item.lifecycle?.trashedAt === undefined ? { onReview } : {})}
            />
          )}
          <div
            data-ui="gallery.preview.windowControls"
            className="absolute right-3 top-0 z-20 flex h-12 items-center gap-1"
          >
            <PreviewInspectorControls
              inspectorCollapsed={inspectorCollapsed}
              trashMode={Boolean(props.trashMode)}
              previewLoadStatus={inspectorCollapsed ? props.previewLoadStatus : undefined}
              onInspectorToggle={commands.toggle}
              onClose={commands.close}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
