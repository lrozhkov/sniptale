# Interface design

Start with the product screen that has the closest interaction. Compare the user's goal, available space and behavior on cancellation. Follow the existing pattern when those requirements match.

## Reuse the working component

Use the [component catalog](tooling/dev-surfaces.md#live-components) to find a working example. Check the [registry](../apps/extension/src/design-system/catalog/registry/index.ts) and the component's callers.

- Reuse existing controls, [tokens](../packages/ui/src/styles/design-tokens.css) and [translations](architecture/i18n-architecture.md). Explain which user action requires a different solution.
- Keep the extension popup compact. Preserve the existing gestures for the timeline, canvas and drawing tools.
- Show the current value, selection and operation in progress. Prevent duplicate submissions.
- Preserve the saved value during preview. On cancellation, restore the previous value and return focus to the initiating control.
- Show an error once. Give the user a way to recover.
- Give each control an accessible name. Keep keyboard focus visible and distinct from selection.

## Choose interface colors

1. Open **Settings → Interface and browser → Appearance**.
2. Select **Light**, **Dark** or **System**. The mode changes immediately.
3. Open **Light palette** or **Dark palette**. An explicit mode shows its own palette. **System** follows the device and shows both palettes. A check mark shows the active mode.
4. Select **Sniptale**, **Neutral**, **Nature** or **Warm**. Each mode keeps separate edits for each preset. Save or discard pending edits before you switch.
5. Change **Accent**, **Canvas**, **Panel** or **Text**. Use **More colors** for secondary text, input, border, hover, selection and focus. Enter an opaque color with six hexadecimal digits, for example `#17654C`.
6. Check the preview. The rest of the interface keeps the saved colors.
7. Select **Apply** to save. To leave without saving, select **Cancel**. Select **Discard edits** if the editor asks.

**Nature** and **Warm** use neutral colors for the canvas and panels. The accents keep their green or orange shades. If you changed a color before the update, that preset keeps its previous base colors in that mode. To use the new base colors, reset the last edit or select **Reset palette edits**. Check the preview and select **Apply**.

The editor checks contrast before it rounds a ratio. If text contrast is below 4.5∶1 but at least 3∶1, the editor shows a warning. Read the names of the colors and the ratio. Select **Save anyway** only if you can read the sample. This choice also applies when you save before you switch presets.

The editor blocks text or focus contrast below 3∶1. The main text must stay darker than a light surface and lighter than a dark surface. **Suggest a shade** can offer a color that passes all checks. Select **Use** to change the draft. If one shade cannot correct all pairs, change or reset another field.

If another window saves a change, compare the colors. Select **Review edits** before you apply the draft. Reopen the editor if another window removed the palettes. A damaged record prevents palette changes and imports.

### Restore readable colors

After you apply a palette, select **Restore previous colors** to undo that change in the same window. If the previous colors trigger a warning, select **Restore with reduced contrast**. A new version or a lost connection can remove this option.

1. Open Settings. If necessary, press Tab to find **Open in standard colors**.
2. Select **Open in standard colors**. Only this Settings window and its dialogs use the standard colors. This action does not change your preferences.
3. Select **Go to Appearance**. Open the palette and check the preview.
4. To keep the saved colors, select **Cancel** and **Exit standard colors**.

Use **Reset color** for one field or **Reset palette edits** for the selected preset. Select **Apply**. **Restore default palettes** requires confirmation. It selects Sniptale for both modes and removes all color edits. The theme mode stays the same.

During an import, check the list of presets with reduced contrast. The list can include inactive presets. Select **Exclude palettes** or give approval to import those colors. Exact restoration can require a separate confirmation. To change imported colors later, use the standard colors and reset the applicable preset.

## Use color roles

Use the [shared roles](../packages/ui/src/styles/design-tokens.css) for interface surfaces. For example, pair `background: var(--sniptale-color-accent-fill)` with `color: var(--sniptale-color-text-on-accent)`. Keep the pair together on hover. A collapsed group has a transparent background. Show the background on hover and behind the entire expanded group. Use the text roles for errors and warnings. Use the media roles for controls over video. Check the background behind each control.

Keep document colors in the project. Preserve the colors of drawings, markers, page captures and exports when you change the interface. A new recording uses `#7868EF` for the cursor halo or click effect if the corresponding color is absent. Keep any explicit color.

Check both modes and all four presets when you change a shared role. Include a custom accent and the control states for hover, focus, selection and errors. See [theme checks](tooling/code-quality.md#interface-color-checks).

## Check the result in the product

For example, open the background swatch in the Gallery video editor. Preview a different color. Press Escape. Check that the original color returns and the swatch has focus.

Check the affected interaction with the keyboard and pointer. Try both themes, a long translated label and a short window. Check that the user can still read the value and reach the final action.
