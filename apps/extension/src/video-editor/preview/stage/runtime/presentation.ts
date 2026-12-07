import { createPreviewStageControlIntervals } from './index';
import type { VideoCompositionCameraState } from '../../../../features/video/composition/types';
import type { VideoProject } from '../../../../features/video/project/types';
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';

interface PresentedPreviewTime {
  projectId: string;
  time: number;
  revision: number;
}

export function usePreviewStagePresentationTime(params: {
  currentTime: number;
  isPlaying: boolean;
  projectId: string;
  fps?: number;
  liveProject?: VideoProject | undefined;
}) {
  const [presented, setPresented] = useState<PresentedPreviewTime | null>(null);
  const revisionRef = useRef(0);
  const [playbackTime] = useState(() => {
    let time = params.currentTime;
    const listeners = new Set<() => void>();
    return {
      getSnapshot: () => time,
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      publish(next: number) {
        if (next === time) return;
        time = next;
        for (const listener of listeners) listener();
      },
    };
  });
  const controlsChanged = useMemo(
    () => params.liveProject && createPreviewStageControlIntervals(params.liveProject),
    [params.liveProject]
  );
  useLayoutEffect(() => {
    playbackTime.publish(params.currentTime);
  }, [params.currentTime, params.isPlaying, params.projectId, playbackTime]);
  useLayoutEffect(() => {
    controlsChanged?.(playbackTime.getSnapshot());
  }, [controlsChanged, playbackTime]);
  const requestRef = useRef<
    ((time: number, transportTime?: number, transportEnd?: number) => void) | null
  >(null);
  const registerPlaybackRequest = useCallback(
    (request: (time: number, transportTime?: number, transportEnd?: number) => void) => {
      revisionRef.current += 1;
      requestRef.current = request;
      return () => {
        if (requestRef.current === request) requestRef.current = null;
      };
    },
    []
  );
  const present = useCallback(
    (time: number, transportTime?: number, transportEnd?: number) => {
      if (params.isPlaying && requestRef.current) {
        if (transportTime === undefined) requestRef.current(time);
        else requestRef.current(time, transportTime, transportEnd);
        playbackTime.publish(transportTime ?? time);
        if (!controlsChanged?.(time)) return;
      }
      setPresented((previous) => {
        const fps = params.fps ?? 60;
        if (
          params.isPlaying &&
          previous?.projectId === params.projectId &&
          previous.revision === revisionRef.current &&
          Math.floor(previous.time * fps) === Math.floor(time * fps)
        )
          return previous;
        return { projectId: params.projectId, time, revision: revisionRef.current };
      });
    },
    [params.projectId, params.fps, params.isPlaying, playbackTime, controlsChanged]
  );
  return {
    currentTime:
      params.isPlaying &&
      (!requestRef.current || controlsChanged) &&
      presented?.projectId === params.projectId &&
      presented.revision === revisionRef.current
        ? presented.time
        : params.currentTime,
    present,
    registerPlaybackRequest,
    playbackTime,
  };
}

interface PreviewStageCameraReceipt {
  readonly project: VideoProject;
  readonly camera: VideoCompositionCameraState;
  readonly time: number;
  readonly facts?: VideoProject | undefined;
}

/** Camera geometry belongs to the accepted front frame, independently of React's render clock. */
export function createPreviewStageCameraReceiptOwner() {
  let receipt: PreviewStageCameraReceipt | null = null;
  const listeners = new Set<() => void>();
  return {
    read: () => receipt,
    publish(next: PreviewStageCameraReceipt) {
      if (
        receipt?.project === next.project &&
        receipt.camera === next.camera &&
        receipt.facts === next.facts &&
        receipt.time === next.time
      )
        return;
      receipt = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
