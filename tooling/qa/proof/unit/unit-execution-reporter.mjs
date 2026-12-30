import fs from 'node:fs';
import path from 'node:path';

function hasCaseFilter(specification) {
  return Boolean(
    specification.testNamePattern ||
    specification.testLines?.length ||
    specification.testIds?.length ||
    specification.testTagsFilter?.length
  );
}

function collectCases(module) {
  const cases = new Map();
  for (const test of module.children.allTests()) {
    if (cases.has(test.id)) return null;
    const mode = test.options.mode;
    if (!['run', 'skip', 'todo'].includes(mode)) return null;
    cases.set(test.id, mode === 'run' ? 'passed' : 'skipped');
  }
  return cases;
}

/** Check the collection, case events and terminal modules in the running Vitest process. */
export default class UnitExecutionReporter {
  expected = new Set();
  collected = new Map();
  completed = new Map();
  issue = null;

  onInit({ config }) {
    this.root = process.cwd();
    this.destination = process.env.SNIPTALE_UNIT_EXECUTION_REPORT;
    delete process.env.SNIPTALE_UNIT_EXECUTION_REPORT;
    if (config.testNamePattern || config.tagsFilter?.length || config.shard || config.allowOnly)
      this.issue = 'filtered';
  }

  onTestRunStart(specifications) {
    for (const spec of specifications) {
      if (hasCaseFilter(spec)) this.issue = 'filtered';
      if (this.expected.has(spec.moduleId)) this.issue = 'duplicate';
      this.expected.add(spec.moduleId);
    }
  }

  onTestModuleCollected(module) {
    const id = module.moduleId;
    const cases = collectCases(module);
    if (!this.expected.has(id) || this.collected.has(id) || !cases) {
      this.issue = 'collection';
      return;
    }
    this.collected.set(id, cases);
    this.completed.set(id, new Set());
  }

  onTestCaseResult(test) {
    const id = test.module.moduleId;
    const expected = this.collected.get(id)?.get(test.id);
    const completed = this.completed.get(id);
    if (!expected || completed.has(test.id) || test.result().state !== expected) {
      this.issue ??= 'case';
      return;
    }
    completed.add(test.id);
  }

  onProcessTimeout() {
    // Vitest can time out during teardown after it has already reported a passing run.
    this.issue = 'timeout';
    process.exitCode ||= 1;
  }

  verifyModule(module) {
    const id = module.moduleId;
    const cases = this.collected.get(id);
    if (!this.expected.delete(id) || !cases || module.state() !== 'passed') return 0;
    const completed = this.completed.get(id);
    if (completed.size !== cases.size) return 0;
    let passed = 0;
    for (const test of module.children.allTests()) {
      if (!completed.delete(test.id) || cases.get(test.id) !== test.result().state) return 0;
      if (test.result().state === 'passed') passed++;
    }
    return completed.size === 0 ? passed : 0;
  }

  onTestRunEnd(modules, errors, reason) {
    if (reason !== 'passed' || errors.length) this.issue ??= 'interrupted';
    const files = modules.map((module) => ({
      file: path.relative(this.root, module.moduleId).split(path.sep).join('/'),
      passed: this.verifyModule(module),
    }));
    if (this.expected.size) this.issue ??= 'incomplete';
    fs.writeFileSync(this.destination, JSON.stringify({ version: 1, issue: this.issue, files }), {
      flag: 'wx',
      mode: 0o600,
    });
  }
}
