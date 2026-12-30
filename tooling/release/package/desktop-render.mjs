import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, version as esbuildVersion } from 'esbuild';
import { createReleaseSafeDependencyAliasPlugin } from '../../../apps/extension/build/injected-build-support.ts';
import { normalizeMediabunny } from '../../ci/mediabunny/normalize.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const entry = 'apps/extension/src/composition/video-review/desktop-render.ts';

// These modules require editor-only assets or storage. The closed recipe excludes their features.
// Fail on accidental use and let esbuild reject any new import absent from this explicit list.
function isolatedFeatures(unavailable) {
  const absent = new Map([
    ['composition/persistence/projects/index.ts', ['getProjectAsset']],
    [
      'workflows/video-review/export-checkpoints.ts',
      ['openReviewExportCheckpoint', 'reviewCheckpointFrameCount', 'reviewRetainedTimeRanges'],
    ],
    ['platform/i18n/index.ts', ['translate', 'getCurrentLocale']],
    [
      'workflows/fonts/prepare.ts',
      [
        'LibraryFontUnavailable',
        'getPreparedFont',
        'prepareLibraryFonts',
        'fontCoverage',
        'subscribeFontReady',
        'firstMissingGlyph',
        'fontSource',
      ],
    ],
    [
      'features/video/composition/export-enhancement/enhancer.ts',
      ['ExportEnhancementError', 'createExportEnhancer', 'probeEnhancementCapabilities'],
    ],
    [
      'features/video/project/transition/gl-catalog.ts',
      [
        'GL_TRANSITIONS',
        'GL_TRANSITION_RESOURCES',
        'resolveGlTransition',
        'glTransitionControls',
        'createGlTransitionSelection',
        'glTransitionParameters',
        'glTransitionUniforms',
        'parseGlTransitionSelection',
      ],
    ],
    [
      'features/video/audio/effects/catalog.ts',
      [
        'expandAudioProcessing',
        'getAudioEffectDefinition',
        'createAudioEffectInstance',
        'activeProcessingChains',
        'hasAudioProcessing',
        'placementProcessing',
        'unavailableAudioProcessor',
        'getFaustModule',
        'audioEffectKinds',
        'AUDIO_DSP_ASSETS',
      ],
    ],
    ['features/video/audio/effects/assets.ts', ['prepareAudioProcessing']],
    [
      'features/browser-frame/appearance.ts',
      ['composeWindowHeaderSvg', 'composeFittedWindowHeaderSvg'],
    ],
    [
      'workflows/video-review/sequence-media.ts',
      ['isUnavailableSequenceMedia', 'firstSequenceVideo', 'createReviewSequenceMedia'],
    ],
    [
      'workflows/video-review/sequence-events.ts',
      [
        'sequenceEventClock',
        'createSequenceEvents',
        'capturedEvents',
        'scanSequenceEvents',
        'sequenceHistory',
      ],
    ],
  ]);
  return {
    name: 'sniptale:closed-render-recipe',
    setup(builder) {
      const block = (path, contents) => {
        unavailable.add(relative(root, path).replaceAll('\\', '/'));
        return { contents, loader: 'js' };
      };
      builder.onLoad({ filter: /apple-shapes\.json$/ }, ({ path }) => {
        if (
          path ===
          resolve(root, 'apps/extension/src/features/video/project/cursor-motion/apple-shapes.json')
        )
          return block(
            path,
            'export default new Proxy({},{get(){throw new Error("Unsupported Desktop artwork")}})'
          );
      });
      builder.onLoad({ filter: /lottie-schema\.generated\.js$/ }, ({ path }) => {
        if (
          path ===
          resolve(
            root,
            'packages/runtime-contracts/src/animation-template/lottie-schema.generated.js'
          )
        )
          return block(
            path,
            'export default function(){throw new Error("Unsupported Desktop animation")}'
          );
      });
      builder.onLoad({ filter: /\.ts$/ }, ({ path }) => {
        const file = relative(resolve(root, 'apps/extension/src'), path).replaceAll('\\', '/');
        const exports = absent.get(file);
        if (!exports) return;
        return block(
          path,
          exports
            .map(
              (name) =>
                'export function ' + name + '(){throw new Error("Unsupported Desktop feature")}'
            )
            .join('\n')
        );
      });
    },
  };
}

async function bundle({ entry, startup, binding }) {
  const unavailable = new Set();
  const result = await build({
    absWorkingDir: root,
    bundle: true,
    write: false,
    metafile: true,
    target: 'chrome130',
    minify: true,
    platform: 'browser',
    format: 'esm',
    charset: 'utf8',
    legalComments: 'inline',
    outfile: 'engine.js',
    define: {
      'import.meta.env.VITE_SNIPTALE_PREPARED_PLAYBACK': 'undefined',
      'import.meta.env.VITE_SNIPTALE_PREPARED_SCENE': 'undefined',
      'import.meta.env.PROD': 'true',
      'import.meta.env.DEV': 'false',
      'import.meta.env.MODE': '"production"',
    },
    plugins: [createReleaseSafeDependencyAliasPlugin(root), isolatedFeatures(unavailable)],
    stdin: {
      resolveDir: root,
      contents: `import {${startup}} from './${entry}';
      const lifetime = new AbortController();
      addEventListener('pagehide', () => lifetime.abort(), {once:true});
      await ${startup}(lifetime.signal${binding ? ', ' + binding : ''});`,
    },
  });
  const [output, ...other] = Object.values(result.metafile.outputs);
  if (!output || other.length || output.imports.length || result.outputFiles.length !== 1)
    throw new Error('Desktop renderer must be a self-contained module');
  const inputs = Object.entries(output.inputs)
    .filter(([file, info]) => info.bytesInOutput && file !== '<stdin>')
    .map(([file]) => file)
    .sort();
  return { js: result.outputFiles[0].contents, inputs, unavailable };
}

export async function desktopNotices(inputs, entries) {
  const archives = new Map();
  const packages = new Set();
  for (const input of inputs) {
    if (!input.startsWith('node_modules/')) continue;
    const owner = entries
      .filter((dep) => input.startsWith(dep.packagePath + '/'))
      .sort((a, b) => b.packagePath.length - a.packagePath.length)[0];
    if (!owner) throw new Error('Missing Desktop dependency notice for ' + input);
    packages.add(owner);
  }
  for (const entry of packages) {
    for (const file of [entry, ...(entry.modifiedSource?.files ?? [])]) {
      const bytes = await readFile(resolve(root, file.archivePath));
      if (sha(bytes) !== file.sha256) throw new Error('Desktop notice digest mismatch');
      archives.set(file.archivePath, bytes);
    }
  }
  return { packages: [...packages], archives };
}

export function desktopPackage() {
  return isolatedRenderPackage({
    profileId: 'avc-mf',
    entry,
    startup: 'renderDesktopJob',
    build: 'build:desktop-render',
    sources: [],
    standalone: true,
  });
}

/** Both private hosts build the same closed feature set with their own transport adapter. */
export async function isolatedRenderPackage(options) {
  normalizeMediabunny({ root, check: true });
  const { js, inputs, unavailable } = await bundle(options);
  const manifest = JSON.parse(
    await readFile(resolve(root, 'THIRD_PARTY_DEPENDENCIES.json'), 'utf8')
  );
  const { packages, archives } = await desktopNotices(inputs, manifest.entries);
  const html =
    '<!doctype html>\n<meta charset="utf-8">\n<title>Sniptale</title>\n' +
    '<script type="module" src="./engine.js"></script>\n';
  const files = new Map([['index.html', html], ['engine.js', js], ...archives]);
  if (options.standalone) {
    for (const name of ['NOTICE', 'LICENSE']) files.set(name, await readFile(resolve(root, name)));
  }
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: root,
    encoding: 'utf8',
  }).trim();
  const disabled = inputs.filter((path) => path.startsWith('(disabled):') || unavailable.has(path));
  const sources = [
    ...new Set([
      ...inputs.filter((path) => !disabled.includes(path)),
      'tooling/release/package/desktop-render.mjs',
      ...options.sources,
      'apps/extension/build/injected-build-support.ts',
      'tooling/ci/mediabunny/normalize.mjs',
      'package-lock.json',
      'THIRD_PARTY_DEPENDENCIES.json',
    ]),
  ].sort();
  const digests = await Promise.all(
    sources.map(async (path) => ({ path, sha256: sha(await readFile(resolve(root, path))) }))
  );
  const allowlist = ['index.html', 'engine.js'];
  const resources = Array.from(files, ([file, data]) => ({ file, sha256: sha(data) })).filter(
    ({ file }) => options.standalone || allowlist.includes(file)
  );
  const metadata = {
    engine: 'sniptale-1',
    recipeVersion: 1,
    profileId: options.profileId,
    revision,
    reproduce: ['npm ci', 'npm run dependencies:normalize', 'npm run ' + options.build],
    node: process.version,
    esbuild: esbuildVersion,
    allowlist,
    resources,
    packages,
    sources: digests,
    disabled,
  };
  files.set('manifest.json', JSON.stringify(metadata, null, 2) + '\n');
  return { files, metadata };
}

// Build a fresh tree so a previous dependency or a partial build never enters the release.
export async function publishDesktopPackage(base, files) {
  const parent = dirname(base);
  await mkdir(parent, { recursive: true });
  const staging = await mkdtemp(resolve(parent, '.desktop-'));
  const output = resolve(staging, 'ready');
  const previous = resolve(staging, 'previous');
  let restore = false;
  try {
    for (const [file, data] of files) {
      const path = resolve(output, file);
      if (
        file
          .split('/')
          .some((part) => !/^[A-Za-z0-9_@.-]+$/u.test(part) || part === '.' || part === '..')
      )
        throw new Error('Invalid Desktop package path');
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, data, { flag: 'wx' });
    }
    try {
      await rename(base, previous);
      restore = true;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    await rename(output, base);
    restore = false;
  } finally {
    if (restore) await rename(previous, base);
    await rm(staging, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { files, metadata } = await desktopPackage();
  await publishDesktopPackage(resolve(root, '.tmp/desktop-render'), files);
  const { revision, resources, packages } = metadata;
  process.stdout.write(
    JSON.stringify({ revision, resources: resources.slice(0, 2), packages: packages.length }) + '\n'
  );
}
