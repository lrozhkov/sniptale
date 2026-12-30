import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const settings = readFileSync(new URL('./interface.css', import.meta.url), 'utf8');
const inspector = readFileSync(
  new URL('../../../ui/compact-inspector-controls/inspector-surface.css', import.meta.url),
  'utf8'
);

it('owns reorder cursor roles separately from ordinary command cursors', () => {
  const role = '.sniptale-settings-workspace [data-settings-reorder-handle]:not(:disabled)';
  for (const [state, cursor] of [
    ['', 'grab'],
    [':active', 'grabbing'],
    ["[aria-disabled='true']", 'wait'],
  ]) {
    const start = settings.indexOf(`${role}${state},`);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(settings.slice(start, settings.indexOf('}', start))).toContain(`cursor: ${cursor};`);
  }
});

it('keeps Settings selection feedback separate from command pressure', () => {
  expect(settings).toContain("[data-ui='settings.subpage-tabs'] button");
  expect(settings).toContain("button[data-command-tone='toggle']");
  const start = settings.indexOf('> .sniptale-command-content');
  const rule = settings.slice(start, settings.indexOf('}', start));
  expect(rule).toContain('transform: none !important;');
  expect(rule).toContain('opacity: 1 !important;');
});

it('reuses the accepted circular checkbox drawing in Settings', () => {
  expect(inspector).toContain('.sniptale-recording-start-confirmation');
  const owners =
    '.sniptale-auto-blur-modal, .sniptale-settings-workspace, .sniptale-recording-start-confirmation';
  expect(inspector.replace(/\s+/g, ' ')).toContain(
    `:is(${owners}) .sniptale-parameter-check::after`
  );
});

it('keeps Settings modal controls fixed while the compact body scrolls', () => {
  expect(settings).toContain('.sniptale-modal.sniptale-settings-workspace .sniptale-modal-body-sm');
  const start = settings.indexOf(
    '.sniptale-modal.sniptale-settings-workspace .sniptale-modal-body-sm'
  );
  const rule = settings.slice(start, settings.indexOf('}', start));
  expect(rule).toContain('min-height: 0;');
  expect(rule).toContain('flex: 1 1 auto;');
  expect(settings).toContain('.sniptale-modal-body-sm:not(.overflow-hidden)');
  expect(settings).toContain('overflow-y: auto;');
  expect(settings).toContain('flex-shrink: 0;');
});

it('supports narrow windows without forcing a 1280px horizontal floor', () => {
  expect(settings).not.toContain('min-width: 1280px;');
  expect(settings).toContain('@media (max-width: 720px)');
  expect(settings).toContain('.sniptale-settings-layout');
});

it('overrides Tailwind modal utilities for content-anchored drawers inside @layer utilities', () => {
  const layerStart = settings.indexOf('@layer utilities {');
  expect(layerStart).toBeGreaterThanOrEqual(0);
  const utilitiesLayer = settings.slice(layerStart);
  const drawerRuleStart = utilitiesLayer.indexOf(
    '.sniptale-modal.sniptale-settings-editor-dialog.sniptale-settings-drawer {'
  );
  expect(drawerRuleStart).toBeGreaterThanOrEqual(0);
  const drawerRule = utilitiesLayer.slice(
    drawerRuleStart,
    utilitiesLayer.indexOf('}', drawerRuleStart)
  );
  expect(drawerRule).toContain('position: fixed !important;');
  expect(drawerRule).toContain('top: var(--sniptale-settings-drawer-top, 0px) !important;');
  expect(drawerRule).toContain('right: var(--sniptale-settings-drawer-right, 0px) !important;');
  expect(drawerRule).toContain('bottom: var(--sniptale-settings-drawer-bottom, 0px) !important;');
  expect(drawerRule).toContain(
    'height: var(--sniptale-settings-drawer-height, 100dvh) !important;'
  );
  expect(drawerRule).toContain(
    'max-height: var(--sniptale-settings-drawer-height, 100dvh) !important;'
  );
  expect(drawerRule).toContain(
    'max-width: var(--sniptale-settings-drawer-max-width, calc(100vw - 24px)) !important;'
  );
  expect(drawerRule).toContain(
    'border-radius: var(--sniptale-radius-sm, 4px)\n      var(--sniptale-settings-drawer-right-radius-top, 0px)'
  );
  expect(drawerRule).toContain(
    'var(--sniptale-settings-drawer-right-radius-bottom, 0px) var(--sniptale-radius-sm, 4px) !important;'
  );
  expect(drawerRule).toContain('border-top: 0 !important;');
  expect(drawerRule).toContain('border-right: 0 !important;');
  expect(drawerRule).toContain('border-bottom: 0 !important;');
  expect(drawerRule).toContain(
    'border-left: 1px solid var(--sniptale-color-border-soft) !important;'
  );
});

it('dims only the central content panel behind anchored drawers with reduced-motion opt-out', () => {
  const normalized = settings.replace(/\s+/g, ' ');
  expect(normalized).toContain(
    "[data-drawer-anchor='content'] > .sniptale-modal-backdrop.sniptale-settings-drawer-backdrop {"
  );
  expect(normalized).toContain('background: transparent;');
  expect(normalized).toContain(
    "[data-drawer-anchor='content'] > .sniptale-modal-backdrop.sniptale-settings-drawer-backdrop::before {"
  );
  expect(normalized).toContain('pointer-events: none;');
  expect(normalized).toContain('width: var(--sniptale-settings-drawer-anchor-width);');
  expect(normalized).toContain(
    'border-radius: var(--sniptale-settings-drawer-anchor-radius, 3px);'
  );
  expect(normalized).toContain('@media (prefers-reduced-motion: reduce)');
  expect(normalized).toContain(
    '> .sniptale-modal-backdrop.sniptale-settings-drawer-backdrop::before,'
  );
});

it('places short-form drawer footers directly after content while preserving scrollable body overflow', () => {
  const normalized = settings.replace(/\s+/g, ' ');
  const contentFooterDrawer = [
    "[data-footer-placement='content'] >",
    '.sniptale-modal.sniptale-settings-editor-dialog.sniptale-settings-drawer',
  ].join(' ');
  expect(normalized).toContain(
    `${contentFooterDrawer} .sniptale-modal-body-sm { flex: 0 1 auto; }`
  );
  expect(normalized).toContain(
    `${contentFooterDrawer} .sniptale-modal-footer-sm { padding: 12px 16px; }`
  );
});

it('keeps a single neutral focus rule for compact text inputs and textareas', () => {
  expect(settings).not.toContain(':not(.sniptale-modal *):focus');
  const matches = settings.match(
    /:is\(\.sniptale-input,\s*\.sniptale-textarea\):not\(\.sniptale-input-error\):not\(\s*\[aria-invalid='true'\]\s*\):focus/g
  );
  expect(matches).toHaveLength(1);
});

it('respects page and inspector pointer focus inside the protected palette', () => {
  const start = settings.indexOf('[data-sniptale-standard-palette]');
  expect(start).toBeGreaterThan(0);
  expect(settings.slice(0, start).trimEnd()).toMatch(/@media \(forced-colors: none\) \{$/u);
  const rule = settings.slice(start, settings.indexOf('}', start));
  expect(rule.replace(/\s+/gu, '')).toContain(
    ":not([data-sniptale-input-modality='pointer']*,[data-focus-modality='pointer']*)"
  );
  expect(rule).toContain('1px solid var(--sniptale-color-field-focus)');
});

it('scopes neutral focus tokens, command-press overrides, and forced-colors preservation to Settings', () => {
  const normalized = settings.replace(/\s+/g, ' ');
  const settingsRoot = "html[data-sniptale-page='settings']";
  const commandPressFocusRule = [
    `${settingsRoot} button[data-command-press]:focus-visible`,
    ":not([data-focus-restoration='pointer']):where( :not([data-segment-face]) )",
    ' { outline: 1px solid var(--sniptale-color-focus-ring) !important;',
  ].join('');
  const inspectorTabFocusRule = [
    settingsRoot,
    ".review-inspector-tabs:is([data-variant='track'], [data-variant='segmented'])",
    '.review-inspector-tab.review-command:focus-visible',
    '{ outline: 1px solid var(--sniptale-color-focus-ring) !important;',
  ].join(' ');
  const framedTemplateInputFocus = [
    `${settingsRoot} .sniptale-text-value[data-framed]`,
    ":has([data-ui='settings.filename-rules.template-input']:focus)",
  ].join('');
  expect(normalized).toContain(
    `${settingsRoot} { --sniptale-color-focus-ring: var(--sniptale-color-field-focus); }`
  );
  expect(normalized).toContain(commandPressFocusRule);
  expect(normalized).toContain(inspectorTabFocusRule);
  expect(normalized).toContain(`${settingsRoot} .sniptale-product-toggle:focus-visible`);
  expect(normalized).toContain(`${settingsRoot} .sniptale-range:focus-visible`);
  expect(normalized).toContain(framedTemplateInputFocus);
  expect(normalized).toContain('@media (forced-colors: active)');
  expect(normalized).toContain('outline: 2px solid Highlight !important;');
});
