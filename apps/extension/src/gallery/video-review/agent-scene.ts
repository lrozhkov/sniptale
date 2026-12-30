import { readSpeedRamps } from '../../features/video/review/speed-ramp-storage';
import { motionRateAt } from '../../features/video/review/speed-ramp';
import type { ReviewTimeSegment } from '../../features/video/review/time-segment';
import { windowGeometry } from '../../composition/video-review/sequence-framing-geometry';
import {
  invertQuickEditProjection,
  projectQuickEditPoint,
} from '../../features/video/composition/motion/spatial-geometry';
import { projectReviewFocusGroups } from '../../features/video/review/focus-edits';
import { projectReviewVoiceover } from '../../features/video/review/voiceover-edits';
import { address } from '../../features/video/review/agent-objects';
import { liveSourceRect } from '../../features/video/project/motion/live-region';
import { reviewGraphicsAt } from '../../features/video/composition/draw/annotation-graphics';
import { sampleQuickEditWindow } from '../../features/video/review/advanced/scene';
import { backgroundValues } from '../../features/video/project/scene/background-keys';
import {
  graphicAttachment,
  type ReviewShapeClip,
} from '../../features/video/review/annotation-effects/types';
import { reviewShapeAt } from '../../features/video/review/annotation-effects/shape';
import { parseReviewAnnotationEffects } from '../../features/video/review/annotation-effects/validation';
import { lockedReviewChange } from '../../features/video/review/advanced/track-controls';
import { createReviewAdvancedContentOperation } from '../../features/video/review/document';
import type { ReviewOperation } from '../../features/video/review/types';
import { videoItemOwner } from '../../features/video/review/montage/links';
import { layerContent } from '../../features/video/review/montage/layer-content';
import { editSequenceVisuals } from '../../features/video/review/montage/materials';
import { reviewExportTimeline } from '../../workflows/video-review/export-lifecycle';
import { prepareSequenceExecution } from '../../workflows/video-review/sequence-frames';
import {
  editGraphicFrame,
  graphicFrame,
  moveGraphicFrame,
} from '../../composition/video-review/graphic-frame';
import { applyGraphicPoses, frameTransform } from '../../composition/video-review/graphic-pose';
import { graphicPlane } from '../../composition/video-review/sequence-overlay';
import { addressableTrack } from './agent-sequence-edit';
import { effectiveSequence } from '../../features/video/review/montage/output';
import { spanSegments } from '../../features/video/review/montage/clock';
import {
  reviewSegmentAtResult,
  reviewSegmentSourceTime,
} from '../../features/video/review/timeline';
import {
  appliedReviewMotion,
  resolveQuickEditEffectiveState,
} from '../../features/video/review/advanced/effective';
import {
  projectQuickEditSourceStyles,
  resolveQuickEditSourceStyleSliceAtTime,
} from '../../features/video/review/advanced/source-style';
import {
  computeQuickEditSceneCamera,
  computeQuickEditSceneLayout,
  computeQuickEditSceneSize,
  computeQuickEditVisibleSourceRect,
  evaluateQuickEditCameraAtTime,
} from '../../features/video/review/advanced/scene';
import {
  quickEditFocusType,
  resolveQuickEditActiveFocusRegions,
} from '../../features/video/review/advanced/focus-layout';
import {
  activeReviewAnnotationSlice,
  projectReviewAnnotationEffect,
  projectReviewAnnotationTextClip,
  resolveReviewAnnotationTextTime,
} from '../../features/video/review/annotation-effects/timing';
import { projectReviewTextFragment } from '../../features/video/review/text-projection';
import {
  buildQuickEditAudioPlan,
  planQuickEditClipPlayback,
} from '../../features/video/review/advanced/audio-plan';
import { originalAudioGainAt } from '../../features/video/review/advanced/original-audio';
import {
  createReviewAnnotationGeometry,
  reviewAnnotationTextAttachment,
  reviewAnnotationTextSelectionCorners,
  type ReviewAnnotationGeometry,
} from '../../composition/video-review/annotation-effects-geometry';
import type { OutputContext } from './agent-output';

type State = ReturnType<OutputContext['resource']['session']['getSnapshot']>;
type Effective = ReturnType<typeof resolveQuickEditEffectiveState>;
type Timeline = ReturnType<typeof reviewExportTimeline>;

function projectedBox(
  box: Parameters<typeof reviewAnnotationTextSelectionCorners>[0],
  space: 'viewport' | 'content',
  geometry: ReviewAnnotationGeometry | null
) {
  if (!geometry) return null;
  if (space === 'viewport' && !box.rotation && !geometry.layer)
    return { x: box.x, y: box.y, width: box.width, height: box.height };
  const width = box.width * geometry[space].width;
  const height = box.height * geometry[space].height;
  const points = reviewAnnotationTextSelectionCorners(
    box,
    { x: -width / 2, y: -height / 2, width, height },
    space,
    geometry
  );
  if (!points) return null;
  const { layer } = geometry;
  if (layer) {
    for (const [index, corner] of points.entries()) {
      const projected = projectQuickEditPoint(layer.matrix, corner);
      if (!projected) return null;
      points[index] = projected;
    }
  }
  const viewport = layer?.stage ?? geometry.viewport;
  const xs = points.map((point) => point.x / viewport.width);
  const ys = points.map((point) => point.y / viewport.height);
  const x = Math.min(...xs),
    y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

function overlays(
  effective: Effective,
  { fullMap }: Timeline,
  at: number,
  geometry: ReviewAnnotationGeometry | null,
  layout: ReturnType<typeof computeQuickEditSceneLayout>,
  execution?: ReturnType<typeof inspectionExecution>
) {
  const annotations = effective.annotationEffects;
  const graphics = annotations
    ? reviewGraphicsAt(annotations, at, fullMap, geometry?.viewport)
    : [];
  const titles = graphics.flatMap((clip) =>
    !('kind' in clip) &&
    clip.enabled &&
    clip.text.trim() &&
    resolveReviewAnnotationTextTime(clip, at, fullMap)
      ? [
          {
            id: clip.id,
            kind: 'title',
            order: clip.order,
            space: reviewAnnotationTextAttachment(clip),
            box: { ...clip.transform },
            text: clip.text,
          },
        ]
      : []
  );
  const effects = (annotations?.instances ?? []).flatMap((clip) =>
    clip.enabled && activeReviewAnnotationSlice(projectReviewAnnotationEffect(clip, fullMap), at)
      ? [
          {
            id: clip.id,
            kind: 'annotation',
            order: clip.order,
            space: clip.attachment,
            box: { ...clip.transform },
          },
        ]
      : []
  );
  const captions = (effective.text?.fragments ?? []).flatMap((clip) =>
    clip.showInVideo &&
    clip.text.trim() &&
    projectReviewTextFragment(clip, fullMap).ranges.some(
      (range) => range.start <= at && at < range.end
    )
      ? [{ id: clip.id, text: clip.text }]
      : []
  );
  const planes = new Map<string, ReviewAnnotationGeometry | undefined>();
  const shapes = (annotations?.shapeClips ?? []).flatMap((clip) => {
    const frame = reviewShapeAt(clip, at, fullMap);
    if (!frame) return [];
    const graphicTrack =
      clip.privacy && execution
        ? (clip.graphicTrack ?? videoItemOwner(execution.sequence, 'shape', clip.id))
        : undefined;
    if (graphicTrack && execution && geometry) {
      if (!planes.has(graphicTrack))
        planes.set(graphicTrack, graphicPlane(execution, at, geometry, graphicTrack));
      if (!planes.get(graphicTrack)) return [];
    }
    const { x, y, width, height, rotation, opacity, fill, radius } = frame;
    return [
      {
        id: clip.id,
        kind: clip.kind,
        ...(clip.strokeWidth === undefined ? {} : { strokeWidth: clip.strokeWidth }),
        order: clip.order,
        space: graphicAttachment(clip),
        ...(clip.privacy ? { privacy: { ...clip.privacy } } : {}),
        ...(graphicTrack ? { graphicTrack } : {}),
        box: { x, y, width, height, rotation: (rotation * Math.PI) / 180 },
        opacity,
        ...(frame.sourceX === undefined
          ? { fill }
          : {
              source: {
                x: frame.sourceX,
                y: frame.sourceY,
                width: frame.sourceWidth,
                height: frame.sourceHeight,
              },
              shadow: frame.shadow,
              ...(!geometry || !liveSourceRect(frame, geometry.content, layout.sourceCrop)
                ? { unavailable: 'outside-crop' }
                : {}),
            }),
        radius,
      },
    ];
  });
  type Layer = ((typeof effects)[number] | (typeof titles)[number] | (typeof shapes)[number]) &
    Pick<ReviewShapeClip, 'privacy' | 'graphicTrack'>;
  const layers: Layer[] = [...effects, ...titles, ...shapes];
  const phase = (layer: Layer) => (layer.privacy ? (layer.privacy.mode === 'blur' ? 0 : 1) : 2);
  const ordered = layers
    .sort((a, b) => phase(a) - phase(b) || a.order - b.order)
    .map((layer) => ({
      ...layer,
      viewportBox: projectedBox(
        layer.box,
        layer.space,
        layer.graphicTrack ? (planes.get(layer.graphicTrack) ?? null) : geometry
      ),
    }));
  return { layers: ordered, captions };
}

function mix(effective: Effective, { audioMap, fullMap, effectiveEdits }: Timeline, at: number) {
  const segment = reviewSegmentAtResult(audioMap ?? fullMap, at);
  const sourceGain =
    segment && segment.kind !== 'freeze'
      ? originalAudioGainAt(
          effective.originalAudio,
          reviewSegmentSourceTime(segment, at),
          effectiveEdits
        )
      : 0;
  const active = (clip: Effective['music'][number]) =>
    clip.timelineStart <= at && at < clip.timelineStart + clip.duration;
  const entries = buildQuickEditAudioPlan({
    music: effective.music.filter(active),
    voiceover: effective.voiceover.filter(active),
  });
  return {
    sourceGain,
    audio: entries.map((entry) => ({
      id: entry.clipId,
      lane: entry.lane,
      role: entry.role ?? entry.lane,
      gain:
        planQuickEditClipPlayback({ entry, outputTime: at, audioNow: 0 })?.envelope[0]?.[1] ?? 0,
    })),
  };
}

type SceneWarning = { code: string; ids: string[] };

// Check the four extreme pixel centers. A projected window is convex before clipping.
function exposesEdge({ clip, viewport }: ReviewAnnotationGeometry) {
  const { rect, projection } = clip;
  const inverse = invertQuickEditProjection(projection);
  if (!inverse) return true;
  for (const x of [0.5, viewport.width - 0.5]) {
    for (const y of [0.5, viewport.height - 0.5]) {
      const point = projectQuickEditPoint(inverse, { x, y });
      if (
        !point ||
        point.x < rect.x ||
        point.y < rect.y ||
        point.x > rect.x + rect.width ||
        point.y > rect.y + rect.height
      )
        return true;
    }
  }
  return false;
}

function inspectionExecution(state: State, sequence: NonNullable<State['document']['sequence']>) {
  const { advancedContent } = state.document;
  const { workspace } = state.snapshot;
  const { ui } = workspace.advanced;
  return prepareSequenceExecution(
    sequence,
    workspace.source,
    {
      // The inspector resolves the projection from authored data without opening media.
      read(): never {
        throw new Error('source-unavailable');
      },
    },
    layerContent(advancedContent, ui),
    workspace.effectSnapshots,
    ui
  );
}

function instantaneousRate(segment: ReviewTimeSegment, time: number) {
  const { ramp } = segment;
  if (!ramp) return segment.rate;
  const elapsed = Math.max(0, Math.min(time - segment.resultStart, ramp.duration));
  return motionRateAt(ramp.profile, Math.min(ramp.profile.seconds, ramp.offset + elapsed));
}

function videoWindows(execution: ReturnType<typeof inspectionExecution>, at: number) {
  const { canvas, projection } = execution;
  return projection.frameAt(at).layers.flatMap((layer) => {
    const sides = layer.join
      ? [
          { sample: layer.join.left, side: 'left' as const },
          { sample: layer.join.right, side: 'right' as const },
        ]
      : [{ sample: layer, side: undefined }];
    return sides.map(({ sample, side }) => {
      const { panel, layout, rect } = windowGeometry(canvas, { ...layer, ...sample });
      const cell = {
        x: panel.x / canvas.width,
        y: panel.y / canvas.height,
        width: panel.width / canvas.width,
        height: panel.height / canvas.height,
      };
      return {
        trackId: layer.trackId,
        clipId: sample.clip.id,
        sourceId: sample.source.id,
        sourceTime: sample.address.sourceTime,
        rate: instantaneousRate(sample.segment, sample.time),
        ...(side && { side }),
        fit:
          sample.clip.framing?.fit ??
          layer.element?.fit ??
          (layer.decoration ? ('cover' as const) : ('contain' as const)),
        cell,
        window: rect,
        visibleSource: layout.sourceCrop ?? { x: 0, y: 0, width: 1, height: 1 },
      };
    });
  });
}

/** Build clocks and the effective scene once per request. Never subscribe to playback. */
function sceneProjection(state: State, context?: OutputContext) {
  const { workspace } = state.snapshot;
  const { source } = workspace;
  const timeline = reviewExportTimeline(state.document, workspace.advanced.ui, source.duration);
  const { fullMap, advanced } = timeline;
  const sequence =
    state.document.sequence &&
    effectiveSequence(state.document.sequence, workspace.advanced.ui.mode);
  const execution = sequence && inspectionExecution(state, sequence);
  const physical =
    sequence &&
    addressableTrack(sequence)?.clips.flatMap((clip) => (clip.cut ? [] : spanSegments(clip)));

  const effective = resolveQuickEditEffectiveState(
    advanced,
    {
      source,
      facts: context?.resource.telemetry ?? null,
    },
    state.document.sequence
  );
  const styles = projectQuickEditSourceStyles(effective.sourceStyles, fullMap, effective);
  const frameAt = (at: number) => {
    const segment = reviewSegmentAtResult(fullMap, at);
    if (!segment) throw new Error('invalid-time');
    const sample = (physical && reviewSegmentAtResult(physical, at)) || segment;
    const style = resolveQuickEditSourceStyleSliceAtTime(styles, at);
    const { background: authored, windowHeader } = style?.appearance ?? effective;
    const background = sampleQuickEditWindow(authored, at);
    const base = {
      source: execution?.canvas ?? source,
      canvas: effective.canvas,
      background,
      windowHeader,
    };
    const output = computeQuickEditSceneSize(base);
    const camera = evaluateQuickEditCameraAtTime(effective.zoomRegions, at, { ...base, output });
    const layout = computeQuickEditSceneLayout({ ...base, output, camera });
    return { sample, style, base, output, camera, layout };
  };
  return { timeline, effective, frameAt, execution };
}

function sceneReader(state: State, version: string, context?: OutputContext) {
  const { workspace } = state.snapshot;
  const { timeline, effective, frameAt, execution } = sceneProjection(state, context);
  const { fullMap } = timeline;
  const read = (at: number, warnings?: SceneWarning[]) => {
    const { sample, style, base, output, camera, layout } = frameAt(at);
    const { background } = base;
    const sampled =
      background.enabled && background.motion?.keys ? backgroundValues(background, at) : undefined;
    const { x, y, width, height } = computeQuickEditSceneCamera(layout, background).windowClip;
    const focus = resolveQuickEditActiveFocusRegions(effective.zoomRegions)
      .filter((region) => region.start <= at && at < region.end)
      .map((region) => ({ id: region.id, family: quickEditFocusType(region) }));
    const checkEdges = warnings && camera.spatial && !background.enabled;
    const geometry =
      effective.annotationEffects || checkEdges
        ? createReviewAnnotationGeometry({ ...base, output, camera })
        : null;
    if (checkEdges && geometry && exposesEdge(geometry)) {
      warnings.push({
        code: 'uncovered-edge',
        ids: focus.filter((region) => region.family === '3d').map((region) => region.id),
      });
    }
    return {
      version,
      projectId: workspace.aggregateId,
      dirty: state.dirty,
      resultDuration: fullMap.at(-1)!.resultEnd,
      scene: {
        at,
        sourceTime: reviewSegmentSourceTime(sample, at),
        segment: sample.kind,
        rate: instantaneousRate(sample, at),
        ...(sampled ? { background: sampled } : {}),
        width: output.width,
        height: output.height,
        ...(style ? { styleId: style.styleId } : {}),
        camera: structuredClone(camera),
        window: {
          x: x / output.width,
          y: y / output.height,
          width: width / output.width,
          height: height / output.height,
        },
        visibleSource: computeQuickEditVisibleSourceRect(layout, background, output),
        ...(execution && { videos: videoWindows(execution, at) }),
        focus,
        ...overlays(effective, timeline, at, geometry, layout, execution),
        ...mix(effective, timeline, at),
      },
    };
  };
  return { read, effective, timeline };
}

export function inspectScene(state: State, version: string, at: number, context?: OutputContext) {
  return sceneReader(state, version, context).read(at);
}

/** A legacy graphic can omit graphicTrack. Its saved position binding owns the plane. */
function groupGeometry(
  state: State,
  members: ReadonlySet<string>,
  at: number,
  outer: ReviewAnnotationGeometry
) {
  const { sequence, advancedContent } = state.document;
  const lane = advancedContent.annotationEffects!;
  const canvas = [...lane.instances, ...(lane.shapeClips ?? []), ...(lane.textClips ?? [])].some(
    (item) => members.has(item.id) && item.graphicTrack === null
  );
  if (canvas && lane.canvasGraphics?.locked) throw new Error('track-locked');
  if (!sequence) return outer;
  const owners = new Set<string | null>();
  const placed = new Set<string>();
  for (const track of sequence.tracks) {
    for (const parent of [track, ...track.clips]) {
      for (const link of parent.bindings ?? []) {
        if (
          !members.has(link.itemId) ||
          (link.kind !== 'shape' && link.kind !== 'label' && link.kind !== 'effect')
        )
          continue;
        placed.add(link.itemId);
        owners.add(link.position === 'layer' ? (link.positionTrackId ?? track.id) : null);
      }
    }
  }
  if (canvas || placed.size < members.size) owners.add(null);
  if (owners.size !== 1) throw new Error('ambiguous-object');
  const [owner] = owners;
  if (owner === null) return outer;
  const track = sequence.tracks.find((entry) => entry.id === owner);
  if (track?.locked) throw new Error('track-locked');
  if (!track?.visible) throw new Error('inactive-group');
  const execution = inspectionExecution(state, sequence);
  const layers = execution.projection
    .frameAt(at)
    .layers.filter((item) => item.trackId === track.id);
  if (layers.length > 1) throw new Error('ambiguous-object');
  const geometry = graphicPlane(execution, at, outer, track.id);
  if (!geometry) throw new Error('inactive-group');
  return geometry;
}

export function planGraphicTransform(
  state: State,
  edit: {
    groupId: string;
    at: number;
    x?: number | undefined;
    y?: number | undefined;
    scale?: number | undefined;
    rotation?: number | undefined;
  },
  context?: OutputContext
): ReviewOperation {
  const { advancedContent: before, sequence } = state.document;
  const groups = (before.annotationEffects?.graphicGroups ?? []).filter(
    ({ id }) =>
      edit.groupId === id ||
      edit.groupId === address(['annotationEffects', 'graphicGroups', '@' + id])
  );
  const [group] = groups;
  if (!group) throw new Error('missing-item');
  if (groups.length !== 1) throw new Error('ambiguous-object');
  const { timeline, effective, frameAt } = sceneProjection(state, context);
  const { base, output, camera, layout } = frameAt(edit.at);
  const outer = createReviewAnnotationGeometry({ ...base, output, camera });
  if (!outer) throw new Error('inactive-group');
  const members = new Set(group.members);
  const geometry = groupGeometry(state, members, edit.at, outer);
  const active = overlays(effective, timeline, edit.at, geometry, layout).layers.find((item) =>
    members.has(item.id)
  );
  if (!active) throw new Error('inactive-group');
  const plane = geometry[active.space];
  const after = editSequenceVisuals(sequence, before, (projected) => {
    const lane = projected.annotationEffects!;
    const frame = graphicFrame(lane, [
      { id: group.members[0]!, members: group.members, plane, box: group },
    ]);
    if (!frame) throw new Error('invalid-transform');
    const oriented = editGraphicFrame(frame, {
      scale: edit.scale ?? group.scale,
      rotation: edit.rotation ?? group.rotation,
    });
    const x = (edit.x ?? group.x) - group.x;
    const y = (edit.y ?? group.y) - group.y;
    const next =
      oriented && (x !== 0 || y !== 0)
        ? moveGraphicFrame(oriented, { x: x * plane.width, y: y * plane.height })
        : oriented;
    if (!next) throw new Error('invalid-transform');
    const change = { plane, outer: frameTransform(frame, next), persistent: true };
    const annotationEffects = applyGraphicPoses(
      lane,
      new Map(group.members.map((id) => [id, change])),
      { time: edit.at, segments: timeline.fullMap }
    );
    if (!annotationEffects) throw new Error('invalid-transform');
    return { ...projected, annotationEffects };
  });
  if (!parseReviewAnnotationEffects(after.annotationEffects, undefined, readSpeedRamps))
    throw new Error('invalid-transform');
  if (lockedReviewChange(state.snapshot.workspace.advanced.ui, before, after))
    throw new Error('track-locked');
  const operation = createReviewAdvancedContentOperation({
    id: crypto.randomUUID(),
    at: Date.now(),
    before,
    after,
  });
  if (!operation) throw new Error('no-change');
  return operation;
}

type Scene = ReturnType<typeof inspectScene>['scene'];
type Box = Scene['window'];
function overlap(a: Box, b: Box) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

function risks(scene: Scene, previous: Scene | undefined, sourceAudio: boolean) {
  const warnings: SceneWarning[] = [];
  const titles: Scene['layers'] = [];
  for (const layer of scene.layers) {
    const { viewportBox: box, id, space } = layer;
    if ('unavailable' in layer && typeof layer.unavailable === 'string') {
      warnings.push({ code: layer.unavailable, ids: [id] });
      continue;
    }
    if (
      'opacity' in layer &&
      (layer.opacity === 0 ||
        ('fill' in layer && typeof layer.fill === 'string' && layer.fill.endsWith('00')))
    ) {
      warnings.push({ code: 'transparent', ids: [id] });
      continue;
    }
    if (!box) continue;
    const windows =
      'graphicTrack' in layer && layer.graphicTrack
        ? scene.videos?.filter((video) => video.trackId === layer.graphicTrack)
        : undefined;
    if (
      space === 'content' &&
      !scene.camera.spatial &&
      !layer.box.rotation &&
      !(windows?.length
        ? windows.some((video) => overlap(layer.box, video.visibleSource))
        : overlap(layer.box, scene.visibleSource))
    ) {
      warnings.push({ code: 'outside', ids: [id] });
      continue;
    }
    if (!overlap(box, { x: 0, y: 0, width: 1, height: 1 })) {
      warnings.push({ code: 'outside', ids: [id] });
      continue;
    }
    if (box.x < 0 || box.y < 0 || box.x + box.width > 1 || box.y + box.height > 1)
      warnings.push({ code: 'cropped', ids: [id] });
    if (layer.kind === 'title') {
      const other = titles.find((t) => t.viewportBox && overlap(t.viewportBox, box));
      if (other) warnings.push({ code: 'title-overlap', ids: [other.id, id] });
      titles.push(layer);
    }
  }
  if (previous && previous.camera.scale >= 1.25 && scene.camera.scale === 1)
    warnings.push({ code: 'abrupt-return', ids: previous.focus.map((region) => region.id) });
  const audio = scene.audio.filter((clip) => clip.gain > 0);
  if (audio.reduce((sum, clip) => sum + clip.gain, sourceAudio ? scene.sourceGain : 0) > 1)
    warnings.push({ code: 'gain-risk', ids: audio.map((clip) => clip.id) });
  return warnings;
}

function changedGraphics({ advanced, fullMap }: Timeline, touched: ReadonlySet<string>) {
  if (!touched.size) return [];
  const lane = advanced.annotationEffects;
  return (['shapeClips', 'textClips', 'instances'] as const).flatMap((key) => {
    const fallback = key === 'textClips' ? 'title' : 'annotation';
    return (lane?.[key] ?? []).flatMap((clip) => {
      if (!touched.has(address(['annotationEffects', key, '@' + clip.id]))) return [];
      const { slices } =
        'snapshotId' in clip
          ? projectReviewAnnotationEffect(clip, fullMap)
          : projectReviewAnnotationTextClip(clip, fullMap);
      return [{ id: clip.id, kind: 'kind' in clip ? clip.kind : fallback, slices }];
    });
  });
}

// Keep at most eight samples per set even on a long timeline. Never average across a cut.
function sampleTimes(
  effective: Effective,
  { advanced, fullMap }: Timeline,
  touched: ReadonlySet<string>,
  graphics: ReturnType<typeof changedGraphics>
) {
  const duration = fullMap.at(-1)?.resultEnd ?? 0;
  const priority = new Set<number>();
  const other = new Set<number>();
  const add = (changed: boolean, start: number, end: number, camera = false) => {
    const times = changed ? priority : other;
    const stop = Math.min(end, duration);
    if (times.size >= 8 || start < 0 || start >= stop) return;
    times.add((start + stop) / 2);
    if (camera && stop < duration && times.size < 8) times.add(stop);
  };
  for (const clip of graphics) {
    for (const { start, end } of clip.slices) {
      add(true, start, end);
      if (priority.size === 8) return [...priority];
    }
  }
  const lane = effective.annotationEffects;
  if (effective.zoomRegions.length) {
    const groups = projectReviewFocusGroups(
      appliedReviewMotion(advanced),
      advanced.focusTimeline ?? advanced.audio.voiceoverSegments
    );
    for (const { region, slices } of groups) {
      const changed = touched.has(address(['zoom', 'regions', '@' + region.id]));
      for (const slice of slices)
        if (changed || other.size < 4) add(changed, slice.start, slice.end, true);
    }
  }
  for (const kind of ['textClips', 'shapeClips'] as const) {
    for (const clip of lane?.[kind] ?? []) {
      if (other.size >= 8) break;
      if (!clip.enabled) continue;
      for (const { start, end } of projectReviewAnnotationTextClip(clip, fullMap).slices)
        add(false, start, end);
    }
  }
  for (const clip of lane?.instances ?? []) {
    if (other.size >= 8) break;
    if (!clip.enabled) continue;
    for (const { start, end } of projectReviewAnnotationEffect(clip, fullMap).slices)
      add(false, start, end);
  }
  for (const kind of ['music', 'voiceover'] as const) {
    if (!effective[kind].length) continue;
    // A cut or hold can give one authored recording several playback IDs.
    const changed = advanced.audio[kind].filter((clip) =>
      touched.has(address(['audio', kind, '@' + clip.id]))
    );
    const parts = projectReviewVoiceover(
      changed,
      advanced.audioTimeline ?? advanced.audio.voiceoverSegments,
      kind === 'music' ? 'fill' : 'continue'
    );
    const ids = new Set(parts.map((part) => part.id));
    for (const clip of effective[kind])
      add(ids.has(clip.id), clip.timelineStart, clip.timelineStart + clip.duration);
  }
  for (const time of other) if (priority.size < 8) priority.add(time);
  if (!priority.size && duration > 0) priority.add(duration / 2);
  return [...priority];
}

/** Bounded advice on a hypothetical document. Never decode media or submit an edit. */
export function checkScenes(
  state: State,
  version: string,
  requested: number[] | undefined,
  touched: ReadonlySet<string>,
  context?: OutputContext
) {
  const { read: at, effective, timeline } = sceneReader(state, version, context);
  const graphics = changedGraphics(timeline, touched);
  const times = requested ?? sampleTimes(effective, timeline, touched, graphics);
  return times.map((time) => {
    const warnings: SceneWarning[] = [];
    const scene = at(time, warnings).scene;
    warnings.push(
      ...risks(
        scene,
        time >= 1 / 30 ? at(time - 1 / 30).scene : undefined,
        !!context?.exporter.index?.audioCodec
      )
    );
    for (const { id, kind, slices } of graphics) {
      if (
        slices.some(({ start, end }) => start <= time && time < end) &&
        !scene.layers.some((layer) => layer.id === id && layer.kind === kind)
      )
        warnings.push({ code: 'hidden', ids: [id] });
    }
    return {
      at: time,
      sourceTime: scene.sourceTime,
      scale: scene.camera.scale,
      visibleSource: scene.visibleSource,
      layers: scene.layers.map(({ id, space, box, viewportBox }) => ({
        id,
        space,
        box,
        viewportBox,
      })),
      warnings,
    };
  });
}
