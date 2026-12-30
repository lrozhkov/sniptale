import { sanitizeLogText } from '../../runtime/observability/sanitize.mjs';
import { collectProcessDiagnosticLocations } from './process-diagnostics.mjs';
import { findObservedQaRule } from '../../composition/catalog/runtime-registry.mjs';
import { formatDuration } from '../../runtime/observability/run-metrics.helpers.mjs';
import { summarizeTimeline } from '../../runtime/observability/timeline-metrics.mjs';

const SUMMARY_PROBLEM_LIMIT = 6;
const HARNESS_FRESHNESS_STEP_ID = 'qa.rule.harness-qa';

function collectChildRunLogPaths(record) {
  const paths = new Set();
  for (const step of record.steps ?? []) {
    for (const evidence of step.diagnostic?.evidence ?? []) {
      if (evidence.kind === 'child-run' && typeof evidence.logPath === 'string') {
        paths.add(evidence.logPath);
      }
    }
  }
  paths.delete(record.log?.path);
  return [...paths];
}

function findDefinition(label) {
  const definition = findObservedQaRule(label);
  if (!definition) throw new Error(`Unregistered QA step emitted by a wrapper: ${label}`);
  return definition;
}

function problemCategory(step) {
  if (step.violations?.length > 0) return 'violations';
  if (step.failures?.length > 0) return 'failures';
  if (step.exitCode) return 'process-exit';
  return 'failed';
}

function skipReason(step) {
  if (step.skipReasonId) return step.skipReasonId;
  const detail = String(step.detail ?? '').toLowerCase();
  if (step.label === 'No applicable targets') return 'no-applicable-targets';
  if (detail.includes('help requested')) return 'help-requested';
  if (
    detail.includes('no matching') ||
    detail.includes('no changed') ||
    detail.includes('no product') ||
    detail.includes('control-only')
  ) {
    return 'no-applicable-targets';
  }
  return 'conditional-not-run';
}

function stepOutcome(step) {
  if (step.status === 'ok') return 'passed';
  if (step.status === 'inherited') return 'inherited';
  if (step.status === 'failed') return 'problems-found';
  if (step.status === 'blocked') return 'blocked';
  return 'skipped';
}

function renderViolations(violations = []) {
  return violations.map((violation) => {
    if (typeof violation === 'string') return `- ${violation}`;
    const line = violation.line == null ? '' : `:${violation.line}`;
    return `- ${violation.file ?? '<repository>'}${line} ${violation.message ?? 'violation'}`;
  });
}

function renderAdvisories(advisories = []) {
  return advisories.map((advisory) => {
    const id = advisory.id ?? advisory.family ?? advisory.rule ?? 'advisory';
    const reason = advisory.reason ?? advisory.message ?? 'review requested';
    const line = advisory.line == null ? '' : `:${advisory.line}`;
    return `- advisory ${id}: ${advisory.file ?? '<repository>'}${line} ${reason}`;
  });
}

function structuredLocations(step) {
  const violations = (step.violations ?? []).map((violation) =>
    typeof violation === 'string'
      ? { file: '<repository>', line: null, message: violation }
      : {
          file: violation.file ?? '<repository>',
          line: violation.line ?? null,
          message: violation.message ?? 'violation',
        }
  );
  const failures = (step.failures ?? []).map((failure) => ({
    file: '<repository>',
    line: null,
    message: String(failure),
  }));
  const advisoryFindings = ['failed', 'blocked'].includes(step.status)
    ? []
    : (step.advisories ?? []);
  const advisories = advisoryFindings.map((finding) => {
    const id = finding.id ?? finding.family ?? finding.rule ?? 'advisory';
    const reason = finding.reason ?? finding.message ?? 'review requested';
    return {
      file: finding.file ?? '<repository>',
      line: finding.line ?? null,
      message: `${id}: ${reason}`,
    };
  });
  const processLocations = violations.length === 0 ? collectProcessDiagnosticLocations(step) : [];
  return [...violations, ...failures, ...advisories, ...processLocations];
}

function oneLine(value, sanitizeText) {
  return sanitizeText(String(value ?? ''))
    .replace(/\s+/gu, ' ')
    .slice(0, 800);
}

/** Show failed proof before the full log without interpreting the test's invariant. */
export function formatObservedBlocker(step, sanitizeText = sanitizeLogText) {
  const lines = [
    `- ${step.label}: ${oneLine(step.summary || step.detail || step.status, sanitizeText)}`,
  ];
  const locations = structuredLocations(step);
  const shown = locations.slice(0, SUMMARY_PROBLEM_LIMIT);
  const testFiles = new Set();
  for (const location of shown) {
    const line = location.line == null ? '' : `:${location.line}`;
    lines.push(
      `  ${oneLine(location.file, sanitizeText)}${line}: ${oneLine(location.message, sanitizeText)}`
    );
    if (step.label === 'Unit tests' && /\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(location.file)) {
      testFiles.add(location.file);
    }
  }
  if (locations.length > shown.length)
    lines.push(`  +${locations.length - shown.length} more in the run log`);
  for (const file of testFiles) {
    const safeFile = sanitizeText(file);
    const operand = safeFile.startsWith('-') ? `./${safeFile}` : safeFile;
    const quoted = "'" + operand.replaceAll("'", "'\"'\"'") + "'";
    const command = `  Reproduce: npm exec vitest run -- --maxWorkers=1 ${quoted}`;
    lines.push(
      sanitizeText(command) === command
        ? command
        : '  Reproduction command omitted because redaction changes shell syntax.'
    );
  }
  return lines.join('\n');
}

function createStructuredDiagnostic(step, definition, failed) {
  const evidence = step.evidence ?? [];
  const locations = structuredLocations(step);
  const harnessResult =
    definition.id === HARNESS_FRESHNESS_STEP_ID && step.status === 'ok' && step.summary;
  if (!failed && evidence.length === 0 && locations.length === 0 && !harnessResult) return null;
  return {
    summary: step.summary ?? step.detail ?? (failed ? 'step failed' : null),
    locations,
    remediation: step.advice || definition.remediation,
    ruleDoc: definition.ruleDoc,
    evidence,
  };
}

export function hasCanonicalAdvisoryLog(step) {
  return (
    ['Advisory report', 'QA checkpoint'].includes(step.label) &&
    typeof step.stdout === 'string' &&
    step.stdout.includes('Advisory log:')
  );
}

export function renderObservedStepLog(step, definition) {
  const shouldRenderRemediation = ['failed', 'blocked'].includes(step.status) || step.advice;
  const lines = [
    `${step.label} [${definition.id}]`,
    `status: ${step.status}`,
    step.summary ? `summary: ${step.summary}` : '',
    step.detail ? `detail: ${step.detail}` : '',
    ...renderViolations(step.violations),
    ...(hasCanonicalAdvisoryLog(step) ? [] : renderAdvisories(step.advisories)),
    ...(step.failures ?? []).map((failure) => `- ${failure}`),
    step.stdout ? `stdout:\n${step.stdout}` : '',
    step.stderr ? `stderr:\n${step.stderr}` : '',
    step.advice ? `step remediation: ${step.advice}` : '',
    shouldRenderRemediation ? `repository remediation: ${definition.remediation}` : '',
    `rule: ${definition.ruleDoc}`,
  ].filter(Boolean);
  return `${lines.join('\n')}\n`;
}

export function normalizeObservedStep(step) {
  const definition = findDefinition(step.label);
  const outcome = stepOutcome(step);
  const failed = ['problems-found', 'blocked'].includes(outcome);
  return {
    definition,
    observation: {
      stepId: definition.id,
      outcome,
      durationMs: step.durationMs ?? 0,
      controlIds: [definition.id],
      problemIds: failed
        ? [`${definition.id}.${outcome === 'blocked' ? 'blocked' : problemCategory(step)}`]
        : [],
      skipReasonId: outcome === 'skipped' ? skipReason(step) : null,
      diagnostic: createStructuredDiagnostic(step, definition, failed),
      population: step.population ?? null,
      inheritance: step.inheritance ?? null,
      log: renderObservedStepLog(step, definition),
    },
  };
}

function boundedList(items) {
  const shown = items.slice(0, SUMMARY_PROBLEM_LIMIT);
  if (shown.length < items.length) shown.push(`+${items.length - shown.length} more`);
  return shown.join(', ');
}

function stepDecisionLines(steps) {
  const skipped = steps.filter((step) => step.outcome === 'skipped');
  const reasons = Map.groupBy(skipped, (step) => step.skipReasonId);
  const inherited = steps.filter((step) => step.outcome === 'inherited');
  const reused = reasons.get('fresh-proof-reused') ?? [];
  const lines = [];
  const harness = steps.find(
    (step) => step.stepId === HARNESS_FRESHNESS_STEP_ID && step.outcome === 'passed'
  );
  if (harness?.diagnostic?.summary)
    lines.push(oneLine(harness.diagnostic.summary, sanitizeLogText));
  if (inherited.length) {
    lines.push(`Inherited: ${boundedList(inherited.map((step) => step.stepId))}`);
  }
  if (reused.length) lines.push(`Reused: ${boundedList(reused.map((step) => step.stepId))}`);
  if (skipped.length) {
    const counts = [...reasons].map(([reason, group]) => `${reason}=${group.length}`);
    lines.push(`Skipped: ${skipped.length} — ${boundedList(counts)}`);
  }
  return lines;
}

function timingLines(record) {
  if (!record.timeline) return [];
  const timeline = summarizeTimeline(record);
  const lines = [];
  const hasWork = record.timeline.activities.some(
    (activity) => activity.kind !== 'host-admission' && activity.startedAt != null
  );
  if (hasWork) {
    lines.push(
      [
        `Timeline: wall=${formatDuration(timeline.wallClockMs)}`,
        `critical=${formatDuration(timeline.criticalPathMs)}`,
        `active=${formatDuration(timeline.activeExecutionMs)}`,
      ].join('; ')
    );
  }
  if (timeline.queueWaitMs || timeline.resourceWaitMs) {
    lines.push(
      [
        `Wait totals: queue=${formatDuration(timeline.queueWaitMs)}`,
        `resource=${formatDuration(timeline.resourceWaitMs)}`,
      ].join('; ')
    );
  }
  const slow = hasWork
    ? timeline.topSlowActivities.map(({ activityId, durationMs }) => [activityId, durationMs])
    : (record.steps ?? [])
        .filter(
          (step) =>
            step.durationMs > 0 && !['inherited', 'skipped', 'blocked'].includes(step.outcome)
        )
        .toSorted((left, right) => right.durationMs - left.durationMs)
        .slice(0, 5)
        .map(({ stepId, durationMs }) => [stepId, durationMs]);
  if (slow.length) {
    const times = slow.map(([id, durationMs]) => `${id}=${formatDuration(durationMs)}`);
    lines.push(`${hasWork ? 'Slow activities' : 'Slow steps'}: ${times.join(', ')}`);
  }
  if (timeline.reused.length) lines.push(`Reused activities: ${boundedList(timeline.reused)}`);
  if (timeline.skipped.length) lines.push(`Skipped activities: ${boundedList(timeline.skipped)}`);
  return lines;
}

export function formatObservedRunSummary({ label, record, runPath }) {
  const problems = record.summary.problemIds;
  const result =
    record.status === 'skipped' || record.status === 'interrupted'
      ? record.status
      : problems.length === 0
        ? 'all passed'
        : 'problems found';
  const problemLine =
    problems.length === 0
      ? 'Problems: none'
      : `Problems: ${problems.length} — ${problems.slice(0, SUMMARY_PROBLEM_LIMIT).join(', ')}${
          problems.length > SUMMARY_PROBLEM_LIMIT
            ? `, +${problems.length - SUMMARY_PROBLEM_LIMIT} more`
            : ''
        }`;
  const diagnostics =
    record.repository?.mode === 'product-diagnostics' ||
    record.repository?.mode === 'executed-product-diagnostics-checkpoint-only';
  const pathLines = [
    `Run record: ${runPath}`,
    record.log?.path ? `Run log: ${record.log.path}` : '',
    ...(problems.length > 0 ? collectChildRunLogPaths(record) : []).map(
      (logPath) => `Child run log: ${logPath}`
    ),
  ].filter(Boolean);
  return `${[
    `${label}: ${result} in ${formatDuration(record.durationMs ?? 0)}`,
    problemLine,
    ...(diagnostics ? ['Product diagnostics only. Harness approval is required.'] : []),
    ...stepDecisionLines(record.steps ?? []),
    ...timingLines(record),
    ...pathLines,
  ].join('\n')}\n`;
}
