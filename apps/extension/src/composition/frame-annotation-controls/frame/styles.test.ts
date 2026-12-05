import { readFileSync } from 'node:fs';
import { parse } from 'postcss';
import { describe, expect, it } from 'vitest';

const stylesheet = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');

describe('frame style catalog styles', () => {
  it('aligns section labels and preset names to their actual content axes', () => {
    expect(stylesheet).toContain(
      '.sniptale-frame-settings-popover .sniptale-content-popover-section-label'
    );
    expect(stylesheet).toMatch(/padding-inline:\s*0/);
    expect(stylesheet).toMatch(/text-align:\s*left/);
    expect(stylesheet).toMatch(
      /\.sniptale-frame-style-section\s*>\s*\.sniptale-content-popover-section-label\s*\{[^}]*padding-inline:\s*0/s
    );
    expect(stylesheet).toMatch(
      /\.sniptale-frame-style-preset-row\s+\.sniptale-glass-preset-meta\s*\{[^}]*text-align:\s*left/s
    );
  });

  it('keeps the frame-and-fill section joined to the preceding effect controls', () => {
    const pattern = new RegExp(
      [
        '\\.sniptale-frame-settings-popover\\.sniptale-content-popover--toolbar-menu',
        '[\\s\\S]*?\\+\\s*\\.sniptale-frame-decoration-section\\s*\\{[^}]*border-top:\\s*0;',
      ].join(''),
      's'
    );
    expect(stylesheet).toMatch(pattern);
  });

  it('uses the normal cursor for non-interactive popover space', () => {
    expect(stylesheet).toMatch(/\.sniptale-frame-settings-popover\s*\{[^}]*cursor:\s*default;/s);
  });

  it('scopes row action reveal and check hiding strictly to rows that declare actions', () => {
    const sharedStylesheet = parse(
      readFileSync(new URL('../popover/styles.css', import.meta.url), 'utf8')
    );
    const expectedRules = [
      {
        selector:
          ".sniptale-callout-preset-row[data-has-actions='true']:hover .sniptale-callout-preset-actions",
        declarations: { opacity: '1', 'pointer-events': 'auto' },
      },
      {
        selector:
          ".sniptale-callout-preset-row[data-has-actions='true']:focus-within .sniptale-callout-preset-actions",
        declarations: { opacity: '1', 'pointer-events': 'auto' },
      },
      {
        selector:
          ".sniptale-callout-preset-row[data-has-actions='true']:hover .sniptale-glass-preset-check",
        declarations: { opacity: '0' },
      },
      {
        selector: '.sniptale-callout-preset-action',
        declarations: { border: '0', background: 'transparent' },
      },
    ];
    for (const { selector, declarations } of expectedRules) {
      const rule = sharedStylesheet.nodes.find(
        (node) =>
          node.type === 'rule' &&
          node.selectors.some((candidate) => candidate.replace(/\s+/g, ' ').trim() === selector)
      );
      if (!rule || rule.type !== 'rule') throw new Error(`Missing shared style rule: ${selector}`);
      for (const [prop, value] of Object.entries(declarations)) {
        expect(rule.nodes).toContainEqual(expect.objectContaining({ type: 'decl', prop, value }));
      }
    }
    const rawShared = readFileSync(new URL('../popover/styles.css', import.meta.url), 'utf8');
    expect(rawShared).not.toContain(
      '.sniptale-frame-style-preset-row:hover .sniptale-glass-preset-check'
    );
    expect(rawShared).not.toContain('.sniptale-frame-style-preset-actions');
  });

  it('enforces a single picker scroll owner and compact row geometry with expanded name space', () => {
    const sharedStylesheet = readFileSync(
      new URL('../popover/styles.css', import.meta.url),
      'utf8'
    );
    const calloutStylesheet = readFileSync(
      new URL('../callout/styles.css', import.meta.url),
      'utf8'
    );

    expect(stylesheet).not.toContain('--sniptale-preset-list-max-height');
    expect(calloutStylesheet).not.toContain('--sniptale-preset-list-max-height');
    const framePresetItemPattern = new RegExp(
      [
        '\\.sniptale-content-appearance-surface\\s+\\.sniptale-frame-style-preset-row\\s+',
        '\\.sniptale-glass-preset-item\\s*\\{[^}]*min-height:\\s*34px;[^}]*',
        'padding:\\s*2px\\s+34px\\s+2px\\s+8px;',
      ].join(''),
      's'
    );
    expect(stylesheet).toMatch(framePresetItemPattern);
    expect(stylesheet).not.toMatch(/\.sniptale-frame-settings-popover\s*\{[^}]*overflow-y:/s);
    expect(sharedStylesheet).toMatch(
      /\.sniptale-content-appearance-surface:has\(\.sniptale-popover-scroll-body\)\s*\{[^}]*overflow:\s*hidden;/s
    );
    expect(sharedStylesheet).not.toContain('.sniptale-glass-preset-list--scroll');
    expect(sharedStylesheet).toMatch(
      /\[data-popover-view-mode='picker'\]\s+\.sniptale-glass-preset-list\s*\{[^}]*max-height:\s*none;[^}]*overflow:\s*visible;/s
    );
    expect(sharedStylesheet).toMatch(
      /\.sniptale-popover-scroll-body\s+\[data-ui='shared\.annotation-template-query\.controls'\]\s*\{[^}]*position:\s*sticky;[^}]*top:\s*0;/s
    );
    expect(sharedStylesheet).toMatch(
      /\.sniptale-content-appearance-surface\s+\.sniptale-glass-preset-name\s*\{[^}]*font:\s*var\(--sniptale-font-weight-interface,\s*400\)\s*13px\s*\/\s*18px/s
    );
    expect(sharedStylesheet).toMatch(
      /\.sniptale-content-appearance-surface\s+\.sniptale-glass-preset-list--menu\s*\{[^}]*gap:\s*2px;/s
    );
    expect(calloutStylesheet).toMatch(
      /\.sniptale-content-appearance-surface\s+\.sniptale-callout-preset-list\s*\{[^}]*gap:\s*2px;/s
    );
    const calloutPresetItemPattern = new RegExp(
      [
        '\\.sniptale-content-appearance-surface\\s+\\.sniptale-callout-preset-row\\s+',
        '\\.sniptale-glass-preset-item\\s*\\{[^}]*min-height:\\s*34px;[^}]*',
        'padding:\\s*2px\\s+34px\\s+2px\\s+8px;',
      ].join(''),
      's'
    );
    expect(calloutStylesheet).toMatch(calloutPresetItemPattern);
    expect(calloutStylesheet).toMatch(
      /\.sniptale-callout-preset-row\[data-has-actions='true'\]\s+\.sniptale-glass-preset-item\s*\{[^}]*padding-right:\s*40px;/s
    );
  });
});
