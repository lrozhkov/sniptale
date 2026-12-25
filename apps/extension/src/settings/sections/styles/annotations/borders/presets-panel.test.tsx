// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  BorderPreset,
  HighlighterSettings,
} from '../../../../../features/highlighter/contracts';
vi.mock('../../../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../platform/i18n')>()),
  translate: (key: string) => key,
}));

vi.mock('../../../../section-surface/panel-controls', () => ({
  settingsAddButtonClassName: 'add-button',
  settingsCardClassName: 'settings-card',
  settingsDangerIconButtonClassName: 'danger-button',
  settingsEmptyStateClassName: 'empty-state',
  settingsInfoIconButtonClassName: 'info-button',
  settingsModalClassName: 'settings-modal',
  settingsModalFieldSurfaceClassName: 'field-surface',
  settingsNeutralBadgeClassName: 'neutral-badge',
  settingsSuccessBadgeClassName: 'success-badge',
  SettingsDragHandle: () => <div data-testid="drag-handle">drag</div>,
  SettingsControlRow: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SettingsRange: (props: React.InputHTMLAttributes<HTMLInputElement>) => (
    <input type="range" {...props} />
  ),
  SettingsSwitch: ({
    checked,
    disabled,
    onClick,
    title,
  }: {
    checked: boolean;
    disabled?: boolean;
    onClick: () => void;
    title?: string;
  }) => (
    <button
      type="button"
      aria-pressed={checked}
      disabled={disabled}
      onClick={onClick}
      title={title}
    >
      toggle
    </button>
  ),
}));

import { HighlighterPresetsPanel } from './presets-panel';
import type { HighlighterPresetController } from './useHighlighterSection';

type HighlighterPresetsPanelProps = React.ComponentProps<typeof HighlighterPresetsPanel>;

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function createPreset(overrides: Partial<BorderPreset> = {}): BorderPreset {
  return {
    id: overrides.id ?? 'preset-1',
    name: overrides.name ?? 'Preset',
    origin: overrides.origin ?? 'user',
    ...(overrides.systemPresetKey === undefined
      ? {}
      : { systemPresetKey: overrides.systemPresetKey }),
    ...(overrides.customized === undefined ? {} : { customized: overrides.customized }),
    ...(overrides.enabled === undefined ? {} : { enabled: overrides.enabled }),
    ...(overrides.effects === undefined ? {} : { effects: overrides.effects }),
    order: overrides.order ?? 0,
    tagIds: overrides.tagIds ?? [],
    width: overrides.width ?? 4,
    color: overrides.color ?? '#ff6600',
    style: overrides.style ?? 'solid',
    radius: overrides.radius ?? 8,
    padding: overrides.padding ?? { top: 1, right: 1, bottom: 1, left: 1 },
    shadow: overrides.shadow ?? 30,
    customCss: overrides.customCss ?? '',
    fillPaint: overrides.fillPaint ?? { kind: 'solid', color: '#00000000' },
    inheritCustomCss: overrides.inheritCustomCss ?? false,
  };
}

function createSettings(overrides: Partial<HighlighterSettings> = {}): HighlighterSettings {
  return {
    borderPresets: overrides.borderPresets ?? [createPreset()],
    defaultBorderPresetId: overrides.defaultBorderPresetId ?? 'preset-1',
    defaultEffectMode: overrides.defaultEffectMode ?? 'border',
    defaultBlurSettings: overrides.defaultBlurSettings ?? {
      amount: 4,
      blurType: 'gaussian',
      showBorder: false,
    },
    defaultFocusSettings: overrides.defaultFocusSettings ?? {
      opacity: 0.6,
      showBorder: false,
    },
    systemPresetCatalogRevision: overrides.systemPresetCatalogRevision ?? 1,
    catalogCustomized: overrides.catalogCustomized ?? true,
  };
}

function createPresets(): HighlighterPresetController {
  return {
    editingPreset: undefined,
    isEditorOpen: false,
    handleAddPreset: vi.fn<() => void>(),
    handleCloseEditor: vi.fn<() => void>(),
    handleDeletePreset: vi.fn<(preset: BorderPreset) => Promise<void>>(),
    handleMoveBefore: vi.fn<(presetId: string, beforePresetId: string | null) => Promise<void>>(),
    handleEditPreset: vi.fn<(preset: BorderPreset) => void>(),
    handleResetPreset: vi.fn<(presetId: string) => Promise<void>>(),
    handleSavePreset: vi.fn<(preset: BorderPreset) => Promise<void>>(),
    handleSetDefaultPreset: vi.fn<(presetId: string) => Promise<void>>(),
    handleTogglePresetEnabled: vi.fn<(presetId: string) => Promise<void>>(),
    handleUpdateDefaultEffectMode: vi.fn<() => Promise<void>>(),
  };
}

function createProps(): HighlighterPresetsPanelProps {
  const defaultPreset = createPreset({
    id: 'preset-default',
    origin: 'system',
    systemPresetKey: 'system-default',
    customized: false,
    name: 'System default',
    order: 0,
  });
  const customPreset = createPreset({
    id: 'preset-custom',
    name: 'Custom',
    order: 1,
    style: 'dashed',
  });

  const settings = createSettings({
    borderPresets: [defaultPreset, customPreset],
    defaultBorderPresetId: 'preset-default',
  });

  return {
    presets: createPresets(),
    settings,
  };
}

async function renderPanel(props: HighlighterPresetsPanelProps = createProps()) {
  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }

  await act(async () => {
    root?.render(<HighlighterPresetsPanel {...props} />);
  });

  return props;
}

function queryPanelControls() {
  const buttons = Array.from(container?.querySelectorAll('button') ?? []);
  const defaultRow = container?.querySelector<HTMLElement>(
    '[data-settings-collection-item="preset-default"]'
  );
  const customRow = container?.querySelector<HTMLElement>(
    '[data-settings-collection-item="preset-custom"]'
  );

  return {
    addButton: buttons.find((button) =>
      button.textContent?.includes('highlighter.section.addButton')
    ),
    defaultPresetDefaultButton: defaultRow?.querySelector<HTMLButtonElement>(
      '[data-collection-direct-action="set-default"]'
    ),
    disabledEditButton: buttons.find((button) =>
      button.getAttribute('title')?.includes('highlighter.section.systemPresetEditDisabled')
    ),
    editButton: buttons.find(
      (button) => button.getAttribute('aria-label') === 'settings.collection.actions.edit'
    ),
    makeDefaultButton: customRow?.querySelector<HTMLButtonElement>(
      '[data-collection-direct-action="set-default"]'
    ),
  };
}

async function openRowMenu(itemId: string) {
  const row = container?.querySelector<HTMLElement>(`[data-settings-collection-item="${itemId}"]`);
  const trigger = row?.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
  expect(trigger).not.toBeNull();
  expect(trigger?.getAttribute('aria-label')).toBe('settings.collection.actions.menu');
  expect(trigger?.getAttribute('aria-expanded')).toBe('false');
  expect(row?.querySelector('[role="menu"]')).toBeNull();

  await act(async () => {
    trigger?.click();
  });

  expect(trigger?.getAttribute('aria-expanded')).toBe('true');
  const menu = row?.querySelector<HTMLElement>('[role="menu"]') ?? null;
  expect(menu).not.toBeNull();
  return { row: row!, trigger: trigger!, menu: menu! };
}

async function triggerPanelInteractions() {
  const controls = queryPanelControls();

  expect(controls.defaultPresetDefaultButton?.getAttribute('aria-label')).toBe(
    'settings.collection.defaultBadge'
  );
  expect(controls.defaultPresetDefaultButton?.getAttribute('aria-pressed')).toBe('true');
  expect(controls.defaultPresetDefaultButton?.getAttribute('aria-disabled')).toBe('true');
  expect(controls.makeDefaultButton?.getAttribute('aria-label')).toBe(
    'settings.collection.actions.setDefault'
  );
  expect(controls.makeDefaultButton?.getAttribute('aria-pressed')).toBe('false');
  expect(container?.querySelector('[data-ui="settings.collection.move-up"]')).toBeNull();

  await act(async () => {
    controls.addButton?.click();
    controls.defaultPresetDefaultButton?.click();
    controls.makeDefaultButton?.click();
    controls.editButton?.click();
  });

  const { row, trigger, menu } = await openRowMenu('preset-custom');
  const moveUpItem = menu.querySelector<HTMLButtonElement>(
    '[role="menuitem"][data-ui="settings.collection.move-up"]'
  );
  expect(moveUpItem).not.toBeNull();
  expect(moveUpItem?.disabled).toBe(false);
  expect(moveUpItem?.textContent?.trim()).toBe('settings.collection.actions.moveUp');

  await act(async () => {
    moveUpItem?.click();
  });

  expect(row.querySelector('[role="menu"]')).toBeNull();
  expect(trigger.getAttribute('aria-expanded')).toBe('false');

  return controls;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

describe('HighlighterPresetsPanel', () => {
  it('renders preset rows, badges, and owner actions', async () => {
    const props = await renderPanel();
    const controls = await triggerPanelInteractions();

    expect(container?.querySelector('h2')).toBeNull();
    const toolbar = container?.querySelector('[data-ui="settings.collection.toolbar"]');
    expect(toolbar?.querySelector('input[type="search"]')).not.toBeNull();
    expect(toolbar?.textContent).toContain('highlighter.section.addButton');
    expect(container?.textContent).toContain('settings.collection.defaultBadge');
    expect(container?.textContent).toContain('settings.collection.builtInBadge');
    expect(props.presets.handleAddPreset).toHaveBeenCalledOnce();
    expect(props.presets.handleSetDefaultPreset).toHaveBeenCalledWith('preset-custom');
    expect(props.presets.handleEditPreset).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'preset-default', origin: 'system' })
    );
    expect(props.presets.handleMoveBefore).toHaveBeenCalledWith('preset-custom', 'preset-default');
    expect(controls.disabledEditButton).toBeUndefined();
  });

  it('disables the last enabled toggle and exposes reset without system delete', async () => {
    const system = createPreset({
      id: 'system-default',
      origin: 'system',
      systemPresetKey: 'system-default',
      customized: true,
      enabled: true,
    });
    const settings = createSettings({
      borderPresets: [system],
      defaultBorderPresetId: system.id,
    });
    const presets = createPresets();
    await renderPanel({ presets, settings });

    const toggle = container?.querySelector<HTMLButtonElement>(
      'button[title="highlighter.section.lastEnabledPresetDisabled"]'
    );
    expect(toggle?.disabled).toBe(true);
    expect(container?.querySelector('[data-ui="settings.collection.reset"]')).toBeNull();

    const { row, trigger, menu } = await openRowMenu('system-default');
    const reset = menu.querySelector<HTMLButtonElement>(
      '[role="menuitem"][data-ui="settings.collection.reset"]'
    );
    expect(reset).not.toBeNull();
    expect(reset?.disabled).toBe(false);
    expect(reset?.textContent?.trim()).toBe('settings.collection.actions.reset');
    expect(menu.querySelector('[data-ui="settings.collection.delete"]')).toBeNull();
    expect(menu.textContent).not.toContain('settings.collection.actions.delete');
    expect(container?.textContent).not.toContain('settings.collection.actions.delete');

    await act(async () => reset?.click());
    expect(row.querySelector('[role="menu"]')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(presets.handleResetPreset).toHaveBeenCalledWith('system-default');
  });

  it('displays linked callout and numbering indicators in preset meta', async () => {
    const linked = createPreset({
      id: 'preset-linked',
      effects: {
        blur: { amount: 8, blurType: 'gaussian' },
        focus: { opacity: 0.5, blurAmount: 0 },
        capture: { hideFrame: false },
        linkedTemplates: {
          calloutPresetId: 'system-callout-card',
          stepBadgePresetId: 'system-outline',
        },
      },
    });
    const settings = createSettings({
      borderPresets: [linked],
      defaultBorderPresetId: linked.id,
    });
    await renderPanel({ presets: createPresets(), settings });

    expect(container?.textContent).toContain(
      '· highlighter.editor.linkedCalloutTemplateLabel · highlighter.editor.linkedStepBadgeTemplateLabel'
    );
  });
});
