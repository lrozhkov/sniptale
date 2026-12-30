import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { expect, it } from 'vitest';

import { createTempRoot, writeFile, writeJson } from '../qa/test-support/test-helpers';

function fixture() {
  const root = createTempRoot('release-policy-');
  const policy = JSON.parse(fs.readFileSync('tooling/configs/ci/github-policy.json', 'utf8'));
  const tag = 'v1.2.3';
  const env = {
    PATH: `${root}${path.delimiter}${process.env.PATH}`,
    GIT_ALLOW_PROTOCOL: 'file',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GITHUB_REF_NAME: tag,
    GITHUB_REPOSITORY: 'test/repo',
    GITHUB_ACTOR: policy.releasePublisher,
    GITHUB_TRIGGERING_ACTOR: policy.releasePublisher,
  };
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args],
      {
        cwd: root,
        encoding: 'utf8',
        env,
      }
    ).trim();
  git('init', '-q', '-b', 'main');
  writeJson(root, 'package.json', { version: '1.2.3' });
  git('add', 'package.json');
  git('commit', '-qm', 'fixture');
  git('remote', 'add', 'origin', root);
  git('tag', '-a', tag, '-m', 'synthetic');
  const commit = git('rev-parse', 'HEAD');
  const sha = git('rev-parse', `refs/tags/${tag}`);
  const ref = { ref: `refs/tags/${tag}`, object: { type: 'tag', sha } };
  const object = {
    sha,
    tag,
    verification: { verified: true },
    object: { type: 'commit', sha: commit },
  };
  // Only the local Git operations are real. The API fixtures supply the signature verdict.
  const gh = writeFile(
    root,
    'gh',
    `#!/bin/sh
test "$1" = api || exit 1
exec cat "$2.json"
`
  );
  fs.chmodSync(gh, 0o700);
  const api = (resource: string, value: unknown) =>
    writeJson(root, `repos/test/repo/${resource}.json`, value);
  api(`git/ref/tags/${tag}`, ref);
  api(`git/tags/${sha}`, object);
  api('rulesets', [{ name: policy.releaseTagRuleset.name, id: 1 }]);
  api('rulesets/1', policy.releaseTagRuleset);
  api('immutable-releases', { enabled: true });
  const run = (recheck = false, change = {}) =>
    spawnSync(
      process.execPath,
      [path.resolve('tooling/ci/release-policy.mjs'), ...(recheck ? ['--recheck'] : [])],
      { cwd: root, env: { ...env, GITHUB_SHA: commit, ...change }, encoding: 'utf8' }
    );
  return { api, root, run, git, commit, tag, object, ref };
}

it('checks the exact signed tag and immutable publisher authority again before writing', () => {
  const { run, api, root, tag, object, commit } = fixture();
  const admission = run();
  expect(admission.status, admission.stderr).toBe(0);
  expect(JSON.parse(admission.stdout)).toMatchObject({ tag, commit, verified: true });
  const checked = run(true);
  expect(checked.status, checked.stderr).toBe(0);
  expect(run(true, { GITHUB_TRIGGERING_ACTOR: 'unexpected' }).stderr).toContain('not authorized');
  expect(run(true, { GITHUB_REF_NAME: 'v1.2.4' }).stderr).toContain('package version');
  writeJson(root, '.tmp/ci-release-admission.json', {
    ...JSON.parse(admission.stdout),
    tagObjectSha: 'a'.repeat(40),
  });
  expect(run(true).stderr).toContain('authority changed');
  api('immutable-releases', { enabled: false });
  expect(run(true).stderr).toContain('immutability');
  api(`git/tags/${object.sha}`, { ...object, verification: { verified: false } });
  expect(run(true).stderr).toContain('verify tag signature');
});

it('refuses mismatched tags, commits, verification and indirect targets before admission', () => {
  const { run, api, object, tag, root, ref } = fixture();
  const endpoint = `git/tags/${object.sha}`;
  expect(run(false, { GITHUB_SHA: 'b'.repeat(40) }).stderr).toContain('workflow commit');
  api(endpoint, { ...object, verification: { verified: false } });
  expect(run().stderr).toContain('verify tag signature');
  api(endpoint, { ...object, tag: 'v2.0.0' });
  expect(run().stderr).toContain('Remote tag identity');
  api(endpoint, { ...object, object: { type: 'tag', sha: object.sha } });
  expect(run().stderr).toContain('directly to a commit');
  api(`git/ref/tags/${tag}`, { ...ref, object: { type: 'commit', sha: object.object.sha } });
  expect(run().stderr).toContain('not annotated');
  expect(fs.existsSync(path.join(root, '.tmp/ci-release-admission.json'))).toBe(false);
});
