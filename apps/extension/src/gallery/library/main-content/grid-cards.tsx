import {
  FolderCardLocation,
  MoveCard,
  GalleryFolderContext,
  shouldShowFolderPath,
} from '../folders/navigation';
import { canSelectGalleryCard } from '../folders/items';
import { AudioLines, ArrowUpRight, BookOpen } from 'lucide-react';
import { IrisImageEditor } from '../../../ui/application-icons';
import { useLibraryPage } from '../actions/library-page';
import { canOpenGalleryProject } from '../items/types';
import { GalleryAudioButton } from './audio-preview';
import { formatDurationLabel } from '../../../composition/audio-recording/format';
import { useReviewMenu } from './review-menu';
import type { OpenGalleryProject } from '../review-target';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import type { GalleryCardNavigation } from './keyboard-navigation';
import {
  buildGalleryListUnits,
  buildGalleryListLayout,
  GALLERY_LIST_ROW_HEIGHT,
} from './recording-units';
import { GalleryProjectDetails } from '../ui/project-presentation';
import { GRID_GAP } from '../constants';
import {
  getGalleryGridCardHeight,
  getGalleryGridCardWidth,
  isAudioCollection,
} from '../grid-layout';
import { isGalleryMediaItem, isGalleryRemoteItem, type GalleryItem } from '../items';
import {
  isImageKind,
  getGalleryItemKindLabel,
  getGalleryItemIcon,
  getRecordingGroupRoleLabel,
  MediaThumb,
} from '../ui';
import {
  GalleryGridDetails,
  GalleryListDetails,
  GalleryPreviewRecovery,
  isGalleryPreviewUnavailable,
  getGallerySourcePresentation,
} from './grid-card-details';
import type { GalleryMainContentProps } from './types';
import { translate, useAppLocale } from '../../../platform/i18n';
import { GALLERY_LIST_LAYOUT_STYLE } from './list-header';
import { memo, useContext, useMemo, type MouseEventHandler, type ReactNode } from 'react';
import { useCardActions } from './use-card-actions';
import { formatBytes, formatCompactBytes } from '../../../platform/i18n/format-bytes';
import { GallerySelectionButton } from './selection-button';
import { GalleryGridCardDate, GalleryCardExpiration } from './grid-card-date';

function cx(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(' ');
}

const GALLERY_LIST_ROW_CLASS_NAME = [
  'relative grid min-w-0 items-center gap-3 px-3 py-2.5',
  'border',
  'data-[selected=true]:border-[var(--sniptale-color-border-accent-strong)]',
].join(' ');

const galleryMaterialFocusClassName = [
  'focus-visible:outline-2 focus-visible:outline-offset-[-3px]',
  'focus-visible:outline-[var(--sniptale-color-focus-ring)]',
].join(' ');

type GalleryPreviewOpenHandler = (
  item: GalleryItem,
  options?: { inspectorCollapsed?: boolean }
) => void;

type GalleryGridCardProps = {
  item: GalleryItem;
  navigation?: GalleryCardNavigation;
  onPreviewOpen: GalleryPreviewOpenHandler;
  onProjectOpen?: OpenGalleryProject;
  previewRecoveryAllowed: boolean;
  onToggleSelection: GalleryMainContentProps['onToggleSelection'];
  selected: boolean;
  rowIndex?: number | undefined;
  style?: { height?: string; left?: string; top?: string; width?: string };
  viewMode: GalleryMainContentProps['viewMode'];
};

function getGalleryGridCardClassName(
  selected: boolean,
  viewMode: GalleryMainContentProps['viewMode']
) {
  return cx(
    'group overflow-hidden transition-colors',
    viewMode === 'list'
      ? GALLERY_LIST_ROW_CLASS_NAME
      : [
          'flex flex-col [contain:layout_paint]',
          'rounded-[4px] border bg-[var(--sniptale-color-surface-panel)]',
        ].join(' '),
    selected
      ? 'border-[var(--sniptale-color-border-accent-strong)]'
      : viewMode === 'list'
        ? 'border-x-transparent border-t-transparent border-b-[var(--sniptale-color-border-subtle)]'
        : 'border-[var(--sniptale-color-border-soft)] hover:border-[var(--sniptale-color-border-strong)]'
  );
}

function useCardEditorActions(item: GalleryItem, enabled: boolean, isList: boolean) {
  const library = useLibraryPage();
  const editable =
    library &&
    enabled &&
    !item.folderVersionConflict &&
    item.lifecycle?.trashedAt === undefined &&
    ((isGalleryMediaItem(item) && (item.kind === 'web-archive' || isImageKind(item.kind))) ||
      (item.type === 'image-project' && canOpenGalleryProject(item)));
  if (!editable) return null;
  const label = translate(
    item.kind === 'web-archive' ? 'gallery.preview.openSnapshot' : 'gallery.preview.openInEditor'
  );
  const Icon = item.kind === 'web-archive' ? BookOpen : IrisImageEditor;
  return (
    <div
      className={cx(
        'flex shrink-0 items-center rounded-[4px]',
        !isList && 'bg-[var(--sniptale-color-surface-panel)]'
      )}
    >
      <ProductActionButton
        compact
        tone="secondary"
        type="button"
        aria-label={label}
        title={label}
        data-ui="gallery.libraryPage.enter"
        className="h-8 w-8 !p-0"
        onClick={() => library.edit(item)}
      >
        <Icon className="h-4 w-4" aria-hidden="true" />
      </ProductActionButton>
      <ProductActionButton
        compact
        tone="secondary"
        type="button"
        aria-label={translate('gallery.preview.reviewNewTab')}
        title={translate('gallery.preview.reviewNewTab')}
        data-ui="gallery.libraryPage.newTab"
        className="h-8 w-8 !p-0"
        onClick={() => library.edit(item, true)}
      >
        <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
      </ProductActionButton>
    </div>
  );
}

function GalleryGridCardMedia(
  props: Pick<
    GalleryGridCardProps,
    'viewMode' | 'item' | 'onPreviewOpen' | 'onProjectOpen' | 'previewRecoveryAllowed'
  > & { menu?: ReactNode; editorActions?: ReactNode }
) {
  const isList = props.viewMode === 'list';
  const { item } = props;
  const folders = useContext(GalleryFolderContext);
  const showingPath = shouldShowFolderPath(folders, item);
  const audio = item.kind === 'audio';
  const duration =
    'duration' in item &&
    item.duration !== null &&
    Number.isFinite(item.duration) &&
    item.duration > 0
      ? formatDurationLabel(item.duration)
      : null;
  const source = getGallerySourcePresentation(item);
  const origin = source.detail || source.label;
  const context = [origin, ...item.tags].filter(Boolean).join(' · ');

  return (
    <div
      className={cx(
        'relative overflow-hidden bg-[var(--sniptale-color-surface-canvas)]',
        audio && 'gallery-audio-sample',
        isList
          ? [
              'h-[72px] w-full min-w-0 rounded-[var(--sniptale-radius-md)]',
              'border border-[var(--sniptale-color-border-soft)]',
            ].join(' ')
          : 'min-h-0 w-full flex-1'
      )}
      data-ui={isList ? undefined : 'gallery.grid.thumbnail-viewport'}
      role={isList ? 'cell' : undefined}
    >
      <button
        type="button"
        onClick={() => props.onPreviewOpen(props.item)}
        className="absolute inset-0 z-0 cursor-pointer focus-visible:z-10 focus-visible:outline-2
          focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--sniptale-color-focus-ring)]"
        aria-label={props.item.filename}
        title={item.filename}
      />
      {audio ? (
        <div
          className="pointer-events-none absolute inset-0 flex items-center justify-center gap-1.5 px-1"
          data-ui="gallery.thumb.audio"
        >
          {isGalleryMediaItem(item) && props.previewRecoveryAllowed ? (
            <div
              className={cx(
                'flex min-w-0 items-center',
                isList ? 'gap-1' : 'w-full max-w-80 gap-2 px-3'
              )}
            >
              <GalleryAudioButton
                item={item}
                compact={isList}
                duration={duration}
                id={item.entityId ?? item.id}
                name={item.filename}
              />
            </div>
          ) : (
            <>
              <AudioLines aria-hidden="true" size={18} />
              {duration && (
                <span className="text-xs tabular-nums text-[var(--sniptale-color-text-secondary)]">
                  {duration}
                </span>
              )}
            </>
          )}
        </div>
      ) : (
        <>
          <MediaThumb
            showProjectHint={!isList && props.item.type !== 'scenario'}
            item={props.item}
            fit="contain"
            deferUntilVisible={
              isList &&
              (props.item.type === 'scenario' ||
                props.item.type === 'video-project' ||
                props.item.type === 'quick-edit-project' ||
                isGalleryRemoteItem(props.item))
            }
          />
          {duration && (
            <span
              data-ui="gallery.card.duration"
              className="gallery-media-label pointer-events-none absolute bottom-1.5 right-1.5 tabular-nums"
            >
              {duration}
            </span>
          )}
        </>
      )}
      {props.menu || folders || props.editorActions ? (
        <div
          className={cx(
            'absolute z-10 flex items-center gap-1 opacity-0 transition-opacity duration-150',
            'group-hover:opacity-100 group-focus-within:opacity-100 has-[[aria-expanded=true]]:opacity-100',
            isList ? 'right-1 top-1' : 'right-2 top-2'
          )}
        >
          {props.editorActions}
          <MoveCard item={item} />
          {props.menu}
        </div>
      ) : null}
      {!isList && isGalleryPreviewUnavailable(props.item) ? (
        <GalleryPreviewRecovery
          {...(props.previewRecoveryAllowed && props.onProjectOpen
            ? { onOpen: () => props.onProjectOpen?.(props.item) }
            : {})}
        />
      ) : null}
      {!isList && <FolderCardLocation item={item} />}
      {!isList && context && !showingPath ? (
        <span
          className={cx(
            'gallery-media-label pointer-events-none absolute bottom-1.5 left-1.5 truncate',
            duration && !audio ? 'max-w-[calc(100%-5rem)]' : 'max-w-[calc(100%-12px)]'
          )}
        >
          {context}
        </span>
      ) : null}
      {!isList ? <GalleryCardExpiration items={[props.item]} /> : null}
    </div>
  );
}

function GalleryGridCardSelectionControl(props: {
  onPreviewOpen: GalleryPreviewOpenHandler;
  item: GalleryItem;
  onToggleSelection: GalleryMainContentProps['onToggleSelection'];
  selected: boolean;
}) {
  const icon = <GalleryGridCardKindBadge item={props.item} />;
  if (!canSelectGalleryCard(props.item))
    return (
      <button
        type="button"
        className="absolute inset-0 z-10 flex cursor-pointer items-center pl-1"
        aria-label={props.item.filename}
        onClick={() => props.onPreviewOpen(props.item)}
      >
        {icon}
      </button>
    );
  return (
    <GallerySelectionButton
      selected={props.selected}
      idleIcon={icon}
      label={translate('gallery.app.selectItem')}
      onClick={(event) => props.onToggleSelection(props.item.id, { shiftKey: event.shiftKey })}
    />
  );
}

function getCardKindLabel(item: GalleryItem) {
  return item.type === 'image-project'
    ? translate('gallery.preview.imageProject')
    : getGalleryItemKindLabel(item.kind);
}

function GalleryGridCardKindBadge({ item }: { item: GalleryItem }) {
  const Icon = getGalleryItemIcon(item);

  return (
    <span
      className="inline-flex h-4 w-4 shrink-0 items-center justify-center text-[var(--sniptale-color-text-secondary)]"
      data-ui="gallery.card.kind"
      title={getCardKindLabel(item)}
    >
      <Icon className="h-4 w-4" aria-hidden="true" />
    </span>
  );
}

function GalleryListKindCell({ item }: { item: GalleryItem }) {
  const Icon = getGalleryItemIcon(item);
  const label = getCardKindLabel(item);

  return (
    <div
      className="flex h-8 w-8 items-center justify-center text-[var(--sniptale-color-text-secondary)]"
      title={label}
      aria-label={label}
      role="cell"
    >
      <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
    </div>
  );
}

const GalleryGridCard = memo(
  function GalleryGridCard(props: GalleryGridCardProps) {
    useAppLocale();
    const isList = props.viewMode === 'list';
    const editorActions = useCardEditorActions(props.item, props.previewRecoveryAllowed, isList);
    const menu = useReviewMenu(
      props.item,
      props.previewRecoveryAllowed ? props.onProjectOpen : undefined
    );
    const leading = (
      <GalleryGridCardSelectionControl
        onPreviewOpen={props.onPreviewOpen}
        item={props.item}
        selected={props.selected}
        onToggleSelection={props.onToggleSelection}
      />
    );
    const media = (
      <GalleryGridCardMedia
        menu={menu.trigger}
        editorActions={isList ? null : editorActions}
        item={props.item}
        onPreviewOpen={props.onPreviewOpen}
        {...(props.onProjectOpen ? { onProjectOpen: props.onProjectOpen } : {})}
        previewRecoveryAllowed={props.previewRecoveryAllowed}
        viewMode={props.viewMode}
      />
    );

    return (
      <article
        {...menu.events}
        style={
          isList
            ? { ...GALLERY_LIST_LAYOUT_STYLE, ...props.style }
            : props.style
              ? { position: 'absolute', ...props.style }
              : undefined
        }
        className={cx(
          getGalleryGridCardClassName(props.selected, props.viewMode),
          props.navigation && galleryMaterialFocusClassName
        )}
        role={isList ? 'row' : 'group'}
        aria-rowindex={props.rowIndex}
        data-gallery-keyboard-id={props.item.id}
        tabIndex={
          props.navigation ? (props.navigation.activeId === props.item.id ? 0 : -1) : undefined
        }
        aria-label={props.item.filename}
        data-ui={isList ? 'gallery.list.row' : undefined}
        data-selected={isList ? props.selected : undefined}
      >
        {isList ? (
          <>
            <div className="flex items-center justify-center" role="cell">
              {canSelectGalleryCard(props.item) ? (
                <GallerySelectionButton
                  alwaysVisible
                  selected={props.selected}
                  label={translate('gallery.app.selectItem')}
                  onClick={(event) =>
                    props.onToggleSelection(props.item.id, {
                      shiftKey: event.shiftKey,
                    })
                  }
                />
              ) : (
                <div className="h-8 w-8 shrink-0" />
              )}
            </div>
            <GalleryListKindCell item={props.item} />
            {media}
            <GalleryListDetails
              editorActions={editorActions}
              item={props.item}
              onPreviewOpen={props.onPreviewOpen}
              {...(props.onProjectOpen ? { onProjectOpen: props.onProjectOpen } : {})}
              previewUnavailable={isGalleryPreviewUnavailable(props.item)}
              {...(isGalleryPreviewUnavailable(props.item) &&
              props.previewRecoveryAllowed &&
              props.onProjectOpen
                ? { onRetryPreview: () => props.onProjectOpen?.(props.item) }
                : {})}
            />
          </>
        ) : (
          <>
            {media}
            {props.item.type !== 'scenario' &&
            props.item.type !== 'video-project' &&
            props.item.type !== 'quick-edit-project' &&
            !isGalleryRemoteItem(props.item) ? (
              <GalleryGridDetails
                leading={leading}
                compact={props.viewMode === 'compact-grid'}
                item={props.item}
                onPreviewOpen={props.onPreviewOpen}
              />
            ) : null}
          </>
        )}
        {!isList ? (
          <GalleryProjectDetails
            leading={leading}
            item={props.item}
            viewMode={props.viewMode}
            onPreviewOpen={props.onPreviewOpen}
            {...(props.onProjectOpen ? { onOpen: props.onProjectOpen } : {})}
          />
        ) : null}
        {menu.panel}
      </article>
    );
  },
  (left, right) =>
    left.item === right.item &&
    left.rowIndex === right.rowIndex &&
    left.selected === right.selected &&
    left.viewMode === right.viewMode &&
    left.previewRecoveryAllowed === right.previewRecoveryAllowed &&
    left.onPreviewOpen === right.onPreviewOpen &&
    left.onProjectOpen === right.onProjectOpen &&
    left.onToggleSelection === right.onToggleSelection &&
    Boolean(left.navigation) === Boolean(right.navigation) &&
    (left.navigation?.activeId === left.item.id) ===
      (right.navigation?.activeId === right.item.id) &&
    sameCardStyle(left.style, right.style)
);

function sameCardStyle(left: GalleryGridCardProps['style'], right: GalleryGridCardProps['style']) {
  return (
    Boolean(left) === Boolean(right) &&
    left?.height === right?.height &&
    left?.width === right?.width &&
    left?.top === right?.top &&
    left?.left === right?.left
  );
}

function GalleryRecordingGroupOpenCommand(props: { onOpen: MouseEventHandler<HTMLElement> }) {
  return (
    <ProductActionButton tone="secondary" compact onClick={props.onOpen} className="shrink-0">
      {translate('gallery.preview.openRecordingGroupShort')}
    </ProductActionButton>
  );
}

function RecordingGroupListActions({
  item,
  groupId,
  open,
}: {
  item: GalleryItem;
  groupId: string;
  open: OpenGalleryProject;
}) {
  const menu = useReviewMenu(item, open, groupId);
  return (
    <div className="flex items-center gap-1" {...menu.events}>
      {menu.show ? <GalleryRecordingGroupOpenCommand onOpen={menu.show} /> : null}
      {menu.trigger}
      {menu.panel}
    </div>
  );
}

function GalleryRecordingGroupDetails(props: {
  leading: ReactNode;
  items: GalleryItem[];
  showMenu?: MouseEventHandler<HTMLElement> | undefined;
  viewMode: GalleryGridCardProps['viewMode'];
}) {
  const firstItem = props.items[0];
  if (!firstItem) return null;

  const isCompact = props.viewMode === 'compact-grid';
  const projectName = props.items.find(isGalleryMediaItem)?.recordingGroupView?.projectName;
  const totalSize = props.items.reduce((total, item) => total + item.size, 0);

  return (
    <div
      className={
        isCompact
          ? `group/gallery-caption relative flex h-[58px] shrink-0 items-center border-t
          border-[var(--sniptale-color-border-soft)] px-2 py-2`
          : `group/gallery-caption relative grid h-[72px] shrink-0 content-center
          grid-cols-[32px_minmax(0,1fr)_auto] grid-rows-[24px_16px] gap-x-2 gap-y-1
          border-t border-[var(--sniptale-color-border-soft)] px-3`
      }
      data-ui={isCompact ? 'gallery.compact.group-details' : 'gallery.large.group-details'}
    >
      {props.leading}
      {!isCompact && (
        <div
          className={`col-start-2 row-start-1 h-6 min-w-0 truncate text-[13px] leading-6 font-medium
          text-[var(--sniptale-color-text-primary)] ${props.showMenu ? '' : 'col-span-2'}`}
          title={projectName ?? translate('gallery.preview.multiTrackRecording')}
        >
          {projectName ?? translate('gallery.preview.multiTrackRecording')}
        </div>
      )}
      <div
        data-ui={isCompact ? 'gallery.compact.group-metadata' : 'gallery.large.group-metadata'}
        className={`flex min-w-0 w-full items-center justify-between gap-2 whitespace-nowrap text-xs tabular-nums
          ${
            isCompact
              ? 'pl-9 text-[var(--sniptale-color-text-muted)]'
              : 'col-start-2 col-span-2 row-start-2 text-[var(--sniptale-color-text-secondary)]'
          }`}
      >
        <GalleryGridCardDate items={props.items} />
        <span className="shrink-0">
          {totalSize > 0
            ? isCompact
              ? formatCompactBytes(totalSize)
              : formatBytes(totalSize)
            : '—'}
        </span>
      </div>
      {!isCompact && props.showMenu ? (
        <div className="relative z-20 col-start-3 row-start-1 flex items-center justify-end">
          <GalleryRecordingGroupOpenCommand onOpen={props.showMenu} />
        </div>
      ) : null}
    </div>
  );
}

type GalleryRecordingGroupGridCardProps = {
  representativeId: string;
  navigation?: GalleryCardNavigation;
  items: GalleryItem[];
  onPreviewOpen: GalleryPreviewOpenHandler;
  onRecordingGroupOpen?: OpenGalleryProject;
  onToggleSelection: GalleryGridCardProps['onToggleSelection'];
  selectedIds: Set<string>;
  style: GalleryGridCardProps['style'];
  viewMode: GalleryGridCardProps['viewMode'];
};

const GalleryRecordingGroupGridCard = memo(
  function GalleryRecordingGroupGridCard(props: GalleryRecordingGroupGridCardProps) {
    useAppLocale();
    const selectableItems = props.items.filter(canSelectGalleryCard);
    const allSelected =
      selectableItems.length > 0 && selectableItems.every((item) => props.selectedIds.has(item.id));
    const firstItem = props.items[0];
    const groupId = firstItem?.recordingGroupView?.groupId;
    const menu = useReviewMenu(firstItem, props.onRecordingGroupOpen, groupId, props.items);
    if (!firstItem) return null;

    return (
      <article
        {...menu.events}
        style={props.style ? { position: 'absolute', ...props.style } : undefined}
        data-ui="gallery.recording-group.card"
        data-gallery-keyboard-id={props.representativeId}
        tabIndex={
          props.navigation
            ? props.navigation.activeId === props.representativeId
              ? 0
              : -1
            : undefined
        }
        role="group"
        aria-label={`${translate('gallery.preview.multiTrackRecording')}: ${firstItem.filename}`}
        className={cx(
          'group flex flex-col overflow-hidden rounded-[var(--sniptale-radius-lg)] [contain:layout_paint]',
          props.navigation && galleryMaterialFocusClassName,
          'border bg-[var(--sniptale-color-surface-panel)] transition-colors',
          allSelected
            ? 'border-[var(--sniptale-color-border-accent-strong)]'
            : 'border-[var(--sniptale-color-border-soft)] hover:border-[var(--sniptale-color-border-strong)]'
        )}
      >
        <div
          className="relative grid min-h-0 w-full flex-1 overflow-hidden
          bg-[var(--sniptale-color-surface-canvas)]"
          data-ui="gallery.grid.thumbnail-viewport"
          style={{
            gridTemplateColumns: `repeat(${Math.min(3, Math.max(1, props.items.length))}, minmax(0, 1fr))`,
          }}
        >
          <FolderCardLocation item={firstItem} />
          <div
            className="absolute right-2 top-2 z-10 flex gap-1 opacity-0 transition-opacity duration-150
                group-hover:opacity-100 group-focus-within:opacity-100 has-[[aria-expanded=true]]:opacity-100"
          >
            <MoveCard item={firstItem} group />
            {menu.trigger}
          </div>
          {props.items.map((item) => {
            const role = item.recordingGroupView
              ? getRecordingGroupRoleLabel(item.recordingGroupView?.role ?? 'display')
              : getCardKindLabel(item);
            const sourceLabel = item.recordingGroupView?.sourceLabel;

            return (
              <button
                key={item.id}
                data-review-member={item.id}
                type="button"
                onClick={() => props.onPreviewOpen(item)}
                aria-label={`${role}: ${sourceLabel ?? item.filename}`}
                className="relative min-h-0 min-w-0 cursor-pointer overflow-hidden border-r
                border-[var(--sniptale-color-border-soft)] last:border-r-0
                focus-visible:z-[1] focus-visible:outline-2 focus-visible:outline-offset-[-2px]
                focus-visible:outline-[var(--sniptale-color-focus-ring)]"
              >
                <MediaThumb item={item} fit="contain" />
                <span
                  className="pointer-events-none absolute inset-x-1 bottom-1 rounded-[4px]
                  border border-[var(--sniptale-color-border-soft)]
                  bg-[color:color-mix(in_srgb,var(--sniptale-color-surface-panel)_88%,transparent)]
                  px-1.5 py-0.5 text-left text-[11px] leading-tight text-[var(--sniptale-color-text-primary)]
                  backdrop-blur-[2px]"
                >
                  <span className="block truncate font-semibold">{role}</span>
                  {sourceLabel ? (
                    <span className="mt-0.5 block truncate text-[var(--sniptale-color-text-secondary)]">
                      {sourceLabel}
                    </span>
                  ) : null}
                </span>
              </button>
            );
          })}
          <GalleryCardExpiration items={props.items} />
        </div>
        <GalleryRecordingGroupDetails
          leading={
            <GallerySelectionButton
              selected={allSelected}
              idleIcon={<GalleryGridCardKindBadge item={firstItem} />}
              label={translate('gallery.app.selectRecordingGroup')}
              onClick={(event) => {
                selectableItems.forEach((item) => {
                  if (event.shiftKey || allSelected || !props.selectedIds.has(item.id)) {
                    if (event.shiftKey) props.onToggleSelection(item.id, { shiftKey: true });
                    else props.onToggleSelection(item.id);
                  }
                });
              }}
            />
          }
          items={props.items}
          showMenu={menu.show}
          viewMode={props.viewMode}
        />
        {menu.panel}
      </article>
    );
  },
  (left, right) =>
    left.items === right.items &&
    left.representativeId === right.representativeId &&
    left.selectedIds === right.selectedIds &&
    left.viewMode === right.viewMode &&
    left.onPreviewOpen === right.onPreviewOpen &&
    left.onRecordingGroupOpen === right.onRecordingGroupOpen &&
    left.onToggleSelection === right.onToggleSelection &&
    Boolean(left.navigation) === Boolean(right.navigation) &&
    (left.navigation?.activeId === left.representativeId) ===
      (right.navigation?.activeId === right.representativeId) &&
    sameCardStyle(left.style, right.style)
);

export function GalleryMediaList(
  props: Pick<
    GalleryMainContentProps,
    | 'trashMode'
    | 'filteredItems'
    | 'onPreviewOpen'
    | 'onRecordingGroupOpen'
    | 'onProjectOpen'
    | 'onToggleSelection'
    | 'selectedIds'
  > &
    Partial<Pick<GalleryMainContentProps, 'visibleItems'>> & {
      navigation?: GalleryCardNavigation;
      layout?: ReturnType<typeof buildGalleryListLayout>;
    }
) {
  const actions = useCardActions(props);
  const layout = useMemo(
    () => props.layout ?? buildGalleryListLayout(props.filteredItems),
    [props.layout, props.filteredItems]
  );
  const visible = new Set((props.visibleItems ?? layout.rows).map((item) => item.id));
  const unitIndexes = new Set(
    (props.visibleItems ?? layout.rows).map((item) => layout.unitByItem.get(item.id))
  );
  const units = [...unitIndexes].flatMap((index) =>
    index === undefined ? [] : [layout.positionedUnits[index]!]
  );
  const renderListCard = (item: GalleryItem, cardHeight: number) => (
    <GalleryGridCard
      key={item.id}
      style={{ height: `${cardHeight}px` }}
      rowIndex={layout.rowIndices.get(item.id)}
      item={item}
      {...(props.navigation ? { navigation: props.navigation } : {})}
      onPreviewOpen={actions.onPreviewOpen}
      {...(actions.onProjectOpen ? { onProjectOpen: actions.onProjectOpen } : {})}
      onToggleSelection={actions.onToggleSelection}
      selected={props.selectedIds.has(item.id)}
      previewRecoveryAllowed={!props.trashMode}
      viewMode="list"
    />
  );

  return (
    <div className="isolate" style={{ position: 'relative', height: layout.totalHeight }}>
      {units.map(({ unit, top, height, headerIndex }) => {
        if (unit.kind === 'item') {
          return (
            <div
              key={unit.item.id}
              style={{
                position: 'absolute',
                top,
                width: '100%',
              }}
            >
              {renderListCard(unit.item, height)}
            </div>
          );
        }
        const visibleMembers = unit.items.filter((item) => visible.has(item.id));
        const firstVisible = unit.items.indexOf(visibleMembers[0]!);
        const editorItem = unit.items[0];
        const projectName = unit.items.find(isGalleryMediaItem)?.recordingGroupView?.projectName;
        const selectableItems = unit.items.filter(canSelectGalleryCard);
        const allSelected =
          selectableItems.length > 0 &&
          selectableItems.every((item) => props.selectedIds.has(item.id));

        return (
          <div
            key={unit.groupId}
            style={{
              position: 'absolute',
              top: top + 8,
              height: height - 16,
              width: '100%',
            }}
            className={cx(
              'overflow-hidden rounded-[4px] border',
              'bg-[var(--sniptale-color-surface-panel)]',
              allSelected
                ? 'border-[var(--sniptale-color-border-accent-strong)]'
                : 'border-[var(--sniptale-color-border-soft)] hover:border-[var(--sniptale-color-border-strong)]'
            )}
            role="rowgroup"
          >
            <div
              style={GALLERY_LIST_LAYOUT_STYLE}
              className={cx(
                'grid h-8 min-w-0 items-center gap-3 px-3',
                'border-b border-[var(--sniptale-color-border-soft)]',
                'bg-[var(--sniptale-color-surface-muted)]'
              )}
              aria-rowindex={headerIndex}
              role="row"
            >
              <div
                className="col-span-full flex items-center justify-between gap-3 text-xs"
                role="cell"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="truncate font-semibold text-[var(--sniptale-color-text-primary)]">
                    {projectName ?? translate('gallery.preview.multiTrackRecording')}
                  </span>
                  <span className="shrink-0 tabular-nums text-[var(--sniptale-color-text-muted)]">
                    {projectName ? `${translate('gallery.preview.multiTrackRecording')} · ` : ''}
                    {translate('gallery.preview.recordingGroup')} {unit.memberCount}
                  </span>
                </div>
                {!props.trashMode && editorItem && <MoveCard item={editorItem} group />}
                {!props.trashMode && props.onRecordingGroupOpen && editorItem ? (
                  <RecordingGroupListActions
                    groupId={unit.groupId}
                    item={editorItem}
                    open={props.onRecordingGroupOpen}
                  />
                ) : null}
              </div>
            </div>
            <div
              aria-hidden="true"
              style={{ height: Math.max(0, firstVisible) * GALLERY_LIST_ROW_HEIGHT }}
            />
            {visibleMembers.map((item) => renderListCard(item, GALLERY_LIST_ROW_HEIGHT))}
            <div
              aria-hidden="true"
              style={{
                height:
                  Math.max(0, unit.items.length - firstVisible - visibleMembers.length) *
                  GALLERY_LIST_ROW_HEIGHT,
              }}
            />
          </div>
        );
      })}
    </div>
  );
}

function resolveGalleryGridCardStyle(args: {
  absoluteIndex: number;
  cardHeight: number;
  cardWidth: number;
  columnCount: number;
  rowTops: number[];
}) {
  const row = Math.floor(args.absoluteIndex / args.columnCount);
  const column = args.absoluteIndex % args.columnCount;

  return {
    height: `${args.cardHeight}px`,
    top: `${args.rowTops[row] ?? 0}px`,
    left: `${column * (args.cardWidth + GRID_GAP)}px`,
    width: `${args.cardWidth}px`,
  };
}

export function GalleryGridCanvas(
  props: Pick<
    GalleryMainContentProps,
    | 'trashMode'
    | 'filteredItems'
    | 'gridMetrics'
    | 'gridWidth'
    | 'onPreviewOpen'
    | 'onRecordingGroupOpen'
    | 'onProjectOpen'
    | 'onToggleSelection'
    | 'selectedIds'
    | 'viewMode'
    | 'visibleItems'
  > & { navigation?: GalleryCardNavigation }
) {
  const { gridMetrics, gridWidth, selectedIds, viewMode } = props;
  const { onPreviewOpen, onToggleSelection, onProjectOpen, onRecordingGroupOpen } =
    useCardActions(props);
  const groups = useMemo(
    () =>
      new Map(
        buildGalleryListUnits(props.filteredItems).flatMap((unit) =>
          unit.kind === 'recording-group' ? [[unit.groupId, unit.items] as const] : []
        )
      ),
    [props.filteredItems]
  );
  const cardWidth = getGalleryGridCardWidth(gridWidth, gridMetrics.columnCount);
  const audioOnly = useMemo(() => isAudioCollection(props.filteredItems), [props.filteredItems]);
  const gridMode = viewMode === 'large-grid' ? 'large-grid' : 'compact-grid';

  return (
    <div
      style={{
        height: `${gridMetrics.rowTops[gridMetrics.totalRows] ?? 0}px`,
        position: 'relative',
      }}
    >
      {props.visibleItems.map((item, index) => {
        const absoluteIndex = gridMetrics.startRow * gridMetrics.columnCount + index;
        const groupItems = item.recordingGroupView
          ? groups.get(item.recordingGroupView.groupId)
          : undefined;
        const style = resolveGalleryGridCardStyle({
          absoluteIndex,
          cardHeight: getGalleryGridCardHeight(gridMode, cardWidth, audioOnly),
          cardWidth,
          columnCount: gridMetrics.columnCount,
          rowTops: gridMetrics.rowTops,
        });

        if (groupItems && groupItems.length > 0) {
          return (
            <GalleryRecordingGroupGridCard
              key={`recording-group:${item.recordingGroupView?.groupId}`}
              items={groupItems}
              representativeId={item.id}
              {...(props.navigation ? { navigation: props.navigation } : {})}
              onPreviewOpen={onPreviewOpen}
              {...(!props.trashMode && onRecordingGroupOpen
                ? { onRecordingGroupOpen: onRecordingGroupOpen }
                : {})}
              onToggleSelection={onToggleSelection}
              selectedIds={selectedIds}
              style={style}
              viewMode={viewMode}
            />
          );
        }

        return (
          <GalleryGridCard
            key={item.id}
            item={item}
            {...(props.navigation ? { navigation: props.navigation } : {})}
            onPreviewOpen={onPreviewOpen}
            {...(onProjectOpen ? { onProjectOpen: onProjectOpen } : {})}
            onToggleSelection={onToggleSelection}
            selected={selectedIds.has(item.id)}
            previewRecoveryAllowed={!props.trashMode}
            style={style}
            viewMode={viewMode}
          />
        );
      })}
    </div>
  );
}
