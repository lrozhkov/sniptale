import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { CircleDashed, Image, Link2, Unlink, Slash } from 'lucide-react';
import { resolveThemeSafePortalTarget } from '@sniptale/ui/theme/safe-portal';
import {
  ProductToolbarMenu,
  ProductToolbarMenuItem,
  ProductToolbarMenuItemCopy,
  ProductToolbarMenuDivider,
} from '@sniptale/ui/product-menus/toolbar';
import {
  bindFloatingInteractionPositionListeners,
  resolveToolbarSurfacePlacement,
} from '@sniptale/ui/floating-interactions/placement';
import { useFloatingLayerDismissal } from '@sniptale/ui/floating-interactions/dismissal';
import { useFloatingFocusOwner } from '../../../composition/frame-annotation-controls/popover/hooks';
import { useEditorController } from '../../application/controller-context';
import { translate } from '../../../platform/i18n';
import type { EditorLayerChild } from '../../../features/editor/document/types';
import type { LayerMaskActions } from '../../controller/layer-actions/layer-mask';
import { fireAndReportEditorAction } from '../../runtime/async-actions';

type MaskLayer = Pick<EditorLayerChild, 'id' | 'selected' | 'layerMask'>;
const buttonStyle = [
  'relative flex size-6 shrink-0 items-center justify-center rounded-[4px]',
  'hover:bg-[color:var(--sniptale-color-surface-hover)]',
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2',
  'aria-pressed:ring-2 aria-pressed:ring-current disabled:opacity-50',
].join(' ');

function MaskMenu({
  actions,
  anchor,
  close,
}: {
  actions: LayerMaskActions;
  anchor: HTMLButtonElement;
  close: () => void;
}) {
  const controller = useEditorController();
  const surfaceRef = useRef<HTMLDivElement>(null);
  const focusOwner = useFloatingFocusOwner();
  useFloatingLayerDismissal({
    isOpen: true,
    anchorEl: anchor,
    surfaceRef,
    focusOwner,
    onClose: close,
  });
  useLayoutEffect(() => {
    if (!actions.current()) close();
  });
  const [placement, setPlacement] = useState<ReturnType<typeof resolveToolbarSurfacePlacement>>();
  useLayoutEffect(() => {
    const menu = surfaceRef.current?.firstElementChild;
    const owner = anchor.ownerDocument.defaultView;
    if (!(menu instanceof HTMLElement) || !owner) return;
    return bindFloatingInteractionPositionListeners(anchor, () => {
      const rect = anchor.getBoundingClientRect();
      // offsetHeight ignores the scale used by the menu's opening animation.
      const height = menu.offsetHeight + menu.scrollHeight - menu.clientHeight;
      const below = owner.innerHeight - rect.bottom;
      setPlacement(
        resolveToolbarSurfacePlacement({
          anchor: rect,
          toolbar: rect,
          viewport: { width: owner.innerWidth, height: owner.innerHeight },
          placement: below >= height + 9 || below >= rect.top ? 'down' : 'up',
          width: 260,
          height,
        })
      );
    });
  }, [anchor]);
  const item = (name: string, label: string, run: () => void, disabled = false, hint?: string) => (
    <ProductToolbarMenuItem
      dataUi={'editor.mask.' + name}
      disabled={disabled}
      onClick={() => {
        close();
        run();
      }}
    >
      <ProductToolbarMenuItemCopy label={label} hint={hint} showHintInCompact />
    </ProductToolbarMenuItem>
  );
  return createPortal(
    <div ref={surfaceRef}>
      <ProductToolbarMenu
        ariaLabel={translate('editor.toolbar.layerMask')}
        compact
        onTabOut={close}
        style={{
          position: 'fixed',
          minWidth: 0,
          width: 260,
          overflowY: 'auto',
          ...placement,
          zIndex: 1000,
        }}
      >
        {item(
          'edit',
          translate('editor.toolbar.layerMaskEdit'),
          actions.edit,
          !!actions.pixel && !actions.enabled
        )}
        {item(
          'toggle',
          translate(
            actions.enabled ? 'editor.toolbar.layerMaskDisable' : 'editor.toolbar.layerMaskEnable'
          ),
          () => actions.change({ enabled: !actions.enabled })
        )}
        <ProductToolbarMenuDivider />
        {actions.needsEffects
          ? item('effects', translate('editor.layerEffects.bakeEffects'), () =>
              fireAndReportEditorAction('mask:bake-effects', () =>
                actions.current() ? controller.bakeLayerEffects(actions.id) : undefined
              )
            )
          : null}
        {item(
          'apply',
          translate('editor.toolbar.layerMaskApply'),
          () => void actions.apply(),
          !actions.enabled || actions.needsEffects,
          actions.needsEffects ? translate('editor.toolbar.layerMaskEffects') : undefined
        )}
        {!actions.pixel
          ? item('detach', translate('editor.toolbar.layerMaskDetach'), () => actions.remove(true))
          : null}
        {item('delete', translate('editor.toolbar.layerMaskDelete'), () => actions.remove())}
      </ProductToolbarMenu>
    </div>,
    resolveThemeSafePortalTarget(anchor)
  );
}

const noSubscription = () => () => {};

export function LayerMaskControls({ layer }: { layer: MaskLayer }) {
  const controller = useEditorController();
  const button = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<LayerMaskActions | null>(null);
  const runtime = controller.getRasterRuntime?.();
  const editingPixels = useSyncExternalStore(runtime?.subscribe ?? noSubscription, () => {
    const snapshot = runtime?.getSnapshot();
    return !!snapshot?.maskEditing && snapshot.targetId === layer.id;
  });
  const state = layer.layerMask;
  if (!state) return null;
  const actions = () => controller.getLayerMaskActions(layer.id);
  const content = translate('editor.toolbar.layerMaskContent');
  const label = translate('editor.toolbar.layerMask');
  const link = translate(
    state.linked ? 'editor.toolbar.layerMaskUnlink' : 'editor.toolbar.layerMaskLink'
  );
  const open = () => setMenu(actions());
  const close = () => {
    setMenu(null);
    button.current?.focus({ preventScroll: true });
  };
  return (
    <div
      className="flex shrink-0 items-center gap-0.5"
      data-ui="editor.layers.mask"
      data-mask-owner={layer.id}
    >
      <button
        type="button"
        className={buttonStyle}
        data-ui="editor.mask.content"
        aria-label={content}
        title={content}
        aria-pressed={!!layer.selected && !state.editing && !editingPixels}
        onClick={() => {
          if (editingPixels) runtime?.exitEditing();
          controller.selectLayer(layer.id, { focusViewport: false });
        }}
      >
        {state.content ? (
          <img width={22} height={22} draggable={false} alt="" src={state.content} />
        ) : (
          <Image size={16} aria-hidden />
        )}
      </button>
      <button
        type="button"
        aria-label={link}
        title={link}
        data-ui="editor.mask.link"
        disabled={!state.editable}
        className={[
          'flex size-5 shrink-0 items-center justify-center rounded-[4px]',
          'focus-visible:outline focus-visible:outline-2 disabled:opacity-50',
        ].join(' ')}
        aria-pressed={state.linked}
        onClick={() => actions()?.change({ linked: !state.linked })}
      >
        {state.linked ? <Link2 size={14} aria-hidden /> : <Unlink size={14} aria-hidden />}
      </button>
      <button
        type="button"
        ref={button}
        className={buttonStyle}
        data-ui="editor.mask.thumbnail"
        data-editor-mask-id={layer.id}
        disabled={!state.editable}
        aria-pressed={state.editing || editingPixels}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={!!menu}
        aria-keyshortcuts="Shift+F10"
        onClick={() => actions()?.edit()}
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
          open();
        }}
        onKeyDown={(event) => {
          if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
            event.preventDefault();
            event.stopPropagation();
            open();
          }
        }}
      >
        {state.mask ? (
          <img width={22} height={22} draggable={false} alt="" src={state.mask} />
        ) : (
          <CircleDashed size={16} aria-hidden />
        )}
        {!state.enabled ? <Slash size={20} className="absolute" aria-hidden /> : null}
      </button>
      {menu && button.current ? (
        <MaskMenu actions={menu} anchor={button.current} close={close} />
      ) : null}
    </div>
  );
}
