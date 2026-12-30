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
  useReportInspectorSections,
  type ReviewInspectorSection,
} from './inspector-sections';
import {
  ChevronDown,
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
  ListPlus,
} from 'lucide-react';
import { useInspectorDisclosure } from '../inspector-disclosures/state';
import { SequenceControlsContext } from './use-sequence-controls';
import { trackName } from './sequence-position';
import { reviewTrackTitleKeys } from './track-items';
import { reviewTrackEnabled } from '../../features/video/review/advanced/track-controls';
import type {
  QuickEditCanvasSize,
  QuickEditRect,
  QuickEditTrack,
  QuickEditUiState,
} from '../../features/video/review/advanced/types';
import type { ReviewOriginal } from '../../workflows/video-review/original-source';
import { useOverflowTitle } from '../../ui/compact-inspector-controls/overflow-hint';
import { translate } from '../../platform/i18n';

import { ReviewButton, ReviewHeadingIcon, reviewCompactTrackButtonClassName } from './controls';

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
      <ReviewHeadingIcon icon={Icon} />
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

/** A pending command only closes the transfer form that submitted it. */
export type FramingTransferDraft = { open: boolean; scope: string | undefined };
type FramingTransferState = ReturnType<typeof useState<FramingTransferDraft>>;
export const ProjectFramingTransfer = createContext<FramingTransferState | null>(null);

type CanvasDrafts = {
  crop?:
    | { file: ReviewOriginal; time: number; canvas: QuickEditCanvasSize; rect?: QuickEditRect }
    | undefined;
};

/** Retain only the values while a project tab and its media effects are unmounted. */
export const ProjectCanvasDrafts = createContext<CanvasDrafts | null>(null);

function ProjectSettings({ children }: { children: ReactNode }) {
  const [drafts] = useState<CanvasDrafts>(() => ({}));
  const transfer = useState<FramingTransferDraft>();
  return (
    <ProjectCanvasDrafts value={drafts}>
      <ProjectFramingTransfer value={transfer}>{children}</ProjectFramingTransfer>
    </ProjectCanvasDrafts>
  );
}

/** Reports whether the enclosing track workspace currently shows its collection. */
export function useReviewTrackListVisible() {
  return useContext(TrackWorkspaceListVisibleContext);
}

const trackSettingsClass =
  'review-track-tabpanel min-h-0 flex-1 overflow-y-auto overscroll-contain pb-3';

/** Only the heading changes between modes. The panel retains its scroll owner and drafts. */
function TrackPanel({
  id,
  track,
  section,
  all,
  selected,
  hasTabs,
}: {
  id: string;
  track: QuickEditTrack;
  section: ReviewInspectorSection;
  all: boolean;
  selected: boolean;
  hasTabs: boolean;
}) {
  const [open, setOpen] = useInspectorDisclosure(
    `track:${track}:${section.id}`,
    section.initiallyOpen ?? true
  );
  const grouped = all && section.allContent === undefined;
  const visible = grouped ? open : all || selected;
  const panelId = `${id}-${section.id}`;
  const headingId = `${panelId}-heading`;
  const isList = section.id === 'list';
  const ownListScroll = !['text', 'keyboard', 'mouse', 'actions'].includes(track);
  const listClass = `flex min-h-0 flex-1 flex-col ${
    ownListScroll ? 'review-track-list-scroll overflow-y-auto' : 'overflow-clip'
  }`;
  return (
    <div
      className={grouped ? 'sniptale-disclosure sniptale-disclosure-shell' : 'contents'}
      data-ui={grouped ? 'gallery.videoReview.disclosure' : undefined}
      data-level={grouped ? 'section' : undefined}
      data-section={all ? section.id : undefined}
      data-open={grouped && open ? 'true' : undefined}
    >
      {grouped && (
        <h3 className="sniptale-disclosure-header">
          <button
            type="button"
            className="sniptale-disclosure-trigger"
            data-local-space-activation="true"
            id={headingId}
            aria-controls={panelId}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            <span>{section.label}</span>
            <ChevronDown size={16} aria-hidden="true" />
          </button>
        </h3>
      )}
      <div
        id={panelId}
        data-track-panel={section.id}
        role={all ? 'region' : 'tabpanel'}
        aria-label={section.label}
        aria-labelledby={grouped ? headingId : hasTabs ? `${panelId}-tab` : undefined}
        hidden={!visible}
        style={{ display: visible ? undefined : 'none' }}
        className={
          isList
            ? listClass
            : grouped
              ? 'review-inspector-section-body'
              : all
                ? 'min-w-0'
                : trackSettingsClass
        }
      >
        {isList ? (
          <TrackWorkspaceListVisibleContext value={visible}>
            {section.content}
          </TrackWorkspaceListVisibleContext>
        ) : all ? (
          (section.allContent ?? section.content)
        ) : (
          section.content
        )}
      </div>
    </div>
  );
}

/** Lane lists stay mounted while the user changes tabs or the presentation. */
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
  const listSection = {
    id: 'list',
    label: translate(
      track === 'text' ? 'gallery.videoReview.trackText' : 'gallery.videoReview.trackList'
    ),
    icon: track === 'text' ? FileText : List,
    content: (
      <>
        {trackActions}
        {list}
      </>
    ),
  };
  const choices = view.project ? parameters : [listSection, ...parameters];
  useReportInspectorSections(choices.length);
  const all = showAll && choices.length > 1;
  const hasTabs = !all && choices.length > 1;
  const activeChoice = hasTabs ? choices.find((choice) => choice.id === selected) : undefined;
  // Keep the last settings tab while browsing the list, and every draft after a combined view.
  const [retained, setRetained] = useState<string | true>();
  if (!view.project && retained !== true) {
    if (all) setRetained(true);
    else if (selected !== 'list' && selected !== retained) setRetained(selected);
  }
  const choose = (value: string) => {
    view.choose(track, value);
  };
  const breadcrumbOverflow = useOverflowTitle<HTMLSpanElement>(activeChoice?.label, {
    enabled: Boolean(headerSectionSlot && activeChoice && activeLabelClipped),
  });
  if (view.project && showAll) {
    return (
      <ProjectSettings>
        <ReviewInspectorSections sections={sections} />
      </ProjectSettings>
    );
  }
  const columnClass = all ? 'sniptale-inspector-column' : 'contents';
  const panel = (section: ReviewInspectorSection) => (
    <TrackPanel
      key={section.id}
      id={id}
      track={track}
      section={section}
      all={all}
      hasTabs={hasTabs}
      selected={section.id === selected}
    />
  );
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
  const workspace = (
    <div
      className={
        all
          ? 'sniptale-inspector-columns review-track-workspace-scroll min-h-0 flex-1'
          : 'flex min-h-0 min-w-0 flex-1 flex-col'
      }
      data-presentation={all ? 'all' : 'tabs'}
      data-ui={
        view.project ? 'gallery.videoReview.projectWorkspace' : 'gallery.videoReview.trackWorkspace'
      }
    >
      {headerBreadcrumb}
      {hasTabs && (
        <ReviewInspectorSectionNavigation
          id={id}
          value={selected}
          items={choices}
          onChange={choose}
          variant="track"
          onActiveLabelClippedChange={setActiveLabelClipped}
        />
      )}
      {view.project ? (
        current && (
          <div
            key={current.id}
            role="tabpanel"
            id={`${id}-${current.id}`}
            aria-label={current.label}
            aria-labelledby={hasTabs ? `${id}-${current.id}-tab` : undefined}
            className={trackSettingsClass}
          >
            {current.content}
          </div>
        )
      ) : (
        <>
          <div className={columnClass}>{panel(listSection)}</div>
          <div className={columnClass}>
            {parameters.map((section) =>
              retained === true || retained === section.id ? panel(section) : null
            )}
          </div>
        </>
      )}
      {actions ? <ReviewInspectorActionTray>{actions.content}</ReviewInspectorActionTray> : null}
    </div>
  );
  return view.project ? <ProjectSettings>{workspace}</ProjectSettings> : workspace;
}
