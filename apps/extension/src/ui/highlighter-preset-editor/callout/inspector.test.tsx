// @vitest-environment jsdom

import { InspectorLayout } from '../../compact-inspector-controls/layout';
import { CommandPressScope } from '@sniptale/ui/control-language/press';
import { hideAllToasts } from '@sniptale/ui/product-feedback/toast-service';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type {
  CalloutSettings,
  CalloutSettingsPatch,
} from '@sniptale/runtime-contracts/highlighter/callout';
import { createSystemCalloutPresetCatalog } from '../../../features/highlighter/callout-presets/catalog';
import { CalloutManualSettings } from './inspector';
import { CalloutConnectorSettings } from './inspector-effects';
import {
  CalloutBadgeSettings,
  CalloutTitleSettings,
  CalloutTextSettings,
  CalloutFontFieldContext,
} from './inspector-typography';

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

vi.mock('../../color-selector', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../color-selector')>()),
  CompactColorSelector: (props: {
    disabled?: boolean;
    label: string;
    onChange: (value: string) => void;
  }) => (
    <button
      disabled={props.disabled}
      data-color-field={props.label}
      onClick={() => props.onChange('#123456')}
    >
      {props.label}
    </button>
  ),
}));

let container: HTMLDivElement;
let root: Root;
let latestSettings: CalloutSettings;

function applyPatch(settings: CalloutSettings, patch: CalloutSettingsPatch): CalloutSettings {
  return {
    ...settings,
    content: { ...settings.content, ...patch.content },
    placement: {
      ...settings.placement,
      ...patch.placement,
      connectorAttachments:
        patch.placement?.connectorAttachments ?? settings.placement.connectorAttachments,
    },
    style: {
      accentEdge: { ...settings.style.accentEdge, ...patch.style?.accentEdge },
      badge: { ...settings.style.badge, ...patch.style?.badge },
      colorBindings: { ...settings.style.colorBindings, ...patch.style?.colorBindings },
      connector: {
        ...settings.style.connector,
        ...patch.style?.connector,
        cornerStyle: {
          ...settings.style.connector.cornerStyle,
          ...patch.style?.connector?.cornerStyle,
        },
        curve: { ...settings.style.connector.curve, ...patch.style?.connector?.curve },
        spacing: { ...settings.style.connector.spacing, ...patch.style?.connector?.spacing },
      },
      customCss: patch.style?.customCss ?? settings.style.customCss,
      surface: { ...settings.style.surface, ...patch.style?.surface },
      title: { ...settings.style.title, ...patch.style?.title },
      typography: { ...settings.style.typography, ...patch.style?.typography },
    },
  };
}

function Harness() {
  const preset = createSystemCalloutPresetCatalog()[4]!;
  const [settings, setSettings] = useState<CalloutSettings>({
    content: { bodyHtml: '', titleText: '' },
    enabled: true,
    placement: preset.placement,
    style: {
      ...preset.style,
      accentEdge: { ...preset.style.accentEdge, enabled: false },
      badge: { ...preset.style.badge, enabled: false },
    },
  });
  latestSettings = settings;
  return (
    <CalloutManualSettings
      frameColors={{ borderColor: '#abcdef', fillColor: '#fedcba' }}
      settings={settings}
      onChange={(patch) => setSettings((current) => applyPatch(current, patch))}
    />
  );
}

async function openSection(label: string) {
  await act(async () =>
    document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)?.click()
  );
}

async function clickAll(selector: string) {
  for (const element of document.querySelectorAll<HTMLButtonElement>(selector)) {
    await act(async () => element.click());
  }
}

async function clickText(text: string) {
  const button = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (candidate) => candidate.textContent === text
  );
  if (!button) throw new Error(`Button not found: ${text}`);
  await act(async () => button.click());
}

async function changeAllNumbers() {
  for (const input of document.querySelectorAll<HTMLInputElement>(
    '[data-ui="shared.ui.compact-inspector.numeric-value-field"] input'
  )) {
    await act(async () => {
      input.value = String(Number(input.value || 0) + 1);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }
}

async function enterNumber(label: string, value: number) {
  const input = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (!input) throw new Error(`Numeric input not found: ${label}`);
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  await act(async () => {
    input.focus();
    setter?.call(input, String(value));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.blur();
  });
}

async function selectOption(label: string, optionLabel: string) {
  const group = document.querySelector(`[role="group"][aria-label="${label}"]`);
  if (group) {
    const option = [...group.querySelectorAll<HTMLButtonElement>('button')].find(
      (element) => element.textContent === optionLabel
    );
    if (!option) throw new Error(`Choice not found: ${optionLabel}`);
    await act(async () => option.click());
    return;
  }
  await act(async () =>
    document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)?.click()
  );
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (element) => element.textContent === optionLabel
  );
  await act(async () => option?.click());
}

async function enterCss(value: string) {
  const textarea = document.querySelector<HTMLTextAreaElement>(
    'textarea[aria-describedby="sniptale-callout-custom-css-help"]'
  );
  if (!textarea) throw new Error('Callout CSS editor not found');
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
  await act(async () => {
    setter?.call(textarea, value);
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root.render(<Harness />));
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
    hideAllToasts();
  });
  expect(document.querySelectorAll('[data-ui="shared.toast.host"]')).toHaveLength(0);
  container.remove();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it('offers the injected font picker for extension callouts only and presents plain sample text', async () => {
  const settings = structuredClone(latestSettings);
  settings.content = { bodyHtml: '<b>Текст</b> &amp; Aa', titleText: 'Заголовок' };
  settings.style.title.enabled = true;
  settings.style.title.fontWeight = 'bold';
  settings.style.title.fontStyle = 'italic';
  const onChange = vi.fn();
  const controls = (
    <>
      <CalloutTextSettings settings={settings} onChange={onChange} />
      <CalloutTitleSettings settings={settings} onChange={onChange} />
    </>
  );
  await act(async () => root.render(controls));
  expect(container.querySelector('[data-ui="font-toggle"]')).toBeNull();
  expect(container.querySelectorAll('[aria-label="content.callout.fontFamilyLabel"]')).toHaveLength(
    2
  );
  await act(async () =>
    root.render(
      <CalloutFontFieldContext.Provider
        value={(props) => (
          <button
            data-ui="font-toggle"
            onClick={() =>
              props.onChange('face-literata', { minWeight: 200, maxWeight: 500, italic: false })
            }
          >
            {props.text}
          </button>
        )}
      >
        {controls}
      </CalloutFontFieldContext.Provider>
    )
  );
  const fields = [...container.querySelectorAll<HTMLButtonElement>('[data-ui="font-toggle"]')];
  expect(fields.map((field) => field.textContent)).toEqual(['Текст & Aa', 'Заголовок']);
  for (const field of fields) await act(async () => field.click());
  expect(onChange).toHaveBeenNthCalledWith(1, {
    style: { typography: { fontFamily: 'face-literata' } },
  });
  expect(onChange).toHaveBeenNthCalledWith(2, {
    style: { title: { fontFamily: 'face-literata', fontStyle: 'normal', fontWeight: 'normal' } },
  });
});

it.each([true, false])(
  'keeps the active callout font name beside quick controls, inspector %s',
  async (inspector) => {
    const settings = structuredClone(latestSettings);
    settings.style.typography.fontFamily = 'face-literata';
    const onChange = vi.fn();
    const controls = <CalloutTextSettings settings={settings} onChange={onChange} />;
    await act(async () =>
      root.render(
        <CalloutFontFieldContext.Provider
          value={(props) => (
            <div data-callout={props.callout}>
              {typeof props.children === 'function' ? props.children('Literata') : props.children}
            </div>
          )}
        >
          {inspector ? <InspectorLayout>{controls}</InspectorLayout> : controls}
        </CalloutFontFieldContext.Provider>
      )
    );
    expect(
      container.querySelector('[data-parameter-label-accessory] [title="Literata"]')?.textContent
    ).toBe('Literata');
    const quick = container.querySelector(
      '[data-callout="true"] [aria-label="content.callout.fontFamilyLabel · Literata"]'
    )!;
    expect(quick.querySelector('button[aria-pressed="true"]')).toBeNull();
    await act(async () => quick.querySelector<HTMLButtonElement>('button')!.click());
    expect(onChange).toHaveBeenCalledExactlyOnceWith({
      style: { typography: { fontFamily: 'sans' } },
    });
  }
);

it('edits every consolidated callout inspector tab and connector mode', async () => {
  await openSection('content.callout.manualText');
  expect(
    document.querySelector('[data-color-field="content.callout.textColorLabel"]')
  ).not.toBeNull();
  expect(document.querySelector('[data-ui="shared.callout-emphasis"]')).not.toBeNull();
  expect(document.querySelector('[data-ui="shared.callout-alignment"]')).not.toBeNull();
  await selectOption('content.callout.fontFamilyLabel', 'content.callout.font.cursive');
  expect(latestSettings.style.typography.fontFamily).toBe('cursive');
  await clickAll('[data-color-field]');
  await clickAll('button[aria-label="content.callout.boldTitle"]');
  await clickAll('button[aria-label="content.callout.italicTitle"]');
  await clickAll('button[aria-label="content.callout.underlineTitle"]');
  await clickAll('button[aria-label="content.callout.alignCenter"]');
  await clickAll('button[aria-label="content.callout.alignRight"]');
  await clickAll('button[aria-label="content.callout.alignJustify"]');
  expect(latestSettings.style.typography.textAlign).toBe('justify');
  await changeAllNumbers();

  await openSection('content.callout.manualElements');
  const titleDisclosure = document.querySelector<HTMLDetailsElement>(
    '[data-ui="shared.callout-inspector.title-disclosure"]'
  )!;
  const dividerDisclosure = document.querySelector<HTMLDetailsElement>(
    '[data-ui="shared.callout-inspector.divider-disclosure"]'
  )!;
  expect(titleDisclosure).not.toBeNull();
  expect(dividerDisclosure).not.toBeNull();
  await clickAll('[data-ui="shared.callout-inspector.divider-disclosure"] [data-color-field]');
  await selectOption('content.callout.lineStyleLabel', 'content.callout.lineStyle.dotted');
  await enterNumber('content.callout.dividerWidthLabel', 3);
  expect(latestSettings.style.title).toMatchObject({
    dividerColor: '#123456',
    dividerStyle: 'dotted',
    dividerWidth: 3,
  });

  const titleInput = document.querySelector<HTMLInputElement>(
    'input[placeholder="content.callout.titleTextPlaceholder"]'
  );
  expect(titleInput?.type).toBe('text');
  expect(titleInput?.className).toContain('cursor-text');
  const titleValueSetter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value'
  )?.set;
  await act(async () => {
    if (!titleInput) return;
    titleValueSetter?.call(titleInput, 'Saved heading');
    titleInput.dispatchEvent(new Event('input', { bubbles: true }));
    titleInput.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await clickAll('[data-color-field="content.callout.titleTextColorLabel"]');
  expect(latestSettings.style.title).toMatchObject({
    textColor: '#123456',
  });
  expect(
    document.querySelector('button[aria-label="content.callout.titleBackgroundLabel"]')
  ).not.toBeNull();
  await selectOption('content.callout.titleFillModeLabel', 'content.callout.titleFillMode.unified');
  expect(latestSettings.style.title.fillMode).toBe('unified');
  expect(
    document.querySelector('button[aria-label="content.callout.titleBackgroundLabel"]')
  ).toBeNull();
  expect(latestSettings.content.titleText).toBe('Saved heading');
  await clickAll('[data-ui="shared.callout-inspector.title-disclosure"] [role="switch"]');
  expect(latestSettings.style.title.enabled).toBe(false);
  expect(
    document.querySelector('[data-ui="shared.callout-inspector.divider-disclosure"]')
  ).toBeNull();

  await clickAll('[data-ui="shared.callout-inspector.badge-disclosure"] [role="switch"]');
  expect(latestSettings.style.badge).toMatchObject({ enabled: true, placement: 'body-start' });
  expect(
    document.querySelectorAll(
      '[role="option"][data-value="title-start"], [role="option"][data-value="title-end"]'
    )
  ).toHaveLength(0);
  await clickAll('[data-ui="shared.callout-inspector.badge-disclosure"] [role="switch"]');

  await openSection('content.callout.manualCard');
  await clickAll('[data-color-field]');
  await changeAllNumbers();

  await openSection('content.callout.manualConnector');
  await clickAll('[data-color-field]');
  await changeAllNumbers();
  await selectOption('content.callout.routingLabel', 'content.callout.routing.polyline');
  expect(latestSettings.style.connector.routing).toBe('polyline');
  await selectOption('content.callout.routingLabel', 'content.callout.routing.elbow');
  expect(latestSettings.style.connector.routing).toBe('elbow');
  await clickAll('button[aria-label="content.callout.blockMarker"]');
  await clickAll('[role="option"]');
  await clickAll('button[aria-label="content.callout.frameMarker"]');
  await clickAll('[role="option"]');
  const wedge = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent === 'content.callout.connector.wedge'
  );
  await act(async () => wedge?.click());
  await changeAllNumbers();
  const line = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent === 'content.callout.connector.line'
  );
  await act(async () => line?.click());
  const none = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent === 'content.callout.connector.none'
  );
  await act(async () => none?.click());

  await openSection('content.callout.manualCss');
  await enterCss('[title]\ntext-transform: uppercase;');
  expect(latestSettings.style.customCss).toBe('[title]\ntext-transform: uppercase;');
  await enterCss('[card]\nposition: fixed;');
  expect(latestSettings.style.customCss).toBe('[title]\ntext-transform: uppercase;');
  expect(document.querySelector('textarea')?.getAttribute('aria-invalid')).toBe('true');

  expect(latestSettings.style.surface.fillPaint).toEqual({ kind: 'solid', color: '#fff7edfa' });
  expect(latestSettings.style.connector.kind).toBe('none');
});

it('uses precise font steppers and preserves larger accepted sizes', async () => {
  await openSection('content.callout.manualText');
  const bodySize = document.querySelector<HTMLInputElement>(
    'input[aria-label="content.callout.fontSizeLabelPrefix"]'
  );
  expect(bodySize?.closest('[data-stepper-placement="sides"]')).toBeTruthy();
  expect(document.querySelector('input[type="range"]')).toBeNull();
  await enterNumber('content.callout.fontSizeLabelPrefix', 60);

  await openSection('content.callout.manualElements');
  const titleSize = document.querySelector<HTMLInputElement>(
    'input[aria-label="content.callout.titleFontSizeLabel"]'
  );

  expect(titleSize?.closest('[data-stepper-placement="sides"]')).toBeTruthy();
  expect(document.querySelector('input[type="range"]')).toBeNull();

  await enterNumber('content.callout.titleFontSizeLabel', 120);

  expect(latestSettings.style.typography.fontSize).toBe(60);
  expect(latestSettings.style.title.fontSize).toBe(120);
});

it('offers a compact color-or-surface selector on the card tab', async () => {
  await openSection('content.callout.manualCard');
  const backgroundPicker = document.querySelector<HTMLButtonElement>(
    '[data-ui="shared.ui.surface-style-selector.trigger"]'
  );
  expect(backgroundPicker?.disabled).toBe(false);
  await act(async () => backgroundPicker?.click());
  expect(
    document.querySelector('[aria-label="content.callout.surfaceStyle.backgroundType"]')
  ).not.toBeNull();
  expect(document.body.textContent).not.toContain('content.callout.surfaceStyle.advancedCss');
});

it('inherits the shadow color directly via BoundColorSourceField without cycling', async () => {
  await openSection('content.callout.manualCard');
  const shadowSpoiler = document.querySelector<HTMLDetailsElement>(
    '[data-ui="shared.callout-inspector.shadow-spoiler"]'
  )!;
  await act(async () => {
    shadowSpoiler.open = true;
    shadowSpoiler.dispatchEvent(new Event('toggle'));
  });
  const getSelectTrigger = () =>
    document.querySelector<HTMLButtonElement>(
      '[data-color-role="shadow"] [data-ui="shared.highlighter-preset-editor.bound-color-source-select"] button'
    );
  await act(async () => getSelectTrigger()?.click());
  const bgOption = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (option) => option.textContent === 'content.callout.shadowColorSource.surface-background'
  );
  await act(async () => bgOption?.click());
  expect(latestSettings.style.colorBindings.shadow).toBe('surface-background');
  expect(
    document.querySelector(
      '[data-color-role="shadow"] [data-ui="shared.highlighter-preset-editor.bound-color-preview"]'
    )
  ).not.toBeNull();

  await act(async () => getSelectTrigger()?.click());
  const borderOption = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (option) => option.textContent === 'content.callout.shadowColorSource.surface-border'
  );
  await act(async () => borderOption?.click());
  expect(latestSettings.style.colorBindings.shadow).toBe('surface-border');
});

it('edits advanced connector routing and rounded corners without attachment mode controls', async () => {
  await openSection('content.callout.manualConnector');
  await selectOption('content.callout.routingLabel', 'content.callout.routing.curve');
  await enterNumber('content.callout.curvatureLabel', 0.8);
  expect(latestSettings.style.connector).toMatchObject({
    curve: { curvature: 0.8 },
    routing: 'curve',
  });

  latestSettings.style.connector.curve.mode = 'manual';
  latestSettings.style.connector.curve.startHandle = { x: 10, y: 20 };
  await act(async () => root.render(<Harness />));
  await clickText('content.callout.resetRoute');
  expect(latestSettings.style.connector.curve).toMatchObject({ mode: 'auto' });

  expect(document.body.textContent).not.toContain('content.callout.frameAttachmentLabel');
  expect(document.body.textContent).not.toContain('content.callout.blockAttachmentLabel');
  expect(document.body.textContent).not.toContain('content.callout.attachmentMode.anchor');

  await selectOption('content.callout.routingLabel', 'content.callout.routing.elbow');
  await clickText('content.callout.cornerStyle.rounded');
  await enterNumber('content.callout.cornerRadiusLabel', 18);
  await enterNumber('content.callout.frameGapLabel', 9);
  await enterNumber('content.callout.blockGapLabel', 7);
  expect(latestSettings.style.connector).toMatchObject({
    cornerStyle: { kind: 'rounded', radius: 18 },
    spacing: { blockGap: 7, frameGap: 9 },
  });
});

it('keeps advanced body, title, and badge typography independently editable', async () => {
  await openSection('content.callout.manualText');
  await selectOption('content.callout.directionLabel', 'content.callout.direction.rtl');
  await selectOption('content.callout.wordBreakLabel', 'content.callout.wordBreak.break-word');
  await selectOption('content.callout.hyphensLabel', 'content.callout.hyphens.auto');
  await enterNumber('content.callout.lineHeightLabel', 1.8);
  expect(latestSettings.style.typography).toMatchObject({
    direction: 'rtl',
    hyphens: 'auto',
    lineHeight: 1.8,
    wordBreak: 'break-word',
  });

  await openSection('content.callout.manualElements');
  await selectOption('content.callout.directionLabel', 'content.callout.direction.ltr');
  await clickAll('[data-ui="shared.callout-inspector.badge-disclosure"] [role="switch"]');
  expect(latestSettings.style.title.direction).toBe('ltr');
  expect(latestSettings.style.badge.enabled).toBe(true);
  expect(
    document.querySelector<HTMLInputElement>(
      'input[placeholder="content.callout.badgeTextPlaceholder"]'
    )?.className
  ).toContain('cursor-text');
  expect(
    document.querySelector<HTMLInputElement>(
      'input[placeholder="content.callout.badgeTextPlaceholder"]'
    )?.type
  ).toBe('text');
  await selectOption(
    'content.callout.badgePlacementLabel',
    'content.callout.badgePlacement.body-start'
  );
  await selectOption('content.callout.badgeShapeLabel', 'content.callout.badgeShape.circle');
  await selectOption('content.callout.badgeFontWeight', 'content.callout.badgeFontWeightNormal');
  expect(
    document.querySelectorAll(
      '[data-ui="shared.highlighter-preset-editor.bound-color-source-field"]'
    )
  ).toHaveLength(2);
  expect(document.querySelectorAll('[data-color-role="badge-background"]')).toHaveLength(1);
  expect(document.querySelectorAll('[data-color-role="badge-text"]')).toHaveLength(1);
  expect(latestSettings.style.badge).toMatchObject({
    fontWeight: 'normal',
    placement: 'body-start',
    shape: 'circle',
  });
});

it('uses plain aligned numeric controls and exclusive typography choices', async () => {
  await openSection('content.callout.manualText');
  const numericRow = document.querySelector<HTMLElement>(
    '[data-ui="shared.ui.compact-inspector.numeric-row"]'
  );
  const fontChoices = document.querySelector(
    '[role="group"][aria-label="content.callout.fontFamilyLabel"]'
  );
  expect(numericRow?.dataset['appearance']).toBe('plain');
  expect(numericRow?.className).not.toContain('surface-input');
  expect(fontChoices?.querySelectorAll('button')).toHaveLength(4);
});

it('configures a one-sided accent edge inside the card disclosure with live summary', async () => {
  await openSection('content.callout.manualCard');
  const accentDisclosure = document.querySelector<HTMLDetailsElement>(
    '[data-ui="shared.callout-inspector.accent-disclosure"]'
  )!;
  expect(accentDisclosure.textContent).toContain('shared.ui.stateChoice.shortOff');
  await act(async () => {
    accentDisclosure.open = true;
    accentDisclosure.dispatchEvent(new Event('toggle'));
  });
  await clickAll('[data-ui="shared.callout-inspector.accent-disclosure"] .sniptale-glass-switch');
  const bottom = document.querySelector<HTMLButtonElement>('[data-accent-side="bottom"]');
  await act(async () => bottom?.click());
  const dotted = [
    ...accentDisclosure.querySelectorAll<HTMLButtonElement>(
      '[role="group"][aria-label="content.callout.lineStyleLabel"] button'
    ),
  ].find((button) => button.textContent === 'content.callout.lineStyle.dotted');
  await act(async () => dotted?.click());
  await enterNumber('content.callout.accentWidthLabel', 6);

  expect(latestSettings.style.accentEdge).toMatchObject({
    enabled: true,
    lineStyle: 'dotted',
    side: 'bottom',
    width: 6,
  });
  expect(accentDisclosure.textContent).toContain('shared.ui.stateChoice.shortOn');
});

it('consolidates callout inspector into 5 top-level tabs', () => {
  const labels = [...document.querySelectorAll<HTMLButtonElement>('nav [role="tab"]')].map(
    (button) => button.getAttribute('aria-label')
  );
  expect(labels).toEqual([
    'content.callout.manualCard',
    'content.callout.manualText',
    'content.callout.manualElements',
    'content.callout.manualConnector',
    'content.callout.manualCss',
  ]);
});

it('uses a width stepper without capping exact input', async () => {
  await openSection('content.callout.manualCard');
  const widthInput = document.querySelector<HTMLInputElement>(
    'input[aria-label="content.callout.defaultWidthLabel"]'
  );

  const widthRow = widthInput?.closest('[data-ui="shared.ui.compact-inspector.numeric-row"]');
  expect(widthInput?.closest('[data-stepper-placement="sides"]')).toBeTruthy();
  expect(widthRow?.querySelector('input[type="range"]')).toBeNull();
  expect(widthInput?.max).toBe('');

  await enterNumber('content.callout.defaultWidthLabel', 1400);

  expect(latestSettings.style.typography.maxWidth).toBe(1400);
});

it('shows an endpoint size only when that endpoint has a marker', () => {
  const preset = createSystemCalloutPresetCatalog()[0]!;
  const withoutMarkers = renderToStaticMarkup(
    <CalloutConnectorSettings
      onChange={vi.fn()}
      settings={{
        content: { bodyHtml: '', titleText: '' },
        enabled: true,
        placement: preset.placement,
        style: {
          ...preset.style,
          connector: {
            ...preset.style.connector,
            kind: 'line',
            blockMarker: 'none',
            frameMarker: 'none',
          },
        },
      }}
    />
  );
  const withMarkers = renderToStaticMarkup(
    <CalloutConnectorSettings
      onChange={vi.fn()}
      settings={{
        content: { bodyHtml: '', titleText: '' },
        enabled: true,
        placement: preset.placement,
        style: {
          ...preset.style,
          connector: {
            ...preset.style.connector,
            kind: 'line',
            blockMarker: 'arrow',
            frameMarker: 'circle',
          },
        },
      }}
    />
  );

  expect(withoutMarkers).not.toContain('content.callout.blockMarkerSize');
  expect(withoutMarkers).not.toContain('content.callout.frameMarkerSize');
  expect(withMarkers).toContain('content.callout.blockMarkerSize');
  expect(withMarkers).toContain('content.callout.frameMarkerSize');
  expect(withMarkers.indexOf('content.callout.blockMarker')).toBeLessThan(
    withMarkers.indexOf('content.callout.additionalSettings')
  );
  expect(withMarkers.indexOf('content.callout.frameMarker')).toBeLessThan(
    withMarkers.indexOf('content.callout.additionalSettings')
  );
  expect(withMarkers).not.toContain('content.callout.frameAttachmentLabel');
  expect(withMarkers).not.toContain('content.callout.blockAttachmentLabel');
});

function OrdinaryCalloutTextHarness() {
  const preset = createSystemCalloutPresetCatalog()[4]!;
  const [settings, setSettings] = useState<CalloutSettings>({
    content: { bodyHtml: '', titleText: 'Title draft' },
    enabled: true,
    placement: preset.placement,
    style: {
      ...preset.style,
      badge: { ...preset.style.badge, enabled: true, text: 'Badge draft' },
      title: { ...preset.style.title, enabled: true },
    },
  });
  latestSettings = settings;
  const onChange = (patch: CalloutSettingsPatch) =>
    setSettings((current) => applyPatch(current, patch));
  return (
    <>
      <CalloutBadgeSettings settings={settings} onChange={onChange} />
      <CalloutTitleSettings settings={settings} onChange={onChange} />
    </>
  );
}

it('clears scoped badge and title text through their existing patch owners', async () => {
  await act(async () =>
    root.render(
      <CommandPressScope value={true}>
        <InspectorLayout>
          <OrdinaryCalloutTextHarness />
        </InspectorLayout>
      </CommandPressScope>
    )
  );
  const badge = container.querySelector<HTMLInputElement>('input[maxlength="64"]')!;
  const title = container.querySelector<HTMLInputElement>('input[maxlength="256"]')!;
  expect(badge.closest('.sniptale-text-value[data-framed]')).not.toBeNull();
  expect(title.closest('.sniptale-text-value[data-framed]')).not.toBeNull();
  expect(title.getAttribute('aria-label')).toBe('content.callout.titleTextLabel');
  expect(title.getAttribute('placeholder')).toBe('content.callout.titleTextPlaceholder');
  expect(title.className).toContain('sniptale-input-compact');
  expect(title.className).toContain('cursor-text');
  expect(
    title.closest('[data-ui="shared.highlighter-preset-editor.property-field"]')
  ).not.toBeNull();
  expect(container.querySelectorAll('.sniptale-field-clear')).toHaveLength(2);
  await act(async () =>
    badge.parentElement!.querySelector<HTMLButtonElement>('.sniptale-field-clear')!.click()
  );
  expect(badge.value).toBe('');
  expect(latestSettings.style.badge.text).toBe('');
  expect(document.activeElement).toBe(badge);
  await act(async () =>
    title.parentElement!.querySelector<HTMLButtonElement>('.sniptale-field-clear')!.click()
  );
  expect(title.value).toBe('');
  expect(latestSettings.content.titleText).toBe('');
  expect(document.activeElement).toBe(title);
  expect(title.parentElement!.querySelector('.sniptale-field-clear')).toBeNull();
  expect(latestSettings.placement).toEqual(createSystemCalloutPresetCatalog()[4]!.placement);
});

it('renders framed title input in compact row outside InspectorLayout too', async () => {
  await act(async () => root.render(<OrdinaryCalloutTextHarness />));
  const title = container.querySelector<HTMLInputElement>(
    'input[aria-label="content.callout.titleTextLabel"]'
  )!;
  expect(title.closest('.sniptale-text-value[data-framed]')).not.toBeNull();
  expect(title.maxLength).toBe(256);
  expect(title.className).toContain('sniptale-input-compact');
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  await act(async () => {
    setter?.call(title, 'Updated title');
    title.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(latestSettings.content.titleText).toBe('Updated title');
});

it('wraps badge settings in canonical parameter stack', () => {
  const preset = createSystemCalloutPresetCatalog()[4]!;
  const markup = renderToStaticMarkup(
    <CalloutBadgeSettings
      onChange={vi.fn()}
      settings={{
        content: { bodyHtml: '', titleText: '' },
        enabled: true,
        placement: preset.placement,
        style: {
          ...preset.style,
          badge: { ...preset.style.badge, enabled: true },
        },
      }}
    />
  );
  expect(markup).toContain('sniptale-parameter-stack');
});

it('hides duplicate tab heading and uses compact pairs and inline spoilers on Card', async () => {
  await openSection('content.callout.manualCard');
  expect(
    document.querySelector('[data-ui="shared.categorized-inspector.section-heading"]')
  ).toBeNull();
  expect(
    document.querySelector('[data-ui="shared.callout-inspector.border-geometry-pair"]')
  ).not.toBeNull();
  const shadowSpoiler = document.querySelector<HTMLDetailsElement>(
    '[data-ui="shared.callout-inspector.shadow-spoiler"]'
  );
  const sizeSpoiler = document.querySelector<HTMLDetailsElement>(
    '[data-ui="shared.callout-inspector.size-spoiler"]'
  );
  const accentSpoiler = document.querySelector<HTMLDetailsElement>(
    '[data-ui="shared.callout-inspector.accent-disclosure"]'
  );
  expect(shadowSpoiler?.open).toBe(false);
  expect(sizeSpoiler?.open).toBe(false);
  expect(accentSpoiler?.open).toBe(false);
  expect(sizeSpoiler?.textContent).toContain(`${latestSettings.style.typography.maxWidth} px`);
});
