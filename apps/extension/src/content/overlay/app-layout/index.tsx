import {
  ReviewSessionContext,
  useCreateReviewSessionRuntime,
} from '../../application/design-review-session/use-session';
import { Suspense, useMemo } from 'react';
import { browserAnnotationSession } from '../../parser/page-preparation/annotations';
import { pagePreparationHistory } from '../../parser/page-preparation/history';
import { ContentDialogStack } from './dialogs';
import { DesignReviewSurface, useDesignReviewController } from '../design-review/view';
import { LazyContentScenarioRecorderSidebar } from './sidebar-lazy';
import { ContentToolbarShell } from './toolbar';
import { isScenarioByClickBlocked } from './scenario';
import type { ContentAppLayoutProps } from './types';
import { DrawingSurface } from '../../drawing/surface';
import { VideoRecordingSpotlight } from '../video-recording/spotlight/view';
import { EmbeddedRecordingCamera } from '../video-recording/camera/view';
import { CollapsedPanels } from './collapsed-panels';

function ContentScenarioRecorderSidebarSlot(props: {
  isCompletelyHidden: boolean;
  isToolbarVisible: boolean;
  byClickDisabled: boolean;
  handleTakeScreenshot: ContentAppLayoutProps['toolbar']['handleTakeScreenshot'];
  captureSuspended: boolean;
  modeController: ContentAppLayoutProps['toolbar']['modeController'];
  scenario: ContentAppLayoutProps['scenario'];
  setPinToTab: ContentAppLayoutProps['toolbar']['setPinToTab'];
  keepPinnedForAutoBlur: boolean;
}) {
  if (!props.scenario.state.scenarioEnabled) {
    return null;
  }

  return (
    <Suspense fallback={null}>
      <LazyContentScenarioRecorderSidebar
        isCompletelyHidden={props.isCompletelyHidden}
        isToolbarVisible={props.isToolbarVisible}
        byClickDisabled={props.byClickDisabled}
        handleTakeScreenshot={props.handleTakeScreenshot}
        captureSuspended={props.captureSuspended}
        modeController={props.modeController}
        scenario={props.scenario}
        setPinToTab={props.setPinToTab}
        keepPinnedForAutoBlur={props.keepPinnedForAutoBlur}
      />
    </Suspense>
  );
}

function VideoRecordingSurfaceSlot(props: {
  chromeHidden: boolean;
  toolbar: ContentAppLayoutProps['toolbar'];
}) {
  const recording = props.toolbar.videoRecording;
  const videoMode = props.toolbar.modes.videoRecordingMode;
  return (
    <>
      {videoMode && recording ? (
        <DrawingSurface
          active={recording.state.interaction === 'drawing'}
          chromeHidden={props.chromeHidden}
          serviceUiSuppressed={recording.drawingCaptureSuppressed ?? false}
          controller={recording.drawingOwner.controller}
          escapeImmediately
          onExit={() => recording.onInteractionChange('navigation')}
          visualEffects={{
            getOpacity: recording.drawingOwner.getVisualOpacity,
            getRevision: recording.drawingOwner.getVisualRevision,
            subscribe: recording.drawingOwner.subscribeVisualChanges,
          }}
        />
      ) : null}
      <VideoRecordingSpotlight
        {...(recording?.state.cursorEffects
          ? { cursorEffects: recording.state.cursorEffects }
          : {})}
        cursorHaloEnabled={Boolean(
          videoMode &&
          recording?.state.interaction === 'navigation' &&
          recording.state.spotlightEnabled
        )}
        cursorDimmingEnabled={Boolean(
          videoMode &&
          recording?.state.interaction === 'navigation' &&
          recording.state.spotlightDimmingEnabled
        )}
        clickAnimationEnabled={Boolean(
          videoMode &&
          recording?.state.interaction === 'navigation' &&
          recording.state.spotlightClickAnimationEnabled
        )}
      />
      <EmbeddedRecordingCamera
        enabled={Boolean(
          recording?.state.surfaceSessionId &&
          recording.state.cameraEnabled &&
          !recording.state.cameraPreviewSuppressed &&
          recording.state.webcamPresentation.mode === 'embedded'
        )}
        {...(recording ? { peerGeneration: recording.state.peerGeneration } : {})}
        {...(recording ? { geometry: recording.state.webcamPresentation } : {})}
        interactive={recording?.state.interaction === 'navigation'}
        {...(recording
          ? {
              onOffer: recording.onCameraOffer,
              onPeerClose: recording.onCameraPeerClose,
              onGeometryChange: recording.onCameraGeometryChange,
            }
          : {})}
      />
    </>
  );
}

export function ContentAppLayout(props: ContentAppLayoutProps) {
  const reviewSession = useCreateReviewSessionRuntime((enabled) =>
    props.toolbar.modeController.handleToggleDesignReviewMode(enabled)
  );
  const isCaptureUiHidden = props.toolbar.isCompletelyHidden;
  const designReview = useDesignReviewController({
    enabled: props.toolbar.modes.designReviewMode,
    session: reviewSession,
  });
  const toolbar = useMemo(() => {
    if (!designReview.clearPending) return props.toolbar;
    const isClearFenced = () =>
      Boolean(
        reviewSession.isDestructiveMutationPending?.() ||
        reviewSession.getSnapshot().destructiveMutationPending ||
        browserAnnotationSession.isDesignReviewMutationFenced?.() ||
        pagePreparationHistory.isTransactionFenced?.('design-review')
      );
    const { modeController, aiController } = props.toolbar;
    return {
      ...props.toolbar,
      aiController: {
        ...aiController,
        handleAiPickContentStart: (
          ...args: Parameters<typeof aiController.handleAiPickContentStart>
        ) => {
          if (isClearFenced()) return;
          return aiController.handleAiPickContentStart(...args);
        },
      },
      modeController: {
        ...modeController,
        handleToggleHighlighterMode: (enabled: boolean) => {
          if (enabled && isClearFenced()) return;
          modeController.handleToggleHighlighterMode(enabled);
        },
        handleToggleQuickEditMode: (enabled: boolean) => {
          if (enabled && isClearFenced()) return;
          modeController.handleToggleQuickEditMode(enabled);
        },
        handleToggleQuickEditDocumentMode: (enabled: boolean) => {
          if (enabled && isClearFenced()) return;
          modeController.handleToggleQuickEditDocumentMode(enabled);
        },
        ...(modeController.handleToggleDrawingMode === undefined
          ? {}
          : {
              handleToggleDrawingMode: (enabled: boolean) => {
                if (enabled && isClearFenced()) return;
                modeController.handleToggleDrawingMode?.(enabled);
              },
            }),
      },
    };
  }, [designReview.clearPending, props.toolbar, reviewSession]);

  return (
    <ReviewSessionContext.Provider value={reviewSession}>
      <VideoRecordingSurfaceSlot chromeHidden={isCaptureUiHidden} toolbar={toolbar} />
      {toolbar.modes.screenshotMode && toolbar.drawingController ? (
        <DrawingSurface
          alignMovesToPage
          active={toolbar.modes.drawingMode === true}
          chromeHidden={isCaptureUiHidden}
          controller={toolbar.drawingController}
          {...(toolbar.modeController.handleToggleDrawingMode === undefined
            ? {}
            : { onExit: () => toolbar.modeController.handleToggleDrawingMode?.(false) })}
        />
      ) : null}
      <ContentToolbarShell
        designReview={designReview}
        scenario={props.scenario}
        toolbar={toolbar}
      />
      {props.toolbar.modes.screenshotMode && props.toolbar.modes.drawingMode !== true ? (
        <DesignReviewSurface controller={designReview} showChrome={!isCaptureUiHidden} />
      ) : null}
      <ContentScenarioRecorderSidebarSlot
        isCompletelyHidden={
          props.toolbar.isCompletelyHidden || props.toolbar.modes.videoRecordingMode === true
        }
        isToolbarVisible={props.toolbar.isToolbarVisible}
        byClickDisabled={isScenarioByClickBlocked(props.toolbar.modes)}
        handleTakeScreenshot={props.toolbar.handleTakeScreenshot}
        captureSuspended={props.dialogs.countdown !== null}
        modeController={props.toolbar.modeController}
        scenario={props.scenario}
        setPinToTab={props.toolbar.setPinToTab}
        keepPinnedForAutoBlur={
          props.toolbar.autoBlurController.autoApplyEnabled &&
          props.toolbar.autoBlurController.autoApplyAllowed
        }
      />
      <CollapsedPanels
        toolbar={props.toolbar}
        scenario={props.scenario}
        countdownActive={props.dialogs.countdown !== null}
      />
      {isCaptureUiHidden ? null : <ContentDialogStack dialogs={props.dialogs} />}
    </ReviewSessionContext.Provider>
  );
}
