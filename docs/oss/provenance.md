# OSS provenance

Before you add or replace a release asset, establish its origin, license, local changes and exact bytes. Use the [release policy](../../tooling/configs/qa/oss-release.data.json) for the registered identities, source paths, archive paths and SHA-256 digests. A missing policy entry cannot establish authorship.

## Project material

[NOTICE](../../NOTICE) identifies Sniptale and declares `AGPL-3.0-or-later`. [LICENSE](../../LICENSE) contains the GNU AGPL v3 text. Check the [package metadata](../../package.json) against these declarations. For an individual asset, trace the source and changes through its records and Git history. Resolve missing or conflicting evidence before redistribution.

## Bundled fonts and media

| Material | Evidence to check |
| --- | --- |
| Marck Script | Compare each file with the installed package and the digest in `bundledAssets`. |
| Golos UI and Golos Text | Check the font files and license text under [UI styles](../../packages/ui/src/styles/). The installer places the license copies under `LICENSES/fonts/`. |
| Gallery fonts | Check the source archive, its digest, the individual file digests and the corresponding licenses. |
| Embedded fonts and adapted assets | Check the vendor records, local modifications, notices and hashes in `dependencyLegal` and [third-party notices](../../THIRD_PARTY_NOTICES.md). |
| Action sounds | Match the [source records](../licenses/action-sounds-v1.sources.json) against the [sample catalog](../../apps/extension/src/features/video/review/action-audio-catalog.ts) and [WAV files](../../apps/extension/public/action-sounds/v1/). |

The sound records identify CC0 recordings and the MP3 previews that supplied the samples. They stay in the source tree, outside the installer legal files. The WAV format cannot restore detail lost in the previews.

Keep font license terms separate from the project code license. Reuse [the canonical OFL text](../../LICENSES/OFL-1.1.txt) when the license bytes match. Preserve the required copyright notices.

## Dependency closure

The [legal generator](../../tooling/release/dependency-legal/generate-dependency-legal.mjs) uses production dependencies, the lockfile and reviewed sources. It maintains `THIRD_PARTY_DEPENDENCIES.json`, `THIRD_PARTY_NOTICES.md`, files under `LICENSES/dependencies/` and the policy digests. Regenerate them through `npm run release:legal`.

Use the installed license text when available. If a package lacks usable text, check the exact package identity against a versioned upstream tag or commit. Keep a local copy with a reviewed digest. A tag can move. A branch, catalog page or mutable metadata URL alone cannot establish the license bytes.

The full lockfile audit includes dependencies beyond the distributed product. Its software bill of materials and summary under `.tmp/licenses/` cannot replace the redistribution notices.

## Modified dependency source

For axe-core, the extension uses precompiled rules and messages. The build replaces three global lookups with `globalThis` and blocks the compilation of strings. Keep the copyright notices and license texts. Use the [axe-core source instructions](../../LICENSES/dependencies/axe-core-4.14.1-modified/README.md) to check the original file and restore the exact build input from the source archive.

For Mediabunny, preserve the MPL license and upstream source headers. The [reconstruction instructions](../../LICENSES/dependencies/mediabunny-1.66.8-modified/README.md) identify the upstream package and the modified files. Check the starting package, manifest, patch and compressed payload. Check the original and resulting file digests. The upstream tarball alone lacks the modifications.

The [source packager](../../tooling/release/package/dependency-source-archive.mjs) includes the license, instructions, manifest, patch and replacement payload. The [release procedure](release.md) distributes this archive beside the installer.

## Scope

This policy covers the [Sniptale GitHub extension release](https://github.com/lrozhkov/sniptale). It excludes browser stores, standalone packages and the native companion. The companion lives in a separate repository. See [generated project facts](../engineering/project-facts.md) for repository settings and [SECURITY.md](../../.github/SECURITY.md) for confidential reports.
