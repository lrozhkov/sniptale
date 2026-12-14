import {
  titleSettings,
  linkAnimatedTitle,
  validAnimatedTitle,
  validAnimatedTitleWork,
} from '../../../../features/video/project/text/animated-title';
import {
  changeNativeRectangle,
  MAX_RECTANGLE_KEYS,
  rectangleKeyCount,
} from '../../../../features/video/project/motion/rectangle';
import { isVideoProjectClip } from '../../../../features/video/project/validation/clips';
import { applyVideoProjectMutationPatch } from '../../../../features/video/project/mutation';
import {
  VideoProjectClipType,
  type VideoProjectClip,
} from '../../../../features/video/project/types/index';
import type { VideoEditorProjectState, VideoEditorProjectSliceSet } from '../contracts';
import {
  createAnnotationClipContentUpdater,
  createAnnotationClipStyleUpdater,
  createAnnotationClipTemplateUpdater,
} from './annotation';
import { applyProjectUpdate, areClipTracksEditable } from '../helpers';
import { clampVideoPropertyNumber, VIDEO_CLIP_PROPERTY_LIMITS } from './constraints';

type VideoEditorStoreSet = VideoEditorProjectSliceSet;

type NumericStyleLimitMap = Record<string, { max: number; min: number }>;

const TEXT_STYLE_LIMITS: NumericStyleLimitMap = {
  borderWidth: VIDEO_CLIP_PROPERTY_LIMITS.textBorderWidth,
  fontSize: VIDEO_CLIP_PROPERTY_LIMITS.textFontSize,
  fontWeight: VIDEO_CLIP_PROPERTY_LIMITS.textFontWeight,
  lineHeight: VIDEO_CLIP_PROPERTY_LIMITS.textLineHeight,
  padding: VIDEO_CLIP_PROPERTY_LIMITS.textPadding,
};

const SHAPE_STYLE_LIMITS: NumericStyleLimitMap = {
  borderRadius: VIDEO_CLIP_PROPERTY_LIMITS.shapeRadius,
  strokeWidth: VIDEO_CLIP_PROPERTY_LIMITS.shapeStrokeWidth,
};

function normalizeNumericStylePatch<TPatch extends Record<string, string | number>>(
  patch: TPatch,
  limits: NumericStyleLimitMap
): TPatch {
  const normalizedEntries: Array<[string, string | number]> = Object.entries(patch).flatMap(
    ([key, value]) => {
      if (typeof value !== 'number') {
        return [[key, value] as [string, string | number]];
      }
      if (!Number.isFinite(value)) {
        return [];
      }

      const limit = limits[key];
      const normalizedValue = limit ? clampVideoPropertyNumber(value, limit) : value;
      return [[key, normalizedValue] as [string, string | number]];
    }
  );

  return Object.fromEntries(normalizedEntries) as TPatch;
}

export function createClipTextStyleActions(
  set: VideoEditorStoreSet
): Pick<
  VideoEditorProjectState,
  | 'updateTextClipContent'
  | 'updateTextClipStyle'
  | 'updateShapeClipStyle'
  | 'updateAnnotationClipContent'
  | 'updateAnnotationClipStyle'
  | 'updateAnnotationClipTemplate'
> {
  return {
    updateAnnotationClipContent: createAnnotationClipContentUpdater(set),
    updateAnnotationClipStyle: createAnnotationClipStyleUpdater(set),
    updateAnnotationClipTemplate: createAnnotationClipTemplateUpdater(set),
    updateTextClipContent: createTextClipContentUpdater(set),
    updateTextClipStyle: createTextClipStyleUpdater(set),
    updateShapeClipStyle: createShapeClipStyleUpdater(set),
  };
}

function createTextClipContentUpdater(
  set: VideoEditorStoreSet
): VideoEditorProjectState['updateTextClipContent'] {
  return (clipId, text) =>
    set((state) =>
      applyProjectUpdate(state, (project) => {
        if (!areClipTracksEditable(project, [clipId])) {
          return project;
        }

        const clips = project.clips.map((clip) =>
          clip.id === clipId && (clip.type === 'TEXT' || clip.type === 'SUBTITLE')
            ? { ...clip, text }
            : clip
        );
        if (
          clips.some(
            (clip) =>
              clip.id === clipId &&
              clip.type === 'TEXT' &&
              clip.title &&
              !validAnimatedTitle(clip.title, text)
          ) ||
          !validAnimatedTitleWork(clips)
        )
          return project;
        return applyVideoProjectMutationPatch(project, { clips });
      })
    );
}

function createTextClipStyleUpdater(
  set: VideoEditorStoreSet
): VideoEditorProjectState['updateTextClipStyle'] {
  const plain = createClipStyleUpdater(set, TEXT_STYLE_LIMITS, (clip, clipId, normalizedPatch) =>
    clip.id === clipId && clip.type === VideoProjectClipType.TEXT && !clip.title
      ? { ...clip, style: { ...clip.style, ...normalizedPatch } }
      : clip
  );
  return (clipId, patch) => {
    const edit = patch.animatedTitle;
    if (!edit) return plain(clipId, patch);
    set((state) =>
      applyProjectUpdate(state, (project) => {
        const clip = project.clips.find((c) => c.id === clipId);
        if (
          clip?.type !== 'TEXT' ||
          !areClipTracksEditable(project, [clipId]) ||
          JSON.stringify(clip.title) !== JSON.stringify(edit.previous)
        )
          return project;
        if (edit.parentId !== undefined) {
          const linked = linkAnimatedTitle(project, clip, edit.parentId, state.currentTime);
          if (!linked || !isVideoProjectClip(linked)) return project;
          return applyVideoProjectMutationPatch(project, {
            clips: project.clips.map((c) => (c === clip ? linked : c)),
          });
        }
        const clock = clip.title ?? { id: clip.id, offset: 0, rate: 1, duration: clip.duration };
        const title = { ...clock, ...structuredClone(titleSettings(edit.settings)) };
        if (
          !validAnimatedTitle(title, clip.text) ||
          JSON.stringify(clip.title) === JSON.stringify(title)
        )
          return project;
        const clips = project.clips.map((c) =>
          c === clip
            ? {
                ...clip,
                title,
                playbackWindow: clip.playbackWindow ?? { offset: 0, extent: clip.duration },
                attachment: clip.attachment ?? { kind: 'viewport' as const },
              }
            : c
        );
        return validAnimatedTitleWork(clips)
          ? applyVideoProjectMutationPatch(project, { clips })
          : project;
      })
    );
  };
}

function createShapeClipStyleUpdater(
  set: VideoEditorStoreSet
): VideoEditorProjectState['updateShapeClipStyle'] {
  const plain = createClipStyleUpdater(set, SHAPE_STYLE_LIMITS, (clip, clipId, normalizedPatch) =>
    clip.id === clipId && clip.type === VideoProjectClipType.SHAPE
      ? { ...clip, style: { ...clip.style, ...normalizedPatch } }
      : clip
  );
  return (clipId, patch) => {
    const edit = patch.rectanglePoint;
    if (!edit) return plain(clipId, patch);
    set((state) =>
      applyProjectUpdate(state, (project) => {
        const clip = project.clips.find((c) => c.id === clipId);
        if (clip?.type !== 'SHAPE' || !clip.rectangle || !areClipTracksEditable(project, [clipId]))
          return project;
        const updated = changeNativeRectangle(clip, project, edit);
        if (!updated) return project;
        const clips = project.clips.map((c) => (c === clip ? updated : c));
        const total = clips.reduce(
          (n, c) => n + (c.type === 'SHAPE' && c.rectangle ? rectangleKeyCount(c.rectangle) : 0),
          0
        );
        return total <= MAX_RECTANGLE_KEYS
          ? applyVideoProjectMutationPatch(project, { clips })
          : project;
      })
    );
  };
}

function createClipStyleUpdater(
  set: VideoEditorStoreSet,
  limits: NumericStyleLimitMap,
  applyStylePatch: (
    clip: VideoProjectClip,
    clipId: string,
    normalizedPatch: Record<string, string | number>
  ) => VideoProjectClip
) {
  return (clipId: string, patch: Record<string, string | number>) =>
    set((state) => {
      const normalizedPatch = normalizeNumericStylePatch(patch, limits);
      if (Object.keys(normalizedPatch).length === 0) {
        return {};
      }

      return applyProjectUpdate(state, (project) => {
        if (!areClipTracksEditable(project, [clipId])) {
          return project;
        }

        return applyVideoProjectMutationPatch(project, {
          clips: project.clips.map((clip) => applyStylePatch(clip, clipId, normalizedPatch)),
        });
      });
    });
}
