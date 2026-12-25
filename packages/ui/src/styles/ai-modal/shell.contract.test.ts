import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const aiModalShellStylesheet = readFileSync(new URL('./shell.css', import.meta.url), 'utf8');

describe('ai-modal shell contract', () => {
  it('keeps modal chrome and layout on the shell owner with borderless header and footer', () => {
    expect(aiModalShellStylesheet).toContain('.sniptale-modal-backdrop {');
    expect(aiModalShellStylesheet).toContain('.sniptale-modal {');
    expect(aiModalShellStylesheet).toContain('border: 1px solid var(--sniptale-control-edge);');
    expect(aiModalShellStylesheet).toContain('border-radius: var(--sniptale-radius-md);');
    expect(aiModalShellStylesheet).toContain('.sniptale-modal-header {');
    expect(aiModalShellStylesheet).toContain('.sniptale-modal-body {');
    expect(aiModalShellStylesheet).toContain('.sniptale-modal-footer {');
    expect(aiModalShellStylesheet).toContain('.sniptale-modal-field-surface {');
    expect(aiModalShellStylesheet).not.toContain('border-bottom:');
    expect(aiModalShellStylesheet).not.toContain('border-top:');
  });

  it('keeps modal close chrome and title sizing on the shell owner', () => {
    expect(aiModalShellStylesheet).toContain('.sniptale-modal-title {');
    expect(aiModalShellStylesheet).toContain('.sniptale-modal-close {');
    expect(aiModalShellStylesheet).toContain('.sniptale-modal-close-sm {');
    expect(aiModalShellStylesheet).toContain('var(--sniptale-font-interface)');
  });

  it('owns the compact alertdialog confirmation surface and action tones', () => {
    expect(aiModalShellStylesheet).toContain(
      ".sniptale-modal:is([role='alertdialog'], [role='alertdialog'] *)"
    );
    expect(aiModalShellStylesheet).toContain('min-width: 80px;');
    expect(aiModalShellStylesheet).toContain('height: var(--sniptale-control-height);');
    expect(aiModalShellStylesheet).toContain('border-radius: var(--sniptale-control-radius);');
    expect(aiModalShellStylesheet).toContain("[data-command-tone='secondary']");
    expect(aiModalShellStylesheet).toContain("[data-command-tone='danger']");
    expect(aiModalShellStylesheet).toContain("[data-confirm-tone='primary']");
    expect(aiModalShellStylesheet).toContain("[data-confirm-tone='danger']");
  });

  it('does not add a decorative accent strip above modal headers', () => {
    expect(aiModalShellStylesheet).not.toContain('.sniptale-modal-accent');
  });
});
