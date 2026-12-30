import fs from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { runGit } from '../../qa/runtime/scope/git-command.helpers.mjs';
import { createProofDigest, writeAtomicProofJson } from '../../qa/proof/contracts/proof-input.mjs';
import { createQaProofRuntimeIdentity } from '../../qa/proof/contracts/qa-proof-runtime-identity.mjs';
import {
  readRepositoryJson,
  resolveRepositoryWritePath,
} from '../../qa/policy/paths/repository-contained-paths.mjs';
import { authenticBrowserResult, sealBrowserResult, localRuntime } from './bench/proof.mjs';
import { benchIdentity } from './bench/transport.mjs';
import { browserBuildEnvironment, matchesProfileBuild } from './test-build-proof.mjs';

const KIND = 'selected-browser-cases-v1';
const DIRECTORY = '.tmp/qa/selected-browser';

// Different requests on the same diff share a ledger. Only an execution of the same
// file, literal title and profile may supersede its own failure.
export function caseKey({ file, title, profile }) {
  return createProofDigest({ file, title, profile });
}

export function openSelection(context) {
  const root = process.cwd();
  const head = runGit(['rev-parse', '--verify', 'HEAD']).stdout.trim();
  if (!head || !context.allFingerprint) throw new Error('Missing local browser snapshot');
  const snapshot = createProofDigest({
    head,
    candidate: context.allFingerprint,
    runtime: createQaProofRuntimeIdentity(),
  });
  const file = DIRECTORY + '/' + snapshot + '.json';
  const destination = resolveRepositoryWritePath(root, file);
  let entries = {};
  if (fs.existsSync(destination)) {
    const state = readRepositoryJson(root, file);
    if (!authenticBrowserResult(KIND, state) || state.snapshot !== snapshot)
      throw new Error('Invalid local browser evidence');
    entries = state.entries;
  }
  const checks = new Map();
  function valid(entry) {
    if (entry?.status !== 'passed') return false;
    const { build, identity, runtime, profile } = entry;
    const id = createProofDigest({ build, identity, runtime, profile });
    if (!checks.has(id)) {
      try {
        checks.set(
          id,
          (!identity || isDeepStrictEqual(identity, benchIdentity())) &&
            runtime === localRuntime(profile) &&
            matchesProfileBuild(build, context.allFingerprint, browserBuildEnvironment(), profile)
        );
      } catch {
        // A missing installation or an untrusted profile cannot prove a prior pass.
        checks.set(id, false);
      }
    }
    return checks.get(id);
  }
  return {
    entries,
    snapshot,
    valid,
    save(items) {
      for (const item of items) entries[caseKey(item)] = item;
      checks.clear();
      writeAtomicProofJson(destination, sealBrowserResult(KIND, { snapshot, entries }));
    },
  };
}

/** Consume only explicit outcomes. A tool receipt or an edited spec is never browser evidence. */
export function selectedBrowserAdmission(context) {
  if (!context?.allFingerprint || !fs.existsSync(DIRECTORY)) return null;
  const label = 'Selected browser cases';
  try {
    const ledger = openSelection(context);
    const entries = Object.values(ledger.entries);
    if (!entries.length) return null;
    const accepted = [];
    const failures = [];
    const lines = [];
    for (const entry of entries) {
      const name = entry.profile + ' ' + entry.file + ' › ' + entry.title;
      if (entry.status !== 'passed') {
        failures.push(name);
        lines.push(entry.status + ' ' + name);
      } else if (ledger.valid(entry)) {
        accepted.push(entry);
        lines.push(
          'verified ' +
            entry.platform +
            ' ' +
            name +
            ' [' +
            entry.id +
            '] run ' +
            entry.producerRunId
        );
      } else lines.push('stale, not credited ' + name);
    }
    const detail =
      'Explicit browser cases: ' +
      accepted.length +
      ' verified, ' +
      failures.length +
      ' failed or incomplete, ' +
      (entries.length - accepted.length - failures.length) +
      ' stale. Other cases not run.';
    return {
      evidence: accepted.length
        ? {
            digest: createProofDigest(accepted),
            cases: accepted.map(({ producerRunId, file, title, profile, platform, id }) => ({
              producerRunId,
              file,
              title,
              profile,
              platform,
              id,
            })),
          }
        : undefined,
      step: {
        label,
        detail,
        consoleOutput: [detail, ...lines].join('\n'),
        ...(failures.length
          ? {
              status: 'failed',
              summary: 'Explicit browser cases failed or incomplete',
              stderr: failures.join('\n'),
            }
          : {
              status: 'skipped',
              skipReasonId: accepted.length ? 'fresh-proof-reused' : 'no-applicable-targets',
            }),
      },
    };
  } catch {
    return {
      step: {
        label,
        status: 'failed',
        summary: 'Invalid explicit browser evidence',
        stderr: 'Cannot authenticate the local browser results.',
      },
    };
  }
}
