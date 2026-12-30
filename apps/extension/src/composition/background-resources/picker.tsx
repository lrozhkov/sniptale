import { createContext, type ComponentType, useContext, useEffect, useRef, useState } from 'react';
import { CommandPressScope, useCommandPress } from '@sniptale/ui/control-language/press';
import { useInspectorLayout } from '../../ui/compact-inspector-controls/layout';
import { EditorIconButton } from '@sniptale/ui/editor-chrome';
import { FolderOpen, Library, Trash2 } from 'lucide-react';
import { translate } from '../../platform/i18n';
import { BackgroundThumbnails } from '../../ui/background-thumbnails';
import {
  BACKGROUND_IMAGE_ACCEPT,
  prepareBackgroundImage,
} from '../../workflows/background-images/intake';
import { useBackgroundCatalog } from './catalog';
import {
  readBundledBackground,
  readLibraryBackground,
  type AcquiredBackground,
  type BackgroundImagePreparation,
} from './acquisition';
import { BackgroundLibraryDrawer, BackgroundLibraryThumbnail } from './library';

const backgroundActionClassName = [
  'flex min-h-8 min-w-0 items-center justify-center gap-2 rounded border px-2 text-xs',
  'border-[var(--sniptale-color-border-subtle)] text-[var(--sniptale-color-text-secondary)]',
  'hover:bg-[var(--sniptale-color-surface-hover)] disabled:opacity-50',
].join(' ');

export type BackgroundImageSource = File | { libraryId: string };

/** Editors can place the library inside their inspector without changing acquisition. */
export type BackgroundLibraryProps = {
  anchor: HTMLElement | null;
  busy: boolean;
  failed: boolean;
  onRemoteSelect(id: string): void;
  onClose(): void;
  onSelect(id: string): void;
  onUpload(): void;
};
export const BackgroundLibraryContext =
  createContext<ComponentType<BackgroundLibraryProps>>(BackgroundLibraryDrawer);

type ClearImageAction = { label: string; onClear(): void };

/** Acquisition is disposable. The receiving editor owns placement and history. */
export function BackgroundImagePicker(props: {
  clear?: ClearImageAction | undefined;
  onRemoteSelect?(id: string, signal: AbortSignal): Promise<void> | void;
  onSelect(image: AcquiredBackground, signal: AbortSignal): Promise<void> | void;
  /** Replaces default normalization, admitting original computer and Library bytes. */
  prepareImage?: BackgroundImagePreparation;
  onError?(error: unknown): void;
  showPresets?: boolean;
  pending?: boolean;
}) {
  const LibraryDrawer = useContext(BackgroundLibraryContext);
  const catalog = useBackgroundCatalog();
  const prepareImage = props.prepareImage ?? prepareBackgroundImage;
  const acquireLibrary = (id: string, signal: AbortSignal) =>
    props.prepareImage
      ? readLibraryBackground(id, signal, props.prepareImage)
      : readLibraryBackground(id, signal);
  const [anchor, setAnchor] = useState<HTMLDivElement | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const running = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [pendingId, setPendingId] = useState<string>();
  const isBusy = busy || !!props.pending;
  const [failed, setFailed] = useState(false);
  const [library, setLibrary] = useState<HTMLElement | null>(null);
  const [selected, setSelected] = useState<string>();
  useEffect(() => () => running.current?.abort(), []);
  const run = async (
    acquire: (signal: AbortSignal) => Promise<AcquiredBackground | void>,
    id?: string
  ) => {
    if (running.current || props.pending) return;
    const controller = new AbortController();
    running.current = controller;
    setBusy(true);
    setPendingId(id);
    setFailed(false);
    try {
      const result = await acquire(controller.signal);
      controller.signal.throwIfAborted();
      if (result) await props.onSelect(result, controller.signal);
      if (!controller.signal.aborted) {
        setSelected(id);
        setLibrary(null);
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setFailed(true);
        props.onError?.(error);
      }
    } finally {
      if (running.current === controller) running.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  return (
    <div ref={setAnchor} className="space-y-2" data-ui="background.image.picker">
      {props.showPresets !== false && (
        <BackgroundThumbnails
          label={translate('settings.editor.backgrounds.title')}
          pending={isBusy}
          items={catalog.presets
            .filter((item) => item.enabled && item.available)
            .map((item) => ({
              id: item.id,
              name: item.name,
              active: item.id === selected,
              loading: isBusy && item.id === pendingId,
              content: item.url ? (
                <img
                  src={item.url}
                  alt=""
                  draggable={false}
                  className="h-full w-full object-cover"
                />
              ) : item.mediaId ? (
                <BackgroundLibraryThumbnail mediaId={item.mediaId} />
              ) : undefined,
            }))}
          onSelect={(id) => {
            const item = catalog.presets.find((item) => item.id === id);
            if (item)
              void run(
                (signal) =>
                  item.mediaId
                    ? acquireLibrary(item.mediaId, signal)
                    : readBundledBackground(id, signal),
                id
              );
          }}
        />
      )}
      <input
        ref={input}
        type="file"
        accept={BACKGROUND_IMAGE_ACCEPT}
        hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) void run(async (signal) => ({ file: await prepareImage(file, signal) }));
        }}
      />
      <BackgroundAcquisitionCommands
        clear={
          props.clear && {
            label: props.clear.label,
            onClear: () => {
              if (running.current || props.pending) return;
              props.clear?.onClear();
              setSelected(undefined);
              setFailed(false);
            },
          }
        }
        busy={isBusy}
        onUpload={() => input.current?.click()}
        onLibrary={() => {
          setFailed(false);
          const active = anchor?.ownerDocument.activeElement;
          setLibrary(active instanceof HTMLElement && anchor?.contains(active) ? active : anchor);
        }}
      />
      {((failed && !props.onError) ||
        (props.showPresets !== false && catalog.status === 'failed')) && (
        <p role="alert" className="text-xs text-[var(--sniptale-color-text-secondary)]">
          {translate('settings.editor.backgrounds.failed')}
        </p>
      )}
      {library && (
        <LibraryDrawer
          anchor={library}
          failed={failed}
          onRemoteSelect={(id) =>
            void run(async (signal) => {
              if (!props.onRemoteSelect) throw Error('unavailable');
              await props.onRemoteSelect(id, signal);
            }, id)
          }
          onUpload={() => input.current?.click()}
          busy={isBusy}
          onClose={() => {
            running.current?.abort();
            running.current = null;
            setBusy(false);
            setLibrary(null);
          }}
          onSelect={(id) => void run((signal) => acquireLibrary(id, signal), id)}
        />
      )}
    </div>
  );
}

function BackgroundAcquisitionCommands(props: {
  clear?: ClearImageAction | undefined;
  busy: boolean;
  onUpload(): void;
  onLibrary(): void;
}) {
  const scoped = useContext(CommandPressScope);
  const inspector = useInspectorLayout();
  const uploadPress = useCommandPress({
    enabled: scoped,
    disabled: props.busy,
    onClick: () => {
      if (!props.busy) props.onUpload();
    },
  });
  const libraryPress = useCommandPress({
    enabled: scoped,
    disabled: props.busy,
    onClick: () => {
      if (!props.busy) props.onLibrary();
    },
  });
  return (
    <div className="flex flex-wrap gap-2">
      <button
        type="button"
        className={`${backgroundActionClassName} grow ${inspector ? 'text-[13px]! border-0!' : ''}`}
        {...uploadPress.props}
        aria-disabled={props.busy}
        aria-busy={props.busy}
        data-command-press={scoped ? '' : undefined}
        data-pressing={uploadPress.pressed ? 'true' : undefined}
      >
        <span className={scoped ? 'sniptale-command-content' : 'contents'}>
          <FolderOpen size={14} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 whitespace-normal">
            {translate('settings.editor.backgrounds.upload')}
          </span>
        </span>
      </button>
      <button
        type="button"
        className={`${backgroundActionClassName} grow ${inspector ? 'text-[13px]! border-0!' : ''}`}
        {...libraryPress.props}
        aria-disabled={props.busy}
        aria-busy={props.busy}
        data-command-press={scoped ? '' : undefined}
        data-pressing={libraryPress.pressed ? 'true' : undefined}
      >
        <span className={scoped ? 'sniptale-command-content' : 'contents'}>
          <Library size={14} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 whitespace-normal">
            {translate('settings.editor.backgrounds.library')}
          </span>
        </span>
      </button>
      {props.clear && (
        <EditorIconButton
          variant="utility"
          danger
          title={props.clear.label}
          disabled={props.busy}
          onClick={props.clear.onClear}
        >
          <Trash2 size={16} aria-hidden />
        </EditorIconButton>
      )}
    </div>
  );
}
