// @vitest-environment jsdom

import { act, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalloutSettings } from '@sniptale/runtime-contracts/highlighter/callout';
import {
  applyCalloutSettingsPatch,
  createDefaultCalloutSettings,
} from '../../../features/highlighter/frame-annotation/callout/model';
import { createSystemCalloutPresetCatalog } from '../../../features/highlighter/callout-presets/catalog';
import { useToolbarSettingsPopoverDismissal } from '../popover/toolbar-dismissal';
import { CalloutSettingsPopoverContent } from './body';

vi.mock('../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal()),
  translate: (key: string) => key,
}));

vi.mock(
  '../../../composition/surface-style-preset-resources/use-surface-style-preset-catalog',
  async (importOriginal) => ({
    ...(await importOriginal()),
    useSurfaceStylePresetCatalog: () => ({
      actions: {
        onCreate: vi.fn(),
        onDelete: vi.fn(),
        onDuplicate: vi.fn(),
        onRename: vi.fn(),
        onReorder: vi.fn(),
        onReset: vi.fn(),
        onToggleFavorite: vi.fn(),
        onUpdate: vi.fn(),
      },
      catalog: { catalogRevision: 0, unsafeForWrite: false },
      presets: [],
    }),
  })
);

let host: HTMLDivElement;
let root: Root;
let latestSettings: CalloutSettings;
const onNestedLayerChange = vi.fn();

function PopoverSheetHarness(props: { initialRect: DOMRect }) {
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const preset = createSystemCalloutPresetCatalog()[4]!;
  const [settings, setSettings] = useState<CalloutSettings>(() => {
    const base = createDefaultCalloutSettings(preset.style, undefined, preset.placement);
    return {
      ...base,
      style: {
        ...base.style,
        badge: { ...base.style.badge, enabled: false },
        title: { ...base.style.title, enabled: true },
      },
    };
  });
  latestSettings = settings;

  return (
    <div
      ref={(el) => {
        popoverRef.current = el;
        if (el) {
          el.getBoundingClientRect = () => props.initialRect;
        }
      }}
      className="sniptale-callout-settings-popover sniptale-content-popover"
    >
      <CalloutSettingsPopoverContent
        handleDelete={vi.fn()}
        handleSettingChange={(patch) =>
          setSettings((current) => applyCalloutSettingsPatch(current, patch))
        }
        headerContext="toolbar"
        localSettings={settings}
        onApplyPreset={vi.fn()}
        onClose={vi.fn()}
        onNestedLayerChange={onNestedLayerChange}
        onShowPresets={vi.fn()}
        onTogglePreset={vi.fn()}
        parentPopoverRef={popoverRef}
        pendingPresetIds={new Set()}
        presetError={null}
        presets={createSystemCalloutPresetCatalog().slice(0, 2)}
        saveSection={{
          error: null,
          isSaving: false,
          onCreate: vi.fn().mockResolvedValue(true),
          onOverwrite: vi.fn().mockResolvedValue(true),
          presets: [],
        }}
      />
    </div>
  );
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  onNestedLayerChange.mockReset();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe('CalloutSettingsPopoverContent anchored secondary sheets', () => {
  it('opens Title in an in-place inner sheet, preserves live edits on close, and closes on tab switch', async () => {
    vi.stubGlobal('innerWidth', 1280);
    vi.stubGlobal('innerHeight', 720);

    await act(async () =>
      root.render(<PopoverSheetHarness initialRect={new DOMRect(120, 80, 400, 360)} />)
    );

    const elementsTab = document.querySelector<HTMLButtonElement>(
      'button[role="tab"][aria-label="content.callout.manualElements"]'
    )!;
    await act(async () => elementsTab.click());

    const titleRow = document.querySelector<HTMLElement>(
      '[data-ui="shared.callout-inspector.title-disclosure"]'
    )!;
    expect(titleRow.dataset['mode']).toBe('sheet');
    const titleTrigger = titleRow.querySelector<HTMLButtonElement>(
      '[data-ui="shared.highlighter-preset-editor.compact-subeditor-trigger"]'
    )!;
    await act(async () => titleTrigger.click());

    const popoverEl = host.querySelector<HTMLElement>('.sniptale-callout-settings-popover')!;
    const sheet = popoverEl.querySelector<HTMLElement>(
      '[data-ui="content.callout-settings.secondary-sheet.title"]'
    )!;
    expect(sheet).not.toBeNull();
    expect(popoverEl.contains(sheet)).toBe(true);
    expect(sheet.dataset['sheetMode']).toBe('inline');
    expect(onNestedLayerChange).toHaveBeenLastCalledWith(true);

    const titleInput = sheet.querySelector<HTMLInputElement>(
      'input[placeholder="content.callout.titleTextPlaceholder"]'
    )!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
      setter?.call(titleInput, 'Sheet heading');
      titleInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(latestSettings.content.titleText).toBe('Sheet heading');

    const backButton = sheet.querySelector<HTMLButtonElement>(
      '[data-settings-action="secondary-sheet-back"]'
    )!;
    await act(async () => backButton.click());
    expect(
      document.querySelector('[data-ui="content.callout-settings.secondary-sheet.title"]')
    ).toBeNull();
    expect(latestSettings.content.titleText).toBe('Sheet heading');
    expect(onNestedLayerChange).toHaveBeenLastCalledWith(false);

    await act(async () => titleTrigger.click());
    const reopenedSheet = document.querySelector<HTMLElement>(
      '[data-ui="content.callout-settings.secondary-sheet.title"]'
    );
    expect(
      reopenedSheet?.querySelector<HTMLInputElement>(
        'input[placeholder="content.callout.titleTextPlaceholder"]'
      )?.value
    ).toBe('Sheet heading');

    const cardTab = document.querySelector<HTMLButtonElement>(
      'button[role="tab"][aria-label="content.callout.manualCard"]'
    )!;
    await act(async () => cardTab.click());
    expect(
      document.querySelector('[data-ui="content.callout-settings.secondary-sheet.title"]')
    ).toBeNull();
    expect(latestSettings.content.titleText).toBe('Sheet heading');
  });

  it('enables Badge in 1 click, falls back to inline sheet on narrow viewports, and closes on disable', async () => {
    vi.stubGlobal('innerWidth', 520);
    vi.stubGlobal('innerHeight', 720);

    await act(async () =>
      root.render(<PopoverSheetHarness initialRect={new DOMRect(60, 80, 400, 360)} />)
    );

    const elementsTab = document.querySelector<HTMLButtonElement>(
      'button[role="tab"][aria-label="content.callout.manualElements"]'
    )!;
    await act(async () => elementsTab.click());

    const badgeRow = document.querySelector<HTMLElement>(
      '[data-ui="shared.callout-inspector.badge-disclosure"]'
    )!;
    const badgeTrigger = badgeRow.querySelector<HTMLButtonElement>(
      '[data-ui="shared.highlighter-preset-editor.compact-subeditor-trigger"]'
    )!;
    expect(badgeTrigger.disabled).toBe(true);

    const badgeSwitch = badgeRow.querySelector<HTMLButtonElement>('[role="switch"]')!;
    await act(async () => badgeSwitch.click());
    expect(latestSettings.style.badge.enabled).toBe(true);
    expect(badgeTrigger.disabled).toBe(false);

    await act(async () => badgeTrigger.click());
    const sheet = document.querySelector<HTMLElement>(
      '[data-ui="content.callout-settings.secondary-sheet.badge"]'
    )!;
    expect(sheet).not.toBeNull();
    expect(sheet.dataset['sheetMode']).toBe('inline');

    await act(async () => badgeSwitch.click());
    expect(latestSettings.style.badge.enabled).toBe(false);
    expect(
      document.querySelector('[data-ui="content.callout-settings.secondary-sheet.badge"]')
    ).toBeNull();
  });

  it('closes only sheet on LIFO Escape, marks parent inert, keeps live edits, restores focus', async () => {
    vi.stubGlobal('innerWidth', 1280);
    vi.stubGlobal('innerHeight', 720);

    const onParentClose = vi.fn();

    function DismissalHarness() {
      const popoverRef = useRef<HTMLDivElement | null>(null);
      const anchorRef = useRef<HTMLButtonElement | null>(null);
      const preset = createSystemCalloutPresetCatalog()[4]!;
      const [nestedLayerOpen, setNestedLayerOpen] = useState(false);
      const [settings, setSettings] = useState<CalloutSettings>(() => {
        const base = createDefaultCalloutSettings(preset.style, undefined, preset.placement);
        return {
          ...base,
          style: {
            ...base.style,
            badge: { ...base.style.badge, enabled: true },
            title: { ...base.style.title, enabled: true },
          },
        };
      });
      latestSettings = settings;

      useToolbarSettingsPopoverDismissal({
        anchorEl: anchorRef.current,
        enabled: !nestedLayerOpen,
        onClose: onParentClose,
        popoverRef,
      });

      return (
        <>
          <button ref={anchorRef} data-testid="toolbar-anchor" type="button">
            Callout
          </button>
          <div
            ref={(el) => {
              popoverRef.current = el;
              if (el) {
                el.getBoundingClientRect = () => new DOMRect(120, 80, 400, 400);
              }
            }}
            className="sniptale-callout-settings-popover sniptale-content-popover"
          >
            <div className="sniptale-content-popover-body">
              <CalloutSettingsPopoverContent
                handleDelete={vi.fn()}
                handleSettingChange={(patch) =>
                  setSettings((current) => applyCalloutSettingsPatch(current, patch))
                }
                headerContext="toolbar"
                localSettings={settings}
                onApplyPreset={vi.fn()}
                onClose={onParentClose}
                onNestedLayerChange={(open) => {
                  setNestedLayerOpen(open);
                  onNestedLayerChange(open);
                }}
                onShowPresets={vi.fn()}
                onTogglePreset={vi.fn()}
                parentPopoverRef={popoverRef}
                pendingPresetIds={new Set()}
                presetError={null}
                presets={createSystemCalloutPresetCatalog().slice(0, 2)}
                saveSection={{
                  error: null,
                  isSaving: false,
                  onCreate: vi.fn().mockResolvedValue(true),
                  onOverwrite: vi.fn().mockResolvedValue(true),
                  presets: [],
                }}
              />
            </div>
          </div>
        </>
      );
    }

    await act(async () => root.render(<DismissalHarness />));

    const elementsTab = document.querySelector<HTMLButtonElement>(
      'button[role="tab"][aria-label="content.callout.manualElements"]'
    )!;
    await act(async () => elementsTab.click());

    const popoverEl = host.querySelector<HTMLElement>('.sniptale-callout-settings-popover')!;
    const parentScrollBody = popoverEl.querySelector<HTMLElement>('.sniptale-popover-scroll-body')!;
    const triggerSelector =
      '[data-ui="shared.highlighter-preset-editor.compact-subeditor-trigger"]';
    const titleTrigger = popoverEl.querySelector<HTMLButtonElement>(
      `[data-ui="shared.callout-inspector.title-disclosure"] ${triggerSelector}`
    )!;
    const badgeTrigger = popoverEl.querySelector<HTMLButtonElement>(
      `[data-ui="shared.callout-inspector.badge-disclosure"] ${triggerSelector}`
    )!;

    // 1. Open Title sheet -> obscured parent content is inert, focus enters sheet.
    await act(async () => titleTrigger.click());
    const titleSheet = popoverEl.querySelector<HTMLElement>(
      '[data-ui="content.callout-settings.secondary-sheet.title"]'
    )!;
    expect(titleSheet).not.toBeNull();
    expect(parentScrollBody.hasAttribute('inert')).toBe(true);
    expect(titleSheet.contains(document.activeElement)).toBe(true);

    // Edit title live without closing sheet or parent.
    const titleInput = titleSheet.querySelector<HTMLInputElement>(
      'input[placeholder="content.callout.titleTextPlaceholder"]'
    )!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
      setter?.call(titleInput, 'Live title');
      titleInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(latestSettings.content.titleText).toBe('Live title');
    expect(onParentClose).not.toHaveBeenCalled();

    // Escape closes ONLY Title sheet, releases inert, restores focus to Title trigger, keeps parent open.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(
      popoverEl.querySelector('[data-ui="content.callout-settings.secondary-sheet.title"]')
    ).toBeNull();
    expect(parentScrollBody.hasAttribute('inert')).toBe(false);
    expect(document.activeElement).toBe(titleTrigger);
    expect(latestSettings.content.titleText).toBe('Live title');
    expect(onParentClose).not.toHaveBeenCalled();

    // 2. Open Badge sheet -> edit badge text live -> Back closes ONLY sheet and restores Badge trigger.
    await act(async () => badgeTrigger.click());
    const badgeSheet = popoverEl.querySelector<HTMLElement>(
      '[data-ui="content.callout-settings.secondary-sheet.badge"]'
    )!;
    expect(badgeSheet).not.toBeNull();
    expect(parentScrollBody.hasAttribute('inert')).toBe(true);
    expect(badgeSheet.contains(document.activeElement)).toBe(true);

    const badgeInput = badgeSheet.querySelector<HTMLInputElement>(
      'input[placeholder="content.callout.badgeTextPlaceholder"]'
    )!;
    await act(async () => {
      setter?.call(badgeInput, 'NEW');
      badgeInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(latestSettings.style.badge.text).toBe('NEW');
    expect(onParentClose).not.toHaveBeenCalled();

    const badgeBack = badgeSheet.querySelector<HTMLButtonElement>(
      '[data-settings-action="secondary-sheet-back"]'
    )!;
    await act(async () => badgeBack.click());
    expect(
      popoverEl.querySelector('[data-ui="content.callout-settings.secondary-sheet.badge"]')
    ).toBeNull();
    expect(parentScrollBody.hasAttribute('inert')).toBe(false);
    expect(document.activeElement).toBe(badgeTrigger);
    expect(latestSettings.style.badge.text).toBe('NEW');
    expect(onParentClose).not.toHaveBeenCalled();

    // 3. Second Escape (with no sheet open) now closes the parent popover.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onParentClose).toHaveBeenCalledOnce();
  });
});
