import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { link, lstat, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import {
  editingProtocolVersion,
  editorTools,
  parseEditingRequest,
} from '@sniptale/runtime-contracts/video/editing';
import { withEditorInput } from './file-input.mjs';

// Examples use the installed operations. Only explicit help requests receive their payloads.
const recipes = new Map([
  [
    'quick',
    {
      tool: 'edit.batch',
      use: 'Short demo with one wait, one title and one close-up. Adapt the times, label and target to the recording.',
      example: {
        type: 'edit.batch',
        dryRun: true,
        timeline: [{ kind: 'cut', start: 3, end: 5 }],
        operations: [
          {
            type: 'title.create',
            timeDomain: 'result',
            start: 0,
            end: 1.6,
            text: 'Save a copy',
            template: 'block',
            fontSize: 0.065,
            box: { x: 0.1, y: 0.76, width: 0.8, height: 0.15 },
          },
          {
            type: 'focus.create',
            timeDomain: 'result',
            start: 1.8,
            end: 3.6,
            centerX: 0.65,
            centerY: 0.4,
            scale: 1.8,
          },
        ],
      },
      check: [
        'Choose an interval on the original. Set the title and focus times on the shorter result.',
        'Place the title in clear space. Keep the action and the result visible.',
        'Set version from the project. Check the batch. Resolve issues before you remove dryRun.',
        'Apply once, save, and check one sheet across the cut. For a video, set verify to true.',
      ],
    },
  ],
  [
    'rows',
    {
      tool: 'edit.batch',
      use: 'Lay out independent title rows in result seconds. Add an optional live detail beside them.',
      example: {
        type: 'edit.batch',
        dryRun: true,
        inspectAt: [1.6, 3.8],
        recipe: {
          kind: 'titleRows',
          groups: [
            {
              at: 1,
              duration: 4,
              area: { x: 0.064, y: 0.06, width: 0.466, height: 0.264 },
              gap: 0.014,
              style: { template: 'clean', fontSize: 0.082, color: '#ffffff' },
              rows: [
                { ref: 'heading', text: 'Favourites' },
                { ref: 'line', text: 'Always with you', delay: 0.28, color: '#60CCFF' },
              ],
              detail: {
                ref: 'detail',
                source: { x: 0.055, y: 0.396, width: 0.585, height: 0.115 },
                box: { x: 0.56, y: 0.15, width: 0.416, height: 0.082 },
                shadow: 0.25,
              },
            },
          ],
        },
      },
      check: [
        'Use recipe instead of operations. Repeat with new refs, text, colors and at. Omit detail for titles only.',
        'Measure source on the original. Match the output aspect. Keep labels clear of the sampled area.',
        'Delay affects only the row start. Rows clip to equal boxes. Check long text on actual frames.',
        'Inspect warnings and issues. Remove inspectAt and dryRun for the write. Use a fresh requestId.',
        'Use the returned objectId to edit one field. Do not replay a layout to change an existing item.',
        'Use tools group for a label that must move with a shape.',
      ],
    },
  ],
  [
    'return',
    {
      tool: 'edit.batch',
      actions: ['spatial.create'],
      use: 'Open on a detail. Pull back once. Disable entry only at the opening or a deliberate cut.',
      example: {
        type: 'edit.batch',
        dryRun: true,
        operations: [
          {
            type: 'spatial.create',
            ref: 'reveal',
            timeDomain: 'result',
            start: 0,
            end: 4,
            preset: 'return',
            camera: {
              targetX: 0.37,
              targetY: 0.45,
              fov: 38,
              focusDistance: 1,
              focusRange: 0.12,
              blur: 0,
            },
          },
          {
            type: 'object.edit',
            id: '$reveal',
            action: 'update',
            changes: [
              { action: 'set', path: ['enter', 'type'], value: 'none' },
              { action: 'set', path: ['enter', 'duration'], value: 0 },
            ],
          },
        ],
      },
      check:
        'Set the target from a frame. Check 0, 0.8, 2, 3.2 and 4 seconds. Keep the edges covered.',
    },
  ],
  [
    'group',
    {
      tool: 'edit.batch',
      actions: ['shape.create', 'title.create', 'object.edit'],
      use: 'Move a badge and its label together. Duplicate the badge and change only the text.',
      example: {
        type: 'edit.batch',
        dryRun: true,
        operations: [
          {
            type: 'shape.create',
            ref: 'badge',
            timeDomain: 'result',
            start: 1,
            end: 3,
            values: { x: 0.1, y: 0.72, width: 0.3, height: 0.14, fill: '#135466ff', radius: 16 },
            keys: [
              { at: 0, property: 'x', value: 0.1, transition: 'ease-in-out' },
              { at: 0.55, property: 'x', value: 0.155 },
            ],
          },
          {
            type: 'title.create',
            ref: 'name',
            timeDomain: 'result',
            start: 1,
            end: 3,
            text: 'STATUS',
            box: { x: 0.1, y: 0.72, width: 0.3, height: 0.14 },
            fontSize: 0.05,
            parent: { id: '$badge', at: 1 },
          },
          {
            type: 'object.edit',
            id: '$badge',
            action: 'duplicate',
            ref: 'second',
            group: { at: 6, titles: [{ id: '$name', text: 'READY' }] },
          },
        ],
      },
      check: 'Allow 8 seconds. Check both labels at the start, middle and end of their motion.',
    },
  ],
  [
    'narration',
    {
      tool: 'voice.generate',
      use: 'Save first. Get permission for two paid requests to the provider and model in voice.profile.',
      example: {
        type: 'voice.generate',
        draft: { text: 'Open settings.\nChoose a language.', at: 2, subtitles: true },
      },
      supply:
        'Add version, a unique requestId UUID and the exact profile.selection as selection. ' +
        'Use result seconds for at and optional end. Omit subtitles for audio only.',
      check:
        'Read project.inspect. Match ids to voiceover and compare each textId with the corresponding text interval.',
      retry:
        'For retry-attachment, repeat the same request. To move retained takes, put the previous UUID in ' +
        'draft.reuseRequestId. Change only requestId and draft.at or draft.end. ' +
        'For speech-incomplete:ready:remaining, ' +
        'check the failure first. With new approval, set draft.generateRemaining to the missing count. ' +
        'Keep the original text, profile and version. Never repeat uncertain paid work.',
    },
  ],
  [
    'render',
    {
      tool: 'export.start',
      use: 'Request AV1 video in WebM from the browser. Use Advanced mode. Save the project first.',
      example: {
        type: 'export.start',
        format: 'video',
        container: 'webm',
        render: { provider: 'browser', codec: 'av1' },
        verify: true,
        waitMs: 30000,
      },
      supply:
        'Add the saved version. Use a new requestId UUID. In MCP, omit type. ' +
        'For a size target, use render.preset "size" with render.targetBytes. ' +
        'Omit settings.quality for this preset. The browser estimates the size.',
      check:
        'While running, use export.status with the same jobId. Check verification and the file. ' +
        'For a project with sound, check for AV1 video and Opus audio.',
      retry:
        'If the result is uncertain, check the original ID. ' +
        'On unsupported, keep the requested codec, container and provider. Never remove sound or effects. ' +
        'Get approval for changes. Use a new requestId for changed input.',
    },
  ],
  [
    'budget',
    {
      tool: 'project.inspect',
      use: 'Compare a 5.25 s take with 5 s of footage at 1x. Replace the example times and TAKE_ID.',
      inspect: {
        type: 'project.inspect',
        scenes: [{ seconds: 5.25, source: [{ start: 1, end: 6 }] }],
      },
      check:
        'Read rhythm.budget and voiceover.resultSlices. Try more footage first. Preview alternatives separately.',
      alternatives: [
        {
          type: 'edit.batch',
          dryRun: true,
          timeline: [{ kind: 'speed', start: 5, end: 5.75, rate: 0.75, audio: 'speed' }],
          operations: [],
        },
        {
          type: 'edit.batch',
          dryRun: true,
          timeline: [{ kind: 'freeze', at: 5.9, duration: 0.25 }],
          operations: [],
        },
        {
          type: 'edit.batch',
          dryRun: true,
          operations: [
            {
              type: 'object.edit',
              id: 'audio/voiceover/@TAKE_ID',
              action: 'update',
              changes: [{ action: 'set', path: ['tempo'], value: 1.05 }],
            },
          ],
        },
      ],
      speech:
        'Do not change speech speed without approval. Never repeat paid synthesis to adjust timing.',
    },
  ],
  [
    'privacy',
    {
      tool: 'edit.batch',
      actions: ['shape.create', 'object.edit'],
      use: 'Cover sensitive text on a video track. Blur can leave text readable.',
      example: {
        type: 'edit.batch',
        dryRun: true,
        operations: [
          {
            type: 'shape.create',
            timeDomain: 'result',
            start: 1,
            end: 3,
            privacy: { mode: 'cover' },
            values: { x: 0.2, y: 0.38, width: 0.6, height: 0.12 },
          },
        ],
      },
      update: {
        type: 'object.edit',
        id: 'OBJECT_ID',
        action: 'update',
        changes: [
          { action: 'set', path: ['privacy', 'mode'], value: 'blur' },
          { action: 'set', path: ['privacy', 'blurRadius'], value: 18 },
        ],
      },
      check: [
        'Measure the box in fractions of the original video. Use result seconds for the interval.',
        'For multiple video tracks, set graphicTrack to the video track ID from tracks.read.',
        'Set the current version. Check the batch before you apply it.',
        'Read the returned objectId with tracks.read. Use it for OBJECT_ID in a separate batch.',
        'Set values.fill to an opaque color (#RRGGBBff). Use 1–40 pixels for blurRadius. The default is 12.',
        'Check the result frames and the export. The project and its backup retain the original.',
      ],
    },
  ],
]);

// Tasks are entry points into existing commands. Keep examples out of the default catalog.
const patchTools = { 'edit.batch': ['track.patch'] };
function patchExample(settings) {
  const changes = Object.entries(settings).map(([field, value]) => ({
    action: 'set',
    path: field.split('.'),
    value,
  }));
  return { type: 'edit.batch', dryRun: true, operations: [{ type: 'track.patch', changes }] };
}

function interactionExample() {
  const presses = [
    {
      id: 'tap1',
      family: 'mouse',
      label: 'Click',
      button: 0,
      x: 0.65,
      y: 0.35,
      start: 2,
      end: 2.16,
      timeDomain: 'result',
    },
    {
      id: 'save1',
      family: 'keyboard',
      label: 'Ctrl+S',
      keys: ['Ctrl', 'S'],
      button: 0,
      x: 0,
      y: 0,
      start: 3,
      end: 3.28,
      timeDomain: 'result',
    },
  ];
  return patchExample({
    actionsEnabled: true,
    clickAnimations: [
      {
        id: 'tap1',
        effect: 'ripple',
        color: '#ffffffcc',
        radius: 42,
        stroke: 4,
        opacity: 1,
        before: 0,
        after: 0.6,
        offset: 0,
        x: 0,
        y: 0,
        pulses: 1,
        easing: 'ease-out',
      },
    ],
    keyAnimations: [
      {
        id: 'save1',
        enabled: true,
        before: 0,
        after: 1,
        offset: 0,
        style: {
          position: 'bottom-center',
          fontFamily: 'sans-serif',
          fontSize: 32,
          color: '#ffffffff',
          background: '#222222ff',
          opacity: 1,
          cornerRadius: 8,
          margin: 24,
          entrance: 'none',
        },
      },
    ],
    interactionTimeline: { presses, overrides: [] },
    actionAudio: [
      {
        ref: { kind: 'action', id: 'tap1' },
        enabled: true,
        presetId: 'mouse-soft-v1',
        volume: 0.5,
        offset: 0,
      },
    ],
    cursorMotionEnabled: true,
    cursorMotions: [
      {
        id: 'move1',
        timeDomain: 'result',
        start: 1,
        end: 3,
        enabled: true,
        shape: 'pointer',
        size: 32,
        color: '#FFFFFF',
        outline: '#000000',
        shadow: true,
        easing: 'smooth',
        points: [
          { id: 'p0', at: 0, x: 0.2, y: 0.6 },
          { id: 'p1', at: 0.5, x: 0.65, y: 0.35 },
          { id: 'p2', at: 1, x: 0.65, y: 0.35 },
        ],
      },
    ],
  });
}

const topics = new Map([
  [
    'click',
    {
      aliases: ['tap', 'key', 'typing', 'keyboard', 'mouse', 'cursor', 'shortcut', 'clicks'],
      use: 'Show a click, tap, shortcut or cursor path. Add a click sound.',
      tools: { ...patchTools, 'tracks.switch': [] },
      fields: {
        patch: [
          'actionsEnabled',
          'interactionTimeline.presses',
          'interactionTimeline.overrides',
          'clickAnimations',
          'keyAnimations',
          'actionAudio',
          'cursorMotionEnabled',
          'cursorAppearance',
          'cursorMotions.points',
        ],
      },
      steps: [
        'Read tracks captured or tracks.read catalog {kind:"captured"} in 16 s source windows. Page with nextCursor.',
        'Reuse ref.id for visual actions and ref for sound. Never duplicate a press or reveal typing.',
        'Read mouse, keyboard and cursorMotion switches. Respect locks. Review tasks forbid track.patch.',
        'Empty import only. Use fresh IDs. Initialize on missing-field. Keep existing overrides.',
        'For existing lists insert one row per change. Update by @ID or #action:ID for audio. Keep unchanged settings.',
        'Press x,y use original video fractions. Style x,y are offsets. Motion at is a fraction of its interval.',
        'Keep the press and matching style together. For a tap omit cursorMotions and cursorMotionEnabled.',
        'Add version. Use check or dryRun. Resolve issues. Apply without dryRun and read back by ID.',
      ],
      example: interactionExample(),
    },
  ],
  [
    'follow',
    {
      aliases: ['follow cursor', 'tracking', 'auto framing'],
      use: 'Keep a moving pointer in view with a camera.',
      tools: { 'edit.batch': ['focus.create', 'spatial.create', 'track.patch'] },
      fields: {
        patch: [
          'cameraFollowDefaults',
          'zoom.regions.cameraFollow',
          'zoom.regions.followCursor',
          'zoom.regions.cursorComposition',
        ],
        inspect: ['cursorFocusPath'],
        computed: ['zoom.regions.cursorFocus'],
      },
      steps: [
        'Check the path first. A regular zoom can use followCursor and cameraFollow. A 3D shot uses cursorComposition.',
        'Use cameraFollowDefaults for shared settings. The renderer builds cursorFocus. Do not write it.',
        'Without a path, use fixed targets or add a cursor motion with tools click. Check framing in frames.render.',
      ],
    },
  ],
  [
    'filter',
    {
      aliases: ['filters', 'color', 'header', 'window', 'interval'],
      use: 'Correct source color or change the window for one interval.',
      tools: { 'edit.batch': ['track.patch', 'background.style'] },
      fields: {
        patch: [
          'sourceFilters.filters',
          'windowHeader',
          'sourceStyles',
          'sourceStyles.inherit',
          'sourceStyles.enter',
          'sourceStyles.exit',
        ],
      },
      steps: [
        'Use sourceFilters for the picture, background.style for the canvas and windowHeader for chrome.',
        'For one interval use sourceStyles. Do not overlap styles. Omit a local field when its inherit flag is true.',
        'Example for a missing stack on an uncut 1x source. On an existing stack edit its filter by @ID.',
      ],
      example: patchExample({
        sourceStyles: [
          {
            id: 'local',
            start: 2,
            end: 4,
            inherit: { background: true, windowHeader: true },
            visualAnchor: [{ start: 2, end: 4, offset: 0, rate: 1 }],
            sourceFilters: {
              version: 1,
              filters: [
                {
                  kind: 'color',
                  enabled: true,
                  id: 'tone',
                  intensity: 1,
                  parameters: {
                    brightness: 1,
                    contrast: 1,
                    saturation: 1,
                    exposure: 0.25,
                    tint: 0,
                    temperature: 0,
                  },
                },
              ],
            },
          },
        ],
      }),
    },
  ],
  [
    'webcam',
    {
      aliases: ['split screen', 'speaker', 'facecam'],
      use: 'Place an existing camera video beside the screen.',
      tools: patchTools,
      fields: {
        patch: [
          'webcam.placement',
          'webcam.split',
          'webcam.positions',
          'webcam.hiddenRanges',
          'webcam.mirrored',
          'webcam.offsetSeconds',
        ],
      },
      steps: [
        'Read webcam first. If absent, keep the screen alone. media.import cannot add a webcam.',
        'Keep assetId. Set split for the speaker side. Check screenBehavior and splitFraming first.',
      ],
      example: patchExample({ 'webcam.mirrored': true }),
    },
  ],
  [
    'mute',
    {
      aliases: ['volume', 'audio', 'mix', 'sound'],
      use: 'Lower the original sound without muting narration and clicks.',
      tools: patchTools,
      fields: {
        patch: [
          'audio.original.ranges',
          'audio.original.mutes',
          'audio.roleModes',
          'audio.music.gainPoints',
          'actionAudio',
        ],
      },
      steps: [
        'Use source seconds. Insert into existing ranges. Keep take bindings in original.mutes.',
        'Use gainPoints on individual clips. A solo role can silence automatic clicks. Check actionAudio separately.',
      ],
      example: patchExample({
        'audio.original.ranges': [{ id: 'lower', start: 1, end: 3, volume: 0.25 }],
      }),
    },
  ],
  [
    'comment',
    {
      aliases: ['note', 'hint', 'callout', 'annotation'],
      use: 'Leave an editor note or export a viewer hint.',
      tools: {
        'timeline.edit': ['overlay', 'object'],
        'edit.batch': ['title.create', 'captions.style'],
      },
      fields: { special: ['canvasComments', 'annotations'] },
      steps: [
        'Use overlay for canvasComment. Set renderToVideo true for a viewer hint. Use visible for visibility.',
        'Use viewport fractions for a fixed bubble or content for an attached point. Inspect annotations by ID.',
        'Use review for agent tasks. Use title.create for a designed label and captions.style for subtitles.',
      ],
      example: {
        type: 'timeline.edit',
        edit: {
          kind: 'overlay',
          lane: 'canvasComment',
          value: {
            text: 'Check',
            visible: true,
            renderToVideo: false,
            start: 2,
            end: 4,
            attachment: 'viewport',
            position: { x: 0.5, y: 0.6 },
            style: {
              fillPaint: { kind: 'solid', color: '#ffffffff' },
              textColor: '#111827',
              radius: 14,
            },
          },
        },
      },
    },
  ],
  [
    'design',
    {
      aliases: ['background', 'caption', 'subtitle', 'title', 'graphics', 'intro', 'watermark'],
      use: 'Style titles, captions, background motion and intro transitions.',
      tools: {
        'edit.batch': [
          'background.style',
          'watermark.style',
          'title.create',
          'captions.style',
          'text.create',
          'track.patch',
        ],
      },
      fields: {
        patch: [
          'background.motion',
          'canvas',
          'presentation.introTransition',
          'presentation.outroTransition',
        ],
        special: ['watermark', 'text', 'captions.style', 'annotationEffects.textClips'],
      },
      steps: [
        'Check title.create templates and captions.style separately. Use tools group for a reusable badge.',
        'Read captions.style in project.inspect. Set style.margin to 0–0.5 of frame height. Default is 0.05.',
        'For a 10% bottom margin, set style.position to "bottom" and style.margin to 0.1. Omit font to keep it.',
      ],
    },
  ],
  [
    'quality',
    {
      aliases: ['sharpen', 'export', 'detail'],
      use: 'Compare rendered frames and export settings.',
      tools: { 'frames.render': [], 'export.start': [] },
      fields: {},
      steps: [
        'Set settings.frameRate to 0 for the source rate or to 24, 30, or 60 FPS. Omit frameRateMode.',
        'Use the same settings.detailEnhancement on result frames and export. Verify the file and codec on this host.',
        'Save once. Call export.start with waitMs 30000 and verify true for video. Poll only while running.',
        'For Advanced video, see the render example. Set render.codec separately from container and settings.',
        'Omit render for archives, materials and frames. Desktop requires Gallery. See tools render.',
        'For a selected range, set selection.start and selection.end in main result seconds. For a file, use download.',
        'Use format material for a frame, audio, animation, subtitles, chapters, markers or a report.',
        'For presentation-aac, MP4 needs AAC. Keep sound and effects. Use WebM only with permission.',
      ],
    },
  ],
  [
    'timing',
    {
      aliases: ['trim', 'retime', 'timeline', 'clips', 'sequence'],
      use: 'Change cuts and speed in one batch.',
      tools: { 'edit.batch': ['cut', 'speed', 'update', 'delete', 'duplicate'] },
      fields: { special: ['edits', 'clips', 'sequence.tracks.clips'] },
      steps: [
        'Use tracks clips to read clip IDs. ' +
          'With more than one insertion, set clipId on each timeline item and use one clip per batch.',
        'Inspect the current IDs. Use one timeline array. Check result timing before you place titles.',
      ],
    },
  ],
  [
    'speed ramps',
    {
      aliases: ['ramp', 'ramps', 'speed ramp'],
      use: 'Accelerate or slow down a continuous recording. Keep the result duration or the middle speed.',
      tools: { 'timeline.edit': ['speed'], 'edit.batch': ['speed'], 'montage.edit': ['speed'] },
      fields: { special: ['edits', 'clips', 'sequence.tracks.clips', 'sequence.sounds'] },
      steps: [
        'Select Advanced. Read project.inspect and tracks.read path ["clips"]. Use the current version.',
        'Use source seconds in timeline.edit and edit.batch.timeline. Repeat clipId for repeated sources.',
        'For montage.edit, use result seconds before the change. List the primary video track first.',
        'Add a linked camera track to trackIds. Use microphoneSoundIds for linked microphones.',
        'Without ramp, timeline.edit uses presets. With ramp, the middle speed can be 0.0625 to 16.',
        'Use seconds for each edge. Zero gives an instant change. Duration includes holds. Edges exclude holds.',
        'Use smooth or linear. Use rate with mode speed. Omit rate with mode duration.',
        'Ripple moves all later clips. Shift moves collisions. Free needs space. Overwrite trims neighbors.',
        'Use dryRun. Check speed.profiles, moved, removed, linked and lostTransitions.',
        'Get permission before a destructive change. Copy speed.confirmation to confirmSpeed on the same request.',
        'Keep the version. Remove inspectAt and dryRun. Use a new requestId.',
        'Read project.inspect with at to check scene.rate.',
      ],
      examples: [
        {
          kind: 'speed',
          start: 2,
          end: 10,
          audio: 'speed',
          rate: 4,
          ramp: { mode: 'speed', curve: 'smooth', inSeconds: 0.4, outSeconds: 0.8 },
        },
        {
          kind: 'speed',
          range: { start: 2, end: 10 },
          trackIds: ['SCREEN_ID'],
          audio: 'speed',
          spacing: 'ripple',
          ramp: { mode: 'duration', duration: 2, curve: 'smooth', inSeconds: 0.4, outSeconds: 0.8 },
        },
      ],
    },
  ],
  [
    'montage',
    {
      aliases: [
        'multitrack',
        'insert clip',
        'chapters',
        'markers',
        'join',
        'video track',
        'clip placement',
        'clip crop',
      ],
      use: 'Assemble clips on video tracks. Edit scenes, chapters, markers, masks, gains and joins.',
      tools: {
        'montage.source': [],
        'montage.edit': [
          'insert',
          'split',
          'trim',
          'structure',
          'join',
          'clip-framing',
          'framing-default',
          'canvas-layout',
        ],
      },
      fields: { special: ['sequence.tracks', 'sequence.sources', 'sequence.structure'] },
      steps: [
        'Read tracks sequence. Use result seconds for positions and source seconds for trim.',
        'Use montage.source to list local videos and audio. For insert-batch.audio, ' +
          'use the audio mediaId and duration in seconds. Skip audio without a duration.',
        'For a new video, use media.import with target clip and --media.',
        'Use composition to change a scene background. Preserve the existing background in appearance and style.',
        'Supply mediaId to montage.source. Copy source.id and source.duration into expected for insert.',
        'Use framing-default before insertion. Read sequence.tracks.clips.framing before clip-framing.',
        'Trim in place with crop. Set basis to crop to fit that area. Check scene.videos with project.inspect.',
        'Use tools montage.edit ACTION for the input. Read the new IDs after each write.',
        'For an existing track set newTrack and mute to false. Omit camera. Use clip-audio for one clip.',
        'Use structure.value for the complete list of scenes and markers. Preserve existing entries.',
        'Use structure.operation for a move, copy or removal. Save before audio previews or export.',
      ],
    },
  ],
]);

function availableTopics(tools, actions) {
  const available = new Set(tools.map((tool) => tool.name));
  if (!available.has('tracks.read')) return [];
  return Array.from(topics).filter(([, topic]) =>
    Object.entries(topic.tools).every(
      ([name, keys]) =>
        available.has(name) &&
        keys.every((key) => actions.some((a) => a.tool === name && a.action === key))
    )
  );
}

function taskGuide(entries, query) {
  const word = query.trim().toLowerCase();
  for (const [name, { aliases, ...detail }] of entries) {
    const paths = Object.values(detail.fields).flat();
    if (
      name === word ||
      aliases.includes(word) ||
      paths.some((path) => path.toLowerCase() === word || path.split('.')[0].toLowerCase() === word)
    )
      return structuredClone({ topic: name, ...detail });
  }
}

// Derive the action list from the same discriminated schemas exported by MCP.
function actionsOf(tools) {
  return tools.flatMap((tool) => {
    const fields = tool.inputSchema.properties ?? {};
    const groups = [
      ['operations', fields.operations?.items],
      ['timeline', fields.timeline?.items],
      ['edit', fields.edit],
    ];
    return groups.flatMap(([field, union]) =>
      (union?.oneOf ?? []).flatMap((schema) => {
        const tag = schema.properties.type ?? schema.properties.kind;
        const keys = tag.enum ?? [tag.const];
        return keys.map((key) => {
          const recipe = Array.from(recipes).find(
            ([, value]) => value.tool === tool.name && value.actions?.includes(key)
          );
          return {
            ...(key === 'track.patch' ? { topic: 'click' } : {}),
            ...(recipe ? { recipe: recipe[0] } : {}),
            tool: tool.name,
            field,
            action: key,
            dryRun: Boolean(fields.dryRun) && !['animation', 'lottie'].includes(key),
            schema,
          };
        });
      })
    );
  });
}

// The package builder publishes canonical ReviewSpeedRate presets as separate command metadata.
export function describeRates(tools, model) {
  const values = model?.commands?.speed?.rates;
  if (
    !Array.isArray(values) ||
    !values.length ||
    !values.every((value) => typeof value === 'number' && Number.isFinite(value) && value > 0) ||
    new Set(values).size !== values.length
  ) {
    throw new Error('missing-speed-rates');
  }
  for (const entry of actionsOf(tools)) {
    if (entry.action === 'speed' && entry.tool !== 'montage.edit') {
      entry.schema.allOf = [
        ...(entry.schema.allOf ?? []),
        {
          if: { not: { required: ['ramp'] } },
          then: { properties: { rate: { enum: [...values] } } },
        },
      ];
      entry.schema.properties.rate.examples = [...values];
    }
  }
  return tools;
}

export function previewRequest(raw) {
  if (
    ![
      'timeline.edit',
      'edit.batch',
      'montage.edit',
      'audio.peaks',
      'graphics.transform',
      'templates.apply',
    ].includes(raw?.type)
  )
    throw new Error('check-requires-previewable-command');
  const definition = editorTools.find((tool) => tool.name === raw.type);
  const preview = { ...raw, requestId: randomUUID(), dryRun: true };
  const parsed = definition.request.safeParse(preview);
  if (!parsed.success) {
    const errors = parsed.error.issues.slice(0, 32).map((issue) => {
      const path = issue.path
        .filter((part) => typeof part === 'number' || /^[a-zA-Z]{1,48}$/.test(part))
        .join('.');
      const expected =
        issue.minimum !== undefined
          ? 'min ' + issue.minimum
          : issue.maximum !== undefined
            ? 'max ' + issue.maximum
            : (issue.expected ?? issue.values?.join('|') ?? '');
      return [path || raw.type, issue.code, expected].filter(Boolean).join(' ');
    });
    throw new Error('invalid-request ' + errors.join(', ') + '; see tools ' + raw.type);
  }
  // Preserve the validated input positions until the server can report operation issues.
  return preview.recipe ? preview : parsed.data;
}

// Keep required fields, discriminators and bounds for quick lookup.
export function compactHelp(value) {
  return JSON.stringify(value, (key, v) =>
    ['$schema', 'additionalProperties', 'outputSchema', 'description', 'pattern'].includes(key)
      ? undefined
      : v
  );
}

function addLocalSizeExamples(tools, { inspect, local }) {
  const supported = [inspect.type, local.mp4.type].every((name) => {
    const fields = tools.find((tool) => tool.name === name)?.inputSchema?.properties;
    return fields?.container && fields.render;
  });
  if (!supported) return;

  const render = { ...local.mp4.render, preset: 'size', targetBytes: 8874171 };
  local.sizeInspect = { ...inspect, container: local.mp4.container, render };
  local.size = { ...local.mp4, destination: 'download', render: { ...render } };
  local.use +=
    '\nFor an MP4 size target, set render.targetBytes in local.sizeInspect. Run that check first. ' +
    'For local.size, use the same version, container and render. Add a new requestId UUID.';
  local.source +=
    '\nFor local.size, use one full 1920x1080 AVC SDR MP4 without rotation. ' +
    'Use a constant rate of 30 FPS and a duration of up to 30 seconds. ' +
    'A full track covers the background. Canvas padding cannot expose it. ' +
    'For a visible border, use a single static window in the track position. ' +
    'Check montage.edit position and get permission before you change the project.';
  local.check +=
    '\nSet a target of up to 16 MiB in whole bytes for the entire file. ' +
    'Check the actual size. It can differ from the target.';
}

export function actionHelp(tools, name, action) {
  const recipe = recipes.get(name);
  if (!action && recipe && tools.some((tool) => tool.name === recipe.tool)) {
    const help = structuredClone(recipe);
    if (name === 'render' && tools.some((tool) => tool.name === 'export.capabilities')) {
      help.inspect = { type: 'export.capabilities', version: 'VERSION' };
      help.local = {
        use:
          'Use the local server only with permission in a managed editor. ' +
          'Check export.capabilities for the saved version. ' +
          'The check sends no video and grants no permission. ' +
          'Continue only if server is available with the requested container and both codecs. ' +
          'For balanced export, use inspect first. ' +
          'Select local.example for WebM or local.mp4 for MP4.',
        source:
          'For balanced export, use one full 12-second AVC/AAC MP4 at 160x90 and 10 FPS. ' +
          'Use one opaque solid background. Keep the intro and outro effects off.\n' +
          'For MP4 output, use mono AAC-LC at 48 kHz. Keep the original audio. ' +
          'Omit other effects and selection. Keep the default download destination.',
        example: {
          ...help.example,
          render: { provider: 'server', codec: 'vp9', preset: 'balanced' },
        },
        mp4: {
          ...help.example,
          container: 'mp4',
          render: { provider: 'server', codec: 'avc', preset: 'balanced' },
        },
        rate:
          'For the source rate, omit settings or set settings.frameRate to 0. ' +
          'MP4 requires the source rate. For WebM, you can also set settings.frameRate to 30. ' +
          'Omit other settings.',
        check:
          'The input and recipe together must fit in 16 MiB. The output limit is 16 MiB. ' +
          'Check WebM for VP9 and Opus. Check MP4 for AVC and the original AAC audio. ' +
          'If you lose the reply, check export.status with the original ID.',
      };
      addLocalSizeExamples(tools, help);
      help.use +=
        ' Check the saved version for the requested video and audio codecs. Use the same version for export.';
    }
    return help;
  }
  const actions = actionsOf(tools);
  const entries = availableTopics(tools, actions);
  if (!action && name !== 'index') {
    const [toolName, step, ...rest] = name.trim().split(/\s+/);
    const tool = tools.find((entry) => entry.name === toolName);
    if (tool && !rest.length) {
      if (!step) return structuredClone(tool);
      const detail = actions.find((entry) => entry.tool === toolName && entry.action === step);
      if (!detail) throw Error('unknown-action');
      return detail;
    }
    const matches = actions.filter((item) => item.action === name);
    if (!matches.length) {
      const guide = taskGuide(entries, name);
      if (guide) return guide;
      throw new Error('unknown-tool');
    }
    return matches.length === 1 ? matches[0] : matches;
  }
  if (name === 'index')
    return tools.map((tool) => {
      const names = Array.from(recipes)
        .filter(([, recipe]) => recipe.tool === tool.name)
        .map(([name]) => name);
      return {
        name: tool.name,
        ...(tool.name === 'tracks.read' && entries.length
          ? {
              topics: Object.fromEntries(entries.map(([name, topic]) => [name, topic.use])),
            }
          : {}),
        ...(names.length ? { recipes: names } : {}),
        ...(tool.name === 'voice.generate' ? { paid: true } : {}),
        actions: actions.filter((entry) => entry.tool === tool.name).map((entry) => entry.action),
      };
    });
  const detail = actions.find((item) => item.tool === name && item.action === action);
  if (!detail) throw new Error('unknown-action');
  return detail;
}

export async function bindLottieFile(request, file) {
  if (!file) return request;
  if (
    request?.type !== 'timeline.edit' ||
    request.edit?.kind !== 'lottie' ||
    Object.hasOwn(request.edit, 'json') ||
    !file.toLowerCase().endsWith('.json')
  )
    throw new Error('expected-lottie-edit');
  const chunks = [];
  let size = 0;
  for await (const chunk of createReadStream(file)) {
    size += chunk.length;
    if (size > 524288) throw new Error('lottie-too-large');
    chunks.push(chunk);
  }
  const json = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
  const result = { ...request, edit: { ...request.edit, json } };
  if (Buffer.byteLength(JSON.stringify(result)) > 2 ** 20) throw new Error('lottie-too-large');
  return result;
}

export async function readRequest(arg, file, stdin = process.stdin) {
  if (arg !== undefined && file) throw new Error('conflicting-input');
  if (arg === undefined && !file && stdin.isTTY) throw new Error('expected-json');
  let raw = arg;
  if (raw === undefined) {
    const chunks = [];
    let size = 0;
    for await (const chunk of file ? createReadStream(file) : stdin) {
      size += chunk.length;
      if (size > 2 ** 20) throw new Error('too-large');
      chunks.push(chunk);
    }
    raw = Buffer.concat(chunks).toString('utf8');
  }
  try {
    return JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('invalid-json: use UTF-8 stdin or --file REQUEST.json');
  }
}

// Validate the whole plan before its first write. Only server receipts can advance the version.
export async function runSequence(send, plan) {
  if (
    !Array.isArray(plan?.steps) ||
    !plan.steps.length ||
    plan.steps.length > 512 ||
    Object.keys(plan).some((k) => !['version', 'steps'].includes(k))
  )
    throw new Error('invalid-plan');
  const requests = plan.steps.map((step, i) => {
    if (
      ![
        'timeline.edit',
        'montage.edit',
        'graphics.transform',
        'templates.apply',
        'audio.peaks',
        'tracks.switch',
        'edit.batch',
        'project.save',
        'audio.import',
        'media.import',
        'voice.generate',
      ].includes(step?.type) ||
      'review' in step ||
      'version' in step ||
      (step.type === 'voice.generate' ? !step.requestId : 'requestId' in step)
    )
      throw new Error('invalid-step:' + i);
    try {
      const command = {
        ...step,
        version: plan.version,
        requestId: step.requestId ?? randomUUID(),
      };
      const parsed = parseEditingRequest(command);
      return command.recipe ? command : parsed;
    } catch (error) {
      const hint = error.message.endsWith('font-size-fraction')
        ? ' Use fontSize as a fraction of canvas height, e.g. 0.05.'
        : '';
      throw new Error('step:' + i + ':' + error.message + hint + ' No steps applied.', {
        cause: error,
      });
    }
  });
  let version = plan.version;
  const results = [];
  for (const request of requests) {
    try {
      const result = await send({ ...request, version });
      if (result.issues?.length)
        throw new Error('preview-failed ' + JSON.stringify(result.issues.slice(0, 8)));
      version = result.version;
      results.push(result);
    } catch (error) {
      throw new Error(
        'step:' +
          results.length +
          ':' +
          error.message +
          '; version=' +
          version +
          '; inspect before continuing',
        { cause: error }
      );
    }
  }
  return { version, results };
}

async function* frameBatches(send, request) {
  try {
    yield await send(request);
  } catch (error) {
    const { times } = request;
    if (error.message !== 'frame-budget' || request.sheet || times.length === 1) throw error;
    const mid = Math.ceil(times.length / 2);
    yield* frameBatches(send, { ...request, times: times.slice(0, mid) });
    yield* frameBatches(send, { ...request, times: times.slice(mid) });
  }
}

export function editorApiAdvice(doctor) {
  if (doctor.server && doctor.editorApiVersion !== editingProtocolVersion)
    return requestErrorMessage('incompatible-editor-api');
}

export function requestErrorMessage(message) {
  if (message === 'incompatible-editor-api' || /^step:\d+:incompatible-editor-api;/.test(message))
    return (
      message +
      ' — Save your work. Restart sniptale-editor serve with the current ' +
      'package and the same profile. Check sniptale-editor doctor or diagnostics.doctor before retrying.'
    );
  if (
    message.endsWith('speed-confirmation-required') ||
    message.endsWith('invalid-speed-confirmation')
  )
    return (
      message +
      ' — Run dryRun again. Check speed.removed and speed.lostTransitions. ' +
      'After approval, copy speed.confirmation to confirmSpeed. ' +
      'Keep the edit and version. Use a new requestId.'
    );
  if (message.endsWith('invalid-speed-ramp') || message.endsWith('invalid-speed-goal'))
    return (
      message +
      ' — Set rate from 0.0625 to 16 or set duration with holds. ' +
      'Use nonnegative edges. Their sum cannot exceed the moving time. See tools ramp.'
    );
  return message === 'unsupported-frame-rate-mode'
    ? message +
        ': omit settings.frameRateMode. Set settings.frameRate to 0 for the source rate or to 24, 30, or 60 FPS.'
    : message;
}

// Keep a single MCP reply within the service response budget even after splitting.
export async function collectFrames(send, request) {
  let result;
  let bytes = 0;
  for await (const response of frameBatches(send, parseEditingRequest(request))) {
    result ??= { ...response, frames: [] };
    if (
      response.version !== request.version ||
      response.fps !== result.fps ||
      response.sourceId !== result.sourceId
    )
      throw Error('stale');
    for (const frame of response.frames) {
      bytes += frame.png.length;
      if (bytes > 64 * 2 ** 20) throw Error('frame-budget');
      result.frames.push(frame);
    }
  }
  return result;
}

export async function saveFrames(
  send,
  arg,
  out,
  { sheet, sample, from, to, source, settings, 'source-id': selectedId } = {}
) {
  let overrides;
  if (settings !== undefined) {
    if (source) throw Error('invalid-request');
    try {
      overrides = JSON.parse(settings);
    } catch {
      throw Error('invalid-frame-settings');
    }
  }
  const { version, duration, resultDuration, frameTimeline } = await send({
    type: 'project.inspect',
  });
  if (sample !== undefined && !source && frameTimeline?.error) throw Error(frameTimeline.error);
  let limit = source ? duration : (frameTimeline?.duration ?? resultDuration);
  if (selectedId !== undefined && sample !== undefined) {
    const sources = await send({ type: 'tracks.read', path: ['sequence', 'sources'] });
    if (sources.version !== version) throw Error('stale');
    limit = sources.value.find((item) => item.id === selectedId)?.duration;
    if (!limit) throw Error('missing-source');
  }
  let sourceId;
  let parts = arg?.split(',');
  if (sample !== undefined) {
    const count = Number(sample);
    const start = Number(from ?? 0);
    const end = Number(to ?? limit);
    if (
      arg !== undefined ||
      !Number.isInteger(count) ||
      count < 1 ||
      count > 512 ||
      !(start >= 0 && end > start && end <= limit)
    )
      throw new Error('expected-sample-count-and-range');
    parts = Array.from({ length: count }, (_, i) =>
      String(start + (end - start) * ((i + 0.5) / count))
    );
  } else if (from !== undefined || to !== undefined) throw new Error('expected-sample-count');
  if (
    !out ||
    !parts?.length ||
    parts.length > 512 ||
    parts.some((v) => !v.trim() || !Number.isFinite(Number(v)) || Number(v) < 0)
  )
    throw new Error('expected-times-and-output');
  await mkdir(out, { recursive: true });
  const folder = await mkdtemp(join(out, 'frames-'));
  const frames = [];
  for (let i = 0; i < parts.length; i += 8) {
    const request = {
      type: 'frames.render',
      version,
      times: parts.slice(i, i + 8).map(Number),
      sheet,
      ...(source ? { timeDomain: 'source' } : {}),
      ...(selectedId !== undefined ? { sourceId: selectedId } : {}),
      ...(settings !== undefined ? { settings: overrides } : {}),
    };
    for await (const response of frameBatches(send, request)) {
      sourceId = response.sourceId;
      for (const { png, ...frame } of response.frames) {
        const file = join(folder, String(frames.length + 1).padStart(3, '0') + '.png');
        await writeFile(file, Buffer.from(png, 'base64'), { flag: 'wx' });
        frames.push({ ...frame, file });
      }
    }
  }
  return { version, frames, sourceId, timeDomain: source ? 'source' : 'result' };
}

// Project inspection calls these regions "focus". Both read commands use the document path.
function fieldPath(path) {
  return path?.replace(/^focus(?=\.|$)/, 'zoom.regions');
}

// Resolve one branch without sending the entire model to an agent.
export function describeFields(model, path = '', compact = false) {
  const types = Array.isArray(model) ? model : model?.types;
  if (!Array.isArray(types) || !types.length) throw new Error('invalid-track-types');
  function variants(ref) {
    const node = types[ref];
    if (node.items !== undefined) return variants(node.items);
    return node.variants?.flatMap(variants) ?? [node];
  }
  let nodes = variants(0);
  for (const key of path ? fieldPath(path).split('.') : []) {
    const refs = new Set(
      nodes.flatMap((node) => {
        if (node.fields && Object.hasOwn(node.fields, key)) return [node.fields[key].ref];
        return node.additional === undefined ? [] : [node.additional];
      })
    );
    if (!refs.size) {
      const names = new Set(nodes.flatMap((node) => Object.keys(node.fields ?? {})));
      throw new Error(
        'unknown-field:' + key + (names.size ? ' available: ' + [...names].join(', ') : ' (leaf)')
      );
    }
    nodes = [...refs].flatMap(variants);
  }
  return nodes.map(({ type, fields, values, additional }) => ({
    type:
      compact && values ? undefined : compact && fields && type.startsWith('{') ? 'object' : type,
    values,
    additional: types[additional]?.type,
    fields:
      fields &&
      Object.fromEntries(
        Object.entries(fields).map(([name, { ref, optional, description }]) => [
          name,
          {
            ...(compact
              ? {
                  type: types[ref].values
                    ? undefined
                    : types[ref].fields
                      ? 'object'
                      : types[ref].items !== undefined
                        ? 'array'
                        : types[ref].type,
                  optional: optional || undefined,
                }
              : {
                  type: types[ref].type,
                  optional,
                  description: description || undefined,
                }),
            values: types[ref].values,
          },
        ])
      ),
  }));
}

export function trackReadRequest(arg, extra) {
  if (!extra.length && /\/[@#]/.test(arg ?? ''))
    return { type: 'tracks.read', catalog: { kind: 'objects', id: arg } };
  if (arg === 'captured') {
    const start = Number(extra[0] ?? 0);
    if (
      extra.length > 1 ||
      (extra.length && !extra[0]?.trim()) ||
      !Number.isFinite(start) ||
      start < 0 ||
      start > 86400
    )
      throw Error('invalid-input');
    return { type: 'tracks.read', catalog: { kind: 'captured', start } };
  }
  if (arg === 'beats') {
    if (extra.length < 1 || extra.length > 2 || !extra[0]) throw Error('invalid-input');
    const start = extra.length === 2 ? Number(extra[1]) : undefined;
    if (
      start !== undefined &&
      (!Number.isFinite(start) || start < 0 || start > 86400 || !extra[1].trim())
    )
      throw Error('invalid-input');
    return {
      type: 'tracks.read',
      catalog: { kind: 'beats', id: extra[0], ...(start === undefined ? {} : { start }) },
    };
  }
  if (arg === 'objects') {
    const [id, seconds] = extra;
    if (extra.length > 2 || (extra.length && !id?.trim())) throw Error('invalid-input');
    const at = seconds === undefined ? undefined : Number(seconds);
    if (at !== undefined && (!seconds.trim() || !Number.isFinite(at) || at < 0))
      throw Error('invalid-input');
    return {
      type: 'tracks.read',
      catalog: { kind: 'objects', ...(id ? { id } : {}), ...(at === undefined ? {} : { at }) },
    };
  }
  if (arg === 'fonts' && (!extra.length || (extra.length === 1 && extra[0] === 'portable')))
    return {
      type: 'tracks.read',
      catalog: { kind: 'fonts', ...(extra.length && { portable: true }) },
    };
  if (arg === 'transitions' && extra.length <= 1)
    return { type: 'tracks.read', catalog: { kind: arg, ...(extra[0] ? { name: extra[0] } : {}) } };
  if (arg === 'animations' && !extra.length) return { type: 'tracks.read', catalog: { kind: arg } };
  if (arg === 'animation' && extra.length === 2)
    return { type: 'tracks.read', catalog: { kind: arg, packId: extra[0], documentId: extra[1] } };
  if (extra.length) throw new Error('invalid-input');
  return {
    type: 'tracks.read',
    path:
      fieldPath(arg)
        ?.split('.')
        .map((k) => (/^\d+$/.test(k) ? Number(k) : k)) ?? [],
  };
}

// Publish only complete files. A concurrent writer keeps its destination.
async function publishOutput(out, write, signal) {
  const folder = await mkdtemp(join(dirname(out), '.sniptale-output-'));
  const temp = join(folder, 'media');
  try {
    await write(temp);
    signal?.throwIfAborted();
    await link(temp, out);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** Copy a completed profile export, or retrieve a bounded preview from its resource owner. */
export async function saveOutput(send, job, out, directory) {
  if (job.state === 'running') return job;
  if (job.preview) return savePreview(send, job, out);
  if (job.mediaId) throw Error('gallery-has-no-output-path');
  if (job.state !== 'ready')
    throw Error(job.error ?? (job.state === 'cancelled' ? 'cancelled' : 'export-failed'));
  const file = job.file;
  if (
    typeof file !== 'string' ||
    join(directory, basename(file)) !== file ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(?:webm|mp4|zip|wav|png|gif|webp|vtt|srt|csv|txt|md)$/.test(
      basename(file)
    )
  )
    throw Error('invalid-export');
  await publishOutput(out, async (temp) => {
    await withEditorInput(file, 'invalid-export', async (input, opened) => {
      if (opened.nlink !== 1n) throw Error('invalid-export');
      await pipeline(
        input.createReadStream({ autoClose: false }),
        createWriteStream(temp, { flags: 'wx', mode: 0o600 })
      );
      if ((await lstat(temp, { bigint: true })).size !== opened.size) throw Error('invalid-export');
    });
  });
  return { ...job, file: out };
}

/** Only the local CLI chooses a path. Never expose a filesystem sink to MCP. */
export async function savePreview(send, job, out, signal) {
  if (job.state !== 'ready' || !job.preview)
    throw Error(
      job.error ??
        (job.state === 'running'
          ? 'preview-running: ' + job.jobId
          : job.state === 'cancelled'
            ? 'cancelled'
            : 'missing-preview')
    );
  signal?.throwIfAborted();
  const { blob, mimeType } = await send.preview(job.preview.uri);
  signal?.throwIfAborted();
  const data = Buffer.from(blob, 'base64');
  if (data.length !== job.preview.bytes || mimeType !== job.preview.mimeType)
    throw Error('invalid-preview');
  await publishOutput(
    out,
    (temp) => writeFile(temp, data, { flag: 'wx', mode: 0o600, signal }),
    signal
  );
  return { ...job, file: out };
}

export async function previewFile(send, mode, out, options, signal) {
  if (
    !out ||
    !['audio', 'video', 'sheet'].includes(mode) ||
    !options.from?.trim() ||
    !options.to?.trim()
  )
    throw Error('expected-preview-mode-from-to-out');
  const start = Number(options.from),
    end = Number(options.to);
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    end <= start ||
    end - start > 10
  )
    throw Error('invalid-range: select up to 10 seconds');
  if (options.source && mode !== 'audio') throw Error('source-requires-audio');
  const version = options.version ?? (await send({ type: 'project.inspect' })).version;
  const request = parseEditingRequest({
    type: 'preview.range',
    version,
    requestId: randomUUID(),
    mode,
    start,
    end,
    levels: mode !== 'sheet',
    timeDomain: options.source ? 'source' : 'result',
    ...(options['source-id'] !== undefined ? { sourceId: options['source-id'] } : {}),
    waitMs: 30000,
  });
  const job = await send(request, signal);
  if (job.state === 'running') {
    await send({ type: 'export.cancel', jobId: job.jobId });
    throw Error('preview-timeout: select a shorter interval or use asynchronous preview.range');
  }
  return savePreview(send, job, out, signal);
}
