# Versions and compatibility

Use the product version to select an update. Use the build details to identify the installed files. Use the protocol to decide which operations can start.

## Identify a build

Open Settings in the extension or Desktop. For example, `0.5.3 alpha` is a version with a release stage. In `#41.2 · a1b2c3d4e5`, run number 41 produced the build on attempt 2. The suffix shows the first ten characters of the Git commit ID.

| Component | Source | Details |
| --- | --- | --- |
| Extension | Root `package.json` | `manifest.json` holds the numeric version and `version_name`. `build-info.json` in the ZIP gives the channel, full SHA and run identity. |
| Desktop | Desktop `Cargo.toml` | `sniptale-native-agent.exe --version-json` reports the application, installer, build and protocol versions. The Native host manifest has its own version. |
| Editor | Root `package.json` | `sniptale-editor version` shows the package, Editor API and content hash. The package stores the hash as `sniptaleBuildId`. |

A local build shows `local`. With `dirty`, the commit identifies the base only. Local changes can produce different bytes from the same commit. Use the archive digest to identify exact bytes. CI records the producing run ID, number and attempt. A later publication keeps these values.

## Prepare a release

### Extension

1. Choose a higher numeric `X.Y.Z`. Use three components from 0 to 65535 without leading zeros. Exclude `0.0.0`.
2. Run `npm run release:version -- X.Y.Z` from the repository root. Alternatively, run [Prepare version](../../.github/workflows/prepare-version.yml) on `main`. Check out the commit in the artifact name. Download the patch. Run `git apply --check version.patch`. Then run `git apply version.patch`.
3. Review the manifest, private packages, internal references, build layout, lockfile, notices and project facts. The command keeps the release stage and third-party dependency versions.
4. Commit the change before **Release checks**. Follow the [release procedure](../oss/release.md#publication) for the signed tag, preparation and publication.

Keep the tag `vX.Y.Z` on the checked commit. The two successful results, ZIP and image receipts must come from one attempt. [CI admission](../tooling/ci-cd.md#release-admission) checks the source, signature, hashes and attestations. A retry of a report cannot replace the original build.

### Desktop

In the Desktop repository, run `python3 tooling/release/windows/product_version.py X.Y.Z`. MSI limits the components to 255, 255 and 65535. Keep the private UI suffix separate from the EXE and MSI versions. Check the version with the same command without an argument.

Follow the Desktop instructions in `docs/oss/release.md`. Check the packaged EXE and MSI against the installed application. The public unsigned alpha uses a separate `v0.Y.Z-alpha.N` tag. It requires local acceptance of the exact bundle. A trusted laboratory installation cannot replace that check.

### Editor and npm

Run `npm run test:editor` before distribution. The build prepares `@sniptale/editor` in `.tmp/editor-package`. Check the package version and content hash after installation. Extension publication does not publish an npm package.

MCP reports the package version in `serverInfo.version`. MCP, the Editor API and the project format have separate versions. Each client checks the local service before it requests access or sends files. An older v1 service must report its API version in a valid doctor response on the same connection. For an unknown API, save your work and restart the service.

## Decide whether peers can work together

Release the extension first when possible. Users can update either side first. Different product versions and Git commits can work together.

1. The extension sends `extension.hello`. The bridge checks the origin and the offer before it opens IPC or starts Desktop. The running application checks again.
2. Both sides check the minimum product versions, the protocol and the settings schema. The [extension contract](../../packages/runtime-contracts/src/native-app/constants.ts) and Desktop `src/protocol/versions.rs` currently support only Native 2 with schema 1. The extension must offer `desktop-settings-v1` and `durable-media-ack-v1`. An older Desktop can accept these through `app.hello` without repeating both names.
3. For a future protocol, require both peers to agree on the highest common implemented pair. An older peer can use only the established 2/1 pair. A failed check ends the negotiation.
4. Check the [connection and trust requirements](native-app-integration.md). The channel, installation identity, user consent and current controller lease still apply. A repeated hello invalidates the previous grant. A late acknowledgement cannot remove a pending transfer from the previous session.

For example, a future peer that implements both 2/1 and a newer pair can still select 2/1. This works in either update order. If either peer removes 2/1, the other must support a common replacement. Advertise a new pair only after the implementation and the [shared cases](../../apps/extension/src/background/runtime/native-app/fixtures/native-handshake-v1.json) cover it.

## Diagnose a refusal

Check the message in Settings and the Desktop output from `sniptale-native-agent.exe --doctor-json`. Compare the versions and the selected channel before you retry.

| Result | Action |
| --- | --- |
| `app-upgrade-required` or `extension-upgrade-required` | Update the named product. |
| `incompatible-protocol` or `incompatible-settings` | Install versions that share a protocol and settings schema. Reconnect after the update. |
| Missing trust or controller access | Check the selected profile, installation and consent. Keep the trust checks enabled. |
| Unsupported render profile | Select an available profile. Capture remains available. |

The render contract checks the protocol, engine, recipe and profile before it transfers media. The existing `render-jobs-v1` identifier carries `protocolVersion: 2`. The number in the identifier does not select a wire protocol.
