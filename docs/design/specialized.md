# Specialized mechanics

[Working example](../../tooling/design-reference/examples/specialized/index.html) · [Foundations](foundations.md)

[Surface-specific patterns](surfaces.md) limit generic rules for popup, timeline, canvas, and embedded UI.
## Preserve the useful interaction

Standardize surrounding labels, values, icons, focus, surfaces, and feedback. Do not replace a timeline, canvas gesture, color plane, scrub control, or docking interaction with a generic field for visual consistency. Examples provide bounded probes. They exclude media decoding, real playback, production history, capture permissions, and native eyedropper parity.

| Mechanic | Preserve |
| --- | --- |
| Timeline seek and playhead | Time mapping, playback state, selection, scroll ownership |
| Clip trim/resize | Valid boundaries, snapping, preview, commit, cancellation, capture |
| Lane selection | Selection meaning, modifiers, context commands, focus |
| Canvas pan/zoom/crop/resize | Coordinate mapping, zoom context, tool, bounds, recovery |
| Numeric scrub and stepper | Units, precision, domain limits, repeat and acceptance |
| Color plane and eyedropper | Color model, alpha, format, draft and browser-session ownership |
| Inspector docking/resize | Scroll owners, category rail, intermediate layouts, reachability |
| Dense trees and structured data selection | Row rhythm, disclosure glyphs, checkbox drawings, indentation, column selection and inner scrolling |

Before implementation, record the affected mechanic’s trigger, state owner, preview, acceptance, cancellation, failure, and supported limits. Map a real consumer and evidence to each claimed invariant. Preserve supported keyboard alternatives and pointer capture. Do not invent shortcuts or change domain mappings during styling.

## Dense trees and structured data

Apply interface font and color roles to the existing compact controls. Preserve the local row rhythm, disclosure geometry, checkbox drawings and alignment. Ordinary command targets and inspector disclosure headers do not define this geometry. Do not replace specialized controls with generic components for appearance alone.

Compare a complete expanded tree before and after a change. Check single-line and multiline rows, nested groups, checked and unchecked drawings, column controls and keyboard focus. Check filtering, partial selection, expansion and actual scroll owners separately from surrounding dialog commands.

## Design Review checks

Design Review helps a reviewer investigate the current page or a selected live element. It is not a conformance certification, accessibility score, or automatic repair system.

### Methodology and engine

[WCAG 2.2](https://www.w3.org/TR/WCAG22/) Level A and AA are the normative reference. [W3C evaluation guidance](https://www.w3.org/WAI/test-evaluate/) requires human evaluation in addition to automated tools.

| Mode | What it establishes |
| --- | --- |
| Accessibility | Local axe-core violations, grouped by rule and ordered by impact. Rule criteria, affected-element counts, evidence, and remediation guidance remain separate from incomplete results that need human judgment. Selected-element checks are not whole-page assessments. |
| Layout | Local geometric observations such as clipped text and horizontal overflow. Context-dependent observations are not WCAG violations. Do not double-count a rule already represented by the accessibility engine. |
| Manual | Guided keyboard traversal and focus, semantic meaning of labels and alternatives, zoom/reflow and visual contrast, and media/frame boundaries. An untested item is not a pass. Manual outcomes are explicit reviewer observations, not a certification. |

[axe-core](https://github.com/dequelabs/axe-core) is the packaged automatic engine. [Accessibility Insights FastPass](https://accessibilityinsights.io/docs/web/getstarted/fastpass/) informs the combination of automated and assisted/manual checks. [Lighthouse](https://github.com/GoogleChrome/lighthouse) informs impact prioritization, not aggregate scoring. [Pa11y](https://github.com/pa11y/pa11y) and [IBM Equal Access](https://github.com/IBMa/equal-access) are useful independent comparison tools; a second runtime engine would introduce overlapping rule results and unnecessary runtime cost.

### Interaction and result integrity

- Checking is explicitly initiated by a review action. New scope and recheck of the original scope are distinct commands. Recheck never quietly substitutes a different element.
- The scope, viewport, engine version, coverage constraints, and accepted check result stay associated. A changed document or viewport marks the old result stale; a failed or cancelled run does not misrepresent earlier results as new.
- Keep automatic violations and uncertain results separate. Report omitted or unavailable instances and frame/size constraints. A bounded occurrence list preserves rule counts and provides a representative example per rule where possible.
- Group results by rule, with search and impact filtering. Show one selected occurrence and its factual evidence, recommendation, and contextual actions. A filter with no matching rows is not a clean audit.
- Showing an element, opening visual properties, and adding feedback operate on the exact connected target from the accepted result. Unavailable targets remain readable without actionable controls. Semantic repairs remain explicit human decisions.
- Use one scroll owner, compact neutral controls, a distinguished primary command, and visible keyboard focus. Do not use a global numeric accessibility score or duplicate text tooltips.

### Local execution

Run the pinned browser engine against the already available local document without network requests, page navigation, or remote code. Exclude owned UI, do not request new host permissions, and do not traverse unadmitted frame boundaries. Closed shadow content and unavailable frame documents are coverage gaps. Keep only bounded text evidence and live element references, not arbitrary raw HTML or form values. A result is diagnostic state; it does not mutate the page or commit history.

## Shared gesture contract

Keep accepted state separate from a live preview. A valid release commits once. Cancel, Escape, lost capture, window blur, and supported operating-system interruption clear active feedback and preserve accepted data. Keep handles recognizable at supported zoom. Active dragging remains visible after the pointer leaves the original hit region. Do not apply command-button displacement to drag handles.

Preserve independent gesture surfaces and actual scroll owners. Avoid changes that swallow page scrolling. Physical touch and operating-system interruption require integration proof beyond synthetic events.

The active playback range supplies two temporary snap targets. Project these targets into each lane's time axis. Keep codec-valid source boundaries separate from ordinary magnets. Preserve Alt bypass for ordinary magnets. Keep the time readout outside the pointer drawing and inside the visible timeline.

## Numeric variants

Some properties allow a wider typed domain than their contextual scrub range. Declare typed bounds and scrub bounds separately. A valid typed value outside scrub bounds remains accepted. Show an explicit out-of-range indication instead of silently clamping the typed value or implying an exact thumb position. The next deliberate range edit can choose a value within the scrub domain.

Some device settings expose a slider and read-only value. Preserve that range-only contract rather than adding direct numeric editing during visual alignment. The shared [Numbers](numbers.md) owner defines the actual variants.

## Property expressions

A property editor can accept expressions, keywords, and units. Keep complete text entry and the existing parser and recovery owner. A current numeric value does not justify accepting only numbers. This field can remain stacked and use the available width. The [design review fields](../../apps/extension/src/content/overlay/design-review/settings/numeric-field.tsx) preserve this text contract.

## Product references

Preserve existing crop, timeline, media, and inspector owners rather than copying the probes into product state. The complete color/paint selector remains authoritative in apps/extension/src/ui/color-selector/index.tsx and its existing shared packages. Read about the sample color transaction in [Layers](layers.md). Review [Coverage](coverage.md) before using these examples as a complete screen implementation reference.

Timeline lane settings use mini switches beside mini actions. Keep an enabled, unavailable source switch in the same column. A disabled lane master disables its visibility action, but not independent import or recording actions. Lane reordering changes view order only. Preserve composition, authored timing, media, and history. Move label and body together. Escape or cancellation restores the previous order.

Inspector recording retains its capture, take, and save owners. Show the active section in the shared header. Keep the project name in the browser tab and project information section. During recording, put a temporary section selector in this header. It permits access to recording, notes, and available scene settings. Section changes must keep the capture session and take mounted. The recording view retains its scroll area and ordinary Tab navigation. A discard confirmation can interrupt it. Keep unrelated editing controls inert while capture controls remain usable.
