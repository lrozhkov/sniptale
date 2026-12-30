import { KeySpeedGraph } from '../../ui/key-speed';
import { graphicGroupFor } from '../../features/video/review/annotation-effects/graphic-groups';
import { isLayerSource, LayerBlend, LayerMask } from './layer-style';
import { graphicIcons, graphicName } from './graphic-kind';
import {
  isLiveField,
  isConnector,
  graphicKinds,
  privacyBlurRadius,
  connectorWidth,
} from '@sniptale/runtime-contracts/video/rectangle';
import { normalizePaintColor } from '@sniptale/foundation/paint';
import {
  keySpeed,
  editablePropertyKey,
  MAX_PROPERTY_KEYS,
} from '../../features/video/project/motion/property-keys';
import { FollowRegion } from './live-region-follow';
import type { LoadedReview } from './use-session';
import type { QuickEditAdvancedState } from '../../features/video/review/advanced/types';
import { reviewBeatGuides } from '../../features/video/review/advanced/effective';
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useState, useRef } from 'react';
import {
  Blend,
  Eraser,
  Magnet,
  Move,
  RotateCcw,
  Scan,
  Diamond,
  Copy,
  Files,
  Trash2,
  BringToFront,
  SendToBack,
  Scissors,
} from 'lucide-react';
import type { ReviewShapeClip } from '../../features/video/review/annotation-effects/types';
import type { ReviewTimeSegment } from '../../features/video/review/time-segment';
import {
  switchReviewShape,
  rectangleBeat,
  changeRectangleKey,
  editRectangleKeys,
} from '../../features/video/review/annotation-effects/shape';
import {
  projectReviewAnnotationTextClip,
  resolveReviewAnnotationTextTime,
} from '../../features/video/review/annotation-effects/timing';
import {
  isRectangleProperty,
  sampleLocalRectangle,
  rectangleProperties,
  type RectangleValues,
} from '../../features/video/project/motion/rectangle';
import { translate } from '../../platform/i18n';
import { formatPreciseTime } from '../library-preview/time-format';
import { FocusKeyCurve } from '../../ui/focus-appearance/spatial';
import {
  applyLiveArea,
  liveAxes,
  constrainSample,
  fitLiveBox,
  liveAxis,
  liveLayout,
  liveSample,
  useLiveTool,
  type LiveLayout,
} from './live-region-edit';
import {
  NumericRow,
  ColorField,
  ToggleField,
  SegmentedRow,
} from '../../ui/compact-inspector-controls';
import type { useReviewAnnotationEffects } from './annotation-effects-editor';
import { AnnotationNumeric } from './annotation-effects-numeric';
import {
  ReviewButton,
  ReviewDetails,
  reviewSelectFieldClassName,
  reviewTextButtonClassName,
  reviewDeleteButtonClassName,
} from './controls';
import {
  InspectorKeyframePanel,
  type InspectorKeyframeContentItem,
} from './inspector-keyframe-panel';
import { ReviewGraphicBindingField } from './inspector-timing-binding-field';
import {
  ReviewInspectorColumn,
  ReviewInspectorColumns,
  ReviewInspectorSections,
  reviewInspectorActions,
} from './inspector-sections';
import {
  mapReviewShapeKeyTarget,
  projectReviewShapeOverviewKeys,
  resolveReviewShapePropertyLabels,
  SHAPE_OVERVIEW_KEY_MERGE_EPSILON,
} from './keyframe-markers';
import type { ReviewKeyDragDraft } from './timeline-resize-guide';

type Field = keyof RectangleValues;
const ALL_PROPERTIES_SCOPE = 'all' as const;
type KeyframeScope = typeof ALL_PROPERTIES_SCOPE | Field;
type Props = {
  trackField?: ReactNode;
  alignment?: ReactNode;
  layout?: LiveLayout;
  resource?: Pick<LoadedReview, 'file' | 'session' | 'sequenceMedia'>;
  clip: ReviewShapeClip;
  editor: ReturnType<typeof useReviewAnnotationEffects>;
  busy: boolean;
  time: number;
  advanced?: QuickEditAdvancedState;
  segments: readonly ReviewTimeSegment[];
  seek(time: number): void;
};
function clearCurve(clip: ReviewShapeClip, name: Field, value: number | string) {
  const { keys: curves, ...base } = clip;
  const keys = { ...curves };
  delete keys[name];
  return { ...base, [name]: value, ...(Object.keys(keys).length ? { keys } : {}) };
}

const shapeKeyAdders = new WeakMap<object, Map<string, (resultTime: number) => void>>();

function registerReviewShapeKeyAdder(
  owner: object | undefined,
  clipId: string,
  addKeyAtResultTime: (resultTime: number) => void
) {
  if (!owner) return;
  let byClip = shapeKeyAdders.get(owner);
  if (!byClip) {
    byClip = new Map();
    shapeKeyAdders.set(owner, byClip);
  }
  byClip.set(clipId, addKeyAtResultTime);
  return () => {
    const current = shapeKeyAdders.get(owner);
    if (current?.get(clipId) === addKeyAtResultTime) current.delete(clipId);
  };
}

/** Invokes the mounted shape inspector's key-insertion owner for a timeline clip double-click. */
export function addReviewShapeKeyAtResultTime(
  owner: object | undefined,
  clipId: string,
  resultTime: number
): void {
  if (!owner) return;
  shapeKeyAdders.get(owner)?.get(clipId)?.(resultTime);
}

function formatFieldValue(name: Field, value: number | string): string {
  if (name === 'fill' || typeof value !== 'number') return String(value);
  const rule = rectangleProperties[name];
  const unit =
    rule === rectangleProperties.rotation ? '°' : rule === rectangleProperties.radius ? 'px' : '%';
  const scaled = unit === '%' ? value * 100 : value;
  const rounded = Math.round(scaled * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}${unit}`;
}

function CopyGroup({
  clip,
  editor,
  segments,
  seek,
  busy,
  start,
  onStartChange,
}: Pick<Props, 'clip' | 'editor' | 'segments' | 'seek' | 'busy'> & {
  start: number | undefined;
  onStartChange(value: number): void;
}) {
  const at =
    start ?? projectReviewAnnotationTextClip(clip, segments).slices.at(-1)?.end ?? clip.end;
  return (
    <ReviewDetails
      preferenceId="annotation.shape.group"
      label={translate('gallery.videoReview.shapeCopyGroup')}
      icon={Files}
    >
      <NumericRow
        appearance="plain"
        stepperPlacement="sides"
        label={translate('gallery.videoReview.annotationStart')}
        unit="s"
        min={0}
        max={segments.at(-1)?.resultEnd ?? clip.end}
        step={0.1}
        precision={1}
        enterBehavior="blur"
        disabled={busy}
        value={at}
        onPreviewValue={() => undefined}
        onCommitValue={onStartChange}
      />
      <ReviewButton
        className={reviewTextButtonClassName}
        label={translate('gallery.videoReview.shapeGroupInsert')}
        leadingIcon={Copy}
        disabled={busy}
        onClick={() => editor.copyGroup(clip.id, at, seek)}
      />
    </ReviewDetails>
  );
}
// Older connectors can store a constant alpha in their color. Fold that factor
// into the opacity curve without changing its timing or rewriting saved clips on open.
function connectorOpacity(clip: ReviewShapeClip): ReviewShapeClip {
  if (!isConnector(clip.kind)) return clip;
  const alpha = parseInt(clip.fill.slice(7), 16) / 255;
  if (alpha === 1 || clip.keys?.fill?.some((key) => key.value.slice(7) !== clip.fill.slice(7)))
    return clip;
  return {
    ...clip,
    fill: clip.fill.slice(0, 7) + 'ff',
    opacity: clip.opacity * alpha,
    ...(clip.keys && {
      keys: {
        ...clip.keys,
        ...(clip.keys.opacity && {
          opacity: clip.keys.opacity.map((key) => ({ ...key, value: key.value * alpha })),
        }),
        ...(clip.keys.fill && {
          fill: clip.keys.fill.map((key) => ({ ...key, value: key.value.slice(0, 7) + 'ff' })),
        }),
      },
    }),
  };
}

export function ReviewShapeInspector({
  clip: authored,
  trackField,
  alignment,
  editor,
  busy,
  time,
  segments,
  advanced,
  seek,
  resource,
  layout = liveLayout({}),
}: Props) {
  const clip = useMemo(() => connectorOpacity(authored), [authored]);
  const [copyStart, setCopyStart] = useState<number>();
  const [chosen, setActive] = useState<KeyframeScope>(
    () => Object.keys(clip.keys ?? {}).find(isRectangleProperty) ?? 'opacity'
  );
  const draft = editor.previewLane?.shapeClips?.find((c) => c.id === clip.id);
  const visible = draft ? connectorOpacity(draft) : clip;
  const connector = isConnector(visible.kind);
  const privacy = visible.privacy;
  const isPrivacy = !!privacy;
  const labels = resolveReviewShapePropertyLabels(visible.kind);
  const live = visible.sourceX !== undefined;
  const modeGroup = useRef<HTMLDivElement>(null);
  const ratioGroup = useRef<HTMLDivElement>(null);
  const mode = useLiveTool(editor.liveTool, clip.id);
  const picking = !mode.place;
  const locked = (name: Field) =>
    visible.fullFrame && !isLiveField(name) && name !== 'fill' && name !== 'opacity';
  const availableFields = useMemo<Field[]>(() => {
    if (isPrivacy) return ['x', 'y', 'width', 'height', 'rotation'];
    const order: Field[] = live
      ? picking
        ? ['sourceX', 'sourceY', 'sourceWidth', 'sourceHeight']
        : ['opacity', 'radius', 'shadow', 'x', 'y', 'width', 'height', 'rotation']
      : ['fill', 'opacity', 'width', 'height', 'x', 'y', 'rotation', 'radius'];
    return order.filter(
      (name) =>
        !(name === 'radius' && visible.kind !== 'rectangle') &&
        !(visible.fullFrame && !isLiveField(name) && name !== 'fill' && name !== 'opacity')
    );
  }, [visible.kind, visible.fullFrame, live, picking, isPrivacy]);
  const keyedFields = useMemo(() => {
    const keys = visible.keys;
    if (!keys) return [] as Field[];
    return availableFields.filter((name) => Boolean(keys[name]?.length));
  }, [visible.keys, availableFields]);
  const isOverview = chosen === ALL_PROPERTIES_SCOPE;
  const active: Field | null = isOverview
    ? null
    : availableFields.includes(chosen)
      ? chosen
      : (keyedFields[0] ?? availableFields[0]!);
  const doubleClickProperty: Field | null =
    active ??
    keyedFields[0] ??
    (availableFields.includes('opacity') ? 'opacity' : (availableFields[0] ?? null));
  const scopeValue: KeyframeScope = active ?? ALL_PROPERTIES_SCOPE;
  const disabled = busy || editor.pending || editor.placementGestureActive;
  const clock = resolveReviewAnnotationTextTime(clip, time, segments);
  const duration = clip.end - clip.start;
  const at = clock?.elapsed ?? (time < clip.start ? 0 : duration);
  const frame = sampleLocalRectangle(visible, visible, at);
  const change = (edit: (shape: ReviewShapeClip) => ReviewShapeClip) => {
    void editor.changeShape(clip.id, (current) => edit(connectorOpacity(current)));
  };
  const keyAt = (name: Field) =>
    clock ? editablePropertyKey(visible.keys?.[name], at) : undefined;
  function setValue(
    current: ReviewShapeClip,
    property: Field,
    value: number | string,
    force = false
  ) {
    const axis = live && liveAxis(property);
    if (axis && !force && typeof value === 'number') {
      if (!clock) return current;
      const source = axis !== property;
      const area = source
        ? liveSample(frame)
        : { x: frame.x, y: frame.y, width: frame.width, height: frame.height };
      const next =
        !source && !mode.free && (axis === 'width' || axis === 'height')
          ? fitLiveBox(area, ratio, axis === 'width' ? value : value * ratio)
          : { ...area, [axis]: value };
      return applyLiveArea(current, at, next, source, layout, !mode.free, 'local');
    }
    if (!current.keys?.[property] && !force) return { ...current, [property]: value };
    if (!clock) return current;
    const key = keyAt(property);
    if (!key && (current.keys?.[property]?.length ?? 0) >= MAX_PROPERTY_KEYS) return current;
    return editRectangleKeys(current, [{ property, at: key?.at ?? at, value }]);
  }
  function field(name: Field) {
    const curve = visible.keys?.[name];
    const blocked =
      disabled || (live && !!liveAxis(name) && !clock) || locked(name) || (!!curve && !clock);
    const label =
      name === 'fill' && privacy ? translate('gallery.videoReview.shapeInk') : labels[name];
    return (
      <div
        key={name}
        data-shape-field={name}
        data-shape-field-keyed={curve ? 'true' : undefined}
        data-shape-field-active={curve && active === name ? 'true' : undefined}
        className="min-w-0"
      >
        {name === 'fill' ? (
          <ColorField
            className={reviewSelectFieldClassName}
            label={label}
            title={label}
            disabled={blocked}
            allowAlpha={!connector && !privacy}
            allowTransparent={!connector && !privacy}
            value={connector ? frame.fill.slice(0, 7) + 'ff' : frame.fill}
            onChange={(value) => {
              const color = normalizePaintColor(value);
              if (!color) return;
              // Retain independently animated alpha from older color keys.
              const next = privacy
                ? color.slice(0, 7) + 'ff'
                : connector
                  ? color.slice(0, 7) + frame.fill.slice(7)
                  : color;
              change((current) => setValue(current, name, next));
            }}
          />
        ) : (
          numericField(name, label, blocked)
        )}
      </div>
    );
  }
  function numericField(name: Exclude<Field, 'fill'>, label: string, blocked: boolean) {
    const rule = rectangleProperties[name];
    const unit =
      rule === rectangleProperties.rotation
        ? 'deg'
        : rule === rectangleProperties.radius
          ? 'px'
          : '%';
    const scale = unit === '%' ? 100 : 1;
    const min = rule.min * scale;
    const max = rule.max * scale;
    const step = rule.step * scale;
    const dial =
      name === 'x' ||
      name === 'y' ||
      name === 'rotation' ||
      name === 'shadow' ||
      name === 'opacity' ||
      name === 'sourceX' ||
      name === 'sourceY';
    return (
      <AnnotationNumeric
        editor={editor}
        id={clip.id}
        label={label}
        disabled={blocked}
        value={frame[name]! * scale}
        unit={unit}
        min={min}
        max={max}
        step={step}
        rangePresentation={dial ? 'field' : undefined}
        scrub={dial ? { min, max, step } : undefined}
        stepperPlacement={dial ? undefined : 'sides'}
        patch={(value) => setValue(clip, name, value / scale)}
      />
    );
  }
  const curve = active ? visible.keys?.[active] : undefined;
  const selected = active ? keyAt(active) : undefined;
  const [expanded, setExpanded] = useState(true);
  const channel = active ? clip.keys?.[active] : undefined;
  const curveLabel = active
    ? labels[active]
    : translate('gallery.videoReview.keyframeAllProperties');
  const curveActions = useRef({ editor, seek });
  useLayoutEffect(() => {
    curveActions.current = { editor, seek };
  });
  const points = useMemo(() => {
    if (!active || !channel?.length) return [];
    const activeField = active;
    const { slices } = projectReviewAnnotationTextClip(clip, segments);
    return channel.flatMap((key, index) => {
      function project(result: number) {
        const time = resolveReviewAnnotationTextTime(clip, result, segments);
        if (!time) return null;
        const at = time.elapsed;
        // Leave enough space to distinguish keys on the paused microsecond clock.
        const left = channel?.[index - 1]?.at ?? 0;
        const right = channel?.[index + 1]?.at ?? duration;
        if (at - left < 1e-6 || right - at < 1e-6 || Math.abs(at - key.at) < 1e-6) return null;
        const moveKey = (current: ReviewShapeClip) =>
          JSON.stringify(current) === JSON.stringify(authored)
            ? changeRectangleKey(clip, activeField, key.id, { ...key, at })
            : current;
        const draft: ReviewKeyDragDraft = (advanced) => {
          const lane = advanced.annotationEffects;
          const shapeClips = lane?.shapeClips;
          if (!lane || !shapeClips) return advanced;
          let changed = false;
          const nextClips = shapeClips.map((item) => {
            if (item.id !== clip.id) return item;
            const moved = moveKey(item);
            if (moved !== item) changed = true;
            return moved;
          });
          return changed
            ? { ...advanced, annotationEffects: { ...lane, shapeClips: nextClips } }
            : advanced;
        };
        return {
          at,
          draft,
          commit(onSettled?: (resultTime: number | null) => void) {
            const { editor, seek } = curveActions.current;
            let accepted = false;
            void editor
              .changeShape(clip.id, moveKey, () => {
                accepted = true;
                seek(result);
                onSettled?.(result);
              })
              .then(
                () => {
                  if (!accepted) onSettled?.(null);
                },
                () => {
                  if (!accepted) onSettled?.(null);
                }
              );
          },
        };
      }
      const target = mapReviewShapeKeyTarget(key.at, slices, duration);
      if (target === null) return [];
      return [
        {
          id: key.id,
          at: key.at,
          ...(key.at > 0 && key.at < duration ? { project } : {}),
          target,
        },
      ];
    });
  }, [authored, clip, channel, segments, active, duration]);
  const overviewLabelKey = keyedFields.map((name) => labels[name]).join('\0');
  const allOverviewBuckets = useMemo(() => {
    if (keyedFields.length === 0) return [];
    const fieldLabelsByIndex = overviewLabelKey.split('\0');
    const labelByField = Object.fromEntries(
      keyedFields.map((name, index) => [name, fieldLabelsByIndex[index] ?? name])
    ) as Partial<Record<Field, string>>;
    return projectReviewShapeOverviewKeys(clip, segments, keyedFields, labelByField);
  }, [clip, keyedFields, segments, overviewLabelKey]);
  const overviewPoints = useMemo(() => {
    const filtered = active
      ? allOverviewBuckets.filter(
          (bucket) =>
            !points.some(
              (point) => Math.abs(point.at - bucket.at) < SHAPE_OVERVIEW_KEY_MERGE_EPSILON
            )
        )
      : allOverviewBuckets;
    return filtered.map((bucket) => ({
      id: bucket.id,
      at: bucket.at,
      target: bucket.target,
      label: bucket.label,
      activate() {
        if (!active) return;
        setActive(bucket.firstField);
        setExpanded(true);
      },
    }));
  }, [allOverviewBuckets, active, points]);
  const activeClock = !!clock;
  const speed = useMemo(() => {
    if (!active || !selected || disabled || !activeClock || !channel) return;
    const outgoing = channel.find((k) => k.at > selected.at);
    const value = keySpeed(selected);
    if (!value || !outgoing) return;
    return {
      name: curveLabel,
      from: selected.at,
      to: outgoing.at,
      speed: value,
      commit(speed: import('@sniptale/runtime-contracts/video/rectangle').KeySpeed) {
        void curveActions.current.editor.changeShape(clip.id, (current) =>
          JSON.stringify(current) === JSON.stringify(authored)
            ? editRectangleKeys(clip, [
                { property: active, at: selected.at, value: selected.value, speed },
              ])
            : current
        );
      },
    };
  }, [selected, disabled, activeClock, channel, authored, clip, active, curveLabel]);
  const show =
    expanded && (!active || !locked(active)) && (points.length > 0 || overviewPoints.length > 0);
  const addKeyAtResultTimeRef = useRef<(resultTime: number) => void>(() => {});
  useLayoutEffect(() => {
    addKeyAtResultTimeRef.current = (resultTime: number) => {
      if (disabled || !doubleClickProperty || locked(doubleClickProperty)) return;
      const targetProperty = doubleClickProperty;
      void editor.changeShape(
        clip.id,
        (current) => {
          const resolved = resolveReviewAnnotationTextTime(current, resultTime, segments);
          if (!resolved) return current;
          const targetAt = resolved.elapsed;
          const existing = editablePropertyKey(current.keys?.[targetProperty], targetAt);
          if (existing || (current.keys?.[targetProperty]?.length ?? 0) >= MAX_PROPERTY_KEYS) {
            return current;
          }
          const sampled = sampleLocalRectangle(current, current, targetAt);
          const value = sampled[targetProperty];
          if (value === undefined) return current;
          return editRectangleKeys(current, [{ property: targetProperty, at: targetAt, value }]);
        },
        () => {
          setActive(targetProperty);
          setExpanded(true);
          seek(resultTime);
        }
      );
    };
  });
  useEffect(
    () =>
      registerReviewShapeKeyAdder(editor.curveSelection, clip.id, (resultTime) =>
        addKeyAtResultTimeRef.current(resultTime)
      ),
    [editor.curveSelection, clip.id]
  );
  useEffect(() => {
    if (show)
      return editor.curveSelection.show({
        id: clip.id,
        name: curveLabel,
        points,
        ...(overviewPoints.length > 0 ? { overviewPoints } : {}),
        seek,
        selectedId: selected?.id,
      });
  }, [
    show,
    scopeValue,
    clip.id,
    curveLabel,
    points,
    overviewPoints,
    seek,
    editor.curveSelection,
    selected?.id,
  ]);
  const recordedAtTime = keyedFields.filter((name) => Boolean(keyAt(name)));
  const currentOverviewPoint =
    recordedAtTime.length > 0
      ? allOverviewBuckets.find((bucket) =>
          recordedAtTime.some((name) => {
            const key = keyAt(name);
            return (
              key !== undefined && Math.abs(bucket.at - key.at) < SHAPE_OVERVIEW_KEY_MERGE_EPSILON
            );
          })
        )
      : undefined;
  const navPoints: readonly { at: number; target: number }[] = active ? points : allOverviewBuckets;
  const navAnchor = active ? (selected?.at ?? at) : (currentOverviewPoint?.at ?? at);
  const prev = navPoints.findLast((p) => (clock ? p.at < navAnchor : p.target < time));
  const next = navPoints.find((p) => (clock ? p.at > navAnchor : p.target > time));
  const guides = useMemo(
    () => (advanced && !busy ? reviewBeatGuides(advanced) : []),
    [advanced, busy]
  );
  const snap = active && selected && rectangleBeat(clip, active, selected.id, segments, guides);
  const canAddActiveKey =
    Boolean(active) &&
    !disabled &&
    !locked(active!) &&
    Boolean(clock) &&
    !selected &&
    (curve?.length ?? 0) < MAX_PROPERTY_KEYS;
  const canDeleteActiveKey =
    Boolean(active) && !disabled && !locked(active!) && Boolean(clock) && Boolean(selected);
  const overviewHint = translate('gallery.videoReview.keyframeSelectPropertyHint');
  const contentsItems: readonly InspectorKeyframeContentItem[] = active
    ? selected
      ? [
          {
            id: active,
            label: labels[active],
            valueText: formatFieldValue(active, selected.value),
            title: `${labels[active]}: ${formatFieldValue(active, selected.value)}`,
            dataShapeField: active,
          },
        ]
      : []
    : recordedAtTime.map((name) => {
        const valueText = formatFieldValue(name, keyAt(name)!.value);
        return {
          id: name,
          label: labels[name],
          valueText,
          title: `${labels[name]}: ${valueText}`,
          active: false,
          dataShapeField: name,
          onSelect: () => {
            setActive(name);
            setExpanded(true);
          },
        };
      });
  const contentsEmptyText = active
    ? curve?.length
      ? clock && prev && next
        ? translate('gallery.videoReview.shapeBetween')
        : translate('gallery.videoReview.keyframeNoneAtTime')
      : translate('gallery.videoReview.keyframeNoKeys')
    : allOverviewBuckets.length > 0
      ? translate('gallery.videoReview.keyframeNoneAtTime')
      : translate('gallery.videoReview.keyframeNoKeys');
  const clearTarget = `${curveLabel} (${curve?.length ?? 0})`;
  const keyframePanel = (
    <InspectorKeyframePanel
      embedded
      timeText={formatPreciseTime(at)}
      primaryDescription={isOverview ? overviewHint : undefined}
      onKey={active ? Boolean(selected) : recordedAtTime.length > 0}
      hasKeys={active ? Boolean(curve?.length) : allOverviewBuckets.length > 0}
      canPrevious={!disabled && Boolean(prev)}
      onPrevious={prev ? () => seek(prev.target) : undefined}
      canNext={!disabled && Boolean(next)}
      onNext={next ? () => seek(next.target) : undefined}
      canAdd={canAddActiveKey}
      onAdd={
        active
          ? () => {
              setActive(active);
              setExpanded(true);
              change((current) => setValue(current, active, frame[active]!, true));
            }
          : undefined
      }
      showDelete={Boolean(active && selected)}
      canDelete={canDeleteActiveKey}
      onDelete={
        active && selected
          ? () => {
              change((current) => changeRectangleKey(current, active, selected.id, null));
            }
          : undefined
      }
      scope={{
        kind: 'select',
        label: translate('gallery.videoReview.keyframeProperty'),
        value: scopeValue,
        disabled,
        options: [
          {
            value: ALL_PROPERTIES_SCOPE,
            label: translate('gallery.videoReview.keyframeAllProperties'),
            keyCount: allOverviewBuckets.length || undefined,
          },
          ...availableFields.map((name) => ({
            value: name,
            label: labels[name],
            keyCount: visible.keys?.[name]?.length,
          })),
        ],
        onChange: (nextScope) => {
          if (nextScope === ALL_PROPERTIES_SCOPE) {
            setActive(ALL_PROPERTIES_SCOPE);
            setExpanded(true);
            return;
          }
          if (!isRectangleProperty(nextScope)) return;
          setActive(nextScope);
          setExpanded(true);
        },
      }}
      contentsLabel={translate('gallery.videoReview.keyframeAtTime')}
      contentsItems={contentsItems}
      contentsEmptyText={contentsEmptyText}
      contentsHint={isOverview ? overviewHint : undefined}
    >
      {active && curve && !locked(active) ? (
        <>
          {snap && selected && (
            <ReviewButton
              className={reviewTextButtonClassName}
              label={translate('gallery.videoReview.snapBeat')}
              disabled={disabled}
              onClick={() =>
                points
                  .find((p) => p.id === selected.id)
                  ?.project?.(snap.result)
                  ?.commit()
              }
            >
              <Magnet size={16} aria-hidden="true" />
              {translate('gallery.videoReview.snapBeat')} · {snap.result.toFixed(1)}
            </ReviewButton>
          )}
          {selected && next && (
            <fieldset disabled={disabled} className="sniptale-parameter-stack">
              <FocusKeyCurve
                value={selected.transition}
                onChange={(transition) =>
                  change((current) =>
                    changeRectangleKey(current, active, selected.id, {
                      id: selected.id,
                      at: selected.at,
                      value: selected.value,
                      transition,
                    })
                  )
                }
              />
              {speed && <KeySpeedGraph key={selected.id} interval={speed} />}
            </fieldset>
          )}
          <ReviewButton
            label={translate('gallery.videoReview.shapeClear')}
            leadingIcon={Eraser}
            title={`${translate('gallery.videoReview.shapeClear')} · ${clearTarget}`}
            aria-description={clearTarget}
            className={reviewDeleteButtonClassName}
            disabled={disabled || !clock}
            onClick={() => {
              const fallback = keyedFields.find((name) => name !== active);
              if (fallback) setActive(fallback);
              change((current) => clearCurve(current, active, frame[active]!));
            }}
          />
        </>
      ) : null}
    </InspectorKeyframePanel>
  );
  const fade = () => {
    const span = Math.min(0.3, duration / 3);
    change((current) =>
      editRectangleKeys(
        current,
        [0, span, duration - span, duration].map((at, index) => ({
          at,
          property: 'opacity',
          transition: 'ease-in-out',
          value: index === 0 || index === 3 ? 0 : current.opacity,
        }))
      )
    );
    setActive('opacity');
    setExpanded(true);
  };
  const grouped = !!graphicGroupFor(editor.lane, clip.id);
  const full = (
    <ToggleField
      presentation="segments"
      allowSwitchFallback={false}
      label={translate('gallery.videoReview.shapeFull')}
      disabled={disabled || grouped}
      description={grouped ? translate('gallery.videoReview.graphicGroupFullFrame') : undefined}
      value={visible.fullFrame}
      onChange={(fullFrame) => change((current) => ({ ...current, fullFrame }))}
    />
  );
  const fadeButton = !visible.keys?.opacity && (
    <ReviewButton
      className={reviewTextButtonClassName}
      label={translate('gallery.videoReview.shapeFade')}
      leadingIcon={Blend}
      disabled={disabled}
      onClick={fade}
    />
  );
  const sample = live ? liveSample(frame) : null;
  const fitted = sample && constrainSample(sample, layout);
  const ratio = sample ? (layout.aspect * sample.width) / sample.height : 1;
  const bindingField = (
    <ReviewGraphicBindingField
      kind="shape"
      clip={visible}
      disabled={disabled}
      segments={segments}
      change={change}
    />
  );
  const visibleToggle = (
    <ToggleField
      presentation="segments"
      allowSwitchFallback={false}
      label={translate('gallery.videoReview.shapeVisible')}
      value={clip.enabled}
      disabled={disabled}
      onChange={(enabled) => change((current) => ({ ...current, enabled }))}
    />
  );
  const lane = editor.previewLane;
  const usedAsSource =
    (visible.graphicTrack === null &&
      !!resource?.session
        .getSnapshot()
        .document.sequence?.tracks.some(
          (track) => track.layerStyle?.mask?.sourceId === visible.id
        )) ||
    isLayerSource(lane, visible.id);
  const layerProps = {
    usedAsSource,
    target: visible,
    disabled,
    onChange: (layerStyle: NonNullable<ReviewShapeClip['layerStyle']>) =>
      change((current) => ({ ...current, layerStyle })),
  };
  const geometry = (
    <ReviewDetails
      preferenceId="annotation.shape.geometry"
      label={translate('gallery.videoReview.annotationGeometry')}
      initiallyOpen
    >
      <div className="sniptale-parameter-stack sniptale-icon-palette">
        {!privacy && !visible.fullFrame && (
          <SegmentedRow
            ariaLabel={translate('gallery.videoReview.shapeType')}
            label={translate('gallery.videoReview.shapeType')}
            columns={4}
            value={visible.kind}
            options={graphicKinds.map((kind) => {
              const Icon = graphicIcons[kind];
              return {
                value: kind,
                icon: <Icon size={16} />,
                label: graphicName(kind),
                disabled:
                  disabled ||
                  ((usedAsSource || !!visible.layerStyle?.combine) && isConnector(kind)),
              };
            })}
            onChange={(kind) => change((current) => switchReviewShape(current, kind))}
          />
        )}
        {!privacy && visible.kind === 'rectangle' && full}
        {!visible.fullFrame && (
          <>
            {field('width')}
            {field('height')}
            {!privacy && visible.kind === 'rectangle' && field('radius')}
          </>
        )}
      </div>
    </ReviewDetails>
  );
  const appearance = (
    <ReviewDetails
      preferenceId="annotation.shape.style"
      label={translate('gallery.videoReview.liveStyle')}
      initiallyOpen
    >
      {privacy ? (
        <>
          <SegmentedRow<typeof privacy.mode>
            label={translate('gallery.videoReview.privacyMode')}
            ariaLabel={translate('gallery.videoReview.privacyMode')}
            columns={2}
            value={privacy.mode}
            options={[
              {
                value: 'blur',
                label: translate('gallery.videoReview.privacyModeBlur'),
                disabled,
              },
              {
                value: 'cover',
                label: translate('gallery.videoReview.privacyModeCover'),
                disabled,
              },
            ]}
            onChange={(mode) =>
              change((current) =>
                current.privacy && current.privacy.mode !== mode
                  ? { ...current, privacy: { ...current.privacy, mode } }
                  : current
              )
            }
          />
          {privacy.mode === 'blur' ? (
            <>
              <AnnotationNumeric
                editor={editor}
                id={clip.id}
                label={translate('gallery.videoReview.privacyStrength')}
                value={privacy.blurRadius}
                min={privacyBlurRadius.min}
                max={privacyBlurRadius.max}
                step={privacyBlurRadius.step}
                precision={0}
                unit="px"
                rangePresentation="field"
                scrub={privacyBlurRadius}
                disabled={disabled}
                patch={(value) => ({
                  ...visible,
                  privacy: { ...privacy, blurRadius: Math.round(value) },
                })}
              />
              <p className="m-0 text-xs text-[var(--sniptale-color-text-secondary)]">
                {translate('gallery.videoReview.privacyHint')}
              </p>
            </>
          ) : (
            field('fill')
          )}
        </>
      ) : (
        <>
          {field('fill')}
          {connector && (
            <AnnotationNumeric
              editor={editor}
              id={clip.id}
              label={translate('videoEditor.sidebar.strokeWidthLabel')}
              value={visible.strokeWidth ?? connectorWidth.initial}
              min={connectorWidth.min}
              max={connectorWidth.max}
              step={connectorWidth.step}
              unit="px"
              rangePresentation="field"
              scrub={connectorWidth}
              disabled={disabled}
              patch={(strokeWidth) => {
                const { headSize: _head, ...rest } = visible;
                return { ...rest, strokeWidth };
              }}
            />
          )}
          {field('opacity')}
          <LayerBlend {...layerProps} />
          {fadeButton}
        </>
      )}
    </ReviewDetails>
  );
  const mask = (
    <>
      {' '}
      {!privacy && (!sample || !picking) && (
        <LayerMask
          {...layerProps}
          editor={editor}
          lane={editor.previewLane}
          combine={!connector && !sample}
        />
      )}
    </>
  );
  const content = (
    <ReviewInspectorColumns>
      {sample ? (
        <>
          <div
            ref={modeGroup}
            role="group"
            tabIndex={-1}
            className="min-w-0"
            aria-label={translate('gallery.videoReview.liftRegion')}
          >
            <SegmentedRow<'pick' | 'place'>
              columns={2}
              label={translate('gallery.videoReview.styleFamilyMode')}
              ariaLabel={translate('gallery.videoReview.liftRegion')}
              value={picking ? 'pick' : 'place'}
              options={[
                {
                  value: 'pick',
                  label: translate('gallery.videoReview.sourceRegion'),
                  disabled,
                },
                { value: 'place', label: translate('gallery.videoReview.regionBox'), disabled },
              ]}
              onChange={(value) => editor.liveTool.update(clip.id, { place: value === 'place' })}
            />
          </div>
          {picking ? (
            <>
              {(fitted && liveAxes.some((axis) => fitted[axis] !== sample[axis])) || resource ? (
                <ReviewDetails
                  preferenceId="annotation.live.tracking"
                  label={translate('gallery.videoReview.liveMotion')}
                  initiallyOpen
                >
                  {fitted && liveAxes.some((axis) => fitted[axis] !== sample[axis]) && (
                    <ReviewButton
                      label={translate('gallery.videoReview.liveFit')}
                      leadingIcon={Scan}
                      disabled={disabled || !clock}
                      className={reviewTextButtonClassName}
                      onClick={() => {
                        modeGroup.current?.focus({ preventScroll: true });
                        change((current) =>
                          applyLiveArea(current, at, fitted, true, layout, !mode.free)
                        );
                      }}
                    />
                  )}
                  {resource && (
                    <FollowRegion
                      {...{ clip, editor, time, segments, seek, resource }}
                      busy={busy || !clock || editor.placementGestureActive}
                    />
                  )}
                </ReviewDetails>
              ) : null}
            </>
          ) : (
            <ReviewDetails
              preferenceId="annotation.live.box"
              label={translate('gallery.videoReview.annotationGeometry')}
              initiallyOpen
            >
              {full}
              {!visible.fullFrame && (
                <>
                  <AnnotationNumeric
                    editor={editor}
                    id={clip.id}
                    label={translate('gallery.videoReview.liveSize')}
                    disabled={disabled || !clock}
                    value={frame.width * 100}
                    unit="%"
                    min={rectangleProperties.width.min * 100}
                    max={rectangleProperties.width.max * 100}
                    step={1}
                    rangePresentation="field"
                    scrub={{
                      min: rectangleProperties.width.min * 100,
                      max: rectangleProperties.width.max * 100,
                      step: 1,
                    }}
                    patch={(value) => setValue(clip, 'width', value / 100)}
                  />
                  <div
                    ref={ratioGroup}
                    role="group"
                    tabIndex={-1}
                    className="min-w-0"
                    aria-label={translate('gallery.videoReview.liveRatio')}
                  >
                    <ToggleField
                      presentation="segments"
                      allowSwitchFallback={false}
                      label={translate('gallery.videoReview.liveRatio')}
                      disabled={disabled || !clock}
                      value={!mode.free}
                      onChange={(locked) => editor.liveTool.update(clip.id, { free: !locked })}
                    />
                  </div>
                  {(mode.free || Math.abs(frame.height - frame.width / ratio) > 1e-6) && (
                    <ReviewButton
                      className={reviewTextButtonClassName}
                      label={translate('gallery.videoReview.liveReset')}
                      leadingIcon={RotateCcw}
                      disabled={disabled || !clock}
                      onClick={() => {
                        // Reset disappears on success. Keep shortcuts inside the editor.
                        ratioGroup.current?.focus({ preventScroll: true });
                        editor.liveTool.update(clip.id, { free: false });
                        change((current) =>
                          applyLiveArea(
                            current,
                            at,
                            fitLiveBox(frame, ratio),
                            false,
                            layout,
                            true,
                            'local'
                          )
                        );
                      }}
                    />
                  )}
                </>
              )}
            </ReviewDetails>
          )}
          {(picking || !visible.fullFrame) && (
            <ReviewDetails
              key={String(picking)}
              preferenceId={picking ? 'annotation.live.source' : 'annotation.live.output'}
              label={translate('gallery.videoReview.liveAdjust')}
              initiallyOpen={picking && keyedFields.length > 0}
            >
              {picking ? (
                <>
                  {field('sourceX')}
                  {field('sourceY')}
                  {field('sourceWidth')}
                  {field('sourceHeight')}
                </>
              ) : (
                <>
                  {field('x')}
                  {field('y')}
                  {field('width')}
                  {field('height')}
                  {field('rotation')}
                </>
              )}
            </ReviewDetails>
          )}
          {!picking && (
            <ReviewDetails
              preferenceId="annotation.live.style"
              label={translate('gallery.videoReview.liveStyle')}
              initiallyOpen
            >
              {field('opacity')}
              <LayerBlend {...layerProps} />
              {!visible.fullFrame && (
                <>
                  {field('radius')}
                  {field('shadow')}
                </>
              )}
              {fadeButton}
            </ReviewDetails>
          )}
          {mask}
        </>
      ) : privacy ? (
        <>
          {appearance}
          {geometry}
        </>
      ) : (
        <>
          {geometry}
          <ReviewInspectorColumn>
            {appearance}
            {mask}
          </ReviewInspectorColumn>
        </>
      )}
    </ReviewInspectorColumns>
  );
  const placement = (
    <ReviewInspectorColumns>
      <ReviewInspectorColumn>
        <ReviewDetails
          preferenceId={sample ? 'annotation.live.placement' : 'annotation.shape.placement'}
          label={translate('gallery.videoReview.clipLinks')}
          initiallyOpen
        >
          {trackField}
          {bindingField}
          {visibleToggle}
        </ReviewDetails>
        {alignment}
      </ReviewInspectorColumn>
      {!sample && !visible.fullFrame && (
        <ReviewDetails
          preferenceId="annotation.shape.position"
          label={translate('gallery.videoReview.annotationPlacement')}
          initiallyOpen
        >
          {field('x')}
          {field('y')}
          {field('rotation')}
        </ReviewDetails>
      )}
    </ReviewInspectorColumns>
  );
  const actions = reviewInspectorActions(
    <>
      <ReviewButton
        className={reviewTextButtonClassName}
        label={translate('gallery.videoReview.shapeFront')}
        disabled={disabled}
        onClick={() => editor.orderShape(clip.id, true)}
      >
        <BringToFront size={16} aria-hidden="true" />
        <span>{translate('gallery.videoReview.shapeFront')}</span>
      </ReviewButton>
      <ReviewButton
        className={reviewTextButtonClassName}
        label={translate('gallery.videoReview.shapeBack')}
        disabled={disabled}
        onClick={() => editor.orderShape(clip.id, false)}
      >
        <SendToBack size={16} aria-hidden="true" />
        <span>{translate('gallery.videoReview.shapeBack')}</span>
      </ReviewButton>
      <ReviewButton
        className={reviewTextButtonClassName}
        label={translate('gallery.videoReview.shapeSplit')}
        disabled={disabled || !clock || clock.elapsed <= 0 || clock.elapsed >= duration}
        onClick={() => editor.splitShape(clip.id, time)}
      >
        <Scissors size={16} aria-hidden="true" />
        <span>{translate('gallery.videoReview.shapeSplit')}</span>
      </ReviewButton>
      <ReviewButton
        selectionAction="duplicate"
        label={translate('gallery.videoReview.annotationDuplicate')}
        className={reviewTextButtonClassName}
        disabled={disabled}
        onClick={() => editor.duplicate(clip.id)}
      >
        <Copy size={16} aria-hidden="true" />
        <span>{translate('gallery.videoReview.annotationDuplicate')}</span>
      </ReviewButton>
      <ReviewButton
        selectionAction="delete"
        label={translate('gallery.videoReview.deleteSelected')}
        className={reviewDeleteButtonClassName}
        disabled={disabled}
        onClick={() => editor.remove(clip.id)}
      >
        <Trash2 size={16} aria-hidden="true" />
        <span>{translate('gallery.videoReview.deleteSelected')}</span>
      </ReviewButton>
    </>
  );
  return (
    <div data-ui="gallery.videoReview.shapeInspector">
      <ReviewInspectorSections
        sectionsOwnDisclosures
        secondColumnFrom="placement"
        sections={[
          {
            id: 'appearance',
            label: sample
              ? translate('gallery.videoReview.liftRegion')
              : translate('gallery.videoReview.liveStyle'),
            icon: graphicIcons[privacy?.mode ?? visible.kind],
            content,
          },
          {
            id: 'placement',
            label: translate('gallery.videoReview.annotationPlacement'),
            icon: Move,
            content: (
              <>
                {placement}
                {editor.previewLane?.textClips?.some((title) => title.parent?.id === clip.id) && (
                  <CopyGroup
                    clip={clip}
                    editor={editor}
                    segments={segments}
                    seek={seek}
                    busy={disabled}
                    start={copyStart}
                    onStartChange={setCopyStart}
                  />
                )}
              </>
            ),
          },
          {
            id: 'keys',
            label: translate('gallery.videoReview.focusPoints'),
            icon: Diamond,
            content: keyframePanel,
            allContent: (
              <ReviewDetails
                preferenceId={sample ? 'annotation.live.keys' : 'annotation.shape.keys'}
                label={translate('gallery.videoReview.focusPoints')}
                initiallyOpen={keyedFields.length > 0}
              >
                {keyframePanel}
              </ReviewDetails>
            ),
          },
          actions,
        ]}
      />
    </div>
  );
}
