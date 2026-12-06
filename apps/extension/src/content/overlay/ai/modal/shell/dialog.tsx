import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { useFloatingSurfaceWheelContainment } from '@sniptale/ui/floating-interactions/wheel';
import { translate } from '../../../../../platform/i18n';
import { InspectorLayout } from '../../../../../ui/compact-inspector-controls/layout';
import { useContentUiScale } from '../../../../platform/dom-host';
import { AIModalDataPanel } from '../../data-panel';
import type { AIModalProps } from './types';
import type { useAIModalState } from '../session';
import { useAIDrawerDock } from './dock';
import { getInitialAIDrawerWidth, useAIDrawerResize } from './resize';

type AIModalState = ReturnType<typeof useAIModalState>;
type AIModalDialogProps = {
  children: React.ReactNode;
  isLoading?: boolean;
  onCancelLoading?: () => void;
  onClose: () => void;
  onDiscardReview?: () => void;
  promptField: React.ReactNode;
  reviewPanel?: React.ReactNode;
  state: AIModalState;
  title: React.ReactNode;
  treeData?: AIModalProps['treeData'];
  voiceActive: boolean;
  onStopVoice(): void;
};

function createModalEscapeHandler(args: {
  isLoading: boolean | undefined;
  onClose: () => void;
  onDiscardReview: (() => void) | undefined;
  onStopVoice(): void;
  voiceActive: boolean;
}) {
  return (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;

    event.preventDefault();
    event.stopPropagation();
    if (args.voiceActive) {
      args.onStopVoice();
      return;
    }
    if (args.isLoading) return;
    if (args.onDiscardReview) {
      args.onDiscardReview();
      return;
    }
    args.onClose();
  };
}

export function AIModalDialog({
  children,
  isLoading,
  onClose,
  onDiscardReview,
  promptField,
  reviewPanel,
  state,
  title,
  treeData,
  voiceActive,
  onStopVoice,
}: AIModalDialogProps) {
  const drawerRef = useRef<HTMLElement | null>(null);
  const containedRef = useFloatingSurfaceWheelContainment(drawerRef);
  const uiScale = useContentUiScale();
  const [preferredWidth, setPreferredWidth] = useState(getInitialAIDrawerWidth);
  const dock = useAIDrawerDock(drawerRef, preferredWidth, true, uiScale);
  const resize = useAIDrawerResize(
    drawerRef,
    true,
    uiScale,
    dock.right,
    preferredWidth,
    setPreferredWidth
  );
  const hasStructure = Boolean(treeData && treeData.structure.length > 0);
  const hasReview = Boolean(reviewPanel);
  const drawerStyle: React.CSSProperties & {
    '--sniptale-ai-drawer-top': string;
    '--sniptale-ai-drawer-right': string;
    '--sniptale-ai-drawer-bottom': string;
  } = {
    width: `${resize.width}px`,
    top: `${dock.top}px`,
    right: `${dock.right}px`,
    bottom: `${dock.bottom}px`,
    '--sniptale-ai-drawer-top': `${dock.top}px`,
    '--sniptale-ai-drawer-right': `${dock.right}px`,
    '--sniptale-ai-drawer-bottom': `${dock.bottom}px`,
  };

  return (
    <aside
      ref={containedRef}
      role="dialog"
      aria-modal="false"
      aria-label={translate('aiModal.title')}
      data-ui="content.ai-drawer"
      data-floating-ui-capture-transient="true"
      data-resizing={resize.isResizing ? 'true' : undefined}
      tabIndex={-1}
      className="sniptale-ai-modal-root sniptale-ai-modal-adopted sniptale-ai-drawer sniptale-compact-workspace"
      style={drawerStyle}
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={createModalEscapeHandler({
        isLoading,
        onClose,
        onDiscardReview,
        onStopVoice,
        voiceActive,
      })}
    >
      <div
        role="separator"
        aria-label={translate('aiModal.resizeDrawer')}
        aria-orientation="vertical"
        aria-valuemin={resize.minWidth}
        aria-valuemax={resize.maxWidth}
        aria-valuenow={Math.round(resize.ariaWidth)}
        tabIndex={0}
        data-ui="content.ai-drawer.resize"
        className="sniptale-ai-drawer-resize-handle"
        onPointerDown={resize.onPointerDown}
        onPointerMove={resize.onPointerMove}
        onPointerUp={resize.onPointerUp}
        onPointerCancel={resize.onPointerCancel}
        onLostPointerCapture={resize.onLostPointerCapture}
        onKeyDown={resize.onKeyDown}
      >
        <span className="sniptale-ai-drawer-resize-grip" aria-hidden="true" />
      </div>

      <InspectorLayout>
        <div className="sniptale-ai-drawer-inner sniptale-modal-scroll">
          <header className="sniptale-ai-drawer-header" data-ui="content.ai-drawer.header">
            <div className="min-w-0 flex-1">{title}</div>
            <ContentToolbarButton
              tone="close"
              type="button"
              dataUi="content.ai-drawer.close"
              disabled={Boolean(isLoading)}
              className="sniptale-dismiss-button shrink-0 !size-6 !min-h-6 !min-w-6 !rounded-[5px] !p-0"
              aria-label={translate('aiModal.closeTitle')}
              title={translate('aiModal.closeTitle')}
              onClick={onClose}
            >
              <X size={14} aria-hidden="true" />
            </ContentToolbarButton>
          </header>

          {hasReview ? (
            <>
              {isLoading ? (
                <div className="sniptale-ai-drawer-review-loading">
                  <AIModalLoadingBar applying />
                </div>
              ) : null}
              {reviewPanel}
            </>
          ) : null}

          <div
            className="sniptale-ai-drawer-composer-region"
            data-ui="content.ai-drawer.composer-region"
            hidden={hasReview}
          >
            {promptField}
            {isLoading && !hasReview ? <AIModalLoadingBar /> : null}
          </div>

          <div
            className="sniptale-ai-drawer-data-region sniptale-modal-scroll"
            data-ui="content.ai-drawer.data-region"
            hidden={hasReview}
          >
            <AIModalDataPanel
              treeData={treeData ?? null}
              isLoading={isLoading ?? false}
              onSelectedDataChange={state.setSelectedData}
              selectedData={state.selectedData}
            />
            {!hasStructure ? (
              <div className="sniptale-ai-drawer-empty" data-ui="content.ai-drawer.empty-data">
                <div className="sniptale-ai-drawer-empty-title">
                  {translate('aiModal.noPageDataTitle')}
                </div>
                <p className="sniptale-ai-drawer-empty-hint">
                  {translate('aiModal.noPageDataHint')}
                </p>
              </div>
            ) : null}
          </div>

          <div className="sniptale-ai-drawer-compose-footer" hidden={hasReview}>
            {children}
          </div>
        </div>
      </InspectorLayout>
    </aside>
  );
}

function AIModalLoadingBar({ applying = false }: { applying?: boolean }) {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const startedAt = Date.now();
    setElapsed(0);
    const timer = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - startedAt) / 1000));
    }, 500);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div className="sniptale-ai-drawer-loading-bar" data-ui="ai-modal.loading-state" role="status">
      <div className="sniptale-ai-drawer-loading-row">
        <span
          className="sniptale-ai-drawer-loading-spinner sniptale-spinner-inline"
          aria-hidden="true"
        />
        <span className="sniptale-ai-drawer-loading-title">
          {translate(applying ? 'aiModal.applyingTitle' : 'aiModal.waitingTitle')}
        </span>
        <span className="sniptale-ai-drawer-loading-elapsed" role="timer" aria-live="off">
          {translate('aiModal.elapsedSeconds').replace('{seconds}', String(elapsed))}
        </span>
      </div>
      <p className="sniptale-ai-drawer-loading-description">
        {translate(applying ? 'aiModal.applyingDescription' : 'aiModal.waitingDescription')}
      </p>
    </div>
  );
}
