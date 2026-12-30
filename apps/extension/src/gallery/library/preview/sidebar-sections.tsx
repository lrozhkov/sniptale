import { GalleryDeletionActions } from '../deletion/actions';
import { IrisGuidesTours, IrisImageEditor } from '../../../ui/application-icons';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import '../../../ui/compact-inspector-controls/disclosure.css';
import { openLibraryTab, useLibraryPage, type LibraryTarget } from '../actions/library-page';
import { canOpenGalleryProject, usesGalleryImagePresentation } from '../items/types';
import {
  getGalleryProjectSummary,
  useGalleryProjectOpenAvailability,
} from '../ui/project-presentation';
import { isGalleryScenarioPending } from '../items/scenario-document';
import { translate } from '../../../platform/i18n';
import { getControlIconButtonClassName } from '@sniptale/ui/control-language';
import {
  Archive,
  ArrowUpRight,
  BookOpen,
  CopyPlus,
  Copy,
  Check,
  Download,
  FileDown,
  FileImage,
  FolderMinus,
  Plus,
  RotateCcw,
  Tag,
  TriangleAlert,
  X,
  ChevronDown,
  FolderOpen,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Children, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { formatBytes } from '../../../platform/i18n/format-bytes';
import { isGalleryMediaItem, isGalleryScenarioExportItem, isGalleryScenarioItem } from '../items';
import { GalleryTagInput } from '../tags/input';
import {
  formatDate,
  getGalleryItemKindLabel,
  getRecordingGroupRoleLabel,
  isImageKind,
} from '../ui';
import { PromotionAction } from './promotion-action';
import type { PreviewPanelProps } from './types';
import { ScenarioViewingActions } from './scenario-viewing-actions';
import { canEditVideo, canOpenReview } from '../review-target';
import { reviewPlacementLabel } from '../../../composition/video-review/start-source';
import {
  ReviewActionPair,
  ReviewProjectActions,
  ReviewProjectDuplicateAction,
} from './review-actions';
import { listVideoWorkspaceSummaries } from '../../../composition/persistence/review-workspaces/summaries';
import { ImageEditorActions, VideoReviewActions } from './image-editor-actions';
import {
  listPreviewMediaAssetProjectUsage,
  subscribeToPreviewProjectUsageInvalidation,
  type MediaAssetProjectUsage,
} from '../../../composition/persistence/media-library/usage';
import { openGalleryPage } from '../../../platform/navigation/extension-pages';

const previewMetadataCardClassName = 'gallery-preview-property';
const previewMetadataGroupClassName = 'gallery-preview-properties';
const PREVIEW_TAG_CLASS_NAME = 'gallery-preview-tag';
const previewActionButtonClassName = 'gallery-preview-action';
const previewSectionLabelClassName = 'gallery-preview-section-label';
const previewActionGroupLabelClassName = 'gallery-preview-section-label';

function PreviewMetadataCard(props: { label: string; value: string }) {
  return (
    <div className={previewMetadataCardClassName}>
      <dt>{props.label}</dt>
      <dd>{props.value}</dd>
    </div>
  );
}

function PreviewActionButton(props: {
  children: string;
  icon: LucideIcon;
  onClick: () => void | Promise<boolean | void>;
  success?: string;
  disabled?: boolean;
}) {
  const [status, setStatus] = useState<'idle' | 'pending' | 'success' | 'error'>('idle');
  const pending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (status !== 'success') return;
    const timer = window.setTimeout(() => setStatus('idle'), 2000);
    return () => window.clearTimeout(timer);
  }, [status]);
  const Icon = status === 'success' ? Check : props.icon;
  return (
    <div>
      <ProductActionButton
        compact
        tone="secondary"
        type="button"
        disabled={props.disabled || status === 'pending'}
        aria-label={props.children}
        aria-busy={status === 'pending'}
        onClick={async () => {
          if (pending.current || props.disabled) return;
          pending.current = true;
          setStatus('pending');
          try {
            const completed = await props.onClick();
            if (mounted.current)
              setStatus(props.success ? (completed === true ? 'success' : 'error') : 'idle');
          } catch {
            if (mounted.current) setStatus('error');
          } finally {
            pending.current = false;
          }
        }}
        className={previewActionButtonClassName}
      >
        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span role="status">{status === 'success' ? props.success : props.children}</span>
      </ProductActionButton>
      {status === 'error' ? (
        <p role="alert" className="mt-1 px-2 text-xs text-[var(--sniptale-color-danger)]">
          {translate('gallery.preview.actionRetry')}
        </p>
      ) : null}
    </div>
  );
}

function PreviewActionGroup(props: { children: ReactNode; label: string }) {
  return (
    <div>
      {Children.toArray(props.children).length > 1 ? (
        <div className={previewActionGroupLabelClassName}>{props.label}</div>
      ) : null}
      <div className="gallery-preview-commands">{props.children}</div>
    </div>
  );
}

function PreviewTagList(props: { onRemoveTag?: (tag: string) => void; tagDrafts: string[] }) {
  if (props.tagDrafts.length === 0) return null;

  return (
    <div className="flex flex-wrap gap-1.5" data-ui="gallery.preview.tags-list">
      {props.tagDrafts.map((tag) =>
        props.onRemoveTag ? (
          <ProductActionButton
            compact
            tone="secondary"
            data-command-surface="field"
            key={tag}
            type="button"
            onClick={() => props.onRemoveTag?.(tag)}
            className={PREVIEW_TAG_CLASS_NAME}
            title={tag}
          >
            <span className="max-w-40 truncate">{tag}</span>
            <X className="h-3 w-3 shrink-0" aria-hidden="true" />
          </ProductActionButton>
        ) : (
          <span key={tag} className={PREVIEW_TAG_CLASS_NAME} title={tag}>
            <span className="max-w-40 truncate">{tag}</span>
          </span>
        )
      )}
    </div>
  );
}

function isMetadataEditable(item: PreviewPanelProps['item'] | undefined) {
  if (!item) {
    return true;
  }

  return isGalleryMediaItem(item) || isGalleryScenarioItem(item);
}

export function PreviewMetadataCards({ item }: Pick<PreviewPanelProps, 'item'>) {
  const created = formatDate(item.createdAt);
  const updated = formatDate(item.updatedAt);
  const updateRow =
    updated !== created ? (
      <PreviewMetadataCard label={translate('gallery.app.updatedLabel')} value={updated} />
    ) : null;
  if (isGalleryMediaItem(item)) {
    const recordingSource = item.recordingGroupView?.sourceLabel ?? item.sourceTitle;
    return (
      <dl className={previewMetadataGroupClassName}>
        <PreviewMetadataCard
          label={translate('gallery.preview.size')}
          value={formatBytes(item.size, 2)}
        />
        <PreviewMetadataCard
          label={translate('gallery.preview.type')}
          value={item.mimeType || '—'}
        />
        {item.width && item.height ? (
          <PreviewMetadataCard
            label={translate('gallery.preview.resolution')}
            value={`${item.width}×${item.height}`}
          />
        ) : null}
        {item.duration !== null ||
        ['recording', 'video', 'audio'].includes(item.kind) ||
        /^(video|audio)\//u.test(item.mimeType) ? (
          <PreviewMetadataCard
            label={translate('gallery.preview.duration')}
            value={
              item.duration === null
                ? '—'
                : `${item.duration.toFixed(1)} ${translate('gallery.preview.durationSuffix')}`
            }
          />
        ) : null}
        {item.recordingGroupView ? (
          <PreviewMetadataCard
            label={translate('gallery.preview.recordingTrack')}
            value={getRecordingGroupRoleLabel(item.recordingGroupView.role)}
          />
        ) : null}
        {item.recordingGroupView ? (
          <PreviewMetadataCard
            label={translate('gallery.preview.source')}
            value={recordingSource ?? translate('gallery.preview.sourceMissing')}
          />
        ) : null}
        {item.recordingGroupView ? (
          <PreviewMetadataCard
            label={translate('gallery.preview.recordingGroup')}
            value={String(item.recordingGroupView.memberCount)}
          />
        ) : null}
        {updateRow}
      </dl>
    );
  }

  const projectSummary = getGalleryProjectSummary(item);
  const omitRedundantProjectSummary =
    item.lifecycle?.trashedAt === undefined &&
    ((isGalleryScenarioItem(item) &&
      (item.project.availability === 'available' || isGalleryScenarioPending(item))) ||
      (item.type === 'quick-edit-project' && canOpenGalleryProject(item)));

  return (
    <dl className={previewMetadataGroupClassName}>
      <PreviewMetadataCard
        label={translate('gallery.preview.type')}
        value={
          item.type === 'image-project'
            ? translate('gallery.preview.imageProject')
            : getGalleryItemKindLabel(item.kind)
        }
      />
      {omitRedundantProjectSummary ? null : projectSummary ? (
        <div className={previewMetadataCardClassName}>
          <dt>{translate('gallery.preview.projectMedia')}</dt>
          <dd>{projectSummary}</dd>
        </div>
      ) : item.size > 0 ? (
        <PreviewMetadataCard
          label={translate('gallery.preview.size')}
          value={formatBytes(item.size, 2)}
        />
      ) : null}
      <PreviewMetadataCard label={translate('gallery.app.createdLabel')} value={created} />
      {updateRow}
    </dl>
  );
}

export function PreviewProjectUsage({
  item,
  trashMode,
  onRemoveFromOriginals,
  onReview,
}: Pick<PreviewPanelProps, 'item' | 'trashMode' | 'onRemoveFromOriginals'> & {
  onReview?: ((id: string) => void) | undefined;
}) {
  if (!isGalleryMediaItem(item)) return null;
  const mediaId = item.entityId ?? item.id;
  const canRemoveClaim =
    !trashMode &&
    item.lifecycle?.trashedAt === undefined &&
    item.lifecycle?.storageClass !== 'temporary' &&
    item.imageContentState !== 'edited' &&
    item.savedIndependently !== false;
  return (
    <PreviewProjectUsageDetails
      key={mediaId}
      onReview={onReview}
      mediaId={mediaId}
      trashMode={trashMode}
      {...(canRemoveClaim && onRemoveFromOriginals ? { onRemoveFromOriginals } : {})}
    />
  );
}

type ProjectLink = MediaAssetProjectUsage & {
  unavailable?: boolean;
  historyOnly?: true;
  detail?: string;
};

async function previewProjectLinks(mediaId: string): Promise<ProjectLink[]> {
  const links = await listPreviewMediaAssetProjectUsage(mediaId);
  const ids = links.filter((link) => link.kind === 'review').map((link) => link.id);
  if (!ids.length) return links;
  // Usage includes auxiliary materials and survives Trash. Only active Review targets can open.
  const available = new Map(
    (await listVideoWorkspaceSummaries(ids))
      .filter(
        (project) => project.lifecycle.trashedAt === undefined && project.unavailableReason === null
      )
      .map((project) => [project.aggregateId, project] as const)
  );
  return links
    .map((link) => {
      if (link.kind !== 'review') return link;
      const project = available.get(link.id);
      if (link.historyOnly || !project) return { ...link, unavailable: true };
      const placement = project.placements?.find((item) => item.mediaId === mediaId);
      return placement ? { ...link, detail: reviewPlacementLabel(placement) } : link;
    })
    .sort((a, b) => Number(!!a.historyOnly) - Number(!!b.historyOnly));
}

/** Object identity resets disclosure and pending lookup before another source is shown. */
function PreviewProjectUsageDetails({
  mediaId,
  trashMode,
  onRemoveFromOriginals,
  onReview,
}: {
  mediaId: string;
  onReview?: ((id: string) => void) | undefined;
  trashMode?: boolean | undefined;
  onRemoveFromOriginals?: () => Promise<void>;
}) {
  const [expanded, setExpanded] = useState(false);
  const [usage, setUsage] = useState<ProjectLink[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  useEffect(() => {
    if (!expanded) return;
    let active = true;
    let inFlight = false;
    let queued = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setStatus('loading');
    setUsage([]);
    const refresh = async () => {
      if (inFlight) {
        queued = true;
        return;
      }
      inFlight = true;
      try {
        const result = await Promise.race([
          previewProjectLinks(mediaId),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => reject(new Error('Project usage lookup timed out.')), 8_000);
          }),
        ]);
        if (active) {
          setUsage(result);
          setStatus('ready');
        }
      } catch {
        if (active) setStatus('error');
      } finally {
        clearTimeout(timer);
        inFlight = false;
        if (active && queued) {
          queued = false;
          void refresh();
        }
      }
    };
    const unsubscribe = subscribeToPreviewProjectUsageInvalidation(() => {
      void refresh();
    });
    void refresh();
    return () => {
      active = false;
      clearTimeout(timer);
      unsubscribe();
    };
  }, [mediaId, expanded]);

  return (
    <details
      className="sniptale-disclosure"
      data-ui="gallery.preview.projectUsage"
      data-variant="structural"
      data-level="section"
      aria-label={translate('gallery.preview.usedInProjects')}
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary>
        <FolderOpen size={16} aria-hidden="true" />
        <h3>{translate('gallery.preview.usedInProjects')}</h3>
        <ChevronDown size={16} aria-hidden="true" />
      </summary>
      <div className="gallery-preview-disclosure-body">
        {status === 'loading' ? (
          <div className="text-xs text-[var(--sniptale-color-text-secondary)]">
            {translate('gallery.preview.projectsLoading')}
          </div>
        ) : null}
        {status === 'error' ? (
          <div className="text-xs text-[var(--sniptale-color-danger)]">
            {translate('gallery.preview.projectsUnavailable')}
          </div>
        ) : null}
        {status === 'ready' && usage.length === 0 ? (
          <div className="text-xs text-[var(--sniptale-color-text-secondary)]">
            {translate('gallery.preview.projectsEmpty')}
          </div>
        ) : null}
        {status === 'ready' ? (
          <div className="space-y-1">
            {usage.map((project) =>
              trashMode ||
              project.kind === 'video' ||
              (project.kind === 'review' && (!onReview || project.unavailable)) ? (
                <p
                  key={`${project.kind}:${project.id}`}
                  className="break-words px-2.5 py-1.5 text-[13px] leading-[18px]"
                >
                  {project.name}
                  {project.historyOnly && (
                    <span className="block text-xs text-[var(--sniptale-color-text-secondary)]">
                      {translate('gallery.preview.reviewRetained')}
                    </span>
                  )}
                  {project.detail && (
                    <span className="block text-xs text-[var(--sniptale-color-text-secondary)]">
                      {project.detail}
                    </span>
                  )}
                  {project.kind === 'video' && !trashMode ? (
                    <span className="block text-xs text-[var(--sniptale-color-text-secondary)]">
                      {translate('gallery.preview.legacyMontage')}
                    </span>
                  ) : null}
                </p>
              ) : project.kind === 'review' && onReview ? (
                <ReviewProjectActions
                  key={project.id}
                  name={project.name}
                  detail={project.detail}
                  id={project.id}
                  onOpen={onReview}
                />
              ) : (
                <RelatedEditorAction
                  key={`${project.kind}:${project.id}`}
                  name={project.name}
                  target={
                    project.kind === 'scenario'
                      ? { kind: 'scenario', projectId: project.id }
                      : { kind: 'image', assetId: project.id }
                  }
                />
              )
            )}
            {usage.some((project) => !project.historyOnly) && onRemoveFromOriginals ? (
              <PreviewActionButton icon={FolderMinus} onClick={onRemoveFromOriginals}>
                {translate('gallery.preview.removeFromOriginals')}
              </PreviewActionButton>
            ) : null}
          </div>
        ) : null}
      </div>
    </details>
  );
}

function RelatedEditorAction({ name, target }: { name: string; target: LibraryTarget }) {
  const library = useLibraryPage();
  const Icon = !library
    ? ArrowUpRight
    : target.kind === 'scenario'
      ? IrisGuidesTours
      : IrisImageEditor;
  const [status, setStatus] = useState<'idle' | 'pending' | 'failed'>('idle');
  async function open(tab: boolean) {
    if (status === 'pending') return;
    setStatus('pending');
    try {
      await (library?.launch ?? openLibraryTab)(target, tab);
      setStatus('idle');
    } catch {
      setStatus('failed');
    }
  }
  return (
    <>
      <ReviewActionPair
        library
        name={name}
        pending={status === 'pending'}
        openTab={library ? () => open(true) : undefined}
      >
        <ProductActionButton
          compact
          tone="secondary"
          type="button"
          className="gallery-preview-related"
          title={name}
          disabled={status === 'pending'}
          onClick={() => void open(false)}
        >
          <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 truncate">{name}</span>
        </ProductActionButton>
      </ReviewActionPair>
      {status === 'failed' ? <p role="alert">{translate('gallery.app.actionFailed')}</p> : null}
    </>
  );
}

export function PreviewTagEditor(props: {
  allTags?: string[];
  item?: PreviewPanelProps['item'];
  onAddTag: (tag?: string) => void;
  onRemoveTag: (tag: string) => void;
  onTagDraftChange: (value: string) => void;
  tagDraft: string;
  tagDrafts: string[];
  trashMode?: boolean;
}) {
  const editable = !props.trashMode && isMetadataEditable(props.item);
  const [expanded, setExpanded] = useState(false);
  const hasTags = props.tagDrafts.length > 0;
  const triggerRef = useRef<HTMLSpanElement>(null);
  const restoreFocusRef = useRef(false);
  const closeEditor = () => {
    restoreFocusRef.current = true;
    setExpanded(false);
  };
  useLayoutEffect(() => {
    if (!expanded && restoreFocusRef.current) {
      restoreFocusRef.current = false;
      triggerRef.current?.querySelector('button')?.focus({ preventScroll: true });
    }
  }, [expanded, hasTags]);

  const addButton = (
    <span className="contents" ref={triggerRef}>
      <ProductActionButton
        compact
        tone="secondary"
        type="button"
        aria-label={translate('gallery.app.addTags')}
        title={hasTags ? translate('gallery.app.addTags') : undefined}
        onClick={() => setExpanded(true)}
        className={hasTags ? 'gallery-preview-tag-add' : 'gallery-preview-action'}
      >
        {hasTags ? (
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
        ) : (
          <>
            <Tag className="h-3.5 w-3.5" aria-hidden="true" />
            {translate('gallery.app.addTags')}
          </>
        )}
      </ProductActionButton>
    </span>
  );

  if (!editable && !hasTags) return null;

  return (
    <div
      className="border-t border-[var(--sniptale-color-border-subtle)] pt-2"
      onKeyDown={(event) => {
        if (
          expanded &&
          event.key === 'Escape' &&
          !event.defaultPrevented &&
          !event.nativeEvent.isComposing
        ) {
          event.preventDefault();
          event.stopPropagation();
          closeEditor();
        }
      }}
    >
      {hasTags || expanded ? (
        <div className="gallery-preview-tags-header mb-1.5 flex min-h-7 items-center justify-between gap-2">
          <div className={previewSectionLabelClassName}>{translate('gallery.preview.tags')}</div>
          {editable && hasTags && !expanded ? addButton : null}
          {editable && expanded ? (
            <ProductActionButton
              compact
              tone="secondary"
              type="button"
              aria-label={translate('gallery.app.closeTagEditor')}
              title={translate('gallery.app.closeTagEditor')}
              onClick={closeEditor}
              data-command-chrome="true"
              className="sniptale-dismiss-button inline-flex h-7 w-7 items-center justify-center rounded-[4px]
               transition-colors
               focus-visible:outline-none
              focus-visible:ring-2 focus-visible:ring-[var(--sniptale-color-border-accent-strong)]"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </ProductActionButton>
          ) : null}
        </div>
      ) : null}
      <div className="space-y-1.5">
        <PreviewTagList
          {...(editable ? { onRemoveTag: props.onRemoveTag } : {})}
          tagDrafts={props.tagDrafts}
        />
        {editable && !hasTags && !expanded ? addButton : null}
        {editable && expanded ? (
          <GalleryTagInput
            allTags={props.allTags ?? []}
            autoFocus
            excludeTags={props.tagDrafts}
            onChange={props.onTagDraftChange}
            onSubmit={(tag) => {
              props.onAddTag(tag);
              closeEditor();
            }}
            placeholder={translate('gallery.preview.tagInputPlaceholder')}
            value={props.tagDraft}
          />
        ) : null}
      </div>
    </div>
  );
}

function PreviewRestoreAction(
  props: Pick<PreviewPanelProps, 'item' | 'onRestoreTrash' | 'restoreBusy'>
) {
  const [status, setStatus] = useState<'idle' | 'pending' | 'failed'>('idle');
  const pending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  return (
    <section
      key={props.item.id}
      data-ui="gallery.preview.actions"
      aria-labelledby="preview-actions-heading"
    >
      <div id="preview-actions-heading" className={previewSectionLabelClassName}>
        {translate('gallery.preview.actions')}
      </div>
      <div className="space-y-2">
        <ProductActionButton
          compact
          tone="primary"
          type="button"
          data-ui="gallery.preview.restore"
          disabled={pending.current || props.restoreBusy || !props.onRestoreTrash}
          aria-busy={status === 'pending'}
          onClick={async () => {
            if (pending.current || props.restoreBusy || !props.onRestoreTrash) return;
            pending.current = true;
            setStatus('pending');
            try {
              const restored = await props.onRestoreTrash();
              if (mounted.current) setStatus(restored ? 'idle' : 'failed');
            } catch {
              if (mounted.current) setStatus('failed');
            } finally {
              pending.current = false;
            }
          }}
          className={previewActionButtonClassName}
        >
          <RotateCcw className="h-4 w-4" aria-hidden="true" />
          {translate(
            status === 'pending' ? 'gallery.app.restoringItem' : 'gallery.app.restoreItem'
          )}
        </ProductActionButton>
        {status === 'failed' ? (
          <p role="alert" className="px-3 text-xs text-[var(--sniptale-color-danger)]">
            {translate('gallery.app.restoreItemFailed')}
          </p>
        ) : null}
      </div>
    </section>
  );
}

function getPreviewPrimaryActionLabel(item: PreviewPanelProps['item']) {
  if (import.meta.env.MODE === 'standalone' || item.type === 'quick-edit-project') return null;
  if (isGalleryMediaItem(item)) {
    if (item.kind === 'web-archive') return 'gallery.preview.openSnapshot';
    if (isImageKind(item.kind)) return 'gallery.preview.openInEditor';
  }
  return canOpenGalleryProject(item) ||
    (isGalleryScenarioPending(item) && item.lifecycle?.trashedAt === undefined)
    ? 'gallery.preview.openInEditor'
    : null;
}

function PreviewPrimaryActions(
  props: PreviewPanelProps & { onReview?: (projectId?: string) => void }
) {
  const { item, onEdit } = props;
  const library = useLibraryPage();
  const Icon = !library
    ? ArrowUpRight
    : item.kind === 'web-archive'
      ? BookOpen
      : item.type === 'scenario'
        ? IrisGuidesTours
        : IrisImageEditor;
  const onReview =
    canOpenReview(item) || (canEditVideo(item) && props.previewUrl) ? props.onReview : undefined;
  const available = useGalleryProjectOpenAvailability(item);
  const primaryLabel = getPreviewPrimaryActionLabel(item);
  const imageId =
    isGalleryMediaItem(item) && isImageKind(item.kind) ? (item.entityId ?? item.id) : null;
  const placements =
    item.type === 'quick-edit-project' && !item.unavailableReason
      ? item.project.placements
      : undefined;
  const originalId =
    item.type === 'image-project' && item.sourceAvailable
      ? item.project.sourceMediaId
      : item.type === 'quick-edit-project' && !item.unavailableReason && !placements
        ? (item.project.sourceMediaId ?? item.entityId)
        : null;
  const canOpenSnapshotScreenshot =
    isGalleryMediaItem(item) &&
    item.kind === 'web-archive' &&
    Boolean(props.onOpenSnapshotScreenshot);
  const canShowProjectDuplicate =
    !props.trashMode &&
    item.type === 'quick-edit-project' &&
    item.lifecycle?.trashedAt === undefined;
  return (
    <>
      {onReview ||
      canShowProjectDuplicate ||
      primaryLabel ||
      canOpenSnapshotScreenshot ||
      originalId ||
      placements?.length ? (
        <div className="space-y-1">
          {onReview && canEditVideo(item) && props.previewUrl ? (
            <VideoReviewActions
              mediaId={item.entityId ?? item.id}
              onOpen={onReview}
              request={props.reviewRequest?.id}
              onRequested={props.onReviewRequested}
            />
          ) : onReview && item.type === 'quick-edit-project' && canOpenReview(item) ? (
            <ReviewProjectActions id={item.entityId} onOpen={onReview} />
          ) : null}
          {canShowProjectDuplicate ? (
            <ReviewProjectDuplicateAction item={item} onOpen={onReview} />
          ) : null}
          {imageId ? (
            <ImageEditorActions
              key={imageId}
              mediaId={imageId}
              request={props.imageProjectPickerRequest}
              onRequested={props.onImageProjectPickerRequested}
            />
          ) : primaryLabel ? (
            <ReviewActionPair
              library
              primary
              pending={isGalleryScenarioPending(item) && !available}
              openTab={library ? async () => library.edit(item, true) : undefined}
            >
              <ProductActionButton
                compact
                tone="primary"
                type="button"
                data-ui="gallery.libraryPage.enter"
                onClick={onEdit}
                disabled={isGalleryScenarioPending(item) && !available}
                className={previewActionButtonClassName}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                {translate(primaryLabel)}
              </ProductActionButton>
            </ReviewActionPair>
          ) : null}
          {canOpenSnapshotScreenshot ? (
            <ReviewActionPair
              library
              pending={false}
              openTab={library ? async () => library.screenshot(true) : undefined}
            >
              <PreviewActionButton
                icon={library ? IrisImageEditor : ArrowUpRight}
                onClick={() => void props.onOpenSnapshotScreenshot?.()}
              >
                {translate('gallery.preview.openSnapshotScreenshotInEditor')}
              </PreviewActionButton>
            </ReviewActionPair>
          ) : null}
          {import.meta.env.MODE !== 'standalone' && originalId ? (
            <ProductActionButton
              compact
              tone="secondary"
              type="button"
              onClick={() => void openGalleryPage({ mediaId: originalId })}
              className={previewActionButtonClassName}
            >
              <FileImage className="h-4 w-4 shrink-0" aria-hidden="true" />
              {translate('gallery.preview.openImageOriginal')}
            </ProductActionButton>
          ) : null}
          {placements?.map((placement) => {
            const title = placement.filename || translate('gallery.preview.openImageOriginal');
            const detail = reviewPlacementLabel(placement);
            return import.meta.env.MODE === 'standalone' ? (
              <p key={placement.mediaId} className="break-all text-xs">
                {title} · {detail}
              </p>
            ) : (
              <ProductActionButton
                key={placement.mediaId}
                compact
                tone="secondary"
                type="button"
                title={translate('gallery.videoReview.sequenceShowSource') + ' · ' + title}
                data-ui="gallery.videoReview.showSource"
                onClick={() => void openGalleryPage({ mediaId: placement.mediaId })}
                className="gallery-preview-related"
              >
                <FileImage className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block truncate">{title}</span>
                  <span className="block text-xs text-[var(--sniptale-color-text-secondary)]">
                    {detail}
                  </span>
                </span>
              </ProductActionButton>
            );
          })}
        </div>
      ) : null}
      {isGalleryScenarioItem(item) || isGalleryScenarioExportItem(item) ? (
        <ScenarioViewingActions
          projectId={item.project.id}
          {...(item.project.workspaceRevision === undefined
            ? {}
            : { revision: item.project.workspaceRevision })}
          availability={item.project.availability}
          sourceInTrash={item.project.lifecycle?.trashedAt !== undefined}
          sourceLifecycleUpdatedAt={item.project.lifecycle?.updatedAt}
          {...(isGalleryScenarioExportItem(item) ? { exportEntry: item.exportEntry } : {})}
          layout="inspector"
        />
      ) : null}
    </>
  );
}

function PreviewDeleteAction(props: Pick<PreviewPanelProps, 'onDelete' | 'trashMode'>) {
  return <GalleryDeletionActions trashMode={Boolean(props.trashMode)} onDelete={props.onDelete} />;
}

export function PreviewReadFailure(
  props: Pick<PreviewPanelProps, 'previewLoadStatus' | 'onRetryPreview' | 'onDelete' | 'trashMode'>
) {
  if (props.previewLoadStatus !== 'missing' && props.previewLoadStatus !== 'error') return null;
  return (
    <section
      data-ui="gallery.preview.readFailure"
      aria-label={translate('gallery.preview.readFailure')}
      className="space-y-2 rounded-[6px] border border-[var(--sniptale-color-danger)]
        bg-[var(--sniptale-color-danger-soft)] p-3"
    >
      <h3
        className="flex items-center gap-2 text-[13px] leading-[18px] font-medium
        text-[var(--sniptale-color-text-primary)]"
      >
        <TriangleAlert
          size={14}
          className="shrink-0 text-[var(--sniptale-color-danger)]"
          aria-hidden="true"
        />
        {translate('gallery.preview.readFailure')}
      </h3>
      <p className="text-xs text-[var(--sniptale-color-text-secondary)]">
        {translate(
          props.previewLoadStatus === 'missing'
            ? 'gallery.preview.mediaMissing'
            : 'gallery.preview.mediaUnavailable'
        )}
      </p>
      <div className="grid gap-1">
        {props.onRetryPreview ? (
          <ProductActionButton
            compact
            type="button"
            tone="secondary"
            className={previewActionButtonClassName}
            onClick={(event) => {
              const inspector = event.currentTarget.closest<HTMLElement>(
                '[data-ui="gallery.preview.inspector"]'
              );
              inspector?.focus({ preventScroll: true });
              props.onRetryPreview?.();
            }}
          >
            <RotateCcw size={14} aria-hidden="true" />
            {translate('common.actions.retry')}
          </ProductActionButton>
        ) : null}
        <PreviewDeleteAction {...props} />
      </div>
    </section>
  );
}

export function PreviewActions(
  props: PreviewPanelProps & { onReview?: (projectId?: string) => void; children?: ReactNode }
) {
  const hasReadFailure =
    props.previewLoadStatus === 'missing' || props.previewLoadStatus === 'error';
  if (props.trashMode)
    return (
      <>
        <PreviewRestoreAction {...props} />
        {props.children}
        {hasReadFailure ? null : <PreviewDeleteAction {...props} />}
      </>
    );
  const { item, onCopy, onDownload } = props;
  const canDownload =
    isGalleryMediaItem(item) || (isGalleryScenarioExportItem(item) && !!item.exportEntry.html);
  const canCopy = isGalleryMediaItem(item) && isImageKind(item.kind);
  const canUseImageAggregateActions =
    isGalleryMediaItem(item) && usesGalleryImagePresentation(item);
  const hasEditedImageContent = canUseImageAggregateActions && item.imageContentState === 'edited';
  const hasFileActions =
    Boolean(props.onBackup) ||
    canDownload ||
    canCopy ||
    (canUseImageAggregateActions && Boolean(props.onSaveCopy)) ||
    (hasEditedImageContent && Boolean(props.onDownloadOriginal));
  const hasChangeActions = hasEditedImageContent && Boolean(props.onRestoreOriginal);

  const showActionsHeading = Boolean(
    getPreviewPrimaryActionLabel(item) ||
    (props.onReview && (canOpenReview(item) || (canEditVideo(item) && props.previewUrl))) ||
    (item.type === 'quick-edit-project' && item.lifecycle?.trashedAt === undefined) ||
    hasChangeActions ||
    isGalleryScenarioItem(item) ||
    isGalleryScenarioExportItem(item)
  );

  return (
    <>
      <section key={item.id} aria-label={translate('gallery.preview.actions')}>
        {showActionsHeading ? (
          <div id="preview-actions-heading" className={previewSectionLabelClassName + ' sr-only'}>
            {translate('gallery.preview.actions')}
          </div>
        ) : null}
        <div className="space-y-2.5">
          <div className="gallery-preview-primary empty:hidden">
            <PreviewPrimaryActions {...props} />
          </div>
          {hasFileActions ? (
            <PreviewActionGroup label={translate('gallery.preview.fileActions')}>
              {canDownload ? (
                <PreviewActionButton
                  icon={Download}
                  onClick={onDownload}
                  success={translate('gallery.preview.downloadStarted')}
                  disabled={isGalleryScenarioExportItem(item) && !item.exportEntry.html}
                >
                  {translate('gallery.preview.download')}
                </PreviewActionButton>
              ) : null}
              {hasEditedImageContent && props.onDownloadOriginal ? (
                <PreviewActionButton
                  icon={FileDown}
                  onClick={() => props.onDownloadOriginal?.()}
                  success={translate('gallery.preview.downloadStarted')}
                >
                  {translate('gallery.preview.downloadOriginal')}
                </PreviewActionButton>
              ) : null}
              {canCopy ? (
                <PreviewActionButton
                  icon={Copy}
                  onClick={onCopy}
                  success={translate('gallery.preview.copied')}
                >
                  {translate('gallery.preview.copy')}
                </PreviewActionButton>
              ) : null}
              {canUseImageAggregateActions && props.onSaveCopy ? (
                <PreviewActionButton
                  icon={CopyPlus}
                  onClick={() => props.onSaveCopy?.()}
                  success={translate('gallery.preview.copySaved')}
                >
                  {translate('gallery.preview.saveCopy')}
                </PreviewActionButton>
              ) : null}
              {props.onBackup ? (
                <PreviewActionButton icon={Archive} onClick={props.onBackup}>
                  {translate('gallery.app.selectionBackup')}
                </PreviewActionButton>
              ) : null}
            </PreviewActionGroup>
          ) : null}
          {hasChangeActions ? (
            <PreviewActionGroup label={translate('gallery.preview.changeActions')}>
              {hasEditedImageContent && props.onRestoreOriginal ? (
                <PreviewActionButton icon={RotateCcw} onClick={() => props.onRestoreOriginal?.()}>
                  {translate('gallery.preview.restoreOriginal')}
                </PreviewActionButton>
              ) : null}
            </PreviewActionGroup>
          ) : null}
        </div>
      </section>
      {props.children}
      {hasReadFailure ? null : (
        <div
          data-ui="gallery.preview.lifecycle-actions"
          className="border-t border-[var(--sniptale-color-border-subtle)] pt-2"
        >
          <PreviewDeleteAction {...props} />
        </div>
      )}
    </>
  );
}

export function PreviewPromotionAction(
  props: Pick<PreviewPanelProps, 'item' | 'onPromote' | 'trashMode'>
) {
  const savesOriginal = isGalleryMediaItem(props.item) && props.item.savedIndependently === false;
  if (
    props.trashMode ||
    (!savesOriginal && props.item.lifecycle?.storageClass !== 'temporary') ||
    !props.onPromote
  ) {
    return null;
  }

  return (
    <PromotionAction
      key={props.item.id}
      className={`${getControlIconButtonClassName()} !h-8 !w-8 !rounded-[4px]`}
      onPromote={props.onPromote}
      savesOriginal={savesOriginal}
      visible
    />
  );
}
