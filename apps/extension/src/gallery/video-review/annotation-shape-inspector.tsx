import { graphicName } from './graphic-kind';
import {
  isLiveField,
  isConnector,
  graphicKinds,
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
import { useEffect, useLayoutEffect, useMemo, useState, useRef } from 'react';
import {
  Square,
  Circle,
  Minus,
  ArrowRight,
  ChartSpline,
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
  bindReviewGraphic,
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
  sampleRectangle,
  rectangleProperties,
  type RectangleValues,
} from '../../features/video/project/motion/rectangle';
import { translate } from '../../platform/i18n';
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
  reviewTimeLabel,
  reviewIconButtonClassName,
  reviewSelectFieldClassName,
  reviewTextButtonClassName,
  reviewDeleteButtonClassName,
} from './controls';
import {
  InspectorKeyframePanel,
  type InspectorKeyframeContentItem,
} from './inspector-keyframe-panel';
import { InspectorTimingBindingField } from './inspector-timing-binding-field';
import { ReviewInspectorSections, reviewInspectorActions } from './inspector-sections';
import type { ReviewKeyDragDraft } from './timeline-resize-guide';

type Field = keyof RectangleValues;
const ALL_PROPERTIES_SCOPE = 'all' as const;
type KeyframeScope = typeof ALL_PROPERTIES_SCOPE | Field;
type Props = {
  layout?: LiveLayout;
  resource?: Pick<LoadedReview, 'file' | 'session'>;
  clip: ReviewShapeClip;
  editor: ReturnType<typeof useReviewAnnotationEffects>;
  busy: boolean;
  time: number;
  advanced?: QuickEditAdvancedState;
  segments: readonly ReviewTimeSegment[];
  seek(time: number): void;
};
function names() {
  return {
    sourceX: translate('gallery.videoReview.sourceX'),
    sourceY: translate('gallery.videoReview.sourceY'),
    sourceWidth: translate('gallery.videoReview.sourceWidth'),
    sourceHeight: translate('gallery.videoReview.sourceHeight'),
    shadow: translate('gallery.videoReview.shadow'),
    x: translate('gallery.videoReview.annotationX'),
    y: translate('gallery.videoReview.annotationY'),
    width: translate('gallery.videoReview.annotationWidth'),
    height: translate('gallery.videoReview.annotationHeight'),
    opacity: translate('gallery.videoReview.shapeOpacity'),
    fill: translate('gallery.videoReview.shapeFill'),
    rotation: translate('gallery.videoReview.annotationRotation'),
    radius: translate('gallery.videoReview.key_cornerRadius'),
  };
}
function clearCurve(clip: ReviewShapeClip, name: Field, value: number | string) {
  const { keys: curves, ...base } = clip;
  const keys = { ...curves };
  delete keys[name];
  return { ...base, [name]: value, ...(Object.keys(keys).length ? { keys } : {}) };
}

function mapKeyTarget(
  at: number,
  slices: ReturnType<typeof projectReviewAnnotationTextClip>['slices']
): number | null {
  for (const slice of slices) {
    const rate = 'rate' in slice && typeof slice.rate === 'number' ? slice.rate : 1;
    const target = slice.start + (at - slice.offset) / rate;
    if (target >= slice.start && target <= slice.end) {
      return Math.min(target, slice.end - 1e-8 / Math.max(1, rate));
    }
  }
  return null;
}

const OVERVIEW_KEY_MERGE_EPSILON = 1e-3;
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
}: Pick<Props, 'clip' | 'editor' | 'segments' | 'seek' | 'busy'>) {
  const [start, setStart] = useState<number>();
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
        rangePresentation="field"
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
        onCommitValue={setStart}
      />
      <ReviewButton
        className={reviewTextButtonClassName}
        label={translate('gallery.videoReview.shapeGroupInsert')}
        disabled={busy}
        onClick={() => editor.copyGroup(clip.id, at, seek)}
      >
        {translate('gallery.videoReview.shapeGroupInsert')}
      </ReviewButton>
    </ReviewDetails>
  );
}
export function ReviewShapeInspector({
  clip,
  editor,
  busy,
  time,
  segments,
  advanced,
  seek,
  resource,
  layout = liveLayout({}),
}: Props) {
  const [chosen, setActive] = useState<KeyframeScope>(
    () => Object.keys(clip.keys ?? {}).find(isRectangleProperty) ?? 'opacity'
  );
  const visible = editor.previewLane?.shapeClips?.find((c) => c.id === clip.id) ?? clip;
  const labels = names();
  const connector = isConnector(visible.kind);
  if (connector) labels.fill = translate('gallery.videoReview.shapeInk');
  const live = visible.sourceX !== undefined;
  const modeGroup = useRef<HTMLDivElement>(null);
  const ratioGroup = useRef<HTMLDivElement>(null);
  const mode = useLiveTool(editor.liveTool, clip.id);
  const picking = !mode.blocked && !mode.place;
  const locked = (name: Field) =>
    visible.fullFrame && !isLiveField(name) && name !== 'fill' && name !== 'opacity';
  const availableFields = useMemo(() => {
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
  }, [visible.kind, visible.fullFrame, live, picking]);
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
  const frame = sampleRectangle(visible, visible, at);
  const change = (edit: (shape: ReviewShapeClip) => ReviewShapeClip) => {
    void editor.changeShape(clip.id, edit);
  };
  const keyAt = (name: Field) => editablePropertyKey(visible.keys?.[name], at);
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
      return applyLiveArea(current, at, next, source, layout, !mode.free);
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
    const label = labels[name];
    const rule = rectangleProperties[name];
    const unit =
      rule === rectangleProperties.rotation
        ? 'deg'
        : rule === rectangleProperties.radius
          ? 'px'
          : '%';
    const scale = unit === '%' ? 100 : 1;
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
            value={frame.fill}
            onChange={(value) => {
              const color = normalizePaintColor(value);
              if (color) change((current) => setValue(current, name, color));
            }}
          />
        ) : (
          <AnnotationNumeric
            editor={editor}
            id={clip.id}
            label={label}
            disabled={blocked}
            value={frame[name]! * scale}
            unit={unit}
            min={rectangleProperties[name].min * scale}
            max={rectangleProperties[name].max * scale}
            step={rectangleProperties[name].step * scale}
            patch={(value) => setValue(clip, name, value / scale)}
          />
        )}
      </div>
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
  const [graphOpen, openGraph] = useState(false);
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
          JSON.stringify(current) === JSON.stringify(clip)
            ? changeRectangleKey(current, activeField, key.id, { ...key, at })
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
      const target = mapKeyTarget(key.at, slices);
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
  }, [clip, channel, segments, active, duration]);
  const overviewLabelKey = keyedFields.map((name) => labels[name]).join('\0');
  const allOverviewBuckets = useMemo(() => {
    if (keyedFields.length === 0) return [];
    const fieldLabelsByIndex = overviewLabelKey.split('\0');
    const labelByField = new Map(
      keyedFields.map((name, index) => [name, fieldLabelsByIndex[index] ?? name])
    );
    const { slices } = projectReviewAnnotationTextClip(clip, segments);
    const buckets: {
      at: number;
      target: number;
      firstField: Field;
      firstKeyId: string;
      fields: Field[];
      fieldLabels: string[];
    }[] = [];
    for (const fieldName of keyedFields) {
      const keys = clip.keys?.[fieldName];
      if (!keys?.length) continue;
      const fieldLabel = labelByField.get(fieldName) ?? fieldName;
      for (const key of keys) {
        const target = mapKeyTarget(key.at, slices);
        if (target === null) continue;
        const existing = buckets.find(
          (bucket) => Math.abs(bucket.at - key.at) < OVERVIEW_KEY_MERGE_EPSILON
        );
        if (existing) {
          if (!existing.fields.includes(fieldName)) {
            existing.fields.push(fieldName);
            existing.fieldLabels.push(fieldLabel);
          }
        } else {
          buckets.push({
            at: key.at,
            target,
            firstField: fieldName,
            firstKeyId: key.id,
            fields: [fieldName],
            fieldLabels: [fieldLabel],
          });
        }
      }
    }
    return buckets.sort((a, b) => a.at - b.at);
  }, [clip, keyedFields, segments, overviewLabelKey]);
  const overviewPoints = useMemo(() => {
    const filtered = active
      ? allOverviewBuckets.filter(
          (bucket) =>
            !points.some((point) => Math.abs(point.at - bucket.at) < OVERVIEW_KEY_MERGE_EPSILON)
        )
      : allOverviewBuckets;
    return filtered.map((bucket) => ({
      id: `overview:${bucket.fields.join(',')}:${bucket.firstKeyId}`,
      at: bucket.at,
      target: bucket.target,
      label: bucket.fieldLabels.join(', ') + ' · ' + bucket.at.toFixed(1),
      activate() {
        if (!active) return;
        openGraph(false);
        setActive(bucket.firstField);
        setExpanded(true);
      },
    }));
  }, [allOverviewBuckets, active, points]);
  const activeClock = !!clock;
  const speed = useMemo(() => {
    if (!active || !graphOpen || !selected || disabled || !activeClock || !channel) return;
    const outgoing = channel.find((k) => k.at > selected.at);
    const value = keySpeed(selected);
    if (!value || !outgoing) return;
    return {
      name: curveLabel,
      from: selected.at,
      to: outgoing.at,
      speed: value,
      close: () => openGraph(false),
      commit(speed: import('@sniptale/runtime-contracts/video/rectangle').KeySpeed) {
        void curveActions.current.editor.changeShape(clip.id, (current) =>
          JSON.stringify(current) === JSON.stringify(clip)
            ? editRectangleKeys(current, [
                { property: active, at: selected.at, value: selected.value, speed },
              ])
            : current
        );
      },
    };
  }, [graphOpen, selected, disabled, activeClock, channel, clip, active, curveLabel]);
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
          const sampled = sampleRectangle(current, current, targetAt);
          const value = sampled[targetProperty];
          if (value === undefined) return current;
          return editRectangleKeys(current, [{ property: targetProperty, at: targetAt, value }]);
        },
        () => {
          if (targetProperty !== active) openGraph(false);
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
        speed,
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
    speed,
  ]);
  const recordedAtTime = keyedFields.filter((name) => Boolean(keyAt(name)));
  const currentOverviewPoint =
    recordedAtTime.length > 0
      ? allOverviewBuckets.find((bucket) =>
          recordedAtTime.some((name) => {
            const key = keyAt(name);
            return key !== undefined && Math.abs(bucket.at - key.at) < OVERVIEW_KEY_MERGE_EPSILON;
          })
        )
      : undefined;
  const navPoints: readonly { at: number; target: number }[] = active ? points : allOverviewBuckets;
  const navAnchor = active ? (selected?.at ?? at) : (currentOverviewPoint?.at ?? at);
  const prev = navPoints.findLast((p) => p.at < navAnchor);
  const next = navPoints.find((p) => p.at > navAnchor);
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
            openGraph(false);
            setActive(name);
            setExpanded(true);
          },
        };
      });
  const contentsEmptyText = active
    ? curve?.length
      ? translate('gallery.videoReview.shapeBetween')
      : translate('gallery.videoReview.keyframeNoKeys')
    : allOverviewBuckets.length > 0
      ? translate('gallery.videoReview.keyframeNoneAtTime')
      : translate('gallery.videoReview.keyframeNoKeys');
  const keyframePanel = (
    <InspectorKeyframePanel
      timeText={reviewTimeLabel(at)}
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
            openGraph(false);
            setActive(ALL_PROPERTIES_SCOPE);
            setExpanded(true);
            return;
          }
          if (!isRectangleProperty(nextScope)) return;
          if (nextScope !== active) openGraph(false);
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
              {translate('gallery.videoReview.snapBeat')} · {snap.result.toFixed(1)}
            </ReviewButton>
          )}
          {selected && next && (
            <fieldset disabled={disabled} className="min-w-0">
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
              {selected.transition !== 'hold' && (
                <ReviewButton
                  className={
                    reviewTextButtonClassName +
                    ' aria-expanded:bg-[var(--sniptale-color-surface-active)]'
                  }
                  label={translate('gallery.videoReview.keySpeedGraph')}
                  aria-expanded={!!speed && show}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && speed) {
                      e.stopPropagation();
                      openGraph(false);
                    }
                  }}
                  disabled={!clock}
                  onClick={() => {
                    setExpanded(true);
                    openGraph(!(speed && show));
                  }}
                >
                  <ChartSpline size={14} />
                  {translate('gallery.videoReview.keySpeedGraph')}
                </ReviewButton>
              )}
            </fieldset>
          )}
          <ReviewButton
            label={translate('gallery.videoReview.shapeClear')}
            className={reviewTextButtonClassName}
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
  const full = (
    <ToggleField
      presentation="segments"
      allowSwitchFallback={false}
      label={translate('gallery.videoReview.shapeFull')}
      disabled={disabled}
      value={visible.fullFrame}
      onChange={(fullFrame) => change((current) => ({ ...current, fullFrame }))}
    />
  );
  const fadeButton = !visible.keys?.opacity && (
    <ReviewButton
      className={reviewTextButtonClassName}
      label={translate('gallery.videoReview.shapeFade')}
      disabled={disabled}
      onClick={fade}
    />
  );
  const sample = live ? liveSample(frame) : null;
  const fitted = sample && constrainSample(sample, layout);
  const ratio = sample ? (layout.aspect * sample.width) / sample.height : 1;
  const bindingField = (
    <InspectorTimingBindingField
      disabled={disabled || !segments?.length}
      value={visible.binding ?? 'recording'}
      onChange={(binding) =>
        change((current) => bindReviewGraphic(current, binding, segments ?? []))
      }
    />
  );
  const content = (
    <>
      {sample ? (
        <>
          <div
            ref={modeGroup}
            role="group"
            tabIndex={-1}
            aria-label={translate('gallery.videoReview.liftRegion')}
          >
            <SegmentedRow<'pick' | 'place'>
              columns={2}
              ariaLabel={translate('gallery.videoReview.liftRegion')}
              value={picking ? 'pick' : 'place'}
              options={[
                {
                  value: 'pick',
                  label: translate('gallery.videoReview.sourceRegion'),
                  disabled: disabled || mode.blocked,
                },
                { value: 'place', label: translate('gallery.videoReview.regionBox'), disabled },
              ]}
              onChange={(value) => editor.liveTool.update(clip.id, { place: value === 'place' })}
            />
          </div>
          {mode.blocked && (
            <div role="status" className="text-xs">
              {translate('gallery.videoReview.followProtected')}
            </div>
          )}
          {keyframePanel}
          {picking ? (
            <>
              {fitted && liveAxes.some((axis) => fitted[axis] !== sample[axis]) && (
                <ReviewButton
                  label={translate('gallery.videoReview.liveFit')}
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
            </>
          ) : (
            <>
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
                    patch={(value) => setValue(clip, 'width', value / 100)}
                  />
                  <div
                    ref={ratioGroup}
                    role="group"
                    tabIndex={-1}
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
                      disabled={disabled || !clock}
                      onClick={() => {
                        // Reset disappears on success. Keep shortcuts inside the editor.
                        ratioGroup.current?.focus({ preventScroll: true });
                        editor.liveTool.update(clip.id, { free: false });
                        change((current) =>
                          applyLiveArea(current, at, fitLiveBox(frame, ratio), false, layout, true)
                        );
                      }}
                    />
                  )}
                </>
              )}
              <ReviewDetails
                preferenceId="annotation.live.style"
                label={translate('gallery.videoReview.liveStyle')}
              >
                {field('opacity')}
                {!visible.fullFrame && (
                  <>
                    {field('radius')}
                    {field('shadow')}
                  </>
                )}
                {fadeButton}
              </ReviewDetails>
            </>
          )}
          {(picking || !visible.fullFrame) && (
            <ReviewDetails
              key={String(picking)}
              preferenceId={picking ? 'annotation.live.source' : 'annotation.live.output'}
              label={translate('gallery.videoReview.liveAdjust')}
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
          <ReviewDetails
            preferenceId="annotation.live.placement"
            label={translate('gallery.videoReview.annotationPlacement')}
          >
            {bindingField}
          </ReviewDetails>
        </>
      ) : (
        <>
          {keyframePanel}
          <SegmentedRow
            ariaLabel={translate('gallery.videoReview.shapeType')}
            columns={4}
            value={visible.kind}
            options={graphicKinds.map((kind) => {
              const Icon = { rectangle: Square, ellipse: Circle, line: Minus, arrow: ArrowRight }[
                kind
              ];
              return {
                value: kind,
                icon: <Icon size={16} />,
                label: graphicName(kind),
                disabled: disabled || visible.fullFrame,
              };
            })}
            onChange={(kind) => change((current) => switchReviewShape(current, kind))}
          />
          {visible.kind === 'rectangle' && full}
          {field('fill')}
          {connector && (
            <AnnotationNumeric
              editor={editor}
              id={clip.id}
              label={translate('videoEditor.sidebar.strokeWidthLabel')}
              value={visible.strokeWidth ?? connectorWidth.initial}
              min={connectorWidth.min}
              max={connectorWidth.max}
              step={1}
              unit="px"
              disabled={disabled}
              patch={(strokeWidth) => ({ ...visible, strokeWidth })}
            />
          )}
          {field('opacity')}
          {!visible.fullFrame && (
            <>
              {field('width')}
              {field('height')}
            </>
          )}
          {fadeButton}
          <ReviewDetails
            preferenceId="annotation.shape.placement"
            label={translate('gallery.videoReview.annotationPlacement')}
          >
            {bindingField}
            {!visible.fullFrame && (
              <>
                {field('x')}
                {field('y')}
                {field('rotation')}
                {visible.kind === 'rectangle' && field('radius')}
              </>
            )}
          </ReviewDetails>
        </>
      )}
      {editor.previewLane?.textClips?.some((title) => title.parent?.id === clip.id) && (
        <CopyGroup
          key={clip.id}
          clip={clip}
          editor={editor}
          segments={segments}
          seek={seek}
          busy={disabled}
        />
      )}
      <ToggleField
        presentation="segments"
        allowSwitchFallback={false}
        label={translate('gallery.videoReview.shapeVisible')}
        value={clip.enabled}
        disabled={disabled}
        onChange={(enabled) => change((current) => ({ ...current, enabled }))}
      />
    </>
  );
  const actions = reviewInspectorActions(
    <>
      <ReviewButton
        className={reviewIconButtonClassName}
        label={translate('gallery.videoReview.shapeFront')}
        disabled={disabled}
        onClick={() => editor.orderShape(clip.id, true)}
      >
        <BringToFront size={16} />
        <span>{translate('gallery.videoReview.shapeFront')}</span>
      </ReviewButton>
      <ReviewButton
        className={reviewIconButtonClassName}
        label={translate('gallery.videoReview.shapeBack')}
        disabled={disabled}
        onClick={() => editor.orderShape(clip.id, false)}
      >
        <SendToBack size={16} />
        <span>{translate('gallery.videoReview.shapeBack')}</span>
      </ReviewButton>
      <ReviewButton
        className={reviewIconButtonClassName}
        label={translate('gallery.videoReview.shapeSplit')}
        disabled={disabled || !clock || clock.elapsed <= 0 || clock.elapsed >= duration}
        onClick={() => editor.splitShape(clip.id, time)}
      >
        <Scissors size={16} />
        <span>{translate('gallery.videoReview.shapeSplit')}</span>
      </ReviewButton>
      <ReviewButton
        selectionAction="duplicate"
        label={translate('gallery.videoReview.annotationDuplicate')}
        className={reviewIconButtonClassName}
        disabled={disabled}
        onClick={() => editor.duplicate(clip.id)}
      >
        <Copy size={16} />
        <span>{translate('gallery.videoReview.annotationDuplicate')}</span>
      </ReviewButton>
      <ReviewButton
        selectionAction="delete"
        label={translate('gallery.videoReview.deleteSelected')}
        className={reviewDeleteButtonClassName}
        disabled={disabled}
        onClick={() => editor.remove(clip.id)}
      >
        <Trash2 size={16} />
        <span>{translate('gallery.videoReview.deleteSelected')}</span>
      </ReviewButton>
    </>
  );
  return (
    <div data-ui="gallery.videoReview.shapeInspector">
      {editor.failure && (
        <div className="review-inspector-notice" role="alert">
          {editor.failure === 'groupRange'
            ? translate('gallery.videoReview.shapeGroupRange')
            : editor.failure === 'groupOverlap'
              ? translate('gallery.videoReview.shapeGroupOverlap')
              : translate('gallery.videoReview.annotationEditFailed')}
          {editor.failure !== 'groupRange' && editor.failure !== 'groupOverlap' && (
            <ReviewButton
              label={translate('gallery.videoReview.retry')}
              disabled={editor.pending}
              onClick={editor.retry}
            />
          )}
        </div>
      )}
      <ReviewInspectorSections
        sections={[
          {
            id: 'rectangle',
            label:
              clip.sourceX !== undefined
                ? translate('gallery.videoReview.liftRegion')
                : graphicName(clip.kind),
            icon: { rectangle: Square, ellipse: Circle, line: Minus, arrow: ArrowRight }[clip.kind],
            content,
          },
          actions,
        ]}
      />
    </div>
  );
}
