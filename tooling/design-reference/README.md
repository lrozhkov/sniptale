# Live component catalog

The [component catalog](../../apps/extension/src/design-system/) shows the controls that the extension uses. The extension page and the local server use the same registry and React components.

## Run the catalog

1. Run `npm run design:reference` from the repository root.
2. Open [the local catalog](http://127.0.0.1:8791/).
3. Select a component or search for a variant.
4. Use **Reset examples** to restore the initial values in the selected group.

The command starts the `components` profile of `dev:surface` in the background. The default language is Russian. Use `npm run design:reference -- --locale en --port 8792` for English on another port. Use a port from 1 to 65535.

Run `npm run dev:surface -- stop --port 8791` to stop the server. If you selected another port, use that port in the stop command.

## Add an example

1. Register the component, its source files and its consumers in the [registry](../../apps/extension/src/design-system/catalog/registry/index.ts).
2. Import the product component in a [preview](../../apps/extension/src/design-system/previews/index.tsx).
3. Keep example values in the preview.
4. Check the example in both themes.

Keep product logic in its owner. Do not copy the styles or behavior of a control into the catalog.

## Archived examples

This directory retains the static examples for existing documentation links and tests. The command no longer builds the static picker adapter. Do not add new examples to this directory.

The archived Layers adapter uses an open Shadow DOM for each panel. Its templates stay in memory. Its density preference uses a separate local key. The archive includes [Golos UI](assets/golos-ui-LICENSE.txt) and [Golos Text](assets/golos-text-LICENSE.txt) licenses.
