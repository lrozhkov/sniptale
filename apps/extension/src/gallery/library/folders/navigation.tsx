import { createContext, useContext, useRef, useState } from 'react';
import {
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Ellipsis,
  Folder,
  FolderInput,
  FolderOpen,
  Plus,
  RotateCw,
  TriangleAlert,
} from 'lucide-react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { SegmentedSwitch } from '@sniptale/ui/segmented-switch';
import { ProductDropdownItem, ProductDropdownMenu } from '@sniptale/ui/product-menus/dropdown';
import { useMenuKeyboardNavigation } from '@sniptale/ui/floating-interactions/toolbar-navigation';
import {
  folderTree,
  type FolderNode,
  type FolderTree,
} from '../../../features/media-hub/folders/model';
import { translate } from '../../../platform/i18n';
import type { GalleryFolders } from '../types';
import type { GalleryItem } from '../items/types';
import { galleryFolderTarget, canMoveGalleryCard, galleryFile, scopeGalleryItems } from './items';
import { PromotionAction } from '../preview/promotion-action';

export interface FolderView {
  folders: GalleryFolders;
  allItems: GalleryItem[];
  query: string;
  busy: boolean;
  open(tree: FolderTree, folderId: string | null): void;
  promote?: ((item: GalleryItem) => Promise<void>) | undefined;
  backup(items: GalleryItem[], folder: FolderNode): void;
}

export const GalleryFolderContext = createContext<FolderView | null>(null);

export function treeName(tree: FolderTree) {
  return translate(tree === 'files' ? 'gallery.folders.files' : 'gallery.folders.projects');
}

export function folderPath(folders: GalleryFolders, tree: FolderTree, id: string | null) {
  return [treeName(tree), ...folders.index.path(id).map((node) => node.name)].join(' › ');
}

const iconButton = 'h-8 w-8 shrink-0 !p-0';
const rowButton = [
  'flex min-h-8 min-w-0 items-center gap-1.5 rounded-[4px] px-1.5 text-left text-[13px] leading-[18px]',
  'text-[var(--sniptale-color-text-secondary)]',
  'hover:bg-[var(--sniptale-color-surface-hover)] hover:text-[var(--sniptale-color-text-primary)]',
  'aria-current:bg-[var(--sniptale-color-surface-hover)] aria-current:text-[var(--sniptale-color-text-primary-strong)]',
  'focus-visible:outline-2 focus-visible:outline-offset-[-2px]',
  'focus-visible:outline-[var(--sniptale-color-focus-ring)]',
].join(' ');

function FolderMenu({ view, node, close }: { view: FolderView; node: FolderNode; close(): void }) {
  const menu = useRef<HTMLDivElement>(null);
  useMenuKeyboardNavigation({ containerRef: menu, autoFocusFirst: true });
  function contents() {
    return scopeGalleryItems(
      view.allItems,
      { tree: node.tree, folderId: node.id, index: view.folders.index, everywhere: false },
      true
    );
  }
  return (
    <ProductDropdownMenu variant="commands" className="my-1 w-full min-w-0">
      <div
        role="menu"
        ref={menu}
        aria-label={node.name}
        onFocus={(event) => event.target.scrollIntoView?.({ block: 'nearest' })}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            close();
          }
        }}
      >
        <ProductDropdownItem
          role="menuitem"
          onClick={() => {
            close();
            view.folders.setDialog({ kind: 'rename', folder: node });
          }}
        >
          {translate('gallery.folders.rename')}
        </ProductDropdownItem>
        <ProductDropdownItem
          role="menuitem"
          onClick={() => {
            close();
            view.folders.setDialog({ kind: 'move-folder', folder: node });
          }}
        >
          {translate('gallery.folders.move')}
        </ProductDropdownItem>
        {node.tree === 'files' && (
          <ProductDropdownItem
            role="menuitem"
            onClick={() => {
              close();
              view.folders.setDialog({ kind: 'download', items: contents(), folder: node });
            }}
          >
            {translate('gallery.folders.download')}
          </ProductDropdownItem>
        )}
        <ProductDropdownItem
          role="menuitem"
          onClick={() => {
            close();
            view.backup(contents(), node);
          }}
        >
          {translate('gallery.folders.backup')}
        </ProductDropdownItem>
        <ProductDropdownItem
          role="menuitem"
          danger
          onClick={() => {
            close();
            view.folders.setDialog({ kind: 'delete', folder: node });
          }}
        >
          {translate('gallery.folders.remove')}
        </ProductDropdownItem>
      </div>
    </ProductDropdownMenu>
  );
}

function FolderBranch({
  view,
  tree,
  node,
  depth,
}: {
  view: FolderView;
  tree: FolderTree;
  node?: FolderNode;
  depth: number;
}) {
  const { folders } = view;
  const [menu, setMenu] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = node?.id ?? null;
  const name = node?.name ?? treeName(tree);
  const children = folders.index.children(tree, id);
  const active = tree === folders.tree && id === folders.folderId;
  const expanded = folders.expanded.has(id ?? tree);
  const Icon = expanded ? ChevronDown : ChevronRight;
  return (
    <li>
      <div
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setMenu(false);
        }}
      >
        <div
          className="flex min-w-0 items-center"
          style={{ paddingInlineStart: Math.min(depth, 5) * 10 }}
        >
          {children.length ? (
            <button
              type="button"
              className={rowButton + ' w-6 shrink-0 !px-1'}
              aria-expanded={expanded}
              aria-label={translate(
                expanded ? 'gallery.folders.collapse' : 'gallery.folders.expand'
              ).replace('{name}', () => name)}
              onClick={() => folders.toggle(id ?? tree)}
            >
              <Icon size={16} aria-hidden />
            </button>
          ) : (
            <span className="w-6 shrink-0" />
          )}
          <button
            type="button"
            className={rowButton + ' flex-1' + (node ? '' : ' font-medium')}
            aria-current={active ? 'location' : undefined}
            title={name}
            onClick={() => view.open(tree, id)}
          >
            {active ? (
              <FolderOpen size={15} className="shrink-0" aria-hidden />
            ) : (
              <Folder size={15} className="shrink-0" aria-hidden />
            )}
            <span className="truncate">{name}</span>
          </button>
          {(!node || active) && (
            <ProductActionButton
              tone="secondary"
              compact
              type="button"
              className={iconButton}
              disabled={view.busy}
              data-command-chrome="true"
              aria-label={translate('gallery.folders.createIn').replace('{name}', () => name)}
              title={translate('gallery.folders.create')}
              onClick={() => folders.setDialog({ kind: 'create', tree, parentId: id })}
            >
              <Plus size={16} aria-hidden />
            </ProductActionButton>
          )}
          {node && (
            <button
              ref={trigger}
              type="button"
              className={rowButton + ' w-7 shrink-0'}
              aria-label={translate('gallery.folders.actions').replace('{name}', () => name)}
              aria-haspopup="menu"
              aria-expanded={menu}
              disabled={view.busy}
              onClick={() => setMenu(!menu)}
            >
              <Ellipsis size={16} aria-hidden />
            </button>
          )}
        </div>
        {menu && node && (
          <FolderMenu
            view={view}
            node={node}
            close={() => {
              trigger.current?.focus({ preventScroll: true });
              setMenu(false);
            }}
          />
        )}
      </div>
      {expanded && children.length > 0 && (
        <ul>
          {children.map((child) => (
            <FolderBranch key={child.id} view={view} tree={tree} node={child} depth={depth + 1} />
          ))}
        </ul>
      )}
    </li>
  );
}

export function GalleryFolderTree({ compact, expand }: { compact: boolean; expand(): void }) {
  const view = useContext(GalleryFolderContext);
  if (!view) return null;
  const { folders } = view;
  function choose(active: boolean) {
    folders.setMode(active);
    if (active && !folders.snapshot) void folders.refresh();
  }
  if (compact)
    return (
      <ProductActionButton
        tone="secondary"
        compact
        type="button"
        className={iconButton}
        aria-label={translate('gallery.folders.folders')}
        title={translate('gallery.folders.folders')}
        onClick={() => {
          expand();
          choose(true);
        }}
      >
        <FolderOpen size={16} aria-hidden />
      </ProductActionButton>
    );
  return (
    <div className="mb-1 space-y-1">
      <SegmentedSwitch
        activeId={folders.active ? 'folders' : 'categories'}
        onChange={(value) => choose(value === 'folders')}
        appearance="neutral"
        density="compact"
        ariaLabel={translate('gallery.folders.mode')}
        options={[
          { id: 'categories', label: translate('gallery.folders.categories') },
          { id: 'folders', label: translate('gallery.folders.folders') },
        ]}
      />
      {(folders.readFailed || folders.snapshot?.incomplete) && (
        <div role="alert" className="px-1 text-xs text-[var(--sniptale-color-text-secondary)]">
          {translate(
            folders.readFailed ? 'gallery.folders.unavailable' : 'gallery.folders.incomplete'
          )}
          <ProductActionButton
            compact
            tone="secondary"
            type="button"
            onClick={() => void folders.refresh()}
          >
            <RotateCw size={14} aria-hidden /> {translate('common.actions.retry')}
          </ProductActionButton>
        </div>
      )}
      {folders.snapshot?.conflicts.map((conflict) => (
        <ProductActionButton
          key={conflict.key}
          compact
          tone="secondary"
          type="button"
          disabled={view.busy}
          className="w-full !justify-start"
          onClick={() => folders.setDialog({ kind: 'resolve', conflict })}
        >
          <TriangleAlert size={15} aria-hidden /> {translate('gallery.folders.resolve')}
        </ProductActionButton>
      ))}
      {folders.active && (
        <nav aria-label={translate('gallery.folders.folders')}>
          <ul>
            <FolderBranch view={view} tree="files" depth={0} />
            <FolderBranch view={view} tree="projects" depth={0} />
          </ul>
          {!!folders.snapshot?.pending && (
            <p
              className="px-2 py-1 text-xs text-[var(--sniptale-color-text-secondary)]"
              role="status"
            >
              {translate('gallery.folders.pending')} · {folders.snapshot.pending}
            </p>
          )}
        </nav>
      )}
    </div>
  );
}

export function GalleryFolderLevel({ count }: { count: number }) {
  const view = useContext(GalleryFolderContext);
  if (!view?.folders.active) return null;
  const { folders, query } = view;
  const { tree, index, ancestors, folderId } = folders;
  const search = query.trim().toLowerCase();
  const matches = search
    ? (folders.snapshot?.folders.filter(
        (node) =>
          (folders.everywhere || (node.tree === tree && index.contains(folderId, node.id))) &&
          node.name.toLowerCase().includes(search)
      ) ?? [])
    : index.children(tree, folderId);
  return (
    <div className="mb-1 min-w-0 shrink-0 space-y-1">
      <div className="flex min-w-0 items-center gap-2">
        <ProductActionButton
          type="button"
          tone="secondary"
          compact
          className={iconButton}
          aria-label={translate('gallery.folders.up')}
          title={translate('gallery.folders.up')}
          disabled={!folderId}
          onClick={() => view.open(tree, ancestors.at(-1)?.parentId ?? null)}
        >
          <ArrowUp size={16} aria-hidden />
        </ProductActionButton>
        <nav
          className="sniptale-scroll-compact flex min-w-0 flex-1 items-center overflow-x-auto"
          aria-label={translate('gallery.folders.location')}
        >
          <button
            className={rowButton + ' shrink-0'}
            type="button"
            onClick={() => view.open(tree, null)}
          >
            {treeName(tree)}
          </button>
          {ancestors.map((node) => (
            <button
              key={node.id}
              type="button"
              className={rowButton + ' max-w-56 shrink-0'}
              title={node.name}
              onClick={() => view.open(tree, node.id)}
            >
              <ChevronRight className="shrink-0" size={14} aria-hidden />
              <span className="truncate">{node.name}</span>
            </button>
          ))}
        </nav>
        <SegmentedSwitch
          appearance="neutral"
          density="compact"
          ariaLabel={translate('gallery.folders.scope')}
          activeId={folders.everywhere ? 'everywhere' : 'here'}
          onChange={(value) => folders.setEverywhere(value === 'everywhere')}
          options={[
            { id: 'here', label: translate('gallery.folders.here') },
            { id: 'everywhere', label: translate('gallery.folders.everywhere') },
          ]}
        />
      </div>
      {matches.length > 0 && (
        <div
          className="sniptale-scroll-compact flex max-h-24 flex-wrap gap-1 overflow-y-auto"
          role="group"
          aria-label={translate(search ? 'gallery.folders.matches' : 'gallery.folders.folders')}
        >
          {search && (
            <span className="self-center px-2 text-xs">{translate('gallery.folders.matches')}</span>
          )}
          {matches.map((node) => {
            const label = search ? folderPath(folders, node.tree, node.id) : node.name;
            return (
              <button
                key={node.id}
                type="button"
                title={label}
                className={rowButton + ' max-w-72'}
                onClick={() => view.open(node.tree, node.id)}
              >
                <Folder size={16} className="shrink-0" aria-hidden />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </div>
      )}
      {!count && search && !folders.everywhere && (
        <ProductActionButton
          compact
          type="button"
          tone="secondary"
          onClick={() => folders.setEverywhere(true)}
        >
          {translate('gallery.folders.searchAll')}
        </ProductActionButton>
      )}
    </div>
  );
}

export function shouldShowFolderPath(view: FolderView | null, item: GalleryItem) {
  return (
    !!view?.folders.snapshot &&
    (item.type === 'remote-root' || (view.folders.active && !!view.query.trim()))
  );
}

export function FolderCardLocation({ item, list }: { item: GalleryItem; list?: boolean }) {
  const view = useContext(GalleryFolderContext);
  if (!view || !shouldShowFolderPath(view, item)) return null;
  const target = galleryFolderTarget(item);
  const tree = folderTree(target.kind);
  const id = view.folders.index.location(target);
  const name = folderPath(view.folders, tree, id);
  return (
    <button
      type="button"
      className={
        rowButton +
        (list
          ? ' w-full !min-h-5 !px-0 !text-xs'
          : ' gallery-media-label absolute bottom-1 left-1 z-10 max-w-[75%]')
      }
      title={name}
      aria-label={translate('gallery.folders.open') + ' · ' + name}
      onClick={() => view.open(tree, id)}
    >
      <FolderOpen size={14} aria-hidden className="shrink-0" />
      <span className="truncate">{name}</span>
    </button>
  );
}

export function MoveCard({ item, group }: { item: GalleryItem; group?: boolean }) {
  const view = useContext(GalleryFolderContext);
  if (!view?.folders.snapshot) return null;
  if (
    item.lifecycle?.storageClass === 'temporary' &&
    view.promote &&
    !group &&
    (item.type === 'media' ||
      item.type === 'scenario' ||
      item.type === 'scenario-export' ||
      item.type === 'video-project')
  )
    return <PromotionAction visible className={iconButton} onPromote={() => view.promote!(item)} />;
  if (!canMoveGalleryCard(item) && !group) return null;
  const label = translate('gallery.folders.moveItem').replace('{name}', () => item.filename);
  return (
    <ProductActionButton
      tone="secondary"
      type="button"
      compact
      className="!h-7 !min-h-7 w-7 shrink-0 !px-1 !bg-[var(--sniptale-color-surface-panel)]"
      disabled={view.busy}
      aria-label={label}
      title={translate('gallery.folders.move')}
      onClick={() => {
        const groupId = group && item.recordingGroupView?.groupId;
        const items = groupId
          ? view.allItems.filter(
              (other) => galleryFile(other) && other.recordingGroupView?.groupId === groupId
            )
          : [item];
        view.folders.setDialog({ kind: 'place', items });
      }}
    >
      <FolderInput size={16} aria-hidden />
    </ProductActionButton>
  );
}
