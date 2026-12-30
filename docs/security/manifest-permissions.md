# Manifest permissions

The [manifest](../../apps/extension/manifest.json) declares access. The [permission inventory](../../tooling/configs/qa/manifest-permissions.data.json) gives each grant its owner, route, purpose, disclosure and failure behavior. See [generated project facts](../engineering/project-facts.md) for the current grants. A browser grant alone cannot authorize a privileged command.

## Authority rules

Keep host access optional and extension pages usable without it. Use `activeTab` for a user action on the current tab. For persistent access, request the selected site or explicit all-sites access. Visible capture outside `activeTab` requires the literal `<all_urls>` grant.

The [page access owner](../../apps/extension/src/background/page-access/registration.ts) registers the HTTP and HTTPS shim only in the top frame. Inject the full runtime on demand. Keep static content scripts out of the manifest. On registration failure, restore previous grants and registrations. On revocation, remove affected registrations.

Local files require a separate Settings choice, the `file:///` grant and `extension.isAllowedFileSchemeAccess()`. Recheck all three before use. Remove the file registration if any condition fails. Keep website access independent.

## Network access

- Request the selected provider origin in Settings. Check the grant and [network egress policy](data-handling.md#network-egress) before sending AI data. The [provider catalog](../../apps/extension/src/background/ai/settings/catalog-runtime.ts) checks access before reading credentials.
- The [vector catalog](../../apps/extension/src/background/vector-catalog/route.ts) requires network enablement, accepted disclosure and the selected HTTPS origin. Check the source generation and permission on each request. Preserve local elements on refusal.
- Only follow a Web Snapshot redirect if the capture session permits it. Use separate [redirect rules](../../apps/extension/src/platform/network/https-redirect-guard.ts) for anonymous GET and public HTTPS HEAD. Reject the request if rule installation fails. Check the final URL again.

## Library synchronization

Settings requests the final HTTPS origin for WebDAV or S3. For virtual addressing, include the bucket in the host. For path addressing, use the endpoint host. Check the selected root, bucket and prefix separately.

The [executor](../../apps/extension/src/workflows/sync-transfer/connection-requests.ts) rechecks the connection and grant before each request. Reject redirects. Never request additional access during execution. On revocation, stop active work without sending cleanup requests. Keep the queue and local files.

## Local render server

Settings or Gallery can request `http://127.0.0.1/*` or the selected `https://host/*` after a user action. Chrome grants access by host. Check the full HTTPS origin, including the port, separately. Never request all sites for export. The [worker](../../apps/extension/src/background/runtime/routing/authorization/owned.ts) checks the extension ID, top frame, active document and tab. Only Gallery can submit jobs. Require a separate user action for each job.

The [paired server](../../apps/extension/src/background/runtime/native-app/render-server.ts) requires matching approvals in the initiating document and terminal. It works without `nativeMessaging`. The [transport](../../apps/extension/src/background/runtime/native-app/server-transport.ts) checks the grant for each POST to `/render-jobs-v1/pair` or `/render-jobs-v1/exchange`. Omit browser credentials and reject redirects.

Desktop export requires loopback access, `nativeMessaging`, the current controller and a fresh ticket for each block. Settings requests native access. [Native revocation](../../apps/extension/src/background/runtime/native-app/permission-lifecycle.ts) disconnects the port and stops Desktop work. Loss of loopback access stops Desktop and loopback transfers. Loss of the selected HTTPS grant stops HTTPS transfers. Remove only the affected server trust. A new grant cannot restore a revoked session. Send no cleanup request after permission loss. Keep browser export available.

## Resource and runtime rules

Expose only the listed fonts, inert text cursor and recording permission frame through dynamic URLs. Reject wildcard resources and exposed runtime bundles. Keep the cursor free of scripts, external references and animation. Use `file:///*` only for resource matches. Expose the permission frame only on HTTP and HTTPS pages.

Share the offscreen document through its [lifecycle owner](../../apps/extension/src/background/offscreen-document/service.ts). Require an explicit action in visible extension controls before microphone access. After a toolbar action, the [frame](../../apps/extension/src/media-permission/index.ts) requests camera or microphone access for the extension. Target the canonical extension origin for device delegation and the private `MessagePort`.

The [sender policy](../../apps/extension/src/background/runtime/routing/boundary/sender-policy.ts) admits only `list-media-devices` with `requestPermission: false` from that child. Check the tab, frame, document, generation, epoch, recording identity and lease expiry. Keep device labels and capabilities private.

Show only the browser prompt during acquisition. On failure, show the error and keep the device off. Offer the fixed extension settings destination for an explicit denial. Never bypass host policy.

Retain one-time access through countdown. Release probes when recording acquires the sources or the user disables a device. Release remaining probes on cancellation, completion or disposal.

Extension pages allow packaged scripts and WASM compilation through `wasm-unsafe-eval`. Deny remote scripts, inline scripts and JavaScript string evaluation there. [Audio processing](../../apps/extension/src/features/video/audio/effects/assets.ts) checks fixed local module lengths and digests before compilation. Imports cannot select executable bytes.

Keep both sandboxes private. [Effects](../architecture/video-effect-bundles.md#runtime) deny network and storage access. [Scenario preview](../architecture/scenario-library-viewing.md#isolation) blocks connections and WASM compilation.

## Page recovery expiry

The [expiry alarm](../../apps/extension/src/background/page-recovery/ports.ts) carries only a deadline. Refuse expired data even if the alarm runs late. Retry cleanup at startup.

## Permission changes

Update the manifest and inventory together. Evaluate `downloads`, `desktopCapture` and `tabCapture` independently before changing their required status. Prove the checks at the owner, refusal, revocation and fallback before changing a grant. Check [both sandbox policies](../../tooling/release/artifact-security/sandbox-policy.mjs) in the packaged extension.
