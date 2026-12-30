import { audioEffects } from './build/audio-effects.ts';
import { compactColorCatalog } from './build/color-catalog.ts';
import { glTransitions } from './build/gl-transitions.ts';
import { lottieSchema } from './build/lottie-schema.ts';
import { normalizeMediabunny } from '../../tooling/ci/mediabunny/normalize.mjs';
import { buildIdentity, buildLabel } from '../../tooling/release/package/build-identity.mjs';
import {
  createBlobOnlyInlineWorkerPlugin,
  createStaticAxePlugin,
  createZodRuntimeFallbackPlugin,
  extensionWorkerOptions,
} from './build/injected-build-support.ts';
import { i18nCatalogs } from './build/i18n-catalogs.ts';
import { tourPlayerScript } from './build/tour-player-script.ts';
import { videoEffectResources } from './build/video-effect-resources.ts';
import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, join, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, defineConfig } from 'vite';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { crx } from '@crxjs/vite-plugin';
import tailwindcss from '@tailwindcss/vite';
import manifest from './manifest.json' with { type: 'json' };
import {
  buildContentRuntime,
  buildContentRuntimeShim,
  getTraceWsUrlForMode,
  isTraceMessagesEnabledForMode,
  shouldEmitBuildSourcemaps,
} from './build/injected-build.ts';
import { createContentRuntimeBuildId } from './build/content-runtime-build-id.ts';
import { extensionHtmlInputs } from './build/extension-html-inputs.ts';
import {
  createExtensionBuildLayout,
  extensionHarnessInputs,
  extensionRollupInputs,
  layoutPolicy,
} from './build/layout.ts';
import { buildManifestForMode, CHROME_BUILD_TARGET } from './build/manifest.ts';

const APP_ROOT = fileURLToPath(new URL('.', import.meta.url));
const BUILD_LAYOUT = createExtensionBuildLayout(APP_ROOT);
const identity = buildIdentity(BUILD_LAYOUT.repositoryRoot);
normalizeMediabunny({ root: BUILD_LAYOUT.repositoryRoot, check: true });
const REQUIRED_APP_HTML_OUTPUTS = [
  'apps/extension/src/camera-recorder/index.html',
  'apps/extension/src/design-system/index.html',
  'apps/extension/src/editor/index.html',
  'apps/extension/src/gallery/index.html',
  'apps/extension/src/media-permission/index.html',
  'apps/extension/src/offscreen/offscreen.html',
  'apps/extension/src/scenario-editor/index.html',
  'apps/extension/src/settings/index.html',
  'apps/extension/src/video-editor/index.html',
  'apps/extension/src/web-snapshot-viewer/index.html',
] as const;
const BUNDLED_FONT_FILES = [
  { folder: 'golos-ui', fileName: 'golos-ui-vf.woff2' },
  { folder: 'golos-text', fileName: 'golos-text-vf.woff2' },
] as const;
const RELEASE_OXC_MINIFY_OPTIONS = {
  codegen: { asciiOnly: false },
  compress: {
    dropConsole: true,
    dropDebugger: true,
  },
  mangle: true,
} as const;
const BUILD_ALIASES = Object.entries(layoutPolicy.aliases).map(([find, replacement]) => ({
  find: find === 'zod' ? /^zod$/u : find,
  replacement: resolvePath(BUILD_LAYOUT.repositoryRoot, replacement),
}));

export function createReactTransformPlugins() {
  return react({ jsxImportSource: 'react', jsxRuntime: 'automatic' });
}

function assertRequiredAppHtmlOutputs(): void {
  const declaredOutputs = new Set(layoutPolicy.htmlInputs.map((input) => input.outputPath));
  const missingOutputs = REQUIRED_APP_HTML_OUTPUTS.filter((path) => !declaredOutputs.has(path));
  if (missingOutputs.length > 0) {
    throw new Error(`Extension build layout is missing HTML outputs: ${missingOutputs.join(', ')}`);
  }
}

assertRequiredAppHtmlOutputs();

function buildDefines(mode: string) {
  return {
    __SNIPTALE_BUILD_LABEL__: JSON.stringify(buildLabel(identity)),
    __SNIPTALE_NATIVE_CHANNEL__: JSON.stringify(identity.channel),
    // Runtime tracing is opt-in because content-script websocket retries spam host-page consoles.
    __SNIPTALE_CONTENT_RUNTIME_BUILD_ID__: JSON.stringify(
      createContentRuntimeBuildId(mode, manifest.version)
    ),
    __TRACE_MESSAGES__: JSON.stringify(isTraceMessagesEnabledForMode(mode)),
    __SNIPTALE_SECURITY_E2E__: JSON.stringify(mode === 'security-e2e'),
    __SNIPTALE_TRACE_WS_URL__: JSON.stringify(getTraceWsUrlForMode(mode)),
    'globalThis.__SNIPTALE_RELEASE_BUILD__': JSON.stringify(mode === 'release'),
    __ENABLE_DESIGN_SYSTEM__: JSON.stringify(mode !== 'release'),
  };
}

function copyDevExtensionFonts(): Plugin {
  let copied = false;

  return {
    apply: 'serve',
    name: 'sniptale:copy-dev-extension-fonts',
    configureServer(server) {
      const copyFonts = async () => {
        if (copied) {
          return;
        }

        await Promise.all(
          BUNDLED_FONT_FILES.map(async ({ folder, fileName }) => {
            const source = join(
              BUILD_LAYOUT.repositoryRoot,
              'packages',
              'ui',
              'src',
              'styles',
              folder,
              fileName
            );
            const target = join(server.config.build.outDir, 'assets', fileName);
            await mkdir(dirname(target), { recursive: true });
            await copyFile(source, target);
          })
        );
        copied = true;
      };

      server.httpServer?.once('listening', () => {
        void copyFonts().catch((error: unknown) => {
          server.config.logger.warn(
            `Failed to copy dev extension fonts: ${
              error instanceof Error ? error.message : String(error)
            }`
          );
        });
      });
    },
  };
}

function createRollupOptions(mode: string) {
  return {
    cwd: BUILD_LAYOUT.repositoryRoot,
    input:
      mode === 'standalone'
        ? {
            gallery: join(APP_ROOT, 'apps/extension/src/gallery/index.html'),
            settings: join(APP_ROOT, 'apps/extension/src/settings/index.html'),
            effects: join(APP_ROOT, 'apps/extension/src/effect-runtime-sandbox/index.html'),
          }
        : extensionRollupInputs(BUILD_LAYOUT, mode),
    output: {
      charset: 'utf8' as const,
      entryFileNames: 'assets/[name].js',
      chunkFileNames: 'assets/[name]-[hash].js',
      assetFileNames: 'assets/[name].[ext]',
      ...(mode === 'release' ? { minify: RELEASE_OXC_MINIFY_OPTIONS } : {}),
    },
  };
}

/** Give mock pages their own module graph without replacing any extension output. */
function buildHarnessPages(mode: string): Plugin {
  const input = extensionHarnessInputs(BUILD_LAYOUT, mode);
  const audioRuntime = audioEffects();
  return {
    name: 'sniptale:separate-harness-build',
    apply: 'build',
    async writeBundle({ dir }) {
      if (Object.keys(input).length === 0) return;
      if (!dir) throw new Error('The browser harness requires an extension output directory.');
      await build({
        configFile: false,
        mode,
        root: BUILD_LAYOUT.appRoot,
        publicDir: resolvePath(BUILD_LAYOUT.appRoot, 'public'),
        base: './',
        define: buildDefines(mode),
        resolve: { alias: BUILD_ALIASES },
        plugins: [
          compactColorCatalog(),
          i18nCatalogs(BUILD_LAYOUT.repositoryRoot, { emitPackagedAssets: false }),
          createZodRuntimeFallbackPlugin(),
          createStaticAxePlugin(BUILD_LAYOUT.repositoryRoot),
          createBlobOnlyInlineWorkerPlugin(),
          tourPlayerScript(),
          { name: audioRuntime.name, resolveId: audioRuntime.resolveId },
          extensionHtmlInputs(BUILD_LAYOUT),
          tailwindcss(),
          createReactTransformPlugins(),
          {
            name: 'sniptale:harness-output-boundary',
            generateBundle: {
              order: 'post',
              handler(_options, bundle) {
                const unexpected = Object.keys(bundle).find(
                  (name) =>
                    !name.startsWith('harness-assets/') && !name.startsWith('tooling/test/harness/')
                );
                if (unexpected)
                  throw new Error(`Harness cannot write extension output: ${unexpected}`);
              },
            },
          },
        ],
        worker: extensionWorkerOptions(BUILD_LAYOUT.repositoryRoot),
        build: {
          outDir: dir,
          emptyOutDir: false,
          copyPublicDir: false,
          assetsDir: 'harness-assets',
          modulePreload: false,
          target: CHROME_BUILD_TARGET,
          chunkSizeWarningLimit: layoutPolicy.chunkSizeWarningLimitKb,
          sourcemap: shouldEmitBuildSourcemaps(mode),
          rollupOptions: {
            cwd: BUILD_LAYOUT.repositoryRoot,
            input,
            output: { charset: 'utf8' },
          },
        },
      });
    },
  };
}

export default defineConfig(({ mode }) => ({
  root: BUILD_LAYOUT.appRoot,
  cacheDir: resolvePath(BUILD_LAYOUT.repositoryRoot, '.tmp/vite-cache'),
  publicDir: resolvePath(BUILD_LAYOUT.appRoot, 'public'),
  base: './',
  plugins: [
    compactColorCatalog(),
    i18nCatalogs(BUILD_LAYOUT.repositoryRoot),
    createZodRuntimeFallbackPlugin(),
    createStaticAxePlugin(BUILD_LAYOUT.repositoryRoot),
    createBlobOnlyInlineWorkerPlugin(),
    tourPlayerScript(),
    videoEffectResources(join(APP_ROOT, 'public/video-effects')),
    lottieSchema(),
    glTransitions(),
    audioEffects(),
    extensionHtmlInputs(BUILD_LAYOUT),
    copyDevExtensionFonts(),
    tailwindcss(),
    createReactTransformPlugins(),
    ...(mode === 'standalone'
      ? [
          {
            name: 'sniptale:editor-services',
            transformIndexHtml: {
              order: 'pre' as const,
              handler(html: string, context: { filename: string }) {
                if (!context.filename.replaceAll('\\', '/').endsWith('/gallery/index.html'))
                  return html;
                return [
                  {
                    tag: 'script',
                    attrs: { type: 'module', src: '../offscreen/voice-input/standalone.ts' },
                    injectTo: 'head' as const,
                  },
                  {
                    tag: 'script',
                    attrs: { type: 'module', src: '../background/ai/standalone.ts' },
                    injectTo: 'head' as const,
                  },
                ];
              },
            },
          },
        ]
      : [
          crx({ manifest: buildManifestForMode(manifest, mode) }),
          {
            name: 'sniptale:build-identity',
            generateBundle() {
              const { version, version_name: versionName } = manifest;
              this.emitFile({
                type: 'asset',
                fileName: 'build-info.json',
                source: JSON.stringify({ version, versionName, ...identity }),
              });
            },
          } satisfies Plugin,
          buildContentRuntime(mode),
          buildContentRuntimeShim(mode),
          buildHarnessPages(mode),
        ]),
  ],
  define: {
    ...buildDefines(mode === 'standalone' ? 'release' : mode),
    __SNIPTALE_EDITOR_VERSION__: JSON.stringify(mode === 'standalone' ? manifest.version : null),
  },
  build: {
    outDir: BUILD_LAYOUT.outputRoot,
    ...(mode === 'standalone'
      ? { outDir: resolvePath(BUILD_LAYOUT.repositoryRoot, '.tmp/editor-web') }
      : {}),
    ...(mode === 'test-e2e'
      ? { outDir: resolvePath(BUILD_LAYOUT.repositoryRoot, '.tmp/e2e-builds/test') }
      : mode === 'security-e2e'
        ? { outDir: resolvePath(BUILD_LAYOUT.repositoryRoot, '.tmp/e2e-builds/security') }
        : mode === 'release' && process.env.SNIPTALE_RELEASE_E2E_OUTPUT === '1'
          ? { outDir: resolvePath(BUILD_LAYOUT.repositoryRoot, '.tmp/e2e-builds/release') }
          : {}),
    emptyOutDir: true,
    // Vite's preload helper resolves chunk URLs against the host page inside content scripts.
    modulePreload: false,
    chunkSizeWarningLimit: layoutPolicy.chunkSizeWarningLimitKb,
    target: CHROME_BUILD_TARGET,
    sourcemap: mode !== 'standalone' && shouldEmitBuildSourcemaps(mode),
    rollupOptions: createRollupOptions(mode),
  },
  worker: extensionWorkerOptions(BUILD_LAYOUT.repositoryRoot),
  resolve: {
    alias: BUILD_ALIASES,
  },
  // Dev server headers for FFmpeg SharedArrayBuffer support (local development only)
  server: {
    fs: {
      strict: true,
      allow: [BUILD_LAYOUT.appRoot, ...BUILD_LAYOUT.externalInputRoots],
    },
    headers: {
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Cross-Origin-Opener-Policy': 'same-origin',
    },
  },
}));
