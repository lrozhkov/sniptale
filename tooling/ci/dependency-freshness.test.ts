import fs from 'node:fs';

import { expect, it } from 'vitest';

import selectelPolicy from '../configs/ci/selectel-runner.json';
import {
  createDependencyFreshnessReport,
  createDependencyRefreshPlan,
} from './dependency-freshness.mjs';

const expectedLockRoots = [
  'package-lock.json',
  'tooling/configs/ci/npm/package-lock.json',
  'tooling/configs/ci/playwright/package-lock.json',
  'tooling/test/mutation/package-lock.json',
];

it('classifies every repository-owned npm lock root exactly once', () => {
  const plan = createDependencyRefreshPlan();
  expect(plan.npmLockRoots.map(({ file }) => file)).toEqual(expectedLockRoots);
  expect(new Set(plan.npmLockRoots.map(({ file }) => file)).size).toBe(expectedLockRoots.length);
  for (const lock of plan.npmLockRoots) {
    expect(lock.lockfileVersion).toBe(3);
    expect(lock.sha256).toMatch(/^[a-f0-9]{64}$/u);
  }
});

it('binds every external Action SHA to the selected-Action policy', () => {
  const plan = createDependencyRefreshPlan();
  const policy = JSON.parse(fs.readFileSync('tooling/configs/ci/github-policy.json', 'utf8'));
  for (const pin of plan.actionPins) {
    expect(pin.commit).toMatch(/^[a-f0-9]{40}$/u);
    expect(pin.refreshUrl).toBe(
      `https://github.com/${pin.action.split('/').slice(0, 2).join('/')}/releases`
    );
  }
  const thirdPartyPins = plan.actionPins
    .filter(({ action }) => !action.startsWith('actions/') && !action.startsWith('github/'))
    .map(({ action, commit }) => `${action}@${commit}`)
    .sort();
  expect(thirdPartyPins).toEqual([...policy.actions.selected.patterns_allowed].sort());
});

it('covers every manually refreshed container, tool and runner authority', () => {
  const plan = createDependencyRefreshPlan();
  expect(plan.toolchainAuthorities.map(({ id }) => id)).toEqual([
    'node-runtime-and-qa-image',
    'openstack-controller-image-and-python-lock',
    'debian-snapshot',
    'playwright-and-browser-assets',
    'codeql-bundle',
    'osv-scanner',
    'gitleaks',
    'actionlint',
    'github-actions-runner',
    'openstack-controller-requirements',
  ]);
  expect(
    plan.toolchainAuthorities.find(({ id }) => id === 'playwright-and-browser-assets')?.current
  ).toMatchObject({ version: expect.any(String), assets: expect.any(Array) });
  const runner = plan.toolchainAuthorities.find(({ id }) => id === 'github-actions-runner');
  expect(runner?.current).toEqual(selectelPolicy.runner);
  expect(runner?.current).toMatchObject({
    version: expect.any(String),
    sha256: expect.stringMatching(/^[a-f0-9]{64}$/u),
  });
});

it('is a deterministic read-only operator plan with no mutation owner', () => {
  const first = createDependencyRefreshPlan();
  const second = createDependencyRefreshPlan();
  expect(first).toEqual(second);
  expect(first.mutationAuthority).toBe('operator-only');
  expect(first.digest).toMatch(/^[a-f0-9]{64}$/u);

  const source = fs.readFileSync('tooling/ci/dependency-freshness.mjs', 'utf8');
  expect(source).not.toMatch(/child_process|spawnSync|execFile|https\.request|\bgh\b.*\bapi\b/u);
  expect(source).not.toMatch(/writeFile|appendFile|renameSync|unlinkSync|rmSync|mkdirSync/u);
});

const old = '2026-11-01T00:00:00.000Z';
const cutoff = '2026-12-22T23:59:59.999Z';
const tooNew = '2026-12-23T00:00:00.000Z';
const asOf = '2026-12-29';
const afterWindow = Date.parse('2027-01-03T00:00:00Z');

function metadata(name: string, time: Record<string, string>) {
  const versions = Object.fromEntries(
    Object.keys(time).map((version) => [version, { name, version, deprecated: '' }])
  );
  return { name, time, versions };
}

function rootDependency(name: string) {
  const plan = createDependencyRefreshPlan();
  return plan.npmLockRoots[0].dependencies.find((entry) => entry.name === name)!;
}

it('selects stable npm releases at the UTC cutoff once per upstream and alias line', async () => {
  const native = rootDependency('@typescript/native');
  const major = Number(native.current.split('.')[0]);
  const eligible = `${major}.999.10`;
  const compiler = metadata('typescript', {
    [native.current]: old,
    [eligible]: cutoff,
    [`${major}.999.9`]: old,
    [`${major}.999.11`]: tooNew,
    [`${major}.999.12`]: old,
    [`${major}.999.13-rc.0`]: old,
    [`${major + 1}.0.0`]: old,
  });
  compiler.versions[`${major}.999.12`]!.deprecated = 'Withdrawn';
  const shim = rootDependency('typescript');
  const calls: string[] = [];
  let active = 0;
  let peak = 0;
  const fetchImpl = async (input: string | URL) => {
    const url = decodeURIComponent(String(input));
    calls.push(url);
    peak = Math.max(peak, ++active);
    await Promise.resolve();
    active--;
    if (url.endsWith('/typescript')) return Response.json(compiler);
    if (url.endsWith('/@typescript/typescript6')) {
      return Response.json(metadata(shim.upstreamName, { [shim.current]: old }));
    }
    return new Response(null, { status: 503 });
  };
  const report = await createDependencyFreshnessReport(process.cwd(), {
    fetchImpl,
    asOf,
    now: afterWindow,
  });
  expect(report.publishedThrough).toBe(cutoff);
  expect(report.npmLockRoots[0].dependencies).toContainEqual(
    expect.objectContaining({ ...native, latest: eligible, status: 'update-available' })
  );
  const copies = report.npmLockRoots.flatMap((lock) =>
    lock.dependencies.filter((entry) => entry.name === 'typescript')
  );
  expect(copies).toHaveLength(2);
  for (const copy of copies) expect(copy.status).toBe('current');
  expect(calls).toContain('https://registry.npmjs.org/@typescript/typescript6');
  expect(new Set(calls).size).toBe(calls.length);
  expect(peak).toBeLessThanOrEqual(4);
  expect(report.npmLockRoots[0].dependencies).toContainEqual(
    expect.objectContaining({ name: '@sniptale/platform', status: 'upstream-unverifiable' })
  );
});

it('does not advance the clock or claim freshness from missing npm evidence', async () => {
  const vite = rootDependency('vite');
  const ai = rootDependency('ai');
  const responses = new Map([
    ['vite', metadata('vite', { [vite.current]: old, '100.0.0': cutoff })],
    ['ai', metadata('ai', { [ai.current]: old, '100.0.0': '2026-02-30T00:00:00Z' })],
    ['ws', metadata('ws', { '1.0.0': old })],
    ['dompurify', metadata('other-package', { '1.0.0': old })],
  ]);
  const report = await createDependencyFreshnessReport(process.cwd(), {
    asOf,
    now: Date.parse('2026-12-29T23:59:59.998Z'),
    fetchImpl: async (url: string) => {
      const name = url.split('/').at(-1)!;
      if (name === 'fabric') throw new Error('private response body');
      return Response.json(responses.get(name) ?? {});
    },
  });
  expect(report.publishedThrough).toBe('2026-12-22T23:59:59.998Z');
  expect(JSON.stringify(report)).not.toContain('private response body');
  const dependencies = report.npmLockRoots[0].dependencies;
  expect(dependencies).toContainEqual(
    expect.objectContaining({ name: 'vite', latest: vite.current, status: 'current' })
  );
  for (const name of ['ai', 'ws', 'dompurify', 'fabric', 'vitest']) {
    expect(dependencies).toContainEqual(expect.objectContaining({ name, status: 'check-failed' }));
  }
});

function release(tag_name: string, published_at = old) {
  return { tag_name, published_at, draft: false, prerelease: false };
}

it('separates GitHub action and bundle tags across pages and resolves SHA-only pins', async () => {
  const plan = createDependencyRefreshPlan();
  const pin = plan.actionPins.find((item) => item.action === 'github/codeql-action/upload-sarif')!;
  const bundle = plan.toolchainAuthorities.find((item) => item.id === 'codeql-bundle')!;
  const repo = 'https://api.github.com/repos/github/codeql-action';
  const calls: string[] = [];
  const report = await createDependencyFreshnessReport(process.cwd(), {
    asOf,
    now: afterWindow,
    fetchImpl: async (url: string) => {
      if (!url.startsWith(repo)) return new Response(null, { status: 503 });
      calls.push(url);
      if (url.includes('/tags?')) {
        return Response.json([
          { name: 'v4', commit: { sha: pin.commit } },
          { name: 'v4.1.0', commit: { sha: pin.commit } },
        ]);
      }
      if (url.includes('page=2')) {
        return Response.json([
          release('v4.1.0'),
          release(`codeql-bundle-v${bundle.current.version}`),
        ]);
      }
      return Response.json(
        [
          release('v4.2.0', cutoff),
          release('v4.3.0', tooNew),
          { ...release('v6.0.0'), draft: true },
          { ...release('v5.0.0'), prerelease: true },
          release('codeql-bundle-v99.0.0', tooNew),
        ],
        { headers: { link: `<${repo}/releases?per_page=100&page=2>; rel="next"` } }
      );
    },
  });
  expect(calls).toHaveLength(3);
  expect(report.actionPins).toContainEqual(
    expect.objectContaining({
      action: pin.action,
      current: '4.1.0',
      latest: '4.2.0',
      status: 'update-available',
    })
  );
  expect(report.toolchainAuthorities).toContainEqual(
    expect.objectContaining({ id: bundle.id, latest: bundle.current.version, status: 'current' })
  );
  expect(report.actionPins).toContainEqual(
    expect.objectContaining({ action: 'coverallsapp/github-action', status: 'check-failed' })
  );
});

it('refuses partial GitHub pages and unverified pins without losing independent results', async () => {
  const plan = createDependencyRefreshPlan();
  const cache = plan.actionPins.find((item) => item.action === 'actions/cache/save')!;
  const calls: string[] = [];
  const report = await createDependencyFreshnessReport(process.cwd(), {
    now: afterWindow,
    fetchImpl: async (url: string) => {
      calls.push(url);
      if (url.includes('actions/cache/')) {
        if (url.includes('/tags?')) {
          return Response.json([{ name: cache.declaredVersion, commit: { sha: cache.commit } }]);
        }
        if (url.includes('page=2')) return new Response(null, { status: 429 });
        return Response.json([release(cache.declaredVersion!)], {
          headers: { link: `<${url.replace('&page=1', '&page=2')}>; rel="next"` },
        });
      }
      if (url.includes('actions/setup-node/')) return Response.json([]);
      if (url.includes('/osv-scanner/')) return Response.json([release('v99.0.0', '')]);
      return new Response(null, { status: 503 });
    },
  });
  expect(report.actionPins).toContainEqual(
    expect.objectContaining({ action: 'actions/cache/save', detail: 'HTTP 429' })
  );
  const snapshots = report.actionPins.filter((item) => item.action.startsWith('actions/cache/'));
  expect(snapshots).toHaveLength(2);
  for (const pin of snapshots) expect(pin.status).toBe('check-failed');
  expect(new Set(calls).size).toBe(calls.length);
  expect(report.actionPins).toContainEqual(
    expect.objectContaining({ action: 'actions/setup-node', status: 'upstream-unverifiable' })
  );
  expect(report.toolchainAuthorities).toContainEqual(
    expect.objectContaining({ id: 'osv-scanner', status: 'check-failed' })
  );
  expect(report.toolchainAuthorities).toContainEqual(
    expect.objectContaining({ id: 'debian-snapshot', status: 'upstream-unverifiable' })
  );
});

it('rejects invalid calendar cutoffs before fetching any metadata', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    return Response.json({});
  };
  await expect(
    createDependencyFreshnessReport(process.cwd(), { asOf: '2026-02-29', fetchImpl })
  ).rejects.toThrow('Invalid UTC timestamp');
  expect(calls).toBe(0);
});

it('rejects incomplete HTTP data and a release tag bound to a different commit', async () => {
  const plan = createDependencyRefreshPlan();
  const pin = plan.actionPins.find((item) => item.action === 'actions/setup-node')!;
  const vite = rootDependency('vite');
  const data = metadata('vite', { [vite.current]: old });
  const report = await createDependencyFreshnessReport(process.cwd(), {
    now: afterWindow,
    fetchImpl: async (url: string) => {
      if (url.endsWith('/vite')) return Response.json(data, { status: 206 });
      if (url.includes('actions/setup-node/')) {
        return url.includes('/tags?')
          ? Response.json([{ name: pin.declaredVersion, commit: { sha: '0'.repeat(40) } }])
          : Response.json([release(pin.declaredVersion!)]);
      }
      return new Response(null, { status: 503 });
    },
  });
  expect(report.npmLockRoots[0].dependencies).toContainEqual(
    expect.objectContaining({ name: 'vite', status: 'check-failed', detail: 'HTTP 206' })
  );
  expect(report.actionPins).toContainEqual(
    expect.objectContaining({ action: pin.action, status: 'upstream-unverifiable' })
  );
});
