import type { EditingRequest } from '@sniptale/runtime-contracts/video/editing';
import { createBrowserToolTemplateStorage } from '../../composition/persistence/annotation-text-templates/tool-storage';
import { collectReviewAssetReferences } from '../../composition/persistence/review-workspaces/asset-refs';
import {
  commitTemplate,
  type TemplateCommands,
} from '../../composition/video-review/tool-template-commit';
import {
  resolveTemplateSelection,
  type TemplateSelection,
} from '../../composition/video-review/tool-template-selection';
import { uniqueTemplateStyleIds } from '../../composition/video-review/tool-template-sequence';
import { listBuiltInAudioPresets } from '../../features/video/audio/effects/presets';
import {
  reviewMusicRoles,
  type QuickEditUiState,
} from '../../features/video/review/advanced/types';
import {
  REVIEW_TEXT_TEMPLATE_IDS,
  reviewBuiltinTextTemplates,
} from '../../features/video/review/annotation-effects/text-templates';
import { sameReviewValue } from '../../features/video/review/history-equality';
import { asAudioPreset, audioSnapshot } from '../../features/video/review/templates/audio';
import type {
  TemplateSnapshot,
  TemplateTarget,
  TemplateTool,
} from '../../features/video/review/templates/contract';
import { planTemplate } from '../../features/video/review/templates/plan';
import {
  parseTemplateSnapshot,
  templateGroups,
  templateTargets,
} from '../../features/video/review/templates/registry';
import { asTextTemplate, textSnapshot } from '../../features/video/review/templates/text';
import type { ReviewOperation } from '../../features/video/review/types';

type Session = Pick<TemplateCommands['session'], 'getSnapshot'>;
type State = ReturnType<Session['getSnapshot']>;
type Read = Extract<EditingRequest, { type: 'templates.read' }>;
type Apply = Extract<EditingRequest, { type: 'templates.apply' }>;
type Option = { id: string; revision: string; snapshot: TemplateSnapshot; builtin: boolean };
type Destination = { selection: TemplateSelection; target: TemplateTarget; locked: boolean };

async function catalog(tool: TemplateTool) {
  const storage = createBrowserToolTemplateStorage(tool, {
    parseTemplateSnapshot,
    asTextTemplate,
    textSnapshot,
    asAudioPreset,
    audioSnapshot,
  });
  const saved = await storage.load().catch(() => null);
  const options: Option[] = [];
  if (tool === 'text') {
    for (const id of REVIEW_TEXT_TEMPLATE_IDS) {
      const snapshot = textSnapshot(reviewBuiltinTextTemplates[id]);
      options.push({ id, snapshot, revision: 'builtin', builtin: true });
    }
  } else if (tool === 'audio') {
    for (const { id, preset } of listBuiltInAudioPresets()) {
      const key = 'builtin:' + id;
      if (saved?.disabledAudioIds.includes(key)) continue;
      options.push({
        id: key,
        snapshot: audioSnapshot(preset),
        revision: 'builtin',
        builtin: true,
      });
    }
  }
  for (const { id, revision, snapshot } of saved?.records ?? [])
    options.push({ id, revision, snapshot, builtin: false });
  return { profile: saved?.status ?? 'unavailable', options };
}

function locked({ tool, lane, locked }: TemplateTarget, ui: QuickEditUiState) {
  if (locked) return true;
  const locks = ui.lockedTracks;
  if (!locks) return false;
  switch (tool) {
    case 'text':
    case 'shape':
    case 'graphic':
      return lane !== 'canvas' && !!locks.annotationEffects;
    case 'zoom':
    case 'spatial':
      return !!locks.zoom;
    case 'captions':
      return !!locks.text;
    case 'cursor':
      return !!locks.cursorMotion;
    case 'webcam':
      return !!locks.webcam;
    case 'background':
    case 'watermark':
      return !!locks.source;
    case 'source-style':
      return !!(locks.source || locks.style);
    case 'audio':
      if (lane === 'voiceover' || lane === 'role:voiceover') return !!locks.voiceover;
      if (lane === 'music' || lane.startsWith('role:')) return !!locks.music;
      return !!(locks.originalAudio || (lane.startsWith('track:') && locks.source));
  }
}

// One inspector selection exposes all compatible peers. Resolve each distinct owner separately.
function destinations(state: State, tool: TemplateTool) {
  const {
    document,
    snapshot: { workspace },
  } = state;
  const { sequence, advancedContent } = document;
  const targets = new Map<string, Destination>();
  const active = { kind: 'none' } as const;
  function collect(input: TemplateSelection) {
    const resolved = resolveTemplateSelection(input, document, workspace.effectSnapshots);
    for (const { key, target } of [...resolved.selected, ...resolved.others]) {
      if (target?.tool !== tool) continue;
      const selection = { ...input, active: target.selection };
      if (input.clips && target.selection.kind === 'source-style')
        selection.clips = [target.selection.id];
      const owner = resolved.projection?.owner;
      targets.set(owner ? owner + ':' + key : key, {
        target,
        selection,
        locked: locked(target, workspace.advanced.ui),
      });
    }
  }
  if (tool === 'source-style' && sequence) {
    for (const track of sequence.tracks) collect({ active, trackTool: tool, styleTrack: track.id });
    const clip = sequence.tracks.flatMap((track) => track.clips).find((item) => !item.cut);
    if (clip) collect({ active, clips: [clip.id] });
    const range = uniqueTemplateStyleIds(sequence).values().next().value;
    if (range) collect({ active: { kind: 'source-style', id: range } });
    return targets;
  }
  const items = templateTargets([tool], advancedContent, workspace.effectSnapshots);
  const first = items.find((item) => 'id' in item.selection);
  if (first) collect({ active: first.selection });
  if (tool === 'audio') {
    for (const audioRole of [...reviewMusicRoles, 'voiceover'] as const)
      collect({ active, trackTool: tool, audioRole });
    if (sequence) {
      for (const track of sequence.tracks)
        collect({ active, trackTool: tool, audioTrack: track.id });
      return targets;
    }
  }
  if (items.some((item) => item.selection.kind === 'none' || item.selection.kind === 'webcam'))
    collect({ active, trackTool: tool });
  return targets;
}

function admitted(session: Session, available: () => boolean) {
  if (!available()) throw Error('stale');
  const state = session.getSnapshot();
  const ui = state.snapshot.workspace.advanced.ui;
  if (ui.mode !== 'advanced' || ui.modeSelectionPending) throw Error('advanced-required');
  return state;
}

/** Project only selectable keys and group names. Names and values remain local to the inspector. */
export async function readAgentTemplates(
  session: Session,
  request: Read,
  available: () => boolean
) {
  admitted(session, available);
  const { profile, options } = await catalog(request.tool);
  const targets = destinations(admitted(session, available), request.tool);
  return {
    profile,
    templates: options.map(({ id, revision, builtin, snapshot }) => ({
      id,
      revision,
      builtin,
      groups: Object.keys(snapshot.groups),
    })),
    targets: Array.from(targets, ([key, { target, locked }]) => ({
      key,
      lane: target.lane,
      ...('id' in target.selection ? { id: target.selection.id } : {}),
      groups: Object.keys(target.snapshot.groups),
      optional: (target.optional ?? []).filter((group) =>
        Object.hasOwn(target.snapshot.groups, group)
      ),
      locked,
    })),
  };
}

async function selectedOption(
  tool: TemplateTool,
  source: Extract<Apply['source'], { templateId: string }>
) {
  const { options } = await catalog(tool);
  const option = options.find((item) => item.id === source.templateId);
  if (!option) throw Error('template-unavailable');
  if (source.revision !== option.revision) throw Error('stale');
  return option.snapshot;
}

/** Prepare one inspector edit and publish it through the agent's admitted history writer. */
export async function applyAgentTemplate(
  session: Session,
  request: Apply,
  available: () => boolean,
  apply: (operation: ReviewOperation, dryRun?: boolean) => Promise<unknown>
) {
  const { tool, source, groups } = request;
  const state = admitted(session, available);
  const {
    document,
    snapshot: { workspace },
  } = state;
  const ui = workspace.advanced.ui;
  const targets = destinations(state, tool);
  const recipient = targets.get(request.target);
  if (!recipient) throw Error('missing-target');
  if (recipient.locked) throw Error('track-locked');
  const original =
    'target' in source
      ? targets.get(source.target)?.target.snapshot
      : await selectedOption(tool, source);
  admitted(session, available);
  if (!original) throw Error('missing-target');
  if (groups.some((key) => !Object.hasOwn(original.groups, key))) throw Error('template-group');
  const snapshot = templateGroups(original, groups);
  if (!snapshot) throw Error('template-group');
  const { selection } = recipient;
  const resolved = resolveTemplateSelection(selection, document, workspace.effectSnapshots);
  const excluded = new Set<string>();
  const forecast = planTemplate(resolved.content, ui, resolved.selected, snapshot, excluded);
  if (forecast.rows[0]?.outcome === 'locked') throw Error('track-locked');
  if (forecast.rows[0]?.outcome === 'same') return { changed: false, applied: false };
  if (forecast.changes !== 1) throw Error('template-incompatible');

  // The agent has no buffered inspector gesture. Capture the operation before applying the CLI
  // version, asset and dry-run checks, so the inspector cannot publish it independently.
  let operation: ReviewOperation | undefined;
  const result = await commitTemplate(
    {
      session: {
        getSnapshot: () => session.getSnapshot(),
        commit: async (change) => {
          operation = change;
        },
      },
      canStart: available,
      run: (action) => action(),
      flush: async () => undefined,
    },
    { basis: document, ui, selection, snapshot, excluded, others: false, forecast },
    available
  );
  admitted(session, available);
  if (result === 'font') throw Error('font-unavailable');
  if (result === 'stale') throw Error('stale');
  if (result !== 'changed' || !operation) throw Error('template-incompatible');
  if ('templateId' in source) {
    const latest = await selectedOption(tool, source);
    admitted(session, available);
    if (!sameReviewValue(latest, original)) throw Error('stale');
  }
  const advanced = { ...document.advancedContent, ui };
  const retained = collectReviewAssetReferences({ advanced, baseline: document, history: [] });
  for (const id of collectReviewAssetReferences({ advanced, history: [operation] }))
    if (!retained.has(id)) throw Error('asset-required');
  await apply(operation, request.dryRun);
  return { changed: true, applied: !request.dryRun };
}
