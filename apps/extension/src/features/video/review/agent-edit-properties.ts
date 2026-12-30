import { joinSeconds } from '../project/scene/composition-join';
import {
  glTransitionControls,
  resolveGlTransition,
  type GlTransitionSelection,
} from '../project/transition/gl-catalog';
import { reviewEditEdgeLimits } from './edit-range';
import { REVIEW_SPEED_RATES, MIN_SEQUENCE_RATE, MAX_SEQUENCE_RATE } from './speed';
import { sourceSpeedBounds, speedRampFields } from './track-editing';
import { REVIEW_TRANSITION_MIN_SIDE, reviewCutPortionSeconds } from './transition-edit';
import type { ReviewDocument, ReviewEdit, ReviewTransitionEdit } from './types';

const seconds = { unit: 'seconds' };
const protectedField = { write: 'protected', reason: 'identity-or-source' };
const transitionTypes = ['dissolve', 'fade-black', 'gl'];

function property(path: string[], current: unknown, extra: object = {}) {
  return {
    path,
    current,
    type: current === null ? 'object' : typeof current,
    animation: 'none',
    write: 'validate-with-dry-run',
    ...extra,
  };
}

/** Keep vector component names such as direction.x in a single path token. */
export function shaderProperties(
  root: string,
  selection: GlTransitionSelection,
  state: object = {}
) {
  const entry = resolveGlTransition(selection);
  if (!entry) return [];
  return glTransitionControls(entry).controls.map((control) => {
    const limits =
      control.kind === 'number'
        ? {
            ...(control.min === undefined ? {} : { min: control.min }),
            ...(control.max === undefined ? {} : { max: control.max }),
            ...(control.step === undefined ? {} : { step: control.step }),
            ...(control.options ? { values: control.options.map((option) => option.value) } : {}),
          }
        : { format: '#RRGGBBAA' };
    return property([root, 'selection', 'values', control.id], selection.values[control.id], {
      initial: control.defaultValue,
      ...limits,
      ...state,
    });
  });
}

function effectProperties(root: string, effect: ReviewTransitionEdit['effect']) {
  const fields: object[] = [
    property([root, 'type'], effect.type, { values: transitionTypes }),
    property([root, 'scope'], effect.scope ?? 'scene', {
      initial: 'scene',
      values: ['scene', 'video'],
    }),
  ];
  if (effect.type === 'gl') {
    fields.push(
      property([root, 'selection'], effect.selection, { catalog: 'transitions' }),
      property([root, 'easing'], effect.easing, { values: ['LINEAR', 'EASE_IN_OUT'] }),
      ...shaderProperties(root, effect.selection)
    );
  } else if (effect.type === 'fade-black' || effect.color !== undefined) {
    fields.push(
      property([root, 'color'], effect.color ?? '#000000ff', {
        format: '#RRGGBBff',
        active: effect.type === 'fade-black',
        ...(effect.type === 'fade-black' ? {} : { reason: 'requires-fade-black' }),
      })
    );
  }
  return fields;
}

function timingProperties(edit: ReviewEdit, edits: ReviewEdit[], duration?: number) {
  const fields: object[] = [
    property(['id'], edit.id, protectedField),
    property(['kind'], edit.kind, protectedField),
  ];
  for (const edge of ['start', 'end'] as const) {
    const requested = edge === 'start' ? 'requestedStart' : 'requestedEnd';
    const limits =
      duration === undefined ? undefined : reviewEditEdgeLimits({ edit, edge, duration, edits });
    fields.push(
      property([edge], edit[edge], {
        ...seconds,
        clock: 'source',
        ...(limits ? { min: limits.min, max: limits.max } : {}),
      }),
      property([requested], edit[requested], {
        ...seconds,
        clock: 'source',
        min: 0,
        ...(duration === undefined ? {} : { max: duration }),
      })
    );
  }
  return fields;
}

/** Properties of the authored edit only. Rendering uses the effective time map separately. */
export function editProperties(edit: ReviewEdit, document: ReviewDocument, duration?: number) {
  const fields = timingProperties(edit, document.edits, duration);
  switch (edit.kind) {
    case 'speed': {
      const current =
        edit.ramp &&
        speedRampFields(edit.ramp, sourceSpeedBounds(edit, document.edits).holdSeconds);
      fields.push(
        property(
          ['rate'],
          edit.rate,
          current
            ? {
                min: MIN_SEQUENCE_RATE,
                max: MAX_SEQUENCE_RATE,
                ...(current.mode === 'duration' && { write: 'protected', reason: 'computed' }),
              }
            : { values: REVIEW_SPEED_RATES }
        ),
        property(['audio'], edit.audio, { values: ['speed', 'mute'] }),
        property(['ramp'], current ?? null, {
          initial: { mode: 'speed', curve: 'smooth', inSeconds: 0, outSeconds: 0 },
        })
      );
      if (current) {
        fields.push(
          property(['ramp', 'curve'], current.curve, { values: ['smooth', 'linear'] }),
          property(['ramp', 'mode'], current.mode, { values: ['duration', 'speed'] })
        );
        for (const edge of ['inSeconds', 'outSeconds'] as const)
          fields.push(property(['ramp', edge], current[edge], { ...seconds, min: 0 }));
        if ('duration' in current)
          fields.push(
            property(['ramp', 'duration'], current.duration, {
              ...seconds,
              min: 0,
              exclusiveMin: true,
            })
          );
      }
      break;
    }
    case 'freeze':
      fields.push(
        property(['duration'], edit.duration, { ...seconds, min: 0, exclusiveMin: true, max: 600 })
      );
      for (const name of ['frameTime', 'frameDuration'] as const)
        fields.push(property([name], edit[name], { ...seconds, ...protectedField }));
      for (const name of ['shiftAudio', 'shiftCamera'] as const)
        fields.push(property([name], edit[name] ?? true, { initial: true, values: [false, true] }));
      break;
    case 'transition':
      fields.push(
        property(['split'], edit.split, {
          ...seconds,
          min: edit.start + REVIEW_TRANSITION_MIN_SIDE,
          max: edit.end - REVIEW_TRANSITION_MIN_SIDE,
        }),
        ...effectProperties('effect', edit.effect)
      );
      if (edit.freezeStart) {
        fields.push(
          property(['freezeStart', 'freezeId'], edit.freezeStart.freezeId),
          property(['freezeStart', 'offset'], edit.freezeStart.offset, {
            ...seconds,
            min: 0,
            max: 600,
          })
        );
      }
      if (edit.displaySourceStart !== undefined)
        fields.push(
          property(['displaySourceStart'], edit.displaySourceStart, {
            ...seconds,
            min: edit.start,
            max: edit.end,
          })
        );
      break;
    case 'cut': {
      const join = edit.transition;
      const initial = {
        type: 'dissolve',
        before: reviewCutPortionSeconds.initial,
        after: reviewCutPortionSeconds.initial,
      };
      fields.push(
        property(['transition'], join ?? null, { initial, optional: true, catalog: 'transitions' })
      );
      if (!join) break;
      fields.push(...effectProperties('transition', join));
      for (const side of ['before', 'after'] as const) {
        const opposite = join[side === 'before' ? 'after' : 'before'];
        fields.push(
          property(['transition', side], join[side], {
            ...seconds,
            ...reviewCutPortionSeconds,
            min: 0,
            exclusiveMin: opposite === 0,
            max: joinSeconds.max - opposite,
          })
        );
      }
      break;
    }
  }
  return fields;
}
