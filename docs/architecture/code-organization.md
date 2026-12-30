# Code organization

Use the [repository overview](repository-overview.md) to locate a source area. Place code with the owner that can enforce the behavior and handle failure.

## Dependency direction

Each layer can use earlier layers. A consumer can skip a layer.

```text
foundation -> runtime-contracts -> platform -> ui -> extension app
```

Packages cannot import extension code. Declare direct workspace dependencies. Use exact `package.json#exports` entries across packages. Keep relative imports inside one package.

Runtime folders cannot import sibling implementations. Reuse across runtimes requires an exact package export or a concrete app-core owner. The sole sibling exception lets `apps/extension/src/web-snapshot-viewer/preparation/` use `apps/extension/src/content/public/preparation-surface/`.

## Package roles

| Owner | Responsibility |
| --- | --- |
| `packages/foundation` | Primitives without dependencies or side effects |
| `packages/runtime-contracts` | Wire formats, shared data contracts and validation |
| `packages/platform` | Ports and adapters for browser APIs, data, localization, logging and security |
| `packages/ui` (`@sniptale/ui`) | Reusable controls, interaction and presentation without product state, persistence or catalogs |

Promote code only when an existing consumer needs a shared export and all dependencies fit that package. Keep extension lifecycle and product-specific authority in the application.

## App-core residency

Keep app-core contracts and implementations in the extension when they require lifecycle, product state, copy or runtime composition. Features and workflows own product behavior. Runtime adapters stay with their runtime.

`apps/extension/src/composition/persistence` owns shared schemas, upgrades, storage adapters and transaction coordination. See [storage authority](storage-state-authority.md) for write and recovery rules.

Check the [owner policy](../../tooling/configs/qa/app-core-owner-policy.data.json) for declared authorities, prohibited edges, entrypoints and exports. The [generated project facts](../engineering/project-facts.md) list current roots.

## Shared controls

- Use `packages/ui` for product-independent input, focus, selection and [design tokens](../../packages/ui/src/styles/design-tokens.css).
- Use `apps/extension/src/ui` for fields that depend on the extension environment or localization.
- Let the containing surface handle grouping, width, scrolling and focus between controls. Let the product owner decide units, limits, availability, history and commands.
- Compare commit, cancel and refusal behavior before you share a control. Follow the [design principles](../design.md).

## Owner folders

Name a folder for the behavior, contract, state, surface or workflow that changes together. Use role names such as `view`, `state` and `adapter` inside that folder.

Use [kebab-case](../../tooling/qa/guards/quality/naming/check.mjs) for production `.ts` file names. Use `useCamelCase` for hooks. The stem rule does not apply to `.tsx`. Avoid repeating the parent name in `.ts` and `.tsx` files. For example, use `timeline/selection.ts` for selection logic in the timeline folder. Avoid a file and directory with the same import name.

For example, `apps/extension/src/workflows/page-package` composes a Page Package across runtimes. The content runtime writes the message archive. The background job owns the job, tab, ordinal and staged object identities. The temporary OPFS sink belongs to `apps/extension/src/composition/persistence/assets`. Use `@sniptale/runtime-contracts/page-package` to parse untrusted manifests. Follow the [transfer policy](../security/data-handling.md#import-and-export) for publication and cleanup.

## Public surfaces

Expose exact package exports or explicit application paths. Do not add root barrels or wildcard package exports. Keep import-time effects in initialization or service owners. Avoid facades that conceal ownership.

If a new module only forwards calls or exports to one production consumer, [inspect the dependency](../../tooling/qa/guards/architecture/forwarding-module-drift/check.mjs). Move the forwarding code into that consumer unless an accepted `Keep` rule protects the boundary. A real adapter that checks input or owns a runtime transition has a separate responsibility.

## Topology changes

Use the [implementation rules](../engineering/implementation-rules.md#code-shape) to decide whether to split or combine files. Keep tests beside their owners and test support private.
