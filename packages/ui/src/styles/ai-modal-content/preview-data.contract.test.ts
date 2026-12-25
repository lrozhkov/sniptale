import { readFileSync } from 'node:fs';

import { expect, it } from 'vitest';

const previewDataStylesheet = readFileSync(new URL('./preview-data.css', import.meta.url), 'utf8');

it('uses a tinted field with a contrasting accent mark for both checkbox states', () => {
  expect(previewDataStylesheet).toContain('.sniptale-checkbox:is(:checked, :indeterminate)');
  expect(previewDataStylesheet).toContain(
    'var(--sniptale-color-accent) 14%, var(--sniptale-color-field)'
  );
  expect(previewDataStylesheet).toContain('border: solid var(--sniptale-color-accent);');
  expect(previewDataStylesheet).not.toContain(
    '.sniptale-ai-modal-adopted .sniptale-checkbox:checked'
  );
});
