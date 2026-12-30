# Sniptale threat model

Review this model when a change affects privileged commands, storage, permissions, network destinations, portable formats, dependencies or release controls. Keep the documented boundary when moving code. Use [SECURITY.md](../../.github/SECURITY.md) to report a suspected vulnerability privately. See [generated project facts](../engineering/project-facts.md) for reporting and release information.

## Trust assumptions

Sniptale relies on Chromium, the extension runtime and the local operating system. A compromised profile or local account can expose stored data. Other applications with access to that account can read local render files. A browser grant, a loopback address or a successful capability check alone cannot authorize an operation.

Treat page scripts, frames, imported files, stored values, external processes and remote responses as untrusted inputs. A caller can replay a valid message after navigation, revocation or replacement of its target. Check authority again before the privileged action.

## Threats and invariants

| Invariant | Threat | Required control and remaining risk |
| --- | --- | --- |
| `INV-IPC-AUTH` | A frame impersonates a caller or replays a command. | [Background routes](../../apps/extension/src/background/runtime/routing/authorization/owned.ts) check the sender and request. [Offscreen](../../apps/extension/src/offscreen/runtime/authorization.ts) also checks freshness and command authority. A sender classification error can expose a route. |
| `INV-PAGE-CAPABILITY` | A page obtains tools beyond the user's choice. | Enforce the [site and file grants](manifest-permissions.md#authority-rules) at use. An all-sites grant remains broad. |
| `INV-CAPTURE-RETENTION` | Capture or recording exposes private content. | Limit capture to the selected source. Apply the [storage policy](data-handling.md) to media and recovery copies. Users can share exported content. |
| `INV-IMPORT-PARSE` | An archive or render input supplies hostile data. | Check bounds, formats, references and actual bytes before publication. Valid content can still mislead a user. |
| `INV-AI-SECRET-EGRESS` | A provider receives an unauthorized prompt or credential. | Restrict requests to [registered network owners](../../tooling/configs/qa/security-network-ownership.data.json). The selected provider receives the approved content. |
| `INV-PERSIST-ERASURE` | A delayed writer restores removed data. | Stop writers and check [local erasure](../../tooling/test/e2e/security/privacy-erasure.spec.ts). Remote replicas and independent backups can remain. |
| `INV-SANDBOX-ISOLATION` | A document or effect reaches extension privileges. | Isolate [Scenario HTML](../architecture/scenario-library-viewing.md#isolation) and [animations](../architecture/video-effect-bundles.md#runtime). Both rely on Chromium isolation. |
| `INV-DOM-SANITIZATION` | Hostile page markup reaches a viewer. | Keep [captured markup inert](../../tooling/test/e2e/security/hostile-page.spec.ts) through capture, storage and viewing. A sanitizer defect can affect later reads. |
| `INV-OBS-REDACTION` | Logs contain private data or access tokens. | Apply [storage and diagnostic limits](../../tooling/configs/qa/security-storage-ownership.data.json) before writing. Previously exported logs remain outside local cleanup. |
| `INV-NATIVE-TRUST` | A local process claims trusted status. | Check the protocol, connection and request. The extension cannot attest the installed host. |
| `INV-SUPPLY-CHAIN-PROVENANCE` | A dependency or build hook changes the evidence. | Require [trusted admission](../../tooling/ci/admit-candidate-proof.mjs). A compromised builder can still affect output. |
| `INV-ARTIFACT-BOUNDARY` | A package exposes extra code or permissions. | Check the [release artifact](../../tooling/release/artifact-security/artifact-security.mjs) before publication. Protect the release builder and its credentials. |

## Local process boundaries

The optional Desktop companion runs outside the extension package. The operating system and installer control host registration, binary loading and signing. [Check compatibility](../../apps/extension/src/background/runtime/native-app/compatibility.ts) before granting controller access. Check the protocol version, capability limits and request identity. Treat `signedBinary`, `rollbackProtected`, `notarized` and `packageIntegrity` as reports from that host. They cannot prove that the registered executable is genuine.

The [managed editor](../../apps/editor/http.mjs) checks the loopback host, session and origin for private transfers. Keep local file grants on the [private command path](../../apps/editor/service.mjs). A [system encoder check](../../apps/editor/render-bridge.mjs) cannot start an export. Require a separate job ticket for the current document and version.

The [standalone render service](../../apps/editor/render-service.mjs) accepts a bounded pairing request on its selected loopback port. For [HTTPS](data-handling.md#paired-local-render-server), require the selected host and a separate credential from the TLS proxy. Reject requests that mix the two modes. Check the extension origin and require both [pairing approvals](../../apps/editor/render-pairing.mjs). Bind each exchange to the connection and reject expired or repeated requests. A probe sends no media.

Each [Gallery export](../../apps/extension/src/background/runtime/native-app/render-job.ts) requires separate consent and a current source revision. Check the result before publication. Acknowledge delivery only after the Library commit.

## Supply-chain boundary

Treat pull requests, dependency hooks, child output, candidate controls and candidate images as untrusted. Give candidate execution no repository token, cloud credentials, OIDC authority or write access to the trusted checkout. The [trusted policy](../../tooling/configs/ci/trusted-admission-policy.json) binds proof to the candidate, controls, environment and output hashes. Follow [CI admission and reuse](../tooling/ci-cd.md), [OSS provenance](../oss/provenance.md) and the [release procedure](../oss/release.md).
