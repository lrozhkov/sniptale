# Scenario viewing from Library

[Library](../../apps/extension/src/gallery/library/preview/scenario-viewing-actions.tsx) opens a guide or an available tour in a new tab. Edit remains a separate action. The [Scenario viewer](../../apps/extension/src/scenario-editor/page-shell/viewer.tsx) runs without editor controllers, autosave, recording or AI. Viewing creates no export record and requires no file picker.

## Open and refresh

The [route and preparation owner](../../apps/extension/src/scenario-editor/page-shell/runtime/viewer.ts) accepts identifiers and a mode. Keep HTML and media out of the URL.

| Route | Source | Refresh or reopen |
| --- | --- | --- |
| `view=guide` with `projectId` | [Committed project](../../apps/extension/src/composition/persistence/scenario/projects/viewing.ts) and its published media | Prepare the latest saved guide. |
| `view=tour` with `projectId` | The tour in that committed project | Prepare the latest saved tour. Never create a missing tour. |
| `view=export` with `exportId` | [Saved HTML](../../apps/extension/src/composition/persistence/scenario/export-artifacts.ts) and its recorded mode | Read the same file after project edits or a catalog rename. |

Without `view`, the route opens the editor. Reject unsupported modes, missing or duplicate required values and conflicting identities. An export route excludes `projectId` and `stepId`. An invalid view cannot start editing.

For a project, read one committed revision. Exclude unsaved edits, trashed projects and step templates. Use the [guide raster writer](../../apps/extension/src/scenario-editor/page-shell/runtime/html-export.ts) and the [tour producer](../../apps/extension/src/scenario-editor/page-shell/runtime/tour-html.ts) with their image privacy processing. Keep the prepared bytes, language and theme fixed until refresh or reopening. Report empty content, incomplete tours, unavailable media and preparation failures. Offer refresh and a separate link to edit the project.

A history entry can lack a retained file. Check the recorded HTML mode, owner, asset reference, MIME type, size and lifecycle. Report a missing file if it is unavailable. Never infer the mode from a filename or regenerate a missing file from the project. The separate Open current project action checks the source revision again.

Disable refresh during preparation. Cancel preparation on request or on close. Ignore a result from a cancelled or superseded request.

## Isolation

The [preview host](../../apps/extension/src/scenario-editor/page-shell/tour/export-preview.tsx) gives each new frame a fresh nonce. The [sandbox](../../apps/extension/src/tour-preview-sandbox/index.ts) checks the parent window, origin, nonce, mode and bounded HTML Blob. It accepts one document per mount. The host accepts only readiness or failure from its current opaque frame with the matching nonce. Report a timeout as a failure. Release the object URL on teardown.

For a saved file, [check the inert document](../../apps/extension/src/features/scenario/tour-player/preview-document.ts) before mounting the original bytes. Require the exact content security policy and a current or explicitly retained script hash for that mode. Never pass arbitrary HTML to this player. Keep executable previews separate from passive Web Snapshot viewing.

Both frame layers permit scripts and popups for checked tour links. Open external destinations only after a user action with `noopener noreferrer`. Deny same-origin access, extension APIs, automatic remote loads, top navigation, forms and downloads. Keep embedded fonts subject to the [manifest policy](../security/manifest-permissions.md).

## Change proof

Check [route behavior](../../apps/extension/src/scenario-editor/page-shell/runtime/viewer.test.ts) and [viewer controls](../../apps/extension/src/scenario-editor/page-shell/viewer.test.tsx). Include cancellation, retry, stale results, deletion, missing files and refused projects. Check that opening either project view leaves the project and export history unchanged.

Use the [built extension](../../tooling/test/e2e/extension-critical/extension-critical-scenario-viewing.spec.ts) for playback, refresh, preserved export bytes and isolation. Check guide fonts, images, zoom, tour navigation, hotspots, redactions, animation and narration. Include forged, repeated and oversized messages, blocked remote loads, external navigation and frame disposal. Check keyboard access, focus, translations, themes, reduced motion and narrow layouts. Recheck the effect sandbox after shared policy changes.

## Material preview while editing a guide

The [shared player](../../apps/extension/src/composition/library-preview/player.tsx) owns temporary fit, zoom, pan, fullscreen and playback controls. Callers own selection, reads, object URLs and insertion. Keep Library navigation and zoom across items in Gallery. Preview must leave stored media and project timing unchanged.
