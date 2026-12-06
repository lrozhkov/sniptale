import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUp, Move, RotateCcw, ScanSearch } from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { translate } from '../../../../platform/i18n';
import {
  getAbsolutePosition,
  addWindowEventListenerToAllWindowsDynamic,
} from '../../../platform/frame';
import { useContentUiScale } from '../../../platform/dom-host';
import { setDesignReviewTool } from '../../../selection/design-review';
import { bindDesignReviewElementMove } from '../../../selection/design-review/move';
import { readDesignReviewMoveCoordinates } from '../../../selection/design-review/move-coordinates';
import { showDesignReviewFrame } from '../../../selection/design-review/frame';
import { useDesignReviewInputModality } from '../input-modality';
import { readDesignReviewRecord } from '../runtime/record';
import { readPixelTranslation } from '../settings/tools-model';
import type { DesignReviewActions, DesignReviewViewState } from '../types';

function readRecordedTranslateChange(target: Element) {
  return (
    readDesignReviewRecord(target)?.propertyChanges.find(
      (change) => change.property === 'translate'
    ) ?? null
  );
}

/** The Move input owner stays active independently of the inspector workspace. */
interface MoveSurfaceProps {
  enabled: boolean;
  actions: DesignReviewActions;
  state: DesignReviewViewState;
}

function useElementMove(props: MoveSurfaceProps) {
  const target = props.state.selection?.element ?? null;
  const handle = useRef<HTMLButtonElement>(null);
  const readPosition = useCallback(
    () =>
      target?.isConnected
        ? readPixelTranslation(
            target.ownerDocument.defaultView?.getComputedStyle(target).translate ?? 'none'
          )
        : null,
    [target]
  );
  const [position, setPosition] = useState(readPosition);
  const [error, setError] = useState(false);
  const [dragging, setDragging] = useState(false);
  const toolsRef = useRef<{
    target: Element | null;
    tools: DesignReviewActions['tools'];
  }>({ target, tools: props.actions.tools });
  toolsRef.current = { target, tools: props.actions.tools };
  const finish = useCallback(() => {
    toolsRef.current.tools?.finish();
  }, []);
  const register = props.actions.tools?.registerGestureCancel;
  const failure = useCallback(() => {
    setError(true);
    setPosition(readPosition());
  }, [readPosition]);
  useEffect(() => {
    setPosition(readPosition());
    setError(false);
  }, [readPosition, props.state.values.translate]);
  useEffect(() => {
    const boundTools = toolsRef.current.target === target ? toolsRef.current.tools : undefined;
    if (!props.enabled || !target || !handle.current || !register || !boundTools) return;
    const resolveTools = () =>
      toolsRef.current.target === target ? (toolsRef.current.tools ?? boundTools) : boundTools;
    const mover = bindDesignReviewElementMove({
      target,
      handle: handle.current,
      readPosition,
      finish: () => {
        resolveTools().finish();
      },
      apply: (value, deferred) =>
        resolveTools().apply([{ property: 'translate', ...value }], deferred),
      onPosition: (value) => {
        if (toolsRef.current.target !== target) return;
        setPosition(value);
        setError(false);
        if (target.isConnected) showDesignReviewFrame(target, true, true);
      },
      onError: () => {
        if (toolsRef.current.target !== target) return;
        failure();
      },
      onGestureChange: setDragging,
    });
    const unregister = register(mover.cancel);
    return () => {
      mover.dispose();
      unregister();
    };
  }, [props.enabled, target, readPosition, register, failure]);
  return {
    target,
    handle,
    position,
    error,
    dragging,
    finish,
    failure,
    readPosition,
    setPosition,
    setError,
  };
}

function useMoveGeometryRevision(enabled: boolean, target: Element | null) {
  const [geometryRevision, setGeometryRevision] = useState(0);
  useEffect(() => {
    if (!enabled || !target) return;
    let frame = 0;
    const schedule = () => {
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          setGeometryRevision((value) => value + 1);
        });
    };
    const scroll = addWindowEventListenerToAllWindowsDynamic('scroll', schedule, { capture: true });
    const resize = addWindowEventListenerToAllWindowsDynamic('resize', schedule);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
    observer?.observe(target);
    return () => {
      scroll();
      resize();
      observer?.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [enabled, target]);
  return geometryRevision;
}

export function DesignReviewMoveSurface(props: MoveSurfaceProps) {
  const {
    target,
    handle,
    position,
    error,
    dragging,
    finish,
    failure,
    readPosition,
    setPosition,
    setError,
  } = useElementMove(props);
  const uiScale = useContentUiScale();
  const modality = useDesignReviewInputModality();
  const geometryRevision = useMoveGeometryRevision(props.enabled, target);
  if (!props.enabled || !target) return null;
  const coordinates = readDesignReviewMoveCoordinates(target);
  const supported = Boolean(position && coordinates);
  const recordedTranslate = readRecordedTranslateChange(target);
  const reviewModified = Boolean(
    recordedTranslate || props.state.modifiedProperties.includes('translate')
  );
  const canReset = Boolean(supported && reviewModified);
  const parent = props.state.treeNavigation.parent;
  const { left, top, width } = placeMoveControls(target, uiScale);
  const resetLabel = [
    translate('content.designReview.toolMove'),
    translate('content.designReview.resetProperty'),
  ].join(': ');

  const resetTranslation = () => {
    if (!canReset || dragging) return;
    if (recordedTranslate && props.actions.tools) {
      const restoreValue = recordedTranslate.before.value || null;
      const restorePriority = recordedTranslate.before.priority === 'important' ? 'important' : '';
      void props.actions.tools
        .apply([{ property: 'translate', value: restoreValue, priority: restorePriority }])
        .then(() => {
          finish();
          setPosition(readPosition());
          setError(false);
          if (target.isConnected) showDesignReviewFrame(target, true, true);
        })
        .catch(failure);
      return;
    }
    props.actions.resetValue('translate');
    finish();
    setPosition(readPosition());
    setError(false);
    if (target.isConnected) showDesignReviewFrame(target, true, true);
  };

  return (
    <div
      role="group"
      aria-label={translate('content.designReview.toolMove')}
      data-ui="content.design-review.move-hud"
      data-focus-modality={modality}
      data-floating-ui-capture-transient="true"
      data-geometry-revision={geometryRevision}
      className={[
        'sniptale-design-review-chrome sniptale-compact-workspace pointer-events-auto fixed z-[2147483646]',
        'flex items-center gap-1.5 rounded-[8px] border border-[var(--sniptale-color-border-soft)]',
        'bg-[var(--sniptale-color-surface-panel)] px-2 py-1 text-[var(--sniptale-color-text-primary)] shadow-lg',
      ].join(' ')}
      style={{
        left,
        top,
        maxWidth: width,
        backgroundColor: 'rgb(from var(--sniptale-color-surface-panel) r g b / 1)',
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <ContentToolbarButton
        ref={handle}
        tone="utility"
        dataUi="content.design-review.move-element"
        className="!size-7 !min-h-7 !min-w-7 !p-0 touch-none"
        style={{ cursor: dragging ? 'grabbing' : 'grab' }}
        disabled={!supported}
        aria-label={translate('content.designReview.freeMove')}
        title={translate('content.designReview.moveHint')}
        data-sniptale-activation-bridge="off"
        onKeyDown={(event) =>
          nudgeElement(event, {
            position,
            supported,
            actions: props.actions,
            target,
            readPosition,
            setPosition,
            setError,
            failure,
          })
        }
        onBlur={finish}
      >
        <Move size={15} />
      </ContentToolbarButton>
      <MoveStatus
        error={error}
        supported={supported}
        position={position}
        coordinatesSupported={Boolean(coordinates)}
      />
      <div className="flex shrink-0 items-center gap-1 border-l border-[var(--sniptale-color-border-soft)] pl-1.5">
        {canReset ? (
          <ContentToolbarButton
            tone="utility"
            dataUi="content.design-review.move-reset"
            className="!size-7 !min-h-7 !min-w-7 !p-0 shrink-0"
            disabled={dragging}
            aria-label={resetLabel}
            title={resetLabel}
            onClick={resetTranslation}
          >
            <RotateCcw size={14} />
          </ContentToolbarButton>
        ) : null}
        <ContentToolbarButton
          tone="utility"
          dataUi="content.design-review.move-parent"
          className="!size-7 !min-h-7 !min-w-7 !p-0 shrink-0"
          disabled={!parent || dragging}
          aria-label={translate('content.designReview.workspaceParent')}
          title={translate('content.designReview.workspaceParent')}
          onClick={() => {
            if (parent) props.actions.navigateElement(parent);
          }}
        >
          <ArrowUp size={14} />
        </ContentToolbarButton>
        <ContentToolbarButton
          tone="utility"
          dataUi="content.design-review.move-inspect"
          className="!size-7 !min-h-7 !min-w-7 !p-0 shrink-0"
          aria-label={translate('content.designReview.toolInspect')}
          title={translate('content.designReview.toolInspect')}
          onClick={() => setDesignReviewTool('inspect')}
        >
          <ScanSearch size={14} />
        </ContentToolbarButton>
      </div>
    </div>
  );
}

function nudgeElement(
  event: import('react').KeyboardEvent<HTMLButtonElement>,
  args: {
    position: { x: number; y: number } | null;
    supported: boolean;
    actions: DesignReviewActions;
    target: Element;
    readPosition(): { x: number; y: number } | null;
    setPosition(value: { x: number; y: number }): void;
    setError(value: boolean): void;
    failure(): void;
  }
) {
  if (
    event.nativeEvent.isComposing ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    !args.position ||
    !args.supported
  )
    return;
  const step = event.shiftKey ? 10 : 1;
  const delta: Record<string, [number, number]> = {
    ArrowLeft: [-step, 0],
    ArrowRight: [step, 0],
    ArrowUp: [0, -step],
    ArrowDown: [0, step],
  };
  const offset = delta[event.key];
  if (!offset || !args.actions.tools) return;
  event.preventDefault();
  event.stopPropagation();
  const current = args.readPosition();
  if (!current) return;
  const next = { x: current.x + offset[0], y: current.y + offset[1] };
  void args.actions.tools
    .apply([{ property: 'translate', value: `${next.x}px ${next.y}px` }])
    .then(() => {
      args.setPosition(next);
      args.setError(false);
      showDesignReviewFrame(args.target, true, true);
    })
    .catch(args.failure);
}

function placeMoveControls(target: Element, uiScale: number) {
  const rect = getAbsolutePosition(target);
  const width = Math.min(360 * uiScale, window.innerWidth - 24);
  const height = 40 * uiScale;
  const below = rect.y + rect.height + 8;
  const above = rect.y - height - 28;
  const top = below + height <= window.innerHeight - 12 ? Math.max(72, below) : Math.max(72, above);
  const left = Math.max(12, Math.min(rect.x, window.innerWidth - width - 12));
  return { left, top, width };
}

function MoveStatus({
  error,
  supported,
  position,
  coordinatesSupported,
}: {
  error: boolean;
  supported: boolean;
  position: { x: number; y: number } | null;
  coordinatesSupported: boolean;
}) {
  return (
    <div
      className={[
        'min-w-0 text-[12px] leading-[17px] font-normal tabular-nums',
        error ? 'text-[var(--sniptale-color-danger)]' : 'text-[var(--sniptale-color-text-primary)]',
      ].join(' ')}
      role={error ? 'alert' : undefined}
    >
      {error ? (
        translate('content.designReview.toolApplyError')
      ) : supported && position ? (
        <span className="whitespace-nowrap">
          {`X ${position.x} · Y ${position.y}`} {translate('content.callout.unitPxSuffix')}
        </span>
      ) : (
        <span className="text-[var(--sniptale-color-text-secondary)]">
          {translate(
            coordinatesSupported
              ? 'content.designReview.moveUnsupported'
              : 'content.designReview.moveGeometryUnsupported'
          )}
        </span>
      )}
    </div>
  );
}
