// @vitest-environment jsdom

import type React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, vi } from 'vitest';

import type { ViewportPreset } from '../../../../contracts/settings';
import { type QuickActionsSectionHarnessState } from './state.test-helpers.ts';

const hoistedSpies = vi.hoisted(() => ({
  useHotkeyInputControllerSpy: vi.fn(),
  useQuickActionsControllerSpy: vi.fn(),
  useSettingsStoreSpy: vi.fn(),
}));

const { useHotkeyInputControllerSpy, useQuickActionsControllerSpy, useSettingsStoreSpy } =
  hoistedSpies;

export { useQuickActionsControllerSpy, useSettingsStoreSpy };

function createSettingsPanelControlMocks() {
  return {
    settingsAddButtonClassName: 'settings-add-button',
    settingsCardClassName: 'settings-card',
    settingsEmptyStateClassName: 'settings-empty-state',
    settingsModalClassName: 'settings-modal',
    settingsModalFieldSurfaceClassName: 'settings-modal-field-surface',
    SettingsControlRow: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    SettingsDragHandle: () => <span data-testid="settings-drag-handle">drag</span>,
    SettingsGroup: (props: {
      actions?: React.ReactNode;
      children: React.ReactNode;
      description?: React.ReactNode;
      title?: React.ReactNode;
    }) => (
      <section data-ui="settings.group">
        {props.title ? <h2>{props.title}</h2> : null}
        {props.description ? <p>{props.description}</p> : null}
        {props.actions}
        {props.children}
      </section>
    ),
    SettingsStateChoice: (props: {
      disabled?: boolean;
      hint?: React.ReactNode;
      label: string;
      onChange: (value: boolean) => void;
      value: boolean;
    }) => (
      <div data-ui="settings.control-row">
        <span>{props.label}</span>
        <div role="radiogroup" aria-label={props.label}>
          {([false, true] as const).map((option) => (
            <button
              key={String(option)}
              type="button"
              role="radio"
              aria-checked={props.value === option}
              aria-label={option ? 'shared.ui.stateChoice.on' : 'shared.ui.stateChoice.off'}
              disabled={props.disabled}
              onClick={() => {
                if (!props.disabled && props.value !== option) props.onChange(option);
              }}
            >
              {option ? 'shared.ui.stateChoice.on' : 'shared.ui.stateChoice.off'}
            </button>
          ))}
        </div>
        {props.hint}
      </div>
    ),
    SettingsSwitch: (props: {
      checked: boolean;
      disabled?: boolean;
      onClick: () => void | Promise<void>;
      title?: string;
    }) => (
      <button
        disabled={props.disabled}
        data-checked={String(props.checked)}
        data-testid="settings-switch"
        title={props.title}
        onClick={() => void props.onClick()}
      >
        {String(props.checked)}
      </button>
    ),
  };
}

type HotkeyInputControllerState = {
  displayValue: string;
  handleBlur: () => void;
  handleClear: (event?: React.MouseEvent) => void;
  handleFocus: () => void;
  handleKeyDown: (event?: React.KeyboardEvent) => void;
  inputRef: { current: HTMLDivElement | null };
  isRecording: boolean;
};

vi.mock('../../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../platform/i18n')>()),
  translate: (key: string) => key,
}));

vi.mock('../../../runtime/store/useSettingsStore', () => ({
  useSettingsStore: () =>
    useSettingsStoreSpy() as {
      settings: { viewportPresets: ViewportPreset[] };
    },
}));

vi.mock('./controller', () => ({
  useQuickActionsController: () =>
    useQuickActionsControllerSpy() as QuickActionsSectionHarnessState,
}));

vi.mock('./hotkey-input/controller', () => ({
  useHotkeyInputController: (args: unknown) =>
    useHotkeyInputControllerSpy(args) as HotkeyInputControllerState,
}));

vi.mock('../../../section-surface/loading-state', () => ({
  DelayedSettingsCardLoadingState: () => <div data-testid="settings-card-loading">loading</div>,
}));

vi.mock('../../../section-surface/panel-controls', () => createSettingsPanelControlMocks());

import { QuickActionsSection } from '.';

const VIEWPORT_PRESETS: ViewportPreset[] = [
  {
    id: 'desktop-1440',
    kind: 'user',
    name: 'Desktop',
    target: 'window' as const,
    width: 1440,
    height: 900,
    enabled: true,
    order: 0,
  },
];

let container: HTMLDivElement | null = null;
let root: Root | null = null;

export { createSectionState } from './state.test-helpers.ts';

export function getQuickActionsContainer() {
  return container;
}

export async function renderQuickActionsSection() {
  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }

  await act(async () => {
    root?.render(<QuickActionsSection />);
  });
}

export function setSelectValue(select: HTMLSelectElement, value: string) {
  act(() => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  useSettingsStoreSpy.mockReset();
  useQuickActionsControllerSpy.mockReset();
  useHotkeyInputControllerSpy.mockReset();
  useSettingsStoreSpy.mockReturnValue({
    settings: {
      viewportPresets: VIEWPORT_PRESETS,
    },
  });
  useHotkeyInputControllerSpy.mockReturnValue({
    displayValue: 'Ctrl+Shift+K',
    handleBlur: vi.fn(),
    handleClear: vi.fn(),
    handleFocus: vi.fn(),
    handleKeyDown: vi.fn(),
    inputRef: { current: null },
    isRecording: false,
  });
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
