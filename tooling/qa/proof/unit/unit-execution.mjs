import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { isVitestTestFile } from './unit-test-plan.mjs';
import { readProofInput } from '../contracts/proof-input.mjs';
import {
  collectSensitiveEnvironmentValues,
  sanitizeBoundedConsoleOutput,
} from '../../runtime/observability/sanitize.mjs';

const REPORTER = fileURLToPath(new URL('./unit-execution-reporter.mjs', import.meta.url));
const REASONS = new Map([
  ['filtered', 'case filters or exclusive selection enabled'],
  ['duplicate', 'duplicate module'],
  ['collection', 'unexpected or repeated collection'],
  ['case', 'unexpected skip, result or duplicate case'],
  ['incomplete', 'incomplete module results'],
  ['interrupted', 'interrupted run or unhandled error'],
  ['timeout', 'process timeout'],
]);

function readReport(destination) {
  try {
    if (!fs.lstatSync(path.dirname(destination)).isDirectory()) return null;
    const stat = fs.lstatSync(destination);
    if (!stat.isFile() || stat.nlink !== 1) return null;
    return JSON.parse(readProofInput(destination, 'utf8'));
  } catch {
    return null;
  }
}

function executionIssue(report, expected, exact) {
  if (report?.version !== 1 || !Array.isArray(report.files)) return 'missing or malformed report';
  if (report.issue !== null) return REASONS.get(report.issue) ?? 'invalid report';
  if (!report.files.length) return 'no modules executed';
  const passed = new Set();
  for (const entry of report.files) {
    const file = entry?.file;
    if (
      typeof file !== 'string' ||
      !file ||
      path.isAbsolute(file) ||
      file.split('/').some((part) => !part || part === '.' || part === '..') ||
      passed.has(file) ||
      !Number.isSafeInteger(entry.passed)
    )
      return 'invalid or duplicate module';
    if (entry.passed < 1) return 'module without a complete set of passing cases';
    passed.add(file);
  }
  const missing = expected.filter((file) => !passed.has(file));
  if (missing.length) return `missing required files ${JSON.stringify(missing)}`;
  if (new Set(expected).size !== expected.length) return 'duplicate required file';
  if (exact && passed.size !== expected.length) return 'unexpected direct files';
  return null;
}

function checkResult(result, destination, expected, exact) {
  if (result?.status !== 0 || result.signal || result.interrupted) return result;
  const issue = executionIssue(readReport(destination), expected, exact);
  if (!issue && !result.error && !result.outputOverflow) return result;
  const message = sanitizeBoundedConsoleOutput(
    `Vitest execution failed: ${issue ?? 'process error'}.`,
    {
      sensitiveValues: collectSensitiveEnvironmentValues(),
    }
  );
  return { ...result, status: 1, stderr: [result.stderr, message].filter(Boolean).join('\n') };
}

/** A zero exit alone cannot demonstrate that Vitest executed the required files. */
export function requireUnitExecution(execute, { directFiles, relatedFiles, suite }) {
  const files = (directFiles ?? relatedFiles).map((file) => file.replace(/^\.\//u, ''));
  const expected =
    directFiles != null ? files : files.filter((file) => isVitestTestFile(file, suite));
  return (entry, args, options) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sniptale-unit-'));
    const destination = path.join(directory, 'execution.json');
    const cleanup = () => fs.rmSync(directory, { recursive: true, force: true });
    const check = (result) => checkResult(result, destination, expected, directFiles != null);
    let pending = false;
    try {
      const result = execute(
        entry,
        [...args, '--allowOnly=false', '--reporter=default', `--reporter=${REPORTER}`],
        {
          ...options,
          env: { ...options.env, SNIPTALE_UNIT_EXECUTION_REPORT: destination },
        }
      );
      if (typeof result?.then !== 'function') return check(result);
      pending = true;
      return Promise.resolve(result).then(check).finally(cleanup);
    } finally {
      if (!pending) cleanup();
    }
  };
}
