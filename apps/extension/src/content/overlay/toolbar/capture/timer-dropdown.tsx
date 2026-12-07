import { CommandPressScope } from '@sniptale/ui/control-language/press';
import { preventPointerFocusOnMouseDown } from '@sniptale/ui/floating-interactions/toolbar-navigation';
import React from 'react';
import {
  ProductToolbarMenu,
  ProductToolbarMenuItem,
  ProductToolbarMenuItemCopy,
} from '@sniptale/ui/product-menus/toolbar';
import { translate } from '../../../../platform/i18n';
import {
  createToolbarMenuItemClickHandler,
  resolveToolbarDropdownState,
  ToolbarMenuDropdown,
} from '../menu/dropdown';
import { renderMenuCheck } from './options';
import { useCaptureMenuDigits } from './menu-effects';

type TimerDropdownProps = {
  timerDropdownMenuRef: React.RefObject<HTMLDivElement | null>;
  timerButtonRef: React.RefObject<HTMLButtonElement | null>;
  compactMenus: boolean;
  displayMode: 'horizontal' | 'vertical';
  getMenuPosition: (
    buttonRef: React.RefObject<HTMLButtonElement | null>,
    menuHeight?: number
  ) => 'up' | 'down';
  timerDelay: number;
  timerOptions: ReadonlyArray<{ value: number; label: string; hint: string }>;
  closeMenus: (except?: 'capture' | 'timer' | 'viewport' | null) => void;
  onTimerDelayChange: (delay: number) => void;
  viewportRightInset?: number;
};

function TimerDropdownItems(props: {
  closeMenus: TimerDropdownProps['closeMenus'];
  onTimerDelayChange: TimerDropdownProps['onTimerDelayChange'];
  timerDelay: number;
  timerOptions: TimerDropdownProps['timerOptions'];
}) {
  return (
    <>
      {props.timerOptions.map((option, index) => {
        const isSelected = props.timerDelay === option.value;

        return (
          <ProductToolbarMenuItem
            key={option.value}
            onMouseDown={preventPointerFocusOnMouseDown}
            onClick={createToolbarMenuItemClickHandler(() => {
              props.onTimerDelayChange(option.value);
              props.closeMenus(null);
            })}
            selected={isSelected}
          >
            <ProductToolbarMenuItemCopy label={option.label} hint={option.hint} />
            {index < 10 ? (
              <kbd className="sniptale-toolbar-menu-shortcut">{index === 9 ? '0' : index + 1}</kbd>
            ) : null}
            <span className="sniptale-popover-check">{isSelected && renderMenuCheck()}</span>
          </ProductToolbarMenuItem>
        );
      })}
    </>
  );
}

export function resolveTimerMenuLayout(
  props: Pick<
    TimerDropdownProps,
    'timerButtonRef' | 'displayMode' | 'getMenuPosition' | 'viewportRightInset'
  >
) {
  const { menuPlacement, style } = resolveToolbarDropdownState({
    anchorRef: props.timerButtonRef,
    displayMode: props.displayMode,
    getMenuPosition: props.getMenuPosition,
    menuHeight: 300,
    menuWidth: 250,
    ...(props.viewportRightInset === undefined
      ? {}
      : { viewportRightInset: props.viewportRightInset }),
  });

  return { placement: menuPlacement, style };
}

export function TimerDropdown(props: TimerDropdownProps) {
  const adopted = React.useContext(CommandPressScope);
  useCaptureMenuDigits({
    menuRef: props.timerDropdownMenuRef,
    triggerRef: props.timerButtonRef,
    optionCount: props.timerOptions.length,
    onSelect: (index) => {
      const option = props.timerOptions[index];
      if (!option) return;
      props.onTimerDelayChange(option.value);
      props.closeMenus(null);
    },
  });
  const { placement: menuPlacement, style } = resolveTimerMenuLayout(props);

  if (!style) {
    return null;
  }

  return (
    <ToolbarMenuDropdown dataUi="content.toolbar.timer-menu" menuRef={props.timerDropdownMenuRef}>
      <ProductToolbarMenu
        className={adopted ? 'sniptale-content-menu-adopted' : ''}
        title={translate('content.toolbar.delayTitle')}
        compact={props.compactMenus}
        placement={menuPlacement}
        style={style}
      >
        <TimerDropdownItems
          closeMenus={props.closeMenus}
          onTimerDelayChange={props.onTimerDelayChange}
          timerDelay={props.timerDelay}
          timerOptions={props.timerOptions}
        />
      </ProductToolbarMenu>
    </ToolbarMenuDropdown>
  );
}
