import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const stylesheet = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');
describe('check panel visual contract', () => {
  it('uses neutral primary and compact icon faces without command press scope', () => {
    expect(stylesheet).not.toContain('[data-command-press]');
    expect(stylesheet).toContain("button[data-check-primary='true']:enabled");
    expect(stylesheet).toContain('background: var(--sniptale-check-primary-face) !important;');
    expect(stylesheet).toContain('color: var(--sniptale-color-surface-panel) !important;');
    expect(stylesheet).toContain('button.sniptale-check-icon-button');
    expect(stylesheet).toContain(
      'border: 1px solid var(--sniptale-color-field-border) !important;'
    );
    expect(stylesheet).toContain('min-height: 28px !important;');
  });
  it('keeps scan primary hover and pressed faces neutral without layout motion', () => {
    expect(stylesheet).toContain(
      "button[data-check-primary='true']:enabled:is(:hover, :focus-visible, :active)"
    );
    expect(stylesheet).toContain("button[data-check-primary='true']:enabled:active");
    expect(stylesheet).toContain(
      'transition-property: background-color, border-color, color !important;'
    );
    expect(stylesheet).toContain('translate: none !important;');
    expect(stylesheet).toContain('box-shadow: none !important;');
  });
  it('keeps header and detail context actions in the existing scroll container', () => {
    expect(stylesheet).toContain('.sniptale-check-header');
    expect(stylesheet).toContain('position: sticky;');
    expect(stylesheet).toContain('top: calc(var(--sniptale-check-header-height) + 34px)');
    expect(stylesheet).not.toContain('overflow-y: auto');
  });
});
