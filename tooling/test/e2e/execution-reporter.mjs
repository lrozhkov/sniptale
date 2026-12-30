import fs from 'node:fs';
import path from 'node:path';
import { caseInventory, casesDigest } from './bench/assignment.mjs';

function sourceFile(test) {
  let owner = test.parent;
  while (owner && owner.type !== 'file') owner = owner.parent;
  return path
    .relative(process.cwd(), owner?.location?.file ?? test.location.file)
    .split(path.sep)
    .join('/');
}

// This inventory is independent of test titles and of tags emitted by the selected files.
const RELEASE_VARIANTS = new Map(
  [
    [
      'extension-smoke/editor-start-pages.spec.ts',
      [
        'image-ru-light',
        'image-en-dark',
        'video-ru-light',
        'video-en-dark',
        'scenario-ru-light',
        'scenario-en-dark',
        'scenario-reopen',
      ],
    ],
    ['extension-smoke/gallery-loading-menu.spec.ts', ['gallery-light', 'gallery-dark']],
    [
      'extension-critical/extension-critical-image-design.spec.ts',
      ['filter-1280x560', 'filter-1920x900'],
    ],
  ].map(([file, variants]) => [
    'tooling/test/e2e/' + file,
    variants.map((tag) => '@release-' + tag),
  ])
);

function missingVariants(tests, fullRelease) {
  const files = fullRelease ? [...RELEASE_VARIANTS.keys()] : [...new Set(tests.map(sourceFile))];
  const required = new Map();
  for (const file of files) {
    for (const tag of RELEASE_VARIANTS.get(file) ?? []) required.set(tag, file);
  }
  const invalid = [];
  for (const test of tests) {
    const tags = test.tags.filter((tag) => tag.startsWith('@release-'));
    if (
      test.expectedStatus !== 'passed' ||
      tags.length !== 1 ||
      required.get(tags[0]) !== sourceFile(test)
    ) {
      invalid.push(sourceFile(test));
    } else required.delete(tags[0]);
  }
  return [...invalid, ...required.keys()];
}

/** Keep only terminal counts per selected file. Playwright may exit zero for an all-skipped file. */
export default class BrowserExecutionReporter {
  pending = new Map();
  passed = new Map();
  incomplete = false;

  constructor({ fullRelease = false } = {}) {
    this.fullRelease = fullRelease;
    if (fullRelease) return;
    this.destination = process.env.SNIPTALE_BROWSER_EXECUTION_REPORT;
    this.plan = process.env.SNIPTALE_BROWSER_CASES;
    delete process.env.SNIPTALE_BROWSER_EXECUTION_REPORT;
    delete process.env.SNIPTALE_BROWSER_CASES;
  }

  onBegin(config, suite) {
    if (!config.forbidOnly || config.shard) this.incomplete = true;
    const tests = suite.allTests();
    if (this.plan) {
      this.inventory = caseInventory(tests);
      if (
        config.retries ||
        config.workers !== 1 ||
        !tests.length ||
        (this.plan !== 'list' && casesDigest(this.inventory) !== this.plan)
      )
        this.incomplete = true;
    }
    if (
      this.fullRelease ||
      config.configFile === path.resolve('tooling/test/e2e/release-ui.config.ts')
    ) {
      const missing = missingVariants(tests, this.fullRelease);
      if (missing.length) {
        this.incomplete = true;
        process.stderr.write(
          'Invalid or missing release UI variants: ' + missing.join(', ') + '\n'
        );
      }
    }
    for (const test of tests) {
      const file = sourceFile(test);
      if (this.pending.has(test.id)) this.incomplete = true;
      this.pending.set(test.id, { file, expected: test.expectedStatus, started: false, retry: 0 });
      this.passed.set(file, 0);
    }
  }

  onTestBegin(test) {
    const entry = this.pending.get(test.id);
    if (!entry || entry.started) this.incomplete = true;
    else entry.started = true;
  }

  onTestEnd(test, result) {
    const entry = this.pending.get(test.id);
    if (this.plan && process.platform === 'win32' && entry && result.status !== entry.expected)
      process.stderr.write('BENCH_FAILED ' + test.id + '\n');
    if (
      this.fullRelease &&
      entry?.started &&
      result.retry === entry.retry &&
      sourceFile(test) === entry.file &&
      ['failed', 'timedOut'].includes(result.status)
    ) {
      // A retry must start and finish before it can replace this attempt.
      entry.started = false;
      entry.retry++;
      return;
    }
    if (
      !entry?.started ||
      result.retry !== entry.retry ||
      result.status !== entry.expected ||
      sourceFile(test) !== entry.file
    ) {
      this.incomplete = true;
      return;
    }
    if (result.status === 'passed') this.passed.set(entry.file, this.passed.get(entry.file) + 1);
    else if (result.status !== 'skipped') this.incomplete = true;
    this.pending.delete(test.id);
  }

  onError() {
    this.incomplete = true;
  }

  onEnd(result) {
    if (result.status !== 'passed') return;
    if (this.plan === 'list' && process.argv.includes('--list') && !this.incomplete) {
      fs.writeFileSync(this.destination, JSON.stringify(this.inventory), {
        flag: 'wx',
        mode: 0o600,
      });
      return;
    }
    if (this.fullRelease && process.argv.includes('--list') && !this.incomplete) return;
    if (this.incomplete || this.pending.size || !this.passed.size) {
      if (this.fullRelease) {
        process.stderr.write('Release UI tests did not complete the required variants.\n');
        return { status: 'failed' };
      }
      return;
    }
    if (this.fullRelease) return;
    if ([...this.passed.values()].some((count) => count === 0)) return;
    fs.writeFileSync(
      this.destination,
      JSON.stringify(
        this.plan
          ? { cases: casesDigest(this.inventory), files: [...this.passed.keys()].sort() }
          : [...this.passed.keys()].sort()
      ),
      {
        flag: 'wx',
        mode: 0o600,
      }
    );
  }
}
