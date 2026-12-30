# Animation packages and GL transitions

## Import

[File import](../../apps/extension/src/composition/persistence/effect-bundles/import-files.ts) keeps successful imports if another file fails. The [animation importer](../../apps/extension/src/features/video/project/effect-bundle/lottie-profile.ts) accepts Lottie JSON, dotLottie archives, `sniptale-animation` documents and `sniptale-animation-pack` archives. A `sniptale-gl-preset` selects a [bundled transition](../../apps/extension/src/features/video/project/transition/gl-catalog.ts) and its parameters. Never import shader code.

1. Check [ZIP paths and limits](../../apps/extension/src/features/video/project/effect-bundle/import/zip/archive.ts) before decompression. Reject traversal, ambiguous paths, collisions, encryption, symbolic links and executable entries.
2. Bound each expanded entry and parse JSON with the bounded parser. Check the manifest against the files. Reject missing or undeclared entries.
3. [Check the animation](../../packages/runtime-contracts/src/animation-template/validation.ts), dimensions, frame interval, controls, bindings and references. Check [resource sizes, digests and signatures](../../packages/runtime-contracts/src/animation-template/assets.ts). Allow only supported PNG, JPEG, WebP, TTF and OTF resources.

Reject expressions, executable imports, remote dependencies, unknown versions, EffectV1 commands and engine2 bundles. Preserve opaque historical rows without executing or rewriting them. Show invalid entries as unavailable.

## Catalog and projects

Keep source packages separate from catalog preferences. Commit related resources and preferences together. [Application](../../apps/extension/src/features/video/project/effect-instance/apply.ts) creates or reuses an immutable snapshot with all required resources. Catalog replacement or removal cannot change it. Reject detached assets. [Check retained bytes](../../apps/extension/src/features/video/project/effect-instance/integrity.ts), references, controls, geometry and timing on save and reopen.

[Catalog export](../../apps/extension/src/features/video/project/effect-bundle/catalog/export.ts) includes complete sources without local preferences. [Instance export](../../apps/extension/src/features/video/project/effect-instance/export.ts) writes current controls into a separate document. Reimport both outputs to check their resources. [Backup restore](../../apps/extension/src/workflows/media-hub-backup/v6/root-codecs/effect-bundle.ts) must check sources and references before publication. Include catalog and preference stores in privacy erasure.

## Runtime

Preview and export use the same [protocol](../../apps/extension/src/contracts/effect-runtime/types.ts). The parent selects the source, time, controls and placement. The [sandbox broker](../../apps/extension/src/effect-runtime-sandbox/broker/request-boundary.ts) checks identity, digests and resources before dispatch. Refuse detached assets and source frames. Check controls, intrinsic dimensions and duration at both receiving boundaries. Keep logical dimensions separate from raster dimensions.

The [Worker](../../apps/extension/src/effect-runtime-sandbox/worker/execute.ts) serializes player changes and returns independent bitmaps. Keep queue, deadline, memory and failure limits. Release resources on failure, stale results and failed transfers. Retire a timed-out Worker before dispatching more work. Permit only packaged code, local WASM and checked data. Deny dynamic code, remote connections and extension API access.

The parent compositor owns camera, masks, placement and GPU lifetime. Keep each bitmap until the GPU finishes using it. Preview can discard obsolete work. Export needs every required frame. Canvas fallback must preserve validation failures.

## Composition

Only `VIDEO` clips accept source filters. Use the same filter order and logical source dimensions in both backends. [New visual joins](../../apps/extension/src/features/video/project/transition/contract.ts) default to Fade. Keep audio joins independent.

[Attachment conversion](../../apps/extension/src/features/video/review/annotation-effects/layout.ts) preserves a rotated rectangle when possible. For perspective or shear, project the center and each fixed anchor separately. Keep the local X direction and axis lengths from the Jacobian. Flattening loses projective deformation. Reject singular, reflected, out-of-bounds or behind-camera geometry. Store attachment, transform and anchors in one history step so Undo restores the exact state.

## Change proof

Check valid imports, refusals, quota failures, rollback, restore and [reopening a retained snapshot](../../apps/extension/src/features/video/project/effect-instance/integrity.test.ts). Check affected editors, inspector previews, clocks, controls, attachment changes, Undo, Redo, cancellation and export. For GPU changes, check completion and final pixels. For sandbox changes, check the manifest, build inputs, content security policy and packaged output.

## Generated validator tool-noise

The [generator](../../apps/extension/build/lottie-schema.ts) checks the pinned schema and compiles the validator at build time. Preserve both files during formatting. Two runs must produce identical bytes. Ajv reuses declarations and temporary values. Keep the [style exceptions](../../.oxlintrc.json) local to the generated validator. Keep security and dynamic-code checks active. Remove the exceptions when those constructs or the validator disappear.
