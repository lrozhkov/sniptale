# Edit a screen demonstration

Follow the user's creative direction. Treat the numbers below as defaults for a new edit. Keep the project ID, version, and original track settings available. Check `sniptale-editor tools edit.batch` for supported operations.

## Test the story before styling it

Describe the decision that connects the shots. For example, a dispatcher sees a delay, checks the cause and changes the route. Show the revised arrival time if the footage contains it. A tour of three menus gives the viewer no reason to follow the sequence.

Read the proposed lines without the picture. If you can exchange two lines without changing the meaning, check the connection between those shots. Combine repeated ideas. Replace generic claims with a consequence the viewer can check.

Use the opening to establish the task. Give the important action more room than the navigation. End on evidence that answers the opening. Keep this evidence visible after the last word.

## Direct a cinematic promo

Start with the product benefit. Choose a visible problem, a decisive action and a result that proves the benefit. Cut setup time and repeated navigation. Let each shot change what the viewer knows. Hold the final result long enough to read it.

Choose one visual idea from the product. For example, use the geometry of a dashboard to align the first title and the final number. For a spatial reveal, inspect `zoom.regions.perspective` and `depthOfField` with `editor.guide`. Test a slight tilt, a consistent shadow and a restrained change of depth. Return to a readable front view for data. Check the middle of the move for clipped corners and blurred text. Avoid a camera reset at every cut.

Plan the sound with the picture. Use a suitable authorized music bed if available. Align a change in the music with the reveal. Reserve a short effect for a meaningful action. Use `audio.import` for independent clips. Leave space for speech and fade the end. Never claim that a silent edit has a soundtrack.

## Plan the picture before the camera

1. Make one row per action. Record source time, result time, visible change, target, spoken cue, and camera choice.
2. Start each row with a fixed wide shot. Open frames before and after the action. Find the actual click and completed state.
3. Mark each target that viewers cannot read at delivery size. Only these targets need a closer view.
4. Identify every requested crop, outline, and highlight separately. Check the tools for each effect.
5. If an effect is unavailable, keep the wide shot. Report the missing operation. Never substitute repeated zooms.
6. If browser controls must remain hidden, check a static crop before camera work. If necessary, request a source with that crop. A zoom can expose the controls at both ends. Never promise redaction with a zoom.

## Check the time budget before narration

Distinguish required intervals from search landmarks. Compare the available action time with the requested duration at normal speed. If the brief permits it, inspect adjacent footage for the approach and response. Respect exact source limits.

Check `inspect --rhythm` after assembly. Use `holdSeconds` for deliberate freezes. The source can also contain stationary scenes. Check the pictures before counting other time as movement.

Read the emphasis total across titles and focus effects. Overlapping intervals count once. An outline on every action can distract as much as repeated camera movements. Keep the same composition while attention stays on one target. Try a short pan or a cut for a change of target. Check the return to the wide view.

### Plan speech and music together

Write short spoken phrases around visible actions. Read them aloud at a natural pace. Leave time for the viewer to inspect the result. If the recording is silent, check the result mix after you add sound.

Measure the first take before you commit to the remaining text. Place musical accents around the measured speech. Check the first word, the densest passage and the last phrase with both tracks active. If playback is unavailable, inspect the mix levels and report that limitation.

### Fit the recorded voice to the action

Use the actual take from `project.inspect`. A 5.25 second take over five seconds of action needs another 0.25 seconds at normal speed. Use `tools budget` or `editor.guide` with `action: "budget"`. Set `seconds` from the measured take and the planned pauses. Use source ranges for the picture. The budget counts overlapping ranges once per scene. It excludes playback speed changes and holds.

1. Check the first and last words against the visible response. Check `resultSlices` for missing speech. Do not mistake a truncated line for a perfect fit.
2. First use adjacent footage or shorten an optional pause. Keep enough time to read the response.
3. Compare separate dry runs. Playing 0.75 seconds of action at 0.75× adds 0.25 seconds. A 0.25 second freeze after the response adds the same time. Avoid a freeze during a click, cursor move or animation.
4. Only with approval, compare the voice at `tempo: 1.05`. The uncut 5.25 seconds then play in five seconds. Keep the file duration. Do not regenerate the speech.
5. Read `issues`, `rhythm.holdSeconds` and `rhythm.narrationSeconds`. The latter covers the whole project. After the write, inspect the take again. Listen across the join with `preview.range`.

## Keep the demonstration moving

Plan the visible actions first. Preserve the approach, click, response, and enough time to read the result. A script time is a target for meaning. It does not require a separate still picture for each line.

- Use the overview sheets to find changes. Inspect the moving action between two similar frames before cutting that interval.
- Prefer useful movement at normal speed. Trim waiting time and repeated navigation. Use a modest speed change before a long freeze.
- A freeze can help the viewer read a result. For a live demonstration, reconsider any hold over two seconds. Rework the timing if holds occupy more than a fifth of the video. Keep deliberate stills when the brief requires them.
- Give each moment one visual emphasis. Let the pointer or a visible state change guide the eye first. Add a short outline only if viewers can miss the target. Remove it when the action finishes.
- Measure time with any emphasis, including zoom, border, dimming, magnification, and large labels. Count overlapping intervals once. Keep most of the demonstration clear. If the same device repeats at each step, remove it from routine actions.
- Check the overview again after editing. Compare adjacent shots. Watch for repeated entries, static runs, and boxes that dominate the interface. Check the first and last frame of each emphasis at full size.
- Read titles and captions together. Remove repeated words. Keep them clear of the active control and each other. Let narration continue across a cut when the idea continues.

## Check the whole camera plan

Measure the union of the proposed zoom intervals in result seconds. Divide by `resultDuration`. Count adjacent zooms, including pairs that meet exactly at a cut. Include existing camera moves. Check the plan before a write and the actual `resultSlices` after the write.

For a new screen demonstration, use these defaults unless the user specifies another style.

- Keep at least two thirds of the running time free of zooms. Allow at least two seconds between independent zooms.
- If the plan exceeds either limit, remove the least useful zooms. Preserve existing user edits.
- Keep comparison shots wide enough to show both columns. Keep the closing shot still when the script requests a wide view.
- Use one focus with keyframes for related details. For distant targets, cut to a stable view.
- Do not use focus to fill a pause. Hold a finished state only for the time the viewer needs.
- Avoid a repeated camera move at each scene boundary. A change of subject alone needs no zoom.

For example, a spreadsheet tutorial lasts 30 seconds. Only one formula is hard to read. Show it closer from 8 to 11 seconds. This covers 10% of the video. A new focus for each cell would repeat the entry and exit. A successful `dryRun` only shows that the editor accepts the operations.

## Choose the look before styling individual scenes

For a new edit, choose and apply a direction even when the script says nothing about design. Use the audience and the action to decide. Make this choice independently. For a small correction, preserve the surrounding design.

| Direction | When to use it | What to apply |
| --- | --- | --- |
| Product Demo | A prospective customer needs to understand a feature quickly. | Give the product a distinct silhouette. Try a quiet background, inset window, consistent corners, a soft shadow, and one short benefit title. |
| Minimal | Dense data, tables, or code must stay readable. | Keep broad content areas. Test a narrow solid surround or a full frame. Choose restrained typography and a single accent for the decisive action. |
| Cinematic | A product reveal or brand story has a strong visual subject and little small text. | Use a tonal palette, deliberate negative space, short titles, and measured motion. Let a clean reveal carry the opening. |
| Tutorial | A learner must find controls and repeat a task. | Keep navigation stable and legible. Use one consistent cue for the next action. Give captions a predictable clear area. |

### Give text a purpose

Compare the opening, an action and the result on one sheet. Make their roles clear through scale, placement and timing. For example, use the open space beside a window for a headline. Put a short value beside its control. Clear the text when the viewer must compare rows.

Check the frame without sound. Can the viewer find the change and read its value? If a label covers the evidence, move or remove the label. If the evidence is small, compare a tighter crop with a live detail. Preserve enough context to identify the control.

Use the color format for the specific operation. For example, use `#ffffff` for a six-digit field. Check the schema before you add alpha.

### Compose and test the frame

Choose a neutral base and one accent from the footage. Coordinate typography, title position, captions, and emphasis across scenes. Avoid a label that repeats visible navigation. Keep an existing brand palette when supplied.

For a product demo, compare the untreated frame with an actual framed version. Try padding of 4 to 7 percent of the short side in pixels. Reduce it for dense screens. Match the corner radius and shadow to the window size. A gradient is useful when it separates the product from the canvas. A solid surface can provide enough contrast.

This example shows the operations for one possible treatment. Choose the colors and dimensions for the project. Inspect `tracks background` before changing the layout.

```json
[
  {"type":"background.style","mode":"gradient","color":"#dce8f1","endColor":"#afc6db","angle":135,"padding":48,"cornerRadius":16,"zoomBehavior":"content"},
  {"type":"track.patch","changes":[{"action":"set","path":["background","layout","shadow"],"value":{"intensity":24,"color":"#142b46"}}]}
]
```

Open a reduced result sheet after applying the treatment. Include the opening, a dense scene, the most precise highlight, and the closing frame. Compare them at the same size. Can the viewer still read the action? Do titles and accents lead to the intended control? If the surround hurts legibility, reduce it or keep the full frame. Retain the chosen typography and accent system. Adjust a misplaced highlight against the original source coordinates. Recheck the affected frames before export.

### Make an editable title card

Use Graphics for a border, a pulse or a spotlight. Use View for a magnifier. Use screen shapes for a different purpose. A filled ellipse can balance a title card. A line can separate two labels. An arrow can connect a label to a detail during a camera hold. End the arrow before the camera moves away.

```json
{"type":"shape.create","kind":"arrow","strokeWidth":5,"timeDomain":"result","start":1,"end":3,"values":{"x":0.2,"y":0.36,"width":0.24,"height":0.08,"rotation":0,"fill":"#7dd4ffff"}}
```

The line runs through the vertical center of the box. At zero rotation the tip is at the right edge. Rotation turns the shape clockwise about its center. Use 180 degrees for a left arrow. Set the thickness with `strokeWidth`. To change a shape, set its `kind` with `object.edit`. The shape keeps its position and keys. Only rectangles show corner rounding.

### Control the speed between two keys

Use `speed` on the first key of a shape interval. Set `start` and `end` as fractions of the average speed. Each value can be 0 to 2. The sum cannot exceed 2. Omit `transition` when you set `speed`.

```json
{"type":"object.edit","id":"$plate","action":"update","keys":[{"property":"x","at":0,"value":0.1,"speed":{"start":2,"end":0}},{"property":"x","at":1,"value":0.6}]}
```

This move starts quickly and stops gently. It covers three quarters of the distance in the first half of the interval. Use 0 and 2 for acceleration. Use 0 and 0 for a soft start and stop. Use the same times and speeds on X and Y to keep a straight path. Different speeds can bend the path. Check the midpoint in `project.inspect`.

The speed graph shows a percentage. A value of 1 in the command is 100% in the graph. The key times stay fixed. Use `transition: "linear"` to restore constant speed.

Use a rectangle to separate a title from a busy picture. Add the title after the rectangle. Keep the text editable. For a chapter break, `fullFrame` fits the rectangle to the output. For a small label, omit that flag. Set `x` and `y` from the top left. Use fractions of the frame for position and size. Use pixels for the corner radius and degrees for rotation.

```json
{"type":"shape.create","ref":"plate","timeDomain":"result","start":1,"end":3,"fullFrame":true,"values":{"fill":"#182137ff"},"keys":[{"property":"opacity","at":0,"value":0,"transition":"ease-in-out"},{"property":"opacity","at":0.3,"value":1},{"property":"opacity","at":1.7,"value":1},{"property":"opacity","at":2,"value":0}]}
```

### Lay out independent rows

Use `tools rows` or `editor.guide` with `{"action":"rows"}`. Choose `edit.batch` with either `recipe` or `operations`. The `titleRows` recipe creates ordinary editable objects. Give each row and detail a unique `ref`. Repeat a group with new names and content. Use `tools group` instead for a label that must follow a moving shape.

Use result seconds for `at` and `duration`. A row delay changes only the start. All rows end together. The area and vertical gap use canvas fractions. Each row has an equal box. Text outside the box is invisible. Check long text on a frame. A row can override the group color, font size or template.

Omit `detail` for text alone. For a live copy, measure `source` on the original video and `box` on the canvas. Leave the source clear of all labels. Keep protective masks in place. The copy uses the same recording and clock.

Use `check` or `dryRun` with `inspectAt`. Check warnings and issues. For the write, omit both preview fields. Use the same version and a new request ID. Keep the final `objectId` for each `ref`. After a manual change, read that address again. Use `object.edit` only for the requested fields. Never replay a layout to fix a title.

### Follow a shape

Keep a heading on the screen. Attach a short label to a moving shape when the label identifies that shape. Use a frame where both objects are visible. Set `parent.at` in result seconds. Position the label in screen coordinates at that time. The label follows the shape as it moves, turns and changes size. Its box clips the text. Leave room for accents and animation.

Use `tools group` or `editor.guide` with `action: "group"` for a complete example. Use the returned `example` with the current version. The first badge moves briefly and then holds. The copy starts at six seconds and changes STATUS to READY. Keep a static heading independent. Check the label during motion and at rest on both badges.

Use `titles.style` with `ids` and `parent` to change the link. To release the label in place, set `parent` to `{"id":null,"at":3}`. The link does not change the paint order. The label disappears outside the active interval of its parent.

The copy keeps the motion and all attached labels. Each copy has independent keys. Omit `group.titles` to keep all text. For an existing shape, read its `titles` addresses with `tracks.read`. Use these addresses instead of batch references. Apply further changes to `$second` in a separate operation.

For a live group, choose an interval without another live region. Check the source area again at the new time. If the content moved, update the source keys on the copy.

For a live detail, keep the label clear of the original source area. Check the first, middle and last frames. If the editor cannot check separation, it hides the copy. Keep masks in place.

### Lift a detail that changes

Use a live sample for a counter, a row or a progress bar. Keep the surrounding page still. Place the copy in empty space. The sample follows the recording clock, including pauses. It adds no audio. The original stays visible.

```json
{"type":"shape.create","ref":"detail","timeDomain":"result","start":1,"end":5,"source":{"x":0.1,"y":0.4,"width":0.5,"height":0.1},"values":{"x":0.1,"y":0.08,"width":0.8,"height":0.16,"radius":8},"shadow":0.25,"keys":[{"at":0,"property":"sourceY","value":0.4},{"at":2,"property":"sourceY","value":0.3}]}
```

The example follows a row that moves up during a scroll. Sample the start, middle and end to check the digits against the original. Adjust `sourceX`, `sourceY`, `sourceWidth` and `sourceHeight` to follow the content. Use `x` and `y` to move the copy. Match the two aspect ratios to avoid distortion. A crop or a protective overlay can hide the copy. Check `checks[].warnings` in the batch preview. Use `project.inspect` at the same result time after the edit.

| Warning | Action |
| --- | --- |
| `uncovered-edge` | The 3D window leaves a corner open without a background. Move the target inward or reduce the tilt. Check the corners and the label again. |
| `hidden` | Check the object and track switches. Graphics (`annotationEffects`) controls live copies, titles and shapes. |
| `protected` | Select a different interval. Never remove a privacy mask to make the copy visible. |
| `outside-crop` | Move the source box inside the crop. Leave a small margin at each cut edge. |
| `transparent` | Check the opacity keys and the fill color. A fade can start or end at zero opacity. |

For a distinct moving feature, try this batch with the current version. Use result seconds for `follow.at` and the optional `follow.end`.

```json
{"operations":[{"type":"shape.create","ref":"row","timeDomain":"result","start":1,"end":8,"source":{"x":0.055,"y":0.396,"width":0.585,"height":0.115},"values":{"x":0.08,"y":0.70,"width":0.84,"height":0.165,"radius":14}}],"follow":{"id":"$row","at":1}}
```

You can track a detail inside a crop. Use coordinates from the original recording. Keep the selection inside the visible area with space for movement. If you change the crop in the same batch, keep the detail inside both crops. Check the rendered result. A crop blocks access to full source frames.

Start again after a speed change. Select a moving frame outside a freeze. If a mask, filter or overlay blocks tracking, choose a different time or place keys manually. Keep all privacy protections.

The tracker adds editable position keys for up to ten seconds. It stops before the next source key or cut. If `follow.keys` is zero, the entire batch stays unapplied. For a stationary detail, send the creation batch again without `follow`. Check the last match at `follow.through`. If similar rows make the match uncertain, place a manual key at `follow.manualAt`. To continue, send `operations: []` with the saved object address and the new start time in `follow`. Send timeline changes separately.

Each key uses seconds from the start of the shape. The transition applies to the next interval. The first and last values extend to the clip edges. Use `hold` for an abrupt change. To adjust one key, send its property and time again in `object.edit` with `action: "update"` and `keys`. Check the first readable title frame and the return to the product. Keep the action visible.

### Custom motion cues

Use a custom Lottie annotation when a native border or pointer cannot convey the action. Match its color to the selected accent. Keep it away from labels. Attach it to the content for camera moves. A viewport annotation stays in the same position while the camera moves. Remove repeated cues if they distract from the task.

This self-contained marker grows once. Save it as `marker.json` for the CLI or send the JSON text with the MCP edit. Adapt the scale and placement after insertion.

```json
{
  "v":"5.12.2","fr":30,"ip":0,"op":60,"w":120,"h":120,"ddd":0,"assets":[],
  "layers":[{
    "ty":4,"ind":1,"ddd":0,"ip":0,"op":60,"st":0,"sr":1,
    "ks":{"p":{"a":0,"k":[60,60]},"a":{"a":0,"k":[0,0]},"o":{"a":0,"k":100},"r":{"a":0,"k":0},
      "s":{"a":1,"k":[{"t":0,"s":[40,40],"i":{"x":0.5,"y":1},"o":{"x":0.2,"y":0}},{"t":10,"s":[100,100]}]}},
    "shapes":[{"ty":"el","d":1,"p":{"a":0,"k":[0,0]},"s":{"a":0,"k":[92,92]}},
      {"ty":"st","c":{"a":0,"k":[0.05,0.65,0.9,1]},"o":{"a":0,"k":100},"w":{"a":0,"k":8},"lc":2,"lj":2}]
  }]
}
```

## Choose a timeline operation

| Operation | Visible result | Check |
| --- | --- | --- |
| `cut` | Removes source time. A `dissolve` blends the two pictures. | Avoid blended text across unrelated screens. |
| `speed` | At 2×, four seconds of scrolling take about two seconds. | Keep the final selection readable. |
| `freeze` | Adds time on a still image. Result tracks continue. | Choose a complete frame before the cut starts. Avoid loading indicators. |
| `chapter.create`, `title.create` | Adds an editable label. | Keep labels clear of controls. Remove them before the next task. |
| `text.create` | Creates a narration cue. | Use `captions.style` for subtitles. Use `voice.generate` or `voice.attach` for speech tied to a cue. |

Check `resultDuration` and `resultSlices` after each timeline change. Use `result` seconds inside a hold. A source interval across a cut can produce one focus from the first surviving part to the last.

## Combine effects

| Combination | Behavior |
| --- | --- |
| Two regular zooms | Overlap causes `focus-overlap`. Touching intervals can produce a visible rebound. |
| Two linked focuses | The UI transition occupies the gap. Keep other zooms outside it. |
| Zoom with a border, spotlight, or magnifier | These UI effects do not reserve a regular zoom interval. Avoid double magnification. |
| Zoom with a spatial effect | Spatial effects have separate overlap limits. Keep scale steady during perspective changes. Check playback. |
| Zoom with text or a watermark | Overlays can hide the target. Check both the widest and closest views. |
| Zoom during a hold | A slow move can direct attention. Leave time to read the final state. |

Use `highlight.create` for a border or spotlight. Use `track.patch` on `canvas.crop` for fixed framing. Use `focus.create` and `focus.update` for regular zooms. New programmatic zooms do not follow the cursor. For `zoom-required`, check the effect type in the inspector. Preserve unfamiliar effects.

## Move once between related targets

Start near 1.15× to 1.35×. At 1.25×, about 80% of each dimension remains visible. Measure `centerX` from the left and `centerY` from the top. Leave room for surrounding labels. The example holds on the first target, moves once, then holds on the second target.

```json
{
  "type": "focus.create", "timeDomain": "result", "start": 4, "end": 9,
  "centerX": 0.42, "centerY": 0.48, "scale": 1.3,
  "keyframes": [
    {"at": 0, "centerX": 0.42, "centerY": 0.48, "scale": 1.3},
    {"at": 0.32, "centerX": 0.42, "centerY": 0.48, "scale": 1.3},
    {"at": 0.65, "centerX": 0.58, "centerY": 0.48, "scale": 1.3},
    {"at": 1, "centerX": 0.58, "centerY": 0.48, "scale": 1.3}
  ]
}
```

Increase `at` strictly from 0 to 1. It measures a fraction of the interval. Equal positions give viewers time to read. Larger distances between positions and shorter time intervals increase camera speed. Replace the full keyframe array on update. Use `keyframes: null` for a static target. Entry and exit each take about 0.3 seconds. Short intervals compress these transitions. A half-second zoom leaves little reading time.

For separate targets on the timeline, use two linked zooms in one batch. If the zoom track is off, use `tracks.switch` with `{"enabled":{"zoom":true}}` before the batch. Use the returned version.

```json
{"operations":[
  {"type":"focus.create","ref":"first","timeDomain":"result","start":1,"end":3,"scale":1.5,"centerX":0.4,"centerY":0.5},
  {"type":"focus.create","connect":{"from":"$first"},"timeDomain":"result","start":4,"end":6,"scale":1.5,"centerX":0.6,"centerY":0.5}
]}
```

Choose centers from the footage. Keep each label inside the visible area for its entire reading time. The gap from 3 to 4 seconds sets the travel time. The camera stays at 1.5×. The default motion starts and ends slowly. Use `"easing":"linear"` in `connect` for steady travel. For an existing target, use its object address in `from`. Choose the preceding zoom with no outgoing link. Check the center and scale at 3, 3.5 and 4 seconds with `project.inspect`.

## Tilt the video window

Use a small tilt to show a product from two angles. Keep dense text flat. Use `tracks.switch` with `{"enabled":{"zoom":true}}` if necessary. Supply the returned version to `edit.batch`.

```json
{"operations":[
  {"type":"focus.create","timeDomain":"result","start":1,"end":6,"scale":1.12,"centerX":0.5,"centerY":0.5},
  {"type":"spatial.create","ref":"left","timeDomain":"result","start":1,"end":3,
   "perspective":{"rotateX":-2,"rotateY":-4},"depthOfField":{"mode":"area","x":0.4,"y":0.5,"width":0.4,"strength":0.15}},
  {"type":"spatial.create","connect":{"from":"$left"},"timeDomain":"result","start":4,"end":6,
   "perspective":{"rotateX":-2,"rotateY":4},"depthOfField":{"mode":"area","x":0.6,"y":0.5,"width":0.4,"strength":0.15}}
]}
```

The zoom holds while the tilt and focus move together from 3 to 4 seconds. Keep other 3D effects clear of this interval and both targets. Link a tilt only to another tilt. The default angles in degrees are X −12, Y 18 and Z 0. For a flat view with selective focus, set X and Y to zero. Area coordinates are fractions of the video window. Strength ranges from 0 to 1. Check both ends and the midpoint with `frames.render`. Reduce the tilt if it clips an edge. Omit `depthOfField` if blur hides important details.

## Create a camera move with two keys

Use one `spatial.create` operation for a short move inside a shot. The operation adds editable keys at 20% and 80% of the interval. Use `tracks.read` to get their IDs. Use `object.edit` to adjust the keys. The preset keeps the tilt and roll at both keys.

```json
{"type":"spatial.create","timeDomain":"result","start":1,"end":5,"preset":"detail","perspective":{"rotateY":8},"camera":{"targetX":0.44}}
```

- `detail` moves from the full view to the specified target. The close view uses the smaller of 39 degrees and the supplied field of view.
- `shift` starts at the target. It moves the target 12% of the window width to the right from the left half, including the center. From the right half it moves to the left.
- `return` reverses the detail move. Use `tools return` or `editor.guide` with `action: "return"` for a complete opening shot.

For an opening reveal, start on the detail. Set the target from an actual frame. The example uses `targetX: 0.37`, `targetY: 0.45` and a 38° field of view. The default entrance moves in from the wide view. The example disables that entrance on the new region. For a four-second move, the first key falls at 0.8 seconds and the second at 3.2 seconds. Check the first frame, both keys, the midpoint and the wide frame. Inside a continuous action, link the previous pose instead of jumping to a close view.

For a focus change, keep the field of view steady. Move attention from one readable area to the next with linked `depthOfField` targets. The two-angle example above shows this change. Keep `camera.blur` at zero with those targets. For lens focus on a tilted surface, start with `focusDistance` equal to `distance`. Adjust `focusRange` before increasing `blur`. Check the smallest text during the move. Zoom motion blur does not establish 3D motion blur support.

Check the frame edges and labels at both keys. Use linked targets for longer holds or a precise destination. Avoid a series of separate detail moves on the same subject.

## Move between two targets

Use one camera move to connect related details. Keep a screen title in a fixed position. Use a short hold at each end. Keep the lens angle constant to avoid an extra zoom.

```json
{"operations":[
  {"type":"spatial.create","ref":"left","timeDomain":"result","start":1,"end":3,
   "camera":{"x":0.07,"targetX":0.36,"z":0.95,"fov":39}},
  {"type":"spatial.create","connect":{"from":"$left"},"timeDomain":"result","start":4,"end":6,
   "camera":{"x":-0.07,"targetX":0.64,"z":0.95,"fov":39}}
]}
```

The camera centers the target. Measure `targetX` and `targetY` from the top left corner as fractions of the window dimensions. A smaller diagonal angle `fov` in degrees gives a closer view.

- For an orbit, set `perspective.rotateX` and `perspective.rotateY` in degrees. Use `camera.distance` for the distance to the target.
- For a straight move, set `camera.x`, `camera.y` and `camera.z` relative to the target. Positive X points right. Positive Y points down. Positive Z points toward the viewer. The camera follows the nearest permitted orbit at the travel limits.
- Use only one position method per operation. Both methods accept `perspective.rotateZ` for roll and `perspective.strength` for perspective. The inspector shows 70% for a strength of 1. Use 0 for parallel projection.
- Use the window diagonal as the unit for offsets, distance, `focusDistance` and `focusRange`. Start with zero `blur`. Check the corners and the smallest text before you add blur. For selective focus with `depthOfField`, keep lens blur at zero.
- Use `tracks.read` with the object ID and result time to check the pose. Use `object.edit` on a key or a static shot. Set the target with `["perspective","camera","targetX"]`. Set the eye offset with `["perspective","position","x"]`.

## Show an interaction

Show the control, the action and the result. A cursor can explain the route to a small control. A single ripple can identify a tap. Leave the screen still while the result appears. Reserve shapes for independent graphics such as a persistent legend.

1. Use `tools click` or `editor.guide` with `{"action":"click"}`. Check the recording with `tracks captured`. Follow each page in the source window. Use the recorded action ID for a visual style only if `visual` is true. Use the full reference for sound. Do not reconstruct private text.
2. On an import without events, add a press to `interactionTimeline.presses`. Keep `overrides` for changes to existing events. Give each new press a unique ID. Use that ID in `clickAnimations` or `keyAnimations`. A press alone can lack a visible effect. Use `actionAudio` for a quiet click if the source has none.
3. For an existing list, use `insert` on its path with one row as the value. For an existing style, change one field at `@ID`. Use `#action:ID` or `#signal:ID` for sound. Initialize a missing parent before you add children. Keep other events intact.
4. Check `actionsEnabled` and the `mouse` and `keyboard` switches. Check `cursorMotionEnabled` and the `cursorMotion` switch separately. Use `cursorAppearance` for pointer styling. For touch, omit the pointer. To hide an existing pointer, check the effect on the entire track and camera first.
5. Measure the press on the original frame. Divide x by the source width and y by the source height. Keep the style offsets at zero. Gallery applies the crop, padding and zoom. For a manual pointer path, use `cursorMotions.points`. In a move from 1 to 3 seconds, `at: 0.5` reaches the target at 2 seconds. Align the press and motion clocks.
6. Check a frame during the ripple and a frame after the response. Check again after cuts or speed changes. Use `tools follow` for camera movement. Check the path before you enable tracking. With no reliable path, use fixed framing.

## Choose a treatment

- Use `tools filter` to change the source picture. A local `sourceStyles` interval can inherit the background and header. Use its entry and exit transitions for gradual changes. Keep intervals separate. Use the example anchor only on an uncut source at normal speed.
- Use `tools webcam` to place an existing speaker beside the demo. Check the crop, mirror direction, positions and hidden ranges. Check lip sync after a change to `offsetSeconds`.
- Use `tools comment` for a note. Set `renderToVideo` for a viewer hint. A viewport bubble stays on the screen. A content bubble follows the picture. Use a title template for a headline. Use captions for speech.
- Use `tools mute` for a local drop in source volume. Listen for speech and click sounds at both edges. Preserve the links between takes and source mutes.
- Use `tools design` for background motion and intro transitions. Use `tools quality` to compare the same result frame with and without detail enhancement. Check the export on the target host.

## Style tracks

- Use `background.style` for the main video. Padding reduces the area for video. Measure padding and corner radius in pixels. Use similar brightness at both ends of a gradient. For `solid`, specify one color.
- Use `watermark.style` for the output canvas. Choose a corner clear of subtitles. Check contrast on light and dark scenes. The `tiled` layout repeats the mark. The `image` mode requires a watermark image in the project. Use `none` to remove the mark.
- Set `box` on a title, chapter, or title style. Specify the upper left corner and size as fractions of the frame. Try `{"x":0.1,"y":0.65,"width":0.8,"height":0.18}`. Shorten long titles before you reduce the font size.
- Keep margins consistent. Avoid repeating a subtitle in a second label. Use specific `ids` to preserve other titles.

```json
[
  {"type":"background.style","mode":"gradient","color":"#101020ff","endColor":"#304080ff","angle":135,"padding":60,"cornerRadius":16},
  {"type":"watermark.style","mode":"text","text":"Demo","anchor":"top-right","size":0.022,"margin":0.025,"color":"#ffffff88"}
]
```

## Check sound and movement

Check the first actual take before further generation. If the take exceeds the available time, revise the cue or its interval first. A volume of 1 preserves the level. With `muteSource`, the original track becomes silent during the take. Check that the original sound returns between takes.

Use `sfx` for short accents and `ambience` for continuous background sound. Adjust the clip for one loud cue. Adjust the role gain if all cues compete with speech. To diagnose a loud cue, listen to the voice and effects together in solo. Restore the previous modes and check the full mix.

If music competes with speech, lower it just before the first word. Bring it back after the phrase. Use `gainPoints` with `underVoice` on the music clip. Listen across the gap between two lines. Keep the bed steady through breaths. Check the first and last words in the full mix. A single long voice clip can contain silence. Adjust individual points for a pause that needs a musical accent.

Use clip processing for a single problem. Use role processing for a change that must also apply to new clips. Each clip passes through its own effects and then the role effects. This happens before the final mix. A role limiter cannot prevent overload from overlapping clips. Noise reduction runs once on the source. Compare the same short range with processing on and off.

Use `tracks beats` on a steady section of the music. The confidence score measures regularity. It cannot identify a musical phrase. Listen for a half-time or double-time pulse before you accept the tempo. Check a later section if the arrangement changes. A beat grid is a timing reference. Leave room for the narration and the action on screen.

Mark a few strong accents with `beatMarkers` on the music clip. Listen for a change of phrase or a clear downbeat. Let one reveal land on that beat. Keep enough time to read the result. Leave smaller beats alone. Recheck the alignment after a trim or a change of speed.

Compare adjacent 250 ms windows across each sound cue. A high peak with a low RMS can indicate a brief accent. A sudden RMS drop can indicate a gap. Listen at that time before changing the edit. The mono preview cannot rule out clipping in an individual stereo channel.

Inspect frames before, at, and after each join. Include the exact boundary and samples 0.15 seconds on each side. Check the middle of each move. Play the entire sequence to detect camera rebounds and speech gaps. If only still images are available, report that limitation. Still images cannot show motion or audio synchronization.
