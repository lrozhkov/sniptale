import { useId, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  resolveThemeSafePortalTarget,
  useResolvedPortalTheme,
} from '@sniptale/ui/theme/safe-portal';
import { bindFloatingInteractionPositionListeners } from '@sniptale/ui/floating-interactions/placement';
import { resolveCompactSelectMenuStyle } from '@sniptale/ui/compact-inspector-controls/select-helpers';
import {
  FLOATING_INTERACTION_OWNER_ID_ATTRIBUTE,
  FLOATING_INTERACTION_OWNED_BY_ATTRIBUTE,
} from '@sniptale/ui/floating-interactions/ownership';
import { InspectorParameterRow, useInspectorLayout } from '../compact-inspector-controls/layout';
import { translate } from '../../platform/i18n';
import { useSurfaceStyleSelectorController } from './controller';
import { SurfaceStyleManagementPanel } from './management-panel';
import { SurfaceStyleSelectionPanel } from './selection-panel';
import type { SurfaceStyleSelectorProps } from './types';
import { SurfaceStyleTrigger } from './trigger';

export type { SurfaceStyleSelectorActions, SurfaceStyleSelectorProps } from './types';

const FIELD_LABEL_CLASS_NAME =
  'min-w-0 flex-1 truncate text-[12px] font-semibold text-[var(--sniptale-color-text-secondary)]';
const FIELD_ROW_CLASS_NAME = 'grid min-w-0 grid-cols-[7.5rem_minmax(0,1fr)] items-center gap-2';
const INSPECTOR_PANEL_CLASS_NAME = [
  'sniptale-compact-workspace sniptale-parameter-menu fixed z-[2147483647]',
  'grid gap-1 overflow-y-auto overscroll-contain outline-none',
].join(' ');

export function SurfaceStyleSelector(props: SurfaceStyleSelectorProps) {
  const controller = useSurfaceStyleSelectorController(props);
  const inspector = useInspectorLayout();
  const management = props.presentation !== 'selection';

  const compact = Boolean(inspector && !management);
  const ownerId = useId();
  const { root, trigger, dialog } = controller.refs;
  const theme = useResolvedPortalTheme(root.current);
  useLayoutEffect(() => {
    const anchor = trigger.current;
    const element = dialog.current;
    if (!controller.state.open || !compact || !anchor || !element) return;
    return bindFloatingInteractionPositionListeners(anchor, () => {
      const { left, top, width, maxHeight, transform } = resolveCompactSelectMenuStyle(anchor);
      Object.assign(element.style, {
        left: `${left}px`,
        top: `${top}px`,
        width: `${width}px`,
        maxHeight: `${maxHeight}px`,
        transform: transform ?? '',
      });
    });
  }, [compact, controller.state.open, dialog, trigger]);

  const popup = controller.state.open ? (
    <div
      ref={dialog}
      className={
        compact
          ? INSPECTOR_PANEL_CLASS_NAME
          : [
              'mt-2 grid max-w-full gap-3 rounded-[14px] border p-3 outline-none',
              'border-[color:color-mix(in_srgb,var(--sniptale-color-border-soft)_58%,transparent)]',
              'bg-[color:color-mix(in_srgb,var(--sniptale-color-surface-panel)_98%,transparent)]',
              'shadow-[0_16px_36px_color-mix(in_srgb,var(--sniptale-color-shadow-strong)_16%,transparent)]',
            ].join(' ')
      }
      data-theme={compact ? (theme ?? undefined) : undefined}
      {...(compact ? { [FLOATING_INTERACTION_OWNED_BY_ATTRIBUTE]: ownerId } : {})}
      data-floating-ui-root={compact ? 'true' : undefined}
      tabIndex={-1}
      role="dialog"
      aria-label={translate('content.callout.surfaceStyle.title')}
    >
      {management ? (
        <SurfaceStyleManagementPanel controller={controller} selector={props} />
      ) : (
        <SurfaceStyleSelectionPanel controller={controller} selector={props} />
      )}
    </div>
  ) : null;

  return (
    <div
      ref={controller.refs.root}
      {...{ [FLOATING_INTERACTION_OWNER_ID_ATTRIBUTE]: ownerId }}
      className="min-w-0"
      data-compact-select-menu-bounds={compact ? '' : undefined}
      data-ui="shared.ui.surface-style-selector"
    >
      {props.fieldLabel && inspector ? (
        <InspectorParameterRow label={props.fieldLabel}>
          <SurfaceStyleSelectorTrigger selector={props} controller={controller} />
        </InspectorParameterRow>
      ) : props.fieldLabel ? (
        <div className={FIELD_ROW_CLASS_NAME}>
          <span className={FIELD_LABEL_CLASS_NAME}>{props.fieldLabel}</span>
          <div className="min-w-0">
            <SurfaceStyleSelectorTrigger selector={props} controller={controller} />
          </div>
        </div>
      ) : (
        <SurfaceStyleSelectorTrigger selector={props} controller={controller} />
      )}
      {popup && compact ? createPortal(popup, resolveThemeSafePortalTarget(root.current)) : popup}
    </div>
  );
}

function SurfaceStyleSelectorTrigger(props: {
  controller: ReturnType<typeof useSurfaceStyleSelectorController>;
  selector: SurfaceStyleSelectorProps;
}) {
  return (
    <SurfaceStyleTrigger
      activeName={
        props.controller.state.active?.name ?? translate('content.callout.surfaceStyle.custom')
      }
      buttonRef={props.controller.refs.trigger}
      disabled={props.selector.disabled}
      onClick={() => props.controller.actions.notifyOpen(!props.controller.state.open)}
      open={props.controller.state.open}
      value={props.selector.value}
    />
  );
}
