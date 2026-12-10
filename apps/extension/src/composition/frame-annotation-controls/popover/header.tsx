import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { ArrowLeft, ChevronsDownUp, ChevronsUpDown, Trash2, X } from 'lucide-react';

import { ProductToolbarMenuGroupLabel } from '@sniptale/ui/product-menus/toolbar';
import type { FloatingPopoverDrag } from './drag';

export type SettingsPopoverContext = 'element' | 'toolbar';

export interface SettingsPopoverHeightAction {
  canStretch: boolean;
  expandLabel: string;
  isStretched: boolean;
  onToggle: () => void;
  restoreLabel: string;
}

const BACK_ACTION_CLASS_NAME = [
  'sniptale-settings-popover-icon-action',
  'sniptale-settings-popover-back-action',
  'sniptale-settings-popover-mode-action',
].join(' ');

export function SettingsPopoverHeader(props: {
  action?: { label: string; onClick: () => void; textLabel?: string };
  closeLabel: string;
  context: SettingsPopoverContext;
  destructiveAction?: { label: string; onClick: () => void };
  drag?: FloatingPopoverDrag;
  heightAction?: SettingsPopoverHeightAction;
  onClose: () => void;
  statusBadge?: string;
  title: string;
}) {
  const draggable = props.context === 'element' && props.drag !== undefined;
  return (
    <div
      className="sniptale-settings-popover-header"
      data-draggable={draggable ? 'true' : undefined}
      data-dragging={props.drag?.isDragging ? 'true' : undefined}
      {...(draggable
        ? {
            onPointerDown: props.drag!.onPointerDown,
            onPointerMove: props.drag!.onPointerMove,
            onPointerUp: props.drag!.onPointerUp,
          }
        : {})}
    >
      <div className="sniptale-settings-popover-heading">
        {props.action ? (
          <ContentToolbarButton
            tone="utility"
            size="compact"
            aria-label={props.action.label}
            className={BACK_ACTION_CLASS_NAME}
            data-settings-action="back-to-templates"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={props.action.onClick}
            title={props.action.label}
            type="button"
          >
            <ArrowLeft aria-hidden="true" size={16} />
          </ContentToolbarButton>
        ) : null}
        <ProductToolbarMenuGroupLabel>
          <span>{props.title}</span>
        </ProductToolbarMenuGroupLabel>
        {props.statusBadge ? (
          <span
            className="sniptale-settings-popover-status-badge"
            data-ui="shared.settings-popover.status-badge"
          >
            {props.statusBadge}
          </span>
        ) : null}
      </div>
      <div
        className="sniptale-settings-popover-header-actions"
        onPointerDown={(event) => event.stopPropagation()}
      >
        {props.heightAction?.canStretch ? (
          <ContentToolbarButton
            tone="utility"
            size="compact"
            aria-label={
              props.heightAction.isStretched
                ? props.heightAction.restoreLabel
                : props.heightAction.expandLabel
            }
            aria-pressed={props.heightAction.isStretched}
            className="sniptale-settings-popover-icon-action sniptale-settings-popover-height-action"
            data-settings-action="toggle-height"
            onClick={props.heightAction.onToggle}
            title={
              props.heightAction.isStretched
                ? props.heightAction.restoreLabel
                : props.heightAction.expandLabel
            }
            type="button"
          >
            {props.heightAction.isStretched ? (
              <ChevronsDownUp aria-hidden="true" size={16} />
            ) : (
              <ChevronsUpDown aria-hidden="true" size={16} />
            )}
          </ContentToolbarButton>
        ) : null}
        {props.destructiveAction ? (
          <ContentToolbarButton
            tone="utility"
            size="compact"
            aria-label={props.destructiveAction.label}
            className="sniptale-settings-popover-icon-action sniptale-settings-popover-destructive-action"
            data-settings-action="disable"
            onClick={props.destructiveAction.onClick}
            title={props.destructiveAction.label}
            type="button"
          >
            <Trash2 aria-hidden="true" size={16} />
          </ContentToolbarButton>
        ) : null}
        {props.destructiveAction && props.context === 'element' ? (
          <span aria-hidden="true" className="sniptale-settings-popover-header-divider" />
        ) : null}
        {props.context === 'element' ? (
          <ContentToolbarButton
            tone="utility"
            size="compact"
            aria-label={props.closeLabel}
            className="sniptale-dismiss-button sniptale-settings-popover-icon-action sniptale-settings-popover-close"
            data-settings-action="close"
            onClick={props.onClose}
            title={props.closeLabel}
            type="button"
          >
            <X aria-hidden="true" size={16} />
          </ContentToolbarButton>
        ) : null}
      </div>
    </div>
  );
}
