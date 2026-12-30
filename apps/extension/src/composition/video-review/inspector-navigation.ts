import { reviewTrackTitleKeys } from './track-items';
import type { RefObject } from 'react';
import type { QuickEditTrack } from '../../features/video/review/advanced/types';
import { translate } from '../../platform/i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReviewBeforeAction } from './note-transitions';
import type { ReviewSelection } from '../../features/video/review/types';

type Section =
  | 'project'
  | 'track'
  | 'scene'
  | 'selected'
  | 'comments'
  | 'export'
  | 'history'
  | 'editHistory'
  | 'preview'
  | 'speech'
  | 'text';
type ReviewInspectorNavigationInput = {
  keepNotes?: boolean;
  beforeAction?: ReviewBeforeAction | undefined;
  contextKey?: string;
  contextSelection?: ReviewSelection;
  selectionLabel?: string | undefined;
  settingsAvailable?: boolean;
  exportAvailable: boolean;
  recordingAvailable?: boolean;
  /** Existing explicit-open command ticket; never used as the visible-panel authority. */
  exportRequest?: number;
};

type ReviewInspectorListOpen = {
  trigger: HTMLElement;
  scrollContainer: HTMLElement | null;
  scrollTop: number;
  keyboard: boolean;
  seq: number;
};

const TRACK_WORKSPACE_LIST_PANEL_SELECTOR =
  '[data-ui="gallery.videoReview.trackWorkspace"] > [role="tabpanel"], ' +
  '[data-ui="gallery.videoReview.trackWorkspace"] [data-track-panel]';

function findListScrollContainer(trigger: HTMLElement): HTMLElement | null {
  return trigger.closest<HTMLElement>(
    `.review-history-results, ${TRACK_WORKSPACE_LIST_PANEL_SELECTOR}, .review-track-items-host`
  );
}

function isTrackWorkspaceListTrigger(trigger: HTMLElement): boolean {
  return trigger.closest<HTMLElement>(TRACK_WORKSPACE_LIST_PANEL_SELECTOR) !== null;
}

/** Owns transient inspector navigation and the scroll reset for each explicit view change. */
export function useReviewInspectorNavigation(props: ReviewInspectorNavigationInput) {
  const [recordingShown, showRecording] = useState(true);
  useEffect(() => {
    if (!props.recordingAvailable) showRecording(true);
  }, [props.recordingAvailable]);
  const contextKey = props.contextKey ?? 'comments';
  const contextSection: Section = contextKey.startsWith('comments')
    ? 'comments'
    : props.selectionLabel
      ? 'selected'
      : props.settingsAvailable
        ? 'track'
        : 'project';
  const [context, updateContext] = useState<
    'selected' | 'export' | 'history' | 'speech' | 'text' | null
  >(props.selectionLabel ? 'selected' : null);
  const [section, updateSection] = useState<Section>(
    props.selectionLabel ? contextSection : 'project'
  );
  const currentSection = useRef<Section>(section);
  currentSection.current = section;
  const explicitSection = useRef<Section | null>(null);
  const listOpenRef = useRef<ReviewInspectorListOpen | null>(null);
  const listOpenSeq = useRef(0);
  const previewReturn = useRef<{
    section: Section;
    context: typeof context;
    trigger?: HTMLElement;
  } | null>(null);
  const [projectTab, setProjectTab] = useState<'preview' | 'sound'>('preview');
  const openPreview = (trigger?: HTMLElement, tab: 'preview' | 'sound' = 'preview') => {
    (props.beforeAction ?? ((action) => action()))(() => {
      if (!previewReturn.current)
        previewReturn.current = { section, context, ...(trigger ? { trigger } : {}) };
      setProjectTab(tab);
      explicitSection.current = 'preview';
      updateSection('preview');
    });
  };
  const restoreTrigger = useRef<HTMLElement | undefined>(undefined);
  const closePreview = () => {
    const previous = previewReturn.current;
    if (!previous) return;
    previewReturn.current = null;
    explicitSection.current = previous.section;
    updateSection(previous.section);
    updateContext(previous.context);
    restoreTrigger.current = previous.trigger;
  };
  const shown =
    section === 'selected' && !props.selectionLabel
      ? props.settingsAvailable
        ? 'track'
        : 'project'
      : (section === 'scene' || section === 'text') && !props.settingsAvailable
        ? 'comments'
        : section;
  const setSectionWithOrigin = (
    value: Section,
    listOpen?: { trigger: HTMLElement; keyboard?: boolean }
  ) => {
    if (value === 'preview') {
      openPreview();
      return;
    }
    (props.beforeAction ?? ((action) => action()))(() => {
      previewReturn.current = null;
      if (props.recordingAvailable) showRecording(false);
      if (
        value === 'selected' &&
        listOpen?.trigger &&
        (shown === 'track' ||
          shown === 'history' ||
          shown === 'speech' ||
          (shown === 'project' && isTrackWorkspaceListTrigger(listOpen.trigger)))
      ) {
        const scrollContainer = findListScrollContainer(listOpen.trigger);
        listOpenRef.current = {
          trigger: listOpen.trigger,
          scrollContainer,
          scrollTop: scrollContainer?.scrollTop ?? 0,
          keyboard: !!listOpen.keyboard,
          seq: ++listOpenSeq.current,
        };
      } else {
        listOpenRef.current = null;
      }
      explicitSection.current = value === section ? null : value;
      if (value === 'project' || value === 'track' || value === 'editHistory') updateContext(null);
      else if (
        value === 'export' ||
        value === 'selected' ||
        value === 'history' ||
        value === 'speech' ||
        value === 'text'
      )
        updateContext(value);
      else
        updateContext((current) =>
          current === 'text' || current === 'speech'
            ? props.selectionLabel
              ? 'selected'
              : null
            : current
        );
      updateSection(value);
    });
  };
  const setSection = (value: Section) => setSectionWithOrigin(value);
  const openFromList = (trigger: HTMLElement, options?: { keyboard?: boolean }) =>
    setSectionWithOrigin('selected', { trigger, keyboard: !!options?.keyboard });
  const consumeListOpen = () => {
    const current = listOpenRef.current;
    listOpenRef.current = null;
    return current;
  };
  const scroll = useRef<HTMLDivElement>(null);
  const previousScrollSection = useRef<Section>(section);
  useEffect(() => {
    const sectionChanged = previousScrollSection.current !== section;
    previousScrollSection.current = section;
    if (scroll.current && (sectionChanged || section !== 'comments')) {
      scroll.current.scrollTop = 0;
    }
    const trigger = restoreTrigger.current;
    restoreTrigger.current = undefined;
    if (trigger?.isConnected) {
      trigger.focus({ preventScroll: true });
      if (scroll.current?.contains(trigger)) trigger.scrollIntoView?.({ block: 'nearest' });
    }
  }, [contextKey, section]);
  const previousSettings = useRef(props.settingsAvailable);
  const previousContextKey = useRef(contextKey);
  const previousExportRequest = useRef(0);
  const exportAvailable = props.exportAvailable;
  useEffect(() => {
    const modeChanged = previousSettings.current !== props.settingsAvailable;
    previousSettings.current = props.settingsAvailable;
    const sameContext = previousContextKey.current === contextKey;
    previousContextKey.current = contextKey;
    const exportRequested = previousExportRequest.current !== (props.exportRequest ?? 0);
    previousExportRequest.current = props.exportRequest ?? 0;
    const explicit = explicitSection.current;
    explicitSection.current = null;
    const preserveContextless =
      !modeChanged &&
      props.contextSelection?.kind === 'none' &&
      !contextKey.startsWith('comments:');
    const keepPreview =
      !(exportRequested && exportAvailable) &&
      currentSection.current === 'preview' &&
      preserveContextless;
    if (previewReturn.current && !explicit && !keepPreview) previewReturn.current = null;
    if (exportRequested && exportAvailable) updateContext('export');
    else if (!explicit)
      updateContext((current) =>
        (preserveContextless && current === 'export') ||
        keepPreview ||
        ((current === 'history' ||
          ((current === 'speech' || current === 'text') && !modeChanged)) &&
          props.contextSelection?.kind === 'none')
          ? current
          : contextSection === 'selected'
            ? 'selected'
            : null
      );
    updateSection((current) =>
      exportRequested && exportAvailable
        ? 'export'
        : (explicit ??
          ((props.keepNotes && current === 'comments' && !modeChanged) ||
          ((current === 'project' || current === 'track') &&
            props.contextSelection?.kind === 'none' &&
            !contextKey.startsWith('comments:')) ||
          (preserveContextless && (current === 'export' || current === 'preview')) ||
          (current === 'editHistory' && (sameContext || props.contextSelection?.kind === 'none')) ||
          ((current === 'history' ||
            ((current === 'speech' || current === 'text') && !modeChanged)) &&
            props.contextSelection?.kind === 'none') ||
          (!modeChanged && contextSection === 'track' && current === 'comments')
            ? current
            : contextSection))
    );
  }, [
    contextKey,
    contextSection,
    props.settingsAvailable,
    props.keepNotes,
    props.contextSelection,
    props.exportRequest,
    exportAvailable,
  ]);
  useEffect(() => {
    explicitSection.current = null;
  });
  return {
    recordingShown,
    openRecording: () => showRecording(true),
    shown,
    context,
    setSection,
    openFromList,
    consumeListOpen,
    projectTab,
    openPreview,
    closePreview,
    scroll,
  };
}

export type ReviewInspectorNavigation = ReturnType<typeof useReviewInspectorNavigation>;

type TrackViewSnapshot = Readonly<{ tab: 'list' | 'settings'; section?: string }>;

/** Both video appearance tabs address the same track style and template target. */
export function isSourceAppearanceSection(section: string | undefined) {
  return section === 'header' || section === 'filter';
}

/** Mounted inspector preferences publish only to their local consumers, never to the editor root. */
export function createReviewInspectorTrackView(
  beforeAction: ReviewBeforeAction = (action) => action(),
  project = false,
  projectTab: 'preview' | 'sound' = 'preview'
) {
  const initial: TrackViewSnapshot = project
    ? { tab: 'settings', section: projectTab }
    : { tab: 'list' };
  const lanes = new Map<QuickEditTrack, TrackViewSnapshot>();
  const listeners = new Set<() => void>();
  const read = (track: QuickEditTrack) => lanes.get(track) ?? initial;
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const publish = (track: QuickEditTrack, next: TrackViewSnapshot) => {
    const previous = read(track);
    if (previous.tab === next.tab && previous.section === next.section) return;
    lanes.set(track, next);
    for (const listener of listeners) listener();
  };
  const show = (track: QuickEditTrack, tab: TrackViewSnapshot['tab'], section?: string) =>
    publish(track, section ? { tab, section } : { ...read(track), tab });
  return {
    project,
    read,
    subscribe,
    show,
    choose(track: QuickEditTrack, section: string) {
      const previous = read(track);
      const tab = section === 'list' ? 'list' : 'settings';
      const next: TrackViewSnapshot = section === 'list' ? { ...previous, tab } : { tab, section };
      if (previous.tab === next.tab && previous.section === next.section) return;
      const apply = () => publish(track, next);
      if (previous.tab === tab) apply();
      else beforeAction(apply);
    },
    sourceSettings: {
      read: () => {
        const { tab, section } = read('source');
        return (
          tab === 'settings' &&
          section !== 'track-timing' &&
          section !== 'preview' &&
          section !== 'sound'
        );
      },
      subscribe,
    },
  };
}

export type ReviewInspectorTrackView = ReturnType<typeof createReviewInspectorTrackView>;

/** Timeline commands use the same exclusive third context as direct inspector navigation. */
export function reviewTimelineInspectorCommands(args: {
  keepNotes?: boolean;
  video: { current: Pick<HTMLVideoElement, 'pause'> | null };
  pause?: (() => void) | undefined;
  select(selection: ReviewSelection): void;
  navigation: Pick<ReviewInspectorNavigation, 'setSection' | 'shown'>;
  selectedTextId: string | undefined;
  selection?: ReviewSelection;
  requestExport(update: (current: number) => number): void;
}) {
  const clearSelection = () => {
    (args.pause ?? (() => args.video.current?.pause()))();
    args.select({ kind: 'none' });
  };
  return {
    selectedTextId: args.selectedTextId,
    selectedAnnotationEffectId:
      args.selection?.kind === 'annotation-effect' ? args.selection.id : null,
    selectedTelemetryRef: args.selection?.kind === 'telemetry' ? args.selection.ref : undefined,
    selectedCursorFocusId: args.selection?.kind === 'cursor-focus' ? args.selection.id : undefined,
    onSelectAnnotationEffect: (id: string) => args.select({ kind: 'annotation-effect', id }),
    exportActive: args.navigation.shown === 'export',
    onSelectText: (id: string) => {
      (args.pause ?? (() => args.video.current?.pause()))();
      args.select({ kind: 'text', id });
      if (!args.keepNotes || args.navigation.shown !== 'comments')
        args.navigation.setSection('selected');
    },
    onOpenText: () => {
      clearSelection();
      args.navigation.setSection('text');
    },
    onOpenSpeech: () => {
      clearSelection();
      args.navigation.setSection('speech');
    },
    onOpenHistory: () => args.navigation.setSection('history'),
    onOpenExport: () => args.requestExport((current) => current + 1),
  };
}

/** Tracks the lane root used by Back; editor commands retain mutation and admission authority. */
export function useReviewInspectorTrackNavigation(props: {
  styleLane?: boolean;
  navigation: Pick<ReviewInspectorNavigation, 'shown' | 'setSection'> &
    Partial<Pick<ReviewInspectorNavigation, 'projectTab'>>;
  selection: ReviewSelection;
  beforeAction: ReviewBeforeAction;
  cancelAnnotation: RefObject<(() => void) | null>;
  setDrawing(value: boolean): void;
  setCutting(value: false): void;
  setAudioTool(value: boolean): void;
  setAudioRange(value: boolean): void;
  select(value: ReviewSelection): void;
}) {
  const [inspectorTrack, setTrack] = useState<QuickEditTrack>('source');
  const admission = useRef(props.beforeAction);
  admission.current = props.beforeAction;
  const createView = () => createReviewInspectorTrackView((action) => admission.current(action));
  const [tracks] = useState(createView);
  const [styles] = useState(createView);
  const navigation = props.navigation;
  const settingsOpen = navigation.shown === 'preview';
  const project = useMemo(
    () =>
      settingsOpen
        ? createReviewInspectorTrackView(
            (action) => admission.current(action),
            true,
            navigation.projectTab
          )
        : null,
    [settingsOpen, navigation.projectTab]
  );
  const styleLane = inspectorTrack === 'source' && props.styleLane;
  const view = styleLane ? styles : tracks;
  const resetSelection = () => {
    props.cancelAnnotation.current?.();
    props.setDrawing(false);
    props.setCutting(false);
    props.setAudioTool(false);
    props.setAudioRange(false);
    if (props.selection.kind !== 'none') props.select({ kind: 'none' });
  };
  const trackSection =
    inspectorTrack === 'originalAudio'
      ? 'speech'
      : inspectorTrack === 'text'
        ? 'text'
        : inspectorTrack === 'actions' ||
            inspectorTrack === 'keyboard' ||
            inspectorTrack === 'mouse'
          ? 'history'
          : 'track';
  const atTrackRoot = navigation.shown === trackSection;
  const backLabel = translate(
    atTrackRoot
      ? 'gallery.videoReview.aboutProject'
      : styleLane
        ? 'gallery.videoReview.overlayStyle'
        : reviewTrackTitleKeys[inspectorTrack]
  );
  const backToTrack = () =>
    props.beforeAction(() => {
      resetSelection();
      const previous = view.read(inspectorTrack);
      if (inspectorTrack !== 'annotationEffects' || previous.section !== 'layers')
        view.show(inspectorTrack, 'list');
      navigation.setSection(trackSection);
    });
  const openTrack = (track: QuickEditTrack, section?: string) =>
    props.beforeAction(() => {
      setTrack(track);
      resetSelection();
      if (section) tracks.show(track, 'settings', section);
      navigation.setSection('track');
    });
  return {
    track: inspectorTrack,
    view,
    setTrack,
    openTrack,
    back: backToTrack,
    backLabel,
    project,
  };
}
