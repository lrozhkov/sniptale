import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** Chrome accepts these three numeric components for a store update. */
export function productVersion(value) {
  const parts = typeof value === 'string' ? value.split('.') : [];
  if (
    parts.length !== 3 ||
    value === '0.0.0' ||
    parts.some((part) => !/^(?:0|[1-9]\d{0,4})$/u.test(part) || Number(part) > 65535)
  )
    throw Error('Expected a numeric product version X.Y.Z with components in 0..65535.');
  return value;
}

function checkout(root) {
  if (!existsSync(join(root, '.git'))) return null;
  // Read HEAD and the worktree together, without refreshing or locking the caller's index.
  const status = execFileSync(
    'git',
    ['--no-optional-locks', 'status', '--porcelain=v2', '--branch', '--no-ahead-behind'],
    { cwd: root, encoding: 'utf8' }
  );
  return {
    sha: /^# branch\.oid ([a-f0-9]{40})$/mu.exec(status)?.[1] ?? null,
    dirty: /^[12u?] /mu.test(status),
  };
}

/** The producing run owns this identity. Publishing and installing do not recompute it. */
export function buildIdentity(root, env = process.env) {
  const channel = env.SNIPTALE_NATIVE_CHANNEL ?? 'stable';
  if (!['stable', 'beta', 'dev'].includes(channel)) throw Error('Invalid SNIPTALE_NATIVE_CHANNEL');
  const { GITHUB_RUN_ID: id, GITHUB_RUN_NUMBER: number, GITHUB_RUN_ATTEMPT: attempt } = env;
  const ci =
    env.GITHUB_ACTIONS === 'true' || [id, number, attempt].some((value) => value !== undefined);
  const candidate = env.SNIPTALE_CANDIDATE_SHA ?? (ci ? env.GITHUB_SHA : undefined);
  const workspace = env.SNIPTALE_WORKSPACE_MODE;
  const git = checkout(root);
  const sha = git?.sha ?? candidate ?? null;
  const dirty = git?.dirty ?? workspace === 'local-workspace';
  if ((sha !== null && !/^[a-f0-9]{40}$/u.test(sha)) || (git && candidate && candidate !== sha))
    throw Error('Build commit does not match the candidate.');
  if (!ci) return { channel, sha, dirty, run: null };
  if (!sha || dirty || ![id, number, attempt].every((field) => /^[1-9]\d*$/u.test(field ?? '')))
    throw Error('CI requires a clean commit, run ID, number and attempt.');
  return { channel, sha, dirty, run: { id, number, attempt } };
}

export function buildLabel({ run, sha, dirty }) {
  const source = run ? `#${run.number}.${run.attempt}` : dirty ? 'local dirty' : 'local';
  return sha ? `${source} · ${sha.slice(0, 10)}` : source;
}
