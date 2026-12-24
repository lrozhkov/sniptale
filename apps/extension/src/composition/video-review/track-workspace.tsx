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
import {
  ReviewInspectorActionTray,
  ReviewInspectorSections,
  useAllInspectorSections,
  type ReviewInspectorSection,
} from './inspector-sections';
import {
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
  FileText,
  List,
} from 'lucide-react';
import { SequenceControlsContext } from './use-sequence-controls';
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
  canvasGraphics,
  layout,
  ui,
}: {
  canvasGraphics?: boolean | undefined;
  layout: ReturnType<typeof import('./track-order').useReviewTrackOrder>;
  ui?: QuickEditUiState | undefined;
}) {
  const slot = useContext(RevealTarget);
  const global = slot?.track === 'annotationEffects' && canvasGraphics;
  const track = global ? 'canvasGraphics' : slot?.track;
  if (
    !slot ||
    !track ||
    (!global && ui && !reviewTrackEnabled(ui, slot.track)) ||
    !layout.order.includes(track) ||
    layout.visible.includes(track)
  )
    return null;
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
  canvasGraphics,
}: {
  styleLane?: boolean;
  canvasGraphics?: boolean | undefined;
  id: string;
  track: QuickEditTrack;
  onSectionSlot?: ((node: HTMLSpanElement | null) => void) | undefined;
}) {
  const video = useContext(SequenceControlsContext);
  const videoTitle =
    video?.track && (video.track.name || video.sequence.tracks.length > 1) && track === 'source'
      ? trackName(video, video.track.id)
      : translate(reviewTrackTitleKeys[track]);
  const title = styleLane
    ? translate('gallery.videoReview.overlayStyle') + ' · ' + videoTitle
    : track === 'annotationEffects' && canvasGraphics
      ? videoTitle + ' · ' + translate('gallery.videoReview.canvas')
      : videoTitle;
  const titleOverflow = useOverflowTitle<HTMLSpanElement>(title);
  const Icon = {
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
      className="review-track-heading flex min-w-0 items-center gap-2 text-sm font-semibold"
    >
      <Icon
        size={18}
        className="review-inspector-header-icon shrink-0 text-[var(--sniptale-color-text-secondary)]"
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
  const showAll = useAllInspectorSections();
  const headerSectionSlot = useContext(ReviewTrackHeaderSectionSlotContext);
  const [activeLabelClipped, setActiveLabelClipped] = useState(false);
  const read = useCallback(() => view.read(track), [view, track]);
  const { tab, section: remembered } = useSyncExternalStore(view.subscribe, read);
  const parameters = sections.filter((section) => section.id !== 'actions');
  const actions = sections.find((section) => section.id === 'actions');
  const current = parameters.find((section) => section.id === remembered) ?? parameters[0];
  const selected = tab === 'settings' && current ? current.id : 'list';
  const [retainedSectionId, setRetainedSectionId] = useState<string | null>(null);
  if (selected !== 'list' && current && retainedSectionId !== current.id) {
    setRetainedSectionId(current.id);
  }
  const renderedSection =
    selected !== 'list'
      ? current
      : retainedSectionId
        ? parameters.find((section) => section.id === retainedSectionId)
        : undefined;
  const ownListScroll = !['text', 'keyboard', 'mouse', 'actions'].includes(track);
  const listLabel = translate(
    track === 'text' ? 'gallery.videoReview.trackText' : 'gallery.videoReview.trackList'
  );
  const choices = [
    ...(view.project
      ? []
      : [{ id: 'list', label: listLabel, icon: track === 'text' ? FileText : List }]),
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
  if (view.project && showAll) {
    return <ReviewInspectorSections sections={sections} />;
  }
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
      data-ui={
        view.project ? 'gallery.videoReview.projectWorkspace' : 'gallery.videoReview.trackWorkspace'
      }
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
        aria-label={listLabel}
        aria-labelledby={choices.length > 1 ? `${id}-list-tab` : undefined}
        hidden={selected !== 'list'}
        style={{ display: selected !== 'list' ? 'none' : undefined }}
        className={`flex min-h-0 flex-1 flex-col ${
          ownListScroll ? 'review-track-list-scroll overflow-y-auto' : 'overflow-clip'
        }`}
      >
        <TrackWorkspaceListVisibleContext value={selected === 'list'}>
          {trackActions}
          {list}
        </TrackWorkspaceListVisibleContext>
      </div>
      {renderedSection ? (
        <div
          key={renderedSection.id}
          role="tabpanel"
          id={`${id}-${renderedSection.id}`}
          aria-label={renderedSection.label}
          aria-labelledby={choices.length > 1 ? `${id}-${renderedSection.id}-tab` : undefined}
          hidden={selected !== renderedSection.id}
          style={{ display: selected !== renderedSection.id ? 'none' : undefined }}
          className="review-track-tabpanel min-h-0 flex-1 overflow-y-auto overscroll-contain pb-3"
        >
          {renderedSection.content}
        </div>
      ) : null}
      {actions ? <ReviewInspectorActionTray>{actions.content}</ReviewInspectorActionTray> : null}
    </div>
  );
}
