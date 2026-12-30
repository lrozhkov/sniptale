# Edit a screen demonstration

Follow the user's creative direction. Treat pacing and design suggestions as defaults for new edits. For a small correction, preserve the surrounding design. Keep the project ID, version and original track settings.

## Use the examples

Check `sniptale-editor tools edit.batch`. Prefix short CLI commands with `sniptale-editor`. For MCP help, use `editor.guide` with `action` or `field`.

1. Put each operation in `operations`. Keep fields such as `follow` outside the array.
2. Add the current `version`. For the CLI, set the outer `type` to `edit.batch`. For MCP, call `edit.batch` without the outer `type`. Keep each operation's `type`.
3. Preview with `check --file PLAN.json` or `dryRun: true`. Use `inspectAt` for up to eight result times. Check `checks[].warnings`. Correct all `issues` and preview again.
4. Omit `inspectAt` and `dryRun` for the write. Use the same version and a new request ID. If the project changes, inspect it again.
5. Apply once. A successful preview shows that the editor accepts the operations. Check the actual result with `project.inspect` and `frames.render`.

The [Lottie example](#custom-motion-cues) uses `timeline.edit`.

## Test the story before styling it

Open with the task. Connect shots through a decision. A dispatcher sees a delay, checks its cause and changes the route. Show the revised arrival time if available. Keep the answer visible after the last word.

Read the script alone. If exchanging two lines preserves the meaning, check the link between shots. Combine repeated ideas. Replace general claims with visible consequences.

## Direct a cinematic promo

Start with a benefit. Show a problem, one decisive action and proof of the result. Cut setup and repetition. Let each shot add information. Hold the result long enough to read.

- Use one visual idea from the product. For example, align the opening title and final number with a dashboard grid.
- Inspect `zoom.regions.perspective` and `depthOfField` with `editor.guide`. Try a slight tilt, consistent shadow and small depth change. Check corners and text halfway through. Return to a front view for data.
- Match the reveal to a change in authorized music if available. Reserve short effects for meaningful actions. Save before using `audio.import` for independent clips. Leave room for speech and fade the end. Never claim that a silent edit has a soundtrack.

## Plan the picture before the camera

1. Record each action's source time, result time, visible change, target, spoken cue and camera choice.
2. Start each row with a stationary wide shot. Inspect frames around the click and completed action. Move closer only for targets viewers cannot read at delivery size.
3. Check each crop, outline and highlight against the tools. For an unavailable effect, keep the wide shot and report the missing operation. Never substitute repeated zooms.
4. To hide browser controls, check a static crop first. Request a source with that crop if necessary. A zoom can expose controls at both ends. Never promise redaction with a zoom.

## Check the time budget before narration

Respect exact source limits. Distinguish them from search landmarks. Compare normal-speed footage with the requested duration. Use adjacent footage only if the brief permits it.

After assembly, use `inspect --rhythm`. The CLI prints the fields directly. For MCP, request `rhythm: true` in `project.inspect`. The `holdSeconds` total counts deliberate freezes. Inspect other footage for stationary scenes.

### Plan speech and music together

Read short phrases aloud at a natural pace around visible actions. Allow reading time. Measure the first take before further generation. Set musical accents around the measured speech.

Check the first word, densest passage and last phrase with both tracks active. Check the mix even for a silent source. If playback is unavailable, inspect the levels and report that limitation.

### Fit the recorded voice to the action

Use the take from `project.inspect`. Use `tools budget` or `editor.guide` with `{"action":"budget"}`. A 5.25-second take needs 0.25 seconds beyond five seconds of action. Set `seconds` to the measured speech plus pauses. The budget counts overlapping `source` ranges once per scene and excludes speed changes and holds.

1. Check both ends of the speech against the response. Check `resultSlices` for missing speech before you judge the fit.
2. Adjust the cue or interval first. Try permitted adjacent footage or a shorter optional pause. Keep the response readable.
3. Preview alternatives separately. Playing 0.75 seconds at 0.75× adds 0.25 seconds. A 0.25-second freeze after the response adds as much. Avoid freezes during clicks, cursor movement or animation.
4. Only with approval, compare `tempo: 1.05`. The uncut take then plays in five seconds. Keep the file duration. Do not regenerate speech to change timing.
5. Check `issues`, `rhythm.holdSeconds` and `rhythm.narrationSeconds`. The last field covers unmuted narration across the project. After the write, inspect the take again. Listen across the join with `preview.range`.

## Cut between sources

Insert detail where viewers need it. Connect to the main shot through the same action or object. Keep labels clear of the insert. Check the return, including the frame before the join, the boundary and the first settled frame. Mute duplicate audio when only one recording should play. Check music under speech after every timing change.

Move a group frame and its members together. Check the first and last visible positions of animated objects. Preserve text and timing during a style transfer unless the brief requires a change.

## Keep the demonstration moving

- Inspect motion between similar overview frames before cutting. Preserve the approach, click, response and reading time. Give actions more time than navigation. A script cue does not require a separate still.
- Prefer useful motion at normal speed. Trim waiting and repeated navigation. Try a modest speed change before a long freeze.
- For live demonstrations, reconsider holds over two seconds. Rework timing if holds exceed one fifth of the video. Keep deliberate stills when required.
- Use one emphasis at a time. Let the pointer or a visible change guide the eye. Outline easily missed targets only during the action.
- Check `emphasisSeconds` for titles and focus effects, including zoom, border, dimming and magnification. Overlaps count once. Keep most of the video clear. Remove routine repetitions.
- Keep the composition steady for one target. Try a short pan or cut for a new target. Check the return to the wide view.
- Compare adjacent shots on the final sheet for repetitions, static runs and large boxes. Inspect the first and last frames of each emphasis at full size.
- Read titles and captions together. Remove repeated words. Keep both clear of each other and the control. Let narration cross a cut when the idea continues.

## Check the whole camera plan

Before writing, divide combined zoom time in result seconds by `resultDuration`. Count overlaps once. Include existing moves and zooms that meet at a cut. Check the actual `resultSlices` after writing.

Unless the user specifies another style, use these defaults for new screen demonstrations.

- Keep at least two thirds of the time free of zooms. Allow at least two seconds between independent zooms.
- If the plan exceeds either limit, remove the least useful new zooms. Preserve existing user edits.
- Show both columns in comparisons. Keep a requested wide closing shot still.
- Use one focus with keyframes for related details. For distant targets, cut to a stable view.
- Do not use focus to fill a pause. Hold results only long enough to read. Avoid camera moves or resets at every cut.

A closer view of one formula from 8 to 11 seconds covers 10% of a 30-second spreadsheet tutorial.

## Choose the look before styling individual scenes

For new edits, choose and apply a direction independently, even without design instructions. Consider the audience and the action.

| Direction | When | Treatment |
| --- | --- | --- |
| Product Demo | A customer needs a quick explanation. | Give the product a distinct outline. Try a quiet background, inset window, consistent corners, soft shadow and short benefit title. |
| Minimal | Dense data, tables or code | Keep broad content areas. Try a narrow solid surround or full frame, simple type and one accent. |
| Cinematic | Product reveal or brand story with little small text | Use related tones, open space, short titles and measured motion. Start with a clear reveal. |
| Tutorial | A learner must find controls and repeat a task. | Keep navigation stable and legible. Use one consistent cue and reserve space for captions. |

### Give text a purpose

Distinguish opening, action and result by scale, position and timing. Put a headline beside the window or a value beside its control. Remove text during row comparisons.

Without sound, can viewers find the change and read its value? Move or remove labels that hide evidence. Compare a tighter crop with a live copy for small details. Keep enough context to identify the control.

Use `#ffffff` for a six-digit field. Check the color schema before adding alpha.

### Compose and test the frame

Keep the supplied brand palette. Otherwise, choose a neutral base and one accent from the footage. Coordinate typography, title position, captions and emphasis. Avoid labels that repeat visible navigation.

For a product demo, compare framed and untreated versions. Try padding of 4 to 7 percent of the short side in pixels. Reduce it for dense screens. Match radius and shadow to window size. Try a gradient if solid color gives insufficient contrast.

Inspect `tracks background` before adapting this layout.

```json
[
  {"type":"background.style","mode":"gradient","color":"#dce8f1","endColor":"#afc6db","angle":135,"padding":48,"cornerRadius":16,"zoomBehavior":"content"},
  {"type":"track.patch","changes":[{"action":"set","path":["background","layout","shadow"],"value":{"intensity":24,"color":"#142b46"}}]}
]
```

Compare the opening, a dense scene, the most precise highlight and the final frame on one reduced sheet. Check readability and the target of each title and accent. Reduce the surround or use the full frame if necessary. Keep typography and accents consistent. Correct misplaced highlights in original source coordinates. Recheck affected frames before export.

### Make an editable title card

Use Graphics for a border, pulse or spotlight and View for a magnifier. Screen shapes stay in place during camera moves. Balance a title with an ellipse or separate labels with a line. End a pointer arrow before the camera leaves its target.

```json
{"type":"shape.create","kind":"arrow","strokeWidth":5,"timeDomain":"result","start":1,"end":3,"values":{"x":0.2,"y":0.36,"width":0.24,"height":0.08,"rotation":0,"fill":"#7dd4ffff"}}
```

Lines and arrows cross the box center horizontally. The tip points right at 0° and left at 180°. Rotation is clockwise about the center. Set `strokeWidth` in canvas pixels and color in `values.fill`. Change `kind` with `object.edit` to retain position and keys.

Only rectangles support rounded corners, `source` or `fullFrame`. For a chapter break, fit a rectangle to the output with `fullFrame`. Add editable text after it. Omit the flag for small labels. Use frame fractions from the top left for position and size, pixels for radius and degrees for rotation.

```json
{"type":"shape.create","ref":"plate","timeDomain":"result","start":1,"end":3,"fullFrame":true,"values":{"fill":"#182137ff"},"keys":[{"property":"opacity","at":0,"value":0,"transition":"ease-in-out"},{"property":"opacity","at":0.3,"value":1},{"property":"opacity","at":1.7,"value":1},{"property":"opacity","at":2,"value":0}]}
```

### Control the speed between two keys

Shape keys use seconds from the shape start. The first and last values extend to the clip edges. A transition applies to the next interval. Use `hold` for abrupt changes. To adjust one key, repeat its property and time in `object.edit` with `action: "update"` and `keys`.

Set `speed` on the first key of an interval. Omit `transition` on that key. Each speed ranges from 0 to 2. Their sum cannot exceed 2. Average speed is 1, or 100% on the graph.

For this move, place the next operation after the rectangle with `ref: "plate"` in the same batch.

```json
{"type":"object.edit","id":"$plate","action":"update","keys":[{"property":"x","at":0,"value":0.1,"speed":{"start":2,"end":0}},{"property":"x","at":1,"value":0.6}]}
```

The shape covers three quarters of the distance in the first half, then stops gently. The times of both keys stay the same. Check the midpoint in `project.inspect`.

- For acceleration, set `start` to 0 and `end` to 2. For a soft start and stop, set both to 0.
- Match X and Y times and speeds for a straight path. Different speeds can bend it.
- Replace `speed` with `transition: "linear"` for constant speed.

### Lay out independent rows

Use `tools rows` or `editor.guide` with `{"action":"rows"}`. Use `tools group` for a label that follows a moving shape. In `edit.batch`, supply either `recipe` or `operations`. The `titleRows` recipe creates editable objects.

- Give each row and detail a unique `ref`. Use new names and content for repeated groups.
- Set `at` and `duration` in result seconds. Delay changes only a row's start. All rows end together.
- Use canvas fractions for the area and vertical gap. Equal boxes clip text. Check long text on a frame. Rows can override color, font size or template.
- Omit `detail` for text alone. For a live copy, measure `source` on the original video and `box` on the canvas. Keep labels clear of the source and preserve masks.

Use `check` or `dryRun` with `inspectAt` before writing. Keep the final `objectId` for each `ref`. After a manual change, read that address again. Use `object.edit` only for requested fields. Never replay a layout to correct a title.

### Follow a shape

Keep a heading independent. Attach an identifying label when both objects are visible. Set `parent.at` in result seconds. Place the label in screen coordinates at that time. It follows position, rotation and size. Allow room for accents and animation inside its clipping box.

Use the `example` from `tools group` or `editor.guide` with `{"action":"group"}` and the current version. The first badge moves briefly, then holds. The copy starts at six seconds and changes STATUS to READY. Check both labels during motion and at rest.

- Change the link with `titles.style`, `ids` and `parent`. Detach in place with `{"id":null,"at":3}` as `parent`. The link preserves paint order. The label disappears outside its parent's interval.
- Copies retain motion and labels with independent keys. Omit `group.titles` to keep all text. For existing shapes, use `titles` addresses from `tracks.read` in place of batch references. Edit `$second` in a separate operation.
- Copy a live group into an interval without another live region. Check the source at the new time. Update the copy's source keys if the content moved.

### Lift a detail that changes

Copy a counter, row or progress bar into empty space on a steady page. The original stays visible. The sample follows the source clock through pauses without extra audio.

```json
{"type":"shape.create","ref":"detail","timeDomain":"result","start":1,"end":5,"source":{"x":0.1,"y":0.4,"width":0.5,"height":0.1},"values":{"x":0.1,"y":0.08,"width":0.8,"height":0.16,"radius":8},"shadow":0.25,"keys":[{"at":0,"property":"sourceY","value":0.4},{"at":2,"property":"sourceY","value":0.3}]}
```

This row moves up during a scroll. Follow it with `sourceX`, `sourceY`, `sourceWidth` and `sourceHeight`. Move the copy with `x` and `y`. Match aspect ratios to prevent distortion. If the editor cannot check separation from a label, it hides the copy.

Compare the digits with the original at the start, middle and end. Check `checks[].warnings` before writing. Afterward use `project.inspect` at the same result time.

| Warning | Action |
| --- | --- |
| `uncovered-edge` | A 3D window leaves a corner open without a background. Move the target inward or reduce tilt. Recheck corners and labels. |
| `hidden` | Check object and track switches. Graphics (`annotationEffects`) controls live copies, titles and shapes. |
| `protected` | Choose another interval. Never remove a privacy mask to expose a copy. |
| `outside-crop` | Move the source box inside the crop. Leave a small margin at each cut edge. |
| `transparent` | Check opacity keys and fill. A fade can reach zero opacity at either end. |

For a distinct moving feature, set `follow.at` and optional `follow.end` in result seconds.

```json
{"operations":[{"type":"shape.create","ref":"row","timeDomain":"result","start":1,"end":8,"source":{"x":0.055,"y":0.396,"width":0.585,"height":0.115},"values":{"x":0.08,"y":0.70,"width":0.84,"height":0.165,"radius":14}}],"follow":{"id":"$row","at":1}}
```

1. Measure the source on the original recording. Allow room for movement inside the crop. A crop blocks access to full source frames. If the batch changes the crop, stay inside both crops.
2. Start on a moving frame outside a freeze. Restart after a speed change. If a mask, filter or overlay blocks tracking, choose another time or place keys manually. Preserve all privacy protections.
3. Check `follow.keys`. Tracking adds editable position keys for up to ten seconds. It stops before the next source key or cut. Zero keys leave the entire batch unapplied. For a stationary detail, resend creation without `follow`.
4. Check the rendered result and last match at `follow.through`. For an uncertain match between similar rows, place a manual key at `follow.manualAt`.
5. To continue, send `operations: []` with the saved object address and new start time in `follow`. Send timeline changes separately.

Check the first readable title frame and the return to the product. Keep the action visible.

### Custom motion cues

Use Lottie when a native border or pointer cannot convey the action. Match the accent color. Keep labels clear. Attach to `content` for camera moves or to `viewport` for a constant position. Remove distracting repetitions.

This marker grows once. Use `timeline.edit` with `edit.kind` set to `lottie`, an interval and an attachment. Lottie import does not support `dryRun`.

- For the CLI, save the marker as `marker.json`. Run `call --file PLAN.json --lottie marker.json`.
- For MCP, send the marker as JSON text in `edit.json`.
- After insertion, check the frame and adjust scale and placement.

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

In `edit.batch`, use `timeline` for source edits and `operations` for labels and cues. For timeline edits alone, send `operations: []`. Result times refer to the new timeline.

| Field | Effect and check |
| --- | --- |
| `kind: "cut"` | Removes source time. A `dissolve` blends pictures. Avoid blended text across unrelated screens. |
| `kind: "speed"` | At 2×, four seconds of scrolling take about two seconds. Keep the selection readable. |
| `kind: "freeze"` | Adds a still while result tracks continue. Choose a complete frame before the cut starts. Avoid loading indicators. |
| `chapter.create`, `title.create` | Adds an editable label. Keep controls clear. Remove the label before the next task. |
| `text.create` | Creates a narration cue. Use `captions.style` for subtitles. Attach a take with `voice.attach` or generate approved speech with `voice.generate`. |

Before `voice.generate`, save the project. Get explicit permission for text transfer and cost.

Check `resultDuration` and `resultSlices` after each timeline change. Use `result` seconds inside a hold. Across a cut, one source interval can create a focus from the first surviving part to the last.

## Combine effects

| Zoom with | Behavior |
| --- | --- |
| Another regular zoom | Overlap causes `focus-overlap`. Touching intervals can produce a visible rebound. |
| A linked focus | The transition occupies the gap. Keep other zooms clear. |
| Border, spotlight or magnifier | These effects do not reserve a regular zoom interval. Avoid double magnification. |
| A spatial effect | Spatial effects have separate overlap limits. Keep scale steady during perspective changes. Check playback. |
| Text or a watermark | Overlays can hide the target. Check the widest and closest views. |
| A hold | A slow move can direct attention. Allow time to read the final state. |

Use `highlight.create` for a border or spotlight and `track.patch` on `canvas.crop` for static framing. Use `focus.create` and `focus.update` for regular zooms. New programmatic zooms do not follow the cursor. For `zoom-required`, check the effect type in the inspector. Preserve unfamiliar effects.

## Move once between related targets

Try 1.15× to 1.35×. At 1.25×, about 80% of each dimension stays visible. Measure `centerX` from the left and `centerY` from the top. Leave room for labels.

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

- Increase `at` strictly within 0 to 1 as a fraction of the interval. Equal positions give reading time. Longer distances or shorter intervals increase speed.
- On update, replace the full keyframe array. Use `keyframes: null` for a static target.
- Entry and exit each take about 0.3 seconds. Short intervals compress them. A half-second zoom leaves little reading time.

For separate targets, link two zooms in one batch. If the zoom track is off, first use `tracks.switch` with `{"enabled":{"zoom":true}}`. Supply the returned version.

```json
{"operations":[
  {"type":"focus.create","ref":"first","timeDomain":"result","start":1,"end":3,"scale":1.5,"centerX":0.4,"centerY":0.5},
  {"type":"focus.create","connect":{"from":"$first"},"timeDomain":"result","start":4,"end":6,"scale":1.5,"centerX":0.6,"centerY":0.5}
]}
```

Choose centers from the footage. Keep labels visible for the full reading time. The one-second gap from 3 to 4 seconds sets travel time at 1.5×. The default motion starts and ends slowly. For steady travel, set `"easing":"linear"` in `connect`.

For an existing target, put the preceding zoom's address in `from`. Choose a zoom without an outgoing link. Check center and scale at 3, 3.5 and 4 seconds with `project.inspect`.

## Tilt the video window

Use slight tilts for two views of a product. Keep dense text flat. If necessary, enable zoom with `tracks.switch` as above and use the returned version.

```json
{"operations":[
  {"type":"focus.create","timeDomain":"result","start":1,"end":6,"scale":1.12,"centerX":0.5,"centerY":0.5},
  {"type":"spatial.create","ref":"left","timeDomain":"result","start":1,"end":3,
   "perspective":{"rotateX":-2,"rotateY":-4},"depthOfField":{"mode":"area","x":0.4,"y":0.5,"width":0.4,"strength":0.15}},
  {"type":"spatial.create","connect":{"from":"$left"},"timeDomain":"result","start":4,"end":6,
   "perspective":{"rotateX":-2,"rotateY":4},"depthOfField":{"mode":"area","x":0.6,"y":0.5,"width":0.4,"strength":0.15}}
]}
```

The zoom stays steady while tilt and focus change from 3 to 4 seconds. Link a tilt only to another tilt. Keep other 3D effects clear of both intervals and the gap.

- The default angles are X −12°, Y 18° and Z 0°. For a front view with selective focus, set X and Y to zero.
- Use window fractions for area coordinates. Strength ranges from 0 to 1.
- Check both ends and the midpoint with `frames.render`. Reduce tilt at clipped edges. Omit `depthOfField` if blur hides important details.

## Create a camera move with two keys

A `spatial.create` preset adds editable keys at 20% and 80% of the interval. Both retain tilt and roll. Get key IDs with `tracks.read`. Adjust keys with `object.edit`.

```json
{"type":"spatial.create","timeDomain":"result","start":1,"end":5,"preset":"detail","perspective":{"rotateY":8},"camera":{"targetX":0.44}}
```

| Preset | Motion |
| --- | --- |
| `detail` | Moves from the full view to the target. The close view uses the smaller of 39° and the supplied field of view. |
| `shift` | Starts at the target. Moves right by 12% of the window width from the left half, including center. Moves left from the right half. |
| `return` | Reverses the detail move. See `tools return` or `editor.guide` with `{"action":"return"}`. |

For an opening reveal, select a detail on a real frame. The return example uses `targetX: 0.37`, `targetY: 0.45` and 38°. It disables the default wide entrance. For this four-second move, check 0, 0.8, 2, 3.2 and 4 seconds. During continuous action, link the previous pose to prevent a jump.

For a focus change, keep the field of view steady. Link two `depthOfField` targets as in the two-angle example. Keep `camera.blur` at zero. For lens focus on a tilt, start with `focusDistance` equal to `distance`. Adjust `focusRange` before increasing `blur`. Zoom motion blur does not establish support for 3D motion blur.

Check edges and labels at both keys and the smallest text during motion. For longer holds or a precise destination, use linked targets. Avoid repeated detail moves on one subject.

## Move between two targets

Keep the title in place, hold briefly at each end and keep the lens angle constant to avoid another zoom.

```json
{"operations":[
  {"type":"spatial.create","ref":"left","timeDomain":"result","start":1,"end":3,
   "camera":{"x":0.07,"targetX":0.36,"z":0.95,"fov":39}},
  {"type":"spatial.create","connect":{"from":"$left"},"timeDomain":"result","start":4,"end":6,
   "camera":{"x":-0.07,"targetX":0.64,"z":0.95,"fov":39}}
]}
```

The camera centers the target. Measure `targetX` and `targetY` in window fractions from the top left. A smaller diagonal `fov` in degrees gives a closer view.

| Setting | How to use it |
| --- | --- |
| Orbit | Use `perspective.rotateX` and `perspective.rotateY` in degrees with `camera.distance`. |
| Straight move | Set `camera.x`, `camera.y` and `camera.z` relative to the target. Positive X points right, Y down and Z toward the viewer. At travel limits, the camera follows the nearest permitted orbit. |
| Either position method | Use only one method per operation. Both allow roll with `perspective.rotateZ` and projection with `perspective.strength`. The inspector shows 70% for a strength of 1. Use 0 for parallel projection. |
| Distance and focus | Measure offsets, distance, `focusDistance` and `focusRange` in window diagonals. Start with zero `blur`. Check corners and small text before adding blur. Keep it zero with `depthOfField`. |
| Pose | Use `tracks.read` with the object ID and result time. For a key or static shot, use `object.edit`. Set the target at `["perspective","camera","targetX"]` and eye offset at `["perspective","position","x"]`. |

## Show an interaction

Show the control, action and result. Use a cursor for a route or one ripple for a tap. Keep the screen steady for the response. Reserve shapes for independent graphics such as a persistent legend.

| Task | Instructions |
| --- | --- |
| Recorded events | Read `tools click` or `editor.guide` with `{"action":"click"}`. Inspect every page of `tracks captured` in the source window. Use the ID for styling only when `visual` is true. Use the full reference for sound. Do not reconstruct private text. |
| Import without events | Give each press in `interactionTimeline.presses` a unique ID. Use it in `clickAnimations` or `keyAnimations` for a visible effect. Reserve `overrides` for existing events. Use `actionAudio` for a quiet click if none exists. |
| Existing lists | Initialize missing parents. Use `insert` with one row at the list path. Edit one style field at `@ID`. For sound use `#action:ID` or `#signal:ID`. Preserve other events. |
| Visibility | Check `actionsEnabled` and the `mouse` and `keyboard` switches. Check `cursorMotionEnabled` and `cursorMotion` separately. Use `cursorAppearance` for styling. Omit the pointer for touch. Before hiding a pointer, check the entire track and camera. |
| Position | Divide the press coordinates by source width and height respectively. Keep style offsets at zero. Gallery applies crop, padding and zoom. |
| Timing | Align `cursorMotions.points` with the press. In a move from 1 to 3 seconds, `at: 0.5` reaches the target at 2 seconds. Check frames during the ripple and after the response. Repeat after cuts or speed changes. |
| Camera | Use `tools follow`. Check the path before enabling tracking. Without a reliable path, use static framing. |

## Choose a treatment

| CLI guide | Use and checks |
| --- | --- |
| `tools filter` | Change the source picture. Separate `sourceStyles` intervals can inherit background and header. Use entry and exit transitions for gradual changes. Use the example anchor only on an uncut source at normal speed. |
| `tools webcam` | Position an existing speaker beside the demo. Check crop, mirror direction, positions and hidden ranges. Check lip sync after changes to `offsetSeconds`. |
| `tools comment` | Add a note. Set `renderToVideo: true` for a viewer hint. A viewport bubble stays in place. A content bubble follows the picture. Use a title template for headlines and captions for speech. |
| `tools mute` | Lower local source volume. Listen for speech and clicks at both edges. Preserve links between takes and source mutes. |
| `tools design` | Set background motion and intro transitions. |
| `tools quality` | Compare the same result frame with and without detail enhancement. Check the export on the target host. |
| `tools render` | Select a codec. Inspect the exported streams, speech and sync at a cut. |

For delivery, save the project. To check a short job in one call, use `export.start` with `verify: true` and `waitMs: 30000`. If the job still runs, use `export.status` with its `jobId`. Check the file. Preserve narration, fades and timing after a codec refusal.

## Style tracks

- Use `background.style` for the main video. Padding reduces video space. Use pixels for padding and corner radius. Match brightness at both gradient ends. For `solid`, specify one color.
- Use `watermark.style` on the canvas. Choose a corner clear of subtitles. Check contrast on light and dark scenes. The `tiled` layout repeats the mark. The `image` mode requires an existing project asset. Use `none` to remove the mark.
- Set `box` on a title, chapter or title style in frame fractions from the top left. Try `{"x":0.1,"y":0.65,"width":0.8,"height":0.18}`. Shorten text before reducing font size. Keep margins consistent. Avoid repeating subtitles. Supply specific `ids` to preserve other titles.

```json
[
  {"type":"background.style","mode":"gradient","color":"#101020ff","endColor":"#304080ff","angle":135,"padding":60,"cornerRadius":16},
  {"type":"watermark.style","mode":"text","text":"Demo","anchor":"top-right","size":0.022,"margin":0.025,"color":"#ffffff88"}
]
```

## Check sound and movement

A volume of 1 preserves the level. With `muteSource`, check for silence on the original track during takes and its return between takes.

| Check | Action |
| --- | --- |
| Competing sounds | Use `sfx` for short accents and `ambience` for continuous sound. Adjust one loud clip or the role gain for all competing clips. Listen to voice and effects together in solo. Restore previous modes and check the full mix. |
| Music under speech | Use `gainPoints` with `underVoice` on the music clip. Lower music before speech and restore it after the phrase. Keep it steady through breaths. Listen between lines. A long voice clip can include silence. Adjust individual points for an accent during a pause. |
| Processing | Clip effects precede role effects and the final mix. Treat one problem on the clip. Use role processing when new clips must inherit it. A role limiter cannot prevent overload from overlapping clips. Noise reduction runs once on the source. Compare the same range with processing on and off. |
| Tempo | Run `tracks beats MUSIC_ADDRESS` on a steady section. Confidence measures regularity. It cannot identify a phrase. Listen for half-time or double-time pulses. Check later sections when the arrangement changes. |
| Accents | Mark a few downbeats or phrase changes with `beatMarkers` on the music clip. Time one reveal to an accent. Leave smaller beats alone. Allow time for speech, action and reading. Recheck alignment after trims or speed changes. |
| Levels | Use `preview.range` with `levels: true`. Compare adjacent 250 ms windows across each cue. A high peak with low RMS can indicate an accent. A sudden RMS drop can indicate a gap. Listen before editing. A mono preview cannot exclude clipping in one stereo channel. |

Check the first and last words in the full mix. Inspect each join at the exact boundary and 0.15 seconds on each side. Check each move at its midpoint. Play the entire sequence for camera rebounds and speech gaps. If only stills are available, report that limitation. Still images cannot show motion or audio synchronization.
