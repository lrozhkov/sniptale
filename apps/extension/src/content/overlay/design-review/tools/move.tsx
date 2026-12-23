import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { ArrowUp, Layers, Move, RotateCcw, ScanSearch } from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { useOverflowTitle } from '../../../../ui/compact-inspector-controls/overflow-hint';
import { NumericStepper } from '../../../../ui/compact-inspector-controls/stepper';
import * as controlStyle from '../../../../ui/compact-inspector-controls/interactive-control-style';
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
import {
  normalizeZIndexValue,
  readPixelTranslation,
  stepZIndexValue,
  Z_INDEX_MIN,
  Z_INDEX_MAX,
} from '../settings/tools-model';
import type { DesignReviewActions, DesignReviewViewState } from '../types';
import { useNumericTargetBinding } from '../settings/numeric-field';

/** The Move input owner stays active independently of the inspector workspace. */
interface MoveSurfaceProps {
  enabled: boolean;
  actions: DesignReviewActions;
  onOpenInspect?: () => void;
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
    const next = readPosition();
    setPosition((current) => (current?.x === next?.x && current?.y === next?.y ? current : next));
  }, [readPosition, props.state.values.translate]);
  useEffect(() => setError(false), [target]);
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

interface HudSize {
  width: number;
  height: number;
}

function useMoveHudSize(
  enabled: boolean,
  hudRef: RefObject<HTMLDivElement | null>,
  layoutKey: string
): HudSize | null {
  const [size, setSize] = useState<HudSize | null>(null);
  useLayoutEffect(() => {
    const element = hudRef.current;
    if (!enabled || !element) {
      setSize(null);
      return;
    }
    const measure = () => {
      const rect = element.getBoundingClientRect();
      const width = Math.ceil(rect.width);
      const height = Math.ceil(rect.height);
      if (width <= 0 && height <= 0) return;
      setSize((current) =>
        current && current.width === width && current.height === height
          ? current
          : { width, height }
      );
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(element);
    return () => observer?.disconnect();
  }, [enabled, hudRef, layoutKey]);
  return size;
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
  const hudRef = useRef<HTMLDivElement>(null);
  const uiScale = useContentUiScale();
  const modality = useDesignReviewInputModality();
  const geometryRevision = useMoveGeometryRevision(props.enabled, target);
  const active = Boolean(props.enabled && target);
  const recordedChanges = target ? readDesignReviewRecord(target)?.propertyChanges : undefined;
  const recordedTranslate = recordedChanges?.find((change) => change.property === 'translate');
  const recordedZIndex = recordedChanges?.find((change) => change.property === 'z-index');
  const reviewModified = Boolean(
    recordedTranslate || props.state.modifiedProperties.includes('translate')
  );
  const autoLabel = translate('content.designReview.zIndexAuto');
  const zIndex = target
    ? (normalizeZIndexValue(
        props.state.values['z-index'] ??
          target.ownerDocument.defaultView?.getComputedStyle(target).zIndex ??
          'auto',
        autoLabel
      ) ?? 'auto')
    : 'auto';
  const zTargetBinding = useNumericTargetBinding(target);
  const zIndexDisplay = zIndex === 'auto' ? '' : zIndex;
  const zIndexModified = Boolean(
    recordedZIndex || props.state.modifiedProperties.includes('z-index')
  );
  const [zDraft, setZDraftState] = useState(zIndexDisplay);
  const zDraftRef = useRef(zIndexDisplay);
  const setZDraft = useCallback((value: string) => {
    zDraftRef.current = value;
    setZDraftState(value);
  }, []);
  const [zPointerFocus, setZPointerFocus] = useState(false);
  const zCommittedRef = useRef(zIndex);
  const zCancellingRef = useRef(false);
  useEffect(() => {
    setZDraft(zIndexDisplay);
    zCommittedRef.current = zIndex;
    zCancellingRef.current = false;
    setZPointerFocus(false);
  }, [zIndexDisplay, zIndex, target, setZDraft]);
  const hudLayoutKey = [
    uiScale,
    reviewModified ? 1 : 0,
    zIndexModified ? 1 : 0,
    zDraft.length,
    error ? 1 : 0,
    position ? 1 : 0,
  ].join(':');
  const measuredSize = useMoveHudSize(active, hudRef, hudLayoutKey);
  if (!props.enabled || !target) return null;
  const coordinates = dragging || readDesignReviewMoveCoordinates(target);
  const supported = Boolean(position && coordinates);
  const canReset = reviewModified || zIndexModified;
  const parent = props.state.treeNavigation.parent;
  const commitZIndex = (raw: string) => {
    if (dragging || !zTargetBinding.isCurrent()) return;
    const next = normalizeZIndexValue(raw, autoLabel);
    if (next === null) {
      setZDraft(zIndexDisplay);
      return;
    }
    setZDraft(next === 'auto' ? '' : next);
    if (next === zCommittedRef.current) return;
    zCommittedRef.current = next;
    props.actions.updateValue('z-index', next);
  };
  const stepLayer = (dir: -1 | 1) => {
    if (dragging || !zTargetBinding.isCurrent()) return;
    const next = stepZIndexValue(
      normalizeZIndexValue(zDraftRef.current, autoLabel) ?? zCommittedRef.current,
      dir
    );
    setZDraft(next);
    if (next === zCommittedRef.current) return;
    zCommittedRef.current = next;
    props.actions.updateValue('z-index', next);
  };
  const { left, top, maxWidth } = placeMoveControls(target, uiScale, measuredSize);
  const resetLabel = translate('content.designReview.moveResetPositionAndLayer');
  const resetMove = () => {
    if (!canReset || dragging) return;
    const restore = (
      [
        ['translate', recordedTranslate],
        ['z-index', recordedZIndex],
      ] as const
    ).flatMap(([property, change]) =>
      change
        ? [
            {
              property,
              value: change.before.value || null,
              priority:
                change.before.priority === 'important' ? ('important' as const) : ('' as const),
            },
          ]
        : []
    );
    const refresh = () => {
      finish();
      setPosition(readPosition());
      setError(false);
      if (target.isConnected) showDesignReviewFrame(target, true, true);
    };
    if (reviewModified && !recordedTranslate) props.actions.resetValue('translate');
    if (zIndexModified && !recordedZIndex) props.actions.resetValue('z-index');
    if (restore.length && props.actions.tools) {
      finish();
      void props.actions.tools.apply(restore).then(refresh).catch(failure);
    } else {
      if (recordedTranslate) props.actions.resetValue('translate');
      if (recordedZIndex) props.actions.resetValue('z-index');
      refresh();
    }
  };

  return (
    <div
      ref={hudRef}
      role="group"
      aria-label={translate('content.designReview.toolMove')}
      data-ui="content.design-review.move-hud"
      data-focus-modality={modality}
      data-floating-ui-capture-transient="true"
      data-geometry-revision={geometryRevision}
      className={[
        'sniptale-design-review-chrome sniptale-compact-workspace pointer-events-auto',
        'fixed z-[2147483646] box-border flex flex-wrap items-center gap-x-1.5 gap-y-1',
        'rounded-[8px] border border-[var(--sniptale-color-border-soft)]',
        'bg-[var(--sniptale-color-surface-panel)] px-2 py-1',
        'text-[var(--sniptale-color-text-primary)] shadow-lg',
      ].join(' ')}
      style={{
        left,
        top,
        maxWidth,
        backgroundColor: 'rgb(from var(--sniptale-color-surface-panel) r g b / 1)',
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <div className="flex min-w-[7.5rem] max-w-full flex-1 items-center gap-1.5">
        <ContentToolbarButton
          ref={handle}
          tone="utility"
          dataUi="content.design-review.move-element"
          className="!size-7 !min-h-7 !min-w-7 shrink-0 !p-0 touch-none"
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
          dragging={dragging}
          supported={supported}
          position={position}
          coordinatesSupported={Boolean(coordinates)}
        />
      </div>
      <div
        className={[
          'flex max-w-full shrink-0 items-center gap-1',
          'border-l border-[var(--sniptale-color-border-soft)] pl-1.5',
        ].join(' ')}
        data-ui="content.design-review.move-layer"
      >
        <Layers
          size={13}
          aria-hidden="true"
          className="shrink-0 text-[var(--sniptale-color-text-secondary)]"
        />
        <div
          key={zTargetBinding.key}
          data-ui="shared.ui.compact-inspector.numeric-value-field"
          data-stepper-placement="sides"
          data-stepper-density="paired"
          data-focus-appearance="quiet"
          style={{
            width: `calc(${Math.max(3, Math.min(11, zDraft.length || autoLabel.length + 1))}ch + 46px)`,
          }}
          className={[
            'group/compact-numeric relative flex shrink-0 items-center box-border',
            'sniptale-numeric-value sniptale-framed-stepper sniptale-design-review-move-z-index !h-7',
          ].join(' ')}
        >
          <span className="sniptale-numeric-entry">
            <input
              type="text"
              inputMode="numeric"
              data-ui="content.design-review.move-z-index-value"
              aria-label={translate('content.designReview.zIndex')}
              title={translate('content.designReview.zIndexHint')}
              placeholder={autoLabel}
              disabled={dragging}
              value={zDraft}
              data-pointer-focus={zPointerFocus || undefined}
              className={controlStyle.COMPACT_INLINE_VALUE_INPUT_CLASS_NAME}
              onPointerDown={() => setZPointerFocus(true)}
              onFocus={() => {
                zCancellingRef.current = false;
              }}
              onChange={(event) => {
                zCancellingRef.current = false;
                setZDraft(event.currentTarget.value);
              }}
              onBlur={(event) => {
                setZPointerFocus(false);
                if (zCancellingRef.current) {
                  zCancellingRef.current = false;
                  return;
                }
                commitZIndex(event.currentTarget.value);
              }}
              onKeyDown={(event) => {
                setZPointerFocus(false);
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                if (event.key === 'Enter') {
                  event.preventDefault();
                  commitZIndex(event.currentTarget.value);
                } else if (event.key === 'Escape') {
                  event.preventDefault();
                  event.stopPropagation();
                  zCancellingRef.current = true;
                  setZDraft(zIndexDisplay);
                  event.currentTarget.blur();
                } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                  event.preventDefault();
                  stepLayer(event.key === 'ArrowUp' ? 1 : -1);
                }
              }}
            />
          </span>
          <NumericStepper
            disabled={dragging}
            disableDecrease={zDraft === String(Z_INDEX_MIN)}
            disableIncrease={zDraft === String(Z_INDEX_MAX)}
            label={translate('content.designReview.zIndex')}
            labels={{
              decrease: translate('content.designReview.zIndexDecrement'),
              increase: translate('content.designReview.zIndexIncrement'),
            }}
            onStep={stepLayer}
          />
        </div>
      </div>
      <div
        className={[
          'flex max-w-full shrink-0 items-center gap-1',
          'border-l border-[var(--sniptale-color-border-soft)] pl-1.5',
        ].join(' ')}
      >
        {canReset ? (
          <ContentToolbarButton
            tone="utility"
            dataUi="content.design-review.move-reset"
            className="!size-7 !min-h-7 !min-w-7 !p-0 shrink-0"
            disabled={dragging}
            aria-label={resetLabel}
            title={resetLabel}
            onClick={resetMove}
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
          disabled={dragging}
          aria-label={translate('content.designReview.toolInspect')}
          title={translate('content.designReview.toolInspect')}
          onClick={() =>
            props.onOpenInspect ? props.onOpenInspect() : setDesignReviewTool('inspect')
          }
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

const MOVE_HUD_VIEWPORT_GAP = 12;
const MOVE_HUD_TOP_CLEARANCE = 72;
const MOVE_HUD_TARGET_GAP = 8;
const MOVE_HUD_ABOVE_GAP = 28;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

function placeMoveControls(target: Element, uiScale: number, measuredSize: HudSize | null) {
  const rect = getAbsolutePosition(target);
  const availableWidth = Math.max(0, window.innerWidth - MOVE_HUD_VIEWPORT_GAP * 2);
  const maxWidth = Math.min(480 * uiScale, availableWidth);
  const effectiveWidth =
    measuredSize && measuredSize.width > 0 ? Math.min(measuredSize.width, maxWidth) : maxWidth;
  const effectiveHeight =
    measuredSize && measuredSize.height > 0 ? measuredSize.height : 40 * uiScale;
  const maxTop = Math.max(
    MOVE_HUD_VIEWPORT_GAP,
    window.innerHeight - effectiveHeight - MOVE_HUD_VIEWPORT_GAP
  );
  const minTop = Math.min(MOVE_HUD_TOP_CLEARANCE, maxTop);
  const below = rect.y + rect.height + MOVE_HUD_TARGET_GAP;
  const above = rect.y - effectiveHeight - MOVE_HUD_ABOVE_GAP;
  const preferredTop =
    below + effectiveHeight <= window.innerHeight - MOVE_HUD_VIEWPORT_GAP
      ? below
      : above >= minTop
        ? above
        : Math.max(minTop, Math.min(below, maxTop));
  const top = clamp(preferredTop, minTop, maxTop);
  const left = clamp(
    rect.x,
    MOVE_HUD_VIEWPORT_GAP,
    window.innerWidth - effectiveWidth - MOVE_HUD_VIEWPORT_GAP
  );
  return { left, top, maxWidth };
}

function MoveStatus({
  dragging,
  error,
  supported,
  position,
  coordinatesSupported,
}: {
  dragging: boolean;
  error: boolean;
  supported: boolean;
  position: { x: number; y: number } | null;
  coordinatesSupported: boolean;
}) {
  const coordinateText =
    supported && position
      ? `X ${position.x} · Y ${position.y} ${translate('content.callout.unitPxSuffix')}`
      : null;
  const coordinateHint = useOverflowTitle<HTMLSpanElement>(
    dragging || error ? undefined : (coordinateText ?? undefined)
  );
  const statusText = error
    ? translate('content.designReview.toolApplyError')
    : (coordinateText ??
      translate(
        coordinatesSupported
          ? 'content.designReview.moveUnsupported'
          : 'content.designReview.moveGeometryUnsupported'
      ));
  return (
    <div
      className={[
        'min-w-0 flex-1 text-[12px] leading-[17px] font-normal tabular-nums',
        error ? 'text-[var(--sniptale-color-danger)]' : 'text-[var(--sniptale-color-text-primary)]',
      ].join(' ')}
      role={error ? 'alert' : undefined}
    >
      {error ? (
        <span className="block break-words">{statusText}</span>
      ) : coordinateText ? (
        <span className="block truncate" ref={coordinateHint.ref} title={coordinateHint.title}>
          {coordinateText}
        </span>
      ) : (
        <span className="block break-words text-[var(--sniptale-color-text-secondary)]">
          {statusText}
        </span>
      )}
    </div>
  );
}
