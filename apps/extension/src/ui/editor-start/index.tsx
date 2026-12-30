import type { Translate } from '../../platform/i18n';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { FolderOpen, Plus } from 'lucide-react';
import { CommandPressScope, useCommandPress } from '@sniptale/ui/control-language/press';
import { SearchField } from '../compact-inspector-controls/row-controls';
import { useContext, useState, type DragEvent, type ReactNode } from 'react';
import type { EditorStartItem } from './use-items';
import { EditorStartThumbnail } from './thumbnail';
import type { FolderItemKind } from '../../features/media-hub/folders/model';
import {
  PickerDirectories,
  PickerFolderBar,
  PickerFolderTree,
  PickerResultPath,
  useFolderNavigation,
  type PickerFolderSource,
  type FolderNavigation,
} from '../library-folders';
export { useEditorStartItems, sortEditorStartItems } from './use-items';
export type { EditorStartItem, EditorStartSourceItem } from './use-items';

/** Translates labels that are common to image and video start screens. */
export function getEditorStartCommonLabels(translate: Translate) {
  return {
    emptyLabel: translate('shared.editorStart.empty'),
    loadingLabel: translate('shared.editorStart.loading'),
    errorLabel: translate('shared.editorStart.error'),
    retryLabel: translate('shared.editorStart.retry'),
    searchLabel: translate('shared.editorStart.search'),
    unavailableLabel: translate('shared.editorStart.unavailable'),
  };
}

export interface EditorStartProps {
  title: string;
  description: string;
  createLabel: string;
  openLabel: string;
  recentLabel: string;
  emptyLabel: string;
  loadingLabel: string;
  errorLabel: string;
  retryLabel: string;
  searchLabel: string;
  unavailableLabel: string;
  items: EditorStartItem[];
  folders?: PickerFolderSource | undefined;
  folderKind?: FolderItemKind;
  status: 'loading' | 'ready' | 'error';
  actionError?: string | null;
  pending?: boolean;
  icon: ReactNode;
  extraActions?: ReactNode;
  browseOnOpen?: boolean;
  onCreate: () => void;
  onOpen: () => void;
  onSelect: (id: string) => void;
  onRetry: () => void;
  onRecover?: () => void;
  onDropFile?: (file: File) => void;
}

const rootClassName = [
  'sniptale-extension-surface h-screen min-h-[720px] min-w-[1280px] overflow-y-auto',
  'bg-[var(--sniptale-color-surface-canvas)] px-10 py-10',
  'text-[var(--sniptale-color-text-primary)]',
].join(' ');
const headerClassName = [
  'flex flex-wrap items-center gap-x-8 gap-y-5 pb-6',
  'border-b border-[var(--sniptale-color-border-soft)]',
].join(' ');
const focusClassName = [
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2',
  'focus-visible:outline-[var(--sniptale-color-accent)]',
].join(' ');
const cardClassName = [
  'group min-w-0 overflow-hidden rounded-xl border border-[var(--sniptale-color-border-soft)]',
  'bg-[var(--sniptale-color-surface-panel)] text-left',
  'hover:bg-[var(--sniptale-color-surface-hover)] disabled:opacity-50',
  focusClassName,
].join(' ');
const emptyClassName = [
  'rounded-xl border border-dashed border-[var(--sniptale-color-border-soft)]',
  'p-8 text-sm text-[var(--sniptale-color-text-secondary)]',
].join(' ');
const iconClassName = [
  'grid size-12 shrink-0 place-items-center rounded-xl',
  'border border-[var(--sniptale-color-border-soft)] bg-[var(--sniptale-color-surface-panel)]',
  'text-[var(--sniptale-color-text-secondary)]',
].join(' ');

function EditorStartActions(props: EditorStartProps & { onBrowse: () => void }) {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2" data-ui="editor.start.actions">
      <ProductActionButton
        compact
        tone="secondary"
        disabled={props.pending}
        onClick={props.onCreate}
      >
        <Plus size={18} aria-hidden="true" />
        {props.createLabel}
      </ProductActionButton>
      <ProductActionButton
        compact
        tone="secondary"
        disabled={props.pending}
        onClick={props.browseOnOpen ? props.onBrowse : props.onOpen}
      >
        <FolderOpen size={18} aria-hidden="true" />
        {props.openLabel}
      </ProductActionButton>
      {props.extraActions}
    </div>
  );
}

function EditorStartCard(props: { item: EditorStartItem; start: EditorStartProps }) {
  const { item, start } = props;
  const scoped = useContext(CommandPressScope);
  const press = useCommandPress({
    enabled: scoped,
    disabled: start.pending || item.unavailable,
    onClick: () => start.onSelect(item.id),
  });
  return (
    <button
      type="button"
      disabled={start.pending || item.unavailable}
      {...press.props}
      data-command-press={scoped ? '' : undefined}
      data-pressing={press.pressed ? 'true' : undefined}
      className={`${cardClassName} ${scoped ? '!rounded-[4px]' : ''}`}
      title={item.title}
      data-ui="editor.start.project"
    >
      <EditorStartThumbnail item={item} fallback={start.icon} />
      <span
        className={
          scoped
            ? 'sniptale-command-content !flex !flex-col !items-start px-3 py-2'
            : 'block px-4 py-3'
        }
      >
        <span
          className={[
            'line-clamp-2 min-h-10 break-words font-medium',
            scoped ? 'text-[13px] leading-[18px]' : 'text-sm leading-5',
          ].join(' ')}
        >
          {item.title}
        </span>
        <span
          className={[
            'mt-1 block truncate text-xs text-[var(--sniptale-color-text-secondary)]',
            scoped ? 'font-normal leading-4' : '',
          ].join(' ')}
        >
          {item.unavailable ? start.unavailableLabel : item.detail}
        </span>
      </span>
    </button>
  );
}

function EditorStartSearch(props: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const scoped = useContext(CommandPressScope);
  return (
    <SearchField
      label={props.label}
      placeholder={props.label}
      value={props.value}
      showClear={scoped}
      onChange={props.onChange}
      inputProps={{ autoFocus: true }}
    />
  );
}

function EditorStartRetryCommand(props: {
  label: string;
  onRetry: () => void;
  recovery?: boolean;
}) {
  const scoped = useContext(CommandPressScope);
  const press = useCommandPress({ enabled: scoped, onClick: props.onRetry });
  const recentClassName = scoped
    ? [
        'mt-2 min-h-8 rounded-[4px] px-2 text-[13px]',
        'text-[var(--sniptale-color-text-primary)]',
        'hover:bg-[var(--sniptale-color-surface-hover)]',
      ].join(' ')
    : 'mt-3 text-sm text-[var(--sniptale-color-accent-emphasis)] underline focus-visible:outline';
  return (
    <button
      type="button"
      {...press.props}
      data-command-press={scoped ? '' : undefined}
      data-pressing={press.pressed ? 'true' : undefined}
      className={props.recovery ? 'mt-2 min-h-8 underline focus-visible:outline' : recentClassName}
    >
      {scoped ? <span className="sniptale-command-content">{props.label}</span> : props.label}
    </button>
  );
}

function EditorStartRecent(
  props: EditorStartProps & {
    browse: boolean;
    query: string;
    onQuery: (value: string) => void;
    visible: EditorStartItem[];
    navigation: FolderNavigation;
  }
) {
  const scoped = useContext(CommandPressScope);
  return (
    <section aria-label={props.recentLabel} className="mt-8">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
        <h2
          className={
            scoped
              ? 'text-sm leading-5 font-[var(--sniptale-font-weight-interface-heading)]'
              : 'text-lg font-semibold'
          }
        >
          {props.recentLabel}
        </h2>
        <PickerFolderBar first="recent" navigation={props.navigation} />
        {props.browse || props.navigation.enabled || !!props.query ? (
          <EditorStartSearch
            label={props.searchLabel}
            value={props.query}
            onChange={props.onQuery}
          />
        ) : null}
      </div>
      {props.status === 'loading' ? (
        <p role="status" className="py-10 text-sm text-[var(--sniptale-color-text-secondary)]">
          {props.loadingLabel}
        </p>
      ) : null}
      {props.status === 'error' ? (
        <div
          role="alert"
          className="rounded-xl border border-[var(--sniptale-color-border-soft)] p-6"
        >
          <p>{props.errorLabel}</p>
          <EditorStartRetryCommand label={props.retryLabel} onRetry={props.onRetry} />
        </div>
      ) : null}
      {props.status === 'ready' && (
        <div
          className={
            props.navigation.enabled
              ? 'grid grid-cols-[13rem_minmax(0,1fr)] items-start gap-4'
              : 'contents'
          }
        >
          {props.navigation.enabled && <PickerFolderTree navigation={props.navigation} />}
          <div className="min-w-0">
            <PickerDirectories
              ownScroll
              navigation={props.navigation}
              empty={!props.visible.length}
            />
            {props.visible.length === 0 && !props.navigation.directories.length ? (
              <p className={emptyClassName}>{props.emptyLabel}</p>
            ) : null}
            {props.visible.length > 0 ? (
              <div className="grid grid-cols-3 gap-4">
                {props.visible.map((item) =>
                  props.navigation.searching ? (
                    <div key={item.id} className="grid min-w-0">
                      <EditorStartCard item={item} start={props} />
                      <PickerResultPath item={item} navigation={props.navigation} />
                    </div>
                  ) : (
                    <EditorStartCard key={item.id} item={item} start={props} />
                  )
                )}
              </div>
            ) : null}
          </div>
        </div>
      )}
    </section>
  );
}

function handleStartDrop(event: DragEvent<HTMLElement>, onDropFile: (file: File) => void) {
  event.preventDefault();
  const file = Array.from(event.dataTransfer.files).find((candidate) =>
    candidate.type.startsWith('image/')
  );
  if (file) onDropFile(file);
}

/** Presentation-only start surface; editor adapters own reads and navigation. */
export function EditorStart(props: EditorStartProps) {
  const scoped = useContext(CommandPressScope);
  const onDropFile = props.onDropFile;
  const [browse, setBrowse] = useState(false);
  const [query, setQuery] = useState('');
  const navigation = useFolderNavigation(
    props.folders,
    props.items,
    query,
    () => setQuery(''),
    props.folderKind
  );
  const visible =
    browse || navigation.enabled || query
      ? props.items.filter(
          (item) =>
            navigation.accepts(item) &&
            item.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
        )
      : props.items.slice(0, 6);
  return (
    <main
      ref={navigation.listRef}
      data-ui="editor.start"
      onDragOver={props.onDropFile ? (event) => event.preventDefault() : undefined}
      onDrop={onDropFile ? (event) => handleStartDrop(event, onDropFile) : undefined}
      className={`${rootClassName} ${scoped ? '!h-full !min-h-0 !p-6' : ''}`}
    >
      <div className="mx-auto max-w-[1080px]">
        <header className={headerClassName}>
          <div className="flex min-w-0 flex-1 items-center gap-4">
            <span className={iconClassName} aria-hidden="true">
              {props.icon}
            </span>
            <div className="min-w-0">
              <h1
                className={
                  scoped
                    ? 'text-xl leading-7 font-semibold tracking-normal'
                    : 'text-2xl font-semibold tracking-tight'
                }
              >
                {props.title}
              </h1>
              <p className="mt-2 text-sm text-[var(--sniptale-color-text-secondary)]">
                {props.description}
              </p>
            </div>
          </div>
          <EditorStartActions {...props} onBrowse={() => setBrowse(true)} />
        </header>
        {props.actionError ? (
          <div role="alert" className="mt-4 text-sm text-[var(--sniptale-color-text-danger)]">
            <p>{props.actionError}</p>
            {props.onRecover ? (
              <EditorStartRetryCommand
                label={props.retryLabel}
                onRetry={props.onRecover}
                recovery
              />
            ) : null}
          </div>
        ) : null}
        <EditorStartRecent
          {...props}
          navigation={navigation}
          browse={browse}
          query={query}
          onQuery={setQuery}
          visible={visible}
        />
      </div>
    </main>
  );
}
