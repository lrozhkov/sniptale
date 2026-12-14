import { liveSourceRect } from '../../features/video/project/motion/live-region';
import {
  reviewGraphicsAt,
  reviewRegionBlocked,
} from '../../features/video/composition/draw/annotation-graphics';
import { sampleQuickEditWindow } from '../../features/video/review/advanced/scene';
import { backgroundValues } from '../../features/video/project/scene/background-keys';
import { reviewShapeAt } from '../../features/video/review/annotation-effects/shape';
import { reviewExportTimeline } from '../../workflows/video-review/export-lifecycle';
import {
  reviewSegmentAtResult,
  reviewSegmentSourceTime,
} from '../../features/video/review/timeline';
import { resolveQuickEditEffectiveState } from '../../features/video/review/advanced/effective';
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
} from './annotation-effects-geometry';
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
  const titles = (annotations?.textClips ?? []).flatMap((clip) =>
    clip.enabled && clip.text.trim() && resolveReviewAnnotationTextTime(clip, at, fullMap)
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
      reviewGraphicsAt(annotations, at, fullMap),
      effective.zoomRegions,
      at,
      annotations,
      fullMap
    );
  const shapes = (annotations?.shapeClips ?? []).flatMap((clip) => {
    const frame = reviewShapeAt(clip, at, fullMap);
    if (!frame) return [];
    const { x, y, width, height, rotation, opacity, fill, radius } = frame;
    return [
      {
        id: clip.id,
        kind: 'rectangle',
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
      gain:
        planQuickEditClipPlayback({ entry, outputTime: at, audioNow: 0 })?.envelope[0]?.[1] ?? 0,
    })),
  };
}

/** Build clocks and the effective scene once per request. Never subscribe to playback. */
function sceneReader(state: State, version: string, context?: OutputContext) {
  const { workspace } = state.snapshot;
  const { source } = workspace;
  const timeline = reviewExportTimeline(state.document, workspace.advanced.ui, source.duration);
  const { fullMap, advanced } = timeline;

  const effective = resolveQuickEditEffectiveState(advanced, {
    source,
    facts: context?.resource.telemetry ?? null,
  });
  const styles = projectQuickEditSourceStyles(effective.sourceStyles, fullMap, effective);
  return (at: number) => {
    const segment = reviewSegmentAtResult(fullMap, at);
    if (!segment) throw new Error('invalid-time');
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
    return {
      version,
      projectId: workspace.aggregateId,
      dirty: state.dirty,
      resultDuration: fullMap.at(-1)!.resultEnd,
      scene: {
        at,
        sourceTime: reviewSegmentSourceTime(segment, at),
        segment: segment.kind,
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
        ...overlays(
          effective,
          timeline,
          at,
          effective.annotationEffects
            ? createReviewAnnotationGeometry({ ...base, output, camera })
            : null,
          layout
        ),
        ...mix(effective, timeline, at),
      },
    };
  };
}

export function inspectScene(state: State, version: string, at: number, context?: OutputContext) {
  return sceneReader(state, version, context)(at);
}

type Scene = ReturnType<typeof inspectScene>['scene'];
type Box = Scene['window'];
function overlap(a: Box, b: Box) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

function risks(scene: Scene, previous: Scene | undefined, sourceAudio: boolean) {
  const warnings: { code: string; ids: string[] }[] = [];
  const titles: Scene['layers'] = [];
  for (const layer of scene.layers) {
    const { viewportBox: box, id, space } = layer;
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
    if (!overlap(box, { x: 0, y: 0, width: 1, height: 1 }))
      warnings.push({ code: 'outside', ids: [id] });
    else if (box.x < 0 || box.y < 0 || box.x + box.width > 1 || box.y + box.height > 1)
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

/** Bounded advice on a hypothetical document. Never decode media or submit an edit. */
export function checkScenes(
  state: State,
  version: string,
  times: number[],
  context?: OutputContext
) {
  const at = sceneReader(state, version, context);
  return times.map((time) => {
    const scene = at(time).scene;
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
      warnings: risks(
        scene,
        time >= 1 / 30 ? at(time - 1 / 30).scene : undefined,
        !!context?.exporter.index?.audioCodec
      ),
    };
  });
}
