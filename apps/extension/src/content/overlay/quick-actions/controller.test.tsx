// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  source: vi.fn(),
  attach: vi.fn(),
  send: vi.fn(),
  toast: vi.fn(),
  layout: vi.fn(() => ({ menuPlacement: 'down', placement: 'down', style: { position: 'fixed' } })),
  trustedKeyboard: vi.fn(() => true),
}));

vi.mock('../../../composition/persistence/quick-actions', () => ({ getQuickActions: mocks.list }));
vi.mock('../../../composition/persistence/infrastructure/browser-storage', () => ({
  browserStorage: { canObserveChanges: () => false },
}));
vi.mock('../../application/runtime-services/services', () => ({
  getContentRuntimeServices: () => ({
    contentActionIntent: {
      createTrustedContentActionIntentSource: mocks.source,
      attachContentActionIntent: mocks.attach,
    },
    messaging: { sendRuntimeMessage: mocks.send },
  }),
}));
vi.mock('@sniptale/ui/product-feedback/toast-service', () => ({ showToast: mocks.toast }));
vi.mock('../toolbar/menu/dropdown', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../toolbar/menu/dropdown')>()),
  resolveToolbarDropdownState: mocks.layout,
}));
vi.mock('../../platform/trusted-events', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/trusted-events')>()),
  isTrustedKeyboardEvent: mocks.trustedKeyboard,
}));
vi.mock('../toolbar/menu/direction', () => ({ useToolbarMenuDirection: () => 'down' }));

import {
  useToolbarMenuState,
  type ToolbarMenuState,
  type ToolbarPopoverMenu,
} from '../toolbar/state/menu';
import { usePageQuickActionsMenu } from './controller';

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.trustedKeyboard.mockReturnValue(true);
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue({
    length: 1,
    0: new DOMRect(0, 0, 32, 32),
    item: () => new DOMRect(0, 0, 32, 32),
    [Symbol.iterator]: () => [new DOMRect(0, 0, 32, 32)][Symbol.iterator](),
  });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  mocks.list.mockResolvedValue([
    { id: 'first', name: 'First action', status: true },
    { id: 'second', name: 'Second action', status: true },
  ]);
  mocks.source.mockReturnValue({ kind: 'trusted-content-event' });
  mocks.attach.mockImplementation(async (message) => message);
  mocks.send.mockResolvedValue({ success: true });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function QuickActionsControllerHarness(props: { toolbarMenuState: ToolbarMenuState }) {
  const controller = usePageQuickActionsMenu({ toolbarMenuState: props.toolbarMenuState });

  return (
    <div>
      <button
        ref={controller.triggerRef}
        type="button"
        data-ui="quick-actions.trigger"
        aria-haspopup="menu"
        aria-expanded={controller.open}
        disabled={controller.busy}
        onClick={(event) => controller.toggle(event.detail === 0)}
      >
        {controller.title}
      </button>
      {controller.open ? (
        <div ref={controller.menuRef} data-ui="quick-actions.menu" role="menu">
          {controller.actions.map((action) => (
            <button
              key={action.id}
              type="button"
              role="menuitem"
              onClick={(event) => {
                void controller.trigger(action, event.nativeEvent);
              }}
            >
              {action.name}
            </button>
          ))}
        </div>
      ) : null}
      <output data-ui="quick-actions.active-menu">
        {props.toolbarMenuState.activeMenuType ?? 'none'}
      </output>
    </div>
  );
}

function RealExternalToolbarMenuHarness(props: {
  onMenuState: (menuState: ToolbarMenuState) => void;
}) {
  const toolbarMenuState = useToolbarMenuState();
  props.onMenuState(toolbarMenuState);
  return <QuickActionsControllerHarness toolbarMenuState={toolbarMenuState} />;
}

function FocusOwnerlessExternalMenuHarness() {
  const [activeMenuType, setActiveMenuType] = useState<ToolbarPopoverMenu | null>(null);
  const toolbarMenuState: ToolbarMenuState = {
    activeMenuType,
    focusOwner: undefined as unknown as ToolbarMenuState['focusOwner'],
    showCaptureMenu: activeMenuType === 'capture',
    showTimerMenu: activeMenuType === 'timer',
    viewportMenuOpen: activeMenuType === 'viewport',
    closeMenu: (menu) => {
      setActiveMenuType((current) => (current === menu ? null : current));
    },
    closeMenus: (except = null) => {
      setActiveMenuType(except);
    },
    setActiveMenuType,
    setShowCaptureMenu: (next) => setActiveMenuType(next ? 'capture' : null),
    setShowTimerMenu: (next) => setActiveMenuType(next ? 'timer' : null),
    setViewportMenuOpen: (next) => setActiveMenuType(next ? 'viewport' : null),
    toggleMenu: (menu) => {
      setActiveMenuType((current) => (current === menu ? null : menu));
    },
  };

  return <QuickActionsControllerHarness toolbarMenuState={toolbarMenuState} />;
}

async function dispatchDigit(key: string) {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    composed: true,
    cancelable: true,
  });
  await act(async () => {
    document.body.dispatchEvent(event);
  });
  return event;
}

it('uses external toolbarMenuState for state, keyboard focus, and focus restoration', async () => {
  const externalMenuStateRef: { current: ToolbarMenuState | null } = { current: null };
  await act(async () => {
    root.render(
      <RealExternalToolbarMenuHarness
        onMenuState={(menuState) => {
          externalMenuStateRef.current = menuState;
        }}
      />
    );
  });

  const externalMenuState = externalMenuStateRef.current;
  if (!externalMenuState) {
    throw new Error('Expected external toolbar menu state');
  }
  const restoreFocusSpy = vi.spyOn(externalMenuState.focusOwner, 'restoreFocus');
  const trigger = container.querySelector<HTMLButtonElement>('[data-ui="quick-actions.trigger"]')!;
  const activeMenuOutput = container.querySelector<HTMLOutputElement>(
    '[data-ui="quick-actions.active-menu"]'
  )!;

  expect(activeMenuOutput.textContent).toBe('none');

  await act(async () => {
    trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
  });

  expect(activeMenuOutput.textContent).toBe('quick-actions');
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  const firstMenuItem = container.querySelector<HTMLButtonElement>(
    '[data-ui="quick-actions.menu"] button'
  );
  expect(firstMenuItem?.textContent).toBe('First action');
  expect(document.activeElement).toBe(firstMenuItem);

  const digitEvent = await dispatchDigit('1');

  expect(digitEvent.defaultPrevented).toBe(true);
  expect(restoreFocusSpy).toHaveBeenCalledWith(trigger);
  expect(activeMenuOutput.textContent).toBe('none');
  expect(mocks.send).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'TRIGGER_QUICK_ACTION', actionId: 'first' })
  );
});

it('falls back to trigger focus when external toolbarMenuState lacks focusOwner', async () => {
  await act(async () => {
    root.render(<FocusOwnerlessExternalMenuHarness />);
  });

  const trigger = container.querySelector<HTMLButtonElement>('[data-ui="quick-actions.trigger"]')!;
  const activeMenuOutput = container.querySelector<HTMLOutputElement>(
    '[data-ui="quick-actions.active-menu"]'
  )!;
  const focusSpy = vi.spyOn(trigger, 'focus');

  await act(async () => {
    trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
  });

  expect(activeMenuOutput.textContent).toBe('quick-actions');
  const firstMenuItem = container.querySelector<HTMLButtonElement>(
    '[data-ui="quick-actions.menu"] button'
  );
  expect(document.activeElement).toBe(firstMenuItem);

  const digitEvent = await dispatchDigit('1');

  expect(digitEvent.defaultPrevented).toBe(true);
  expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true });
  expect(activeMenuOutput.textContent).toBe('none');
  expect(mocks.send).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'TRIGGER_QUICK_ACTION', actionId: 'first' })
  );
});
