import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const foundationStyles = readFileSync(new URL('./foundation.css', import.meta.url), 'utf8');

describe('shared focus ring styles', () => {
  it('uses the neutral shared focus token with pointer modality and restoration suppression', () => {
    expect(foundationStyles).toContain(
      ".sniptale-focus-ring:focus-visible:not([data-focus-restoration='pointer'])"
    );
    expect(foundationStyles).toContain(
      'outline: var(--sniptale-focus-ring-outline, 2px solid var(--sniptale-color-focus-ring));'
    );
    expect(foundationStyles).toContain("[data-sniptale-input-modality='pointer']");
    expect(foundationStyles).toContain(":host([data-sniptale-input-modality='pointer'])");
    expect(foundationStyles).toContain('--sniptale-focus-ring-outline: none;');
    expect(foundationStyles).toContain(
      '--sniptale-focus-ring-outline: 2px solid var(--sniptale-color-focus-ring);'
    );
    expect(foundationStyles).toContain("[data-focus-restoration='pointer']:focus-visible");
  });
});
