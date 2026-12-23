import { RippleSyncButton } from './sequence-sync';
import {
  GraphicsRowContext,
  VideoOutputBlockedContext,
  VideoOwnerContext,
  useVideoHeaderDrag,
} from './sequence-rows';
import { ReviewTimelineMultiSelectionContext } from './selection-actions';
import { createPortal } from 'react-dom';
import { useReviewTrackHeader } from './timeline-panes';
import {
  createContext,
  memo,
  useCallback,
  useContext,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type {
  QuickEditTrack,
  QuickEditUiState,
  ReviewTimelineTrack,
} from '../../features/video/review/advanced/types';
import { reviewTrackEnabled } from '../../features/video/review/advanced/track-controls';
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  GripVertical,
  EyeOff,
  ListMinus,
  ListPlus,
  LockKeyhole,
  LockKeyholeOpen,
  Pin,
  PinOff,
  Power,
  type LucideIcon,
} from 'lucide-react';
import { translate, useAppLocale } from '../../platform/i18n';
import {
  ReviewButton,
  reviewCompactTrackButtonClassName,
  reviewNeutralCompactTrackButtonClassName,
} from './controls';
import type { useReviewTrackOrder } from './track-order';
import './track-row.css';

export { reviewTrackMetrics } from './track-metrics';

type ReviewTrackControlsState = {
  ui: QuickEditUiState;
  configuring: boolean;
  selectedTrack?: QuickEditTrack | null;
  selectable?: Partial<Record<QuickEditTrack, boolean>>;
  selectTrack?(track: QuickEditTrack): void;
  focusItemTrack?(track: QuickEditTrack): void;
  busy: boolean;
  unavailable: Partial<Record<QuickEditTrack, boolean>>;
  setLocked?(track: ReviewTimelineTrack, locked: boolean): void;
  setEnabled(track: Exclude<QuickEditTrack, 'source'>, enabled: boolean): void;
  order?: ReturnType<typeof useReviewTrackOrder>;
};
type LaneSnapshot = Pick<
  ReviewTrackControlsState,
  'busy' | 'selectTrack' | 'focusItemTrack' | 'setEnabled' | 'setLocked'
> & {
  locked: boolean;
  enabled: boolean;
  unavailable: boolean;
  selectable: boolean;
  selectedTrack: QuickEditTrack | null;
  pinned: boolean;
  hidden: boolean;
  splitMusic: boolean;
  order?: Pick<
    ReturnType<typeof useReviewTrackOrder>,
    'interaction' | 'togglePin' | 'setVisible' | 'toggleMusic'
  >;
};

type LaneControls = LaneSnapshot & { configuring: boolean };

// Configuration reveals every group at once. Deliver it with the tree change,
// not as a second synchronous commit to each row after layout.
const TrackConfigurationContext = createContext(false);

/** A mounted timeline publishes lane flags separately from its latest command receivers. */
function createTrackControlsStore(initial: ReviewTrackControlsState | null) {
  let current = initial;
  const snapshots = new Map<ReviewTimelineTrack, LaneSnapshot | null>();
  const listeners = new Map<ReviewTimelineTrack, Set<() => void>>();
  const selectTrack = (track: QuickEditTrack) => current?.selectTrack?.(track);
  const focusItemTrack = (track: QuickEditTrack) => current?.focusItemTrack?.(track);
  const setLocked = (track: ReviewTimelineTrack, locked: boolean) =>
    current?.setLocked?.(track, locked);
  const setEnabled: ReviewTrackControlsState['setEnabled'] = (track, enabled) =>
    current?.setEnabled(track, enabled);
  const order: NonNullable<LaneControls['order']> = {
    toggleMusic: () => current?.order?.toggleMusic(),
    setVisible: (track, show) => current?.order?.setVisible(track, show),
    togglePin: (track) => current?.order?.togglePin(track),
    interaction: (track) => ({
      onPointerDown: (event) => current?.order?.interaction(track).onPointerDown(event),
      onKeyDown: (event) => current?.order?.interaction(track).onKeyDown(event),
    }),
  };
  const describe = (key: ReviewTimelineTrack): LaneSnapshot | null => {
    const track =
      key === 'canvasGraphics'
        ? 'annotationEffects'
        : key === 'style' || key === 'composition'
          ? 'source'
          : key;
    return current
      ? {
          locked: track !== 'actions' && current.ui.lockedTracks?.[key] === true,
          ...(current.setLocked ? { setLocked } : {}),
          enabled: reviewTrackEnabled(current.ui, track),
          unavailable: !!current.unavailable[track],
          selectable: !!current.selectable?.[track],
          selectedTrack: current.selectedTrack === track ? track : null,
          busy: current.busy,
          splitMusic: track === 'music' && !!current.order?.splitMusic,
          hidden: current.order?.isHidden(key) ?? false,
          pinned: current.order?.pinned.has(key) ?? false,
          setEnabled,
          ...(current.selectTrack ? { selectTrack } : {}),
          ...(current.focusItemTrack ? { focusItemTrack } : {}),
          ...(current.order ? { order } : {}),
        }
      : null;
  };
  return {
    read(track: ReviewTimelineTrack) {
      if (snapshots.has(track)) return snapshots.get(track) ?? null;
      const snapshot = describe(track);
      snapshots.set(track, snapshot);
      return snapshot;
    },
    subscribe(track: ReviewTimelineTrack, listener: () => void) {
      let lane = listeners.get(track);
      if (!lane) {
        lane = new Set();
        listeners.set(track, lane);
      }
      lane.add(listener);
      return () => {
        lane.delete(listener);
      };
    },
    update(value: ReviewTrackControlsState | null) {
      current = value;
      const changed: ReviewTimelineTrack[] = [];
      const fields = [
        'locked',
        'setLocked',
        'enabled',
        'unavailable',
        'selectable',
        'selectedTrack',
        'busy',
        'pinned',
        'hidden',
        'splitMusic',
        'selectTrack',
        'focusItemTrack',
        'order',
      ] as const;
      for (const [track, previous] of snapshots) {
        const next = describe(track);
        if (
          previous === next ||
          (previous && next && fields.every((field) => previous[field] === next[field]))
        )
          continue;
        snapshots.set(track, next);
        changed.push(track);
      }
      // Update every cached snapshot before a subscriber can read another lane.
      for (const track of changed)
        for (const listener of [...(listeners.get(track) ?? [])]) listener();
    },
  };
}

const TrackControlsContext = createContext<ReturnType<typeof createTrackControlsStore> | null>(
  null
);

// The same settings actions repeat on each nested lane. Render the Lucide
// paths once per editor, leaving color and accessible names on the buttons.
const trackActions = {
  reorder: [GripVertical, 12],
  enable: [Power, 14],
  show: [ListPlus, 16],
  hide: [ListMinus, 16],
  locked: [LockKeyhole, 13],
  unlocked: [LockKeyholeOpen, 13],
  pinned: [Pin, 12],
  unpinned: [PinOff, 12],
} as const;
type TrackAction = keyof typeof trackActions;
const TrackActionContext = createContext<Record<TrackAction, ReactNode> | null>(null);

function useTrackActionIcons() {
  const id = useId();
  return useMemo(() => {
    const icons = {} as Record<TrackAction, ReactNode>;
    const definitions = (Object.keys(trackActions) as TrackAction[]).map((action) => {
      const [Icon, size] = trackActions[action];
      const name = id + '-' + action;
      icons[action] = (
        <svg width={size} height={size} aria-hidden="true">
          <use href={'#' + name} />
        </svg>
      );
      return (
        <Icon
          key={action}
          id={name}
          size={size}
          strokeWidth="var(--sniptale-control-icon-stroke)"
        />
      );
    });
    return {
      icons,
      sprite: (
        <svg width="0" height="0" aria-hidden="true" className="absolute pointer-events-none">
          <defs>{definitions}</defs>
        </svg>
      ),
    };
  }, [id]);
}

/** Shares committed lane flags and stable commands within one timeline lifetime. */
export function ReviewTrackControlsProvider({
  value,
  children,
}: {
  value: ReviewTrackControlsState | null;
  children?: ReactNode;
}) {
  const [store] = useState(() => createTrackControlsStore(value));
  const { icons, sprite } = useTrackActionIcons();
  useLayoutEffect(() => store.update(value), [store, value]);
  return (
    <TrackControlsContext.Provider value={store}>
      <TrackConfigurationContext.Provider value={value?.configuring ?? false}>
        {sprite}
        <TrackActionContext.Provider value={icons}>{children}</TrackActionContext.Provider>
      </TrackConfigurationContext.Provider>
    </TrackControlsContext.Provider>
  );
}

function useTrackControls(track: ReviewTimelineTrack | undefined) {
  const store = useContext(TrackControlsContext);
  const subscribe = useCallback(
    (listener: () => void) => (store && track ? store.subscribe(track, listener) : () => {}),
    [store, track]
  );
  const read = useCallback(() => (store && track ? store.read(track) : null), [store, track]);
  return useSyncExternalStore(subscribe, read, read);
}

export function useReviewMusicSplit(track: 'music' | 'voiceover') {
  return useTrackControls(track === 'music' ? track : undefined)?.splitMusic ?? false;
}

type TrackVisibilityProps = {
  track: QuickEditTrack;
  label: string;
  enabled: boolean;
  icon: LucideIcon;
  disabled?: boolean | undefined;
  className?: string | undefined;
  onToggle(): void;
};

/** Visibility actions cannot bypass an off lane master; commands use committed receivers. */
export function ReviewTrackVisibilityButton({ track, onToggle, ...props }: TrackVisibilityProps) {
  const controls = useTrackControls(track);
  const global = useContext(GraphicsRowContext)?.global;
  const unavailable = !global && controls && (!controls.enabled || controls.unavailable);
  const output = useContext(VideoOwnerContext)?.output;
  const blocked = useContext(VideoOutputBlockedContext);
  const action = props.enabled && output ? output.toggle : onToggle;
  const receiver = useRef(action);
  useLayoutEffect(() => {
    receiver.current = action;
  }, [action]);
  const toggle = useCallback(() => receiver.current(), []);
  return (
    <ReviewTrackVisibilityPresentation
      {...props}
      track={track}
      enabled={props.enabled && !output?.hidden}
      icon={output?.hidden ? EyeOff : props.icon}
      disabled={
        props.disabled ||
        !!unavailable ||
        !!output?.disabled ||
        !!(output && (blocked || controls?.locked))
      }
      onToggle={toggle}
    />
  );
}

/** Visual flags and the current glyph change independently from command closures. */
const ReviewTrackVisibilityPresentation = memo(function ReviewTrackVisibilityPresentation({
  track,
  label,
  enabled,
  icon: Icon,
  onToggle,
  ...props
}: TrackVisibilityProps) {
  useAppLocale();
  return (
    <ReviewButton
      {...props}
      label={label}
      title={track === 'originalAudio' ? label : undefined}
      data-review-hint={trackOutputHint(track, enabled, label)}
      aria-pressed={enabled}
      onClick={onToggle}
    >
      <Icon size={14} aria-hidden="true" />
    </ReviewButton>
  );
});

function trackOutputHint(track: QuickEditTrack, enabled: boolean, label: string) {
  if (track === 'originalAudio') return label;
  if (track === 'music' || track === 'voiceover')
    return translate(enabled ? 'gallery.videoReview.muteTrack' : 'gallery.videoReview.unmuteTrack');
  if (track === 'text')
    return translate(
      enabled ? 'gallery.videoReview.hideVideoCaptions' : 'gallery.videoReview.showVideoCaptions'
    );
  return translate(
    enabled ? 'gallery.videoReview.hideFromVideo' : 'gallery.videoReview.showInVideo'
  );
}

function trackStatusHint(track: QuickEditTrack, unavailable: boolean, enabled: boolean) {
  if (track === 'source') return translate('gallery.videoReview.sourceTrackAlwaysEnabled');
  if (unavailable) return translate('gallery.videoReview.trackUnavailable');
  return translate(
    enabled ? 'gallery.videoReview.disableTrack' : 'gallery.videoReview.enableTrack'
  );
}

type TrackRowProps = {
  leading?: ReactNode;
  label: string;
  videoTrack?: { selected: boolean; select(): void } | undefined;
  styleToggle?: { enabled: boolean; disabled: boolean; toggle(): void } | undefined;
  track?: QuickEditTrack | 'composition';
  placeholder?: boolean;
  ruler?: boolean;
  /** Muted output remains editable; controls and selection contours stay distinct. */
  muted?: boolean;
  icon?: LucideIcon;
  /** The ruler owns arbitrary live controls instead of a track glyph. */
  rulerContent?: ReactNode;
  headerRows?: ReactNode;
  controls?: ReactNode;
  children: ReactNode;
};

/** Shared row geometry keeps track controls outside the time-coordinate surface. */
export function ReviewTrackRow(props: TrackRowProps) {
  const composition = props.track === 'composition';
  const track = props.track === 'composition' ? 'source' : props.track;
  const scope = useContext(VideoOwnerContext);
  const graphics = useContext(GraphicsRowContext);
  const key = graphics?.global
    ? 'canvasGraphics'
    : scope?.detail === 'style'
      ? 'style'
      : props.track;
  const snapshot = useTrackControls(key);
  const configuring = useContext(TrackConfigurationContext);
  const shared = useMemo(
    () => (snapshot ? { ...snapshot, configuring } : null),
    [snapshot, configuring]
  );
  const localControls = useMemo(
    () =>
      shared && props.videoTrack
        ? {
            ...shared,
            configuring: key !== 'source' && shared.configuring,
            selectedTrack: props.videoTrack.selected ? shared.selectedTrack : null,
            selectTrack: props.videoTrack.select,
          }
        : shared && scope?.detail
          ? {
              ...shared,
              selectedTrack: scope.current ? shared.selectedTrack : null,
              selectTrack: (lane: QuickEditTrack) => {
                scope.activate();
                shared.selectTrack?.(lane);
              },
              focusItemTrack: (lane: QuickEditTrack) => {
                scope.activate();
                shared.focusItemTrack?.(lane);
              },
            }
          : shared,
    [shared, props.videoTrack, scope, key]
  );
  const controls = useMemo((): LaneControls | null => {
    if (!localControls || !graphics || track !== 'annotationEffects') return localControls;
    const { editor, global } = graphics;
    const canvas = graphics.canvas;
    const base = localControls;
    return {
      ...base,
      ...(global
        ? {
            enabled: !!canvas?.enabled,
            selectable: !!canvas?.enabled,
            locked: !!canvas?.locked,
            setLocked: (_track, locked) => void graphics.updateCanvas({ locked }),
            setEnabled: (_track, enabled) => void graphics.updateCanvas({ enabled }),
          }
        : {}),
      selectedTrack: editor.canvasActive === global ? base.selectedTrack : null,
      selectTrack: (lane) => {
        editor.selectCanvas(global);
        base.selectTrack?.(lane);
      },
      focusItemTrack: (lane) => {
        editor.selectCanvas(global);
        base.focusItemTrack?.(lane);
      },
    };
  }, [graphics, localControls, track]);
  const unavailable = !!(track && controls?.unavailable);
  const enabled = !!(track && controls?.enabled) && !unavailable && !props.placeholder;
  const multiSelection = useContext(ReviewTimelineMultiSelectionContext);
  const muted = !!props.muted || !!scope?.output?.hidden || !!(track && controls && !enabled);
  const visible =
    !(props.placeholder && !controls?.configuring) &&
    !(track && controls && !controls.configuring && (unavailable || !controls.enabled));
  const placement = useReviewTrackHeader(visible, !!props.ruler);
  if (!visible) return null;
  const header = (
    <ReviewTrackHeader
      row={{
        track: props.track,
        leading: props.leading,
        styleToggle: props.styleToggle,
        label: props.label,
        icon: props.icon,
        controls: props.controls,
        ruler: props.ruler,
        rulerContent: props.rulerContent,
        headerRows: props.headerRows,
        muted,
      }}
      controls={controls}
      enabled={enabled}
      unavailable={unavailable}
    />
  );
  return (
    <div
      ref={placement.body}
      data-review-owner={graphics?.global ? 'canvas' : scope?.id}
      data-review-detail={scope?.detail}
      data-review-track={graphics?.global ? 'canvasGraphics' : props.track}
      data-review-roles-expanded={props.headerRows ? 'true' : undefined}
      data-review-track-pinned={
        controls?.pinned && (!scope || scope.detail === 'style' || (scope.single && !scope.detail))
          ? ''
          : undefined
      }
      data-review-track-selected={!!track && controls?.selectedTrack === track ? 'true' : 'false'}
      data-review-track-muted={muted ? 'true' : 'false'}
      className={[
        placement.header
          ? 'grid grid-cols-1'
          : 'grid grid-cols-[var(--review-track-gutter,192px)_minmax(0,1fr)]',
        track ? 'mt-1' : '',
      ].join(' ')}
    >
      {placement.header ? createPortal(header, placement.header) : header}
      <div
        data-review-track-content
        className="relative min-w-0"
        onKeyDownCapture={(event) => {
          if (
            track &&
            (event.key === 'Enter' || event.key === ' ') &&
            event.target instanceof Element &&
            event.target.closest('[data-review-removal-key],button,[role="button"]')
          )
            controls?.focusItemTrack?.(track);
        }}
        onPointerDownCapture={(event) => {
          if (!track || (!enabled && !controls?.selectable) || controls?.busy || event.button !== 0)
            return;
          if (
            event.target instanceof Element &&
            event.target.closest('[data-review-removal-key],button,[role="button"]')
          ) {
            controls?.focusItemTrack?.(track);
            multiSelection?.captureModified(event);
            return;
          }
          if (
            !(event.target instanceof Element) ||
            event.target.closest(
              'button,input,select,textarea,a,[role="button"],[data-audio-id],[data-text-id],[data-review-removal-key]'
            )
          )
            return;
          // The composition lane selects its own result-time interval at the pointer.
          if (composition) return;
          // Empty-space gestures on the active lane retain its drawing tool and inspector.
          if (controls?.selectedTrack === track && scope?.detail !== 'style') return;
          controls?.selectTrack?.(track);
        }}
      >
        {props.children}
      </div>
    </div>
  );
}

/** Header controls have the same admission and presentation in either pane layout. */
function ReviewTrackHeader({
  row: props,
  controls,
  enabled,
  unavailable,
}: {
  row: {
    leading?: ReactNode;
    styleToggle: TrackRowProps['styleToggle'];
    track: TrackRowProps['track'];
    muted: TrackRowProps['muted'];
    label: TrackRowProps['label'];
    icon: TrackRowProps['icon'];
    controls: TrackRowProps['controls'];
    ruler: TrackRowProps['ruler'];
    rulerContent: TrackRowProps['rulerContent'];
    headerRows: TrackRowProps['headerRows'];
  };
  controls: LaneControls | null;
  enabled: boolean;
  unavailable: boolean;
}) {
  const track = props.track === 'composition' ? 'source' : props.track;
  const owner = useContext(VideoOwnerContext);
  const global = useContext(GraphicsRowContext)?.global;
  const controlTrack = global
    ? 'canvasGraphics'
    : owner?.detail === 'style'
      ? 'style'
      : props.track;
  const musicDisclosure =
    track === 'music' && controls?.order && !controls.configuring ? (
      <ReviewButton
        data-review-disclosure=""
        label={translate(
          controls.splitMusic
            ? 'gallery.videoReview.mergeMusicRoles'
            : 'gallery.videoReview.splitMusicRoles'
        )}
        aria-expanded={controls.splitMusic}
        disabled={controls.busy}
        className={reviewCompactTrackButtonClassName}
        onClick={controls.order.toggleMusic}
      >
        {controls.splitMusic ? (
          <ChevronDown size={14} aria-hidden />
        ) : (
          <ChevronRight size={14} aria-hidden />
        )}
      </ReviewButton>
    ) : null;
  const headerMain = (
    <>
      {props.leading}
      {musicDisclosure}
      <ReviewTrackHeaderIdentity
        track={track}
        styleToggle={props.styleToggle}
        controlTrack={controlTrack}
        label={props.label}
        icon={props.icon}
        muted={props.muted}
        controls={controls}
        enabled={enabled}
        unavailable={unavailable}
      />
      <div data-track-controls className="flex shrink-0 items-center">
        {props.controls}
      </div>
    </>
  );
  return (
    <div
      data-review-header-ruler={props.ruler ? '' : undefined}
      data-review-header-owner={owner?.id}
      data-review-header-detail={owner?.detail}
      data-review-header-track={controlTrack}
      data-review-header-hidden={controls?.hidden ? '' : undefined}
      data-review-header-selected={!!track && controls?.selectedTrack === track ? 'true' : 'false'}
      data-review-header-muted={props.muted ? 'true' : 'false'}
      data-review-roles-expanded={props.headerRows ? 'true' : undefined}
      data-ui="gallery.videoReview.trackHeader"
      className={[
        'sticky left-0 z-30 flex h-full min-w-0',
        props.headerRows || musicDisclosure
          ? 'flex-col items-stretch !justify-start'
          : 'items-center gap-1',
        'border-r border-[var(--sniptale-color-border-soft)]',
        'bg-[var(--sniptale-color-surface-panel)] px-2',
      ].join(' ')}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {props.ruler ? (
        props.rulerContent
      ) : props.headerRows || musicDisclosure ? (
        <>
          <div data-review-header-bar="" className="flex min-w-0 shrink-0 items-center gap-1">
            {headerMain}
          </div>
          {props.headerRows}
        </>
      ) : (
        headerMain
      )}
    </div>
  );
}

/** Lane identity changes independently from live item content and lane action receivers. */
const ReviewTrackHeaderIdentity = memo(function ReviewTrackHeaderIdentity({
  controls,
  enabled,
  unavailable,
  ...props
}: {
  track: QuickEditTrack | undefined;
  controlTrack: ReviewTimelineTrack | undefined;
  styleToggle: TrackRowProps['styleToggle'];
  label: TrackRowProps['label'];
  icon: TrackRowProps['icon'];
  muted: TrackRowProps['muted'];
  controls: LaneControls | null;
  enabled: boolean;
  unavailable: boolean;
}) {
  useAppLocale();
  const track = props.track;
  const controlTrack = props.controlTrack ?? track;
  const sort = useVideoHeaderDrag();
  const style = props.styleToggle;
  const checked = style?.enabled ?? enabled;
  const Icon = props.icon;
  const icon = Icon ? <Icon className="shrink-0" size={14} aria-hidden="true" /> : null;
  const actions = useContext(TrackActionContext);
  return (
    <>
      {controlTrack && controls?.configuring && controls.order ? (
        <ReviewButton
          label={`${translate('gallery.videoReview.trackReorder')}: ${props.label}`}
          disabled={controls.busy}
          className={`${reviewCompactTrackButtonClassName} review-track-reorder !h-6 !min-h-6 !w-5 !px-0`}
          {...controls.order.interaction(controlTrack)}
        >
          {actions?.reorder}
        </ReviewButton>
      ) : null}
      {track === 'source' && !style && controls?.configuring ? (
        <span aria-hidden className="w-7 shrink-0" />
      ) : null}
      {track && (track !== 'source' || style) && controls?.configuring ? (
        <ReviewButton
          className={`${reviewCompactTrackButtonClassName} review-track-switch shrink-0`}
          title=""
          role="switch"
          aria-checked={checked}
          disabled={unavailable || controls.busy || !!style?.disabled}
          label={`${translate('gallery.videoReview.trackEnabled')}: ${props.label}`}
          data-review-hint={
            style
              ? translate(
                  checked
                    ? 'gallery.videoReview.sequenceStyleHide'
                    : 'gallery.videoReview.sequenceStyleShow'
                )
              : trackStatusHint(track, unavailable, enabled)
          }
          onClick={
            style
              ? style.toggle
              : track !== 'source'
                ? () => controls.setEnabled(track, !enabled)
                : undefined
          }
        >
          {actions?.enable}
        </ReviewButton>
      ) : null}
      {controlTrack && controls?.configuring && controls.order ? (
        <ReviewButton
          label={
            translate(
              controls.hidden
                ? 'gallery.videoReview.showTimelineRow'
                : 'gallery.videoReview.hideTimelineRow'
            ) +
            ' · ' +
            props.label
          }
          disabled={controls.busy}
          data-review-row-visibility=""
          aria-pressed={controls.hidden}
          className={reviewCompactTrackButtonClassName + ' !h-6 !min-h-6 !w-6 !px-1'}
          onClick={() => controls.order?.setVisible(controlTrack, controls.hidden)}
        >
          {actions?.[controls.hidden ? 'show' : 'hide']}
        </ReviewButton>
      ) : null}
      {controls?.configuring &&
        (controlTrack === 'music' || controlTrack === 'voiceover' || controlTrack === 'text') && (
          <RippleSyncButton lane={controlTrack} />
        )}
      {controlTrack &&
      controlTrack !== 'actions' &&
      controls?.setLocked &&
      (controls.configuring || controls.locked) ? (
        <ReviewButton
          label={
            translate(
              controls.locked ? 'gallery.videoReview.trackUnlock' : 'gallery.videoReview.trackLock'
            ) +
            ' · ' +
            props.label
          }
          disabled={controls.busy}
          aria-pressed={controls.locked}
          data-review-track-locked={controls.locked}
          className={reviewCompactTrackButtonClassName}
          onClick={() => controls.setLocked?.(controlTrack, !controls.locked)}
        >
          {actions?.[controls.locked ? 'locked' : 'unlocked']}
        </ReviewButton>
      ) : null}
      {controlTrack && controls?.configuring && controls.order ? (
        <ReviewButton
          label={`${translate('gallery.videoReview.trackPinned')}: ${props.label}`}
          title={undefined}
          data-review-hint={translate(
            controls.pinned ? 'gallery.videoReview.unpinTrack' : 'gallery.videoReview.pinTrack'
          )}
          aria-pressed={controls.pinned}
          disabled={controls.busy}
          className={`${reviewCompactTrackButtonClassName} review-track-pin !h-6 !min-h-6 !w-6 !px-1`}
          onClick={() => controls.order?.togglePin(controlTrack)}
        >
          {actions?.[controls.pinned ? 'pinned' : 'unpinned']}
        </ReviewButton>
      ) : null}
      {track && controls?.selectTrack ? (
        <button
          type="button"
          data-review-track-select
          {...sort}
          aria-pressed={controls.selectedTrack === track}
          disabled={(!enabled && !controls.selectable) || controls.busy}
          className="review-track-select flex min-w-0 flex-1 items-center gap-1 text-left"
          data-review-hint={props.label}
          onClick={() => controls.selectTrack?.(track)}
        >
          {icon}
          <span className="review-track-label-slot min-w-0 flex-1 overflow-hidden text-[11px]">
            <span data-track-label className="inline-block whitespace-nowrap">
              {props.label}
            </span>
          </span>
        </button>
      ) : Icon ? (
        <Icon size={14} className="shrink-0" aria-hidden="true" />
      ) : null}
      {!controls?.selectTrack ? (
        <span
          className="review-track-label-slot min-w-0 flex-1 overflow-hidden text-[11px]"
          data-review-hint={props.label}
        >
          <span data-track-label className="inline-block whitespace-nowrap">
            {props.label}
          </span>
        </span>
      ) : null}
    </>
  );
});

/** Removed source intervals stay visible, but cannot look like sounding/active clip content. */
export function ReviewTrackCuts({
  projection,
}: {
  projection?: import('./track-projection').ReviewTrackProjection | undefined;
}) {
  return projection?.cuts.map((cut) => {
    const left = projection.focus.position(cut.sourceStart);
    const right = projection.focus.position(cut.sourceEnd, 'end');
    return (
      <div
        key={cut.sourceStart}
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 z-10 bg-[var(--sniptale-color-surface-panel)]
          opacity-80 border-x border-dashed border-[var(--sniptale-color-border-soft)]"
        style={{ left: `${left * 100}%`, width: `${(right - left) * 100}%` }}
      />
    );
  });
}

/** Timeline density is a view preference, separate from enabled/editing state. */
export function ReviewTrackHeightButton(props: { compact: boolean; onToggle(): void }) {
  return (
    <ReviewButton
      label={translate('gallery.videoReview.compactTrackHeight')}
      title={translate(
        props.compact
          ? 'gallery.videoReview.normalTrackHeight'
          : 'gallery.videoReview.compactTrackHeight'
      )}
      aria-pressed={props.compact}
      className={`${reviewNeutralCompactTrackButtonClassName} !h-6 !min-h-6 !w-6 !px-1`}
      onClick={props.onToggle}
    >
      {props.compact ? (
        <ChevronsUpDown size={14} aria-hidden />
      ) : (
        <ChevronsDownUp size={14} aria-hidden />
      )}
    </ReviewButton>
  );
}

/** Reveal a newly selected subrow after the panes measure their pinned headers. */
export function revealSelectedTrackItem(node: HTMLDivElement | null) {
  const viewport = node?.closest<HTMLElement>('[data-ui="gallery.videoReview.timelineViewport"]');
  if (!node || !viewport) return;
  const frame = requestAnimationFrame(() => {
    if (!node.isConnected) return;
    const bounds = viewport.getBoundingClientRect();
    const rect = node.getBoundingClientRect();
    const inset = node.closest('[data-review-track-pinned]')
      ? 0
      : parseFloat(viewport.style.scrollPaddingBlockStart) || 0;
    const top = bounds.top + inset;
    if (rect.bottom > bounds.bottom) viewport.scrollTop += rect.bottom - bounds.bottom + 4;
    else if (rect.top < top) viewport.scrollTop += rect.top - top - 4;
  });
  return () => cancelAnimationFrame(frame);
}
