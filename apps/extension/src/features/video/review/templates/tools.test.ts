import { createGradientPaint } from '@sniptale/foundation/paint';
import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import { describe, expect, it } from 'vitest';
import { createSourceImageFilter, type SourceImageFilter } from '../../../image-filters/contract';
import {
  audioEffectKinds,
  expandAudioProcessing,
  getAudioEffectDefinition,
} from '../../audio/effects/catalog';
import { listBuiltInAudioPresets } from '../../audio/effects/presets';
import { DEFAULT_CAMERA_PERSPECTIVE } from '../../project/motion/spatial';
import { createQuickEditAudioClip } from '../advanced/audio';
import { createQuickEditAdvancedContent } from '../advanced/defaults';
import { resolveQuickEditSourceStyleAppearance } from '../advanced/source-style';
import type { QuickEditSourceStyle } from '../advanced/types';
import { loadQuickEditAdvancedContentState } from '../advanced/validation';
import { createQuickEditZoomRegion, spatialFocus } from '../advanced/zoom';
import { appearanceAdapter } from './appearance';
import { asAudioPreset, audioAdapter, audioRoleTarget, audioSnapshot } from './audio';
import { cameraAdapter } from './camera';
import type { TemplateSnapshot } from './contract';

describe('portable audio processing', () => {
  it('keeps complete v1 presets and applies independent chains to clips on both lanes', () => {
    const content = createQuickEditAdvancedContent();
    const clip = createQuickEditAudioClip({
      id: 'take',
      assetId: 'private-recording',
      timelineStart: 2,
      duration: 4,
      endMax: 10,
    });
    content.audio.voiceover.push({
      ...clip,
      transcript: { version: 1, phrases: [], replacements: [] },
      gainPoints: [{ at: 1, gain: 0.1 }],
      binding: 'timeline',
      timeDomain: 'result',
      volume: 0.2,
    });
    content.audio.music.push({ ...clip, role: 'sfx', beatMarkers: [0.25, 0.5], muted: true });
    content.audio.normalization = 'tutorial-v1';
    content.audio.peakReduction = {
      count: 1,
      signal: 'c'.repeat(64),
      dips: [{ start: 48000, end: 48480, db: 5 }],
    };
    const targets = audioAdapter.targets(content);
    const voice = targets.find((item) => item.lane === 'voiceover')!;
    const music = targets.find((item) => item.lane === 'music')!;
    for (const { preset } of listBuiltInAudioPresets()) {
      const snapshot = audioSnapshot(preset);
      expect(asAudioPreset(snapshot, preset.name)).toEqual(preset);
      const first = voice.apply(content, snapshot)!;
      const second = music.apply(first, snapshot)!;
      const a = second.audio.voiceover[0]!;
      const b = second.audio.music[0]!;
      expect(a).toMatchObject(content.audio.voiceover[0]!);
      expect(b).toMatchObject(content.audio.music[0]!);
      expect(a.audioProcessing!.effects[0]!.id).not.toBe(b.audioProcessing!.effects[0]!.id);
      expect(second.audio.normalization).toBe('tutorial-v1');
      expect(second.audio.peakReduction).toEqual(content.audio.peakReduction);
      expect(music.apply(second, snapshot)).toBe(second);
      const saved = audioAdapter.targets(second).find((item) => item.lane === 'voiceover')!;
      expect(saved.snapshot).toEqual(snapshot);
      expect(loadQuickEditAdvancedContentState(second)).toEqual(second);
    }
    expect(content.audio.voiceover[0]!.audioProcessing).toBeUndefined();
  });

  it('round-trips every bundled DSP operation and all of its declared control values', () => {
    for (const kind of audioEffectKinds) {
      const parameters = Object.fromEntries(
        getAudioEffectDefinition(kind).parameters.map(({ key, initial, min, max }) => [
          key,
          initial === min ? max : min,
        ])
      );
      const content = createQuickEditAdvancedContent();
      const effect = { kind, parameters, wet: 0, enabled: false };
      const processing = expandAudioProcessing({ effects: [effect] });
      content.audio.original.audioProcessing = processing;
      const snapshot = audioAdapter.targets(content)[0]!.snapshot;
      const admitted = audioAdapter.parse(snapshot)!;
      expect(admitted.groups['effects']).toEqual([
        { ...effect, processor: processing.effects[0]!.processor },
      ]);
      const empty = createQuickEditAdvancedContent();
      const applied = audioAdapter.targets(empty)[0]!.apply(empty, admitted)!;
      expect(applied.audio.original.audioProcessing!.effects[0]).toMatchObject(effect);
    }
  });

  it('retains the gain envelope and untouched processors for a partial master edit', () => {
    const content = createQuickEditAdvancedContent();
    const processing = expandAudioProcessing({
      bypassed: true,
      pitch: 4,
      denoise: true,
      effects: [{ kind: 'eq', wet: 0 }],
    });
    content.audio.original = {
      muted: true,
      volume: 0.3,
      ranges: [{ id: 'underlay', start: 1, end: 3, volume: 0 }],
      audioProcessing: processing,
    };
    const target = audioAdapter.targets(content).find((item) => item.lane === 'originalAudio')!;
    const input = { ...target.snapshot, groups: { bypass: false, pitch: null } };
    expect(audioAdapter.parse(input)).toEqual(input);
    expect(asAudioPreset(input, 'partial')).toBeNull();
    const updated = target.apply(content, input)!;
    const original = updated.audio.original;
    expect(original.ranges).toBe(content.audio.original.ranges);
    expect(original.audioProcessing!.effects).toBe(processing.effects);
    expect(original.audioProcessing!.bypassed).toBe(false);
    expect(original.audioProcessing!.pitch).toBeUndefined();
    expect(original.audioProcessing!.denoise).toEqual(processing.denoise);
    expect(target.apply(updated, input)).toBe(updated);
  });

  it('updates one selected mix role without replacing earlier role or gain changes', () => {
    const content = createQuickEditAdvancedContent();
    content.audio.laneVolumes = { voiceover: 1.2, music: 0.6, sfx: 0, ambience: 0.1 };
    const voice = audioRoleTarget(content, 'voiceover');
    const sound = audioRoleTarget(content, 'sfx');
    expect(sound.selection.kind).toBe('none');
    expect(sound.lane).toBe('role:sfx');
    expect(audioAdapter.targets(content).map((item) => item.lane)).toEqual(['originalAudio']);
    const snapshot = audioSnapshot(listBuiltInAudioPresets()[0]!.preset);
    const first = voice.apply(content, snapshot)!;
    const second = sound.apply(first, snapshot)!;
    expect(second.audio.roleProcessing!.voiceover).toBe(first.audio.roleProcessing!.voiceover);
    expect(second.audio.roleProcessing!.sfx!.effects[0]!.id).not.toBe(
      second.audio.roleProcessing!.voiceover!.effects[0]!.id
    );
    expect(second.audio.laneVolumes).toBe(content.audio.laneVolumes);
    expect(second.audio.original).toBe(content.audio.original);
    expect(audioRoleTarget(second, 'sfx').snapshot).toEqual(snapshot);
    expect(sound.apply(second, snapshot)).toBe(second);
    expect(loadQuickEditAdvancedContentState(second)).toEqual(second);
  });

  it('refuses unavailable stages, unknown options and instance identities atomically', () => {
    const content = createQuickEditAdvancedContent();
    const target = audioAdapter.targets(content)[0]!;
    const preset = listBuiltInAudioPresets()[0]!.preset;
    const stage = preset.processing.effects[0]!;
    stage.processor.sha256 = '0'.repeat(64);
    stage.enabled = false;
    preset.processing.bypassed = true;
    expect(target.apply(content, audioSnapshot(preset))).toBeNull();
    expect(content.audio.original.audioProcessing).toBeUndefined();
    for (const groups of [{ volume: 0 }, { bypass: 0 }, { effects: [{ ...stage, id: 'old' }] }]) {
      const invalid = { ...target.snapshot, groups };
      expect(audioAdapter.parse(invalid)).toBeNull();
      expect(target.apply(content, invalid)).toBeNull();
    }
  });
});

function style(id: string, start: number): QuickEditSourceStyle {
  return {
    id,
    start,
    end: start + 2,
    visualAnchor: [{ start, end: start + 2, offset: 0, rate: 1 }],
    inherit: { background: true, sourceFilters: true, windowHeader: true },
  };
}

describe('source appearance', () => {
  it('keeps authored order, disabled filters and grain values without copying identities', () => {
    const content = createQuickEditAdvancedContent();
    const source = style('source', 0);
    source.inherit = { background: true };
    source.sourceFilters = {
      version: 1,
      filters: [
        createSourceImageFilter('grain', 'private-grain'),
        { ...createSourceImageFilter('blur', 'private-blur'), enabled: false, intensity: 0 },
        createSourceImageFilter('color', 'private-color'),
      ],
    };
    source.enter = { type: 'dissolve', duration: 0.4 };
    const destination = style('other', 2);
    content.sourceStyles = [source, destination];
    const targets = appearanceAdapter.targets(content);
    const snapshot = targets[0]!.snapshot;
    const target = targets[1]!;
    expect(JSON.stringify(snapshot)).not.toContain('private-');
    expect(appearanceAdapter.parse(snapshot)).toEqual(snapshot);
    const updated = target.apply(content, snapshot)!;
    const result = updated.sourceStyles![1]!;
    expect(result.id).toBe(destination.id);
    expect(result.visualAnchor).toBe(destination.visualAnchor);
    expect(result.inherit).toEqual({ background: true });
    expect(result.enter).toEqual(source.enter);
    expect(result.sourceFilters!.filters.map((filter) => filter.kind)).toEqual([
      'grain',
      'blur',
      'color',
    ]);
    expect(result.sourceFilters!.filters[0]!.parameters).toEqual({ amount: 0.1, seed: 1337 });
    expect(result.sourceFilters!.filters[1]).toMatchObject({ enabled: false, intensity: 0 });
    expect(result.sourceFilters!.filters[0]!.id).not.toBe('private-grain');
    expect(target.apply(updated, snapshot)).toBe(updated);
    expect(loadQuickEditAdvancedContentState(updated)).toEqual(updated);
    expect(target.apply(createQuickEditAdvancedContent(), snapshot)).toBeNull();
    const invalid = { ...snapshot, groups: { sourceFilters: source.sourceFilters.filters } };
    expect(appearanceAdapter.parse(invalid)).toBeNull();
    expect(target.apply(content, invalid)).toBeNull();
  });

  it('keeps the complete parameter set of every source filter in authored order', () => {
    const values = {
      blur: { radius: 2 },
      sharpen: { strength: 2.5 },
      grain: { seed: 0, amount: 0.6 },
      monochrome: {},
      sepia: {},
      vignette: { amount: 0.4, radius: 0.7, softness: 0.3 },
      color: {
        brightness: 0.2,
        exposure: -1,
        contrast: 1.5,
        saturation: 0.3,
        temperature: 0.2,
        tint: -0.5,
      },
      pixelate: { size: 14 },
      bloom: { threshold: 0.6, radius: 11, gain: 0.7 },
    } satisfies {
      [K in SourceImageFilter['kind']]: Extract<SourceImageFilter, { kind: K }>['parameters'];
    };
    const sourceFilters = Object.entries(values).map(([kind, parameters]) => ({
      kind,
      parameters,
      intensity: 0.75,
      enabled: true,
    }));
    const input: TemplateSnapshot = { version: 1, tool: 'background', groups: { sourceFilters } };
    const content = createQuickEditAdvancedContent();
    const admitted = appearanceAdapter.parse(input)!;
    const updated = appearanceAdapter.targets(content)[0]!.apply(content, admitted)!;
    expect(updated.sourceFilters!.filters).toMatchObject(sourceFilters);
    const captured = appearanceAdapter.targets(updated)[0]!.snapshot;
    expect(captured.groups['sourceFilters']).toEqual(sourceFilters);
  });

  it('distinguishes live inheritance, explicit off and absence on each family', () => {
    const content = createQuickEditAdvancedContent();
    content.sourceFilters = { version: 1, filters: [createSourceImageFilter('sepia', 'base')] };
    content.sourceStyles = [style('item', 0)];
    const target = appearanceAdapter.targets(content)[0]!;
    const off = { ...target.snapshot, groups: { sourceFilters: null } };
    const changed = target.apply(content, off)!;
    const recipient = changed.sourceStyles![0]!;
    expect(recipient.inherit).toEqual({ background: true, windowHeader: true });
    expect(resolveQuickEditSourceStyleAppearance(changed, recipient).sourceFilters).toBeUndefined();
    expect(target.apply(changed, off)).toBe(changed);
    const restored = target.apply(changed, target.snapshot)!;
    expect(restored).toEqual(content);
    expect(
      resolveQuickEditSourceStyleAppearance(restored, restored.sourceStyles![0]!).sourceFilters
    ).toBe(restored.sourceFilters);
  });

  it('retains the receiving artwork and header content, and assigns independent gradient stops', () => {
    let count = 0;
    const paint = createGradientPaint('#334455', () => 'private-stop-' + count++);
    if (paint.kind !== 'gradient') throw new Error('Expected a gradient');
    const source = createQuickEditAdvancedContent();
    source.background = {
      enabled: true,
      type: 'gradient',
      gradient: paint.gradient,
      layout: { padding: 21, cornerRadius: 9 },
      rememberedImage: { assetId: 'private-image', imageFit: 'cover' },
      motion: {
        mode: 'waves',
        intensity: 0,
        speed: 42,
        keys: { angle: [{ id: 'private-key', at: 1, value: 10, transition: 'linear' }] },
      },
    };
    source.windowHeader = { ...DEFAULT_WINDOW_HEADER, title: 'private-title', theme: 'dark' };
    const snapshot = appearanceAdapter.targets(source)[0]!.snapshot;
    expect(JSON.stringify(snapshot)).not.toContain('private-');
    const content = createQuickEditAdvancedContent();
    content.background = {
      enabled: true,
      type: 'image',
      layout: { padding: 10, cornerRadius: 4 },
      assetId: 'local-art',
      imageFit: 'contain',
      motion: {
        mode: 'none',
        intensity: 50,
        speed: 20,
        keys: { angle: [{ id: 'local-key', at: 0, value: 30, transition: 'linear' }] },
      },
    };
    content.windowHeader = { ...DEFAULT_WINDOW_HEADER, title: 'My title', url: 'My URL' };
    const target = appearanceAdapter.targets(content)[0]!;
    expect(JSON.stringify(target.snapshot)).not.toContain('local-art');
    expect(target.apply(source, target.snapshot)).toBeNull();
    const another = structuredClone(content);
    if (!another.background.enabled || another.background.type !== 'image')
      throw new Error('Missing local image');
    another.background.assetId = 'another-image';
    another.background.imageFit = 'cover';
    const framed = target.apply(another, target.snapshot)!;
    expect(framed.background).toMatchObject({ assetId: 'another-image', imageFit: 'contain' });
    const next = target.apply(content, snapshot)!;
    const background = next.background;
    if (!background.enabled || background.type !== 'gradient') throw new Error('Missing fill');
    expect(background.gradient.stops[0]!.id).not.toBe('private-stop-0');
    expect(background.rememberedImage).toEqual({ assetId: 'local-art', imageFit: 'contain' });
    expect(background.motion?.keys).toBe(content.background.motion?.keys);
    expect(next.windowHeader).toMatchObject({ title: 'My title', url: 'My URL', theme: 'dark' });
    expect(target.apply(next, snapshot)).toBe(next);
    expect(target.apply(content, { ...snapshot, groups: { windowHeader: null } })).toBeNull();
    expect(loadQuickEditAdvancedContentState(next)).toEqual(next);
  });
});

describe('camera templates', () => {
  it('fits a selected edge to the remaining duration and leaves placement and links alone', () => {
    const content = createQuickEditAdvancedContent();
    const region = createQuickEditZoomRegion({ id: 'short', at: 2, duration: 1 });
    region.exit = { type: 'linear', duration: 0.25 };
    region.transform.centerX = 0.8;
    region.linkTo = 'next';
    region.linkEasing = 'linear';
    region.followCursor = true;
    region.visualAnchor = [{ start: 2, end: 3, offset: 0, rate: 1 }];
    content.zoom.regions = [region, createQuickEditZoomRegion({ id: 'next', at: 4 })];
    const target = cameraAdapter.targets(content)[0]!;
    const input: TemplateSnapshot = {
      version: 1,
      tool: 'zoom',
      groups: { enter: { type: 'linear', duration: 2 }, scale: 3, follow: { followCursor: false } },
    };
    expect(cameraAdapter.parse(input)).toEqual(input);
    const updated = target.apply(content, input)!;
    const changed = updated.zoom.regions[0]!;
    expect(changed).toEqual({
      ...region,
      enter: { type: 'linear', duration: 0.75 },
      transform: { ...region.transform, scale: 3 },
      followCursor: false,
    });
    expect(changed.visualAnchor).toBe(region.visualAnchor);
    expect(target.apply(updated, input)).toBe(updated);
    expect(target.optional).toContain('position');
    expect(target.apply(content, { ...input, groups: { scale: 5 } })).toBeNull();
    expect(target.apply(content, { ...input, groups: { linkTo: 'erase' } })).toBeNull();
  });

  it('preserves sparse camera controls and rejects unrecognized nested keys', () => {
    const content = createQuickEditAdvancedContent();
    const region = createQuickEditZoomRegion({ id: 'camera', at: 0 });
    region.motionBlur = {
      enter: { enabled: true, strength: 0.6 },
      exit: { enabled: true, strength: 0.4 },
    };
    content.zoom.regions = [region];
    const target = cameraAdapter.targets(content)[0]!;
    const input = {
      ...target.snapshot,
      groups: {
        motionBlur: { enter: { enabled: false } },
        cursorComposition: { amount: 0 },
        position: { centerY: 0.25 },
      },
    };
    expect(cameraAdapter.parse(input)).toEqual(input);
    const updated = target.apply(content, input)!;
    const changed = updated.zoom.regions[0]!;
    expect(changed.motionBlur).toEqual({
      enter: { enabled: false, strength: 0.6 },
      exit: region.motionBlur.exit,
    });
    expect(changed.transform).toEqual({ ...region.transform, centerY: 0.25 });
    expect(changed.cursorComposition).toEqual({ ...region.cursorComposition, amount: 0 });
    expect(target.apply(updated, input)).toBe(updated);
    const extra = { ...input, groups: { motionBlur: { enter: { enabled: false, id: 'hidden' } } } };
    expect(cameraAdapter.parse(extra)).toBeNull();
    expect(target.apply(content, extra)).toBeNull();
  });

  it('accepts 3D poses only on compatible intervals and keeps keyed poses intact', () => {
    const content = createQuickEditAdvancedContent();
    const zoom = createQuickEditZoomRegion({ id: 'zoom', at: 0 });
    const scene = spatialFocus(createQuickEditZoomRegion({ id: '3d', at: 2 }));
    const animated = spatialFocus(createQuickEditZoomRegion({ id: 'animated', at: 4 }));
    animated.keys = [
      { id: 'existing', at: 0, family: '3d', perspective: DEFAULT_CAMERA_PERSPECTIVE },
    ];
    content.zoom.regions = [zoom, scene, animated];
    const targets = cameraAdapter.targets(content);
    const input: TemplateSnapshot = {
      version: 1,
      tool: 'spatial',
      groups: {
        perspective: { ...DEFAULT_CAMERA_PERSPECTIVE, enabled: true, rotateY: 28 },
        enter: { type: 'linear', duration: 0.2 },
      },
    };
    expect(targets[0]!.apply(content, input)).toBeNull();
    const updated = targets[1]!.apply(content, input)!;
    expect(updated.zoom.regions[1]!.perspective).toEqual(input.groups['perspective']);
    expect(targets[2]!.apply(updated, input)).toBeNull();
    const edge = { ...input, groups: { enter: input.groups['enter'] } };
    const after = targets[2]!.apply(updated, edge)!;
    expect(after.zoom.regions[2]!.keys).toBe(animated.keys);
    expect(after.zoom.regions[1]).toBe(updated.zoom.regions[1]);
    expect(loadQuickEditAdvancedContentState(after)).toEqual(after);
  });
});
