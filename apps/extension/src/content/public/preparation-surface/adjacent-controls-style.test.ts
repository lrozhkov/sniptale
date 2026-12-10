import { readFileSync } from 'node:fs';
import { parse, type AtRule, type Root, type Rule } from 'postcss';
import { expect, it } from 'vitest';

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
  flattenedRules: readonly FlattenedRule[],
  selector: string,
  declarations: Record<string, string>
) {
  const targetSelector = normalizeCssWhitespace(selector);
  const matchingRules = flattenedRules.filter((rule) => rule.selectors.includes(targetSelector));
  if (matchingRules.length === 0) throw new Error(`Missing style rule: ${selector}`);
  const matchedDeclarations = matchingRules.flatMap((rule) => rule.declarations);
  for (const [prop, value] of Object.entries(declarations)) {
    expect(matchedDeclarations).toContainEqual(
      expect.objectContaining({ prop, value: normalizeCssWhitespace(value) })
    );
  }
}

it('keeps adjacent move and settings icons visually consistent', () => {
  const source = readFileSync(
    new URL(
      '../../../features/highlighter/frame-annotation/interaction/styles.css',
      import.meta.url
    ),
    'utf8'
  );

  for (const selector of [
    '.sniptale-callout-drag-handle > svg',
    '.sniptale-callout-settings-handle > svg',
    '.sniptale-step-badge-move-handle > svg',
    '.sniptale-step-badge-settings-handle > svg',
  ]) {
    expect(source).toContain(selector);
  }
  expect(source).toContain('width: 14px;');
  expect(source).toContain('height: 14px;');
  expect(source).toContain('stroke-width: 1.75;');
});

it('separates hover accent from neutral keyboard focus and suppresses pointer focus rings', () => {
  const source = readFileSync(
    new URL(
      '../../../features/highlighter/frame-annotation/interaction/styles.css',
      import.meta.url
    ),
    'utf8'
  );

  expect(source).toContain('.sniptale-callout-settings-handle:hover,');
  expect(source).toContain('.sniptale-step-badge-settings-handle:hover,');
  expect(source).toContain(".sniptale-step-badge-edit-handle[aria-pressed='true'] {");
  expect(source).toContain('border-color: var(--sniptale-color-accent) !important;');

  expect(source).not.toContain('.sniptale-callout-drag-handle:focus-visible,');
  expect(source).not.toContain('.sniptale-callout-settings-handle:focus-visible,');
  expect(source).not.toContain('.sniptale-step-badge-move-handle:focus-visible,');
  expect(source).not.toContain('.sniptale-step-badge-edit-handle:focus-visible,');
  expect(source).not.toContain('.sniptale-step-badge-settings-handle:focus-visible,');
  expect(source).not.toContain('.sniptale-callout-tail-handle:focus-visible,');
  expect(source).not.toContain('.sniptale-callout-title-toggle-handle:is(:hover, :focus-visible)');

  const annotationHandleSelector = [
    ':is(',
    [
      '.sniptale-callout-drag-handle',
      '.sniptale-callout-settings-handle',
      '.sniptale-callout-title-toggle-handle',
      '.sniptale-callout-delete-handle',
      '.sniptale-callout-tail-handle',
      '.sniptale-callout-tail-base-range-handle',
      '.sniptale-step-badge-move-handle',
      '.sniptale-step-badge-edit-handle',
      '.sniptale-step-badge-settings-handle',
      '.sniptale-step-badge-delete-handle',
    ].join(', '),
    ')',
  ].join('');
  const keyboardFocusSelector = `${annotationHandleSelector}:focus-visible:not([data-focus-restoration='pointer'])`;
  const suppressedFocusSelector = [
    annotationHandleSelector,
    ":is(:focus:not(:focus-visible), [data-focus-restoration='pointer']:focus-visible)",
  ].join('');
  const flattenedRules = collectFlattenedRules(parse(source));

  expectRuleDeclarations(flattenedRules, keyboardFocusSelector, {
    outline:
      'var(--sniptale-annotation-handle-focus-outline, 2px solid var(--sniptale-color-focus-ring))',
    'outline-offset': '2px',
  });
  expectRuleDeclarations(flattenedRules, "[data-sniptale-input-modality='pointer']", {
    '--sniptale-annotation-handle-focus-outline': 'none',
  });
  expectRuleDeclarations(flattenedRules, ":host([data-sniptale-input-modality='pointer'])", {
    '--sniptale-annotation-handle-focus-outline': 'none',
  });
  expectRuleDeclarations(flattenedRules, suppressedFocusSelector, {
    outline: 'none',
  });

  const keyboardFocusIndex = flattenedRules.findIndex((rule) =>
    rule.selectors.includes(keyboardFocusSelector)
  );
  const suppressedFocusIndex = flattenedRules.findIndex((rule) =>
    rule.selectors.includes(suppressedFocusSelector)
  );
  expect(suppressedFocusIndex).toBeGreaterThan(keyboardFocusIndex);
});

it('separates hover accent from neutral keyboard focus on frame handles in effects.css', () => {
  const source = readFileSync(new URL('./effects.css', import.meta.url), 'utf8');

  expect(source).toContain('.sniptale-frame-toolbar-trigger:hover,');
  expect(source).toContain('.sniptale-frame-quick-action:hover,');
  expect(source).toContain('.sniptale-callout-title-toggle-handle:hover {');
  expect(source).toContain(".sniptale-frame-quick-action[data-active='true']:hover {");

  expect(source).not.toContain('.sniptale-frame-toolbar-trigger:focus-visible,');
  expect(source).not.toContain('.sniptale-frame-quick-action:focus-visible,');
  expect(source).not.toContain('.sniptale-callout-title-toggle-handle:focus-visible {');
  expect(source).not.toContain(".sniptale-frame-quick-action[data-active='true']:focus-visible {");

  expect(source).toContain("):focus-visible:not([data-focus-restoration='pointer']) {");
  expect(source).toContain('2px solid var(--sniptale-color-focus-ring)');
  expect(source).toContain('--sniptale-frame-handle-focus-outline: none;');
});
