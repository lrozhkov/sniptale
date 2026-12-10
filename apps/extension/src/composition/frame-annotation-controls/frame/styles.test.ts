import { readFileSync } from 'node:fs';
import { parse, type AtRule, type Root, type Rule } from 'postcss';
import { describe, expect, it } from 'vitest';

const stylesheet = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');

type FlattenedRule = {
  selectors: string[];
  declarations: Array<{ prop: string; value: string; important: boolean }>;
};

function normalizeCssWhitespace(value: string): string {
  return value.replace(/\s+/gu, ' ').replace(/\(\s+/gu, '(').replace(/\s+\)/gu, ')').trim();
}

function composeNestedSelectors(
  parentSelectors: readonly string[],
  childSelectors: readonly string[]
): string[] {
  if (parentSelectors.length === 0) {
    return childSelectors.map(normalizeCssWhitespace);
  }
  const composed: string[] = [];
  for (const parent of parentSelectors) {
    for (const rawChild of childSelectors) {
      const child = normalizeCssWhitespace(rawChild);
      const selector = child.includes('&')
        ? child.replaceAll('&', () => parent)
        : `${parent} ${child}`;
      composed.push(normalizeCssWhitespace(selector));
    }
  }
  return composed;
}

function collectFlattenedRules(
  container: Root | Rule | AtRule,
  parentSelectors: readonly string[] = []
): FlattenedRule[] {
  const results: FlattenedRule[] = [];
  const directDeclarations: FlattenedRule['declarations'] = [];

  for (const node of container.nodes ?? []) {
    if (node.type === 'decl') {
      directDeclarations.push({
        prop: node.prop,
        value: normalizeCssWhitespace(node.value),
        important: node.important === true,
      });
    } else if (node.type === 'rule') {
      const selectors = composeNestedSelectors(parentSelectors, node.selectors);
      results.push(...collectFlattenedRules(node, selectors));
    } else if (node.type === 'atrule' && node.nodes) {
      if (node.name.toLowerCase().endsWith('keyframes')) continue;
      results.push(...collectFlattenedRules(node, parentSelectors));
    }
  }

  if (parentSelectors.length > 0 && directDeclarations.length > 0) {
    results.unshift({ selectors: [...parentSelectors], declarations: directDeclarations });
  }

  return results;
}

function expectRuleDeclarations(
  css: string,
  selector: string,
  declarations: Record<string, string>
) {
  const targetSelector = normalizeCssWhitespace(selector);
  const matchingRules = collectFlattenedRules(parse(css)).filter((rule) =>
    rule.selectors.includes(targetSelector)
  );
  if (matchingRules.length === 0) throw new Error(`Missing style rule: ${selector}`);
  const matchedDeclarations = matchingRules.flatMap((rule) => rule.declarations);
  for (const [prop, value] of Object.entries(declarations)) {
    expect(matchedDeclarations).toContainEqual(
      expect.objectContaining({ prop, value: normalizeCssWhitespace(value) })
    );
  }
}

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
    expectRuleDeclarations(
      stylesheet,
      [
        '.sniptale-frame-settings-popover.sniptale-content-popover--toolbar-menu',
        '.sniptale-content-popover-section + .sniptale-frame-decoration-section',
      ].join(' '),
      { 'border-top': '0' }
    );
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
    expectRuleDeclarations(
      stylesheet,
      [
        '.sniptale-content-appearance-surface',
        '.sniptale-frame-style-preset-row',
        '.sniptale-glass-preset-item',
      ].join(' '),
      { 'min-height': '34px', padding: '2px 34px 2px 8px' }
    );
    expect(stylesheet).not.toMatch(/\.sniptale-frame-settings-popover\s*\{[^}]*overflow-y:/s);
    expect(sharedStylesheet).toMatch(
      /\.sniptale-content-appearance-surface:has\(\.sniptale-popover-scroll-body\)\s*\{[^}]*overflow:\s*hidden;/s
    );
    expect(sharedStylesheet).not.toContain('.sniptale-glass-preset-list--scroll');
    expect(sharedStylesheet).toMatch(
      /\[data-popover-view-mode='picker'\]\s+\.sniptale-glass-preset-list\s*\{[^}]*max-height:\s*none;[^}]*overflow:\s*visible;/s
    );
    expectRuleDeclarations(
      sharedStylesheet,
      [
        ':is(',
        '.sniptale-frame-settings-popover, ',
        '.sniptale-callout-settings-popover, ',
        '.sniptale-step-badge-popover',
        ')',
        '.sniptale-content-appearance-surface',
        ' .sniptale-popover-scroll-body',
        " [data-ui='shared.annotation-template-query.controls']",
      ].join(''),
      {
        position: 'sticky',
        top: '0',
        'z-index': '2',
        background: 'var(--sniptale-color-surface-panel)',
      }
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
    expectRuleDeclarations(
      calloutStylesheet,
      [
        '.sniptale-content-appearance-surface',
        '.sniptale-callout-preset-row',
        '.sniptale-glass-preset-item',
      ].join(' '),
      { 'min-height': '34px', padding: '2px 34px 2px 8px' }
    );
    expect(calloutStylesheet).toMatch(
      /\.sniptale-callout-preset-row\[data-has-actions='true'\]\s+\.sniptale-glass-preset-item\s*\{[^}]*padding-right:\s*40px;/s
    );
  });
});
