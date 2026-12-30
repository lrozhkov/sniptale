import { useMemo, useRef, useState } from 'react';
import { ArrowUp, Folder, Plus } from 'lucide-react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { ProductInput } from '@sniptale/ui/product-form-controls';
import { SegmentedSwitch } from '@sniptale/ui/segmented-switch';
import {
  folderItemKey,
  folderTree,
  normalizeFolderName,
  type FolderCommand,
  type FolderNode,
  type FolderTree,
} from '../../../features/media-hub/folders/model';
import { translate } from '../../../platform/i18n';
import { formatBytes } from '../../../platform/i18n/format-bytes';
import type { GalleryFolderDialog, GalleryFolders } from '../types';
import type { GalleryItem } from '../items/types';
import type { GalleryZipOptions } from './paths';
import { GalleryModalFrame } from '../modals/frame';
import { canMoveGalleryCard, galleryFile, galleryFolderTarget, scopeGalleryItems } from './items';
import { folderPath, treeName } from './navigation';

type DialogProps = {
  folders: GalleryFolders;
  dialog: GalleryFolderDialog;
  allItems: GalleryItem[];
  visible: GalleryItem[];
  refresh(): Promise<void>;
  download(options: GalleryZipOptions): void | Promise<void>;
  cancelDownload?: (() => void) | undefined;
  placed(ids: Set<string>): void;
};

function dialogTitle(kind: GalleryFolderDialog['kind']) {
  switch (kind) {
    case 'place':
    case 'move-folder':
      return translate('gallery.folders.move');
    case 'import':
      return translate('gallery.folders.import');
    case 'delete':
      return translate('gallery.folders.remove');
    case 'create':
      return translate('gallery.folders.create');
    case 'rename':
      return translate('gallery.folders.rename');
    case 'resolve':
      return translate('gallery.folders.resolve');
    case 'download':
      return translate('gallery.folders.downloadFiles');
  }
}

function failureMessage(code: unknown) {
  switch (code) {
    case 'duplicate':
      return translate('gallery.folders.duplicate');
    case 'invalid-name':
      return translate('gallery.folders.invalidName');
    case 'cycle':
      return translate('gallery.folders.cycle');
    case 'limit':
      return translate('gallery.folders.limit');
    case 'invalid':
    case 'stale':
      return translate('gallery.folders.changed');
    default:
      return translate('gallery.folders.failure');
  }
}

function deletion(folders: GalleryFolders, node: FolderNode) {
  const { index } = folders;
  const children = index.children(node.tree, node.id);
  const names = new Set(
    index
      .children(node.tree, node.parentId)
      .filter((other) => other.id !== node.id)
      .map((other) => other.name.normalize('NFKC').toLowerCase())
  );
  const collision = children.find((child) => names.has(child.name.normalize('NFKC').toLowerCase()));
  const count =
    folders.snapshot?.placements.filter((item) => item.folderId === node.id).length ?? 0;
  return {
    collision,
    message: translate('gallery.folders.deleteSummary')
      .replace('{items}', String(count))
      .replace('{folders}', String(children.length))
      .replace('{name}', () => folderPath(folders, node.tree, node.parentId)),
  };
}

function Membership({
  items,
  folders,
  visible,
}: {
  items: GalleryItem[];
  folders: GalleryFolders;
  visible: GalleryItem[];
}) {
  const ids = new Set(visible.map((item) => item.id));
  const hidden = items.filter((item) => !ids.has(item.id)).length;
  return (
    <details className="text-[13px]" open={items.length <= 8}>
      <summary className="cursor-pointer py-1">
        {translate('gallery.folders.selected')} · {items.length}
        {hidden > 0 && ' · ' + translate('gallery.folders.hidden') + ' ' + hidden}
        {' · '}
        {formatBytes(items.reduce((sum, item) => sum + item.size, 0))}
      </summary>
      <ul className="sniptale-scroll-compact max-h-36 overflow-y-auto">
        {items.map((item) => {
          const key = galleryFolderTarget(item);
          return (
            <li className="break-all py-1" key={item.id}>
              {item.filename}
              <span className="ml-1 text-xs text-[var(--sniptale-color-text-secondary)]">
                {folderPath(folders, folderTree(key.kind), folders.index.location(key))}
                {!ids.has(item.id) && ' · ' + translate('gallery.folders.hidden')}
              </span>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

function Destination(props: {
  folders: GalleryFolders;
  tree: FolderTree;
  folderId: string | null;
  excluded?: string | undefined;
  choose(id: string | null): void;
  create?: (() => void) | undefined;
}) {
  const { index } = props.folders;
  const current = props.folderId ? index.byId.get(props.folderId) : undefined;
  const children = index.children(props.tree, props.folderId);
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1">
        <ProductActionButton
          tone="secondary"
          compact
          type="button"
          className="h-8 w-8 shrink-0 !p-0"
          aria-label={translate('gallery.folders.up')}
          disabled={!props.folderId}
          onClick={() => props.choose(current?.parentId ?? null)}
        >
          <ArrowUp size={16} aria-hidden />
        </ProductActionButton>
        <ProductActionButton
          tone="secondary"
          compact
          type="button"
          onClick={() => props.choose(null)}
        >
          {treeName(props.tree)}
        </ProductActionButton>
        <span className="min-w-0 flex-1 break-all">
          {index
            .path(props.folderId)
            .map((node) => ' › ' + node.name)
            .join('')}
        </span>
        {props.create && (
          <ProductActionButton
            tone="secondary"
            compact
            type="button"
            aria-label={translate('gallery.folders.create')}
            onClick={props.create}
          >
            <Plus size={16} aria-hidden />
            {translate('gallery.folders.create')}
          </ProductActionButton>
        )}
      </div>
      <div
        className="sniptale-scroll-compact max-h-44 overflow-y-auto"
        role="group"
        aria-label={translate('gallery.folders.location')}
      >
        {children.map((child) => (
          <ProductActionButton
            key={child.id}
            tone="secondary"
            compact
            type="button"
            className="w-full !justify-start"
            title={child.name}
            disabled={child.id === props.excluded}
            onClick={() => props.choose(child.id)}
          >
            <Folder size={16} className="shrink-0" aria-hidden />
            <span className="truncate">{child.name}</span>
          </ProductActionButton>
        ))}
      </div>
    </div>
  );
}

function chosenItems(
  dialog: GalleryFolderDialog,
  all: GalleryItem[],
  reloaded: boolean,
  index: GalleryFolders['index']
) {
  if (dialog.kind === 'import') {
    const ids = new Set(dialog.ids);
    return all.filter((item) => item.type === 'media' && ids.has(item.entityId ?? item.id));
  }
  if (dialog.kind !== 'place' && dialog.kind !== 'download') return [];
  if (!reloaded) return dialog.items;
  if (dialog.kind === 'download' && dialog.folder)
    return scopeGalleryItems(
      all,
      { tree: 'files', folderId: dialog.folder.id, everywhere: false, index },
      true
    );
  const current = new Map<string, GalleryItem>();
  for (const item of all) current.set(folderItemKey(galleryFolderTarget(item)), item);
  return dialog.items.map(
    (item) =>
      current.get(folderItemKey(galleryFolderTarget(item))) ?? {
        ...item,
        folderVersionConflict: true,
      }
  );
}

/** Drafts stay open on refusal. A retry of the same command reuses both UUIDs. */
export function GalleryFolderModal(props: DialogProps) {
  const { folders, dialog } = props;
  const { index } = folders;
  const [revision, setRevision] = useState(folders.snapshot?.revision);
  const [reloaded, setReloaded] = useState(false);
  const all = useMemo(
    () => chosenItems(dialog, props.allItems, reloaded, index),
    [dialog, props.allItems, reloaded, index]
  );
  const files = all.filter(galleryFile);
  const projects = all.filter((item) => !galleryFile(item));
  const mixed = dialog.kind === 'place' && files.length > 0 && projects.length > 0;
  const node = 'folder' in dialog && dialog.folder ? index.byId.get(dialog.folder.id) : undefined;
  const conflict = dialog.kind === 'resolve' ? dialog.conflict : undefined;
  const originTree =
    dialog.kind === 'create'
      ? dialog.tree
      : dialog.kind === 'import' || dialog.kind === 'download'
        ? 'files'
        : (conflict?.tree ?? node?.tree ?? (files.length > 0 ? 'files' : 'projects'));
  const [tree, setTree] = useState<FolderTree>(originTree);
  const selected = tree === 'files' ? files : projects;
  const [destination, setDestination] = useState<string | null>(
    dialog.kind === 'import'
      ? dialog.folderId
      : dialog.kind === 'create'
        ? dialog.parentId
        : (node?.parentId ?? null)
  );
  const [name, setName] = useState(dialog.kind === 'rename' ? dialog.folder.name : '');
  const [creating, setCreating] = useState(false);
  const [version, setVersion] = useState<string>();
  const [preserve, setPreserve] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string>();
  const inputRef = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  const pending = useRef<FolderCommand | null>(null);
  const [newId, setNewId] = useState(() => crypto.randomUUID());
  const remove = dialog.kind === 'delete' && node ? deletion(folders, node) : undefined;
  const moving =
    dialog.kind === 'place' || dialog.kind === 'move-folder' || dialog.kind === 'import';
  const unavailableImport = dialog.kind === 'import' && selected.length !== dialog.ids.length;
  const unresolved = new Set(
    folders.snapshot?.conflicts.flatMap((entry) => (entry.item ? [folderItemKey(entry.item)] : []))
  );
  const blocked =
    (dialog.kind === 'place' || dialog.kind === 'import') &&
    (!selected.length ||
      selected.some(
        (item) =>
          !canMoveGalleryCard(item) || unresolved.has(folderItemKey(galleryFolderTarget(item)))
      ) ||
      unavailableImport);
  const unstable =
    revision !== folders.snapshot?.revision ||
    (destination !== null && !index.byId.has(destination)) ||
    ('folder' in dialog && !!dialog.folder && !node);
  const choice = conflict?.choices.find((candidate) => candidate.version === version);
  const naming =
    creating ||
    dialog.kind === 'rename' ||
    dialog.kind === 'create' ||
    (!!conflict?.folder && !!choice && !choice.deleted);
  const close = () => {
    if (!busy.current) folders.setDialog(null);
  };
  async function reload() {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    try {
      await props.refresh();
      const snapshot = await folders.refresh();
      if (!snapshot) throw Error('unavailable');
      if (destination && !snapshot.folders.some((folder) => folder.id === destination))
        setDestination(null);
      setRevision(snapshot.revision);
      setReloaded(true);
      setFailure(undefined);
    } catch {
      setFailure(translate('gallery.folders.unavailable'));
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }
  function command(expectedRevision: string): FolderCommand | undefined {
    const base = { commandId: pending.current?.commandId ?? crypto.randomUUID(), expectedRevision };
    const normalized = naming ? normalizeFolderName(name) : '';
    if (creating || dialog.kind === 'create')
      return { ...base, type: 'create', id: newId, tree, parentId: destination, name: normalized };
    if (dialog.kind === 'rename')
      return { ...base, type: 'rename', id: dialog.folder.id, name: normalized };
    if (dialog.kind === 'move-folder')
      return { ...base, type: 'move-folder', id: dialog.folder.id, parentId: destination };
    if (dialog.kind === 'delete') return { ...base, type: 'delete', id: dialog.folder.id };
    if (dialog.kind === 'resolve') {
      if (!choice) return;
      return {
        ...base,
        type: 'resolve',
        key: dialog.conflict.key,
        version: choice.version,
        folderId: destination,
        ...(naming ? { name: normalized } : {}),
      };
    }
    return {
      ...base,
      type: 'place',
      folderId: destination,
      items: selected.map(galleryFolderTarget),
    };
  }
  async function submit() {
    if (busy.current || !revision || unstable || blocked || remove?.collision) return;
    if (dialog.kind === 'resolve' && !choice) return;
    if (dialog.kind === 'download') {
      if (!folders.snapshot || !files.length) return;
      busy.current = true;
      setSaving(true);
      try {
        setFailure(undefined);
        await props.download({
          items: files,
          snapshot: folders.snapshot,
          preserve: !!node || preserve,
          relativeTo: node?.id ?? null,
        });
        folders.setDialog(null);
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') return;
        const failed =
          error && typeof error === 'object' && 'failedItemId' in error
            ? files.find((item) => item.id === error.failedItemId)
            : undefined;
        setFailure(
          failed
            ? translate('gallery.folders.fileFailed').replace('{name}', () => failed.filename)
            : translate('gallery.folders.missing')
        );
      } finally {
        busy.current = false;
        setSaving(false);
      }
      return;
    }
    if (naming) {
      try {
        normalizeFolderName(name);
      } catch (error) {
        setFailure(
          failureMessage(
            error && typeof error === 'object' && 'code' in error ? error.code : 'invalid-name'
          )
        );
        inputRef.current?.focus();
        return;
      }
    }
    const next = command(revision);
    if (!next) return;
    if (pending.current && JSON.stringify(next) !== JSON.stringify(pending.current))
      next.commandId = crypto.randomUUID();
    pending.current = next;
    busy.current = true;
    setSaving(true);
    setFailure(undefined);
    try {
      const result = await folders.apply(next, next.type === 'place' ? selected : []);
      if (creating) {
        setDestination(newId);
        setNewId(crypto.randomUUID());
        setName('');
        setCreating(false);
        setRevision(result.revision);
        pending.current = null;
      } else {
        if (next.type === 'place') props.placed(new Set(selected.map((item) => item.id)));
        folders.setDialog(null);
      }
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
      setFailure(failureMessage(code));
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }
  const description =
    remove?.message ??
    (dialog.kind === 'import'
      ? translate('gallery.folders.imported')
      : dialog.kind === 'download'
        ? translate('gallery.folders.downloadDetails')
        : dialog.kind === 'resolve'
          ? translate('gallery.folders.chooseVersion')
          : mixed
            ? translate('gallery.folders.mixed')
            : dialog.kind === 'place'
              ? treeName(tree)
              : folderPath(folders, tree, node?.id ?? destination));
  const label = creating
    ? translate('gallery.folders.create')
    : moving
      ? translate('gallery.folders.moveHere')
      : dialog.kind === 'resolve'
        ? translate('gallery.folders.keep')
        : dialog.kind === 'rename'
          ? translate('common.actions.save')
          : dialogTitle(dialog.kind);
  return (
    <GalleryModalFrame
      title={dialogTitle(dialog.kind)}
      description={description}
      maxWidth="34rem"
      closeDisabled={saving}
      onClose={close}
    >
      <form
        className="mt-2 space-y-2 text-[13px]"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <fieldset className="min-w-0 space-y-2" disabled={saving}>
          {mixed && (
            <SegmentedSwitch<FolderTree>
              appearance="neutral"
              density="compact"
              activeId={tree}
              ariaLabel={translate('gallery.folders.selected')}
              onChange={(branch) => {
                setTree(branch);
                setDestination(null);
                setCreating(false);
              }}
              options={[
                { id: 'files', label: treeName('files') + ' (' + files.length + ')' },
                { id: 'projects', label: treeName('projects') + ' (' + projects.length + ')' },
              ]}
            />
          )}
          {selected.length > 0 && (
            <Membership items={selected} folders={folders} visible={props.visible} />
          )}
          {conflict && (
            <div className="space-y-1">
              <p className="break-all">
                {conflict.folder?.name ??
                  props.allItems.find(
                    (item) =>
                      conflict.item &&
                      folderItemKey(galleryFolderTarget(item)) === folderItemKey(conflict.item)
                  )?.filename}
              </p>
              {conflict.choices.map((option) => (
                <ProductActionButton
                  type="button"
                  tone="secondary"
                  compact
                  key={option.version}
                  className="w-full !h-auto !justify-start !whitespace-normal"
                  aria-pressed={version === option.version}
                  onClick={() => {
                    setVersion(option.version);
                    setDestination(
                      option.folderId && index.byId.has(option.folderId) ? option.folderId : null
                    );
                    setName(option.name ?? conflict.folder?.name ?? '');
                  }}
                >
                  {option.deleted
                    ? translate('gallery.folders.deleted')
                    : [folderPath(folders, tree, option.folderId), option.name]
                        .filter(Boolean)
                        .join(' › ')}
                </ProductActionButton>
              ))}
            </div>
          )}
          {(moving || (choice && !choice.deleted)) && (
            <Destination
              folders={folders}
              tree={tree}
              folderId={destination}
              excluded={dialog.kind === 'move-folder' ? dialog.folder.id : conflict?.folder?.id}
              choose={(id) => {
                setDestination(id);
                setFailure(undefined);
              }}
              create={
                moving && !creating
                  ? () => {
                      setCreating(true);
                      setName('');
                    }
                  : undefined
              }
            />
          )}
          {naming && (
            <ProductInput
              ref={inputRef}
              value={name}
              aria-label={translate('gallery.folders.folderName')}
              placeholder={translate('gallery.folders.folderName')}
              onChange={(event) => {
                setName(event.currentTarget.value);
                setFailure(undefined);
              }}
            />
          )}
          {remove?.collision && (
            <div className="space-y-1">
              <p role="alert">
                {translate('gallery.folders.collision').replace(
                  '{name}',
                  () => remove.collision!.name
                )}
              </p>
              {(['rename', 'move-folder'] as const).map((kind) => (
                <ProductActionButton
                  key={kind}
                  tone="secondary"
                  compact
                  type="button"
                  onClick={() => {
                    if (remove.collision) folders.setDialog({ kind, folder: remove.collision });
                  }}
                >
                  {dialogTitle(kind)}
                </ProductActionButton>
              ))}
            </div>
          )}
          {dialog.kind === 'download' && !node && (
            <label className="flex items-center gap-2">
              <input
                className="sniptale-checkbox"
                type="checkbox"
                checked={preserve}
                onChange={(event) => setPreserve(event.currentTarget.checked)}
              />
              {translate('gallery.folders.structure')}
            </label>
          )}
          {dialog.kind === 'download' && !files.length && (
            <p role="status">{translate('gallery.folders.emptyFiles')}</p>
          )}
          {blocked && !unavailableImport && (
            <p role="alert">{translate('gallery.folders.blocked')}</p>
          )}
          {(failure || unstable || unavailableImport) && (
            <div role="alert" className="break-words text-[var(--sniptale-color-danger)]">
              {failure ?? translate('gallery.folders.changed')}
              <ProductActionButton
                compact
                tone="secondary"
                type="button"
                onClick={() => void reload()}
              >
                {translate('gallery.folders.refresh')}
              </ProductActionButton>
            </div>
          )}
        </fieldset>
        <div className="sticky bottom-0 flex flex-wrap justify-end gap-2 bg-[var(--sniptale-color-surface-panel)] py-3">
          <ProductActionButton
            type="button"
            compact
            tone="secondary"
            disabled={saving && dialog.kind !== 'download'}
            onClick={() =>
              saving ? props.cancelDownload?.() : creating ? setCreating(false) : close()
            }
          >
            {translate('common.actions.cancel')}
          </ProductActionButton>
          <ProductActionButton
            type="submit"
            compact
            tone="primary"
            disabled={
              saving ||
              blocked ||
              unstable ||
              !!remove?.collision ||
              (!!conflict && !choice) ||
              (dialog.kind === 'download' && !files.length)
            }
          >
            {saving && dialog.kind === 'download'
              ? translate('gallery.app.remotePreparing')
              : label}
          </ProductActionButton>
        </div>
      </form>
    </GalleryModalFrame>
  );
}
