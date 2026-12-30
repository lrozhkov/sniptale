# GitHub extension release

Use this procedure for the [Sniptale repository](https://github.com/lrozhkov/sniptale) and the [extension release scope](provenance.md#scope). See the [generated project facts](../engineering/project-facts.md) for repository settings. Report vulnerabilities through [SECURITY.md](../../.github/SECURITY.md).

## Local preparation

1. Install the [locked toolchain and dependencies](../tooling/wsl-setup.md#install).
2. Verify [provenance](provenance.md) for changed assets, dependencies, licenses and notices.
3. For a version change, follow [Versions and compatibility](../architecture/versioning.md#extension). The version command updates the legal files. For separate changes to legal inputs, run `npm run release:legal`. Inspect the generated files and [policy digests](../../tooling/configs/qa/oss-release.data.json). Do not edit generated legal text.
4. For tracked changes, run `npm run qa:release-harness` when preflight identifies harness or shared controls. Run `npm run qa:checkpoint` and complete the required reviews. For an authorized commit, use `npm run qa:closeout -- -m "chore(release): prepare release"`.

For local release diagnosis, run `npm run ci:proof` followed by `npm run ci:release` on the same inputs. A missing or incompatible proof blocks release verification. These commands do not publish.

Inspect the [installer ZIP](../../tooling/release/package/package-dist.mjs) under `build/`. Extract it into an empty directory to avoid stale assets. Verify the Manifest V3 entry points, legal files and modified dependency notice. For an unpacked smoke test, load `dist/`.

## Publication

Use a clean `main` checkout from the canonical repository. Verify release immutability and publisher access. Follow the [CI admission rules](../tooling/ci-cd.md#release-admission).

1. Commit the version before you dispatch [`Release checks`](../../.github/workflows/provenance.yml) on `main`. Wait for completion. Verify that `Checks / Release result` and `Release result` both succeeded in the attempt that produced the ZIP.
2. Create a signed annotated tag `vX.Y.Z` that matches the package version. Point it directly at the proven source commit. Push the tag. Verify that GitHub reports a valid signature.
3. Keep the same commit for preparation. If you need a later control change, merge it through a pull request. The [classifier](../../tooling/ci/post-proof-classifier.mjs) must accept the complete difference as `post-proof-only`.
4. Dispatch [Prepare release](../../.github/workflows/provenance-finalize.yml) from `main`. Set `proof_run_id` to the source run ID. Keep the tag on the source commit.
5. Verify the prepared files below. Dispatch [Publish release](../../.github/workflows/release.yml) from `main` with `release_tag`, `release_notes` and `provenance_run_id`. Use the successful **Prepare release** run ID for `provenance_run_id`.
6. Verify the published files and source links. Provide Corresponding Source for the exact release under `AGPL-3.0-or-later` on the same distribution channel. Include the tagged tree, lockfile, build and QA tools, notices and producing commit identity.

## Files and recovery

[Preparation](../../tooling/ci/prepare-release-assets.mjs) produces the installer, QA evidence ZIP, `sniptale-dependency-source-<version>.zip`, `sbom.cdx.json`, `provenance.json` and `SHA256SUMS`. The separate [dependency archive](provenance.md#modified-dependency-source) supplements the project source available at the same tag.

[Verification](../../tooling/ci/verify-release-assets.mjs) rejects missing, additional or changed files, inconsistent hashes and mismatched proof. Publication also verifies the tag, source attempt and attestations. Do not rebuild during deployment. Use [diagnostic mode](../tooling/operator-handbook.md#github-operations) to verify admission without publishing.

Before publication, revert the complete candidate if rollback is necessary. For an interrupted publication, inspect the existing release state before retrying with the same inputs. After publication, preserve history and issue corrections through a new commit and release.
