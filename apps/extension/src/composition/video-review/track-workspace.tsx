import {
  createContext,
  useCallback,
  useContext,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import type { ReviewInspectorTrackView } from './inspector-navigation';
import { ReviewInspectorSectionNavigation } from './inspector-section-navigation';
import { ReviewInspectorActionTray, type ReviewInspectorSection } from './inspector-sections';
import {
  Settings,
  ArrowLeft,
  Palette,
  Film,
  Volume2,
  Keyboard,
  Mouse,
  MousePointer2,
  Focus,
  Shapes,
  Captions,
  Mic,
  Music,
  Webcam,
  History,
  List,
} from 'lucide-react';
import { SequenceControlsContext } from './sequence-controls';
import { trackName } from './sequence-position';
import { reviewTrackTitleKeys } from './track-items';
import { reviewTrackEnabled } from '../../features/video/review/advanced/track-controls';
import type { QuickEditTrack, QuickEditUiState } from '../../features/video/review/advanced/types';
import { useOverflowTitle } from '../../ui/compact-inspector-controls/overflow-hint';
import { translate } from '../../platform/i18n';

import { ReviewButton, reviewCompactTrackButtonClassName } from './controls';
import { ListPlus } from 'lucide-react';

type RevealSlot = { host: HTMLSpanElement; track: QuickEditTrack };
const RegisterReveal = createContext<((slot: RevealSlot | null) => void) | undefined>(undefined);
const RevealTarget = createContext<RevealSlot | null>(null);

/** Each mounted editor connects its own inspector heading and timeline. */
export function ReviewTrackRevealProvider({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<RevealSlot | null>(null);
  return (
    <RegisterReveal value={setSlot}>
      <RevealTarget value={slot}>{children}</RevealTarget>
    </RegisterReveal>
  );
}

export function ReviewTrackRevealSlot({ track }: { track: QuickEditTrack }) {
  const register = useContext(RegisterReveal);
  const revealHost = useCallback(
    (host: HTMLSpanElement | null) => register?.(host ? { host, track } : null),
    [register, track]
  );
  return register ? <span className="contents" ref={revealHost} /> : null;
}

export function ReviewTrackReveal({
  layout,
  ui,
}: {
  layout: ReturnType<typeof import('./track-order').useReviewTrackOrder>;
  ui?: QuickEditUiState | undefined;
}) {
  const slot = useContext(RevealTarget);
  if (
    !slot ||
    (ui && !reviewTrackEnabled(ui, slot.track)) ||
    !layout.order.includes(slot.track) ||
    layout.visible.includes(slot.track)
  )
    return null;
  const track = slot.track;
  return createPortal(
    <ReviewButton
      label={translate('gallery.videoReview.showTimelineRow')}
      className={reviewCompactTrackButtonClassName}
      onClick={() => {
        layout.setVisible(track, true);
        if (!layout.pinned.has(track)) layout.setPinnedOnly(false);
      }}
    >
      <ListPlus size={14} aria-hidden />
    </ReviewButton>,
    slot.host
  );
}

/** Portal host inside ReviewTrackWorkspaceHeading for the active localized track section. */
export const ReviewTrackHeaderSectionSlotContext = createContext<HTMLElement | null>(null);

/** Lane navigation occupies the inspector header; unavailable settings have no tab. */
export function ReviewTrackWorkspaceHeading({
  id,
  track,
  onSectionSlot,
  styleLane,
  project,
  onSwitch,
}: {
  project?: boolean;
  onSwitch?: (() => void) | undefined;
  styleLane?: boolean;
  id: string;
  track: QuickEditTrack;
  onSectionSlot?: ((node: HTMLSpanElement | null) => void) | undefined;
}) {
  const video = useContext(SequenceControlsContext);
  const videoTitle =
    video?.track && (video.track.name || video.sequence.tracks.length > 1) && track === 'source'
      ? trackName(video, video.track.id)
      : translate(reviewTrackTitleKeys[track]);
  const title = project
    ? translate('gallery.videoReview.projectSettings')
    : styleLane
      ? translate('gallery.videoReview.overlayStyle') + ' · ' + videoTitle
      : videoTitle;
  const titleOverflow = useOverflowTitle<HTMLSpanElement>(title);
  const Icon = project
    ? Settings
    : {
        source: styleLane ? Palette : Film,
        originalAudio: Volume2,
        keyboard: Keyboard,
        mouse: Mouse,
        cursorMotion: MousePointer2,
        zoom: Focus,
        annotationEffects: Shapes,
        text: Captions,
        voiceover: Mic,
        music: Music,
        webcam: Webcam,
        actions: History,
      }[track];
  return (
    <h2
      id={`${id}-title`}
      data-ui="gallery.videoReview.trackHeading"
      className="review-track-heading flex min-w-0 items-center gap-1.5 text-sm font-semibold"
    >
      {onSwitch && (
        <ReviewButton
          className={reviewCompactTrackButtonClassName}
          data-ui="gallery.videoReview.projectSettings"
          label={project ? videoTitle : translate('gallery.videoReview.projectSettings')}
          onClick={onSwitch}
        >
          {project ? <ArrowLeft size={16} aria-hidden /> : <Settings size={16} aria-hidden />}
        </ReviewButton>
      )}
      <Icon
        size={16}
        className="shrink-0 text-[var(--sniptale-color-text-secondary)]"
        aria-hidden="true"
      />
      <span
        ref={titleOverflow.ref}
        className="review-track-heading-title truncate"
        title={titleOverflow.title}
      >
        {title}
      </span>
      {onSectionSlot ? (
        <span
          ref={onSectionSlot}
          className="review-track-heading-slot"
          data-ui="gallery.videoReview.trackHeadingSectionSlot"
        />
      ) : null}
    </h2>
  );
}

const TrackWorkspaceListVisibleContext = createContext(true);

/** Reports whether the enclosing track workspace currently shows its list tabpanel. */
export function useReviewTrackListVisible() {
  return useContext(TrackWorkspaceListVisibleContext);
}

/** Lane lists stay mounted while the common section row selects individual settings. */
export function ReviewTrackWorkspace({
  id,
  track,
  view,
  list,
  trackActions,
  sections,
}: {
  id: string;
  track: QuickEditTrack;
  view: ReviewInspectorTrackView;
  list: ReactNode;
  trackActions?: ReactNode;
  sections: readonly ReviewInspectorSection[];
}) {
  const headerSectionSlot = useContext(ReviewTrackHeaderSectionSlotContext);
  const [activeLabelClipped, setActiveLabelClipped] = useState(false);
  const read = useCallback(() => view.read(track), [view, track]);
  const { tab, section: remembered } = useSyncExternalStore(view.subscribe, read);
  const parameters = sections.filter((section) => section.id !== 'actions');
  const actions = sections.find((section) => section.id === 'actions');
  const current = parameters.find((section) => section.id === remembered) ?? parameters[0];
  const selected = tab === 'settings' && current ? current.id : 'list';
  const choices = [
    ...(view.project
      ? []
      : [{ id: 'list', label: translate('gallery.videoReview.trackTab'), icon: List }]),
    ...parameters,
  ];
  const activeChoice =
    choices.length > 1 ? choices.find((choice) => choice.id === selected) : undefined;
  const choose = (value: string) => {
    view.choose(track, value);
  };
  const breadcrumbOverflow = useOverflowTitle<HTMLSpanElement>(activeChoice?.label, {
    enabled: Boolean(headerSectionSlot && activeChoice && activeLabelClipped),
  });
  const headerBreadcrumb =
    headerSectionSlot && activeChoice && activeLabelClipped
      ? createPortal(
          <>
            <span className="review-track-heading-sep" aria-hidden="true">
              /
            </span>
            <span
              ref={breadcrumbOverflow.ref}
              className="review-track-heading-section truncate"
              title={breadcrumbOverflow.title}
              data-ui="gallery.videoReview.trackHeadingSection"
            >
              {activeChoice.label}
            </span>
          </>,
          headerSectionSlot
        )
      : null;
  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 flex-col"
      data-ui="gallery.videoReview.trackWorkspace"
    >
      {headerBreadcrumb}
      <ReviewInspectorSectionNavigation
        id={id}
        value={selected}
        items={choices}
        onChange={choose}
        variant="track"
        onActiveLabelClippedChange={setActiveLabelClipped}
      />
      <div
        id={`${id}-list`}
        role="tabpanel"
        aria-label={translate('gallery.videoReview.trackTab')}
        aria-labelledby={choices.length > 1 ? `${id}-list-tab` : undefined}
        hidden={selected !== 'list'}
        style={{ display: selected !== 'list' ? 'none' : undefined }}
        className={`flex min-h-0 flex-1 flex-col ${
          track === 'text' ? 'overflow-clip' : 'overflow-y-auto'
        }`}
      >
        {trackActions}
        <TrackWorkspaceListVisibleContext value={selected === 'list'}>
          {list}
        </TrackWorkspaceListVisibleContext>
      </div>
      {selected !== 'list' && current ? (
        <div
          key={current.id}
          role="tabpanel"
          id={`${id}-${current.id}`}
          aria-label={current.label}
          aria-labelledby={choices.length > 1 ? `${id}-${current.id}-tab` : undefined}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-3"
        >
          {current.content}
        </div>
      ) : null}
      {actions ? <ReviewInspectorActionTray>{actions.content}</ReviewInspectorActionTray> : null}
    </div>
  );
}
