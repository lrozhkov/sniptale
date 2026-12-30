import {
  parseAudioProcessingPreset,
  type AudioEffectInstance,
  type AudioProcessing,
  type AudioProcessingPreset,
} from '@sniptale/runtime-contracts/audio-effects';
import { materializeAudioProcessingPreset } from '../../audio/effects/presets';
import type {
  QuickEditAdvancedContent,
  QuickEditAudioClip,
  QuickEditAudioState,
  QuickEditOriginalAudio,
  ReviewAudioRole,
} from '../advanced/types';
import { sameReviewValue } from '../history-equality';
import type { ReviewSelection } from '../types';
import type { TemplateAdapter, TemplateFields, TemplateSnapshot, TemplateTarget } from './contract';

const audioStateFields = {
  speechEnhancement: 'speech',
  originalSpeech: 'speech',
  normalization: 'mix',
  peakReduction: 'mix',
  laneVolumes: 'mix',
  roleModes: 'mix',
  voiceoverSegments: 'placement',
  roleProcessing: 'roleProcessing',
  original: 'original',
  voiceover: 'voiceover',
  music: 'music',
} satisfies TemplateFields<
  QuickEditAudioState,
  'mix' | 'speech' | 'placement' | 'roleProcessing' | 'original' | 'music' | 'voiceover'
>;

const audioFields = {
  audioProcessing: 'audioProcessing',
  volume: 'mix',
  muted: 'mix',
} as const;
const originalFields = {
  ...audioFields,
  ranges: 'envelope',
  mutes: 'bindings',
} satisfies TemplateFields<
  QuickEditOriginalAudio,
  'audioProcessing' | 'mix' | 'envelope' | 'bindings'
>;
const clipFields = {
  ...audioFields,
  id: 'identity',
  assetId: 'media',
  role: 'mix',
  binding: 'placement',
  timeDomain: 'placement',
  sourceAnchor: 'placement',
  freezePlacement: 'placement',
  dormant: 'placement',
  timelineStart: 'placement',
  sourceOffset: 'placement',
  duration: 'placement',
  tempo: 'placement',
  playbackRate: 'projection',
  fadePhase: 'projection',
  gainPoints: 'mix',
  fadeIn: 'mix',
  fadeOut: 'mix',
  textSnapshot: 'content',
  transcript: 'content',
  beatMarkers: 'content',
} satisfies TemplateFields<
  QuickEditAudioClip,
  'audioProcessing' | 'identity' | 'media' | 'mix' | 'placement' | 'projection' | 'content'
>;

const stages = {
  bypassed: 'bypass',
  denoise: 'denoise',
  pitch: 'pitch',
  effects: 'effects',
} as const;
const processingFields = {
  version: 'format',
  ...stages,
} satisfies TemplateFields<AudioProcessing, 'format' | (typeof stages)[keyof typeof stages]>;
const effectFields = {
  id: 'id',
  processor: 'implementation',
  kind: 'settings',
  wet: 'settings',
  enabled: 'settings',
  parameters: 'settings',
} satisfies TemplateFields<AudioEffectInstance, 'id' | 'implementation' | 'settings'>;

type PortableProcessing = AudioProcessingPreset['processing'];
type AudioSelection = Extract<ReviewSelection, { kind: 'audio' | 'none' }>;

function portableProcessing(value?: AudioProcessing): PortableProcessing {
  if (!value) return { version: 1, bypassed: false, effects: [] };
  return {
    version: 1,
    bypassed: value.bypassed,
    ...(value.denoise ? { denoise: value.denoise } : {}),
    ...(value.pitch ? { pitch: value.pitch } : {}),
    effects: value.effects.map(({ [effectFields.id]: _id, ...settings }) => settings),
  };
}

function snapshot(processing: PortableProcessing): TemplateSnapshot {
  return {
    version: 1,
    tool: 'audio',
    groups: structuredClone({
      [processingFields.bypassed]: processing.bypassed,
      [processingFields.effects]: processing.effects,
      [processingFields.pitch]: processing.pitch ?? null,
      [processingFields.denoise]: processing.denoise ?? null,
    }),
  };
}

/** The legacy profile library and bundled presets keep their original, complete DSP format. */
export function audioSnapshot(preset: AudioProcessingPreset): TemplateSnapshot {
  return snapshot(preset.processing);
}

const groupNames: readonly string[] = Object.values(stages);

function readPreset(
  input: TemplateSnapshot,
  name: string,
  previous: PortableProcessing
): AudioProcessingPreset | null {
  const { groups } = input;
  const keys = Object.keys(groups);
  if (
    input.tool !== 'audio' ||
    input.version !== 1 ||
    !keys.length ||
    keys.some((key) => !groupNames.includes(key) || groups[key] === undefined)
  )
    return null;
  const pitch = Object.hasOwn(groups, 'pitch') ? groups['pitch'] : previous.pitch;
  const denoise = Object.hasOwn(groups, 'denoise') ? groups['denoise'] : previous.denoise;
  return parseAudioProcessingPreset({
    format: 'sniptale-audio-preset',
    version: 1,
    name,
    processing: {
      version: 1,
      bypassed: Object.hasOwn(groups, 'bypass') ? groups['bypass'] : previous.bypassed,
      effects: Object.hasOwn(groups, 'effects') ? groups['effects'] : previous.effects,
      ...(pitch == null ? {} : { pitch }),
      ...(denoise == null ? {} : { denoise }),
    },
  });
}

/** A sparse selection must never become a complete legacy preset with invented defaults. */
export function asAudioPreset(input: TemplateSnapshot, name: string): AudioProcessingPreset | null {
  return groupNames.every((key) => Object.hasOwn(input.groups, key))
    ? readPreset(input, name, portableProcessing())
    : null;
}

function updateProcessing(current: AudioProcessing | undefined, input: TemplateSnapshot) {
  const previous = portableProcessing(current);
  const preset = readPreset(input, 'DSP', previous);
  if (!preset) return null;
  if (sameReviewValue(preset.processing, previous)) return current;
  const processing = materializeAudioProcessingPreset(preset);
  if (!processing) return null;
  // A pitch, noise or bypass edit must not recreate an untouched effect chain.
  if (current && sameReviewValue(previous.effects, preset.processing.effects))
    processing.effects = current.effects;
  return processing;
}

/** A selected mix role is independent of every clip and the original source master. */
export function audioRoleTarget(
  content: QuickEditAdvancedContent,
  role: ReviewAudioRole
): TemplateTarget {
  return {
    selection: { kind: 'none' },
    tool: 'audio',
    lane: 'role:' + role,
    snapshot: snapshot(portableProcessing(content.audio[audioStateFields.roleProcessing]?.[role])),
    apply(next, input) {
      const current = next.audio.roleProcessing?.[role];
      const processing = updateProcessing(current, input);
      if (processing === current) return next;
      if (!processing) return null;
      const roleProcessing = { ...next.audio.roleProcessing, [role]: processing };
      return { ...next, audio: { ...next.audio, roleProcessing } };
    },
  };
}

function applyProcessing(
  content: QuickEditAdvancedContent,
  selection: AudioSelection,
  input: TemplateSnapshot
): QuickEditAdvancedContent | null {
  const { audio } = content;
  const source =
    selection.kind === 'none'
      ? audio.original
      : audio[selection.lane].find((item) => item.id === selection.id);
  if (!source) return null;
  const processing = updateProcessing(source.audioProcessing, input);
  if (processing === source.audioProcessing) return content;
  if (!processing) return null;
  if (selection.kind === 'none')
    return {
      ...content,
      audio: { ...audio, original: { ...audio.original, audioProcessing: processing } },
    };
  const clips = audio[selection.lane].map((item) =>
    item === source ? { ...item, audioProcessing: processing } : item
  );
  return { ...content, audio: { ...audio, [selection.lane]: clips } };
}

function target(selection: AudioSelection, processing?: AudioProcessing): TemplateTarget {
  return {
    tool: 'audio',
    selection,
    lane: selection.kind === 'none' ? 'originalAudio' : selection.lane,
    snapshot: snapshot(portableProcessing(processing)),
    apply: (content, input) => applyProcessing(content, selection, input),
  };
}

/** Clip DSP travels independently of the mix, speech corrections and media clocks. */
export const audioAdapter: TemplateAdapter = {
  tools: ['audio'],
  targets({ audio }) {
    const clips = ([audioStateFields.voiceover, audioStateFields.music] as const).flatMap((lane) =>
      audio[lane].map((clip) =>
        target({ kind: 'audio', id: clip.id, lane }, clip[clipFields.audioProcessing])
      )
    );
    return [
      ...clips,
      target({ kind: 'none' }, audio[audioStateFields.original][originalFields.audioProcessing]),
    ];
  },
  parse(input) {
    const preset = readPreset(input, 'DSP', portableProcessing());
    if (!preset) return null;
    const complete = audioSnapshot(preset);
    const groups = Object.fromEntries(
      Object.keys(input.groups).map((key) => [key, complete.groups[key]])
    );
    return { version: 1, tool: 'audio', groups };
  },
};
