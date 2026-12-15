import { shaderProperties } from './agent-edit-properties';
import { imageSeconds } from '../project/scene/bookend-media';
import { joinPortionBounds, joinSeconds } from '../project/scene/composition-join';
import {
  constrainPresentationEnvelope,
  presentationFadeSeconds,
} from '../project/scene/edge-fades';
import {
  constrainPresentationTiming,
  resolvePresentationSettings,
  presentationSlotDuration,
  createNeutralPresentationSettings,
  presentationEdgeControl,
  type QuickEditPresentationSettings,
} from './advanced/presentation';
import { patchTrackValue } from './track-editing';

const sides = ['intro', 'outro'] as const;
const opaque = { format: '#RRGGBBff' };
function activity(active: boolean, reason: string) {
  return active ? { active } : { active, reason };
}

/** Show inspector controls even before the first gesture writes them to the project. */
export function presentationCatalog(
  saved: QuickEditPresentationSettings | undefined,
  mainDuration: number
) {
  const settings = saved ?? createNeutralPresentationSettings();
  const timing = constrainPresentationTiming(settings, mainDuration);
  const active = resolvePresentationSettings(timing);
  const envelope = constrainPresentationEnvelope(
    mainDuration + presentationSlotDuration(active.intro) + presentationSlotDuration(active.outro),
    active.fadeIn.enabled ? active.fadeIn.duration : 0,
    active.fadeOut.enabled ? active.fadeOut.duration : 0
  );
  const fields: object[] = [];
  function add(path: string[], current: unknown, extra: object = {}) {
    fields.push({
      path,
      current,
      type: typeof current,
      animation: 'none',
      write: 'validate-with-dry-run',
      ...extra,
    });
  }
  for (const side of sides) {
    const slot = settings[side];
    const control = presentationEdgeControl(settings, side);
    const key = side === 'intro' ? 'introControl' : 'outroControl';
    const media = control.mode === 'media' && slot.mode !== 'none';
    add([key, 'mode'], control.mode, { values: ['none', 'fade', 'media'] });
    for (const field of ['plain', 'media'] as const) {
      const fade = control[field];
      const path = [key, field];
      if (field === 'media')
        add([...path, 'enabled'], fade.enabled, activity(media, 'no-active-media'));
      const state =
        field === 'plain'
          ? activity(control.mode === 'fade', 'select-fade')
          : activity(media && fade.enabled, media ? 'fade-disabled' : 'no-active-media');
      add([...path, 'duration'], fade.duration, {
        ...state,
        ...presentationFadeSeconds,
        unit: 's',
        computed: state.active ? envelope[side === 'intro' ? 'fadeIn' : 'fadeOut'] : 0,
      });
      add([...path, 'color'], fade.color ?? settings.color, { ...opaque, ...state });
      add([...path, 'audioFade'], fade.audioFade ?? settings.audioFade, state);
    }
    add([side, 'mode'], slot.mode, {
      values: ['none', ...(slot.image ? ['image'] : []), ...(slot.video ? ['video'] : [])],
      ...activity(control.mode === 'media', 'select-media'),
    });
    for (const kind of ['image', 'video'] as const) {
      const asset = slot[kind];
      if (!asset) continue;
      const path = [side, kind];
      const state = activity(media && slot.mode === kind, 'inactive-media');
      add([...path, 'assetId'], asset.assetId, {
        write: 'protected',
        reason: 'identity-or-source',
      });
      add([...path, 'fit'], asset.fit, { ...state, values: ['contain', 'cover'] });
      add([...path, 'fillColor'], asset.fillColor, {
        ...opaque,
        ...activity(state.active && asset.fit === 'contain', 'requires-active-contain'),
      });
      for (const axis of ['panX', 'panY'] as const)
        add([...path, 'crop', axis], asset.crop[axis], {
          min: -1,
          max: 1,
          step: 0.001,
          ...activity(state.active && asset.fit === 'cover', 'requires-active-cover'),
        });
      if ('duration' in asset)
        add([...path, 'duration'], asset.duration, { ...state, ...imageSeconds, unit: 's' });
      else {
        add([...path, 'trim', 'start'], asset.trim.start, {
          ...state,
          min: 0,
          max: asset.trim.end,
          exclusiveMax: true,
          step: 0.001,
          unit: 's',
        });
        add([...path, 'trim', 'end'], asset.trim.end, {
          ...state,
          min: asset.trim.start,
          exclusiveMin: true,
          max: asset.source.duration,
          step: 0.001,
          unit: 's',
        });
        add([...path, 'audio', 'muted'], asset.audio.muted, state);
        add([...path, 'audio', 'gain'], asset.audio.gain, {
          min: 0,
          max: 2,
          step: 0.01,
          ...activity(state.active && !asset.audio.muted, 'inactive-or-muted'),
        });
      }
    }
    const join = side === 'intro' ? 'introTransition' : 'outroTransition';
    const value = settings[join];
    add([join, 'type'], value?.type ?? 'none', {
      values: ['none', 'dissolve', 'fade-black', 'gl'],
      ...activity(media, 'no-active-media'),
    });
    const state = activity(media && !!value, media ? 'no-transition' : 'no-active-media');
    for (const edge of ['before', 'after'] as const) {
      const bounds = joinPortionBounds(
        value?.[edge === 'before' ? 'after' : 'before'] ?? joinSeconds.initial
      );
      add([join, edge], value?.[edge] ?? joinSeconds.initial, {
        ...state,
        ...joinSeconds,
        unit: 's',
        min: 0,
        editorMin: bounds.min,
        editorMax: bounds.max,
        computed: state.active ? timing[join]?.[edge] : 0,
      });
    }
    if (value?.type === 'gl') {
      add([join, 'selection'], value.selection, { ...state, catalog: 'transitions' });
      fields.push(...shaderProperties(join, value.selection, state));
      add([join, 'easing'], value.easing, { ...state, values: ['LINEAR', 'EASE_IN_OUT'] });
    } else
      add([join, 'color'], value?.color ?? '#000000ff', {
        ...opaque,
        ...activity(media && value?.type === 'fade-black', 'requires-fade-black'),
      });
  }
  return fields;
}

/** Materialize only addressed controls. The normal track parser validates the final edit. */
export function patchPresentation(
  saved: QuickEditPresentationSettings | undefined,
  changes: Parameters<typeof patchTrackValue>[1]
) {
  const settings = saved ?? createNeutralPresentationSettings();
  const base = { ...settings };
  let edits = changes;
  for (const side of sides) {
    const key = side === 'intro' ? 'introControl' : 'outroControl';
    const legacy = side === 'intro' ? 'fadeIn' : 'fadeOut';
    const controls = changes.filter((c) => c.path[0] === key);
    if ((settings[key] || controls.length) && changes.some((c) => c.path[0] === legacy))
      throw Error('use-' + key);
    if (controls.some((c) => c.path.length > 1 || c.action === 'merge'))
      base[key] = presentationEdgeControl(settings, side);
    const join = side === 'intro' ? 'introTransition' : 'outroTransition';
    const parts = changes.filter((c) => c.path[0] === join);
    const types = parts.filter(
      (c) => c.path.length === 2 && c.path[1] === 'type' && c.action === 'set'
    );
    if (types.length > 1) throw Error('invalid-request');
    const type = types[0]?.value;
    if (type === 'none') {
      if (parts.length !== 1) throw Error('invalid-request');
      edits = edits.filter((c) => c.path[0] !== join);
      delete base[join];
    } else if (parts.some((c) => c.path.length > 1 || c.action === 'merge')) {
      const current = settings[join];
      if (!current && type === undefined) {
        if (parts[0]?.path.length === 1 && parts[0].action === 'set') continue;
        throw Error('select-transition-type');
      }
      if (
        !current ||
        (type === 'gl' && current.type !== 'gl') ||
        (current.type === 'gl' && (type === 'dissolve' || type === 'fade-black'))
      ) {
        const before = current?.before ?? joinSeconds.initial;
        const after = current?.after ?? joinSeconds.initial;
        base[join] = { type: 'dissolve', before, after };
        if (type === 'gl' && !parts.some((c) => c.path[1] === 'easing'))
          edits = [...edits, { path: [join, 'easing'], action: 'set', value: 'LINEAR' }];
      }
    }
  }
  return patchTrackValue(base, edits);
}
