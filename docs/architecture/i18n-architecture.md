# i18n architecture

The [locale registry](../../packages/runtime-contracts/src/i18n.ts) defines the Russian and English identifiers, native names, Intl tags and fallback. Use its exact identifiers in preferences, messages and settings transfer. English is the default and fallback. Welcome can show native names without loading other catalogs. Use catalog messages for translated language names and shared formatters for dates, numbers and lists.

## Language choice and recovery

The [locale service](../../apps/extension/src/platform/i18n/locale/state.ts) owns the preference and subscriptions across windows. Browser local storage holds `sniptale-locale-preference`. When that storage is available, page `localStorage` supplies only a hint for the first paint. Otherwise, the page can use it as a fallback. Connected Gallery skips page `localStorage`.

On [first installation](../../apps/extension/src/background/runtime/routing/runtime-wiring/install.ts), read the key and store English only if the key is absent. Use one exclusive permit for both operations. Release it before hydration. Preserve existing values on update and during delayed initialization. [Settings transfer](../../apps/extension/src/composition/persistence/settings-transfer/apply.ts) writes the language only when the selected preferences supply it.

Reserve the persistence transition before preparing a language change. Keep it through the write and reconciliation of the paint hint. Erasure waits for this transition. Discard superseded results so delayed work cannot overwrite a later choice or restore a removed key. On preparation failure, keep the previous interface ready for retry. Notify subscribers only when the selected messages are ready.

## Catalog contract

[The English catalog](../../apps/extension/src/platform/i18n/catalogs/en.json) defines the nested keys, their order and the translation types. Add every translation with the message. Keep product catalogs in the application. Use the [typed API](../../apps/extension/src/platform/i18n/index.ts) in product code. Send stable codes and structured parameters between runtimes. Translate codes when you show a message.

The [catalog guard](../../tooling/qa/guards/product-contracts/verify-i18n.catalogs.mjs) verifies registration, string values, duplicate keys, missing keys, extra keys and formatting. Keep each key on the same physical line in every catalog. Use two spaces, LF, one final newline and no blank lines. Encode line breaks within messages as `\n`. Use `npm run format:write` for catalog formatting without changing the keys or decoded values.

## Runtime boundaries

The [build](../../apps/extension/build/i18n-catalogs.ts) emits packaged JSON for each locale and profile. Select owned domains, reachable keys and dynamic families once from shared source snapshots. Reuse the selection for all locales. Keep catalogs outside runtime JavaScript. Only the [English failure shell](../../apps/extension/src/platform/i18n/catalog-subsets.ts) embeds its title, message and Retry label.

Extension pages and background read local resources directly. The [background Port](../../apps/extension/src/background/i18n/catalog-port.ts) verifies the extension, tab, frame, document and sender URL. It accepts one bounded request for a registered locale and the `content` or `content-shim` profile. Reject resource paths and remote URLs. A catalog request grants no write permission.

The [catalog store](../../apps/extension/src/platform/i18n/catalog-store.ts) prepares each selected profile in the current locale and English once. Synchronous lookup tries the selected language, English and then the key. Preserve empty strings and supplied literal fallbacks for imported labels. Keep the separate English fallback for multilingual asset metadata.

Register background and offscreen listeners independently of preparation. Keep lifecycle commands and readiness probes available during failure. Prepare media permission labels from the verified startup data before showing controls. Keep the popup shell independent of the full translator and the content shim independent of React.

## Document and window titles

[Page metadata](../../apps/extension/src/platform/i18n/page-metadata.ts) follows the active language and trimmed document name. Keep the stored value unchanged. Use the name alone in editors, `Name · Preview` for Scenario previews and `Name · Web Snapshot` for saved pages. Translate the suffix and the short role used before a name is available. Use the English role in static HTML until hydration. Keep the parent title for embedded editing and Library dialogs. Never change the host website's title.

## Change proof

- Register each new locale and its complete catalog in the [coverage map](../../tooling/qa/proof/focused-coverage/maps/local.mjs). Test catalog-only changes. Include typechecks for English keys.
- For build changes, compare startup JavaScript with eight additional test locales. Additional messages must appear only in packaged data. Verify dynamic families, cross-domain keys and the bootstrap messages.
- Test [delayed initialization](../../apps/extension/src/platform/i18n/locale/initialization.test.ts), [erasure and restoration](../../apps/extension/src/platform/i18n/locale/write-lifetime.test.ts), failed preparation, retry and stale responses. Exercise [popup and content interactions](../../tooling/test/e2e/extension-critical/extension-critical-i18n-catalogs.spec.ts) at both primary viewports.
- Investigate unresolved dynamic lookups before removing keys. Test references alone cannot establish product use. Reuse source scans and measure the cost before requiring additional analysis.
