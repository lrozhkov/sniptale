import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type ComponentProps,
} from 'react';
import { GuideImageResources } from './resources';
import { createPortal } from 'react-dom';
import { Image, ImageUp, X } from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { WorkspacePanelButton, WorkspacePanelHeader } from '../../ui/workspace-panel-header';
import { ProductModal } from '@sniptale/ui/product-modal';
import {
  resolveThemeSafePortalTarget,
  useResolvedPortalTheme,
} from '@sniptale/ui/theme/safe-portal';
import type { Translate } from '../../platform/i18n';

type ResourceDrawerProps = { children: ReactNode; t: Translate };
type ResourceDestination = { id: string; title: string };
type ResourceTarget =
  | NonNullable<ComponentProps<typeof GuideImageResources>['target']>
  | { kind: 'steps' };
const ResourceRequest = createContext<((target: ResourceTarget) => void) | null>(null);

/** One drawer target and lifecycle serves both resource-inspector and document-slot triggers. */
export function GuideResourceDrawer({
  children,
  t,
  slides,
  panelStyle,
  ...props
}: ResourceDrawerProps & {
  panelStyle?: CSSProperties;
  slides?: readonly ResourceDestination[] | undefined;
} & Pick<
    ComponentProps<typeof GuideImageResources>,
    'onImport' | 'onAddTextStep' | 'disabled' | 'selectedStepId' | 'steps'
  >) {
  const [target, setTarget] = useState<ResourceTarget | null>(null);
  const [toolbarTarget, setToolbarTarget] = useState<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const dragTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const anchor = useRef<HTMLSpanElement>(null);
  const theme = useResolvedPortalTheme(anchor.current);
  const close = useCallback(() => {
    if (dragTimer.current !== null) clearTimeout(dragTimer.current);
    dragTimer.current = null;
    setTarget(null);
    setDragging(false);
  }, []);
  useEffect(
    () => () => {
      if (dragTimer.current !== null) clearTimeout(dragTimer.current);
    },
    []
  );
  useEffect(() => {
    if (!target) return;
    const cancel = (event: KeyboardEvent) => {
      if (
        !event.defaultPrevented &&
        event.key === 'Escape' &&
        (dragging || dragTimer.current !== null)
      )
        close();
    };
    window.addEventListener('dragend', close);
    window.addEventListener('keydown', cancel);
    return () => {
      window.removeEventListener('dragend', close);
      window.removeEventListener('keydown', cancel);
    };
  }, [target, dragging, close]);
  return (
    <ResourceRequest.Provider value={setTarget}>
      <span ref={anchor} className="guide-resource-drawer-anchor" />
      {children}
      {target &&
        createPortal(
          <div
            style={panelStyle}
            data-theme={theme ?? undefined}
            className={[
              'sniptale-compact-workspace sniptale-scenario-workspace sniptale-ai-modal-root',
              dragging ? 'guide-resource-dragging' : '',
            ].join(' ')}
          >
            <GuideResourceDialog
              t={t}
              title={resourceDestinationTitle(target, props.steps, slides, t)}
              onClose={close}
              toolbarRef={setToolbarTarget}
            >
              <GuideImageResources
                {...props}
                toolbarTarget={toolbarTarget}
                onLibraryDragStart={() => {
                  // Let Chromium capture the native drag image before hiding its source.
                  if (dragTimer.current !== null) clearTimeout(dragTimer.current);
                  dragTimer.current = setTimeout(() => {
                    dragTimer.current = null;
                    setDragging(true);
                  }, 0);
                }}
                t={t}
                {...(target.kind !== 'steps' ? { target, onComplete: close } : {})}
              />
            </GuideResourceDialog>
          </div>,
          resolveThemeSafePortalTarget(anchor.current)
        )}
    </ResourceRequest.Provider>
  );
}

function resourceDestinationTitle(
  target: ResourceTarget,
  steps: readonly ResourceDestination[] | undefined,
  slides: readonly ResourceDestination[] | undefined,
  t: Translate
): string | undefined {
  if ('stepId' in target) {
    const name = steps?.find((step) => step.id === target.stepId)?.title.trim();
    return name
      ? t('scenario.editor.resourceForStep').replace('{name}', name)
      : t('scenario.editor.resourceStep');
  }
  if ('slideId' in target) {
    const name = slides?.find((slide) => slide.id === target.slideId)?.title.trim();
    if (target.kind === 'tour-background')
      return name
        ? t('scenario.editor.resourceForSlideBackground').replace('{name}', name)
        : t('scenario.editor.resourceSlideBackground');
    return name
      ? t('scenario.editor.resourceForSlide').replace('{name}', name)
      : t('scenario.editor.resourceSlide');
  }
  if (target.kind === 'tour-stage-background') return t('scenario.editor.resourceTourBackground');
  if (target.kind === 'tour-slides') return t('scenario.editor.tourAddImageSlide');
  return undefined;
}

export function useGuideResourceRequest() {
  return useContext(ResourceRequest);
}

/** Opens the single runtime-local drawer with an optional exact image destination. */
export function GuideResourceTrigger({
  t,
  target,
  disabled = false,
  label = false,
  title,
}: {
  t: Translate;
  target?: ResourceTarget;
  disabled?: boolean;
  label?: boolean;
  title?: string;
}) {
  const request = useGuideResourceRequest();
  const buttonProps = {
    type: 'button' as const,
    title: title ?? t('scenario.editor.guideOpenImageLibrary'),
    disabled: disabled || !request,
    'aria-controls': 'guide-resource-drawer',
    onClick: () => request?.(target ?? { kind: 'steps' }),
  };
  const Icon = target?.kind === 'replace-image' ? ImageUp : Image;
  const icon = <Icon size={16} aria-hidden="true" />;
  return label ? (
    <ProductActionButton {...buttonProps} tone="secondary" compact>
      {icon}
      {buttonProps.title}
    </ProductActionButton>
  ) : (
    <ContentToolbarButton {...buttonProps}>{icon}</ContentToolbarButton>
  );
}

/** Shared local media dialog owns dismissal, focus trapping and restoration for library and preview. */
export function GuideResourceDialog({
  onClose,
  title,
  toolbarRef,
  catalog = Boolean(toolbarRef),
  id = 'guide-resource-drawer',
  ...props
}: ResourceDrawerProps & {
  onClose: () => void;
  title?: string | undefined;
  id?: string;
  catalog?: boolean;
  toolbarRef?: (node: HTMLDivElement | null) => void;
}) {
  const panel = useRef<HTMLElement>(null);
  const heading = title ?? props.t('scenario.editor.guideOpenImageLibrary');
  useEffect(() => {
    const previous = document.activeElement;
    const step = previous?.closest<HTMLElement>('article');
    panel.current?.querySelector<HTMLButtonElement>('button')?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
      else if (step?.isConnected) step.focus();
    };
  }, []);
  return (
    <ProductModal
      onClose={onClose}
      width={catalog ? 'var(--guide-catalog-width)' : 840}
      backdropClassName={catalog ? 'guide-catalog-backdrop' : ''}
      maxWidth="calc(100vw - 24px)"
      maxHeight="100dvh"
      role="presentation"
      dialogClassName={
        catalog ? 'guide-resource-drawer-surface guide-catalog' : 'guide-resource-drawer-surface'
      }
      onKeyDown={(event) => {
        if (event.defaultPrevented) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          onClose();
          return;
        }
        if (event.key !== 'Tab') return;
        const buttons = [
          ...(panel.current?.querySelectorAll<HTMLElement>(
            [
              'button:not(:disabled),input:not(:disabled),select:not(:disabled)',
              'textarea:not(:disabled),video[controls],a[href],[tabindex="0"]',
            ].join(',')
          ) ?? []),
        ].filter((element) => element.getClientRects().length > 0 && !element.closest('[hidden]'));
        const first = buttons[0];
        const last = buttons.at(-1);
        if (!first) {
          event.preventDefault();
          panel.current?.focus();
        } else if (
          event.shiftKey &&
          (document.activeElement === first || document.activeElement === panel.current)
        ) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }}
    >
      <aside
        ref={panel}
        onDragStart={(event) => {
          if (event.target instanceof Element && event.target.closest('.guide-resource-row'))
            event.currentTarget.dataset['mediaDrag'] = 'true';
        }}
        onDragEnd={(event) => {
          if (!event.currentTarget.dataset['mediaDrag']) return;
          delete event.currentTarget.dataset['mediaDrag'];
          // A drop can move keyboard focus to the document behind the drawer.
          if (event.target instanceof HTMLElement) event.target.focus({ preventScroll: true });
        }}
        id={id}
        className="guide-resource-drawer"
        role="dialog"
        aria-modal="true"
        aria-label={title ?? props.t('scenario.editor.guideResources')}
        tabIndex={-1}
      >
        <WorkspacePanelHeader
          className="guide-resource-drawer-close"
          actions={
            <WorkspacePanelButton
              tone="close"
              title={props.t('scenario.editor.close')}
              onClick={onClose}
            >
              <X size={16} aria-hidden="true" />
            </WorkspacePanelButton>
          }
        >
          <div className="guide-resource-drawer-title">
            <Image size={16} aria-hidden="true" />
            <strong title={heading}>{heading}</strong>
          </div>
        </WorkspacePanelHeader>
        {toolbarRef && <div className="guide-resource-header-actions" ref={toolbarRef} />}
        <div className="guide-resource-drawer-body">
          <div>{props.children}</div>
        </div>
      </aside>
    </ProductModal>
  );
}
