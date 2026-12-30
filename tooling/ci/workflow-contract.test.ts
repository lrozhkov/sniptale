import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

import { describe, expect, it } from 'vitest';
import YAML from 'yaml';

import { resultJobs } from './release-attempt.mjs';

type Permissions = Record<string, 'none' | 'read' | 'write'>;

interface WorkflowStep {
  'continue-on-error'?: boolean;
  shell?: string;
  'working-directory'?: string;
  env?: Record<string, unknown>;
  if?: string;
  name?: string;
  run?: string;
  uses?: string;
  with?: Record<string, unknown>;
}

interface WorkflowJob {
  'runs-on'?: string | string[];
  environment?: string;
  if?: string;
  name?: string;
  needs?: string | string[];
  permissions?: Permissions;
  secrets?: string;
  steps?: WorkflowStep[];
  uses?: string;
  with?: Record<string, unknown>;
}

interface Workflow {
  jobs: Record<string, WorkflowJob>;
  on: Record<string, unknown>;
  permissions?: Permissions;
}

const REPORTS = '.github/workflows/_additional-reports.yml';
const WORKFLOW_PATHS = [
  REPORTS,
  '.github/workflows/_canonical-proof.yml',
  '.github/workflows/pr.yml',
  '.github/workflows/prepare-version.yml',
  '.github/workflows/provenance.yml',
  '.github/workflows/provenance-finalize.yml',
  '.github/workflows/release.yml',
  '.github/workflows/selectel-maintenance.yml',
  '.github/workflows/selectel-smoke.yml',
] as const;

const CANONICAL = '.github/workflows/_canonical-proof.yml';
const PREPARE = '.github/workflows/prepare-version.yml';
const PR = '.github/workflows/pr.yml';
const PROVENANCE = '.github/workflows/provenance.yml';
const FINALIZE = '.github/workflows/provenance-finalize.yml';
const RELEASE = '.github/workflows/release.yml';
const MAINTENANCE = '.github/workflows/selectel-maintenance.yml';
const SMOKE = '.github/workflows/selectel-smoke.yml';
const REUSABLE_PROOF = './.github/workflows/_canonical-proof.yml';
const LOCKED_NODE_ACTION = '/.github/actions/setup-locked-node';
const LOCKED_NODE_ACTION_PATH = '.github/actions/setup-locked-node/action.yml';

function readSource(path: string) {
  return fs.readFileSync(path, 'utf8');
}

function readWorkflow(path: string) {
  return YAML.parse(readSource(path)) as Workflow;
}

function actionUses(workflow: Workflow) {
  return Object.values(workflow.jobs).flatMap((job) =>
    (job.steps ?? []).flatMap((step) => (step.uses === undefined ? [] : [step.uses]))
  );
}

function reusableUses(workflow: Workflow) {
  return Object.values(workflow.jobs).flatMap((job) => (job.uses === undefined ? [] : [job.uses]));
}

function expectExactPermissions(job: WorkflowJob, expected: Permissions) {
  expect(job.permissions ?? {}).toEqual(expected);
}

describe('split workflow topology', () => {
  it('keeps the proof and additional reports private to their callers', () => {
    const actual = fs
      .readdirSync('.github/workflows')
      .filter((file) => file.endsWith('.yml'))
      .map((file) => `.github/workflows/${file}`)
      .sort();
    expect(actual).toEqual([...WORKFLOW_PATHS].sort());

    const expectedTriggers: Record<string, string[]> = {
      [CANONICAL]: ['workflow_call'],
      [REPORTS]: ['workflow_call'],
      [PR]: ['pull_request_target'],
      [PREPARE]: ['workflow_dispatch'],
      [PROVENANCE]: ['schedule', 'workflow_dispatch'],
      [FINALIZE]: ['workflow_dispatch'],
      [RELEASE]: ['workflow_dispatch'],
      [MAINTENANCE]: ['schedule', 'workflow_dispatch'],
      [SMOKE]: ['workflow_dispatch'],
    };
    for (const path of WORKFLOW_PATHS) {
      const workflow = readWorkflow(path);
      expect(Object.keys(workflow.on).sort(), path).toEqual(expectedTriggers[path].sort());
      expect(workflow.on, path).not.toHaveProperty('push');
      expect(workflow.permissions, path).toEqual({ contents: 'read' });
    }
  });

  it('allows only the intended callers to invoke the canonical proof', () => {
    const callers = WORKFLOW_PATHS.flatMap((path) =>
      reusableUses(readWorkflow(path)).map((uses) => ({ path, uses }))
    );
    expect(callers).toEqual([
      { path: PR, uses: REUSABLE_PROOF },
      { path: PR, uses: './' + REPORTS },
      { path: PROVENANCE, uses: REUSABLE_PROOF },
      { path: PROVENANCE, uses: './' + REPORTS },
      { path: SMOKE, uses: REUSABLE_PROOF },
    ]);
    expect(readWorkflow(PR).jobs['canonical-proof'].with).toMatchObject({
      gate: 'fast',
    });
    expect(readWorkflow(PROVENANCE).jobs['canonical-proof'].with).toMatchObject({
      gate: 'release-provenance',
      release_diagnostic: '${{ inputs.diagnostic || false }}',
    });
    expect(readWorkflow(SMOKE).jobs['canonical-smoke'].with).toMatchObject({
      gate: 'selectel-smoke',
    });
  });

  it('keeps branch release diagnostics exact and non-publishing', () => {
    const provenance = readWorkflow(PROVENANCE);
    const canonical = readWorkflow(CANONICAL);
    const diagnosticInput = (
      provenance.on as {
        workflow_dispatch: { inputs: Record<string, Record<string, unknown>> };
      }
    ).workflow_dispatch.inputs.diagnostic;
    expect(diagnosticInput).toEqual({
      description: 'Run release checks on this branch without publication or attestation',
      required: false,
      default: false,
      type: 'boolean',
    });
    expect(provenance.jobs['canonical-proof'].if).toContain('inputs.diagnostic');
    expect(provenance.jobs['canonical-proof'].with).toMatchObject({
      gate: 'release-provenance',
      release_diagnostic: '${{ inputs.diagnostic || false }}',
    });
    expect(provenance.jobs['release-provenance-gate'].if).toContain('!inputs.diagnostic');
    expect(provenance.jobs['diagnostic-gate'].if).toContain('inputs.diagnostic');
    expect(provenance.jobs['attest-release']).toBeUndefined();
    expect(provenance.jobs['coverage-results'].if).toBe(
      "needs.release-provenance-gate.result == 'success'"
    );
    expect(canonical.jobs['qa-image'].if).toContain(
      "inputs.release_diagnostic && inputs.gate == 'release-provenance'"
    );
    expect(canonical.jobs['security-results'].if).toContain('!inputs.release_diagnostic');
    expect(canonical.jobs['publish-qa-image']).toBeUndefined();
    expect(canonical.jobs['release-provenance-gate'].if).toContain('!inputs.release_diagnostic');
    expect(canonical.jobs['release-diagnostic-gate'].if).toContain('inputs.release_diagnostic');
  });
});

describe('release workflow topology', () => {
  it('prepares only a patch on main through the existing version command', () => {
    const workflow = readWorkflow(PREPARE);
    expect(Object.keys(workflow.jobs)).toEqual(['prepare']);
    const job = workflow.jobs.prepare;
    expect(job.if).toBe("github.ref == 'refs/heads/main'");
    expect(job.permissions ?? workflow.permissions).toEqual({ contents: 'read' });
    const steps = job.steps ?? [];
    const step = steps.find((item) => item.name === 'Prepare version patch');
    expect(step?.env).toEqual({ RELEASE_VERSION: '${{ inputs.version }}' });
    expect(step?.run).toContain('npm run release:version -- "$RELEASE_VERSION"');
    expect(step?.run).not.toContain('${{');
    expect(step?.run).toContain('git diff --binary --full-index HEAD');
    expect(steps.at(-1)?.with).toMatchObject({
      name: 'version-${{ github.sha }}-${{ github.run_id }}-${{ github.run_attempt }}',
      path: '${{ runner.temp }}/version.patch',
      'if-no-files-found': 'error',
    });
    expect(readSource(PREPARE)).not.toMatch(/git push|npm publish|secrets\./u);
  });

  it('finalizes admitted proof without repeating canonical QA', () => {
    const finalizer = readWorkflow(FINALIZE);
    expect(Object.keys(finalizer.jobs)).toEqual(['finalize']);
    expect(finalizer.jobs.finalize.if).toBe("github.ref == 'refs/heads/main'");
    const steps = finalizer.jobs.finalize.steps ?? [];
    const publication = steps.map((step) => step.run ?? '').join('\n');
    expect(publication).toContain('post-proof-classifier.mjs');
    expect(publication).toContain('finalize-image-receipts.mjs');
    expect(publication).toContain('sniptale-qa:sha-${SOURCE_SHA}');
    expect(publication).toContain('sniptale-controller:sha-${SOURCE_SHA}');
    expect(publication.match(/immutable-image-tag\.mjs/gu)).toHaveLength(2);
    const releaseSubjects = steps.find((step) => step.name === 'Attest release assets');
    expect(releaseSubjects?.with).toMatchObject({
      'create-storage-record': false,
    });
    expect(String(releaseSubjects?.with?.['subject-path'])).toContain(
      'build/release-proof/release-assets/sniptale_*.zip'
    );
    for (const name of ['Attest build image', 'Attest controller image']) {
      expect(steps.find((step) => step.name === name)?.with).toMatchObject({
        'create-storage-record': false,
        'push-to-registry': true,
      });
    }
    const upload = steps.find((step) => step.uses?.startsWith('actions/upload-artifact@'));
    expect(upload?.with).toMatchObject({
      name:
        'release-finalized-assets-${{ steps.source.outputs.source-sha }}-' +
        '${{ github.run_id }}-${{ github.run_attempt }}',
      'if-no-files-found': 'error',
    });
    expect(String(upload?.with?.path)).toContain('finalizer-admission.json');
  });

  it('uses the same publication controls in both jobs even when the tag is older', () => {
    const { admission, publish } = readWorkflow(RELEASE).jobs;
    for (const job of [admission, publish]) {
      const steps = job.steps ?? [];
      const checkout = steps.findIndex((step) => step.name === 'Check out release controls');
      const setup = steps.findIndex(
        (step) => step.uses === './build/release-control/.github/actions/setup-locked-node'
      );
      expect(steps[checkout]?.with).toEqual({
        ref: '${{ github.sha }}',
        path: 'build/release-control',
        'persist-credentials': false,
      });
      expect(setup).toBeGreaterThan(checkout);
      expect(steps[setup]?.with).toEqual({ 'repository-root': 'build/release-control' });
    }
    const script =
      publish.steps?.find((step) => step.name === 'Publish immutable release')?.run ?? '';
    for (const command of [
      'release-policy',
      'classify-release-state',
      'upload-release-assets',
      'verify-draft-release',
      'verify-published-release',
    ]) {
      expect(script).toContain(`node build/release-control/tooling/ci/${command}.mjs`);
    }
    expect(script).not.toContain('node tooling/ci/');
    const install = publish.steps?.find((step) => step.name === 'Install dependencies');
    expect(install?.['working-directory']).toBe('build/release-control');
    const checks = admission.steps?.find((step) => step.name === 'Verify release source');
    expect(checks?.run).toContain(
      'build/release-control/tooling/ci/resolve-run-artifact.mjs "$PROVENANCE_RUN_ID" "$finalized_prefix"'
    );
  });

  it('retains the two image receipts for the release proof lifetime', () => {
    const proof = readWorkflow(CANONICAL);
    const receipts = proof.jobs['qa-image'].steps?.find((step) =>
      String(step.with?.name).startsWith('candidate-image-use-')
    );
    const upload = proof.jobs['canonical-qa'].steps?.find((step) => step.name === 'Upload results');
    expect(upload?.with?.['retention-days']).toBe(
      "${{ github.event_name == 'pull_request_target' && 14 || 30 }}"
    );
    expect(receipts?.with?.['retention-days']).toBe(
      "${{ env.PROOF_LANE == 'release' && github.event_name == 'workflow_dispatch' && " +
        "github.ref == 'refs/heads/main' && !inputs.release_diagnostic && 30 || 9 }}"
    );
  });

  it('keeps deployment diagnostics read-only and publication environment-gated', () => {
    const release = readWorkflow(RELEASE);
    const diagnosticInput = (
      release.on as {
        workflow_dispatch: { inputs: Record<string, Record<string, unknown>> };
      }
    ).workflow_dispatch.inputs.diagnostic;
    expect(diagnosticInput).toEqual({
      description: 'Admit and prepare the exact release without creating or publishing it',
      required: false,
      default: false,
      type: 'boolean',
    });
    expect(Object.keys(release.jobs)).toEqual(['admission', 'diagnostic-gate', 'publish']);
    expect(release.jobs.admission.if).toContain('inputs.diagnostic');
    expect(release.jobs.admission.environment).toBeUndefined();
    expect(release.jobs['diagnostic-gate'].environment).toBeUndefined();
    expect(release.jobs['diagnostic-gate'].if).toContain('inputs.diagnostic');
    expect(release.jobs.publish.environment).toBe('release-publisher');
    expect(release.jobs.publish.if).toContain("github.ref == 'refs/heads/main'");
    expect(release.jobs.publish.if).toContain('!inputs.diagnostic');
    const branchSetup = release.jobs.admission.steps?.find(
      (step) => step.uses === `.${LOCKED_NODE_ACTION}`
    );
    expect(branchSetup?.if).toBe("github.ref != 'refs/heads/main' && inputs.diagnostic");
    expect(branchSetup?.with).toBeUndefined();
    const branchCheckout = release.jobs.admission.steps?.find(
      (step) => step.name === 'Check out diagnostic candidate'
    );
    expect(branchCheckout).toMatchObject({
      if: "github.ref != 'refs/heads/main' && inputs.diagnostic",
      uses: 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
    });
    const admission = (release.jobs.admission.steps ?? []).map((step) => step.run ?? '').join('\n');
    const publication = (release.jobs.publish.steps ?? []).map((step) => step.run ?? '').join('\n');
    expect(publication).not.toContain('verify-release-assets.mjs');
    expect(publication).toContain('verify-draft-release.mjs');
    expect(publication).toContain('verify-published-release.mjs');
    for (const mutation of [
      '--method POST',
      '--method PATCH',
      '--method DELETE',
      'upload-release-assets.mjs',
    ]) {
      expect(admission).not.toContain(mutation);
      expect(publication).toContain(mutation);
    }
    expect(admission).toContain('classify-release-state.mjs');
    expect(admission).not.toContain(
      'cp build/release-finalized/finalizer-admission.json build/release-proof/finalizer-admission.json'
    );
    expect(admission).not.toContain('build/release-proof/attestations.json');
    expect(admission).toContain(
      'cp build/release-finalized/attestations.json build/release-deployment/attestations.json'
    );
    const steps = release.jobs.admission.steps ?? [];
    const signed = steps.findIndex((step) => step.name === 'Verify signed tag');
    const setup = steps.findIndex(
      (step) => step.uses === './build/release-control/.github/actions/setup-locked-node'
    );
    expect(steps[setup]?.with).toEqual({ 'repository-root': 'build/release-control' });
    expect(steps[setup]?.if).toBe("github.ref == 'refs/heads/main'");
    expect(signed).toBeGreaterThan(setup);
    expect(signed).toBeLessThan(steps.findIndex((step) => step.name === 'Install dependencies'));
    expect(steps[signed]?.env?.GH_TOKEN).toBe(
      '${{ secrets.RELEASE_POLICY_TOKEN || secrets.GITHUB_TOKEN }}'
    );
    expect(steps[signed]?.run).toContain(
      'node build/release-control/tooling/ci/release-policy.mjs'
    );
    expect(steps.find((step) => step.name === 'Check out release tag')?.with?.ref).toBe(
      'refs/tags/${{ inputs.release_tag }}'
    );
    expect(release.jobs.publish.steps?.[0]?.with?.ref).toBe(
      '${{ needs.admission.outputs.release-sha }}'
    );
    expect(admission).toContain('post-proof-classifier.mjs "$release_sha" "$control_sha"');
    expect(admission).toContain('test "${finalized_name##*-}" = "$finalizer_attempt"');
    expect(admission).toContain(
      'finalize-image-receipts.mjs build/image-use "$release_sha" "$tree" "$source_run_id" "$source_attempt"'
    );
    expect(admission).toContain(
      '.images.qa == $images.qaDigest and .images.controller == $images.controllerDigest'
    );
    expect(publication).toContain('test "$digest" = "$DEPLOYMENT_DIGEST"');
    const verify = publication.indexOf('sha256sum --strict -c SHA256SUMS');
    expect(verify).toBeGreaterThan(0);
    expect(verify).toBeLessThan(publication.indexOf('gh api --method DELETE'));
    expect(verify).toBeLessThan(publication.indexOf('upload-release-assets.mjs'));
    expect(admission).toContain('.display_title == "Release diagnostics"');
    expect(admission).toContain(
      'release-attempt.mjs diagnostic "$source_run_id" "$source_attempt"'
    );
    expect(admission).toContain('prepare-release-assets.mjs');
    expect(admission).toContain('sniptale-branch-diagnostic-release-admission');
    expect(admission).toContain('deferred-to-main');
    expect(admission).toContain('release-request.json');
    expect(admission).toContain('deployment-plan.json');
  });

  it('inherits secrets only into the environment-gated release proof caller', () => {
    for (const path of WORKFLOW_PATHS) {
      const source = readSource(path);
      expect(source, path).not.toMatch(/^\s{2}push\s*:/mu);
    }
    expect(readWorkflow(PROVENANCE).jobs['canonical-proof'].secrets).toBe('inherit');
    expect(readWorkflow(PR).jobs['canonical-proof'].secrets).toBeUndefined();
    expect(readWorkflow(SMOKE).jobs['canonical-smoke'].secrets).toBeUndefined();
    for (const path of [CANONICAL, REPORTS, PR, FINALIZE, RELEASE, MAINTENANCE, SMOKE]) {
      expect(readSource(path), path).not.toMatch(/\bsecrets\s*:\s*inherit\b/u);
    }
  });

  it('declares only the environment-overridden controller secrets at the reusable boundary', () => {
    const workflowCall = (
      readWorkflow(CANONICAL).on as {
        workflow_call: { secrets: Record<string, { required: boolean }> };
      }
    ).workflow_call;
    expect(workflowCall.secrets).toEqual({
      SELECTEL_OS_APPLICATION_CREDENTIAL_ID: {
        description: 'Environment-owned Selectel application credential identifier',
        required: false,
      },
      SELECTEL_OS_APPLICATION_CREDENTIAL_SECRET: {
        description: 'Environment-owned Selectel application credential secret',
        required: false,
      },
      RUNNER_CONTROLLER_TOKEN: {
        description: 'Environment-owned GitHub runner registration controller token',
        required: false,
      },
    });
  });

  it('exposes the exact stable PR required-check boundary', () => {
    const workflow = readWorkflow(PR);
    expect(Object.keys(workflow.jobs)).toEqual([
      'canonical-proof',
      'pr-gate',
      'additional-reports',
    ]);
    expect(workflow.jobs['pr-gate']).toMatchObject({
      name: 'pr-gate',
      permissions: {},
    });
    expect(readSource(PR)).toContain('test "$CANONICAL_PROOF_RESULT" = success');
    expect(readSource(PR)).toContain("'ci-local-proof-bypass'");
  });

  it('keeps maintenance isolated from proof, release, and publication authority', () => {
    const workflow = readWorkflow(MAINTENANCE);
    expect(Object.keys(workflow.jobs)).toEqual([
      'candidate-image-sweeper',
      'scheduled-sweeper',
      'selectel-recovery',
      'dependency-freshness',
    ]);
    expect(reusableUses(workflow)).toEqual([]);
    const source = readSource(MAINTENANCE);
    expect(source).not.toContain('_canonical-proof.yml');
    expect(source).not.toContain('release-publisher');
    expect(source).not.toContain('coverallsapp/github-action');
    expect(source).not.toContain('actions/attest@');
  });
});

describe('workflow supply-chain and privilege contracts', () => {
  it('permits every declared permission of each local reusable workflow', () => {
    const rank = { none: 0, read: 1, write: 2 };
    for (const callerPath of WORKFLOW_PATHS) {
      const caller = readWorkflow(callerPath);
      for (const [callerName, call] of Object.entries(caller.jobs)) {
        if (!call.uses?.startsWith('./.github/workflows/')) continue;
        const callee = readWorkflow(call.uses.slice(2));
        const ceiling = call.permissions ?? caller.permissions ?? {};
        for (const [calleeName, job] of Object.entries(callee.jobs)) {
          for (const [scope, required] of Object.entries(
            job.permissions ?? callee.permissions ?? {}
          )) {
            expect(
              rank[ceiling[scope] ?? 'none'],
              `${callerPath}:${callerName} must permit ${calleeName} ${scope}:${required}`
            ).toBeGreaterThanOrEqual(rank[required]);
          }
        }
      }
    }
  });

  it('pins every external Action to a full immutable commit SHA', () => {
    for (const path of WORKFLOW_PATHS) {
      for (const uses of actionUses(readWorkflow(path))) {
        if (uses.startsWith('./')) continue;
        expect(uses, `${path}: ${uses}`).toMatch(/^[^@\s]+@[a-f0-9]{40}$/u);
      }
    }
    expectLockedNodeAction(readSource(LOCKED_NODE_ACTION_PATH));
  });

  it('keeps each job at its exact permission ceiling', () => {
    const canonical = readWorkflow(CANONICAL).jobs;
    const reports = readWorkflow(REPORTS).jobs;
    expect(Object.keys(reports)).toEqual(['advisory-artifacts']);
    expectExactPermissions(reports['advisory-artifacts'], { contents: 'read' });
    const canonicalPermissions: Record<string, Permissions> = {
      'fast-classifier': { actions: 'read', contents: 'read' },
      'qa-image': { contents: 'read', packages: 'write' },
      provision: { contents: 'read', packages: 'read' },
      'canonical-qa': { actions: 'read', contents: 'read' },
      'infrastructure-smoke': { contents: 'read', packages: 'read' },
      'trusted-admission': { actions: 'read', contents: 'read' },
      cleanup: { actions: 'read', contents: 'read', packages: 'read' },
      'security-results': {
        actions: 'read',
        contents: 'read',
        'security-events': 'write',
      },
      'pr-gate': {},
      'fast-gate': {},
      'release-provenance-gate': {},
      'release-diagnostic-gate': {},
      'infrastructure-smoke-gate': {},
    };
    expect(Object.keys(canonical).sort()).toEqual(Object.keys(canonicalPermissions).sort());
    for (const [name, permissions] of Object.entries(canonicalPermissions)) {
      expectExactPermissions(canonical[name], permissions);
    }

    expectExactPermissions(readWorkflow(PR).jobs['canonical-proof'], {
      actions: 'read',
      contents: 'read',
      packages: 'write',
      'security-events': 'write',
    });
    expectExactPermissions(readWorkflow(PROVENANCE).jobs['canonical-proof'], {
      actions: 'read',
      contents: 'read',
      packages: 'write',
      'security-events': 'write',
    });
    expectExactPermissions(readWorkflow(PROVENANCE).jobs['diagnostic-gate'], {});
    expectExactPermissions(readWorkflow(FINALIZE).jobs.finalize, {
      actions: 'read',
      attestations: 'write',
      contents: 'read',
      'id-token': 'write',
      packages: 'write',
    });
    expectExactPermissions(readWorkflow(SMOKE).jobs['canonical-smoke'], {
      actions: 'read',
      contents: 'read',
      packages: 'write',
      'security-events': 'write',
    });
    expectExactPermissions(readWorkflow(RELEASE).jobs.admission, {
      actions: 'read',
      contents: 'read',
    });
    expectExactPermissions(readWorkflow(RELEASE).jobs['diagnostic-gate'], {});
    expectExactPermissions(readWorkflow(RELEASE).jobs.publish, {
      actions: 'read',
      contents: 'write',
    });
    expectExactPermissions(readWorkflow(MAINTENANCE).jobs['candidate-image-sweeper'], {
      actions: 'read',
      contents: 'read',
      packages: 'write',
    });
  });

  it('grants OIDC and attestation writes only to the provenance finalizer', () => {
    const privileged: Array<{ job: string; path: string }> = [];
    for (const path of WORKFLOW_PATHS) {
      for (const [job, definition] of Object.entries(readWorkflow(path).jobs)) {
        const permissions = definition.permissions ?? {};
        if ('id-token' in permissions || 'attestations' in permissions)
          privileged.push({ path, job });
      }
    }
    expect(privileged).toEqual([{ path: FINALIZE, job: 'finalize' }]);
  });
});

describe('publication proof ownership', () => {
  it('separates coverage publication from post-proof subject attestation', () => {
    for (const path of WORKFLOW_PATHS) {
      const source = readSource(path);
      if (path === PROVENANCE) {
        expect(source).toContain('coverallsapp/github-action@');
        expect(source).toContain('verify-main-proof.mjs release');
        expect(source).not.toContain('actions/attest@');
      } else if (path === FINALIZE) {
        expect(source).toContain('actions/attest@');
        expect(source).toContain('verify-main-proof.mjs release');
        expect(source).not.toContain('coverallsapp/github-action@');
      } else {
        expect(source, path).not.toContain('coverallsapp/github-action@');
        expect(source, path).not.toContain('actions/attest@');
      }
    }
  });

  it('requires deployment to consume verified assets and verify their attestations', () => {
    const source = readSource(RELEASE);
    expect(source).toContain('.github/workflows/provenance.yml');
    expect(source).toContain('.github/workflows/provenance-finalize.yml');
    expect(source).toContain('verify-release-assets.mjs');
    expect(source).toContain('gh attestation verify');
    expect(source).toContain('--signer-workflow');
    expect(source).toContain('--source-ref refs/heads/main');
    expect(source).toContain('--source-digest');
    expect(source).toContain('--deny-self-hosted-runners');
    expect(source.match(/prepare-release-assets\.mjs/gu)).toHaveLength(1);
    expect(source).not.toContain('coverallsapp/github-action@');
  });
});

function expectLockedNodeAction(action: string) {
  const { runs } = YAML.parse(action) as { runs: { using: string; steps: WorkflowStep[] } };
  expect(runs.using).toBe('composite');
  const { steps } = runs;
  for (const { uses } of steps) {
    if (uses && !uses.startsWith('./')) expect(uses).toMatch(/^[^@\s]+@[a-f0-9]{40}$/u);
  }
  const setup = steps.filter((step) => step.uses?.startsWith('actions/setup-node@'));
  expect(setup).toHaveLength(1);
  expect(setup[0].with).toMatchObject({
    'node-version-file': '${{ inputs.repository-root }}/.nvmrc',
    'package-manager-cache': false,
  });
  const parity = steps.filter((step) => step.run?.includes('tooling/ci/runtime-parity.mjs'));
  expect(parity).toHaveLength(1);
  expect(steps.indexOf(parity[0])).toBeGreaterThan(steps.indexOf(setup[0]));
  for (const step of [setup[0], parity[0]]) {
    expect(step.if).toBeUndefined();
    expect(step['continue-on-error'] ?? false).toBe(false);
  }
  expect(parity[0].shell).toBe('bash');
  expect(parity[0].env?.SNIPTALE_REPOSITORY_ROOT).toBe('${{ inputs.repository-root }}');
  const commands = parity[0].run!.split('\n').map((line) => line.trim());
  const lock = commands.indexOf(
    'lock="$SNIPTALE_REPOSITORY_ROOT/tooling/configs/ci/toolchain.lock.json"'
  );
  expect(lock).toBeGreaterThanOrEqual(0);
  expect(commands.filter(Boolean)).toEqual([
    'set -euo pipefail',
    'lock="$SNIPTALE_REPOSITORY_ROOT/tooling/configs/ci/toolchain.lock.json"',
    'runtime="$SNIPTALE_REPOSITORY_ROOT/tooling/ci/npm-runtime.mjs"',
    'npm_dir=$(mktemp -d "${RUNNER_TEMP:?}/sniptale-npm.XXXXXXXX")',
    'cp "$SNIPTALE_REPOSITORY_ROOT/tooling/configs/ci/npm/"{package.json,package-lock.json} "$npm_dir/"',
    'node "$runtime" "$npm_dir" "$lock" --check-inputs',
    '(cd "$npm_dir" && npm ci --ignore-scripts --no-audit --no-fund)',
    'node "$runtime" "$npm_dir" "$lock"',
    'export PATH="$npm_dir/node_modules/.bin:$PATH"',
    'node "$runtime" "$npm_dir" "$lock" --check-environment',
    'mkdir -p "$SNIPTALE_REPOSITORY_ROOT/build/runtime-parity"',
    'node "$SNIPTALE_REPOSITORY_ROOT/tooling/ci/runtime-parity.mjs" "$lock" \\',
    '> "$SNIPTALE_REPOSITORY_ROOT/build/runtime-parity/hosted.json"',
    'echo "$npm_dir/node_modules/.bin" >> "$GITHUB_PATH"',
  ]);
}

describe('repository Node entrypoint runtime parity', () => {
  it('rejects an inactive, malformed or reordered setup and verification step', () => {
    const source = readSource(LOCKED_NODE_ACTION_PATH);
    const { runs } = YAML.parse(source) as { runs: { steps: WorkflowStep[] } };
    const setup = runs.steps.find((step) => step.uses?.startsWith('actions/setup-node@'))!;
    const verify = runs.steps.find((step) => step.run?.includes('tooling/ci/runtime-parity.mjs'))!;
    const composite = (...steps: WorkflowStep[]) =>
      YAML.stringify({ runs: { using: 'composite', steps } });
    const cases = [
      YAML.stringify({ runs: { ...runs, using: 'node20' } }),
      composite({ ...setup, uses: 'actions/setup-node@main' }, verify) + '# uses: ' + setup.uses,
      composite({ ...setup, uses: setup.uses + 'extra' }, verify),
      composite({ ...setup, if: 'false' }, verify),
      composite(setup, { ...verify, if: 'false' }),
      composite(setup, { ...verify, 'continue-on-error': true }),
      composite(setup, { ...verify, run: verify.run!.replace(/^\s*node /mu, '# node ') }),
      composite(setup, {
        ...verify,
        run: verify.run!.replace('--ignore-scripts', '--ignore-scripts=false'),
      }),
      composite(setup, {
        ...verify,
        run: verify.run!.replace('--check-environment', '--check-inputs'),
      }),
      composite(setup, { ...verify, run: verify.run!.replace('mktemp -d', 'echo') }),
      composite(verify, setup),
    ];
    expectLockedNodeAction(composite(setup, verify));
    expectLockedNodeAction(source);
    for (const [index, candidate] of cases.entries()) {
      expect(candidate).not.toBe(source);
      expect(() => expectLockedNodeAction(candidate), 'mutation ' + index).toThrow();
    }
  });

  it('verifies the exact locked Node, npm, npx, and paths before every repository entrypoint', () => {
    expectLockedNodeAction(readSource(LOCKED_NODE_ACTION_PATH));
    for (const path of WORKFLOW_PATHS) {
      const workflow = readWorkflow(path);
      for (const [jobName, job] of Object.entries(workflow.jobs)) {
        const steps = job.steps ?? [];
        const firstNodeEntry = steps.findIndex((step) =>
          /\bnode (?:\.\.\/)?(?:candidate\/|trusted-control\/|build\/release-control\/)?tooling\//u.test(
            step.run ?? ''
          )
        );
        if (firstNodeEntry < 0) continue;

        const setupIndex = steps.findIndex((step) => step.uses?.endsWith(LOCKED_NODE_ACTION));
        expect(
          setupIndex,
          `${path}:${jobName}: missing locked runtime parity`
        ).toBeGreaterThanOrEqual(0);
        expect(
          setupIndex,
          `${path}:${jobName}: runtime parity must precede Node execution`
        ).toBeLessThan(firstNodeEntry);
      }
    }
  });
});

it('completes every dedicated npm installation before publishing or using its CLI', () => {
  expectLockedNodeAction(readSource(LOCKED_NODE_ACTION_PATH));
  for (const file of WORKFLOW_PATHS) {
    for (const job of Object.values(readWorkflow(file).jobs)) {
      let verified = false;
      for (const step of job.steps ?? []) {
        if (step.uses?.endsWith(LOCKED_NODE_ACTION)) verified = true;
        const script = step.run ?? '';
        expect(script, file).not.toContain('tooling/configs/ci/npm');
        expect(script, file).not.toContain('tooling/ci/npm-runtime.mjs');
        if (/^\s*npm\s+ci\b/mu.test(script)) expect(verified, file).toBe(true);
      }
    }
  }
});

it('keeps readable pipeline labels aligned with exact release admission checks', () => {
  for (const path of WORKFLOW_PATHS) {
    const workflow = readWorkflow(path);
    expect(readSource(path).split('\n')[0]).not.toMatch(/canonical|\bQA\b/iu);
    for (const job of Object.values(workflow.jobs)) {
      expect(job.name).toBeTruthy();
      expect(job.name).not.toMatch(/canonical|\bQA\b/iu);
      for (const step of job.steps ?? []) {
        if (step.name) expect(step.name).not.toMatch(/canonical|\bQA\b/iu);
      }
    }
  }
  const provenance = readWorkflow(PROVENANCE);
  const proof = readWorkflow(CANONICAL);
  const nested = `${provenance.jobs['canonical-proof'].name} / ${proof.jobs['release-provenance-gate'].name}`;
  expect(nested).toBe('Checks / Release result');
  expect(resultJobs.source).toEqual([nested, provenance.jobs['release-provenance-gate'].name]);
  expect(resultJobs.finalizer).toEqual([readWorkflow(FINALIZE).jobs.finalize.name]);
  expect(resultJobs.diagnostic).toEqual([provenance.jobs['diagnostic-gate'].name]);
  for (const path of [RELEASE, FINALIZE]) {
    expect(readSource(path)).toContain('release-attempt.mjs source');
    expect(readSource(path)).not.toContain('jobs?filter=all');
    expect(readSource(path)).toContain('.display_title == "Release checks"');
  }
  expect(readSource(FINALIZE)).toContain('test "$proof_attempt" = "$image_attempt"');
  expect(readSource(RELEASE)).toContain('release-attempt.mjs finalizer');
  expect(readSource(RELEASE)).toContain('.display_title == "Prepare release"');
});

describe('optional GitHub-hosted canonical execution', () => {
  it('keeps Selectel as the default and exposes an explicit release runner choice', () => {
    const provenance = readWorkflow(PROVENANCE);
    const inputs = (provenance.on.workflow_dispatch as { inputs: Record<string, unknown> }).inputs;
    expect(inputs.runner_backend).toMatchObject({
      type: 'choice',
      default: 'selectel',
      options: ['selectel', 'github'],
    });
    expect(provenance.jobs['canonical-proof'].with?.runner_backend).toBe(
      "${{ inputs.runner_backend || 'selectel' }}"
    );
    const reusable = readWorkflow(CANONICAL);
    const call = reusable.on.workflow_call as { inputs: Record<string, unknown> };
    expect(call.inputs.runner_backend).toMatchObject({ type: 'string', default: 'selectel' });
    expect(reusable.jobs.provision.if).toContain("inputs.runner_backend != 'github'");
    expect(reusable.jobs['canonical-qa']['runs-on']).toContain("inputs.runner_backend == 'github'");
    expect(reusable.jobs['canonical-qa']['runs-on']).toContain('ubuntu-24.04');
    expect(reusable.jobs['canonical-qa'].if).toContain("needs.provision.result == 'skipped'");
    expect(reusable.jobs.cleanup.if).toContain("needs.provision.result != 'skipped'");
  });

  it.each([
    ['selectel', 'release-provenance', true],
    ['github', 'release-provenance', true],
    ['selectel', 'selectel-smoke', true],
    ['github', 'selectel-smoke', false],
    ['unrecognized', 'release-provenance', false],
  ])(
    'validates the actual runner selector before resource acquisition: %s / %s',
    (backend, gate, accepted) => {
      const validation = readWorkflow(CANONICAL).jobs['qa-image'].steps?.find(
        (step) => step.name === 'Validate runner selection'
      );
      expect(validation).toBeDefined();
      const result = spawnSync('bash', ['-c', validation?.run ?? 'exit 99'], {
        encoding: 'utf8',
        env: { ...process.env, RUNNER_BACKEND: backend, GATE_MODE: gate },
      });
      expect(result.status === 0).toBe(accepted);
    }
  );
});

it('attests the separately distributed dependency source archive', () => {
  const finalizer = readWorkflow(FINALIZE);
  const attestation = finalizer.jobs.finalize.steps?.find((step) =>
    step.uses?.startsWith('actions/attest@')
  );
  expect(attestation?.with?.['subject-path']).toContain(
    'build/release-proof/release-assets/sniptale-dependency-source-*.zip'
  );
});

it('keeps additional reports downstream of PR, scheduled and manual mandatory results', () => {
  const canonical = readWorkflow(CANONICAL);
  expect(canonical.jobs['advisory-artifacts']).toBeUndefined();
  expect(canonical.on).toMatchObject({
    workflow_call: {
      outputs: {
        'reports-ready': {
          value: '${{ jobs.canonical-qa.outputs.reports-ready }}',
        },
      },
    },
  });
  expect(canonical.jobs['canonical-qa']).toMatchObject({
    outputs: { 'reports-ready': '${{ steps.reports.outputs.ready }}' },
  });
  expect(canonical.jobs['canonical-qa'].steps?.at(-1)).toMatchObject({
    id: 'reports',
    if: 'success()',
    run: `echo 'ready=true' >> "$GITHUB_OUTPUT"`,
  });
  const calls = readWorkflow(REPORTS);
  expect(calls.on).toEqual({ workflow_call: null });
  expect(calls.jobs['advisory-artifacts'].environment).toBeUndefined();
  expect(calls).toMatchObject({
    env: {
      CANDIDATE_SHA: '${{ github.event.pull_request.head.sha || github.sha }}',
      TRUSTED_CONTROL_SHA: '${{ github.event.pull_request.base.sha || github.sha }}',
      PROOF_LANE: "${{ github.event_name == 'pull_request_target' && 'proof' || 'release' }}",
    },
  });
  expect(readSource(REPORTS)).toContain(
    'advisory-evidence-${{ env.CANDIDATE_SHA }}-${{ github.run_id }}-${{ github.run_attempt }}'
  );
  for (const gate of ['pr-gate', 'release-provenance-gate', 'release-diagnostic-gate']) {
    expect(canonical.jobs[gate].needs).toEqual([
      'fast-classifier',
      'qa-image',
      'provision',
      'canonical-qa',
      'trusted-admission',
      'cleanup',
    ]);
  }
  for (const [file, gates] of [
    [PR, ['pr-gate']],
    [PROVENANCE, ['release-provenance-gate', 'diagnostic-gate']],
  ] as const) {
    const { jobs } = readWorkflow(file);
    const reports = jobs['additional-reports'];
    expect(reports.needs).toEqual(['canonical-proof', ...gates]);
    expect(reports.uses).toBe('./.github/workflows/_additional-reports.yml');
    expect(reports.secrets).toBeUndefined();
    expect(reports.permissions).toEqual({ contents: 'read' });
    expect(reports.if).toContain("needs.canonical-proof.outputs.reports-ready == 'true'");
    for (const gate of gates) {
      expect(jobs[gate].needs).toBe('canonical-proof');
      expect(reports.if).toContain('needs.' + gate + ".result == 'success'");
    }
    for (const job of Object.values(jobs))
      expect(job.needs ?? []).not.toContain('additional-reports');
  }
});
