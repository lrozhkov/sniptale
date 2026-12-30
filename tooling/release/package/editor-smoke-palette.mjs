import assert from 'node:assert/strict';

/** A replacement Settings frame may review the draft but cannot replay Apply. */
export function assertRecoveredPalette({ input, panel, selected, attempts }) {
  assert.equal(input, '#12');
  assert.equal(panel, '#F8FCF8');
  assert.equal(selected, 'true');
  assert.equal(attempts, 0);
}

/** A second editor sees only the selected profiles, including their color bases. */
export function assertPaletteProjection(projection, accent = '#17654C') {
  assert.deepEqual(projection, {
    schemaVersion: 2,
    light: { selected: 'nature', overrides: { nature: { accent, legacy: true } } },
    dark: { selected: 'sniptale', overrides: {} },
  });
}
