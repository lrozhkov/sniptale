import {
  invertQuickEditProjection,
  projectQuickEditPoint,
} from '../../features/video/composition/motion/spatial-geometry';
import { projectReviewFocusGroups } from '../../features/video/review/focus-edits';
import { projectReviewVoiceover } from '../../features/video/review/voiceover-edits';
import { address } from '../../features/video/review/agent-objects';
import { liveSourceRect } from '../../features/video/project/motion/live-region';
import {
  reviewGraphicsAt,
  reviewRegionBlocked,
} from '../../features/video/composition/draw/annotation-graphics';
import { sampleQuickEditWindow } from '../../features/video/review/advanced/scene';
import { backgroundValues } from '../../features/video/project/scene/background-keys';
import { reviewShapeAt } from '../../features/video/review/annotation-effects/shape';
import { reviewExportTimeline } from '../../workflows/video-review/export-lifecycle';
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
  if (space === 'viewport' && !box.rotation)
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
  const xs = points.map((point) => point.x / geometry.viewport.width);
  const ys = points.map((point) => point.y / geometry.viewport.height);
  const x = Math.min(...xs),
    y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

function overlays(
  effective: Effective,
  { fullMap }: Timeline,
  at: number,
  geometry: ReviewAnnotationGeometry | null,
  layout: ReturnType<typeof computeQuickEditSceneLayout>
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
  const blocked =
    annotations?.shapeClips?.some((c) => c.sourceX !== undefined) &&
    reviewRegionBlocked(
      graphics,
      effective.zoomRegions,
      at,
      annotations,
      fullMap,
      geometry &&
        !layout.spatial &&
        !effective.webcam &&
        !effective.background.motion &&
        !effective.sourceStyles?.length &&
        !effective.sourceFilters
        ? { plane: geometry.viewport, source: geometry.content, video: layout.videoTransform }
        : undefined
    );
  const shapes = (annotations?.shapeClips ?? []).flatMap((clip) => {
    const frame = reviewShapeAt(clip, at, fullMap);
    if (!frame) return [];
    const { x, y, width, height, rotation, opacity, fill, radius } = frame;
    return [
      {
        id: clip.id,
        kind: clip.kind,
        ...(clip.strokeWidth === undefined ? {} : { strokeWidth: clip.strokeWidth }),
        order: clip.order,
        space: 'viewport' as const,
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
              ...(blocked
                ? { unavailable: 'protected' }
                : !geometry || !liveSourceRect(frame, geometry.content, layout.sourceCrop)
                  ? { unavailable: 'outside-crop' }
                  : {}),
            }),
        radius,
      },
    ];
  });
  const layers = [...effects, ...titles, ...shapes]
    .sort((a, b) => a.order - b.order)
    .map((layer) => ({
      ...layer,
      viewportBox: projectedBox(layer.box, layer.space, geometry),
    }));
  return { layers, captions };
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

/** Build clocks and the effective scene once per request. Never subscribe to playback. */
function sceneReader(state: State, version: string, context?: OutputContext) {
  const { workspace } = state.snapshot;
  const { source } = workspace;
  const timeline = reviewExportTimeline(state.document, workspace.advanced.ui, source.duration);
  const { fullMap, advanced } = timeline;
  const sequence =
    state.document.sequence &&
    effectiveSequence(state.document.sequence, workspace.advanced.ui.mode);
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
  const read = (at: number, warnings?: SceneWarning[]) => {
    const segment = reviewSegmentAtResult(fullMap, at);
    if (!segment) throw new Error('invalid-time');
    const sample = (physical && reviewSegmentAtResult(physical, at)) || segment;
    const style = resolveQuickEditSourceStyleSliceAtTime(styles, at);
    const { background: authored, windowHeader } = style?.appearance ?? effective;
    const background = sampleQuickEditWindow(authored, at);
    const sampled =
      background.enabled && background.motion?.keys ? backgroundValues(background, at) : undefined;
    const base = { source, canvas: effective.canvas, background, windowHeader };
    const output = computeQuickEditSceneSize(base);
    const camera = evaluateQuickEditCameraAtTime(effective.zoomRegions, at, { ...base, output });
    const layout = computeQuickEditSceneLayout({ ...base, output, camera });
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
        focus,
        ...overlays(effective, timeline, at, geometry, layout),
        ...mix(effective, timeline, at),
      },
    };
  };
  return { read, effective, timeline };
}

export function inspectScene(state: State, version: string, at: number, context?: OutputContext) {
  return sceneReader(state, version, context).read(at);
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
    if (
      space === 'content' &&
      !scene.camera.spatial &&
      !layer.box.rotation &&
      !overlap(layer.box, scene.visibleSource)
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
