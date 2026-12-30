import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowUp, ChevronDown, ChevronRight, Folder, FolderOpen } from 'lucide-react';
import { ProductSelect } from '@sniptale/ui/product-form-controls';
import { SegmentedSwitch } from '@sniptale/ui/segmented-switch';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import {
  emptyFolderSnapshot,
  folderTree,
  indexFolders,
  type FolderItem,
  type FolderItemKind,
  type FolderNode,
  type FolderSnapshot,
  type FolderTree,
} from '../features/media-hub/folders/model';
import { translate } from '../platform/i18n';

/** Only the calling runtime can load the tree and remember the choice of view. */
export interface PickerFolderSource {
  snapshot: FolderSnapshot;
  enabled: boolean;
  failed: boolean;
  retry(): void;
  change(enabled: boolean): void;
}

type Row = { id: string; folderItem?: FolderItem };
const empty = emptyFolderSnapshot();
const rootLabel = (tree: FolderTree) =>
  translate(tree === 'projects' ? 'shared.libraryPicker.projects' : 'shared.libraryPicker.files');

/** Keep per-folder positions for this mounted picker only. The surface owns the scrolling element. */
function usePickerPosition(key: string | null) {
  const positions = useRef(new Map<string, number>());
  const listRef = useCallback(
    (owner: HTMLElement | null) => {
      if (!owner || key === null) return;
      owner.scrollTop = positions.current.get(key) ?? 0;
      const remember = () => positions.current.set(key, owner.scrollTop);
      owner.addEventListener('scroll', remember);
      return () => owner.removeEventListener('scroll', remember);
    },
    [key]
  );
  const listChildRef = useCallback(
    (child: HTMLElement | null) => listRef(child?.parentElement ?? null),
    [listRef]
  );
  return { listRef, listChildRef };
}

/** Scope the already eligible rows. Search never broadens the source's admission policy. */
export function useFolderNavigation(
  source: PickerFolderSource | undefined,
  items: readonly Row[],
  query: string,
  clear: () => void,
  kind: FolderItemKind = 'media'
) {
  const snapshot = source?.snapshot ?? empty;
  const index = useMemo(() => indexFolders(snapshot), [snapshot]);
  const [location, setLocation] = useState<{ tree: FolderTree; ancestors: string[] }>({
    tree: folderTree(kind),
    ancestors: [],
  });
  const [everywhere, setEverywhere] = useState(false);
  const [expanded, setExpanded] = useState(new Set<string>());
  const enabled = source?.enabled === true;
  const needle = query.trim().toLocaleLowerCase();
  const searching = enabled && !!needle;
  const { tree } = location;
  const id = location.ancestors.findLast((key) => index.byId.get(key)?.tree === tree) ?? null;
  const path = useMemo(() => index.path(id), [index, id]);
  const position = usePickerPosition(
    !source
      ? null
      : enabled
        ? JSON.stringify([tree, id, searching, searching && everywhere])
        : 'list'
  );
  // Follow moves by folder ID. Never jump back into a deleted branch when an ID reappears.
  const ready = !!source && !source.failed;
  useEffect(() => {
    if (!ready) return;
    const ancestors = path.map((node) => node.id);
    if (
      location.ancestors.length !== ancestors.length ||
      ancestors.some((key, position) => location.ancestors[position] !== key)
    ) {
      setLocation((current) =>
        current === location ? { tree: location.tree, ancestors } : current
      );
    }
  }, [ready, path, location]);
  const addresses = useMemo(() => {
    const rows = new Map<string, { tree: FolderTree; id: string | null }>();
    const allowed = new Set([folderTree(kind)]);
    const occupied = new Set<string>();
    for (const row of items) {
      const item = row.folderItem ?? { kind, id: row.id };
      const tree = folderTree(item.kind);
      const id = index.location(item);
      allowed.add(tree);
      rows.set(row.id, { tree, id });
      let parent = id;
      while (parent && !occupied.has(parent)) {
        occupied.add(parent);
        parent = index.byId.get(parent)?.parentId ?? null;
      }
    }
    return { rows, allowed, occupied };
  }, [items, kind, index]);
  function accepts(row: Row) {
    if (!enabled) return true;
    const target = addresses.rows.get(row.id);
    if (!target) return false;
    if (searching && everywhere) return true;
    if (target.tree !== tree) return false;
    return searching ? index.contains(id, target.id) : target.id === id;
  }
  function children(tree: FolderTree, parentId: string | null) {
    return index.children(tree, parentId).filter((node) => addresses.occupied.has(node.id));
  }
  const directories = !enabled
    ? []
    : searching
      ? snapshot.folders.filter(
          (node) =>
            addresses.occupied.has(node.id) &&
            (everywhere || (node.tree === tree && index.contains(id, node.id))) &&
            node.name.toLocaleLowerCase().includes(needle)
        )
      : children(tree, id);
  function open(id: string | null, nextTree = tree) {
    const ancestors = index.path(id).map((node) => node.id);
    setExpanded((current) => new Set([...current, ...ancestors]));
    setLocation({ tree: nextTree, ancestors });
    if (searching) clear();
  }
  function label(tree: FolderTree, id: string | null) {
    return [rootLabel(tree), ...index.path(id).map((node) => node.name)].join(' › ');
  }
  return {
    ...position,
    source,
    enabled,
    searching,
    everywhere,
    setEverywhere,
    tree,
    id,
    path,
    label,
    expanded,
    setExpanded,
    directories,
    children,
    addresses,
    open,
    accepts,
  };
}

export type FolderNavigation = ReturnType<typeof useFolderNavigation>;
type NavigationProps = { navigation: FolderNavigation };
const rowClass = [
  'flex min-h-8 min-w-0 items-center gap-1.5 rounded px-2 text-left text-[13px] leading-[18px]',
  'hover:bg-[var(--sniptale-color-surface-hover)] focus-visible:outline focus-visible:-outline-offset-2',
  'focus-visible:outline-[var(--sniptale-color-focus-ring)]',
].join(' ');

/** Shared compact navigation. The parent owns search text, selection, dismissal and preview. */
export function PickerFolderBar({
  navigation: nav,
  first = 'all',
  compact = false,
  externalMode = false,
}: NavigationProps & {
  first?: 'categories' | 'recent' | 'all';
  compact?: boolean;
  externalMode?: boolean;
}) {
  const { source, tree, path, id } = nav;
  if (!source || (externalMode && !nav.enabled && !source.failed)) return null;
  const options = [
    {
      id: 'list',
      label:
        first === 'categories'
          ? translate('shared.libraryPicker.categories')
          : first === 'recent'
            ? translate('shared.libraryPicker.recent')
            : translate('shared.libraryPicker.all'),
    },
    { id: 'folders', label: translate('shared.libraryPicker.folders') },
  ];
  const mode = nav.enabled ? 'folders' : 'list';
  const modeLabel = translate('shared.libraryPicker.mode');
  const change = (value: string) => source.change(value === 'folders');
  const up = translate('shared.libraryPicker.up');
  return (
    <div data-ui="library-picker.navigation" className="flex min-w-0 flex-wrap items-center gap-1">
      {externalMode ? null : compact ? (
        <ProductSelect
          controlSize="sm"
          containerClassName="!w-28"
          aria-label={modeLabel}
          value={mode}
          options={options.map(({ id: value, label }) => ({ value, label }))}
          onChange={change}
        />
      ) : (
        <SegmentedSwitch
          activeId={mode}
          ariaLabel={modeLabel}
          density="compact"
          appearance="neutral"
          options={options}
          onChange={change}
        />
      )}
      {nav.enabled && (
        <>
          <div className="flex min-w-28 flex-1 items-center gap-1">
            <ContentToolbarButton
              tone="utility"
              aria-label={up}
              title={up}
              disabled={!id}
              onClick={() => nav.open(path.at(-1)?.parentId ?? null)}
            >
              <ArrowUp size={16} aria-hidden />
            </ContentToolbarButton>
            <ProductSelect
              controlSize="sm"
              containerClassName="min-w-0 flex-1"
              aria-label={translate('shared.libraryPicker.path')}
              title={nav.label(tree, id)}
              value={id ? 'id:' + id : '/' + tree}
              options={[
                ...Array.from(nav.addresses.allowed, (root) => ({
                  value: '/' + root,
                  label: rootLabel(root),
                })),
                ...path.map((node) => ({
                  value: 'id:' + node.id,
                  label:
                    node.id === id
                      ? (path.length > 1 ? '…' : rootLabel(tree)) + ' › ' + node.name
                      : node.name,
                  renderMenuLabel: (_label: string, className: string) => (
                    <span className={className} title={nav.label(tree, node.id)}>
                      {node.name}
                    </span>
                  ),
                })),
              ]}
              onChange={(value) => {
                if (value === '/files' || value === '/projects')
                  nav.open(null, value === '/files' ? 'files' : 'projects');
                else nav.open(value.slice(3));
              }}
            />
          </div>
          {nav.searching && (
            <ProductSelect
              controlSize="sm"
              containerClassName="!w-28"
              aria-label={translate('shared.libraryPicker.scope')}
              options={[
                { value: 'here', label: translate('shared.libraryPicker.here') },
                { value: 'everywhere', label: translate('shared.libraryPicker.everywhere') },
              ]}
              value={nav.everywhere ? 'everywhere' : 'here'}
              onChange={(value) => nav.setEverywhere(value === 'everywhere')}
            />
          )}
        </>
      )}
      {source.failed && (
        <div className="flex flex-wrap items-center gap-1 text-xs" role="alert">
          {translate('shared.libraryPicker.unavailable')}
          <button type="button" className={rowClass} onClick={source.retry}>
            {translate('common.actions.retry')}
          </button>
        </div>
      )}
    </div>
  );
}

/** Subfolders are separate from material selection, counts and drag targets. */
export function PickerDirectories({
  navigation: nav,
  empty,
  ownScroll = false,
}: NavigationProps & { empty: boolean; ownScroll?: boolean }) {
  if (!nav.source) return null;
  return (
    <>
      {!ownScroll && <span hidden ref={nav.listChildRef} />}
      <DirectoryEntries navigation={nav} empty={empty} />
    </>
  );
}

function DirectoryEntries({ navigation: nav, empty }: NavigationProps & { empty: boolean }) {
  if (!nav.enabled) return null;
  if (nav.directories.length === 0)
    return nav.searching && empty && !nav.everywhere ? (
      <button type="button" className={rowClass} onClick={() => nav.setEverywhere(true)}>
        {translate('shared.libraryPicker.searchAll')}
      </button>
    ) : null;
  return (
    <div
      role="navigation"
      data-ui="library-picker.directories"
      aria-label={translate('shared.libraryPicker.folders')}
      className="col-span-full grid min-w-0 gap-0.5"
    >
      {nav.directories.map((node) => (
        <button
          key={node.id}
          type="button"
          className={rowClass}
          onClick={() => nav.open(node.id, node.tree)}
        >
          <Folder size={16} className="shrink-0" aria-hidden />
          <span className="min-w-0 truncate" title={nav.label(node.tree, node.id)}>
            {nav.searching ? nav.label(node.tree, node.id) : node.name}
          </span>
        </button>
      ))}
    </div>
  );
}

export function PickerResultPath({ navigation: nav, item }: NavigationProps & { item: Row }) {
  const target = nav.addresses.rows.get(item.id);
  if (!nav.searching || !target) return null;
  const label = nav.label(target.tree, target.id);
  return (
    <button
      type="button"
      className={rowClass + ' w-full text-xs text-[var(--sniptale-color-text-secondary)]'}
      aria-label={translate('shared.libraryPicker.open') + ' · ' + label}
      title={label}
      onClick={() => nav.open(target.id, target.tree)}
    >
      <FolderOpen size={16} className="shrink-0" aria-hidden />
      <span className="truncate">{label}</span>
    </button>
  );
}

/** A persistent side rail is available only on surfaces that already have room for one. */
export function PickerFolderTree({ navigation: nav }: NavigationProps) {
  function branch(tree: FolderTree, node?: FolderNode): ReactNode {
    const id = node?.id ?? null;
    const entries = nav.children(tree, id);
    const expanded = !id || nav.expanded.has(id);
    return (
      <li key={id ?? tree}>
        <div className="flex min-w-0 items-center">
          {id && entries.length > 0 && (
            <button
              type="button"
              className={rowClass}
              aria-label={node?.name}
              aria-expanded={expanded}
              onClick={() =>
                nav.setExpanded((current) => {
                  const next = new Set(current);
                  if (next.has(id)) next.delete(id);
                  else next.add(id);
                  return next;
                })
              }
            >
              {expanded ? (
                <ChevronDown size={16} aria-hidden />
              ) : (
                <ChevronRight size={16} aria-hidden />
              )}
            </button>
          )}
          <button
            type="button"
            aria-current={tree === nav.tree && id === nav.id ? 'location' : undefined}
            className={rowClass + ' flex-1 aria-[current]:bg-[var(--sniptale-color-surface-hover)]'}
            title={nav.label(tree, id)}
            onClick={() => nav.open(id, tree)}
          >
            <Folder size={16} className="shrink-0" aria-hidden />
            <span className="truncate">{node?.name ?? rootLabel(tree)}</span>
          </button>
        </div>
        {expanded && entries.length > 0 && (
          <ul className="pl-2">{entries.map((child) => branch(tree, child))}</ul>
        )}
      </li>
    );
  }
  return (
    <nav aria-label={translate('shared.libraryPicker.folders')} className="min-w-0 overflow-auto">
      <ul>{Array.from(nav.addresses.allowed, (root) => branch(root))}</ul>
    </nav>
  );
}
