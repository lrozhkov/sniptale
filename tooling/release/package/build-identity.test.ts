import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { buildIdentity, buildLabel } from './build-identity.mjs';

it('displays the producing run and attempt, with a short candidate SHA only', () => {
  const root = mkdtempSync(join(tmpdir(), 'sniptale-identity-'));
  const sha = '0123456789'.repeat(4);
  const env = {
    SNIPTALE_CANDIDATE_SHA: sha,
    GITHUB_SHA: 'a'.repeat(40),
    GITHUB_RUN_ID: '1234567890123456789',
    GITHUB_RUN_NUMBER: '12',
    GITHUB_RUN_ATTEMPT: '3',
    UNRELATED: 'other',
  };
  try {
    const build = buildIdentity(root, env);
    expect(build).toEqual({
      sha,
      dirty: false,
      channel: 'stable',
      run: { id: env.GITHUB_RUN_ID, number: '12', attempt: '3' },
    });
    expect(buildLabel(build)).toBe('#12.3 · 0123456789');
    expect(buildLabel(buildIdentity(root, {}))).toBe('local');
    expect(
      buildLabel(
        buildIdentity(root, {
          SNIPTALE_CANDIDATE_SHA: sha,
          SNIPTALE_WORKSPACE_MODE: 'local-workspace',
        })
      )
    ).toBe('local dirty · 0123456789');
    for (const patch of [
      { GITHUB_RUN_ATTEMPT: '0' },
      { GITHUB_RUN_ID: 'x' },
      { GITHUB_RUN_NUMBER: '' },
      { SNIPTALE_CANDIDATE_SHA: 'short' },
      { SNIPTALE_NATIVE_CHANNEL: 'unpacked' },
      { SNIPTALE_WORKSPACE_MODE: 'local-workspace' },
    ])
      expect(() => buildIdentity(root, { ...env, ...patch })).toThrow();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
