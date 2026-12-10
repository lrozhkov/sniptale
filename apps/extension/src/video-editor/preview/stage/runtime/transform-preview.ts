import { resolveCameraCanvasTransform } from './camera-transform';
import { updateCameraPositionVisual } from '../../../../features/video/project/camera/animation';
import { useCallback, useMemo, useState } from 'react';

import type { VideoProject, VideoProjectTransform } from '../../../../features/video/project/types';
import type { PreviewTransformGestureHooks } from '../canvas/transform/gesture';

interface TransientControls {
  instanceId: string;
  controls: Record<string, number>;
}

interface TransientAnchors {
  instanceId: string;
  anchors: Record<string, { x: number; y: number }>;
}

interface TransientTransform {
  clipId: string;
  transform: VideoProjectTransform;
}

export function usePreviewStageTransientTransform(
  project: VideoProject,
  playback: { currentTime: number; pause(presentedTime?: number): number }
) {
  const { currentTime, pause } = playback;
  const [transient, setTransient] = useState<
    TransientTransform | TransientAnchors | TransientControls | null
  >(null);
  const [interacting, setInteracting] = useState(false);
  const [frozenTime, setFrozenTime] = useState<number | null>(null);
  const previewProject = useMemo(() => {
    if (!transient) return project;
    if ('instanceId' in transient)
      return {
        ...project,
        effectInstances: (project.effectInstances ?? []).map((instance) =>
          instance.id === transient.instanceId
            ? {
                ...instance,
                ...('controls' in transient
                  ? { controls: { ...instance.controls, ...transient.controls } }
                  : { sceneAnchors: transient.anchors }),
              }
            : instance
        ),
      };
    return {
      ...project,
      clips: project.clips.map((clip) => {
        if (clip.id !== transient.clipId) return clip;
        const time = frozenTime ?? currentTime;
        const destination = resolveCameraCanvasTransform(
          project,
          clip.id,
          time,
          transient.transform
        );
        if (!destination) return clip;
        if (
          clip.type === 'VIDEO' &&
          project.tracks.some((track) => track.id === clip.trackId && track.role === 'CAMERA')
        ) {
          return updateCameraPositionVisual(clip, time, { transform: destination });
        }
        return { ...clip, transform: transient.transform };
      }),
    };
  }, [project, transient, frozenTime, currentTime]);
  const transformClipId = transient && 'clipId' in transient ? transient.clipId : null;
  const transformInteraction = useMemo(
    () =>
      interacting && frozenTime !== null && transformClipId
        ? { clipId: transformClipId, project }
        : undefined,
    [project, interacting, frozenTime, transformClipId]
  );
  const freezePresentedTime = useCallback((time?: number) => setFrozenTime(pause(time)), [pause]);
  const gestureHooks = useMemo<PreviewTransformGestureHooks>(
    () => ({
      onActivate: (_clipId, presentedTime) => {
        freezePresentedTime(presentedTime);
      },
      onInteractionActiveChange: setInteracting,
      onPreviewTransform: (clipId, transform) =>
        setTransient(transform ? { clipId, transform } : null),
      onRestore: () => setTransient(null),
      onSettle: () => {
        setTransient(null);
        setFrozenTime(null);
      },
    }),
    [freezePresentedTime]
  );
  const onPreviewEffectAnchors = useCallback(
    (instanceId: string, anchors: Record<string, { x: number; y: number }> | null) => {
      if (anchors) {
        setInteracting(true);
        setTransient({ instanceId, anchors });
      } else {
        setTransient(null);
        setFrozenTime(null);
        setInteracting(false);
      }
    },
    []
  );
  const onPreviewEffectControls = useCallback(
    (instanceId: string, controls: Record<string, number> | null) => {
      if (controls) {
        setFrozenTime(pause());
        setInteracting(true);
        setTransient({ instanceId, controls });
      } else {
        setTransient(null);
        setFrozenTime(null);
        setInteracting(false);
      }
    },
    [pause]
  );
  return {
    onBeginEffectAnchorDrag: freezePresentedTime,
    onPreviewEffectAnchors,
    onPreviewEffectControls,
    interacting,
    currentTime: frozenTime ?? currentTime,
    gestureHooks,
    previewProject,
    transformInteraction,
  };
}
