import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const commandPressStylesheet = readFileSync(
  new URL('./command-press.css', import.meta.url),
  'utf8'
);

describe('command-press focus contract', () => {
  it('uses the neutral focus-ring token without !important or orange accent on :focus-visible', () => {
    const focusPattern = new RegExp(
      "button\\[data-command-press\\]:focus-visible:not\\(\\[data-focus-restoration='pointer'\\]\\)" +
        ':where\\([\\s\\S]*?\\)\\s*\\{[^}]*\\}',
      'u'
    );
    const focusRule = commandPressStylesheet.match(focusPattern)?.[0];

    expect(focusRule).toBeTruthy();
    expect(focusRule).toContain(
      'outline: 2px solid var(--sniptale-command-focus-ring-color, var(--sniptale-color-focus-ring));'
    );
    expect(focusRule).not.toContain('--sniptale-color-accent');
    expect(focusRule).not.toContain('!important');
  });

  it('suppresses focus rings in pointer modality across Light DOM and Shadow DOM', () => {
    expect(commandPressStylesheet).toContain(
      "[data-sniptale-input-modality='pointer'] button[data-command-press]:focus-visible"
    );
    expect(commandPressStylesheet).toContain(
      ":host([data-sniptale-input-modality='pointer']) button[data-command-press]:focus-visible"
    );
    expect(commandPressStylesheet).toContain(
      "button[data-command-press][data-focus-restoration='pointer']:focus-visible"
    );
  });
});
