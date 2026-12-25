import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const overlaysCountdownStylesheet = readFileSync(
  new URL('./countdown.css', import.meta.url),
  'utf8'
);

describe('overlays.countdown contract', () => {
  it('keeps the full countdown toast shell on the canonical overlay owner', () => {
    expect(overlaysCountdownStylesheet).toContain('.sniptale-countdown-toast-container {');
    expect(overlaysCountdownStylesheet).toContain('.sniptale-countdown-toast {');
    expect(overlaysCountdownStylesheet).toContain('.sniptale-countdown-cancel {');
    expect(overlaysCountdownStylesheet).toContain('.sniptale-countdown-cancel:focus-visible {');
  });

  it('owns the pulse animation used by ProductCountdownToast', () => {
    expect(overlaysCountdownStylesheet).toContain('.sniptale-pulse {');
    expect(overlaysCountdownStylesheet).toContain('@keyframes numberPulse');
    expect(overlaysCountdownStylesheet).toContain('@media (prefers-reduced-motion: reduce)');
  });

  it('uses the same opaque canvas-backed surface and shared tokens as regular toast feedback', () => {
    expect(overlaysCountdownStylesheet).toContain(
      'var(--sniptale-color-surface-canvas) 94%,\n    var(--sniptale-color-accent) 6%'
    );
    expect(overlaysCountdownStylesheet).not.toContain('var(--sniptale-color-surface-panel) 97%');
    expect(overlaysCountdownStylesheet).toContain('border-radius: var(--sniptale-radius-md);');
    expect(overlaysCountdownStylesheet).toContain('font-family: var(--sniptale-font-interface);');
    expect(overlaysCountdownStylesheet).toContain('width: var(--sniptale-control-height);');
    expect(overlaysCountdownStylesheet).toContain('border-radius: var(--sniptale-control-radius);');
    expect(overlaysCountdownStylesheet).not.toContain('0 0 14px');
    expect(overlaysCountdownStylesheet).not.toContain('inset 0 1px 0');
  });
});
