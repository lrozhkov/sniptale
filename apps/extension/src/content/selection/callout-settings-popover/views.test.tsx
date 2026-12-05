// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi, beforeAll } from 'vitest';
import {
  loadContentCatalogFixture,
  prepareContentTranslations,
} from '../../test-support/translations.test-support';

vi.mock('../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadContentCatalogFixture>[0]) =>
    loadContentCatalogFixture(locale),
}));

beforeAll(() => prepareContentTranslations('ru'));
import {
  CalloutPositionSection,
  CalloutPresetSection,
} from '../../../composition/frame-annotation-controls/callout/views';
import { CalloutManualSettings } from '../../../ui/highlighter-preset-editor/callout/inspector';
import { parseCalloutConnectorMarker } from '../../../ui/highlighter-preset-editor/callout/inspector-effects';
import {
  CalloutSettingsPopoverContent,
  createCalloutAnchorPlacement,
} from '../../../composition/frame-annotation-controls/callout/body';
import { createDefaultCalloutSettings } from '../../../features/highlighter/frame-annotation/callout/model';
import { createSystemCalloutPresetCatalog } from '../../../features/highlighter/callout-presets/catalog';

const settings = createDefaultCalloutSettings(undefined, 'system-callout-bubble');

describe('callout settings views', () => {
  it('narrows connector markers at the DOM boundary', () => {
    expect(parseCalloutConnectorMarker('diamond')).toBe('diamond');
    expect(parseCalloutConnectorMarker('unexpected-marker')).toBeNull();
  });

  it('maps each compact anchor choice to its outward side', () => {
    expect(createCalloutAnchorPlacement('top-left')).toEqual({ anchor: 'top-left', side: 'top' });
    expect(createCalloutAnchorPlacement('middle-right')).toEqual({
      anchor: 'middle-right',
      side: 'right',
    });
    expect(createCalloutAnchorPlacement('bottom-center')).toEqual({
      anchor: 'bottom-center',
      side: 'bottom',
    });
  });

  it('omits per-row copy/hide actions and offers a footer to customize the active template', () => {
    const presets = createSystemCalloutPresetCatalog().slice(0, 2);
    const markup = renderToStaticMarkup(
      <CalloutSettingsPopoverContent
        handleDelete={vi.fn()}
        handleSettingChange={vi.fn()}
        headerContext="element"
        localSettings={createDefaultCalloutSettings(undefined, presets[0]!.id)}
        onApplyPreset={vi.fn()}
        onClose={vi.fn()}
        onForkPreset={vi.fn()}
        onShowPresets={vi.fn()}
        onTogglePreset={vi.fn()}
        pendingPresetIds={new Set()}
        presetError={null}
        presets={presets}
        saveSection={{
          error: null,
          isSaving: false,
          onCreate: vi.fn().mockResolvedValue(true),
          onOverwrite: vi.fn().mockResolvedValue(true),
          presets,
        }}
      />
    );

    expect(markup).not.toContain('data-template-fork-source=');
    expect(markup).not.toContain('Создать копию');
    expect(markup).not.toContain('Скрыть из списка');
    expect(markup).not.toContain('sniptale-callout-preset-actions');
    expect(markup).toContain('data-ui="content.template-fork.customize-footer"');
    expect(markup).toContain('data-settings-action="customize-current"');
  });

  it('renders the two editing modes without preset persistence controls', () => {
    const markup = renderToStaticMarkup(
      <CalloutSettingsPopoverContent
        handleDelete={vi.fn()}
        headerContext="element"
        headerDrag={{
          isDragging: false,
          onPointerDown: vi.fn(),
          onPointerMove: vi.fn(),
          onPointerUp: vi.fn(),
          position: { left: 0, top: 0 },
        }}
        handleSettingChange={vi.fn()}
        localSettings={settings}
        onApplyPreset={vi.fn()}
        onForkPreset={vi.fn()}
        onShowPresets={vi.fn()}
        onTogglePreset={vi.fn()}
        pendingPresetIds={new Set()}
        presets={[]}
        presetError={null}
        saveSection={{
          error: null,
          isSaving: false,
          onCreate: vi.fn().mockResolvedValue(true),
          onOverwrite: vi.fn().mockResolvedValue(true),
          presets: [],
        }}
        onClose={vi.fn()}
      />
    );

    expect(markup).toContain('Комментарии');
    expect(markup).not.toContain('Создать копию');
    expect(markup).toContain('sniptale-settings-popover-destructive-action');
    expect(markup).toContain('sniptale-settings-popover-close');
    expect(markup).not.toContain('data-callout-settings-mode-switch');
    expect(markup).not.toContain('Сохранить как шаблон');
    expect(markup).not.toContain('Название шаблона');
    expect(markup).not.toContain('data-callout-anchor=');
  });

  it('opens directly in manual mode for a customized callout', () => {
    const markup = renderToStaticMarkup(
      <CalloutSettingsPopoverContent
        handleDelete={vi.fn()}
        headerContext="element"
        handleSettingChange={vi.fn()}
        localSettings={createDefaultCalloutSettings()}
        onApplyPreset={vi.fn()}
        onForkPreset={vi.fn()}
        onShowPresets={vi.fn()}
        onTogglePreset={vi.fn()}
        pendingPresetIds={new Set()}
        presets={createSystemCalloutPresetCatalog()}
        presetError={null}
        saveSection={{
          error: null,
          isSaving: false,
          onCreate: vi.fn().mockResolvedValue(true),
          onOverwrite: vi.fn().mockResolvedValue(true),
          presets: [],
        }}
        onClose={vi.fn()}
      />
    );

    expect(markup).toContain('aria-label="Параметры комментария"');
    expect(markup).toContain('Назад к шаблонам');
    expect(markup).toContain('Изменён');
    expect(markup).toContain('data-ui="shared.settings-popover.status-badge"');
    expect(markup).toContain('data-ui="content.callout-settings.manual-section"');
    expect(markup).toContain('data-ui="shared.callout-style-inspector"');
    expect(markup).toContain('data-ui="content.template-fork.footer"');
    expect(markup).toContain('>Карточка</span>');
    expect(markup).toContain('>Текст</span>');
    expect(markup).not.toContain('sniptale-callout-preset-list');
  });

  it('uses compact inspector tabs and exposes text typography controls on the text tab', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    act(() => root.render(<CalloutManualSettings onChange={vi.fn()} settings={settings} />));

    const tabs = [...host.querySelectorAll<HTMLButtonElement>('nav button[role="tab"]')];
    expect(tabs.map((tab) => tab.getAttribute('aria-label'))).toEqual([
      'Карточка',
      'Текст',
      'Элементы',
      'Указатель',
      'Стили',
    ]);
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('true');
    expect(host.querySelector('[data-ui="shared.ui.surface-style-selector"]')).not.toBeNull();
    expect(host.querySelector('[data-ui="shared.ui.color-selector"]')).not.toBeNull();

    act(() => tabs[1]?.click());
    expect(tabs[1]?.getAttribute('aria-selected')).toBe('true');
    expect(host.querySelector('[data-field-label="Цвет текста"]')).not.toBeNull();
    expect(host.querySelector('[data-ui="shared.ui.color-selector"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="Курсив"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="Подчёркнутый"]')).not.toBeNull();

    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  it('renders the square position grid inside the connector manual tab', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    act(() =>
      root.render(
        <CalloutManualSettings
          onChange={vi.fn()}
          positionSection={<CalloutPositionSection embedded anchor="top-left" onChange={vi.fn()} />}
          settings={settings}
        />
      )
    );
    expect(host.querySelector('[data-position-layout="square"]')).toBeNull();
    act(() =>
      host.querySelector<HTMLButtonElement>('button[role="tab"][aria-label="Указатель"]')?.click()
    );

    const grid = host.querySelector<HTMLElement>('[data-position-layout="square"]');
    expect(grid).not.toBeNull();
    expect(host.querySelectorAll('[data-callout-anchor]')).toHaveLength(8);
    expect(grid?.style.gridTemplateColumns).toBe('repeat(3, 28px)');

    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  it('opens preset save settings from the footer bar instead of a manual inspector tab', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const presets = createSystemCalloutPresetCatalog();

    act(() =>
      root.render(
        <CalloutSettingsPopoverContent
          handleDelete={vi.fn()}
          handleSettingChange={vi.fn()}
          headerContext="element"
          localSettings={createDefaultCalloutSettings()}
          onApplyPreset={vi.fn()}
          onClose={vi.fn()}
          onForkPreset={vi.fn()}
          onShowPresets={vi.fn()}
          onTogglePreset={vi.fn()}
          pendingPresetIds={new Set()}
          presetError={null}
          presets={presets}
          saveSection={{
            error: null,
            isSaving: false,
            onCreate: vi.fn().mockResolvedValue(true),
            onOverwrite: vi.fn().mockResolvedValue(true),
            presets,
          }}
        />
      )
    );

    const navigation = host.querySelector('nav');
    expect(navigation?.querySelectorAll('button[role="tab"]')).toHaveLength(5);
    expect(navigation?.querySelector('button[aria-label="Сохранение"]')).toBeNull();

    const saveToggle = host.querySelector<HTMLButtonElement>(
      '[data-settings-action="toggle-save-panel"]'
    );
    expect(saveToggle).not.toBeNull();
    act(() => saveToggle?.click());

    expect(host.querySelector('input[aria-label="Название шаблона"]')).not.toBeNull();
    expect(host.textContent).toContain('Новый шаблон');
    expect(host.textContent).toContain('Перезаписать шаблон');

    act(() => saveToggle?.click());
    expect(host.querySelector('input[aria-label="Название шаблона"]')).toBeNull();
    expect(host.querySelector('nav')?.querySelectorAll('button[role="tab"]')).toHaveLength(5);

    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  it('renders compact preset previews without per-row copy or hide actions', () => {
    const markup = renderToStaticMarkup(
      <CalloutPresetSection
        activePresetId="system-callout-bubble"
        error={null}
        onApplyPreset={vi.fn()}
        onForkPreset={vi.fn()}
        onTogglePreset={vi.fn()}
        pendingPresetIds={new Set()}
        presets={createSystemCalloutPresetCatalog()}
      />
    );

    expect(markup).toContain('relative flex flex-shrink-0');
    expect(markup).toContain('h-7 w-[52px]');
    expect(markup).toContain('sniptale-callout-preset-list');
    expect(markup).toContain('sniptale-glass-preset-item--active');
    expect(markup).not.toContain('Создать копию');
    expect(markup).not.toContain('Скрыть из списка');
    expect(markup).not.toContain('data-template-fork-source=');
  });
});

describe('callout settings shared interactions', () => {
  it('dispatches apply and reset actions from shared preset rows without copy or hide buttons', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const presets = createSystemCalloutPresetCatalog()
      .slice(0, 2)
      .map((preset, index) => ({
        ...preset,
        customized: index === 0,
        enabled: index === 1 ? false : true,
      }));
    const onApplyPreset = vi.fn();
    const onForkPreset = vi.fn();
    const onResetPreset = vi.fn();
    const onTogglePreset = vi.fn();

    act(() =>
      root.render(
        <CalloutPresetSection
          activePresetId={presets[0]!.id}
          error="catalog failed"
          onApplyPreset={onApplyPreset}
          onForkPreset={onForkPreset}
          onResetPreset={onResetPreset}
          onTogglePreset={onTogglePreset}
          pendingPresetIds={new Set()}
          presets={presets}
        />
      )
    );
    const rows = [...host.querySelectorAll<HTMLElement>('.sniptale-callout-preset-row')];
    expect(rows).toHaveLength(2);
    expect(rows[0]?.querySelectorAll('.sniptale-callout-preset-action')).toHaveLength(1);
    expect(rows[1]?.querySelectorAll('.sniptale-callout-preset-action')).toHaveLength(0);
    expect(host.querySelector('[data-template-fork-source]')).toBeNull();
    expect(host.querySelector('button[title="Создать копию"]')).toBeNull();
    expect(host.querySelector('button[title="Скрыть из списка"]')).toBeNull();
    const disabledItem = rows[1]?.querySelector<HTMLButtonElement>('.sniptale-glass-preset-item');
    expect(disabledItem?.disabled).toBe(true);

    act(() => {
      rows[0]?.querySelector<HTMLButtonElement>('.sniptale-glass-preset-item')?.click();
      rows[0]?.querySelector<HTMLButtonElement>('.sniptale-callout-preset-action')?.click();
      disabledItem?.click();
    });

    expect(onApplyPreset).toHaveBeenCalledTimes(1);
    expect(onApplyPreset).toHaveBeenCalledWith(presets[0]);
    expect(onResetPreset).toHaveBeenCalledTimes(1);
    expect(onResetPreset).toHaveBeenCalledWith(presets[0]);
    expect(onForkPreset).not.toHaveBeenCalled();
    expect(onTogglePreset).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('catalog failed');
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  it('switches between shared preset and manual modes and commits position changes', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const presets = createSystemCalloutPresetCatalog().slice(0, 2);
    const onApplyPreset = vi.fn();
    const onClose = vi.fn();
    const onForkPreset = vi.fn();
    const handleSettingChange = vi.fn();
    act(() =>
      root.render(
        <CalloutSettingsPopoverContent
          handleDelete={vi.fn()}
          handleSettingChange={handleSettingChange}
          headerContext="element"
          localSettings={createDefaultCalloutSettings(undefined, presets[0]!.id)}
          onApplyPreset={onApplyPreset}
          onClose={onClose}
          onForkPreset={onForkPreset}
          onShowPresets={vi.fn()}
          onTogglePreset={vi.fn()}
          pendingPresetIds={new Set()}
          presetError={null}
          presets={presets}
          saveSection={{
            error: null,
            isSaving: false,
            onCreate: vi.fn().mockResolvedValue(true),
            onOverwrite: vi.fn().mockResolvedValue(true),
            presets,
          }}
        />
      )
    );
    const rows = [...host.querySelectorAll<HTMLElement>('.sniptale-callout-preset-row')];
    expect(host.querySelector('button[title="Создать копию"]')).toBeNull();
    expect(host.querySelector('button[title="Скрыть из списка"]')).toBeNull();
    act(() => {
      rows[0]?.querySelector<HTMLButtonElement>('.sniptale-glass-preset-item')?.click();
      rows[1]?.querySelector<HTMLButtonElement>('.sniptale-glass-preset-item')?.click();
    });

    const customizeButton = host.querySelector<HTMLButtonElement>(
      'button[data-settings-action="customize-current"]'
    );
    expect(customizeButton).not.toBeNull();
    act(() => customizeButton?.click());
    expect(
      host.querySelector('[data-ui="content.callout-settings.manual-section"]')
    ).not.toBeNull();

    const connectorTab = host.querySelector<HTMLButtonElement>(
      'button[role="tab"][aria-label="Указатель"]'
    );
    expect(connectorTab).not.toBeNull();
    act(() => connectorTab?.click());

    const anchorButtons = [...host.querySelectorAll<HTMLButtonElement>('[data-callout-anchor]')];
    expect(anchorButtons).toHaveLength(8);
    const lastAnchor = anchorButtons.at(-1);
    expect(lastAnchor?.getAttribute('data-callout-anchor')).toBe('bottom-right');
    act(() => lastAnchor?.click());

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onApplyPreset).toHaveBeenCalledWith(presets[1]);
    expect(onForkPreset).toHaveBeenCalledWith(presets[0]);
    expect(handleSettingChange).toHaveBeenCalledWith({
      placement: createCalloutAnchorPlacement('bottom-right'),
    });
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });
});
