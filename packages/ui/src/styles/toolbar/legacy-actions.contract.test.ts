import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const legacyActionsStylesheet = readFileSync(
  new URL('./legacy-actions.css', import.meta.url),
  'utf8'
);

describe('toolbar-legacy-actions contract', () => {
  it('uses a neutral keyboard focus ring without accent border or shadow', () => {
    const baseFocusRule = legacyActionsStylesheet.match(
      /^\.sniptale-btn:focus-visible:not\(\[data-focus-restoration='pointer'\]\)\s*\{[^}]*\}/mu
    )?.[0];
    expect(baseFocusRule).toBeTruthy();
    expect(baseFocusRule).toContain('outline: 2px solid var(--sniptale-color-focus-ring);');
    expect(baseFocusRule).toContain('box-shadow: none;');
    expect(baseFocusRule).not.toContain('var(--sniptale-color-accent)');
    expect(baseFocusRule).not.toContain('var(--sniptale-color-border-accent-strong)');
  });

  it('suppresses focus rings in pointer modality for Light DOM and Shadow DOM', () => {
    expect(legacyActionsStylesheet).toContain(
      "[data-sniptale-input-modality='pointer'] .sniptale-btn:focus-visible"
    );
    expect(legacyActionsStylesheet).toContain(
      ":host([data-sniptale-input-modality='pointer']) .sniptale-btn:focus-visible"
    );
    expect(legacyActionsStylesheet).toContain(
      ".sniptale-btn[data-focus-restoration='pointer']:focus-visible"
    );
    expect(legacyActionsStylesheet).toContain(
      ".sniptale-toolbar-root .sniptale-btn[data-focus-restoration='pointer']:focus"
    );
  });

  it('does not duplicate toolbar button chrome owned by toolbar-shell/button.css', () => {
    expect(legacyActionsStylesheet).not.toContain('.sniptale-toggle');
    expect(legacyActionsStylesheet).not.toContain('.sniptale-state-lock');
    expect(legacyActionsStylesheet).not.toContain('.sniptale-btn-danger');
    expect(legacyActionsStylesheet).not.toContain('.sniptale-btn-ai');
  });
});
