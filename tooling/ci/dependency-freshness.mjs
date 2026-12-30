import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CONFIG_PATH = 'tooling/configs/ci/dependency-freshness.json';
const POLICY_PATH = 'tooling/configs/ci/github-policy.json';
const TOOLCHAIN_PATH = 'tooling/configs/ci/toolchain.lock.json';
const RUNNER_PATH = 'tooling/configs/ci/selectel-runner.json';
const SHA_PIN = /^[a-f0-9]{40}$/u;

function readJson(root, relativePath) {
  return JSON.parse(fs.readFileSync(path.join(root, relativePath), 'utf8'));
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function discoverFiles(root, relativeDirectory, predicate) {
  const absoluteDirectory = path.join(root, relativeDirectory);
  if (!fs.existsSync(absoluteDirectory)) return [];
  return fs
    .readdirSync(absoluteDirectory, { withFileTypes: true })
    .flatMap((entry) => {
      const relativePath = path.posix.join(relativeDirectory, entry.name);
      if (entry.isDirectory()) return discoverFiles(root, relativePath, predicate);
      return entry.isFile() && predicate(relativePath) ? [relativePath] : [];
    })
    .sort();
}

function discoverNpmLockRoots(root) {
  function visit(relativeDirectory) {
    return fs
      .readdirSync(path.join(root, relativeDirectory || '.'), { withFileTypes: true })
      .flatMap((entry) => {
        const relativePath = path.posix.join(relativeDirectory, entry.name);
        if (entry.isDirectory()) {
          if (['.git', '.tmp', 'node_modules'].includes(entry.name)) return [];
          return visit(relativePath);
        }
        return entry.isFile() && entry.name === 'package-lock.json' ? [relativePath] : [];
      });
  }
  return visit('').sort();
}

function parseActionPins(root) {
  const pins = new Map();
  const actionFiles = [
    ...discoverFiles(root, '.github/workflows', (file) => /\.ya?ml$/u.test(file)),
    ...discoverFiles(root, '.github/actions', (file) => /\.ya?ml$/u.test(file)),
  ].sort();
  for (const file of actionFiles) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    for (const sourceLine of source.split('\n')) {
      let line = sourceLine.trimStart();
      if (line.startsWith('-')) line = line.slice(1).trimStart();
      if (!line.startsWith('uses:')) continue;
      const [referencePart, commentPart = ''] = line.slice('uses:'.length).split('#', 2);
      const reference = referencePart.trim().split(/\s/u, 1)[0];
      const declaredVersion = commentPart.trim().split(/\s/u, 1)[0] || null;
      if (reference.startsWith('./') || reference.startsWith('docker://')) continue;
      const separator = reference.lastIndexOf('@');
      if (separator < 1) throw new Error(`External Action is not pinned: ${file}: ${reference}`);
      const action = reference.slice(0, separator);
      const commit = reference.slice(separator + 1);
      if (!SHA_PIN.test(commit)) {
        throw new Error(`External Action must use a full commit SHA: ${file}: ${reference}`);
      }
      const existing = pins.get(action);
      if (existing && existing.commit !== commit) {
        throw new Error(`External Action has multiple pinned commits: ${action}`);
      }
      pins.set(action, {
        action,
        commit,
        declaredVersion: declaredVersion ?? existing?.declaredVersion ?? null,
        refreshUrl: `https://github.com/${action.split('/').slice(0, 2).join('/')}/releases`,
      });
    }
  }
  return [...pins.values()].sort((left, right) => left.action.localeCompare(right.action));
}

function assertSelectedActionPolicy(actionPins, policy) {
  if (
    policy.actions.allowed_actions !== 'selected' ||
    policy.actions.sha_pinning_required !== true ||
    policy.actions.selected.github_owned_allowed !== true ||
    policy.actions.selected.verified_allowed !== false
  ) {
    throw new Error('GitHub Action policy must retain selected Actions with full SHA pinning.');
  }
  const usedThirdParty = actionPins
    .filter(({ action }) => !action.startsWith('actions/') && !action.startsWith('github/'))
    .map(({ action, commit }) => `${action}@${commit}`)
    .sort();
  const allowedThirdParty = [...policy.actions.selected.patterns_allowed].sort();
  if (JSON.stringify(usedThirdParty) !== JSON.stringify(allowedThirdParty)) {
    throw new Error('External Action pins and the selected-Action allowlist are out of sync.');
  }
}

function resolveFragment(value, fragment) {
  return fragment.split('.').reduce((current, key) => current?.[key], value);
}

function readAuthority(root, authority, cachedJson) {
  const [file, fragment] = authority.owner.split('#');
  const value = fragment ? resolveFragment(cachedJson.get(file), fragment) : null;
  const bytes = fs.readFileSync(path.join(root, file));
  if (fragment && (value === undefined || value === null)) {
    throw new Error(`Freshness authority is missing: ${authority.owner}`);
  }
  return {
    ...authority,
    current: fragment ? value : { sha256: sha256(bytes) },
  };
}

function rootDependencies(lock) {
  const rootPackage = lock.packages?.[''] ?? {};
  const names = new Set([
    ...Object.keys(rootPackage.dependencies ?? {}),
    ...Object.keys(rootPackage.devDependencies ?? {}),
    ...Object.keys(rootPackage.optionalDependencies ?? {}),
  ]);
  return [...names].sort().map((name) => {
    const installed = lock.packages?.[`node_modules/${name}`];
    return { name, upstreamName: installed?.name ?? name, current: installed?.version ?? null };
  });
}

// The maintenance workflow runs this file without installing project dependencies.
const STABLE = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/u;
const compareVersions = new Intl.Collator('en', { numeric: true }).compare;
const UNVERIFIABLE = 'upstream-unverifiable';

class MetadataError extends Error {}

function timestamp(value) {
  if (typeof value !== 'string') throw new MetadataError('Missing publication timestamp.');
  const time = Date.parse(value);
  const normalized = value.replace(/:(\d{2})Z$/u, ':$1.000Z');
  if (!Number.isFinite(time) || new Date(time).toISOString() !== normalized) {
    throw new MetadataError('Invalid UTC timestamp.');
  }
  return time;
}

function publicationCutoff(root, asOf, now) {
  const config = fs.readFileSync(path.join(root, '.npmrc'), 'utf8');
  const policy = /^min-release-age=([1-9]\d*)$/mu.exec(config);
  if (!policy) throw new Error('Missing minimum release age.');
  const end = asOf === undefined ? now : timestamp(`${asOf}T23:59:59.999Z`);
  return Math.min(end, now) - Number(policy[1]) * 86_400_000;
}

function selectRelease(current, releases, cutoff) {
  let latest;
  let found = false;
  for (const { version, publishedAt, deprecated } of releases) {
    if (compareVersions(version, current) < 0) continue;
    if (version === current) found = true;
    if (deprecated || timestamp(publishedAt) > cutoff) continue;
    if (!latest || compareVersions(version, latest.version) > 0) latest = { version, publishedAt };
  }
  if (!found) throw new MetadataError('Locked version missing from upstream metadata.');
  if (!latest) return { status: UNVERIFIABLE, detail: 'No eligible release at or above the lock.' };
  return {
    status: latest.version === current ? 'current' : 'update-available',
    current,
    latest: latest.version,
    publishedAt: latest.publishedAt,
  };
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function* npmReleases({ name, upstreamName, current }, data) {
  if (data?.name !== upstreamName || !isRecord(data.versions) || !isRecord(data.time)) {
    throw new MetadataError('Incomplete npm package metadata.');
  }
  // An alias names a particular compiler line, even when the registry publishes other majors.
  const aliasPrefix = name === upstreamName ? '' : `${current.split('.')[0]}.`;
  const versions = new Set([...Object.keys(data.versions), ...Object.keys(data.time)]);
  const latest = data['dist-tags']?.latest;
  if (typeof latest === 'string') versions.add(latest);
  for (const version of versions) {
    if (!STABLE.test(version) || !version.startsWith(aliasPrefix)) continue;
    if (compareVersions(version, current) < 0) continue;
    const entry = data.versions[version];
    if (entry?.name !== upstreamName || entry.version !== version) {
      throw new MetadataError('Missing or inconsistent npm version metadata.');
    }
    yield { version, publishedAt: data.time[version], deprecated: entry.deprecated };
  }
}

async function request(fetchImpl, url) {
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(30_000) });
  if (response.status !== 200) throw new MetadataError(`HTTP ${response.status}`);
  return response;
}

function githubRepository(item) {
  if (item.action) return item.action.split('/').slice(0, 2).join('/');
  return item.current?.url?.match(
    /^https:\/\/github\.com\/([^/]+\/[^/]+)\/releases\/download\//u
  )?.[1];
}

async function githubPages(fetchImpl, repository, resource) {
  const endpoint = `https://api.github.com/repos/${repository}/${resource}?per_page=100`;
  const result = [];
  for (let page = 1; ; page++) {
    const response = await request(fetchImpl, `${endpoint}&page=${page}`);
    const entries = await response.json();
    if (!Array.isArray(entries) || (page > 1 && !entries.length)) {
      throw new MetadataError('Incomplete GitHub page.');
    }
    for (const entry of entries) {
      const tag = resource === 'tags' ? entry?.name : entry?.tag_name;
      if (typeof tag !== 'string' || !tag) throw new MetadataError('Missing GitHub tag.');
      result.push({
        tag,
        sha: entry.commit?.sha,
        draft: entry.draft,
        prerelease: entry.prerelease,
        publishedAt: entry.published_at,
      });
    }
    const links = response.headers.get('link');
    if (!links || !/rel="?next\b/iu.test(links)) return result;
    // GitHub can use a numeric repository ID in Link. Only accept the next page number.
    const next = /<([^>]+)>;\s*rel="?next\b/iu.exec(links)?.[1];
    if (!next || new URL(next).searchParams.get('page') !== String(page + 1)) {
      throw new MetadataError('Invalid GitHub pagination.');
    }
  }
}

function githubVersion(tag, bundle = false) {
  const version = bundle ? tag.slice('codeql-bundle-v'.length) : tag.replace(/^v/u, '');
  if (bundle && !tag.startsWith('codeql-bundle-v')) return undefined;
  return STABLE.test(version) ? version : undefined;
}

function pinnedVersion(pin, tags) {
  const versions = tags
    .filter(
      ({ sha, tag }) => sha === pin.commit && (!pin.declaredVersion || tag === pin.declaredVersion)
    )
    .map(({ tag }) => githubVersion(tag))
    .filter(Boolean);
  return versions.length === 1 ? versions[0] : undefined;
}

function* githubReleases(releases, bundle) {
  for (const entry of releases) {
    const version = githubVersion(entry.tag, bundle);
    if (!version || entry.draft === true || entry.prerelease === true) continue;
    if (entry.draft !== false || entry.prerelease !== false) {
      throw new MetadataError('Missing GitHub release status.');
    }
    yield { version, publishedAt: entry.publishedAt };
  }
}

function recordFailure(row, error) {
  row.status = 'check-failed';
  // Fetch and JSON errors can include untrusted response fragments in their messages.
  row.detail = error instanceof MetadataError ? error.message : 'Upstream lookup failed.';
}

async function probeGroup(rows, load, select) {
  if (!rows.length) return;
  let data;
  try {
    data = await load();
  } catch (error) {
    for (const row of rows) recordFailure(row, error);
    return;
  }
  for (const row of rows) {
    try {
      Object.assign(row, select(row, data));
    } catch (error) {
      recordFailure(row, error);
    }
  }
}

function npmChecks(plan, fetchImpl, cutoff) {
  const dependencies = plan.npmLockRoots.flatMap((lock) => lock.dependencies);
  const groups = Map.groupBy(dependencies, (row) => row.upstreamName);
  return Array.from(groups, ([name, rows]) => async () => {
    for (const row of rows) {
      if (!row.current || !STABLE.test(row.current)) row.status = UNVERIFIABLE;
    }
    const url = `https://registry.npmjs.org/${encodeURIComponent(name)}`;
    await probeGroup(
      rows.filter((row) => !row.status),
      async () => (await request(fetchImpl, url)).json(),
      (row, data) => selectRelease(row.current, npmReleases(row, data), cutoff)
    );
  });
}

function githubChecks(plan, fetchImpl, cutoff) {
  const groups = Map.groupBy([...plan.actionPins, ...plan.toolchainAuthorities], githubRepository);
  return Array.from(groups, ([repository, rows]) => async () => {
    if (!repository) {
      for (const row of rows) row.status = UNVERIFIABLE;
      return;
    }
    const releases = githubPages(fetchImpl, repository, 'releases');
    await probeGroup(
      rows.filter((row) => !row.action),
      () => releases,
      (row, data) =>
        selectRelease(row.current.version, githubReleases(data, row.id === 'codeql-bundle'), cutoff)
    );
    await probeGroup(
      rows.filter((row) => row.action),
      async () => ({
        data: await releases,
        tags: await githubPages(fetchImpl, repository, 'tags'),
      }),
      (pin, { data, tags }) => {
        const current = pinnedVersion(pin, tags);
        if (!current)
          return { status: UNVERIFIABLE, detail: 'No single stable tag matches the pin.' };
        return selectRelease(current, githubReleases(data, false), cutoff);
      }
    );
  });
}

/** Read one snapshot per upstream, retaining at most four full metadata responses at a time. */
export async function createDependencyFreshnessReport(
  root = process.cwd(),
  { fetchImpl = globalThis.fetch, asOf = undefined, now = Date.now() } = {}
) {
  if (typeof fetchImpl !== 'function') throw new Error('Dependency freshness requires fetch.');
  const cutoff = publicationCutoff(root, asOf, now);
  const { digest: planDigest, ...plan } = createDependencyRefreshPlan(root);
  const checks = [...npmChecks(plan, fetchImpl, cutoff), ...githubChecks(plan, fetchImpl, cutoff)];
  const pending = checks.values();
  async function worker() {
    for (const check of pending) await check();
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  const report = {
    ...plan,
    artifactKind: 'sniptale-read-only-dependency-freshness-report',
    planDigest,
    publishedThrough: new Date(cutoff).toISOString(),
  };
  return { ...report, digest: sha256(JSON.stringify(report)) };
}

function assertContainerProjections(root, toolchain) {
  const qaDockerfile = fs.readFileSync(path.join(root, 'tooling/ci/Dockerfile'), 'utf8');
  const controllerDockerfile = fs.readFileSync(
    path.join(root, 'tooling/ci/selectel/Dockerfile.controller'),
    'utf8'
  );
  if (!qaDockerfile.startsWith(`FROM ${toolchain.node.image}\n`)) {
    throw new Error('QA Docker base is not the exact toolchain-lock projection.');
  }
  if (!controllerDockerfile.startsWith(`FROM ${toolchain.openstackController.image}\n`)) {
    throw new Error('Controller Docker base is not the exact toolchain-lock projection.');
  }
  for (const url of [toolchain.debian.archiveUrl, toolchain.debian.securityArchiveUrl]) {
    if (!qaDockerfile.includes(url))
      throw new Error(`Debian snapshot projection is missing: ${url}`);
  }
}

export function createDependencyRefreshPlan(root = process.cwd()) {
  const config = readJson(root, CONFIG_PATH);
  const policy = readJson(root, POLICY_PATH);
  const toolchain = readJson(root, TOOLCHAIN_PATH);
  const runnerPolicy = readJson(root, RUNNER_PATH);
  if (config.schemaVersion !== 1) throw new Error('Unsupported dependency freshness schema.');

  const discoveredLocks = discoverNpmLockRoots(root);
  const configuredLocks = [...config.npmLockRoots].sort();
  if (JSON.stringify(discoveredLocks) !== JSON.stringify(configuredLocks)) {
    throw new Error('npm lock-root inventory drifted; classify every lock root exactly once.');
  }

  const actionPins = parseActionPins(root);
  assertSelectedActionPolicy(actionPins, policy);
  assertContainerProjections(root, toolchain);
  const cachedJson = new Map([
    [TOOLCHAIN_PATH, toolchain],
    [RUNNER_PATH, runnerPolicy],
  ]);
  const toolchainAuthorities = config.toolchainAuthorities.map((authority) =>
    readAuthority(root, authority, cachedJson)
  );
  const npmLockRoots = configuredLocks.map((file) => {
    const lock = readJson(root, file);
    return {
      file,
      lockfileVersion: lock.lockfileVersion,
      rootName: lock.packages?.['']?.name ?? lock.name ?? null,
      sha256: sha256(fs.readFileSync(path.join(root, file))),
      dependencies: rootDependencies(lock),
    };
  });
  const plan = {
    schemaVersion: 1,
    artifactKind: 'sniptale-read-only-dependency-refresh-plan',
    mutationAuthority: 'operator-only',
    npmLockRoots,
    actionPins,
    toolchainAuthorities,
    operatorChecklist: [
      'Review upstream release notes and compatibility before changing any locked identity.',
      'Regenerate each affected lock with its canonical package manager or lock owner.',
      'Update an external Action SHA, version comment and selected-Action allowlist atomically.',
      'Verify download checksums, OCI digests, platforms and lock projections before proof.',
      'Submit dependency changes through the normal QA and reviewed release process.',
    ],
  };
  return { ...plan, digest: sha256(JSON.stringify(plan)) };
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : null;
if (invokedPath === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length && !args[0].startsWith('--as-of='))) {
    throw new Error('Usage: dependency-freshness.mjs [--as-of=YYYY-MM-DD]');
  }
  const asOf = args[0]?.slice('--as-of='.length);
  const report = await createDependencyFreshnessReport(process.cwd(), { asOf });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}
