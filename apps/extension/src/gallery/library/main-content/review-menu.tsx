import {
  resolveThemeSafePortalTarget,
  useResolvedPortalTheme,
} from '@sniptale/ui/theme/safe-portal';
import { GalleryThumbnailProvider } from '../ui/thumbnail-provider';
import { RemoteProjectActions } from '../preview/remote-project-actions';

import { ScreenUnavailable } from './review-menu-targets';
import { ProductDropdownItem, ProductDropdownMenu } from '@sniptale/ui/product-menus/dropdown';
import { ArrowUpRight, ChevronLeft, Clapperboard, Ellipsis, Plus, RotateCw } from 'lucide-react';
import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { translate } from '../../../platform/i18n';
import { openVideoEditorPage } from '../../../platform/navigation/extension-pages';
import type { GalleryItem } from '../items';
import type { GalleryMainContentProps } from './types';
import {
  canEditVideo,
  canOpenRemoteVideo,
  canOpenReview,
  canOpenReviewTab,
  videoProjects,
  type OpenGalleryProject,
  type ReviewChoice,
} from '../review-target';
import { formatDate, MediaThumb } from '../ui';
import { reviewPlacementLabel } from '../../../composition/video-review/start-source';
import { confirmScreen, groupScreens, screenName, type ScreenChoice } from './review-menu-targets';

interface Opening {
  item: GalleryItem;
  groupId?: string | undefined;
  opener: HTMLElement;
  left: number;
  top: number;
}

type MenuStep =
  | { kind: 'destination' }
  | { kind: 'screens'; tab: boolean; screens: ScreenChoice[] }
  | {
      kind: 'projects';
      tab: boolean;
      item: GalleryItem;
      screen?: ScreenChoice | undefined;
      projects: ReviewChoice[];
    };

function focusMenuItem(element: HTMLElement, key: string) {
  const buttons = [
    ...element.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'),
  ];
  if (!buttons.length) {
    element.focus({ preventScroll: true });
    return;
  }
  const index = buttons.findIndex((button) => button === document.activeElement);
  const next =
    key === 'Home'
      ? 0
      : key === 'End'
        ? buttons.length - 1
        : index + (key === 'ArrowDown' ? 1 : -1);
  buttons.at(next % buttons.length)?.focus();
}

function useMenuSurface(
  opening: Opening,
  close: (focus: boolean) => void,
  step: MenuStep,
  pending: boolean,
  failed: boolean
) {
  const surface = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const outside = (event: Event) => {
      if (event.target instanceof Node && !surface.current?.contains(event.target)) close(false);
    };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [close]);
  useLayoutEffect(() => {
    const element = surface.current!;
    const place = () => {
      const { width, height } = element.getBoundingClientRect();
      element.style.left =
        Math.max(8, Math.min(opening.left, window.innerWidth - width - 8)) + 'px';
      element.style.top =
        Math.max(8, Math.min(opening.top, window.innerHeight - height - 8)) + 'px';
    };
    const reset = () => {
      place();
      focusMenuItem(element, 'Home');
    };
    reset();
    window.addEventListener('resize', place);
    // The remote controller replaces commands after its own asynchronous preparation.
    const observer = opening.item.type === 'remote-root' ? new MutationObserver(reset) : null;
    observer?.observe(element, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['disabled'],
    });
    return () => {
      window.removeEventListener('resize', place);
      observer?.disconnect();
    };
  }, [opening, step, pending, failed]);
  function onKeyDown(event: KeyboardEvent) {
    event.stopPropagation();
    if (event.key === 'Tab' || event.key === 'Escape') {
      event.preventDefault();
      close(true);
    } else if (['Home', 'End', 'ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      focusMenuItem(surface.current!, event.key);
    }
  }
  return { ref: surface, onKeyDown };
}

function MenuItem(props: { children: ReactNode; onClick: () => void }) {
  return (
    <ProductDropdownItem
      role="menuitem"
      tabIndex={-1}
      className="flex w-full items-center gap-2 px-2 py-1 text-left text-sm
        focus-visible:outline-2 focus-visible:outline-[var(--sniptale-color-focus-ring)]"
      onClick={props.onClick}
    >
      {props.children}
    </ProductDropdownItem>
  );
}

function ReviewMenu({
  opening,
  open,
  close,
}: {
  opening: Opening;
  open: OpenGalleryProject;
  close: (focus: boolean) => void;
}) {
  const [step, setStep] = useState<MenuStep>({ kind: 'destination' });
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  // Group lookup returns a fresh snapshot that can include displays outside the filtered grid.
  const screenItems = useMemo(
    () => (step.kind === 'screens' ? step.screens.map(({ item }) => item) : []),
    [step]
  );
  const theme = useResolvedPortalTheme(opening.opener);
  const surface = useMenuSurface(opening, close, step, pending, failed);
  const request = useRef<AbortController | null>(null);
  useLayoutEffect(
    () => () => {
      request.current?.abort();
    },
    []
  );
  const { item, groupId } = opening;

  async function run(
    action: (signal: AbortSignal) => Promise<void>,
    tab = step.kind !== 'destination' && step.tab
  ) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setFailed(false);
    try {
      await action(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) {
        if (error instanceof ScreenUnavailable)
          setStep({ kind: 'screens', tab, screens: error.remaining });
        setFailed(true);
      }
    } finally {
      if (!controller.signal.aborted) setPending(false);
      request.current = null;
    }
  }

  async function launch(
    source: GalleryItem,
    tab: boolean,
    projectId: string | undefined,
    signal: AbortSignal,
    screen?: ScreenChoice
  ) {
    const target = screen ? await confirmScreen(screen, signal) : source;
    signal.throwIfAborted();
    if (tab) {
      await openVideoEditorPage(
        projectId
          ? { kind: 'workspace', id: projectId }
          : { kind: 'media', id: target.entityId ?? target.id }
      );
    } else open(target, projectId ? { projectId } : 'new');
    if (!signal.aborted) close(true);
  }

  async function selectVideo(
    source: GalleryItem,
    tab: boolean,
    signal: AbortSignal,
    screen?: ScreenChoice
  ) {
    if (!canEditVideo(source)) throw Error('project-unavailable');
    const projects = await videoProjects(source.entityId ?? source.id);
    signal.throwIfAborted();
    if (!projects.length) return launch(source, tab, undefined, signal, screen);
    if (screen) await confirmScreen(screen, signal);
    signal.throwIfAborted();
    setStep({ kind: 'projects', item: source, screen, projects, tab });
  }

  function choose(tab: boolean) {
    void run(async (signal) => {
      if (groupId) {
        const screens = await groupScreens(groupId, signal);
        signal.throwIfAborted();
        const single = screens.length === 1 ? screens[0] : undefined;
        if (single && !single.video.incompleteGroup)
          return selectVideo(single.item, tab, signal, single);
        setStep({ kind: 'screens', tab, screens });
      } else if (item.type === 'quick-edit-project' && canOpenReview(item)) {
        await launch(item, tab, item.entityId, signal);
      } else await selectVideo(item, tab, signal);
    }, tab);
  }

  function controls() {
    if (item.type === 'remote-root')
      return (
        <RemoteProjectActions
          key={item.id}
          item={item}
          menu
          onVideo={(source, id) => open(source, id ? { projectId: id } : 'new')}
          onOpened={() => close(true)}
        />
      );
    if (step.kind === 'destination')
      return (
        <>
          <MenuItem onClick={() => choose(false)}>
            <Clapperboard size={16} />
            {translate(
              canOpenReview(item) ? 'gallery.preview.openReview' : 'gallery.videoReview.enter'
            )}
          </MenuItem>
          {canOpenReviewTab() ? (
            <MenuItem onClick={() => choose(true)}>
              <ArrowUpRight size={16} />
              {translate('gallery.preview.reviewNewTab')}
            </MenuItem>
          ) : null}
        </>
      );
    const back = (
      <MenuItem
        onClick={() => {
          setFailed(false);
          setStep({ kind: 'destination' });
        }}
      >
        <ChevronLeft size={16} />
        {translate('gallery.videoReview.startBack')}
      </MenuItem>
    );
    if (step.kind === 'screens')
      return (
        <GalleryThumbnailProvider snapshot={screenItems}>
          {back}
          <p className="px-2 py-1 text-sm font-medium">
            {translate('gallery.videoReview.startMainScreen')}
          </p>
          <p className="px-2 py-1 text-xs">{translate('gallery.videoReview.startMainHint')}</p>
          {step.screens.length === 0 ||
          step.screens.some((screen) => screen.video.incompleteGroup) ? (
            <p role="status" className="px-2 text-xs">
              {translate(
                step.screens.length
                  ? 'gallery.videoReview.startIncomplete'
                  : 'gallery.videoReview.startUnavailable'
              )}
            </p>
          ) : null}
          {step.screens.map((screen) => (
            <MenuItem
              key={screen.item.id}
              onClick={() =>
                void run((signal) => selectVideo(screen.item, step.tab, signal, screen))
              }
            >
              <span className="relative block h-10 w-16 shrink-0 overflow-hidden rounded">
                <MediaThumb item={screen.item} fit="contain" />
              </span>
              <span className="min-w-0 break-words">{screenName(screen)}</span>
            </MenuItem>
          ))}
          {!step.screens.length ? (
            <MenuItem onClick={() => choose(step.tab)}>
              <RotateCw size={16} />
              {translate('gallery.videoReview.startRetryOpen')}
            </MenuItem>
          ) : null}
        </GalleryThumbnailProvider>
      );
    const destination = (id?: string) =>
      void run((signal) => launch(step.item, step.tab, id, signal, step.screen));
    return (
      <>
        {back}
        {step.projects.map((project) => (
          <MenuItem key={project.id} onClick={() => destination(project.id)}>
            {step.tab ? <ArrowUpRight size={16} /> : <Clapperboard size={16} />}
            <span className="min-w-0 flex-1" title={project.name}>
              <span className="block truncate">{project.name}</span>
              <span className="block text-xs">{reviewPlacementLabel(project)}</span>
            </span>
            <span className="shrink-0 text-xs">{formatDate(project.updatedAt)}</span>
          </MenuItem>
        ))}
        <MenuItem onClick={() => destination()}>
          <Plus size={16} />
          {translate('videoEditor.app.newProjectAction')}
        </MenuItem>
      </>
    );
  }

  return createPortal(
    <div
      {...surface}
      data-theme={theme ?? undefined}
      className="fixed z-50 w-[320px] max-w-[calc(100vw-16px)] outline-none"
      tabIndex={-1}
      onContextMenu={(event) => event.stopPropagation()}
    >
      <ProductDropdownMenu
        role="menu"
        aria-label={translate('gallery.preview.reviewMenu')}
        aria-busy={pending}
        style={{
          position: 'relative',
          top: 'auto',
          width: '100%',
          maxHeight: 'calc(100vh - 16px)',
          overflowY: 'auto',
        }}
      >
        {pending ? (
          <p role="status" className="p-2 text-sm">
            {translate('gallery.preview.projectsLoading')}
          </p>
        ) : (
          controls()
        )}
        {failed ? (
          <p role="alert" className="px-2 text-xs">
            {translate('gallery.videoReview.startFailed')}
          </p>
        ) : null}
      </ProductDropdownMenu>
    </div>,
    resolveThemeSafePortalTarget(opening.opener)
  );
}

const RemoteMenuContext = createContext<{
  id: string | undefined;
  show: (opening: Opening) => void;
} | null>(null);

/** Committing a replica replaces its remote card, possibly before the completion arrives. */
export function RemoteReviewMenuHost({
  navigationContext,
  previewOpen,
  onProjectOpen,
  gridViewportRef,
  children,
}: Pick<
  GalleryMainContentProps,
  'navigationContext' | 'previewOpen' | 'onProjectOpen' | 'gridViewportRef' | 'children'
>) {
  const [pinned, setPinned] = useState<{ opening: Opening; context: string } | null>(null);
  const opening = pinned?.context === navigationContext && !previewOpen ? pinned.opening : null;
  if (pinned && !opening) setPinned(null);
  const host = useMemo(
    () => ({
      id: opening?.item.id,
      show: (target: Opening) => setPinned({ opening: target, context: navigationContext }),
    }),
    [opening, navigationContext]
  );
  function close(focus: boolean) {
    if (focus) {
      const opener = opening?.opener;
      const target = opener?.isConnected ? opener : gridViewportRef.current;
      target?.focus({ preventScroll: true });
    }
    setPinned(null);
  }
  return (
    <RemoteMenuContext.Provider value={host}>
      {children}
      {opening && onProjectOpen ? (
        <ReviewMenu key={opening.item.id} opening={opening} open={onProjectOpen} close={close} />
      ) : null}
    </RemoteMenuContext.Provider>
  );
}

/** Pin the addressed item, independent of list selection and visible group members. */
export function useReviewMenu(
  item: GalleryItem | undefined,
  open: OpenGalleryProject | undefined,
  groupId?: string,
  members?: GalleryItem[]
) {
  const remote = useContext(RemoteMenuContext);
  const [opening, setOpening] = useState<Opening | null>(null);
  if (
    !item ||
    !open ||
    item.lifecycle?.trashedAt !== undefined ||
    (!groupId && !canOpenReview(item) && !canEditVideo(item) && !canOpenRemoteVideo(item))
  )
    return {};
  function show(event: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>) {
    if (
      !item ||
      !(event.target instanceof Element) ||
      event.target.closest('input,textarea,select,video,[contenteditable]')
    )
      return;
    const id = event.target.closest<HTMLElement>('[data-review-member]')?.dataset['reviewMember'];
    const target = id ? members?.find((member) => member.id === id) : item;
    if (!target || (id && !canEditVideo(target))) return;
    event.preventDefault();
    event.stopPropagation();
    const opener = event.target.closest<HTMLElement>('button') ?? event.currentTarget;
    const bounds = opener.getBoundingClientRect();
    const point =
      'clientX' in event && event.type === 'contextmenu' && event.clientX !== 0 ? event : null;
    const showMenu = target.type === 'remote-root' && remote ? remote.show : setOpening;
    showMenu({
      opener,
      item: target,
      groupId: id ? undefined : groupId,
      left: point?.clientX ?? bounds.left,
      top: point?.clientY ?? bounds.bottom,
    });
  }
  function close(focus: boolean) {
    if (focus && opening?.opener.isConnected) opening.opener.focus({ preventScroll: true });
    setOpening(null);
  }
  const events = {
    onContextMenu: show,
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) show(event);
    },
  };
  const trigger = (
    <button
      type="button"
      aria-label={translate('gallery.preview.reviewMenu')}
      title={translate('gallery.preview.reviewMenu')}
      data-ui="gallery.videoReview.menu"
      aria-haspopup="menu"
      aria-expanded={!!opening || remote?.id === item.id}
      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md
        bg-[var(--sniptale-color-surface-panel)] text-[var(--sniptale-color-text-primary)]
        shadow-sm hover:bg-[var(--sniptale-color-surface-hover)] focus-visible:outline-2"
      onClick={show}
    >
      <Ellipsis size={16} aria-hidden="true" />
    </button>
  );
  const current =
    opening &&
    (opening.groupId
      ? opening.groupId === groupId
      : (members ?? [item]).some(
          (member) => member.id === opening.item.id && member.updatedAt === opening.item.updatedAt
        ));
  return {
    events,
    show,
    trigger,
    panel: opening && current ? <ReviewMenu opening={opening} open={open} close={close} /> : null,
  };
}
