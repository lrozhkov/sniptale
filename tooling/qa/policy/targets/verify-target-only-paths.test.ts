import { afterEach, expect, it, vi } from 'vitest';

import childProcess from 'node:child_process';
import fs, {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { currentLegacyReferenceRecords } from './target-only-path-inventory.mjs';
import { runTargetOnlyPathCheck, targetOnlyPathErrors } from './verify-target-only-paths.mjs';
import { targetOnlyReferenceRecords } from './target-only-path-references.mjs';
import { readTargetOnlyPathPolicy } from './target-only-path-policy.mjs';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { force: true, recursive: true });
});

function write(root: string, path: string, source = '') {
  const output = join(root, path);
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, source);
}

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'target-only-paths-'));
  roots.push(root);
  write(
    root,
    'tooling/configs/qa/target-only-paths.data.json',
    JSON.stringify({
      schemaVersion: 2,
      physicalRetiredRoots: ['src', 'public'],
      retiredRootFiles: ['vite.config.ts'],
      retiredControlPrefixes: ['tooling/qa/policy/migration-move-'],
      retiredControls: [
        { path: 'tooling/configs/qa/migration-owner-map.data.json', action: 'remove' },
      ],
      effectV1RetiredPaths: [],
      requiredTargets: ['apps/extension/src/background/index.ts'],
    })
  );
  write(root, '.oxfmtignore', '*.md\n');
  write(root, 'README.md', '# Repository\n');
  write(root, 'docs/README.md', '# Docs\n\n## Documentation policy\n');
  write(
    root,
    'tooling/configs/qa/docs-topology.data.json',
    JSON.stringify({
      schemaVersion: 2,
      activeIndex: 'docs/README.md',
      activeDocuments: [],
      generatedDocuments: [],
      rootDocuments: ['README.md'],
      skillDocuments: [],
      productDocuments: [],
      requiredIndexContractFragments: ['## Documentation policy'],
      retiredActivePrefixes: ['docs/deprecated/', 'docs/migrations/', 'docs/research/'],
      retiredActivePaths: ['docs/tooling/old.md'],
      forbiddenActiveFragments: ['OSS Transformation Program'],
    })
  );
  write(root, 'apps/extension/src/background/index.ts', 'export {};\n');
  return root;
}

function readDocsPolicy(root: string) {
  return JSON.parse(readFileSync(join(root, 'tooling/configs/qa/docs-topology.data.json'), 'utf8'));
}

function writeDocsPolicy(root: string, policy: object) {
  write(root, 'tooling/configs/qa/docs-topology.data.json', JSON.stringify(policy));
}

it('preserves every text reference family, ordering, qualification and line numbers', () => {
  const policy = readTargetOnlyPathPolicy(fixture());
  const references = [
    'src/manifest.json',
    'src/vite-env.d.ts',
    'src/background',
    'src/editor',
    'src/effect-runtime-sandbox',
    'apps/extension/src/package-renderer-sandbox',
    'apps/extension/src/features/video/project/video-pack',
    'apps/extension/src/composition/persistence/template-packs',
    'features/video/composition/template-instances',
    'features/video/composition/package-renderer',
    'offscreen/project-export/package-renderer',
    'video-editor/preview/stage/scene/package-renderer-cache',
    'src/shared',
    'src/workflows',
    'public/fonts',
    'public/icons',
    'postcss.config.js',
    'tailwind.config.js',
    'vite.config.ts',
    'vite.content-runtime-build-id.ts',
    'vite.injected-build.ts',
    'vite.injected-build-shim-guard.ts',
  ];
  const path = 'docs/engineering/live.md';
  const text = [
    'No matching reference here.',
    ...references.map((reference) => `Read ${reference} and ${reference}.`),
    'apps/extension/src/background packages/foundation/src/shared apps/extension/public/icons',
  ].join('\r\n');
  expect(targetOnlyReferenceRecords(path, text, policy)).toEqual(
    references.map((reference, index) => ({
      classification: 'active-stale-reference',
      disposition: 'rewrite',
      kind: 'path-reference',
      line: index + 2,
      path,
      reference,
    }))
  );
});

it('detects policy-only control references after the policy changes', () => {
  const root = fixture();
  const policy = readTargetOnlyPathPolicy(root);
  policy.retiredControls = [{ path: 'legacy/control', action: 'remove' }];
  policy.retiredControlPrefixes = ['obsolete/'];
  const path = 'docs/engineering/live.md';
  expect(
    targetOnlyReferenceRecords(
      path,
      'clean\nlegacy/control obsolete/first obsolete/next.',
      policy
    ).map(({ line, reference }) => ({ line, reference }))
  ).toEqual([
    { line: 2, reference: 'legacy/control' },
    { line: 2, reference: 'obsolete/first' },
    { line: 2, reference: 'obsolete/next' },
  ]);
});

it('detects escaped module, mock and source-reading literals through the AST pass', () => {
  const root = fixture();
  const path = 'tooling/qa/core/escaped.test.ts';
  write(
    root,
    path,
    String.raw`import '../../../\u0073rc/shared/types';
vi.mock('../../../\x73rc/content/runtime');
readFileSync('../../../\u0073rc/background/index.ts');`
  );
  expect(targetOnlyPathErrors(root)).toEqual(
    expect.arrayContaining([
      `stale module path: ${path}:1 -> ../../../src/shared/types`,
      `stale module path: ${path}:2 -> ../../../src/content/runtime`,
      `stale source-reading path: ${path}:3 -> ../../../src/background/index.ts`,
    ])
  );
});

it('accepts a target-only tree and retained negative fixture text', () => {
  const root = fixture();
  write(
    root,
    'tooling/qa/core/example.test.ts',
    'const fixture = "import \'../../../../src/shared/types\'";\n'
  );
  write(
    root,
    'tooling/qa/guards/example/test-support.ts',
    'export const retiredOwnerFixture = "src/shared/example.ts";\n'
  );

  expect(targetOnlyPathErrors(root)).toEqual([]);
});

it('accepts exact legacy paths only in tracked historical control records', () => {
  const root = fixture();
  write(
    root,
    'tooling/configs/qa/gitleaks-baseline.json',
    '[{"File":"src/shared/security/secret-redaction.test.ts"}]\n'
  );
  write(
    root,
    'tooling/configs/qa/technical-debt.data.json',
    '{"scope":{"file":"src/shared/security/secret-redaction.test.ts"}}\n'
  );

  expect(targetOnlyPathErrors(root)).toEqual([]);
});

it('rejects retired roots, controls and active path literals', () => {
  const root = fixture();
  write(root, 'src/background/index.ts', 'export {};\n');
  write(root, 'vite.config.ts', 'export {};\n');
  write(root, 'tooling/configs/qa/migration-owner-map.data.json', '{}\n');
  write(root, 'tooling/qa/policy/migration-move-old.mjs', 'export {};\n');
  write(
    root,
    'docs/engineering/live.md',
    [
      'Import from src/content/index.ts.',
      'Load src/manifest.json.',
      'Run tooling/qa/policy/migration-move-manifest.mjs.',
    ].join('\n')
  );

  expect(targetOnlyPathErrors(root)).toEqual(
    expect.arrayContaining([
      'active legacy path reference: docs/engineering/live.md:1 -> src/content',
      'active legacy path reference: docs/engineering/live.md:2 -> src/manifest.json',
      'active legacy path reference: docs/engineering/live.md:3 -> ' +
        'tooling/qa/policy/migration-move-manifest.mjs',
      'retired migration control remains: tooling/configs/qa/migration-owner-map.data.json',
      'retired root path remains: src',
      'retired root path remains: vite.config.ts',
    ])
  );
  expect(targetOnlyPathErrors(root)).toContain(
    'retired migration control prefix remains: tooling/qa/policy/migration-move-'
  );
});

it('rejects a dangling physical-root symlink', () => {
  const root = fixture();
  symlinkSync('missing-target', join(root, 'public'));

  expect(targetOnlyPathErrors(root)).toContain('retired root path remains: public');
});

it('rejects stale imports and mocks even inside tests', () => {
  const root = fixture();
  write(
    root,
    'apps/extension/src/background/stale.test.ts',
    "import '../../../../src/shared/types';\nvi.mock('../../../../src/content/runtime');\n"
  );

  expect(targetOnlyPathErrors(root)).toEqual(
    expect.arrayContaining([
      expect.stringContaining('stale module path: apps/extension/src/background/stale.test.ts'),
    ])
  );
});

it('rejects retired Engine1 physical owners and active source references', () => {
  const root = fixture();
  const policy = JSON.parse(
    readFileSync(join(root, 'tooling/configs/qa/target-only-paths.data.json'), 'utf8')
  );
  policy.physicalRetiredRoots.push('apps/extension/src/package-renderer-sandbox');
  write(root, 'tooling/configs/qa/target-only-paths.data.json', JSON.stringify(policy));
  write(root, 'apps/extension/src/package-renderer-sandbox/index.ts', 'export {};\n');
  write(
    root,
    'apps/extension/src/background/stale-engine1.ts',
    "import 'apps/extension/src/features/video/project/video-pack/runtime';\n"
  );

  expect(targetOnlyPathErrors(root)).toEqual(
    expect.arrayContaining([
      'retired root path remains: apps/extension/src/package-renderer-sandbox',
      expect.stringContaining('active legacy path reference'),
    ])
  );
});

it('rejects dynamic, require, alias, source-reading, config, CSS and JSON legacy paths', () => {
  const root = fixture();
  write(
    root,
    'apps/extension/src/background/stale-paths.ts',
    [
      "void import('../../../../src/content/runtime');",
      "require('../../../../src/shared/types');",
      "new URL('../../../../src/background/worker.ts', import.meta.url);",
    ].join('\n')
  );
  write(root, 'tsconfig.json', '{"paths":{"@old/*":["src/features/*"]}}\n');
  write(root, 'apps/extension/src/popup/stale.css', 'url("../../../../public/icons/icon.svg");\n');
  write(root, 'apps/extension/build/stale.json', '{"input":"src/popup/index.html"}\n');
  write(
    root,
    'tooling/qa/core/stale-source-reader.test.ts',
    "readFileSync(new URL('../../../src/content/runtime.ts', import.meta.url), 'utf8');\n"
  );

  expect(targetOnlyPathErrors(root)).toEqual(
    expect.arrayContaining([
      expect.stringContaining('stale module path: apps/extension/src/background/stale-paths.ts'),
      'active legacy path reference: apps/extension/build/stale.json:1 -> src/popup',
      'active legacy path reference: apps/extension/src/popup/stale.css:1 -> public/icons',
      'active legacy path reference: tsconfig.json:1 -> src/features',
      expect.stringContaining(
        'stale source-reading path: tooling/qa/core/stale-source-reader.test.ts'
      ),
    ])
  );
});

it('rejects unclassified, dangling, retired, clone-specific and extra-index documentation', () => {
  const root = fixture();
  write(
    root,
    'docs/README.md',
    [
      '[missing](missing.md)',
      'See docs/deprecated/history.md.',
      '[clone](C:\\Users\\person\\sniptale\\AGENTS.md)',
      '[reference][owner]',
      '[owner]: architecture/owner.md',
      'OSS Transformation Program',
    ].join('\n')
  );
  write(root, 'docs/architecture/README.md', '# Extra index\n');
  write(root, 'docs/architecture/owner.md', '# Owner\n');
  write(root, 'docs/unclassified.md', '# Unclassified\n');
  const policy = readDocsPolicy(root);
  policy.activeDocuments.push('docs/architecture/README.md', 'docs/architecture/owner.md');
  writeDocsPolicy(root, policy);

  expect(targetOnlyPathErrors(root)).toEqual(
    expect.arrayContaining([
      'active document is missing from docs/README.md: docs/architecture/owner.md',
      'clone-specific repository path: docs/README.md',
      'dangling Markdown link: docs/README.md -> missing.md',
      'docs must have exactly one active index',
      'reference-style Markdown link is not allowed: docs/README.md:5',
      'retired documentation authority in docs/README.md: docs/deprecated/',
      'retired documentation authority in docs/README.md: OSS Transformation Program',
      'unclassified documentation: docs/unclassified.md',
    ])
  );
});

it('rejects retired documentation trees and Markdown formatter admission', () => {
  const root = fixture();
  write(root, 'docs/deprecated/history.md', '# Historical\n');
  write(root, 'docs/research/notes.md', '# Research\n');
  write(root, 'docs/migrations/plan.md', '# Migration\n');
  write(root, '.oxfmtignore', 'src/**\n');

  expect(targetOnlyPathErrors(root)).toEqual(
    expect.arrayContaining([
      'retired active documentation prefix remains: docs/deprecated/',
      'retired active documentation prefix remains: docs/migrations/',
      'retired active documentation prefix remains: docs/research/',
      'Markdown must remain excluded from formatting',
    ])
  );
});

it('rejects restoration of the retired documentation archive policy', () => {
  const root = fixture();
  const policy = readDocsPolicy(root);
  policy.archiveIndex = 'docs/deprecated/README.md';
  writeDocsPolicy(root, policy);

  expect(() => targetOnlyPathErrors(root)).toThrow('invalid docs topology policy');
});

it('rejects removal of the documentation index contract', () => {
  const root = fixture();
  write(root, 'docs/README.md', '# Docs\n');

  expect(targetOnlyPathErrors(root)).toContain(
    'documentation index contract is incomplete: ## Documentation policy'
  );
});

it('rejects hard-wrapped prose in authored and generated Markdown', () => {
  const root = fixture();
  write(root, 'docs/current.md', '# Current\n\nFirst physical line\nsecond physical line\n');
  write(root, 'docs/generated.md', '# Generated\n\nGenerated first line\ngenerated second line\n');
  write(root, 'NOTICE', 'First notice line\nsecond notice line\n');
  write(root, 'docs/README.md', '# Docs\n\n- [Current](current.md)\n- [Generated](generated.md)\n');
  const policy = readDocsPolicy(root);
  policy.activeDocuments.push('docs/current.md');
  policy.generatedDocuments.push('docs/generated.md');
  writeDocsPolicy(root, policy);

  expect(targetOnlyPathErrors(root)).toEqual(
    expect.arrayContaining([
      'documentation uses a hard-wrapped paragraph: NOTICE:2',
      'documentation uses a hard-wrapped paragraph: docs/current.md:4',
      'documentation uses a hard-wrapped paragraph: docs/generated.md:4',
    ])
  );
});

it('accepts canonical effect build imports but rejects a retired root import in that helper', () => {
  const root = fixture();
  const path = 'apps/extension/build/video-effects.ts';
  write(
    root,
    path,
    "import { parse } from '../src/features/video/project/effect-bundle/manifest';"
  );
  expect(targetOnlyPathErrors(root).filter((error) => error.includes(path))).toEqual([]);
  const invalidRoot = fixture();
  write(
    invalidRoot,
    path,
    "import { parse } from '../../../src/features/video/project/effect-bundle/manifest';"
  );
  expect(targetOnlyPathErrors(invalidRoot)).toContain(
    `stale module path: ${path}:1 -> ../../../src/features/video/project/effect-bundle/manifest`
  );
});

it('accepts argument-free file handle reads without treating them as path literals', () => {
  const root = fixture();
  write(
    root,
    'tooling/read-owned.mjs',
    'export async function read(handle) { return handle.readFile(); }'
  );
  expect(targetOnlyPathErrors(root)).toEqual([]);
});

it('recognizes a registered development surface config while blocking retired root and unknown configs', () => {
  const policy = readTargetOnlyPathPolicy(fixture());
  expect(
    targetOnlyReferenceRecords(
      'tooling/dev-surface/server.mjs',
      "const file = resolve(root, 'tooling/dev-surface/vite.config.ts');",
      policy
    )
  ).toEqual([]);
  for (const reference of ['vite.config.ts', './vite.config.ts', 'unknown/vite.config.ts']) {
    expect(
      targetOnlyReferenceRecords(
        'tooling/dev-surface/server.mjs',
        `const file = '${reference}';`,
        policy
      )
    ).toEqual([expect.objectContaining({ reference: 'vite.config.ts', disposition: 'rewrite' })]);
  }
});

it('reads the path inventory once and rechecks edited source on the next pass', () => {
  const root = fixture();
  const file = 'tooling/qa/core/edited.test.ts';
  write(root, file, 'export {};');
  const list = vi.spyOn(childProcess, 'execFileSync').mockImplementation(() => {
    throw new Error('Git unavailable');
  });
  const read = vi.spyOn(fs, 'readFileSync');
  try {
    syncBuiltinESMExports();
    expect(targetOnlyPathErrors(root)).toEqual([]);
    write(
      root,
      file,
      String.raw`export * from '../../../\u0073rc/editor/old';
new URL('../../../\u0073rc/content/old', import.meta.url);`
    );
    expect(targetOnlyPathErrors(root)).toEqual([
      'stale module path: ' + file + ':1 -> ../../../src/editor/old',
      'stale source-reading path: ' + file + ':2 -> ../../../src/content/old',
    ]);
    expect(list).toHaveBeenCalledTimes(2);
    expect(read.mock.calls.filter(([name]) => name === join(root, file))).toHaveLength(2);
  } finally {
    read.mockRestore();
    list.mockRestore();
    syncBuiltinESMExports();
  }
});

it('skips vanished paths without hiding errors raised by a module check', () => {
  const root = fixture();
  const file = 'apps/extension/src/background/index.ts';
  const failure = Object.assign(new Error('missing input inside the collector'), {
    code: 'ENOENT',
  });
  const onModule = vi.fn(() => {
    throw failure;
  });

  expect(() =>
    currentLegacyReferenceRecords(root, {
      paths: ['removed.ts', file],
      onModule,
    })
  ).toThrow(failure);
  expect(onModule).toHaveBeenCalledExactlyOnceWith(file, 'export {};\n');
});

it('reports a directory disguised as code even when text references ignore directories', () => {
  const root = fixture();
  symlinkSync(join(root, 'docs'), join(root, 'directory.ts'), 'junction');
  expect(currentLegacyReferenceRecords(root, { paths: ['directory.ts'] })).toEqual([]);
  expect(() => targetOnlyPathErrors(root)).toThrow(expect.objectContaining({ code: 'EISDIR' }));
});

it('reapplies live target policy to cached modules and readers while preserving escapes', () => {
  const root = fixture();
  const file = 'tooling/qa/core/paths.test.ts';
  const subject = '../../../tooling/qa/old-entry.ts';
  const rule = 'tooling/configs/qa/target-only-paths.data.json';
  write(
    root,
    file,
    [
      "type Example = import('" + subject + "').Example;",
      "new URL('" + subject + "', import.meta.url);",
      "vi.doMock('" + subject + "');",
      "fs.readFileSync('" + subject + "');",
    ].join('\n')
  );
  const scan = () => {
    const result = runTargetOnlyPathCheck({ root, reuseSyntax: true });
    expect(result.violations).toEqual(targetOnlyPathErrors(root));
    return result;
  };
  expect(scan().violations).toEqual([]);
  const policy = JSON.parse(readFileSync(join(root, rule), 'utf8'));
  policy.retiredControls.push({ path: 'tooling/qa/old-entry.ts', action: 'remove' });
  write(root, rule, JSON.stringify(policy));
  expect(scan()).toMatchObject({
    ownerSyntax: { parsed: 0, reused: 2 },
    violations: expect.arrayContaining([
      'stale module path: ' + file + ':1 -> ' + subject,
      'stale source-reading path: ' + file + ':2 -> ' + subject,
      'stale module path: ' + file + ':3 -> ' + subject,
      'stale source-reading path: ' + file + ':4 -> ' + subject,
    ]),
  });
  const escaped = "export * from '../../../\\u0073rc/editor/old';";
  write(root, file, escaped);
  for (const result of [scan(), scan()]) {
    expect(result.ownerSyntax).toEqual({ parsed: 1, reused: 1 });
    expect(result.violations).toContain(
      'stale module path: ' + file + ':1 -> ../../../src/editor/old'
    );
  }
  rmSync(join(root, file));
  write(root, 'docs/deprecated/old.md', '# Gone');
  expect(scan().violations).toContainEqual(expect.stringContaining('docs/deprecated/'));
});
