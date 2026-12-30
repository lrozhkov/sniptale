import {
  isolatedRenderProfile as isolated,
  managedMp4Profile as mp4,
  sizeMp4Profile as sized,
  sizeMp4PlanSchema,
  sizeVideoFrames,
  type SizeMp4Plan,
  type SizeProbe,
  type RenderIntent,
  type RenderPreparation,
} from '@sniptale/runtime-contracts/video/render-jobs';
import { videoBitrateBudget } from '../../features/video/project/export/size-estimate';
import {
  resolveQuickEditEffectiveState,
  type QuickEditExportPlan,
} from '../../features/video/review/advanced/effective';
import {
  isReviewOutputCodec,
  reviewContainerCodecs,
} from '../../features/video/review/output-codecs';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { configuredReviewExportPlan } from './export-configuration';
import { QuickEditExportUnavailable } from './export-unavailable';
import {
  type ReviewMediaIndex,
  type ReviewOutputCodec,
  type ReviewRenderSettings,
  supportedReviewVideoCodecs,
} from './media-index';
import {
  resolveReviewOutputProfile,
  reviewRenderDuration,
  resolveReviewRenderBitrate,
  reviewOutputCodecs,
} from './render-settings';

type PlanningInput = Parameters<typeof configuredReviewExportPlan>[0] & {
  index: ReviewMediaIndex;
  fragmentOffset: number;
  render: RenderIntent;
};
type Format = ReviewMediaIndex['container'];
type Preset = NonNullable<RenderIntent['preset']>;

/** Only the trusted Gallery command path can request a Desktop job. */
export function requireBrowserRender(intent: RenderIntent) {
  if (intent.provider && intent.provider !== 'auto' && intent.provider !== 'browser')
    throw new Error('unsupported');
}

function presetQuality(preset: Preset) {
  if (preset === 'quality') return 'ULTRA';
  if (preset === 'compact') return 'MEDIUM';
  return undefined;
}

/** An explicit encoder comparison cannot use source packets. Size already forces VBR. */
export function reviewTrialSettings(
  preset: Preset,
  settings: ReviewRenderSettings
): ReviewRenderSettings {
  if (preset === 'size' || settings.quality !== undefined) return settings;
  return { ...settings, quality: presetQuality(preset) ?? 'HIGH' };
}

function preferences({ render, renderSettings }: PlanningInput, preset: Preset) {
  const settings: ReviewRenderSettings = { frameRate: 0, ...renderSettings };
  if (render.codec && settings.codec && render.codec !== settings.codec)
    throw new Error('unsupported');
  if (render.codec) settings.codec = render.codec;
  if (preset === 'compatible') {
    if (settings.format && settings.format !== 'mp4') throw new Error('unsupported');
    if (settings.codec && settings.codec !== 'avc') throw new Error('unsupported');
    settings.codec = 'avc';
    settings.format = 'mp4';
  }
  const quality = presetQuality(preset);
  if (quality) settings.quality ??= quality;
  if (preset === 'size' && settings.quality !== undefined) throw new Error('unsupported');
  return settings;
}

function orderedFormats(preset: Preset, source: Format, format?: Format): Format[] {
  if (format) return [format];
  return preset === 'compact' || source === 'webm' ? ['webm', 'mp4'] : ['mp4', 'webm'];
}

function candidates(
  format: Format,
  preset: Preset,
  codec?: ReviewOutputCodec
): readonly ReviewOutputCodec[] {
  if (codec) return isReviewOutputCodec(format, codec) ? [codec] : [];
  if (format === 'webm' && preset === 'compact') return ['av1', 'vp9', 'vp8'];
  if (format === 'webm' && preset === 'fast') return ['vp8', 'vp9', 'av1'];
  if (format === 'mp4' && preset === 'compact') return ['hevc', 'avc', 'vp9'];
  return reviewContainerCodecs[format];
}

function timeline(input: PlanningInput, settings: ReviewRenderSettings) {
  const { advanced, index, document, actionAudioPresent, includeBookends, fragmentOffset } = input;
  const effective = resolveQuickEditEffectiveState(advanced);
  const presentation = effective.presentation;
  const audio =
    !!index.audioCodec ||
    !!document.sequence?.sources.some((item) => item.hasAudio) ||
    (effective.actionsApplied && !!actionAudioPresent) ||
    [...effective.voiceover, ...effective.music].some((clip) => !clip.muted && clip.volume > 0);
  const cards =
    includeBookends !== false &&
    presentation &&
    [presentation.intro, presentation.outro].some(
      (slot) => slot.mode === 'video' && !slot.video.audio.muted && slot.video.audio.gain > 0
    );
  const map = buildReviewTimeMap(index.duration, document.edits);
  const hasSpeed = map.some((part) => part.kind === 'speed' && part.rate !== 1);
  if (input.render.preset === 'size') {
    const profile = resolveReviewOutputProfile(index, advanced, settings);
    const duration = reviewRenderDuration(
      presentation,
      map.at(-1)?.resultEnd ?? 0,
      fragmentOffset,
      includeBookends ?? true,
      profile.rate
    );
    const budget = videoBitrateBudget(
      input.render.targetBytes ?? 0,
      duration,
      audio || cards ? 128_000 : 0
    );
    if (!budget) throw new InsufficientBudget('unsupported');
    // Do not inflate a short clip just to spend a large allowance.
    settings.videoBitrate = Math.min(budget, resolveReviewRenderBitrate(profile, 'ULTRA'));
  }
  return { presentation: !!presentation, audio, cards, hasSpeed };
}

function audioEncoder(index: ReviewMediaIndex, format: Format) {
  return index.outputAudioCodecs
    ? index.outputAudioCodecs[format]
    : format === index.container
      ? (index.processedAudioCodec ?? null)
      : null;
}

function missingAudioEncoder(
  index: ReviewMediaIndex,
  format: Format,
  timing: ReturnType<typeof timeline>,
  copy: boolean
) {
  if (!timing.audio) return false;
  // A rendered visual fade uses the presentation mux even with audio fading disabled.
  const presentation = timing.presentation && !copy;
  if (!presentation && !timing.hasSpeed) return false;
  const codec = audioEncoder(index, format);
  if (format === 'webm') return codec !== 'opus';
  return presentation ? codec !== 'aac' : !codec;
}

class InsufficientBudget extends Error {}

type CandidateInput = PlanningInput & { renderSettings: ReviewRenderSettings & { format: Format } };

type Trial = {
  format: Format;
  dimensions: Parameters<typeof supportedReviewVideoCodecs>[1] & { onlyCodec: ReviewOutputCodec };
};
type Selection = {
  index: ReviewMediaIndex;
  plan: Extract<QuickEditExportPlan, { kind: 'ready' }>;
  renderSettings: CandidateInput['renderSettings'];
};

function* encodedCandidate(
  options: CandidateInput,
  choices: readonly ReviewOutputCodec[]
): Generator<Trial, Selection | 'audio-encoder' | null, boolean> {
  const { advanced, index, renderSettings: settings } = options;
  const profile = resolveReviewOutputProfile(index, advanced, settings);
  if (!profile.dimensionsSupported) throw new QuickEditExportUnavailable(['canvas-size']);
  const { format } = settings;
  for (const codec of choices) {
    const dimensions: Trial['dimensions'] = {
      width: profile.width,
      height: profile.height,
      fps: profile.fps,
      bitrate: profile.bitrate,
      onlyCodec: codec,
      ...(profile.variableOnly ? { variableOnly: true } : {}),
      ...(codec === 'av1' ? { av1Quality: settings.quality ?? 'HIGH' } : {}),
    };
    const accepted = yield { format, dimensions };
    if (!accepted) continue;
    const outputCodecs = { mp4: [], webm: [], ...index.outputCodecs, [format]: [codec] };
    const current = { ...index, outputCodecs };
    const renderSettings = { ...settings, codec };
    const plan = configuredReviewExportPlan({ ...options, index: current, renderSettings });
    if (plan.kind === 'ready') return { index: current, plan, renderSettings };
    if (plan.reasons.includes('audio-encoder')) return 'audio-encoder';
    if (!plan.reasons.includes('video-encoder')) throw new QuickEditExportUnavailable(plan.reasons);
  }
  return null;
}

/** The same profile determines encoder probes, output size estimates and publication. */
export function reviewRenderProfile(input: PlanningInput) {
  const { advanced, render } = input;
  requireBrowserRender(render);
  if (advanced.ui.mode !== 'advanced' || advanced.ui.modeSelectionPending)
    throw new Error('advanced-required');
  const preset = render.preset ?? 'balanced';
  const settings = preferences(input, preset);
  const timing = timeline(input, settings);
  return { preset, settings, timing };
}

/** Only the source of the codec evidence changes between previewing a choice and starting a job. */
function* selectRender(
  input: PlanningInput,
  profile: ReturnType<typeof reviewRenderProfile>
): Generator<Trial, Selection, boolean> {
  const { index } = input;
  const { preset, settings, timing } = profile;
  let noAudioEncoder = false;
  for (const format of orderedFormats(preset, index.container, settings.format)) {
    const choices = candidates(format, preset, settings.codec);
    if (!choices.length) continue;
    const renderSettings = { ...settings, format };
    const options = { ...input, requireAac: preset === 'compatible', renderSettings };
    const direct = configuredReviewExportPlan(options);
    if (
      direct.kind === 'unavailable' &&
      !direct.reasons.includes('video-encoder') &&
      !direct.reasons.includes('audio-encoder')
    ) {
      throw new QuickEditExportUnavailable(direct.reasons);
    }
    const copy = direct.kind === 'ready' && direct.video === 'copy';
    if (
      (direct.kind === 'unavailable' && direct.reasons.includes('audio-encoder')) ||
      missingAudioEncoder(index, format, timing, copy)
    ) {
      noAudioEncoder = true;
      continue;
    }
    if (copy) return { index, plan: direct, renderSettings };
    const candidate = yield* encodedCandidate(options, choices);
    if (candidate === 'audio-encoder') noAudioEncoder = true;
    else if (candidate) return candidate;
  }
  if (noAudioEncoder) throw new QuickEditExportUnavailable(['audio-encoder']);
  throw new Error('unsupported');
}

/** Advisory only. A projection must not open encoders while the inspector renders. */
export function projectReviewRender(input: PlanningInput): {
  plan: QuickEditExportPlan;
  renderSettings: ReviewRenderSettings;
  budgetTooSmall: boolean;
} {
  let renderSettings = input.renderSettings ?? { frameRate: 0 };
  try {
    const profile = reviewRenderProfile(input);
    renderSettings = profile.settings;
    const selection = selectRender(input, profile);
    let next = selection.next();
    while (!next.done) {
      const { format, dimensions } = next.value;
      next = selection.next(reviewOutputCodecs(input.index, format).includes(dimensions.onlyCodec));
    }
    return {
      plan: next.value.plan,
      renderSettings: next.value.renderSettings,
      budgetTooSmall: false,
    };
  } catch (error) {
    const budgetTooSmall = error instanceof InsufficientBudget;
    return {
      plan: {
        kind: 'unavailable',
        reasons:
          error instanceof QuickEditExportUnavailable
            ? error.reasons
            : budgetTooSmall
              ? []
              : ['video-encoder'],
      },
      renderSettings,
      budgetTooSmall,
    };
  }
}

/** Recheck the committed revision and each requested encoder before a render can start. */
export async function planReviewRender(
  input: PlanningInput & { signal: AbortSignal },
  probe = supportedReviewVideoCodecs
) {
  input.signal.throwIfAborted();
  return verifySelection(input, reviewRenderProfile(input), probe);
}

async function verifySelection(
  input: PlanningInput & { signal: AbortSignal },
  profile: ReturnType<typeof reviewRenderProfile>,
  probe: typeof supportedReviewVideoCodecs
) {
  const { signal } = input;
  signal.throwIfAborted();
  const selection = selectRender(input, profile);
  let next = selection.next();
  while (!next.done) {
    const { format, dimensions } = next.value;
    const supported = await probe(format, dimensions);
    signal.throwIfAborted();
    next = selection.next(supported.includes(dimensions.onlyCodec));
  }
  return next.value;
}

type AvailableProfile = {
  container: Format;
  codec: ReviewOutputCodec;
  audio: NonNullable<ReviewMediaIndex['audioCodec']> | 'none';
};

function profileAudio(
  { plan, index, renderSettings }: Selection,
  timing: ReturnType<typeof timeline>
): AvailableProfile['audio'] | null {
  if (!timing.audio) return timing.cards ? null : 'none';
  const process =
    plan.audio === 'process' || timing.hasSpeed || (timing.presentation && plan.video === 'render');
  return process ? audioEncoder(index, renderSettings.format) : index.audioCodec;
}

/** Query saved full-video defaults with the same copy checks and codec probes as export.start. */
export async function reviewBrowserProfiles(
  facts: Omit<PlanningInput, 'render' | 'renderSettings'> & { signal: AbortSignal },
  probe = supportedReviewVideoCodecs
) {
  facts.signal.throwIfAborted();
  const input = { ...facts, renderSettings: undefined, render: { provider: 'browser' as const } };
  const profile = reviewRenderProfile(input);
  const profiles: AvailableProfile[] = [];
  for (const container of orderedFormats(profile.preset, input.index.container)) {
    for (const codec of candidates(container, profile.preset)) {
      const settings = { ...profile.settings, format: container, codec };
      try {
        const accepted = await verifySelection(input, { ...profile, settings }, probe);
        const audio = profileAudio(accepted, profile.timing);
        if (audio) profiles.push({ container, codec, audio });
      } catch (error) {
        input.signal.throwIfAborted();
        if (
          !(error instanceof QuickEditExportUnavailable) &&
          !(error instanceof Error && error.message === 'unsupported')
        )
          throw error;
      }
    }
  }
  return profiles;
}

/** Reject an impossible budget before probing a codec or uploading any media. */
export function localSizeBitrate(plan: SizeMp4Plan, audioBytes: number) {
  const fps = sized.fps;
  const seconds = sizeVideoFrames(plan.durationUs) / fps;
  if (!Number.isSafeInteger(audioBytes) || audioBytes <= 0) throw new Error('unsupported');
  const reserve = Math.max(128_000, Math.ceil((audioBytes * 8) / seconds));
  const budget = videoBitrateBudget(plan.targetBytes, seconds, reserve);
  if (!budget) throw new InsufficientBudget('unsupported');
  return Math.min(
    budget,
    resolveReviewRenderBitrate({ width: plan.width, height: plan.height, fps }, 'ULTRA')
  );
}

export function localSizePlan(index: ReviewMediaIndex, targetBytes: number) {
  if (
    index.rotation !== 0 ||
    index.frameRate !== sized.fps ||
    index.container !== sized.container ||
    index.videoCodec !== sized.video ||
    index.audioCodec !== sized.audio
  )
    return null;
  const result = sizeMp4PlanSchema.safeParse({
    profileId: sized.id,
    width: index.width,
    height: index.height,
    durationUs: Math.round(index.duration * 1_000_000),
    fps: { numerator: sized.fps, denominator: 1 },
    videoMode: 'render',
    audioMode: 'copy',
    preset: 'size',
    presetVersion: 1,
    targetBytes,
  });
  return result.success ? result.data : null;
}

/** Use the same selection as a browser size export, with the isolated host as codec authority. */
export async function planLocalSize(
  facts: Omit<PlanningInput, 'render' | 'renderSettings'> & { signal: AbortSignal },
  plan: SizeMp4Plan,
  audioBytes: number,
  probe: (settings: SizeProbe) => Promise<boolean>
) {
  const input = {
    ...facts,
    render: { preset: 'size', codec: sized.video, targetBytes: plan.targetBytes },
    renderSettings: { format: sized.container, frameRate: 0 },
  } as const;
  const profile = reviewRenderProfile(input);
  const bitrate = localSizeBitrate(plan, audioBytes);
  profile.settings.videoBitrate = bitrate;
  const result = await verifySelection(input, profile, async (format, dimensions) => {
    if (
      format !== sized.container ||
      dimensions.onlyCodec !== sized.video ||
      dimensions.width !== plan.width ||
      dimensions.height !== plan.height ||
      dimensions.fps !== plan.fps.numerator ||
      dimensions.bitrate !== bitrate ||
      !dimensions.variableOnly ||
      !(await probe({ op: 'probe-size', plan, bitrate }))
    )
      return [];
    return [sized.video];
  });
  return result.plan.video === 'render' &&
    result.plan.audio === 'copy' &&
    profileAudio(result, profile.timing) === sized.audio
    ? plan
    : null;
}

/** Check only the established background projection. The caller retains all access to the snapshot. */
export async function planLocalRender(
  facts: Omit<PlanningInput, 'render' | 'renderSettings'> & { signal: AbortSignal },
  projected: boolean,
  fps: number,
  probe = supportedReviewVideoCodecs,
  systemAvc?: () => Promise<boolean>
): Promise<RenderPreparation['plan'] | null> {
  const { index, signal } = facts;
  signal.throwIfAborted();
  if (
    !projected ||
    (systemAvc && fps !== mp4.fps) ||
    (fps !== isolated.sourceFps && fps !== isolated.fps) ||
    index.width !== isolated.width ||
    index.height !== isolated.height ||
    index.rotation !== 0 ||
    index.frameRate !== isolated.sourceFps ||
    index.duration !== isolated.seconds ||
    index.container !== 'mp4' ||
    index.videoCodec !== 'avc' ||
    index.audioCodec !== 'aac'
  )
    return null;
  const target = systemAvc ? mp4 : isolated;
  const input = {
    ...facts,
    render: { preset: 'balanced', codec: target.video },
    renderSettings: {
      format: target.container,
      frameRate: fps === isolated.sourceFps ? 0 : isolated.fps,
    },
  } as const;
  try {
    const profile = reviewRenderProfile(input);
    const available: typeof supportedReviewVideoCodecs = systemAvc
      ? async (format, output) =>
          format === 'mp4' &&
          output.onlyCodec === mp4.video &&
          output.fps === mp4.fps &&
          output.width === mp4.width &&
          output.height === mp4.height &&
          (await systemAvc())
            ? [mp4.video]
            : []
      : probe;
    const selection = await verifySelection(input, profile, available);
    if (
      selection.plan.video !== 'render' ||
      profileAudio(selection, profile.timing) !== target.audio ||
      (systemAvc && selection.plan.audio !== 'copy')
    )
      return null;
    return serverProfilePlan(fps, target.container);
  } catch (error) {
    signal.throwIfAborted();
    if (
      error instanceof QuickEditExportUnavailable ||
      (error instanceof Error && error.message === 'unsupported')
    )
      return null;
    throw error;
  }
}

/** A confirmed server supplies its own codec check. Both inputs use the same fixed profile. */
export function serverProfilePlan(
  fps: number,
  container: 'webm' | 'mp4' = 'webm'
): RenderPreparation['plan'] {
  if (fps !== isolated.sourceFps && (container !== 'webm' || fps !== isolated.fps))
    throw new Error('unsupported');
  return {
    profileId: container === 'mp4' ? mp4.id : isolated.id,
    width: isolated.width,
    height: isolated.height,
    durationUs: isolated.seconds * 1_000_000,
    fps: { numerator: fps, denominator: 1 },
    videoMode: 'render',
    audioMode: container === 'mp4' ? 'copy' : 'process',
    preset: 'balanced',
    presetVersion: 1,
  };
}
