# Desktop connection protocol

## Ownership

The extension connects to Desktop through Native Messaging. Both peers require [protocol version 2](../../packages/runtime-contracts/src/native-app/constants.ts).

- Desktop controls native capture, recording, hotkeys, telemetry, save directories and the choice of browser destination.
- Extension Settings requests `nativeMessaging`, shows connection status and lets the user grant or revoke trust.
- The extension sends no settings snapshots or native capture commands. [Settings import](../../apps/extension/src/workflows/settings-transfer/domain-parser.ts) discards `system.native` and keeps supported browser preferences.

Desktop can keep several trusted browser targets and one explicit default. In manual mode, Desktop can offer local storage and trusted browsers after capture. Cancellation must preserve the capture. For recording, the user must select a default local directory, even for a browser destination.

The user starts the [render server](runtime-contexts.md#local-server-for-extension-video-export) with `sniptale-editor render-server`. The worker handles `RENDER_SERVER` without `nativeMessaging`. The user pairs with a local port or a selected HTTPS server behind a trusted proxy. Desktop and the server keep separate records for pending jobs.

The managed editor has its own renderer. In the CLI and MCP, `export.start` cannot approve a Desktop connection or submit a Desktop job.

## Connection and trust

1. The extension sends [`extension.hello`](../../apps/extension/src/background/runtime/native-app/outbound.ts) with `connectionIntent` set to `automatic` or `user-requested`. `extension.hello.capabilities` includes `desktop-settings-v1` and `durable-media-ack-v1`.
2. Desktop must send `app.hello` with `settingsAuthority: 'desktop'`. Its `appIdentity` must include `trustVersion: 1` and a `clientId` of 64 lowercase hexadecimal characters. Desktop must derive `clientId` from its protected installation identity. The runtime `appInstanceId` cannot establish trust.
3. The extension checks [compatibility](../../apps/extension/src/background/runtime/native-app/compatibility.ts) and the [installation identity](../../apps/extension/src/composition/persistence/native-app-trust.ts) for the configured host. A new installation requires explicit consent in Settings. The approved identity persists across restarts. Settings exports exclude it.
4. After consent, `extension.controller.acquire` registers the browser profile without requesting control from another browser. Desktop selects the destination and sends `app.controller.lease`.

The installed Native Messaging host is the transport trust boundary. The extension compares the stored identity with the identity that the host presents. This check cannot authenticate an arbitrary remote process. When the user forgets the installation, the extension disconnects the port before it removes the identity. Privacy erasure invalidates pending access before storage cleanup.

### Destination and lease

A lease gives one browser connection temporary authority. Desktop must use the following combinations.

| `selectionStatus` | Lease `status` | Media access |
| --- | --- | --- |
| `selected` | `granted` | Only on the current connection before `expiresAtEpochMs` |
| `available` | `owned-by-other-profile` or `rejected` | None |
| `selection-required` | `rejected` | None |

Desktop must renew a selected lease before expiry. It can retain the lease ID on the same connection. A new connection or selection requires a new lease ID. The former target must receive the revocation before another target can receive the capture.

The [worker](../../apps/extension/src/background/runtime/native-app/service-authority.ts) checks the handshake, extension ID, connection ID and expiry before it accepts a lease. Only a current `granted` lease with `selected` permits media transfer, browser navigation and `app.settings.accepted`. This read-only snapshot requires no pending extension revision.

### Time limits and recovery

| Event | Extension behavior |
| --- | --- |
| Port opens | Allow 45 seconds for a compatible hello, including host consent and startup. |
| Settings shows `trust-required` | Wait for the user. The registration timer starts only after trust. |
| Registration starts | Allow 15 seconds for the lease decision. |
| Heartbeat | Send a ping every 15 seconds. Reconnect after more than 45 seconds without a pong. |
| Unexpected port closure | Retry after 1, 2, 5, 10 and 30 seconds. Policy denial stops retries. |

After a trusted `app.connection.closed` with `reason: 'user-quit'`, the extension pauses automatic connections. Session storage preserves the pause across MV3 worker restarts. Desktop must remember Quit and refuse automatic startup. An explicit connection request clears the pause and can request startup. Settings monitors status while the connection section stays open.

## Media durability

The extension checks the chunks and the complete SHA-256 digest. It saves the media and the transfer completion record before it sends an acknowledgement (ACK). The ACK includes `receipt: { durable: true, sha256, totalBytes }` for the saved source. Failure to open the editor does not invalidate the save.

After a lost recording ACK, the extension can [check the saved recording again](../../apps/extension/src/background/capture/native-app/recording.ts) and repeat the ACK. Cursor history and event history each require separate negotiation and a separate receipt. Their recovery can continue after the video ACK.

Desktop must match the transfer, current lease, size and digest against its retained source. A timeout, disconnect, rejection or invalid receipt leaves delivery uncertain. A duplicate rejection cannot prove receipt. Desktop must never remove the only copy. If delivery remains uncertain, Desktop must save the source in the configured local directory.

## Background export on Windows

The browser remains the default exporter. Only the top-level Gallery page can send `NATIVE_APP_RENDER`. The worker requires a current lease for the selected Windows connection. It checks `app.hello.capabilities.renderJobs` before every render command, including `capabilities`. The extension does not start Desktop to check support.

[Media transfer](../../apps/extension/src/background/runtime/native-app/render-transfer.ts) also requires `http://127.0.0.1/*`. A site grant alone cannot authorize export. The [Windows profile](../../apps/extension/src/workflows/video-review/desktop-export.ts) requires `sniptale-1` and `avc-mf`.

| Stage | Contract |
| --- | --- |
| Source | One complete 12-second MP4 with 160 × 90 SDR H.264 video at 10 fps and mono AAC at 48 kHz |
| Project | A saved Advanced project with only a solid background change |
| Composition | The [shared compositor](../../apps/extension/src/composition/video-review/desktop-render.ts) supplies 360 opaque RGBA frames. Desktop must load HTML and JavaScript from the same package manifest in its local WebView2 host. |
| Output | Media Foundation must encode H.264 at 30 fps and stereo AAC at 48 kHz. Video timestamps must match the frame clock within one track tick. AAC can add up to one packet of padding. The profile does not guarantee lossless audio. |

### Job and delivery

1. After an explicit Gallery action, the worker sends `prepare`. Desktop must request separate consent. Each command uses the current connection ID and a new request ID.
2. Desktop must report missing objects and the offset of each stored prefix. The worker uploads the remaining bytes and checks the source again before `start`. A retry uses the original job key, source digest, plan and recipe.
3. The user can close the browser after Desktop accepts the job. Recovery requires the same host, installation, browser, extension and profile. A new connection requires a new lease. An expired result requires an explicit retry and new Desktop consent.
4. The worker checks the receipt and result digest. Gallery [decodes the result locally](../../apps/extension/src/workflows/video-review/desktop-delivery.ts) before publication. Later edits leave the accepted snapshot intact. Deletion or restoration of the project or source blocks publication.
5. One strict [library transaction](../../apps/extension/src/composition/persistence/recordings/render-publication.ts) saves the recording and marks the result as published. The worker checks the saved file and recording identity before each `ack` and `release`. A lost reply must never cause a second publication.

The worker releases a cancelled result only after Desktop acknowledges cancellation. If the library commits first, the worker keeps the recording and completes the acknowledgement.

## Telemetry

Desktop must exclude pauses from event times, durations, cursor samples and signal intervals. The extension [converts active milliseconds to seconds](../../apps/extension/src/background/capture/native-app/telemetry.ts) once. It does not subtract the monotonic origin again.

Region origins use signed 32-bit desktop pixels. Cursor and click coordinates must use the coordinate system of the recorded frame. For window and region captures, Desktop must exclude the virtual desktop origin from these coordinates. Viewport dimensions and device pixel ratio must describe the same frame.

## Proof boundary

[Runtime tests](../../apps/extension/src/background/runtime/native-app/service.test.ts) cover installation trust, lease expiry, target changes, Quit and recovery. [Transfer tests](../../apps/extension/src/background/capture/native-app/recording-recovery.test.ts) cover independent receipts. [Export tests](../../apps/extension/src/background/runtime/native-app/render-job.test.ts) cover interruption, cancellation and repeated delivery. The [Settings UI test](../../tooling/test/e2e/extension-critical/extension-critical-native-app-connection.spec.ts) supplies controlled runtime responses.

To test real Native Messaging, use the delivered extension ZIP with Desktop. Desktop e2e-lab must check startup, restart, destination selection, transfer and local fallback. It must also check the imported video and its overlays against the capture. The extension tests cannot establish the behavior of an external Desktop build.
