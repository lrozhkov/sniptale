import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const css = readFileSync(new URL('./feedback.css', import.meta.url), 'utf8');

it('leaves confirmation spacing to its modal header, body and footer', () => {
  const shell = css.match(/\.sniptale-confirm-dialog\s*\{([^}]+)\}/)?.[1];
  const message = css.match(/\.sniptale-confirm-message\s*\{([^}]+)\}/)?.[1];
  expect(shell).toBeDefined();
  expect(shell).not.toMatch(/padding\s*:/);
  expect(shell).toContain('border: 1px solid var(--sniptale-control-edge);');
  expect(shell).toContain('border-radius: var(--sniptale-radius-md);');
  expect(shell).toContain('var(--sniptale-font-interface)');
  expect(message).toMatch(/margin:\s*0;/);
  expect(message).toContain('var(--sniptale-font-interface)');
});

it('uses shared control tokens for confirmation buttons and field containers', () => {
  const modal = readFileSync(new URL('../../ai-modal/shell.css', import.meta.url), 'utf8');
  expect(modal).toMatch(
    /\.sniptale-modal-footer-sm button\s*\{[^}]*height: var\(--sniptale-control-height\);/
  );
  expect(css).not.toMatch(/\.sniptale-confirm-(?:danger|cancel)/);
  expect(css).toContain('border-radius: var(--sniptale-control-radius);');
  expect(css).toContain('background: var(--sniptale-color-field);');
});
