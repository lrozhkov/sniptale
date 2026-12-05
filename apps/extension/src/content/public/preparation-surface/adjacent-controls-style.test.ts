import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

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

  expect(source).toContain("):focus-visible:not([data-focus-restoration='pointer']) {");
  expect(source).toContain('2px solid var(--sniptale-color-focus-ring)');
  expect(source).toContain("[data-sniptale-input-modality='pointer'],");
  expect(source).toContain(":host([data-sniptale-input-modality='pointer']) {");
  expect(source).toContain('--sniptale-annotation-handle-focus-outline: none;');
  expect(source).toContain(
    "):is(:focus:not(:focus-visible), [data-focus-restoration='pointer']:focus-visible) {"
  );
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
