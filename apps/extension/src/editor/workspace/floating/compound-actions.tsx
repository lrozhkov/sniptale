import { useLayoutEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  SquaresUnite,
  SquaresSubtract,
  SquaresIntersect,
  SquaresExclude,
  Ungroup,
} from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { useFloatingLayerDismissal } from '@sniptale/ui/floating-interactions/dismissal';
import {
  ProductToolbarMenu,
  ProductToolbarMenuDivider,
  ProductToolbarMenuItem,
  ProductToolbarMenuItemCopy,
} from '@sniptale/ui/product-menus/toolbar';
import { useFloatingFocusOwner } from '../../../composition/frame-annotation-controls/popover/hooks';
import {
  COMPOUND_OPERATIONS,
  type CompoundOperation,
} from '../../../features/editor/document/compound-shape';
import type { CompoundActions } from '../../controller/layer-actions/compound';
import { translate } from '../../../platform/i18n';

const icons = {
  union: SquaresUnite,
  subtract: SquaresSubtract,
  intersect: SquaresIntersect,
  xor: SquaresExclude,
};
const labels = {
  union: 'editor.toolbar.contourUnion',
  subtract: 'editor.toolbar.contourSubtract',
  intersect: 'editor.toolbar.contourIntersect',
  xor: 'editor.toolbar.contourXor',
} as const;

export function CompoundMenuItems({
  actions: initialActions,
  close,
}: {
  actions: CompoundActions;
  close: () => void;
}) {
  // Keep the preview bound to the selection that opened this menu.
  const [actions] = useState(initialActions);
  const [failure, setFailure] = useState<{ operation: CompoundOperation; message: string } | null>(
    null
  );
  useLayoutEffect(() => actions.cancel, [actions]);
  useLayoutEffect(() => {
    if (!actions.isCurrent()) close();
  });
  const preview = (operation: CompoundOperation) => {
    const state = actions.preview(operation);
    setFailure(
      state === 'ready'
        ? null
        : {
            operation,
            message:
              state === 'empty'
                ? translate('editor.toolbar.contourEmpty')
                : translate('editor.toolbar.contourUnavailable'),
          }
    );
  };
  return (
    <>
      {COMPOUND_OPERATIONS.map((operation) => {
        const Icon = icons[operation];
        const message = failure?.operation === operation ? failure.message : null;
        const hint =
          message ??
          (operation === 'subtract' ? translate('editor.toolbar.contourSubtractHint') : null);
        return (
          <ProductToolbarMenuItem
            key={operation}
            dataUi={'editor.contours.' + operation}
            {...(actions.operation ? { selected: actions.operation === operation } : {})}
            ariaDisabled={!!message}
            onMouseEnter={() => preview(operation)}
            onFocus={() => preview(operation)}
            onClick={() => {
              if (message) return;
              if (actions.operation === operation || actions.apply(operation)) close();
              else preview(operation);
            }}
          >
            <Icon size={16} aria-hidden />
            <ProductToolbarMenuItemCopy
              label={translate(labels[operation])}
              hint={hint && <span aria-live="polite">{hint}</span>}
              showHintInCompact
            />
          </ProductToolbarMenuItem>
        );
      })}
      {actions.operation ? (
        <>
          <ProductToolbarMenuDivider />
          <ProductToolbarMenuItem
            dataUi="editor.contours.separate"
            onMouseEnter={actions.cancel}
            onFocus={actions.cancel}
            onClick={() => {
              if (actions.separate()) close();
            }}
          >
            <Ungroup size={16} aria-hidden />
            <ProductToolbarMenuItemCopy
              label={translate('editor.toolbar.contourSeparate')}
              hint={translate('editor.toolbar.contourSeparateHint')}
              showHintInCompact
            />
          </ProductToolbarMenuItem>
        </>
      ) : null}
    </>
  );
}

export function CompoundButton({ actions }: { actions: CompoundActions }) {
  const [open, setOpen] = useState(false);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const focusOwner = useFloatingFocusOwner();
  const close = () => {
    actions.cancel();
    setOpen(false);
  };
  useFloatingLayerDismissal({
    isOpen: open,
    anchorEl: button.current,
    surfaceRef,
    focusOwner,
    onClose: close,
  });
  const label = translate('editor.toolbar.contours');
  const Icon = icons[actions.operation ?? 'union'];
  return (
    <div ref={surfaceRef} className="relative flex shrink-0">
      <ContentToolbarButton
        ref={button}
        type="button"
        dataUi="editor.contours"
        title={label}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        className="!h-7 !min-h-7 !w-9 !p-0"
        onClick={() => (open ? close() : setOpen(true))}
      >
        <Icon aria-hidden size={16} />
        <ChevronDown aria-hidden size={12} />
      </ContentToolbarButton>
      {open ? (
        <ProductToolbarMenu
          compact
          ariaLabel={label}
          style={{ right: 0, left: 'auto' }}
          onTabOut={close}
        >
          <CompoundMenuItems
            actions={actions}
            close={() => {
              close();
              button.current?.focus();
            }}
          />
        </ProductToolbarMenu>
      ) : null}
    </div>
  );
}
