import { formatPreciseTime } from '../library-preview/time-format';
import type {
  QuickEditAdvancedContent,
  QuickEditSourceStyle,
  QuickEditSourceStyleTransition,
  QuickEditZoomRegion,
  QuickEditZoomTransition,
} from '../../features/video/review/advanced/types';
import { equalAdvancedContentValue } from '../../features/video/review/document';
import type { ReviewOperation } from '../../features/video/review/types';
import {
  resolveCameraFollowPolicy,
  type CameraFollowSettings,
} from '../../features/video/project/camera/cursor-policy';
import { DEFAULT_RECORDED_CURSOR_FOCUS_SETTINGS } from '../../features/video/project/cursor-focus-path/recorded';
import type { CursorFocusKey } from '../../features/video/project/cursor-focus-path/types';
import type { CursorMotion } from '../../features/video/project/cursor-motion';
import {
  glTransitionControls,
  resolveGlTransition,
  type GlTransitionSelection,
} from '../../features/video/project/transition/gl-catalog';
import { formatNumber, translate, type AppLocale, type TranslationKey } from '../../platform/i18n';
import { glTransitionLabel, glTransitionParameterLabel } from '../../ui/gl-transition-labels';

const advancedLabels = {
  schemaVersion: null,
  audio: null,
  sourceFilters: 'videoEditor.sidebar.sourceFiltersTitle',
  sourceStyles: null,
  cursorAppearance: 'gallery.videoReview.cursorMotionTrack',
  cursorMotionEnabled: null,
  cursorMotions: null,
  cameraFollowDefaults: null,
  cursorFocusPath: null,
  text: 'gallery.videoReview.textTrack',
  captions: 'gallery.videoReview.captionStyle',
  annotationEffects: 'gallery.videoReview.annotationEffects',
  actionsEnabled: 'gallery.videoReview.historyEffectsEnabled',
  interactionTimeline: 'gallery.videoReview.telemetry',
  keyAnimations: 'gallery.videoReview.keyCaption',
  clickAnimations: 'gallery.videoReview.clickAnimation',
  actionAudio: 'gallery.videoReview.actionAudio',
  zoom: null,
  background: null,
  canvas: 'gallery.videoReview.canvas',
  windowHeader: 'gallery.videoReview.windowHeader',
  webcam: 'gallery.videoReview.webcam',
  watermark: 'gallery.videoReview.watermark',
  presentation: 'gallery.videoReview.presentation',
} as const satisfies Record<keyof QuickEditAdvancedContent, TranslationKey | null>;

const audioLabels = {
  original: 'gallery.videoReview.audioOriginal',
  voiceover: 'gallery.videoReview.audioVoiceover',
  music: 'gallery.videoReview.audioMusic',
} as const;

const editLabels = {
  cut: 'gallery.videoReview.editHistoryCut',
  transition: 'gallery.videoReview.transitionMode',
  speed: 'gallery.videoReview.speedMode',
  freeze: 'gallery.videoReview.freezeFrame',
} as const;

const cursorShapeLabels = {
  arrow: 'gallery.videoReview.cursorShapeArrow',
  pointer: 'gallery.videoReview.cursorShapePointer',
  grab: 'gallery.videoReview.cursorShapeGrab',
  text: 'gallery.videoReview.cursorShapeText',
  crosshair: 'gallery.videoReview.cursorShapeCrosshair',
} as const;

const actionLabels = {
  Added: 'gallery.videoReview.editHistoryAdded',
  Removed: 'gallery.videoReview.editHistoryRemoved',
  Updated: 'gallery.videoReview.editHistoryUpdated',
  Enabled: 'gallery.videoReview.editHistoryEnabled',
  Disabled: 'gallery.videoReview.editHistoryDisabled',
} as const;

function actionCaption(action: keyof typeof actionLabels, subject: string, locale: AppLocale) {
  return translate(actionLabels[action], locale).replace('{item}', subject);
}

function fieldChange(label: string, before: string, after: string) {
  return before === after ? undefined : `${label} ${before} → ${after}`;
}

function historyTimeRange(item: { start: number; end: number }) {
  return `${formatPreciseTime(item.start)}–${formatPreciseTime(item.end)}`;
}

function retainedItemChanges<T extends { id: string }>(
  before: readonly T[],
  after: readonly T[],
  locale: AppLocale,
  subject: (item: T, action: 'Added' | 'Removed' | 'Updated') => string,
  describeUpdate: (before: T, after: T) => (string | undefined)[]
) {
  if (equalAdvancedContentValue(before, after)) return [];
  const previous = new Map(before.map((item) => [item.id, item]));
  const changes: string[] = [];
  for (const item of after) {
    const old = previous.get(item.id);
    previous.delete(item.id);
    if (!old) changes.push(actionCaption('Added', subject(item, 'Added'), locale));
    else if (!equalAdvancedContentValue(old, item)) {
      const fields = describeUpdate(old, item).filter(Boolean);
      changes.push(
        fields.length
          ? `${subject(item, 'Updated')} · ${fields.join(' · ')}`
          : actionCaption('Updated', subject(item, 'Updated'), locale)
      );
    }
  }
  for (const removed of previous.values())
    changes.push(actionCaption('Removed', subject(removed, 'Removed'), locale));
  return changes;
}

function timelineChanges<T extends { id: string; start: number; end: number }>(
  before: readonly T[],
  after: readonly T[],
  label: TranslationKey,
  describeUpdate: (before: T, after: T, locale: AppLocale) => (string | undefined)[],
  locale: AppLocale
) {
  return retainedItemChanges(
    before,
    after,
    locale,
    (item) => `${translate(label, locale)} (${formatPreciseTime(item.start)})`,
    (old, item) => [
      fieldChange(
        translate('gallery.videoReview.editHistoryTiming', locale),
        historyTimeRange(old),
        historyTimeRange(item)
      ),
      ...describeUpdate(old, item, locale),
    ]
  );
}

function pointPosition(point: { x: number; y: number }, locale: AppLocale) {
  return [point.x, point.y]
    .map((value) => formatNumber(value, { style: 'percent', maximumFractionDigits: 2 }, locale))
    .join(' / ');
}

const transitionLabels = {
  none: 'gallery.videoReview.transitionNone',
  linear: 'gallery.videoReview.transitionLinear',
  'ease-in-out': 'gallery.videoReview.transitionSmooth',
} as const;

function transitionCaption(transition: QuickEditZoomTransition, locale: AppLocale) {
  const name = translate(transitionLabels[transition.type], locale);
  return transition.type === 'none' ? name : `${name} (${formatPreciseTime(transition.duration)})`;
}

function focusModeCaption(follow: boolean | undefined, locale: AppLocale) {
  if (follow === undefined) return translate('videoEditor.sidebar.cameraInherited', locale);
  return translate(
    follow ? 'videoEditor.sidebar.cursorFocusFollow' : 'videoEditor.sidebar.cursorFocusFixed',
    locale
  );
}

function cameraPolicyChanges(
  before: CameraFollowSettings | undefined,
  after: CameraFollowSettings | undefined,
  locale: AppLocale,
  defaults?: { before: CameraFollowSettings | undefined; after: CameraFollowSettings | undefined }
) {
  if (equalAdvancedContentValue(before, after)) return [];
  const previous = resolveCameraFollowPolicy({
    ...(defaults?.before ? { defaults: defaults.before } : {}),
    ...(before ? { override: before } : {}),
  }).settings;
  const next = resolveCameraFollowPolicy({
    ...(defaults?.after ? { defaults: defaults.after } : {}),
    ...(after ? { override: after } : {}),
  }).settings;
  const text = (key: TranslationKey) => translate(key, locale);
  const percent = (value: number) =>
    formatNumber(value, { style: 'percent', maximumFractionDigits: 2 }, locale);
  const zoom = (value: number) => `${formatNumber(value, { maximumFractionDigits: 3 }, locale)}×`;
  const changes = [
    fieldChange(
      text('videoEditor.sidebar.cameraZoneSize'),
      percent(previous.zoneSize),
      percent(next.zoneSize)
    ),
    fieldChange(
      text('videoEditor.sidebar.cameraTransitionDuration'),
      formatPreciseTime(previous.transitionDuration),
      formatPreciseTime(next.transitionDuration)
    ),
    fieldChange(
      text('videoEditor.sidebar.cameraMargin'),
      percent(previous.marginFraction),
      percent(next.marginFraction)
    ),
    fieldChange(
      text('videoEditor.sidebar.cameraMinimumHold'),
      formatPreciseTime(previous.minimumHoldDuration),
      formatPreciseTime(next.minimumHoldDuration)
    ),
    fieldChange(
      text('videoEditor.sidebar.cameraMinimumScale'),
      zoom(previous.minimumScale),
      zoom(next.minimumScale)
    ),
    ...(
      [
        ['preservePointer', 'videoEditor.sidebar.cameraPreservePointer'],
        ['allowExpansion', 'videoEditor.sidebar.cameraAllowExpansion'],
      ] as const
    ).map(([field, label]) =>
      previous[field] === next[field]
        ? undefined
        : actionCaption(next[field] ? 'Enabled' : 'Disabled', text(label), locale)
    ),
  ].filter(Boolean);
  return changes.length
    ? changes
    : [actionCaption('Updated', text('gallery.videoReview.editHistoryCameraFollow'), locale)];
}

function focusRegionChanges(
  before: QuickEditZoomRegion,
  after: QuickEditZoomRegion,
  locale: AppLocale,
  defaults: { before: CameraFollowSettings | undefined; after: CameraFollowSettings | undefined }
) {
  const zoom = (value: number) => `${formatNumber(value, { maximumFractionDigits: 3 }, locale)}×`;
  const center = ({ centerX, centerY }: QuickEditZoomRegion['transform']) =>
    pointPosition({ x: centerX, y: centerY }, locale);
  return [
    fieldChange(
      translate('gallery.videoReview.zoomScale', locale),
      zoom(before.transform.scale),
      zoom(after.transform.scale)
    ),
    fieldChange(
      translate('gallery.videoReview.editHistoryCenter', locale),
      center(before.transform),
      center(after.transform)
    ),
    fieldChange(
      translate('gallery.videoReview.editHistoryCameraFollow', locale),
      focusModeCaption(before.followCursor, locale),
      focusModeCaption(after.followCursor, locale)
    ),
    fieldChange(
      translate('gallery.videoReview.zoomTransitionIn', locale),
      transitionCaption(before.enter, locale),
      transitionCaption(after.enter, locale)
    ),
    fieldChange(
      translate('gallery.videoReview.zoomTransitionOut', locale),
      transitionCaption(before.exit, locale),
      transitionCaption(after.exit, locale)
    ),
    ...cameraPolicyChanges(before.cameraFollow, after.cameraFollow, locale, defaults),
    ...(
      [
        ['linkTo', 'gallery.videoReview.zoomLinkSettings'],
        ['linkEasing', 'gallery.videoReview.zoomLinkSettings'],
        ['perspective', 'gallery.videoReview.perspective'],
        ['depthOfField', 'gallery.videoReview.depthOfField'],
        ['motionBlur', 'gallery.videoReview.motionBlur'],
      ] as const
    ).map(([field, label]) =>
      equalAdvancedContentValue(before[field], after[field])
        ? undefined
        : actionCaption('Updated', translate(label, locale), locale)
    ),
  ];
}

function cursorPointChanges(before: CursorMotion, after: CursorMotion, locale: AppLocale) {
  return retainedItemChanges(
    before.points,
    after.points,
    locale,
    (point) =>
      `${translate('gallery.videoReview.editHistoryCursorPoint', locale)} (${formatPreciseTime(point.at)})`,
    (old, point) => [
      fieldChange(
        translate('gallery.videoReview.editHistoryPointTime', locale),
        formatPreciseTime(old.at),
        formatPreciseTime(point.at)
      ),
      fieldChange(
        translate('gallery.videoReview.spatialToolPosition', locale),
        pointPosition(old, locale),
        pointPosition(point, locale)
      ),
    ]
  );
}

function cursorClipChanges(before: CursorMotion, after: CursorMotion, locale: AppLocale) {
  const text = (key: TranslationKey) => translate(key, locale);
  const easing = (value: CursorMotion['easing']) =>
    text(
      value === 'linear'
        ? 'gallery.videoReview.cursorMotionLinear'
        : 'gallery.videoReview.cursorMotionSmooth'
    );
  return [
    before.enabled === after.enabled
      ? undefined
      : actionCaption(
          after.enabled ? 'Enabled' : 'Disabled',
          text('gallery.videoReview.editHistoryCursorVisibility'),
          locale
        ),
    fieldChange(text('gallery.videoReview.cursorMotionSize'), `${before.size}`, `${after.size}`),
    fieldChange(
      text('gallery.videoReview.cursorMotionShape'),
      text(cursorShapeLabels[before.shape]),
      text(cursorShapeLabels[after.shape])
    ),
    fieldChange(text('gallery.videoReview.cursorMotionColor'), before.color, after.color),
    fieldChange(text('gallery.videoReview.cursorMotionOutline'), before.outline, after.outline),
    fieldChange(
      text('gallery.videoReview.cursorMotionEasing'),
      easing(before.easing),
      easing(after.easing)
    ),
    before.shadow === after.shadow
      ? undefined
      : actionCaption(
          after.shadow ? 'Enabled' : 'Disabled',
          text('gallery.videoReview.cursorMotionShadow'),
          locale
        ),
    ...cursorPointChanges(before, after, locale),
  ];
}

const focusCurveLabels = {
  linear: 'videoEditor.sidebar.cursorFocusLinear',
  smooth: 'videoEditor.sidebar.cursorFocusSmooth',
  hold: 'videoEditor.sidebar.cursorFocusHold',
} as const;

function focusKeyFields(before: CursorFocusKey, after: CursorFocusKey, locale: AppLocale) {
  const position = (point: { x: number; y: number } | undefined) =>
    point ? pointPosition(point, locale) : translate('gallery.videoReview.transitionNone', locale);
  return [
    fieldChange(
      translate('gallery.videoReview.editHistoryPointTime', locale),
      formatPreciseTime(before.time),
      formatPreciseTime(after.time)
    ),
    fieldChange(
      translate('gallery.videoReview.spatialToolPosition', locale),
      position(before),
      position(after)
    ),
    fieldChange(
      translate('videoEditor.sidebar.cursorFocusCurve', locale),
      translate(focusCurveLabels[before.interpolation], locale),
      translate(focusCurveLabels[after.interpolation], locale)
    ),
    fieldChange(
      translate('videoEditor.sidebar.cursorFocusIncoming', locale),
      position(before.incoming),
      position(after.incoming)
    ),
    fieldChange(
      translate('videoEditor.sidebar.cursorFocusOutgoing', locale),
      position(before.outgoing),
      position(after.outgoing)
    ),
  ];
}

function focusPathChanges(
  before: QuickEditAdvancedContent['cursorFocusPath'],
  after: QuickEditAdvancedContent['cursorFocusPath'],
  locale: AppLocale
) {
  if (equalAdvancedContentValue(before, after)) return [];
  const path = translate('videoEditor.sidebar.cursorFocusPathTitle', locale);
  const keyChanges = retainedItemChanges(
    before?.segments.flatMap((segment) => segment.keys) ?? [],
    after?.segments.flatMap((segment) => segment.keys) ?? [],
    locale,
    (key, action) => {
      const name = translate('videoEditor.sidebar.cursorFocusKey', locale);
      const time = formatPreciseTime(key.time);
      if (action === 'Updated') return `${name} (${time})`;
      const curve = translate(focusCurveLabels[key.interpolation], locale);
      const details = [time, pointPosition(key, locale), curve];
      for (const [point, label] of [
        [key.incoming, 'videoEditor.sidebar.cursorFocusIncoming'],
        [key.outgoing, 'videoEditor.sidebar.cursorFocusOutgoing'],
      ] as const) {
        if (point) details.push(`${translate(label, locale)} ${pointPosition(point, locale)}`);
      }
      return `${name} (${details.join(', ')})`;
    },
    (old, key) => focusKeyFields(old, key, locale)
  );
  const percent = (value: number) =>
    formatNumber(value, { style: 'percent', maximumFractionDigits: 2 }, locale);
  const previous = before ?? DEFAULT_RECORDED_CURSOR_FOCUS_SETTINGS;
  const next = after ?? DEFAULT_RECORDED_CURSOR_FOCUS_SETTINGS;
  const changes = [
    fieldChange(
      translate('videoEditor.sidebar.cursorFocusMode', locale),
      focusModeCaption(previous.mode === 'follow', locale),
      focusModeCaption(next.mode === 'follow', locale)
    ),
    fieldChange(
      translate('videoEditor.sidebar.cursorFocusSmoothing', locale),
      percent(previous.smoothing),
      percent(next.smoothing)
    ),
    fieldChange(
      translate('videoEditor.sidebar.cursorFocusSensitivity', locale),
      percent(previous.sensitivity),
      percent(next.sensitivity)
    ),
    ...keyChanges,
  ].filter(Boolean);
  return changes.length
    ? changes
    : [actionCaption(!before ? 'Added' : !after ? 'Removed' : 'Updated', path, locale)];
}

function backgroundChanges(
  before: QuickEditAdvancedContent['background'],
  after: QuickEditAdvancedContent['background'],
  locale: AppLocale
) {
  if (equalAdvancedContentValue(before, after)) return [];
  const text = (key: TranslationKey) => translate(key, locale);
  const subject = text('gallery.videoReview.background');
  if (before.enabled !== after.enabled)
    return [actionCaption(after.enabled ? 'Enabled' : 'Disabled', subject, locale)];
  if (!before.enabled || !after.enabled) return [actionCaption('Updated', subject, locale)];
  const typeLabels = {
    solid: 'gallery.videoReview.backgroundSolid',
    gradient: 'gallery.videoReview.backgroundGradient',
    image: 'gallery.videoReview.backgroundImage',
  } as const;
  const changes = [
    fieldChange(
      text('gallery.videoReview.backgroundType'),
      text(typeLabels[before.type]),
      text(typeLabels[after.type])
    ),
    before.type === 'solid' && after.type === 'solid'
      ? fieldChange(text('gallery.videoReview.backgroundSolid'), before.color, after.color)
      : undefined,
    fieldChange(
      text('gallery.videoReview.backgroundPadding'),
      `${before.layout.padding}`,
      `${after.layout.padding}`
    ),
    fieldChange(
      text('editor.scene.backgroundBlurAmount'),
      `${before.layout.blur ?? 0}`,
      `${after.layout.blur ?? 0}`
    ),
    fieldChange(
      text('gallery.videoReview.backgroundCornerRadius'),
      `${before.layout.cornerRadius}`,
      `${after.layout.cornerRadius}`
    ),
  ].filter(Boolean);
  return changes.length
    ? [`${subject} · ${changes.join(' · ')}`]
    : [actionCaption('Updated', subject, locale)];
}

function styleModeCaption(inherited: boolean, locale: AppLocale) {
  return translate(
    inherited ? 'gallery.videoReview.styleModeTrackDefault' : 'gallery.videoReview.styleModeCustom',
    locale
  );
}

function styleTransitionKindCaption(
  transition: QuickEditSourceStyleTransition | undefined,
  locale: AppLocale
) {
  if (!transition) return translate('gallery.videoReview.transitionNone', locale);
  if (transition.type === 'gl') return glTransitionLabel(transition.selection, locale);
  return translate(
    transition.type === 'dissolve'
      ? 'gallery.videoReview.cutDissolve'
      : 'gallery.videoReview.cutFadeColor',
    locale
  );
}

function styleTransitionCaption(
  transition: QuickEditSourceStyleTransition | undefined,
  locale: AppLocale
) {
  const name = styleTransitionKindCaption(transition, locale);
  return transition ? `${name} (${formatPreciseTime(transition.duration)})` : name;
}

function sameStyleTransitionSelection(
  before: QuickEditSourceStyleTransition,
  after: QuickEditSourceStyleTransition
) {
  if (before.type !== after.type) return false;
  if (before.type !== 'gl' || after.type !== 'gl') return true;
  return (
    before.selection.name === after.selection.name &&
    before.selection.version === after.selection.version &&
    before.selection.adapter === after.selection.adapter &&
    before.selection.wgslSha256 === after.selection.wgslSha256 &&
    before.selection.glsl3Sha256 === after.selection.glsl3Sha256
  );
}

function glTransitionEasingCaption(easing: 'LINEAR' | 'EASE_IN_OUT', locale: AppLocale) {
  return translate(
    easing === 'LINEAR'
      ? 'videoEditor.sidebar.transitionEasingLinear'
      : 'videoEditor.sidebar.transitionEasingEaseInOut',
    locale
  );
}

function glTransitionParameterValueCaption(
  value: number | string | undefined,
  isToggle: boolean,
  locale: AppLocale
) {
  if (value === undefined) return translate('gallery.videoReview.transitionNone', locale);
  if (isToggle && typeof value === 'number')
    return translate(
      value === 1 ? 'videoEditor.glTransitions.enabled' : 'videoEditor.glTransitions.disabled',
      locale
    );
  return typeof value === 'number'
    ? formatNumber(value, { maximumFractionDigits: 3 }, locale)
    : value;
}

function glTransitionParameterChanges(
  before: GlTransitionSelection,
  after: GlTransitionSelection,
  locale: AppLocale
) {
  const descriptor = resolveGlTransition(after) ?? resolveGlTransition(before);
  const controls = descriptor ? glTransitionControls(descriptor).controls : [];
  const toggleIds = new Set(
    controls.filter((control) => Boolean(control.options?.length)).map((control) => control.id)
  );
  const orderedIds = new Set<string>([
    ...controls.map((control) => control.id),
    ...Object.keys(before.values),
    ...Object.keys(after.values),
  ]);
  const changes: string[] = [];
  for (const id of orderedIds) {
    const previous = before.values[id];
    const next = after.values[id];
    if (previous === next) continue;
    const isToggle = toggleIds.has(id);
    const change = fieldChange(
      glTransitionParameterLabel(id, locale),
      glTransitionParameterValueCaption(previous, isToggle, locale),
      glTransitionParameterValueCaption(next, isToggle, locale)
    );
    if (change) changes.push(change);
  }
  return changes;
}

function styleTransitionChanges(
  before: QuickEditSourceStyleTransition | undefined,
  after: QuickEditSourceStyleTransition | undefined,
  phaseKey: 'gallery.videoReview.styleTransitionEnter' | 'gallery.videoReview.styleTransitionExit',
  locale: AppLocale
) {
  if (equalAdvancedContentValue(before, after)) return [];
  const phase = translate(phaseKey, locale);
  if (!before || !after || !sameStyleTransitionSelection(before, after)) {
    const change = fieldChange(
      phase,
      styleTransitionCaption(before, locale),
      styleTransitionCaption(after, locale)
    );
    return [change ?? actionCaption('Updated', phase, locale)];
  }
  const changes = [
    fieldChange(
      translate('gallery.videoReview.zoomTransitionDuration', locale),
      formatPreciseTime(before.duration),
      formatPreciseTime(after.duration)
    ),
    before.type === 'fade-black' && after.type === 'fade-black'
      ? fieldChange(
          translate('gallery.videoReview.cutTransitionColor', locale),
          before.color ?? '#000000',
          after.color ?? '#000000'
        )
      : undefined,
    ...(before.type === 'gl' && after.type === 'gl'
      ? [
          fieldChange(
            translate('videoEditor.sidebar.transitionEasingLabel', locale),
            glTransitionEasingCaption(before.easing, locale),
            glTransitionEasingCaption(after.easing, locale)
          ),
          ...glTransitionParameterChanges(before.selection, after.selection, locale),
        ]
      : []),
  ].filter(Boolean);
  return changes.length
    ? [`${phase} · ${changes.join(' · ')}`]
    : [actionCaption('Updated', phase, locale)];
}

function styleBackgroundChanges(
  before: QuickEditSourceStyle,
  after: QuickEditSourceStyle,
  locale: AppLocale
) {
  const beforeInherited = Boolean(before.inherit?.background);
  const afterInherited = Boolean(after.inherit?.background);
  const subject = translate('gallery.videoReview.background', locale);
  if (beforeInherited !== afterInherited) {
    const change = fieldChange(
      subject,
      styleModeCaption(beforeInherited, locale),
      styleModeCaption(afterInherited, locale)
    );
    return change ? [change] : [];
  }
  if (beforeInherited) return [];
  if (before.background && after.background)
    return backgroundChanges(before.background, after.background, locale);
  if (equalAdvancedContentValue(before.background, after.background)) return [];
  return [
    actionCaption(
      !before.background ? 'Enabled' : !after.background ? 'Disabled' : 'Updated',
      subject,
      locale
    ),
  ];
}

function styleOptionalFamilyChange<T>(
  beforeInherited: boolean,
  afterInherited: boolean,
  beforeValue: T | undefined,
  afterValue: T | undefined,
  subjectKey: TranslationKey,
  locale: AppLocale
) {
  const subject = translate(subjectKey, locale);
  if (beforeInherited !== afterInherited) {
    return fieldChange(
      subject,
      styleModeCaption(beforeInherited, locale),
      styleModeCaption(afterInherited, locale)
    );
  }
  if (beforeInherited || equalAdvancedContentValue(beforeValue, afterValue)) return undefined;
  return actionCaption(
    !beforeValue ? 'Enabled' : !afterValue ? 'Disabled' : 'Updated',
    subject,
    locale
  );
}

function sourceStyleChanges(
  before: QuickEditSourceStyle,
  after: QuickEditSourceStyle,
  locale: AppLocale
) {
  return [
    ...styleBackgroundChanges(before, after, locale),
    styleOptionalFamilyChange(
      Boolean(before.inherit?.windowHeader),
      Boolean(after.inherit?.windowHeader),
      before.windowHeader,
      after.windowHeader,
      'gallery.videoReview.windowHeader',
      locale
    ),
    styleOptionalFamilyChange(
      Boolean(before.inherit?.sourceFilters),
      Boolean(after.inherit?.sourceFilters),
      before.sourceFilters,
      after.sourceFilters,
      'videoEditor.sidebar.sourceFiltersTitle',
      locale
    ),
    ...styleTransitionChanges(
      before.enter,
      after.enter,
      'gallery.videoReview.styleTransitionEnter',
      locale
    ),
    ...styleTransitionChanges(
      before.exit,
      after.exit,
      'gallery.videoReview.styleTransitionExit',
      locale
    ),
  ];
}

function advancedHistoryTitle(
  before: QuickEditAdvancedContent,
  after: QuickEditAdvancedContent,
  locale: AppLocale
) {
  const labels = new Set<string>();
  if (before.zoom.enabled !== after.zoom.enabled)
    labels.add(
      actionCaption(
        after.zoom.enabled ? 'Enabled' : 'Disabled',
        translate('gallery.videoReview.zoomTrack', locale),
        locale
      )
    );
  if ((before.cursorMotionEnabled !== false) !== (after.cursorMotionEnabled !== false))
    labels.add(
      actionCaption(
        after.cursorMotionEnabled !== false ? 'Enabled' : 'Disabled',
        translate('gallery.videoReview.editHistoryCursorVisibility', locale),
        locale
      )
    );
  for (const label of [
    ...timelineChanges(
      before.zoom.regions,
      after.zoom.regions,
      'gallery.videoReview.editHistoryFocusRegion',
      (old, item, itemLocale) =>
        focusRegionChanges(old, item, itemLocale, {
          before: before.cameraFollowDefaults,
          after: after.cameraFollowDefaults,
        }),
      locale
    ),
    ...timelineChanges(
      before.cursorMotions ?? [],
      after.cursorMotions ?? [],
      'gallery.videoReview.editHistoryCursorClip',
      cursorClipChanges,
      locale
    ),
    ...timelineChanges(
      before.sourceStyles ?? [],
      after.sourceStyles ?? [],
      'gallery.videoReview.overlayStyle',
      sourceStyleChanges,
      locale
    ),
    ...focusPathChanges(before.cursorFocusPath, after.cursorFocusPath, locale),
    ...cameraPolicyChanges(before.cameraFollowDefaults, after.cameraFollowDefaults, locale),
    ...backgroundChanges(before.background, after.background, locale),
  ]) {
    if (label) labels.add(label);
  }
  for (const field of Object.keys(advancedLabels) as (keyof typeof advancedLabels)[]) {
    const label = advancedLabels[field];
    if (label && !equalAdvancedContentValue(before[field], after[field]))
      labels.add(actionCaption('Updated', translate(label, locale), locale));
  }
  for (const track of Object.keys(audioLabels) as (keyof typeof audioLabels)[]) {
    if (!equalAdvancedContentValue(before.audio[track], after.audio[track]))
      labels.add(actionCaption('Updated', translate(audioLabels[track], locale), locale));
  }
  return [...labels].join(' · ');
}

/** Describes the retained operation without exposing internal snapshot or field names. */
export function reviewEditHistoryTitle(operation: ReviewOperation, locale: AppLocale): string {
  if (operation.target === 'sequence') {
    if (
      operation.action === 'appearance' ||
      operation.action === 'style-visibility' ||
      operation.action === 'style' ||
      operation.action === 'split-style' ||
      operation.action === 'remove-style'
    )
      return translate('videoEditor.sidebar.inspectorGroupStyle', locale);
    if (operation.action === 'target')
      return translate('gallery.videoReview.sequenceTarget', locale);
    if (operation.action === 'insert')
      return translate('gallery.videoReview.sequenceInsert', locale);
    if (operation.action === 'replace-source')
      return translate('gallery.videoReview.sequenceReplaceSource', locale);
    if (operation.action === 'split') return translate('gallery.videoReview.sequenceSplit', locale);
    if (operation.action === 'trim') return translate('gallery.videoReview.sequenceTrim', locale);
    if (operation.action === 'structure')
      return translate('gallery.videoReview.structurePanel.title', locale);
    if (operation.action === 'composition')
      return translate('gallery.videoReview.sequenceArrangement', locale);
    if (operation.action === 'position' || operation.action === 'remove-position')
      return translate('gallery.videoReview.webcamPosition', locale);
    if (operation.action === 'clip-framing')
      return translate('gallery.videoReview.framingTitle', locale);
    if (operation.action === 'framing-default')
      return translate('gallery.videoReview.framingDefault', locale);
    if (operation.action === 'canvas-layout')
      return translate('gallery.videoReview.framingCanvasLayout', locale);
    if (operation.action === 'clip-fade') return translate('gallery.videoReview.clipFades', locale);
    if (operation.action === 'sync') return translate('gallery.videoReview.sequenceSync', locale);
    if (operation.action === 'shift')
      return translate('gallery.videoReview.sequenceShiftTrack', locale);
    if (operation.action === 'hidden')
      return translate('gallery.videoReview.webcamHideRange', locale);
    if (operation.action === 'layer-style')
      return translate('gallery.videoReview.layerTrack', locale);
    if (operation.action === 'decoration')
      return translate('gallery.videoReview.webcamAppearance', locale);
    if (operation.action === 'add-track')
      return translate('gallery.videoReview.sequenceAddTrack', locale);
    if (operation.action === 'webcam-layout')
      return translate('gallery.videoReview.webcamPosition', locale);
    if (operation.action === 'rename-track')
      return translate('gallery.videoReview.sequenceRenameTrack', locale);
    if (operation.action === 'delete-track')
      return translate('gallery.videoReview.sequenceDeleteTrack', locale);
    if (operation.action === 'move') return translate('gallery.videoReview.sequenceMoved', locale);
    if (operation.action === 'duplicate')
      return translate('gallery.videoReview.sequenceDuplicate', locale);
    if (operation.action === 'remove')
      return translate('gallery.videoReview.deleteSelected', locale);
    if (operation.action === 'cut') return translate('gallery.videoReview.cutMode', locale);
    if (operation.action === 'speed') return translate('gallery.videoReview.speedMode', locale);
    if (operation.action === 'restore')
      return translate('gallery.videoReview.sequenceRestoreCut', locale);
    if (operation.action === 'hold' || operation.action === 'update-hold')
      return translate('gallery.videoReview.freezeFrame', locale);
    return translate('gallery.videoReview.sequenceEdit', locale);
  }
  if (operation.target === 'advancedContent')
    return (
      advancedHistoryTitle(operation.before, operation.after, locale) ||
      translate('gallery.videoReview.editHistoryTitle', locale)
    );
  if (operation.target === 'sourceAudio')
    return translate('gallery.videoReview.audioOriginal', locale);
  if (operation.target === 'editBatch') {
    const labels = new Set<string>();
    for (const step of operation.operations) {
      labels.add(actionCaption('Removed', translate(editLabels[step.before.kind], locale), locale));
    }
    return [...labels].join(' · ');
  }
  if (operation.target === 'timelineInsertBatch') {
    const labels = new Set(
      operation.edits.map((edit) =>
        edit.kind === 'replace'
          ? actionCaption(
              edit.after ? 'Updated' : 'Removed',
              translate(editLabels[edit.before.kind], locale),
              locale
            )
          : actionCaption('Added', translate(editLabels[edit.kind], locale), locale)
      )
    );
    const content = advancedHistoryTitle(operation.before, operation.after, locale);
    if (content) labels.add(content);
    return [...labels].join(' · ');
  }
  if (operation.target === 'timelineDeleteBatch') {
    const labels = new Set<string>();
    for (const step of operation.edits) {
      labels.add(actionCaption('Removed', translate(editLabels[step.before.kind], locale), locale));
    }
    const contentTitle = advancedHistoryTitle(operation.before, operation.after, locale);
    if (contentTitle) {
      for (const part of contentTitle.split(' · ')) {
        if (part) labels.add(part);
      }
    }
    return [...labels].join(' · ') || translate('gallery.videoReview.editHistoryTitle', locale);
  }
  const edit = operation.target === 'edit' ? (operation.after ?? operation.before) : null;
  const subject = translate(
    edit
      ? editLabels[edit.kind]
      : operation.target === 'annotation'
        ? 'gallery.videoReview.annotationName'
        : 'gallery.videoReview.comments',
    locale
  );
  const action =
    operation.before === null ? 'Added' : operation.after === null ? 'Removed' : 'Updated';
  return actionCaption(action, subject, locale);
}
