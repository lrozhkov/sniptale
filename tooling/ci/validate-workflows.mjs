import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { FINDINGS_EXIT, FINDINGS_MARKER } from './workflow-diagnostics.mjs';

const OWNER_ROOT = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_ROOT = path.join(OWNER_ROOT, 'fixtures/actionlint');

export function discoverWorkflowFiles(repositoryRoot = process.cwd()) {
  const workflowRoot = path.join(repositoryRoot, '.github/workflows');
  const files = fs
    .readdirSync(workflowRoot, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.ya?ml$/u.test(entry.name))
    .map((entry) => path.relative(repositoryRoot, path.join(workflowRoot, entry.name)))
    .sort();
  if (files.length === 0) throw new Error('No GitHub Actions workflows were discovered.');
  return files;
}

function inspect({ actionlint, repositoryRoot, run }, files, label) {
  const result = run(actionlint, ['-format', '{{json .}}', ...files], {
    cwd: repositoryRoot,
    encoding: 'utf8',
  });
  const expected = new Set(files.map((file) => path.resolve(repositoryRoot, file)));
  const invalid = () => new Error('Unusable actionlint result for ' + label + '.');
  if (result.signal || result.error || ![0, 1].includes(result.status)) throw invalid();
  let issues;
  try {
    issues = JSON.parse(result.stdout);
  } catch {
    throw invalid();
  }
  if (!Array.isArray(issues) || (result.status === 0) !== (issues.length === 0)) throw invalid();
  for (const issue of issues) {
    if (
      typeof issue?.filepath !== 'string' ||
      !expected.has(path.resolve(repositoryRoot, issue.filepath)) ||
      !Number.isSafeInteger(issue.line) ||
      issue.line < 1 ||
      !Number.isSafeInteger(issue.column) ||
      issue.column < 1 ||
      typeof issue.kind !== 'string' ||
      !/^[a-z0-9-]+$/u.test(issue.kind) ||
      typeof issue.message !== 'string' ||
      !issue.message.trim()
    )
      throw invalid();
  }
  return issues;
}

class WorkflowFindings extends Error {}

export function validateWorkflows({
  actionlint = 'actionlint',
  repositoryRoot = process.cwd(),
  run = spawnSync,
} = {}) {
  const context = { actionlint, repositoryRoot, run };
  const valid = inspect(context, [path.join(FIXTURE_ROOT, 'valid.yml')], 'valid workflow fixture');
  if (valid.length) throw new Error('actionlint rejected its valid workflow fixture.');
  const invalid = inspect(
    context,
    [path.join(FIXTURE_ROOT, 'invalid.yml')],
    'invalid workflow fixture'
  );
  if (!invalid.length) throw new Error('actionlint accepted its invalid workflow fixture.');
  if (
    invalid.length !== 1 ||
    invalid[0].kind !== 'syntax-check' ||
    invalid[0].line !== 10 ||
    invalid[0].column !== 9
  )
    throw new Error('Unexpected result for the invalid workflow fixture.');
  const workflows = discoverWorkflowFiles(repositoryRoot);
  const findings = inspect(context, workflows, 'repository workflows');
  if (findings.length) {
    const details = findings.map(
      ({ filepath, line, column, kind }) =>
        'actionlint ' + JSON.stringify(filepath) + ':' + line + ':' + column + ' [' + kind + ']'
    );
    throw new WorkflowFindings(
      ['actionlint rejected the repository workflows.', ...details].join('\n')
    );
  }
  return workflows;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    validateWorkflows({ actionlint: process.argv[2] ?? 'actionlint' });
  } catch (error) {
    if (!(error instanceof WorkflowFindings)) throw error;
    process.stderr.write(error.message + '\n');
    process.stdout.write(FINDINGS_MARKER);
    process.exitCode = FINDINGS_EXIT;
  }
}
