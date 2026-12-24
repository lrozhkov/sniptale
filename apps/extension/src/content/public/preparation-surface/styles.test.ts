import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse, type Rule } from 'postcss';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FRAME_ANNOTATION_Z_INDEX } from '../../../features/highlighter/frame-annotation/interaction/z-index';

const { runtimeInfoGetUrlMock } = vi.hoisted(() => ({
  runtimeInfoGetUrlMock: vi.fn((path: string) => `chrome-extension://sniptale/${path}`),
}));

vi.mock('@sniptale/platform/browser/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/platform/browser/runtime')>()),
  runtimeInfo: {
    getURL: runtimeInfoGetUrlMock,
  },
}));

vi.mock('./effects.css?inline', async () => {
  const { readFileSync } = await import('node:fs');
  return { default: readFileSync(new URL('./effects.css', import.meta.url), 'utf8') };
});

vi.mock('../../../ui/color-selector/picker.css?inline', async () => {
  const { readFileSync } = await import('node:fs');
  return {
    default: readFileSync(
      new URL('../../../ui/color-selector/picker.css', import.meta.url),
      'utf8'
    ),
  };
});

vi.mock('../../../ui/compact-inspector-controls/disclosure.css?inline', async () => {
  const { readFileSync } = await import('node:fs');
  return {
    default: readFileSync(
      new URL('../../../ui/compact-inspector-controls/disclosure.css', import.meta.url),
      'utf8'
    ),
  };
});

vi.mock('../../../ui/inspector-section-tabs.css?inline', async () => {
  const { readFileSync } = await import('node:fs');
  return {
    default: readFileSync(
      new URL('../../../ui/inspector-section-tabs.css', import.meta.url),
      'utf8'
    ),
  };
});

vi.mock('../../../ui/workspace-inspector-categories.css?inline', async () => {
  const { readFileSync } = await import('node:fs');
  return {
    default: readFileSync(
      new URL('../../../ui/workspace-inspector-categories.css', import.meta.url),
      'utf8'
    ),
  };
});

vi.mock('../../../composition/frame-annotation-controls/popover/styles.css?inline', async () => {
  const { readFileSync } = await import('node:fs');
  return {
    default: readFileSync(
      new URL('../../../composition/frame-annotation-controls/popover/styles.css', import.meta.url),
      'utf8'
    ),
  };
});

import {
  createContentEntrypointStyles,
  normalizeContentEntrypointRemUnits,
  resolveContentEntrypointStyleUrls,
} from './styles';

const STYLES_SOURCE_PATH = fileURLToPath(new URL('./styles.ts', import.meta.url));
const HOST_STYLES_PATH = fileURLToPath(new URL('./host.css', import.meta.url));
const EFFECTS_STYLES_PATH = fileURLToPath(new URL('./effects.css', import.meta.url));
const FRAME_SETTINGS_STYLES_PATH = fileURLToPath(
  new URL('../../../composition/frame-annotation-controls/frame/styles.css', import.meta.url)
);
const CALLOUT_SETTINGS_STYLES_PATH = fileURLToPath(
  new URL('../../../composition/frame-annotation-controls/callout/styles.css', import.meta.url)
);
const SETTINGS_POPOVER_STYLES_PATH = fileURLToPath(
  new URL('../../../composition/frame-annotation-controls/popover/styles.css', import.meta.url)
);

function styleDeclarations(styles: string, selector: string) {
  const normalize = (value: string) => value.replace(/\s+/gu, ' ').trim();
  const target = normalize(selector);
  const rule = parse(styles).nodes.find(
    (node) => node.type === 'rule' && node.selectors.some((item) => normalize(item) === target)
  );
  if (!rule || rule.type !== 'rule') throw new Error(`Missing style rule: ${selector}`);
  return Object.fromEntries(
    rule.nodes.flatMap((node) => (node.type === 'decl' ? [[node.prop, node.value]] : []))
  );
}

afterEach(() => {
  runtimeInfoGetUrlMock.mockClear();
});

describe('content entrypoint styles', () => {
  it('includes custom color picker controls in the injected shadow stylesheet', () => {
    const styles = createContentEntrypointStyles();
    expect(styles).toContain('.sniptale-picker-range::-webkit-slider-thumb');
    expect(styles).toContain('.sniptale-color-plane-ring');
    expect(styles).toContain('.sniptale-picker-number');
    expect(styles).toContain('.sniptale-picker-steppers');
    expect(styles).toContain('.sniptale-picker-checker');
  });

  it('loads the shared style bundle once for the shadow runtime', () => {
    const styles = createContentEntrypointStyles();
    const source = readFileSync(STYLES_SOURCE_PATH, 'utf8');
    const hostStyles = readFileSync(HOST_STYLES_PATH, 'utf8');
    const effectsStyles = readFileSync(EFFECTS_STYLES_PATH, 'utf8');
    const frameSettingsStyles = readFileSync(FRAME_SETTINGS_STYLES_PATH, 'utf8');
    const calloutSettingsStyles = readFileSync(CALLOUT_SETTINGS_STYLES_PATH, 'utf8');
    const settingsPopoverStyles = readFileSync(SETTINGS_POPOVER_STYLES_PATH, 'utf8');

    expect(styles).toBeTypeOf('string');
    expect(hostStyles).toContain(':host {');
    expect(hostStyles).toContain('--sniptale-content-ui-scale: 1;');
    expect(effectsStyles).toContain('scale: var(--sniptale-content-ui-scale);');
    expect(effectsStyles).toContain(
      '.sniptale-content-ui-zoom-surface {\n  zoom: var(--sniptale-content-ui-scale);'
    );
    expect(effectsStyles).not.toContain(
      '.sniptale-toolbar,\n.sniptale-collapsed-panels,\n.sniptale-toolbar-portal-wrapper'
    );
    expect(effectsStyles).toContain('.sniptale-resize-handle');
    expect(effectsStyles).toContain('.sniptale-toolbar-portal-wrapper');
    expect(effectsStyles).toContain('.sniptale-content-ui-positioner');
    expect(effectsStyles).not.toMatch(
      /\.sniptale-frame-toolbar-bridge,[\s\S]*?scale: var\(--sniptale-content-ui-scale\)/
    );
    expect(effectsStyles).toContain('scrollbar-width: thin;');
    expect(effectsStyles).toContain('::-webkit-scrollbar');
    expect(effectsStyles).not.toContain('.sniptale-drawing-canvas:focus-visible');
    expect(frameSettingsStyles).toContain('.sniptale-frame-style-preset-row');
    expect(calloutSettingsStyles).toContain('.sniptale-callout-preset-row');
    expect(calloutSettingsStyles).toContain(
      '.sniptale-content-appearance-surface.sniptale-step-badge-popover'
    );
    expect(calloutSettingsStyles).toContain('min-height: 34px;');
    expect(calloutSettingsStyles).not.toContain('--sniptale-preset-list-max-height');
    expect(calloutSettingsStyles).toContain('.sniptale-callout-preset-list {\n  gap: 6px;');
    expect(calloutSettingsStyles).toContain('padding: 0;');
    expect(calloutSettingsStyles).toContain('scroll-padding-block: 4px;');
    expect(calloutSettingsStyles).toContain('flex: 0 0 auto;');
    expect(calloutSettingsStyles).not.toContain('data-callout-settings-mode-switch');
    for (const interaction of [':hover', ':focus-within']) {
      const selector = [
        `.sniptale-callout-preset-row[data-has-actions='true']${interaction}`,
        ' .sniptale-glass-preset-check',
      ].join('');
      expect(styleDeclarations(settingsPopoverStyles, selector)).toMatchObject({ opacity: '0' });
      expect(styleDeclarations(styles, selector)).toMatchObject({ opacity: '0' });
    }
    expect(calloutSettingsStyles).not.toContain(
      '.sniptale-callout-preset-row .sniptale-glass-preset-item--active {'
    );
    expect(calloutSettingsStyles).toContain('cursor: inherit !important;');
    expect(settingsPopoverStyles).toContain('.sniptale-settings-popover-header');
    expect(settingsPopoverStyles).toContain('.sniptale-settings-popover-icon-action');
    expect(settingsPopoverStyles).toContain('.sniptale-settings-popover-source-switch');
    expect(settingsPopoverStyles).toContain('height: 28px;');
    expect(settingsPopoverStyles).toContain('align-items: center;');
    expect(settingsPopoverStyles).toContain('padding-block: 2px;');
    expect(settingsPopoverStyles).not.toMatch(
      /\.sniptale-settings-popover-header \.sniptale-toolbar-menu-title\s*\{[^}]*font-size:/s
    );
    expect(source).toContain('./host.css?inline');
    expect(source).toContain('frame-annotation-controls/frame/styles.css?inline');
    expect(source).toContain('frame-annotation-controls/callout/styles.css?inline');
    expect(source).toContain('frame-annotation-controls/popover/styles.css?inline');
    expect(source).toContain('frame-annotation/interaction/styles.css?inline');
    expect(source).toContain('@sniptale/ui/styles?inline');
    expect(source).not.toContain('@sniptale/ui/styles/tailwind?inline');
    expect(source).not.toContain('../../../shared/design-tokens.css?inline');
  });

  it('keeps shadow UI dimensions independent from the host page root font size', () => {
    expect(
      normalizeContentEntrypointRemUnits(
        [
          '.h-8 { height: 2rem; } .p-3 { padding: .75rem; }',
          '.w-\\[15rem\\] { width: 15rem; }',
          '@media (min-width: 48rem) { .offset { left: -.5rem; } }',
          '.literal::after { content: "1rem"; } /* keep 2rem */',
        ].join(' ')
      )
    ).toBe(
      [
        '.h-8 { height: 32px; } .p-3 { padding: 12px; }',
        '.w-\\[15rem\\] { width: 240px; }',
        '@media (min-width: 768px) { .offset { left: -8px; } }',
        '.literal::after { content: "1rem"; } /* keep 2rem */',
      ].join(' ')
    );
  });

  it.each([
    [
      '.x { content: "a:b;{1rem}"; width: calc(1rem + var(--x, 2rem)); }',
      '.x { content: "a:b;{1rem}"; width: calc(16px + var(--x, 32px)); }',
    ],
    ['.x[data-label=":;{1rem}"] { margin: 1rem; }', '.x[data-label=":;{1rem}"] { margin: 16px; }'],
    [
      String.raw`.x { escaped\:name: 1rem; --literal: a\;b; }`,
      String.raw`.x { escaped\:name: 16px; --literal: a\;b; }`,
    ],
    [
      '/* :;{ 2rem */ .x { width: 1rem; /* :;{ 3rem */ }',
      '/* :;{ 2rem */ .x { width: 16px; /* :;{ 3rem */ }',
    ],
    [
      String.raw`.x { content: "a\";1rem"; width: 2rem; }`,
      String.raw`.x { content: "a\";1rem"; width: 32px; }`,
    ],
    [
      '@media (min-width: 10rem) { .x { width: 1rem; } }',
      '@media (min-width: 160px) { .x { width: 16px; } }',
    ],
    ['.x { content: "1rem; width: 2rem; }', '.x { content: "1rem; width: 2rem; }'],
    ['.x { width: 1rem; /* 2rem', '.x { width: 16px; /* 2rem'],
    [
      '.x { width: calc(1rem + 2rem; padding: 3rem; }',
      '.x { width: calc(16px + 32px; padding: 48px; }',
    ],
  ])('preserves CSS lexical boundaries while normalizing %s', (input, expected) => {
    expect(normalizeContentEntrypointRemUnits(input)).toBe(expected);
  });

  it('resolves callout font URLs through extension runtime URLs', () => {
    const styles = resolveContentEntrypointStyleUrls(
      "src: url('@fontsource/marck-script/files/marck-script-cyrillic-400-normal.woff2') format('woff2');"
    );
    expect(styles).toContain(
      'url("chrome-extension://sniptale/fonts/marck-script-cyrillic-400-normal.woff2")'
    );
    expect(runtimeInfoGetUrlMock).toHaveBeenCalledWith(
      'fonts/marck-script-cyrillic-400-normal.woff2'
    );
  });
});

it('registers locally scoped property focus styles in the content bundle', () => {
  const source = readFileSync(STYLES_SOURCE_PATH, 'utf8');
  const styles = readFileSync(
    new URL('../../overlay/design-review/settings/styles.css', import.meta.url),
    'utf8'
  );
  expect(source).toContain(
    "import designReviewSettingsStyles from '../../overlay/design-review/settings/styles.css?inline'"
  );
  expect(source).toContain('        designReviewSettingsStyles,');
  const shared = readFileSync(
    new URL('../../../ui/compact-inspector-controls/inspector-surface.css', import.meta.url),
    'utf8'
  );
  expect(source).toContain('        inspectorSurfaceStyles,');
  expect(shared).toContain(":host([data-sniptale-input-modality='pointer'])");
  expect(shared).toContain('--sniptale-inspector-root-focus-outline: none');
  expect(shared).toContain(":host([data-sniptale-input-modality='keyboard'])");
  expect(shared).toContain(
    '--sniptale-inspector-root-focus-outline: 1px solid var(--sniptale-color-field-focus)'
  );
  expect(styles).toContain("[data-focus-restoration='pointer']:focus-visible");
  expect(styles).toContain('outline: var(--sniptale-inspector-focus-outline) !important');
  expect(shared.replace(/\s+/g, ' ')).toContain(
    '.sniptale-framed-stepper:has( > .sniptale-numeric-entry > input:focus-visible:not([data-pointer-focus])'
  );
  expect(shared).toContain('.sniptale-framed-stepper .sniptale-numeric-entry:focus-within');
  expect(shared).toContain('@media (forced-colors: active)');
  expect(shared).toContain('--sniptale-inspector-focus-outline: 2px solid Highlight');
  expect(styles).toContain(".sniptale-design-review-comment-field[data-keyboard-focus='true']");
  expect(styles).toContain(
    '.sniptale-design-review-chrome .sniptale-design-review-comment-field > textarea:focus'
  );
  expect(styles).toContain('.sniptale-design-review-focus-layer');
  expect(styles).toContain("[data-ui='content.toolbar.design-review-controls']");
});

it.each(['ui', 'text'])('maps bundled Golos %s VF from supported source forms', (role) => {
  const file = `golos-${role}-vf.woff2`;
  for (const prefix of [`/packages/ui/src/styles/golos-${role}/`, `./golos-${role}/`, './']) {
    expect(resolveContentEntrypointStyleUrls(`src: url("${prefix}${file}")`)).toBe(
      `src: url("chrome-extension://sniptale/assets/${file}")`
    );
  }
  expect(readFileSync(STYLES_SOURCE_PATH, 'utf8')).toContain(
    'compact-inspector-controls/inspector-surface.css?inline'
  );
});

it('leaves unrelated font sources outside the exact bundled Golos UI inventory unchanged', () => {
  for (const source of [
    './golos-ui/golos-ui-semibold.woff2',
    './golos-ui/golos-text-regular.woff2',
    'https://example.test/golos-ui-vf.woff2',
    '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2',
  ]) {
    const declaration = `src: url("${source}")`;
    expect(resolveContentEntrypointStyleUrls(declaration)).toBe(declaration);
  }
  expect(runtimeInfoGetUrlMock).not.toHaveBeenCalled();
});

it('keeps an unresolved Interface declaration when runtime URL resolution is unavailable', () => {
  runtimeInfoGetUrlMock.mockImplementationOnce(() => {
    throw new Error('runtime unavailable');
  });
  const source = 'url("./golos-ui/golos-ui-vf.woff2")';
  expect(resolveContentEntrypointStyleUrls(source)).toBe(source);
});

it('does not resolve removed Manrope resources', () => {
  const source = 'url("./manrope-latin-wght-normal.woff2")';
  expect(resolveContentEntrypointStyleUrls(source)).toBe(source);
  expect(runtimeInfoGetUrlMock).not.toHaveBeenCalled();
});

it('isolates host-page text stroke at the content shadow boundary', () => {
  const styles = readFileSync(HOST_STYLES_PATH, 'utf8');
  expect(styles).toContain('-webkit-text-stroke: 0 !important;');
});

it('keeps embedded settings header commands neutral and aligned', () => {
  const styles = readFileSync(SETTINGS_POPOVER_STYLES_PATH, 'utf8');
  const block = styleDeclarations(
    styles,
    '.sniptale-settings-popover-header .sniptale-settings-popover-icon-action'
  );
  expect(block).toMatchObject({
    background: 'transparent',
    border: '0',
    width: '28px',
    'align-items': 'center',
  });
  const header = styleDeclarations(styles, '.sniptale-settings-popover-header');
  expect(header).toMatchObject({
    'min-height': '32px',
    'align-items': 'center',
    'padding-block': '2px',
  });
});

it('includes the shared disclosure geometry in isolated content UI styles', () => {
  const styles = createContentEntrypointStyles();
  expect(styles).toContain('.sniptale-disclosure > summary');
  expect(styles).toContain('.sniptale-disclosure > summary::-webkit-details-marker');
});

it('includes inspector section tabs and category styles in the shadow stylesheet', () => {
  const styles = createContentEntrypointStyles();
  expect(styles).toContain(".review-inspector-tabs[data-variant='track']");
  expect(styles).toContain('.sniptale-workspace-inspector-tabs > nav');
});

it('keeps settings popover icon actions square, 420px parameter widths, and element scroll pinning', () => {
  const styles = readFileSync(SETTINGS_POPOVER_STYLES_PATH, 'utf8');
  const iconAction = styleDeclarations(
    styles,
    '.sniptale-settings-popover-header .sniptale-settings-popover-icon-action'
  );
  expect(iconAction).toMatchObject({
    width: '28px',
    'min-width': '28px',
    height: '28px',
    padding: '0',
  });
  expect(styles).not.toContain('.sniptale-settings-popover-back-action');
  const manualSurface = styleDeclarations(
    styles,
    ".sniptale-content-appearance-surface [data-ui='shared.highlighter-manual-inspector-surface']"
  );
  expect(manualSurface).toMatchObject({
    '--sniptale-parameter-label-width': '148px',
    '--sniptale-parameter-value-width': '236px',
  });
  const scrollBodySelector = [
    ':is(.sniptale-main-toolbar-popover, .sniptale-content-popover)',
    '.sniptale-content-appearance-surface',
    ' > .sniptale-content-popover-body:has(.sniptale-popover-scroll-body)',
  ].join('');
  const scrollBodyPin = styleDeclarations(styles, scrollBodySelector);
  expect(scrollBodyPin).toMatchObject({ overflow: 'hidden' });
});

it('assembles content interaction gates before capture and drawing effects with exact declarations', () => {
  const effects = parse(readFileSync(EFFECTS_STYLES_PATH, 'utf8')).nodes.filter(
    (node) => node.type === 'rule'
  );
  const gates = effects.slice(0, 10);
  expect(gates[0]?.selector).toBe(".sniptale-app:has(.sniptale-toolbar[data-menu-open='true'])");
  expect(gates[9]?.selector).toContain('> :is(.sniptale-modal-backdrop, .sniptale-modal)');
  expect(effects[10]?.selector).toBe(".sniptale-app[data-hidden='true']");
  const assembled = parse(createContentEntrypointStyles()).nodes.filter(
    (node) => node.type === 'rule'
  );
  const normalize = (selector: string) => selector.replace(/\s+/gu, ' ').trim();
  const snapshot = (rule: Rule) => ({
    selectors: rule.selectors.map(normalize),
    declarations: rule.nodes.flatMap((node) =>
      node.type === 'decl'
        ? [{ property: node.prop, value: node.value, important: node.important === true }]
        : []
    ),
  });
  let previous = -1;
  for (const gate of gates) {
    const matches = assembled.filter(
      (rule) => normalize(rule.selector) === normalize(gate.selector)
    );
    expect(matches).toHaveLength(1);
    expect(snapshot(matches[0]!)).toEqual(snapshot(gate));
    const index = assembled.indexOf(matches[0]!);
    expect(index).toBeGreaterThan(previous);
    previous = index;
  }
  const capture = assembled.findIndex(
    (rule) => rule.selector === ".sniptale-app[data-hidden='true']"
  );
  expect(capture).toBeGreaterThan(previous);
});

it('does not lift backdrop effect layers above their connected frames while a menu is open', () => {
  const contentRuntimeEffectsStylesheet = readFileSync(EFFECTS_STYLES_PATH, 'utf8');
  expect(contentRuntimeEffectsStylesheet).toMatch(/:not\(\s*\.sniptale-blur-overlay\s*\)/);
  expect(contentRuntimeEffectsStylesheet).toMatch(/:not\(\s*\.sniptale-focus-overlay\s*\)/);
});

it('keeps the main toolbar layer above annotation callouts and handles even with menus closed', () => {
  const styles = createContentEntrypointStyles();
  const toolbarHost = styleDeclarations(styles, '.sniptale-app:has(.sniptale-toolbar)');
  const toolbarLayer = Number(toolbarHost['z-index']);
  expect(toolbarLayer).toBeGreaterThan(FRAME_ANNOTATION_Z_INDEX.calloutViewing);
  expect(toolbarLayer).toBeGreaterThan(FRAME_ANNOTATION_Z_INDEX.calloutViewing + 1);
  expect(toolbarLayer).toBeGreaterThan(FRAME_ANNOTATION_Z_INDEX.calloutEditing);
  expect(toolbarLayer).toBe(FRAME_ANNOTATION_Z_INDEX.floatingUi);
});

it('registers Check action styles in the content ShadowRoot bundle', () => {
  const source = readFileSync(STYLES_SOURCE_PATH, 'utf8');
  expect(source).toContain(
    "import designReviewCheckStyles from '../../overlay/design-review/checks/styles.css?inline'"
  );
  expect(source).toContain('        designReviewCheckStyles,');
});
