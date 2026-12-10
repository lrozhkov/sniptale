import type React from 'react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { FloatingChromePanel, floatingChromeClassNames } from '@sniptale/ui/floating-chrome';
import { FLOATING_INTERACTION_ROOT_ATTRIBUTE } from '@sniptale/ui/floating-interactions/target';
import type { FloatingToolbarGroup } from './canvas-toolbar-model';
import { useToolPropertiesPopoverLayout } from './tool-properties-popover-layout';

const TOOL_PROPERTIES_POPOVER_CLASS_NAME = floatingChromeClassNames(
  'absolute left-[var(--editor-tool-properties-popover-left)] top-[var(--editor-tool-properties-popover-top)]',
  'z-50 max-h-[var(--editor-floating-popover-max-height)]',
  'overflow-y-auto !rounded-[4px] px-3 py-2 [scrollbar-gutter:stable_both-edges]',
  'max-[720px]:translate-y-0'
);

const TOOL_PROPERTIES_POPOVER_WIDTH_CLASS_NAMES: Record<
  NonNullable<FloatingToolbarGroup['width']>,
  string
> = {
  simple: 'w-[min(16rem,calc(100vw-6rem))]',
  style: 'w-[min(18rem,calc(100vw-6rem))]',
  rich: 'w-[min(22rem,calc(100vw-6rem))]',
  menu: 'w-[min(17rem,calc(100vw-6rem))]',
};

export function ToolPropertiesButton(props: {
  active: boolean;
  group: FloatingToolbarGroup;
  onToggle: (groupId: string) => void;
}) {
  const popoverLayout = useToolPropertiesPopoverLayout(props.active);

  return (
    <div className="relative">
      <ContentToolbarButton
        tone="outline"
        ref={popoverLayout.buttonRef}
        title={props.group.title}
        active={props.active}
        aria-expanded={props.active}
        aria-haspopup="dialog"
        menuIndicator
        onClick={() => props.onToggle(props.group.id)}
        dataUi={`editor.floating.tool-properties.group.${props.group.id}`}
      >
        {props.group.trigger}
      </ContentToolbarButton>
      {props.active ? (
        <FloatingChromePanel
          ref={popoverLayout.popoverRef}
          dataUi={`editor.floating.tool-properties.popover.${props.group.id}`}
          {...{ [FLOATING_INTERACTION_ROOT_ATTRIBUTE]: 'true' }}
          className={[
            TOOL_PROPERTIES_POPOVER_CLASS_NAME,
            TOOL_PROPERTIES_POPOVER_WIDTH_CLASS_NAMES[props.group.width ?? 'style'],
          ].join(' ')}
          style={
            {
              '--editor-floating-popover-max-height': `${popoverLayout.layout.maxHeight}px`,
              '--editor-tool-properties-popover-top': `${popoverLayout.layout.top}px`,
              '--editor-tool-properties-popover-left': `${popoverLayout.layout.left}px`,
            } as React.CSSProperties
          }
        >
          {props.group.content}
        </FloatingChromePanel>
      ) : null}
    </div>
  );
}
