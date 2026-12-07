import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createReleaseControlOccurrences } from '../qa/composition/catalog/release-occurrences.mjs';
import {
  collectCiProofResults,
  collectCiReleaseResults,
  collectFreshProductionBuildStep,
  resolveCiCandidateDiff,
  resolveCiHarnessTestPlan,
} from './qa-composition.mjs';
import { createCiProductControlOccurrences } from './product-control-policy.mjs';
import { createTrustedControlMatrix } from './trusted-control-matrix.mjs';
import {
  createTempRoot,
  initGitRepo,
  runGit as runFixtureGit,
  withCwd,
  writeFile,
} from '../qa/test-support/test-helpers';

beforeEach(() => vi.stubEnv('SNIPTALE_BASE_SHA', undefined));
afterEach(() => vi.unstubAllEnvs());

const FAST_ADMISSION = {
  artifactKind: 'sniptale-fast-proof-admission',
  outcome: 'admitted',
  proofSemanticDigest: `sha256:${'1'.repeat(64)}`,
  proofManifestDigest: `sha256:${'2'.repeat(64)}`,
  sourceRunRecord: '.tmp/qa-observability/runs/2026-09-01/proof.json',
  sourceRunLog: '.tmp/qa-logs/2026-09-01/proof.log',
};

const releaseDelta = () => ({
  steps: [
    { label: 'Build', status: 'ok' as const },
    { label: 'Release archive', status: 'ok' as const },
  ],
});

function createCandidateGitRunner(stdout: string, comparisonRevision = 'b'.repeat(40)) {
  return (args: string[]) => ({
    skipped: false,
    status: 0,
    stderr: '',
    stdout:
      args[0] === 'rev-parse'
        ? 'false\n'
        : args[0] === 'merge-base'
          ? `${comparisonRevision}\n`
          : stdout,
  });
}

function gitOutput(root: string, ...args: string[]) {
  return execFileSync(process.platform === 'win32' ? 'git.exe' : 'git', args, {
    cwd: root,
    encoding: 'utf8',
  }).trim();
}

it('assigns full product tests, coverage, and harness tests to Fast proof', async () => {
  let harnessFinished = false;
  const productProofCollector = vi.fn(async () => ({
    steps: [{ label: 'Oxlint', status: 'ok' as const }],
  }));
  const auditCollector = vi
    .fn(async () => ({
      steps: [{ label: 'Full product coverage', status: 'ok' as const }],
    }))
    .mockImplementationOnce(async () => {
      expect(harnessFinished).toBe(true);
      return { steps: [{ label: 'Full product coverage', status: 'ok' as const }] };
    });
  const harnessTestCollector = vi.fn(async () => {
    harnessFinished = true;
    return { label: 'Harness unit tests', status: 'ok' as const };
  });
  const productionBuildCollector = vi.fn(() => ({
    label: 'Production build',
    status: 'ok' as const,
  }));

  const result = await collectCiProofResults({
    productProofCollector,
    auditCollector,
    harnessTestCollector,
    productionBuildCollector,
  });

  expect(result.steps.map(({ label }) => label)).toEqual([
    'Oxlint',
    'Unit tests',
    'Harness unit tests',
    'Production build',
    'Full product coverage',
  ]);
  expect(result.steps.find(({ label }) => label === 'Unit tests')?.detail).toContain(
    'shared-execution=full-product-test-proof'
  );
  expect(auditCollector).toHaveBeenCalledWith({
    profileId: 'pr',
    session: undefined,
  });
  expect(harnessTestCollector).toHaveBeenCalledWith(
    expect.objectContaining({ full: true, reason: 'candidate base unavailable' })
  );
});

it.each([
  ['product', 'failed'],
  ['product', 'blocked'],
  ['harness', 'failed'],
  ['harness', 'blocked'],
  ['build', 'failed'],
  ['build', 'blocked'],
])('rejects a %s prerequisite with status %s before audit execution', async (owner, status) => {
  const auditCollector = vi.fn();
  const writeLog = vi.fn();
  const output = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  const errorOutput = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  const step = (kind: string, label: string) => ({
    label,
    status: owner === kind ? status : 'ok',
    detail: owner === kind ? 'prerequisite failure detail' : '',
    stderr: owner === kind ? 'prerequisite failure detail' : '',
  });
  try {
    await expect(
      collectCiProofResults({
        session: { writeLog },
        scopeResolver: () => ({ targetFiles: [] }),
        productProofCollector: async () => ({ steps: [step('product', 'Oxlint')] }),
        harnessTestCollector: async () => step('harness', 'Harness unit tests'),
        productionBuildCollector: () => step('build', 'Production build'),
        auditCollector,
      })
    ).rejects.toThrow('CI prerequisites failed. Audit and full product coverage did not run.');
    expect(auditCollector).not.toHaveBeenCalled();
    expect(writeLog.mock.calls.flat().join('')).toContain('prerequisite failure detail');
    const diagnostics = status === 'blocked' ? output : errorOutput;
    expect(diagnostics.mock.calls.flat().join('')).toContain('prerequisite failure detail');
  } finally {
    output.mockRestore();
    errorOutput.mockRestore();
  }
});

it('waits for every successful prerequisite before starting audit', async () => {
  let finishBuild!: (value: { label: string; status: string }) => void;
  const build = new Promise<{ label: string; status: string }>((resolve) => {
    finishBuild = resolve;
  });
  const auditCollector = vi.fn(async () => ({
    steps: [{ label: 'Full product coverage', status: 'ok' }],
  }));
  const pending = collectCiProofResults({
    scopeResolver: () => ({ targetFiles: [] }),
    productProofCollector: async () => ({ steps: [{ label: 'Oxlint', status: 'ok' }] }),
    harnessTestCollector: async () => ({ label: 'Harness unit tests', status: 'ok' }),
    productionBuildCollector: () => build,
    auditCollector,
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(auditCollector).not.toHaveBeenCalled();
  finishBuild({ label: 'Production build', status: 'ok' });
  await pending;
  expect(auditCollector).toHaveBeenCalledOnce();
});

it('uses affected harness closure for product-only candidates and full harness for control changes', () => {
  const base = 'a'.repeat(40);
  const productPlan = resolveCiHarnessTestPlan(
    { mode: 'full-suite' },
    {
      environment: { SNIPTALE_BASE_SHA: base },
      gitRunner: createCandidateGitRunner('M\0apps/extension/src/background/index.ts\0'),
    }
  );
  expect(productPlan).toMatchObject({
    full: false,
    reason: 'product-only candidate affected closure',
  });

  expect(
    resolveCiHarnessTestPlan(
      { mode: 'full-suite' },
      {
        environment: { SNIPTALE_BASE_SHA: base },
        gitRunner: createCandidateGitRunner('M\0tooling/ci/qa-composition.mjs\0'),
      }
    )
  ).toMatchObject({ full: true, reason: 'CI/tooling control changed' });
});

it('does not schedule harness tests for a baseline composition-only candidate', () => {
  const plan = resolveCiHarnessTestPlan(
    { mode: 'full-suite' },
    {
      environment: { SNIPTALE_BASE_SHA: 'a'.repeat(40) },
      gitRunner: createCandidateGitRunner('M\0tooling/configs/qa/quality-baseline.json\0'),
    }
  );

  expect(plan).toMatchObject({ full: false, relatedFiles: [] });
});

it.each([
  ['deleted input', 'D\0apps/extension/src/removed.ts\0'],
  ['type-changed input', 'T\0tooling/ci/qa-composition.mjs\0'],
  ['renamed input', 'R100\0apps/extension/src/old.ts\0apps/extension/src/new.ts\0'],
])('forces full harness for a %s whose affected closure is not sound', (_name, stdout) => {
  expect(
    resolveCiHarnessTestPlan(
      {},
      {
        environment: { SNIPTALE_BASE_SHA: 'a'.repeat(40) },
        gitRunner: createCandidateGitRunner(stdout),
      }
    )
  ).toMatchObject({ full: true, reason: 'candidate deletion, rename, or type change' });
});

it.each(['tooling/qa/line\nbreak.test.ts', 'tooling/qa/tab\tname.test.ts'])(
  'preserves a NUL-delimited hostile harness path: %s',
  (file) => {
    expect(
      resolveCiHarnessTestPlan(
        {},
        {
          environment: { SNIPTALE_BASE_SHA: 'a'.repeat(40) },
          gitRunner: createCandidateGitRunner(`M\0${file}\0`),
        }
      )
    ).toMatchObject({ full: true, reason: 'CI/tooling control changed' });
  }
);

it('uses one merge-base authority for candidate paths and deleted lineage', () => {
  const calls: string[][] = [];
  const comparisonRevision = 'c'.repeat(40);
  const result = resolveCiCandidateDiff({
    environment: { SNIPTALE_BASE_SHA: 'a'.repeat(40) },
    gitRunner: (args) => {
      calls.push(args);
      return createCandidateGitRunner(
        'M\0apps/extension/src/content/current.ts\0D\0apps/extension/src/content/removed.ts\0',
        comparisonRevision
      )(args);
    },
  });

  expect(result).toMatchObject({
    available: true,
    comparisonRevision,
    deletedFiles: ['apps/extension/src/content/removed.ts'],
  });
  expect(calls).toEqual([
    ['rev-parse', '--is-shallow-repository'],
    ['merge-base', 'a'.repeat(40), 'HEAD'],
    [
      'diff',
      '--name-status',
      '-z',
      '--find-renames',
      '--diff-filter=ACMRTD',
      `${comparisonRevision}..HEAD`,
    ],
  ]);
});

it('keeps an advanced base tip out of the candidate comparison tree', async () => {
  const root = createTempRoot('ci-candidate-advanced-base-');
  initGitRepo(root);
  writeFile(root, 'src/current.ts', 'export const current = 1;\n');
  writeFile(root, 'src/removed.ts', 'export const removed = 1;\n');
  runFixtureGit(root, 'add', '.');
  runFixtureGit(root, 'commit', '-m', 'common ancestor');
  const commonAncestor = gitOutput(root, 'rev-parse', 'HEAD');

  runFixtureGit(root, 'checkout', '-b', 'feature');
  writeFile(root, 'src/current.ts', 'export const current = 2;\n');
  fs.rmSync(`${root}/src/removed.ts`);
  runFixtureGit(root, 'add', '-A');
  runFixtureGit(root, 'commit', '-m', 'feature candidate');

  runFixtureGit(root, 'checkout', '-b', 'advanced-base', commonAncestor);
  writeFile(root, 'src/base-only.ts', 'export const baseOnly = true;\n');
  runFixtureGit(root, 'add', '.');
  runFixtureGit(root, 'commit', '-m', 'advance base');
  const advancedBase = gitOutput(root, 'rev-parse', 'HEAD');
  runFixtureGit(root, 'checkout', 'feature');

  const result = await withCwd(root, () =>
    resolveCiCandidateDiff({ environment: { SNIPTALE_BASE_SHA: advancedBase } })
  );

  expect(result).toMatchObject({
    available: true,
    candidateFiles: ['src/current.ts', 'src/removed.ts'],
    comparisonRevision: commonAncestor,
    deletedFiles: ['src/removed.ts'],
  });
});

it('compares exact base and candidate trees in the shallow PR launcher checkout', async () => {
  const source = createTempRoot('ci-shallow-source-');
  initGitRepo(source);
  writeFile(source, 'src/current.ts', 'export const current = 1;\n');
  writeFile(source, 'src/removed.ts', 'export const removed = 1;\n');
  writeFile(source, 'src/original.ts', 'export const renamed = true;\n');
  runFixtureGit(source, 'add', '.');
  runFixtureGit(source, 'commit', '-m', 'base');
  const ancestor = gitOutput(source, 'rev-parse', 'HEAD');
  writeFile(source, 'src/current.ts', 'export const current = 2;\n');
  fs.rmSync(`${source}/src/removed.ts`);
  fs.renameSync(`${source}/src/original.ts`, `${source}/src/renamed.ts`);
  writeFile(source, 'tooling/control.mjs', 'export const control = true;\n');
  runFixtureGit(source, 'add', '-A');
  runFixtureGit(source, 'commit', '-m', 'candidate');
  const candidate = gitOutput(source, 'rev-parse', 'HEAD');
  runFixtureGit(source, 'checkout', '--detach', ancestor);
  writeFile(source, 'src/base-only.ts', 'export const baseOnly = true;\n');
  runFixtureGit(source, 'add', '.');
  runFixtureGit(source, 'commit', '-m', 'advanced base');
  const base = gitOutput(source, 'rev-parse', 'HEAD');
  const checkout = createTempRoot('ci-shallow-candidate-');
  initGitRepo(checkout);
  runFixtureGit(
    checkout,
    'fetch',
    '--depth=1',
    pathToFileURL(source).href,
    `${candidate}:refs/sniptale/candidate`,
    `${base}:refs/sniptale/base`
  );
  runFixtureGit(checkout, 'checkout', '--detach', candidate);
  expect(gitOutput(checkout, 'rev-parse', '--is-shallow-repository')).toBe('true');
  await withCwd(checkout, () => {
    const environment = { SNIPTALE_BASE_SHA: base };
    expect(resolveCiCandidateDiff({ environment })).toEqual({
      available: true,
      comparisonRevision: base,
      candidateFiles: [
        'src/base-only.ts',
        'src/current.ts',
        'src/original.ts',
        'src/removed.ts',
        'src/renamed.ts',
        'tooling/control.mjs',
      ],
      deletedFiles: ['src/base-only.ts', 'src/removed.ts'],
      requiresFullHarness: true,
    });
    expect(resolveCiHarnessTestPlan({}, { environment }).full).toBe(true);
    expect(() =>
      resolveCiCandidateDiff({ environment: { SNIPTALE_BASE_SHA: 'f'.repeat(40) } })
    ).toThrow();
  });
});

it('rejects malformed shallow metadata without treating it as complete history', () => {
  expect(() =>
    resolveCiCandidateDiff({
      environment: { SNIPTALE_BASE_SHA: 'a'.repeat(40) },
      gitRunner: () => ({ skipped: false, status: 0, stderr: '', stdout: 'unknown\n' }),
    })
  ).toThrow('Malformed Git shallow repository status.');
});

it('allows an explicit periodic proof to force the full harness', () => {
  expect(
    resolveCiHarnessTestPlan(
      {},
      { environment: { SNIPTALE_CI_FULL_HARNESS: '1' }, gitRunner: vi.fn() }
    )
  ).toEqual({ full: true, relatedFiles: [], reason: 'explicit periodic/full proof' });
});

it('requires an admitted exact Fast proof and runs only the release delta', async () => {
  const releaseDeltaCollector = vi.fn(async () => releaseDelta());
  const auditCollector = vi.fn(async () => ({ steps: [] }));
  const result = await collectCiReleaseResults({
    fastProofAdmission: FAST_ADMISSION,
    releaseDeltaCollector,
    auditCollector,
  });

  expect(result.executionMode).toBe('admitted-fast-proof');
  expect(result.steps).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ label: 'Fast proof reuse', status: 'ok' }),
      expect.objectContaining({ label: 'Oxlint', status: 'inherited' }),
      expect.objectContaining({
        label: 'Production build',
        status: 'inherited',
      }),
      expect.objectContaining({ label: 'Build', status: 'ok' }),
      expect.objectContaining({ label: 'Release archive', status: 'ok' }),
    ])
  );
  expect(result.steps.map(({ label }) => label)).not.toContain('Unit tests');

  await expect(collectCiReleaseResults({ releaseDeltaCollector, auditCollector })).rejects.toThrow(
    'requires an admitted exact Fast proof'
  );
});

it('fails closed when the release-only result closure is incomplete', async () => {
  await expect(
    collectCiReleaseResults({
      fastProofAdmission: FAST_ADMISSION,
      releaseDeltaCollector: async () => ({
        steps: [{ label: 'Build', status: 'ok' as const }],
      }),
      auditCollector: async () => ({ steps: [] }),
    })
  ).rejects.toThrow('Missing release-only control result: Release archive');
});

it('inherits the exact audit controls already owned by Fast proof', async () => {
  const auditCollector = vi.fn(async () => ({
    steps: [
      { label: 'Full product coverage', status: 'ok' as const },
      { label: 'npm audit', status: 'ok' as const },
    ],
  }));
  const result = await collectCiReleaseResults({
    fastProofAdmission: FAST_ADMISSION,
    releaseDeltaCollector: async () => releaseDelta(),
    auditCollector,
  });

  expect(auditCollector).toHaveBeenCalledWith({
    profileId: 'release',
    reusedControlIds: ['full-product-coverage', 'ast-grep', 'knip', 'jscpd'],
    session: undefined,
  });
  expect(result.steps.find(({ label }) => label === 'Full product coverage')).toMatchObject({
    status: 'inherited',
  });
  expect(result.steps.find(({ label }) => label === 'npm audit')).toMatchObject({ status: 'ok' });
});

it('keeps the trusted phase orchestrator and control matrix aligned with policy', () => {
  const admission = JSON.parse(
    fs.readFileSync('tooling/configs/ci/trusted-admission-policy.json', 'utf8')
  );
  const containerCommand = fs.readFileSync('tooling/ci/container-command.mjs', 'utf8');
  for (const lane of ['proof', 'release']) {
    for (const phase of admission.lanes[lane].freshPhases) {
      expect(containerCommand, `${lane}:${phase}`).toContain(`'${phase}'`);
    }
  }

  const occurrences = createReleaseControlOccurrences();
  const proof = createTrustedControlMatrix('proof');
  const release = createTrustedControlMatrix('release');
  const proofIds = new Set(createCiProductControlOccurrences('proof').map(({ id }) => id));
  const releaseIds = new Set(createCiProductControlOccurrences('release').map(({ id }) => id));
  for (const { id } of occurrences) {
    if (proofIds.has(id) && !proof.allowedSkipped.includes(id)) {
      expect(proof.requiredPassed).toContain(id);
    }
    if (releaseIds.has(id) && !release.allowedSkipped.includes(id)) {
      expect([...release.requiredPassed, ...release.requiredInherited]).toContain(id);
    }
  }
  expect(proof.requiredPassed).toContain('qa.rule.full-product-coverage');
  expect(release.requiredInherited).toContain('qa.rule.full-product-coverage');
});

it('keeps infrastructure exceptions fail-fast', async () => {
  const auditCollector = vi.fn();
  await expect(
    collectCiReleaseResults({
      fastProofAdmission: FAST_ADMISSION,
      releaseDeltaCollector: async () => {
        throw new Error('worker result envelope is unavailable');
      },
      auditCollector,
    })
  ).rejects.toThrow('worker result envelope is unavailable');
  expect(auditCollector).not.toHaveBeenCalled();
});

it('runs the browser UI proof against the fresh release artifact', () => {
  const commandRunner = vi.fn(() => ({ status: 0, stdout: '', stderr: '' }));
  const { label, status } = collectFreshProductionBuildStep({ commandRunner });

  expect({ label, status }).toEqual({
    label: 'Production build',
    status: 'ok',
  });
  expect(commandRunner.mock.calls).toEqual([
    [['run', 'build:release']],
    [
      ['run', 'qa:ui:release'],
      { env: { SNIPTALE_EXTENSION_BUILD_DIR: 'dist', PLAYWRIGHT_HEADLESS: '1' } },
    ],
  ]);
});

it('does not open a stale release artifact after a failed build', () => {
  const commandRunner = vi.fn(() => ({ status: 1 }));
  expect(collectFreshProductionBuildStep({ commandRunner }).status).toBe('failed');
  expect(commandRunner.mock.calls).toEqual([[['run', 'build:release']]]);
});

it('fails CI production proof when a release UI browser check fails', () => {
  const commandRunner = vi
    .fn()
    .mockReturnValueOnce({ status: 0 })
    .mockReturnValueOnce({ status: 1, stderr: 'filter catalog is outside the viewport' });
  expect(collectFreshProductionBuildStep({ commandRunner })).toMatchObject({
    status: 'failed',
    summary: 'release UI browser proof failed',
    stderr: 'filter catalog is outside the viewport',
  });
});
it.each(['sync', 'async'])(
  'waits for owned proof collectors after a %s failure and preserves their diagnostics',
  async (kind) => {
    let finishHarness!: (value: {
      label: string;
      status: string;
      stdout: string;
      stderr: string;
    }) => void;
    const harness = new Promise<{
      label: string;
      status: string;
      stdout: string;
      stderr: string;
    }>((resolve) => {
      finishHarness = resolve;
    });
    const writeLog = vi.fn();
    const writes: string[] = [];
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation((value) => {
      writes.push(String(value));
      return true;
    });
    let finalized = false;
    const failure = new Error('product collection failed');
    try {
      const pending = collectCiProofResults({
        session: { writeLog },
        auditCollector: vi.fn(),
        productProofCollector:
          kind === 'sync'
            ? () => {
                throw failure;
              }
            : async () => {
                throw failure;
              },
        harnessTestCollector: () => harness,
        productionBuildCollector: () => ({ label: 'Production build', status: 'ok' }),
      }).catch((error) => {
        finalized = true;
        return error;
      });
      await new Promise<void>((resolve) => setImmediate(resolve));
      const finalizedBeforeHarness = finalized;
      finishHarness({
        label: 'Harness unit tests',
        status: 'failed',
        stdout: 'retained harness test failure',
        stderr: 'retained harness error',
      });
      const error = await pending;
      expect(finalizedBeforeHarness).toBe(false);
      expect(error).toBe(failure);
      expect(writes.join('')).toContain('retained harness test failure');
      const log = writeLog.mock.calls.flat().join('');
      expect(log).toContain(failure.message);
      expect(log).toContain('retained harness test failure');
      expect(log).toContain('retained harness error');
    } finally {
      stdout.mockRestore();
    }
  }
);

it('records an immediate exception before a later failure and retains both in the final error', async () => {
  const first = new Error('product collection failed');
  const second = new Error('harness collection failed later');
  let failHarness!: (error: Error) => void;
  const harness = new Promise<never>((_resolve, reject) => {
    failHarness = reject;
  });
  const writeLog = vi.fn();
  const build = vi.fn(() => ({ label: 'Production build', status: 'ok' }));
  let finalized = false;
  const pending = collectCiProofResults({
    session: { writeLog },
    auditCollector: vi.fn(),
    productProofCollector: () => {
      throw first;
    },
    harnessTestCollector: () => harness,
    productionBuildCollector: build,
  }).catch((failure) => {
    finalized = true;
    return failure;
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  const earlyLog = writeLog.mock.calls.flat().join('');
  const finalizedBeforeHarness = finalized;
  failHarness(second);
  const error = await pending;
  expect(build).toHaveBeenCalledOnce();
  expect(finalizedBeforeHarness).toBe(false);
  expect(earlyLog).toContain(first.message);
  expect(earlyLog).toContain('Production build');
  expect(earlyLog).not.toContain(second.message);
  expect(writeLog.mock.calls.flat().join('')).toContain(second.message);
  expect(error).toBeInstanceOf(AggregateError);
  expect(error.errors).toEqual([first, second]);
  expect(error.message).toContain(first.message);
  expect(error.message).toContain(second.message);
});
