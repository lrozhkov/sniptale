import type { StandaloneAnnotationCreationOptions } from '../../features/highlighter/contracts';
import { useEffect, useReducer, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { CalloutSettings } from '@sniptale/runtime-contracts/highlighter/callout';
import type { StepBadgeSettings } from '@sniptale/runtime-contracts/highlighter/step-badge';
import {
  focusFirstActionableControl,
  isKeyboardInputModalityActive,
} from '@sniptale/ui/floating-interactions/toolbar-navigation';
import {
  createDefaultFrameCallout,
  createDefaultFrameStepBadge,
} from '../../features/highlighter/frame-annotation/defaults';
import {
  AnnotationCreationButtons,
  FrameStyleCreationButton,
  type FrameAnnotationMenuDirectionResolver,
} from './creation-buttons';
import { useFloatingFocusOwner } from './popover/hooks';
import { FrameAnnotationPopoverMeasurementContext } from './popover/position';
import { FrameCreationPopovers } from './creation-popovers';
import type {
  FrameAnnotationCreationFramePopoverRenderer,
  FrameAnnotationCreationMenu,
  FrameAnnotationCreationSettings,
} from './contracts';
import type { TemplateSourceControl } from './popover/template-source';

export type {
  FrameAnnotationCreationFramePopoverRenderArgs,
  FrameAnnotationCreationMenu,
  FrameAnnotationCreationSettings,
} from './contracts';

type FrameAnnotationCreationControlsProps = {
  /** Presentation owner may place frame and annotation controls in independent toolbar slots. */
  renderFrameControl?: ((control: ReactNode) => ReactNode) | undefined;
  groupAnnotations?: boolean | undefined;
  allowElementPlacement?: boolean;
  standaloneTool?: StandaloneAnnotationCreationOptions['annotationKind'] | null;
  renderAnnotationControl?:
    | ((menu: 'callout' | 'step-badge', control: ReactNode) => ReactNode)
    | undefined;
  activeMenu?: FrameAnnotationCreationMenu | null;
  allowInactiveFrameMenu?: boolean;
  context?: 'content' | 'editor';
  dataUi?: string;
  disabled?: boolean;
  enableCallout?: () => CalloutSettings;
  enableStepBadge?: () => StepBadgeSettings;
  frameActive?: boolean;
  onFrameActiveChange?: (active: boolean) => void;
  onStandaloneCreationChange?: (options: StandaloneAnnotationCreationOptions | null) => void;
  onChange: (settings: FrameAnnotationCreationSettings) => void;
  onMenuChange?: (menu: FrameAnnotationCreationMenu | null) => void;
  portalTarget?: HTMLElement | DocumentFragment | ShadowRoot;
  renderFramePopover?: FrameAnnotationCreationFramePopoverRenderer;
  resolveMenuDirection?: FrameAnnotationMenuDirectionResolver;
  settings: FrameAnnotationCreationSettings;
  showCallout?: boolean;
  showStepBadge?: boolean;
  calloutTemplateSourceControl?: TemplateSourceControl;
  stepBadgeTemplateSourceControl?: TemplateSourceControl;
};

export function FrameAnnotationCreationControls(props: FrameAnnotationCreationControlsProps) {
  const { activeMenu: controlledActiveMenu, frameActive = true, onMenuChange } = props;
  const [internalActiveMenu, setInternalActiveMenu] = useState<FrameAnnotationCreationMenu | null>(
    null
  );
  const activeMenu = controlledActiveMenu === undefined ? internalActiveMenu : controlledActiveMenu;
  const standalone = useStandaloneCreationSelection(props);
  const supportsStandalone = props.onStandaloneCreationChange !== undefined;
  const standaloneActive = !frameActive && supportsStandalone;

  const frameRef = useRef<HTMLButtonElement>(null);
  const calloutRef = useRef<HTMLButtonElement>(null);
  const stepBadgeRef = useRef<HTMLButtonElement>(null);
  const [, refreshMeasurements] = useReducer((value) => value + 1, 0);
  useCreationPortalKeyboardFocus({
    activeMenu,
    calloutRef,
    frameRef,
    portalTarget: props.portalTarget,
    stepBadgeRef,
  });

  const update = (patch: Partial<FrameAnnotationCreationSettings>) => {
    props.onChange({ ...props.settings, ...patch });
    if (
      !frameActive &&
      ((standalone.tool === 'callout' && patch.callout === null) ||
        (standalone.tool === 'step-badge' && patch.stepBadge === null))
    )
      standalone.select(null);
  };
  const setActiveMenu = (menu: FrameAnnotationCreationMenu | null) => {
    if (props.activeMenu === undefined) setInternalActiveMenu(menu);
    onMenuChange?.(menu);
  };
  const toggle = (menu: FrameAnnotationCreationMenu) =>
    setActiveMenu(activeMenu === menu ? null : menu);
  useEffect(() => {
    if (
      frameActive ||
      supportsStandalone ||
      activeMenu === null ||
      (props.allowInactiveFrameMenu && activeMenu === 'frame')
    )
      return;
    if (controlledActiveMenu === undefined) setInternalActiveMenu(null);
    onMenuChange?.(null);
  }, [
    activeMenu,
    controlledActiveMenu,
    frameActive,
    onMenuChange,
    props.allowInactiveFrameMenu,
    supportsStandalone,
  ]);
  const contentContext = props.context === 'content';
  const showCallout = (frameActive || supportsStandalone) && (props.showCallout ?? true);
  const showStepBadge = (frameActive || supportsStandalone) && (props.showStepBadge ?? true);

  const close = () => setActiveMenu(null);
  const createCallout = () => props.enableCallout?.() ?? createDefaultFrameCallout();
  const createStepBadge = () => props.enableStepBadge?.() ?? createDefaultFrameStepBadge();
  const toggleCallout = () => {
    if (standaloneActive) {
      if (!props.settings.callout) update({ callout: createCallout() });
      standalone.select(standalone.tool === 'callout' ? null : 'callout');
    } else update({ callout: toggleCreationAnnotation(props.settings.callout, createCallout) });
  };
  const toggleStepBadge = () => {
    if (standaloneActive) {
      if (!props.settings.stepBadge) update({ stepBadge: createStepBadge() });
      standalone.select(standalone.tool === 'step-badge' ? null : 'step-badge');
    } else
      update({ stepBadge: toggleCreationAnnotation(props.settings.stepBadge, createStepBadge) });
  };
  const openCalloutMenu = () => {
    if (!props.settings.callout) update({ callout: { ...createCallout(), enabled: false } });
    toggle('callout');
  };
  const openStepBadgeMenu = () => {
    if (!props.settings.stepBadge) {
      update({ stepBadge: { ...createStepBadge(), enabled: false } });
    }
    toggle('step-badge');
  };
  const buttonGroups = (
    <>
      <FrameStyleCreationButton
        renderControl={props.renderFrameControl}
        activeMenu={activeMenu}
        contentContext={contentContext}
        disabled={props.disabled ?? false}
        {...(props.dataUi ? { dataUi: props.dataUi } : {})}
        frameRef={frameRef}
        frameActive={frameActive}
        onToggleFrame={() => {
          standalone.reset();
          props.onFrameActiveChange?.(!frameActive);
        }}
        onEffectModeChange={(effectMode) => update({ effectMode })}
        settings={props.settings}
        toggle={toggle}
        resolveMenuDirection={contentContext ? props.resolveMenuDirection : undefined}
      />
      <AnnotationCreationButtons
        {...(standaloneActive
          ? {
              calloutActive: standalone.tool === 'callout',
              stepBadgeActive: standalone.tool === 'step-badge',
            }
          : {})}
        standalone={standaloneActive}
        grouped={props.groupAnnotations}
        renderControl={props.renderAnnotationControl}
        activeMenu={activeMenu}
        calloutRef={calloutRef}
        contentContext={contentContext}
        disabled={props.disabled ?? false}
        onCalloutMenu={openCalloutMenu}
        onStepBadgeMenu={openStepBadgeMenu}
        onToggleCallout={toggleCallout}
        onToggleStepBadge={toggleStepBadge}
        settings={props.settings}
        showCallout={showCallout}
        showStepBadge={showStepBadge}
        stepBadgeRef={stepBadgeRef}
        resolveMenuDirection={contentContext ? props.resolveMenuDirection : undefined}
      />
    </>
  );
  return (
    <FrameAnnotationPopoverMeasurementContext value={contentContext ? refreshMeasurements : null}>
      {buttonGroups}
      <FrameCreationPopovers
        {...(standaloneActive ? { creationPlacement: standalone.placementControl } : {})}
        activeMenu={activeMenu}
        calloutRef={calloutRef}
        close={close}
        frameRef={frameRef}
        settings={props.settings}
        showCallout={showCallout}
        showStepBadge={showStepBadge}
        stepBadgeRef={stepBadgeRef}
        update={update}
        {...(props.portalTarget ? { portalTarget: props.portalTarget } : {})}
        {...(props.renderFramePopover ? { renderFramePopover: props.renderFramePopover } : {})}
        {...(frameActive && props.calloutTemplateSourceControl
          ? { calloutTemplateSourceControl: props.calloutTemplateSourceControl }
          : {})}
        {...(frameActive && props.stepBadgeTemplateSourceControl
          ? { stepBadgeTemplateSourceControl: props.stepBadgeTemplateSourceControl }
          : {})}
      />
    </FrameAnnotationPopoverMeasurementContext>
  );
}

/** Enabling preserves a configured annotation; disabling preserves the existing null reset. */
function toggleCreationAnnotation<T extends { enabled?: boolean }>(
  current: T | null,
  create: () => T
): T | null {
  if (current && current.enabled !== false) return null;
  return current ? { ...current, enabled: true } : create();
}

function useStandaloneCreationSelection({
  onStandaloneCreationChange: onChange,
  standaloneTool: controlledTool,
  allowElementPlacement = true,
}: Pick<
  FrameAnnotationCreationControlsProps,
  'onStandaloneCreationChange' | 'standaloneTool' | 'allowElementPlacement'
>) {
  const [internalTool, setTool] = useState<
    StandaloneAnnotationCreationOptions['annotationKind'] | null
  >(null);
  const tool = controlledTool === undefined ? internalTool : controlledTool;
  const [placement, setPlacement] =
    useState<StandaloneAnnotationCreationOptions['placement']>('free');
  return {
    tool,
    reset: () => setTool(null),
    select: (next: StandaloneAnnotationCreationOptions['annotationKind'] | null) => {
      setTool(next);
      onChange?.(next ? { annotationKind: next, placement } : null);
    },
    placementControl: {
      allowElementPlacement,
      value: placement,
      onChange: (value: StandaloneAnnotationCreationOptions['placement']) => {
        setPlacement(value);
        if (tool) onChange?.({ annotationKind: tool, placement: value });
      },
    },
  };
}

function resolveCreationTrigger(
  menu: FrameAnnotationCreationMenu | null,
  refs: {
    calloutRef: RefObject<HTMLButtonElement | null>;
    frameRef: RefObject<HTMLButtonElement | null>;
    stepBadgeRef: RefObject<HTMLButtonElement | null>;
  }
): HTMLButtonElement | null {
  if (menu === 'frame') return refs.frameRef.current;
  if (menu === 'callout') return refs.calloutRef.current;
  if (menu === 'step-badge') return refs.stepBadgeRef.current;
  return null;
}

function resolveOpenCreationPopover(
  portalTarget: HTMLElement | DocumentFragment | ShadowRoot | undefined,
  trigger: HTMLButtonElement | null
): HTMLElement | null {
  const triggerRoot = trigger?.getRootNode();
  const fallbackScope: ParentNode =
    typeof ShadowRoot !== 'undefined' && triggerRoot instanceof ShadowRoot
      ? triggerRoot
      : (trigger?.ownerDocument ?? document);
  const scopes =
    portalTarget && portalTarget !== fallbackScope
      ? [portalTarget, fallbackScope]
      : [fallbackScope];
  for (const scope of scopes) {
    const popovers = [...scope.querySelectorAll<HTMLElement>('.sniptale-main-toolbar-popover')];
    for (let index = popovers.length - 1; index >= 0; index -= 1) {
      const popover = popovers[index];
      if (popover?.isConnected && !popover.hasAttribute('hidden')) return popover;
    }
  }
  return null;
}

function useCreationPortalKeyboardFocus(args: {
  activeMenu: FrameAnnotationCreationMenu | null;
  calloutRef: RefObject<HTMLButtonElement | null>;
  frameRef: RefObject<HTMLButtonElement | null>;
  portalTarget?: HTMLElement | DocumentFragment | ShadowRoot | undefined;
  stepBadgeRef: RefObject<HTMLButtonElement | null>;
}) {
  const { activeMenu, calloutRef, frameRef, portalTarget, stepBadgeRef } = args;
  const focusOwner = useFloatingFocusOwner();
  const previousMenuRef = useRef<FrameAnnotationCreationMenu | null>(null);

  useEffect(() => {
    const previousMenu = previousMenuRef.current;
    previousMenuRef.current = activeMenu;
    if (!activeMenu || activeMenu === previousMenu) return;
    const trigger = resolveCreationTrigger(activeMenu, { calloutRef, frameRef, stepBadgeRef });
    const keyboard = focusOwner
      ? focusOwner.isKeyboardNavigation()
      : isKeyboardInputModalityActive(trigger);
    if (!keyboard) return;

    const focusPortal = () =>
      Boolean(focusFirstActionableControl(resolveOpenCreationPopover(portalTarget, trigger)));
    if (focusPortal()) return;
    const view = trigger?.ownerDocument.defaultView ?? window;
    if (typeof view.requestAnimationFrame !== 'function') return;
    const frameId = view.requestAnimationFrame(() => {
      focusPortal();
    });
    return () => view.cancelAnimationFrame(frameId);
  }, [activeMenu, calloutRef, focusOwner, frameRef, portalTarget, stepBadgeRef]);

  useEffect(() => {
    if (!activeMenu) return;
    const trigger = resolveCreationTrigger(activeMenu, { calloutRef, frameRef, stepBadgeRef });
    if (!trigger) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.key !== 'Tab' ||
        event.shiftKey ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey
      ) {
        return;
      }
      const popover = resolveOpenCreationPopover(portalTarget, trigger);
      if (popover && focusFirstActionableControl(popover)) {
        event.preventDefault();
      }
    };
    trigger.addEventListener('keydown', onKeyDown);
    return () => trigger.removeEventListener('keydown', onKeyDown);
  }, [activeMenu, calloutRef, frameRef, portalTarget, stepBadgeRef]);
}
