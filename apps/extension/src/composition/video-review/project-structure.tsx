import {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useEffectEvent,
  useSyncExternalStore,
  useRef,
  useState,
  useMemo,
  type ReactNode,
} from 'react';
import { translate, type TranslationDictionary } from '../../platform/i18n';
import { clipEnd } from '../../features/video/review/montage/clock';
import type { ReviewSequence, SequenceRange } from '../../features/video/review/montage/model';
import {
  emptyStructure,
  type ProjectStructure,
  type ProjectMarker,
  type ProjectScene,
  type StructureCommand,
  type SceneOperation,
} from '../../features/video/review/montage/structure';
import { markerWrites, structureKeys } from './use-review-shortcuts';
import type { ReviewCommandPort } from './command-context';
import type { ReviewTransportPosition } from './transport';
import './structure.css';

export function story(
  key: keyof TranslationDictionary['gallery']['videoReview']['structurePanel']
) {
  return translate(`gallery.videoReview.structurePanel.${key}`);
}
export function stamp(t: number, wholeSeconds = false): string {
  const ticks = Math.round(Math.max(0, t) * 100);
  if (!wholeSeconds) return stamp(ticks / 100, true) + '.' + String(ticks % 100).padStart(2, '0');
  const n = Math.max(0, Math.floor(t + 1e-6));
  const pad = (v: number) => String(v).padStart(2, '0');
  return (
    (n >= 3600 ? pad(Math.floor(n / 3600)) + ':' : '') +
    pad(Math.floor(n / 60) % 60) +
    ':' +
    pad(n % 60)
  );
}

/** Serialize the displayed chapter list or precise marker times for both download paths. */
export function structureFile(
  rows: readonly { time: number; title: string }[],
  times: boolean,
  csv: boolean
) {
  if (!csv)
    return rows
      .map(({ time, title }) => stamp(time, !times) + ' ' + (title || story('marker')))
      .join('\n');
  return (
    '\uFEFF' +
    rows
      .map(
        ({ time, title }) =>
          stamp(time, !times) +
          ',"' +
          (title || story('marker')).replace(/^([\s]*[=+@-])/, "'$1").replaceAll('"', '""') +
          '"'
      )
      .join('\r\n')
  );
}

type Props = {
  commands: ReviewCommandPort;
  readAsset?: (id: string, signal: AbortSignal) => Promise<Blob | null>;
  setNotice: (value: { message: string; tone?: 'info' | 'success' } | null) => void;
  tasksActive: boolean;
  addTask?: () => void;
  openTasks: () => void;
  leaveTasks: () => void;
  sequence: ReviewSequence | undefined;
  duration: number;
  time: number;
  playing: boolean;
  frameRate: number | undefined;
  magnet: boolean;
  active: () => boolean;
  busy: boolean;
  clipId: string | undefined;
  group: SequenceRange | undefined;
  range: SequenceRange | null;
  submit: (command: StructureCommand) => Promise<unknown>;
  read: () => ReviewTransportPosition;
  subscribe: (listener: (pos: ReviewTransportPosition) => void) => () => void;
  seek: (time: number) => void;
  pause: () => void;
  play: () => void;
  select: (range: SequenceRange | null) => void;
  download: (range: SequenceRange) => void;
  intro: number;
  children: ReactNode;
};
type Active = Omit<Props, 'sequence' | 'children'> & { sequence: ReviewSequence };
export const SceneFit = createContext<SequenceRange | undefined>(undefined);
export const StructureOpen = createContext<undefined | null | ((value: null) => void)>(undefined);
const Structure = createContext<ReturnType<typeof useModel> | null>(null);
export function useStructure() {
  return useContext(Structure);
}
export function StructureProvider({ sequence, children, ...rest }: Props) {
  if (!sequence) return children;
  return (
    <StructureOwner {...rest} sequence={sequence}>
      {children}
    </StructureOwner>
  );
}
function StructureOwner({ children, ...props }: Active & { children: ReactNode }) {
  const model = useModel(props);
  return (
    <Structure.Provider value={model}>
      <StructureOpen.Provider value={model.panel ? model.dismiss : null}>
        <SceneFit.Provider value={model.focus}>{children}</SceneFit.Provider>
      </StructureOpen.Provider>
    </Structure.Provider>
  );
}
function useModel(props: Active) {
  const { sequence, duration, clipId, group, range } = props;
  const frame = 1 / (props.frameRate && props.frameRate > 0 ? props.frameRate : 30);
  const value = sequence.structure ?? emptyStructure;
  const { scenes } = value;
  // Publication may precede the save receipt. Replay desired values, never toggles.
  type Change = Partial<Pick<ProjectMarker, 'time' | 'title' | 'chapter' | 'color'>> & {
    clipId?: string | null;
  };
  type Patch = { id: string; change: Change | null; create?: ProjectMarker };
  const [patches, setPatches] = useState<Patch[]>([]);
  // Exits can arrive in the same event as an edit, before the next React commit.
  const queued = useRef(patches);
  const inFlight = useRef<{ result: Promise<boolean>; saving: boolean } | undefined>(undefined);
  const resume = useRef<((ok: boolean) => void) | undefined>(undefined);
  const retryBatch = useRef<Patch[] | undefined>(undefined);
  const queue = useCallback((update: (items: Patch[]) => Patch[]) => {
    queued.current = update(queued.current);
    setPatches(queued.current);
  }, []);
  const [draftMarker, setDraftMarker] = useState<ProjectMarker>();
  function applyMarkerChange(item: ProjectMarker, change: Change) {
    const { clipId, ...fields } = change;
    const next = { ...item, ...fields };
    if (clipId === null) delete next.clipId;
    else if (clipId) next.clipId = clipId;
    return next;
  }
  const projectMarkers = useCallback(
    (patches: Patch[]) => {
      if (!patches.length) return value.markers;
      const edits = new Map<string, Change | null>();
      const additions: ProjectMarker[] = [];
      for (const { id, change, create } of patches) {
        if (create && !value.markers.some((item) => item.id === id)) additions.push(create);
        const prior = edits.get(id);
        if (prior !== null) edits.set(id, change && { ...prior, ...change });
      }
      const result = value.markers.concat(additions).flatMap((item) => {
        const change = edits.get(item.id);
        if (change === undefined) return item;
        if (change === null) return [];
        const next = applyMarkerChange(item, change);
        return next.time === item.time &&
          next.color === item.color &&
          next.title === item.title &&
          next.chapter === item.chapter &&
          next.clipId === item.clipId
          ? item
          : next;
      });
      if (result.length === value.markers.length && result.every((m, i) => m === value.markers[i]))
        return value.markers;
      return result.sort((a, b) => a.time - b.time);
    },
    [value.markers]
  );
  const committedMarkers = useMemo(() => projectMarkers(patches), [projectMarkers, patches]);
  // Only the rail sees an unconfirmed marker. Other saves must never publish it.
  const markers = useMemo(
    () =>
      draftMarker
        ? [...committedMarkers, draftMarker].sort((a, b) => a.time - b.time)
        : committedMarkers,
    [committedMarkers, draftMarker]
  );
  const [source, setSource] = useState<'all' | 'markers' | 'scenes'>('all');
  const [panel, show] = useState<'scenes' | 'markers' | 'chapters' | null>(null);
  const nameDrafts = useRef(new Map<string, { base: string; value: string }>());
  const [renaming, rename] = useState(false);
  const [details, setDetails] = useState(false);
  const [selected, pick] = useState<string[]>([]);
  const clearScenes = useCallback(() => {
    pick((current) => (current.length ? [] : current));
    rename(false);
    setDetails(false);
  }, []);
  const dismiss = useCallback(() => {
    clearScenes();
    show(null);
  }, [clearScenes]);
  const [popup, pop] = useState<string>();
  const [markerId, edit] = useState<string>();
  const [hidden, hide] = useState(false);
  const [pointsHidden, hidePoints] = useState(false);
  const [board, storyboard] = useState(false);
  const [music, setMusic] = useState(false);
  const [graphics, setGraphics] = useState(true);
  const [pending, setPending] = useState(false);
  const notify = (message: string, tone: 'success' | 'info' = 'info') =>
    props.setNotice({ message, tone });
  const warn = (message: string) => props.setNotice(message ? { message } : null);
  const [focus, setFocus] = useState<SequenceRange>();
  const [drag, setDrag] = useState<{ range: SequenceRange; at: number }>();
  const destination =
    drag && (drag.at < drag.range.start || drag.at > drag.range.end)
      ? drag.at > drag.range.end
        ? drag.at - (drag.range.end - drag.range.start)
        : drag.at
      : undefined;
  const before = drag && drag.at < drag.range.start && scenes.find((s) => s.start === drag.at);
  const after = drag && drag.at > drag.range.end && scenes.find((s) => s.end === drag.at);
  const moveLabel =
    destination === undefined
      ? story('stay')
      : [
          before
            ? story('beforeScene') + ' «' + before.title + '»'
            : after
              ? story('afterScene') + ' «' + after.title + '»'
              : '',
          '→ ' + stamp(destination),
        ]
          .filter(Boolean)
          .join(' · ');
  const moving = useRef<SequenceRange | null>(null);
  const audition = useRef<SequenceRange | null>(null);
  const writing = useRef(false);
  const busy = props.busy || pending;
  const current = () => props.read().resultTime ?? props.time;
  // Only the active scene changes React state during playback.
  const activeScene = useSyncExternalStore(props.subscribe, () => {
    const time = current();
    return scenes.find((s) => s.start <= time && time < s.end);
  });
  const canSplit = useSyncExternalStore(props.subscribe, () => {
    const time = current();
    return !!activeScene && time >= activeScene.start + frame && time <= activeScene.end - frame;
  });
  const free = (span: SequenceRange | undefined | null) =>
    !!span &&
    span.start >= 0 &&
    span.end <= duration &&
    span.end - span.start >= frame &&
    !scenes.some((s) => s.start < span.end && s.end > span.start);
  const clip = sequence.tracks.flatMap((t) => t.clips).find((c) => c.id === clipId && !c.cut);
  const clipRange = group ?? (clip ? { start: clip.start, end: clipEnd(clip) } : undefined);
  // Drag temporarily marks its source even with the inspector closed.
  useEffect(() => {
    if (!drag && panel !== 'scenes' && selected.length) clearScenes();
  }, [drag, panel, selected.length, clearScenes]);
  const chosen = scenes.filter((s) => selected.includes(s.id));
  useEffect(() => {
    if (!chosen.length) setDetails(false);
  }, [chosen.length]);
  const gap = chosen.some((s, i) => i > 0 && s.start > chosen[i - 1]!.end);
  const block = chosen.length ? { start: chosen[0]!.start, end: chosen.at(-1)!.end } : null;
  const marker = markers.find((m) => m.id === markerId);
  const skipped = scenes.reduce(
    (n, s) => n + (s.excluded ? Math.max(0, Math.min(duration, s.end) - s.start) : 0),
    0
  );
  const submit = async (command: StructureCommand, queuedMarkers = false) => {
    if (busy) return false;
    if (writing.current) {
      warn(story('retry'));
      return false;
    }
    writing.current = true;
    if (!queuedMarkers) {
      setPending(true);
      warn('');
    }
    try {
      await props.submit(command);
      return true;
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      const reasons = new Map<string, Parameters<typeof story>[0]>([
        ['track-locked', 'blockedTrack'],
        ['saved-cut', 'blockedCut'],
        ['invalid-binding', 'blockedLayer'],
        ['clip-overlap', 'blockedOverlap'],
        ['stale', 'retry'],
        ['refused', 'retry'],
      ]);
      warn(
        story(
          reasons.get(code) ??
            ('value' in command && command.value.markers !== value.markers
              ? 'markerError'
              : 'error')
        )
      );
      return false;
    } finally {
      writing.current = false;
      if (!queuedMarkers) setPending(false);
    }
  };
  function save(next: Partial<ProjectStructure>) {
    const result = { ...value, ...next };
    if (
      next.scenes &&
      result.scenes.reduce(
        (n, s) => n + (s.excluded ? Math.max(0, Math.min(duration, s.end) - s.start) : 0),
        0
      ) >=
        duration - 1e-6 &&
      duration > 0
    ) {
      notify(story('already'));
      return Promise.resolve(false);
    }
    return submit({ kind: 'structure', value: result });
  }
  function jump(time: number) {
    audition.current = null;
    props.pause();
    props.select(null);
    props.seek(time);
  }
  function choose(s: ProjectScene, extend = false) {
    rename(false);
    const index = scenes.findIndex((v) => v.id === selected[0]);
    const i = scenes.indexOf(s);
    if (extend && index >= 0) {
      const ids = scenes.slice(Math.min(i, index), Math.max(i, index) + 1).map((v) => v.id);
      pick(index > i ? ids.reverse() : ids);
    } else pick([s.id]);
    edit(undefined);
    warn('');
  }
  function selectScene(scene: ProjectScene, extend: boolean) {
    if (
      !extend &&
      panel === 'scenes' &&
      !details &&
      selected.length === 1 &&
      selected[0] === scene.id
    ) {
      clearScenes();
      return;
    }
    choose(scene, extend);
    setDetails(false);
    show('scenes');
  }
  function fit(s?: ProjectScene) {
    storyboard(false);
    if (s) {
      choose(s);
      jump(s.start);
    }
    setFocus(s ? { start: s.start, end: s.end } : { start: 0, end: duration });
  }
  function playScene(s: SequenceRange) {
    props.pause();
    props.select({ start: s.start, end: s.end });
    props.seek(s.start);
    audition.current = s;
    props.play();
  }
  function make(start: number, end: number, i: number): ProjectScene {
    const prefix = story('scene') + ' ';
    let title = prefix + String(i + 1).padStart(2, '0');
    if (scenes.some((s) => s.title === title)) {
      const names = new Set(scenes.map((s) => s.title));
      let n = scenes.length;
      do {
        title = prefix + String(++n).padStart(2, '0');
      } while (names.has(title));
    }
    return {
      id: crypto.randomUUID(),
      title,
      start,
      end,
      chapter: true,
      excluded: false,
    };
  }
  async function create(interval?: SequenceRange) {
    const time = current();
    const start = Math.max(
      0,
      interval?.start ?? scenes.filter((s) => s.end <= time).at(-1)?.end ?? 0
    );
    const end = Math.min(
      duration,
      interval?.end ?? scenes.find((s) => s.start > time)?.start ?? duration
    );
    if (end - start < frame || scenes.some((s) => s.start < end && s.end > start)) {
      warn(story('conflict'));
      return;
    }
    const scene = make(start, end, scenes.filter((s) => s.start < start).length);
    if (await save({ scenes: [...scenes, scene].sort((a, b) => a.start - b.start) })) {
      hide(false);
      setDetails(false);
      pick([scene.id]);
      show('scenes');
    }
  }
  async function split() {
    const t = current(),
      i = scenes.findIndex((s) => t >= s.start + frame && t <= s.end - frame);
    const scene = scenes[i];
    if (!scene) {
      warn(story('conflict'));
      return;
    }
    const part = { ...make(t, scene.end, i + 1), excluded: scene.excluded };
    if (
      await save({ scenes: scenes.flatMap((s) => (s === scene ? [{ ...s, end: t }, part] : [s])) })
    ) {
      pick([part.id]);
      show('scenes');
    }
  }
  function changeScene(scene: ProjectScene, patch: Partial<ProjectScene>) {
    return save({ scenes: scenes.map((s) => (s.id === scene.id ? { ...s, ...patch } : s)) });
  }
  const draftId = draftMarker?.id;
  const updateMarker = useCallback(
    (id: string, change: Patch['change']) => {
      if (id === draftId) {
        setDraftMarker((item) => (item && change ? applyMarkerChange(item, change) : undefined));
        if (!change) pop(undefined);
      } else queue((current) => [...current, { id, change }]);
    },
    [draftId, queue]
  );
  function finishMarker(item: ProjectMarker, title?: string) {
    pop(undefined);
    if (item.id === draftId) {
      setDraftMarker(undefined);
      if (title === undefined) {
        edit(undefined);
        return;
      }
      const create = { ...item, title };
      queue((current) => [...current, { id: item.id, create, change: {} }]);
    } else if (title !== undefined && title !== item.title) {
      updateMarker(item.id, { title });
    }
  }
  const flushMarkers = useEffectEvent((saving = false): Promise<boolean> | undefined => {
    const active = inFlight.current;
    if (active) {
      if (saving) active.saving = true;
      return active.result;
    }
    const batch = queued.current;
    if (!batch.length || (!saving && retryBatch.current === batch)) return;
    if (busy || writing.current) return Promise.resolve(false);
    const markers = projectMarkers(batch);
    if (markers === value.markers) {
      retryBatch.current = undefined;
      queue(() => []);
      return;
    }
    const times = new Map(value.markers.map((item) => [item.id, item.time]));
    const moved = markers.find((item) => times.has(item.id) && times.get(item.id) !== item.time);
    const receipt = Promise.withResolvers<boolean>();
    const request = { result: receipt.promise, saving };
    inFlight.current = request;
    void submit({ kind: 'structure', value: { ...value, markers } }, true).then((ok) => {
      if (ok && moved) notify(story('moved') + ' ' + stamp(moved.time), 'success');
      if (!ok && (request.saving || retryBatch.current)) {
        // Protect edits added while the failed write was awaiting its receipt too.
        retryBatch.current = queued.current;
      } else {
        retryBatch.current = undefined;
        queue((current) => current.slice(batch.length));
      }
      if (ok && request.saving && queued.current.length && mounted.current) {
        // Rebase the next batch only after React publishes the accepted structure.
        resume.current = receipt.resolve;
        return;
      }
      inFlight.current = undefined;
      receipt.resolve(ok);
    });
    return request.result;
  });
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      resume.current?.(false);
      resume.current = undefined;
    };
  }, []);
  useEffect(() => {
    if (patches !== queued.current || !resume.current) return;
    const finish = resume.current;
    resume.current = undefined;
    inFlight.current = undefined;
    const next = flushMarkers(true);
    if (next) void next.then(finish);
    else finish(true);
  }, [patches]);
  useEffect(() => {
    if (!patches.length || busy) return;
    // Leave the next paint free for local feedback before serializing history.
    const timer = setTimeout(() => void flushMarkers(), 32);
    return () => clearTimeout(timer);
  }, [patches, busy]);
  function openMarker(m: ProjectMarker, seek = true, inline = false) {
    if (seek) jump(m.time);
    edit(m.id);
    pop(inline ? m.id : undefined);
    if (!inline) show('markers');
    pick([]);
    warn('');
  }
  function addMarker(inline = false) {
    const time = Math.max(0, Math.min(duration, current()));
    const nearby = markers.find((m) => Math.abs(m.time - time) < 1e-6);
    const m: ProjectMarker = nearby ?? {
      id: crypto.randomUUID(),
      time,
      title: '',
      color: 'blue',
      chapter: false,
      ...(clip && clip.start <= time && time < clipEnd(clip) ? { clipId: clip.id } : {}),
    };
    if (!nearby) {
      if (inline) setDraftMarker(m);
      else queue((current) => [...current, { id: m.id, create: m, change: {} }]);
    }
    if (inline && board) storyboard(false);
    openMarker(m, false, inline);
  }
  async function operate(mode: SceneOperation['mode'], span: SequenceRange, at = span.end) {
    if (gap && block && span.start === block.start && span.end === block.end) {
      warn(story('groupGap'));
      return;
    }
    if (mode === 'move' && at >= span.start && at <= span.end) return;
    props.pause();
    if (
      await submit({
        kind: 'structure',
        operation: { mode, start: span.start, end: span.end, at, music, graphics },
      })
    ) {
      if (mode !== 'move') setDetails(false);
      props.select(null);
      const target =
        mode === 'move'
          ? at > span.end
            ? at - (span.end - span.start)
            : at
          : mode === 'duplicate'
            ? span.end
            : Math.max(0, Math.min(span.start, duration - span.end + span.start));
      pick(
        mode === 'move'
          ? scenes.filter((s) => s.start >= span.start && s.end <= span.end).map((s) => s.id)
          : []
      );
      if (mode === 'move') notify(story('moved') + ' ' + stamp(target), 'success');
      edit(undefined);
      props.seek(target);
    }
  }
  function begin(s: ProjectScene) {
    rename(false);
    warn('');
    pop(undefined);
    moving.current = selected.includes(s.id) && block ? block : { start: s.start, end: s.end };
    setDrag({ range: moving.current, at: moving.current.start });
    if (!selected.includes(s.id)) pick([s.id]);
    return moving.current;
  }
  function over(at: number) {
    const range = moving.current;
    if (range) setDrag((prev) => (prev?.at === at ? prev : { range, at }));
  }
  const stop = useCallback(() => {
    moving.current = null;
    setDrag(undefined);
  }, []);
  function drop(at: number) {
    const span = moving.current;
    if (!span) return;
    if (at >= span.start && at <= span.end) {
      stop();
      notify(story('stay'));
      return;
    }
    moving.current = null;
    setDrag({ range: span, at });
    void operate('move', span, at).finally(() => {
      setDrag((current) => (current?.range === span ? undefined : current));
    });
  }
  const onKey = useEffectEvent((event: KeyboardEvent, target: HTMLElement) => {
    if (busy) return;
    if (event.altKey) {
      if (!markers.length) return;
      const t = current();
      const item =
        event.key === 'ArrowRight'
          ? (markers.find((x) => x.time > t + 1e-6) ?? markers[0]!)
          : (markers.filter((x) => x.time < t - 1e-6).at(-1) ?? markers.at(-1)!);
      jump(item.time);
      edit(item.id);
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      const id = target.closest<HTMLElement>('[data-structure-marker]')?.dataset['structureMarker'];
      if (id && markers.some((v) => v.id === id)) updateMarker(id, null);
    } else addMarker(!event.shiftKey);
  });
  useEffect(() => {
    const owner = props.commands;
    markerWrites.set(owner, () => flushMarkers(true));
    structureKeys.set(owner, (event, target) => onKey(event, target));
    return () => {
      markerWrites.delete(owner);
      structureKeys.delete(owner);
    };
  }, [props.commands]);
  const skip = useEffectEvent((position: ReviewTransportPosition) => {
    const time = position.resultTime;
    if (time === null || !props.playing || !skipped) return;
    if (audition.current && time >= audition.current.start && time < audition.current.end) return;
    let to = time;
    for (const scene of scenes)
      if (scene.excluded && to >= scene.start && to < scene.end) to = scene.end;
    if (to > time && props.active()) {
      // Seeking parks the existing transport. Resume only if the user has not interrupted this tick.
      queueMicrotask(() => {
        if (!props.active() || props.read().epoch !== position.epoch) return;
        props.seek(Math.min(to, duration));
        if (to < duration) props.play();
      });
    }
  });
  const { read, subscribe, playing } = props;
  useEffect(() => {
    if (!playing || !skipped) return;
    skip(read());
    return subscribe((pos) => skip(pos));
  }, [playing, read, subscribe, skipped, scenes]);
  useEffect(() => {
    if (!props.playing) audition.current = null;
  }, [props.playing]);
  return {
    ...props,
    busy,
    scenes,
    activeScene,
    canSplit,
    free,
    frame,
    markers: committedMarkers,
    pointsHidden,
    hidePoints,
    railMarkers: pointsHidden && !popup ? [] : markers,
    marker,
    popup,
    finishMarker,
    selected,
    chosen,
    block,
    panel,
    dismiss,
    clearScenes,
    selectScene,
    details,
    setDetails: (value: boolean) => {
      rename(false);
      setDetails(value);
    },
    renaming,
    nameDrafts,
    gap,
    rename,
    source,
    setSource,
    tasksActive: props.tasksActive,
    show: (next: typeof panel | 'tasks') => {
      if (next !== 'scenes') clearScenes();
      rename(false);
      setDetails(false);
      if (next === 'tasks') {
        show(null);
        props.openTasks();
      } else {
        if (!next && props.tasksActive) props.leaveTasks();
        show(next);
      }
    },
    inspect: (s: ProjectScene) => {
      choose(s);
      show('scenes');
      setDetails(true);
    },
    pick,
    edit,
    hidden,
    hide,
    board,
    storyboard,
    music,
    setMusic,
    graphics,
    setGraphics,
    warn,
    focus,
    fit,
    fitSelection: (span: SequenceRange) => {
      storyboard(false);
      jump(span.start);
      setFocus({ ...span });
    },
    drag,
    destination,
    moveLabel,
    scopeLabel:
      music && graphics
        ? story('everything')
        : story('untouched') +
          ' · ' +
          [...(!music ? [story('music')] : []), ...(!graphics ? [story('graphics')] : [])].join(
            ', '
          ),

    begin,
    stop,
    over,
    drop,
    clip,
    clipRange,
    current,
    skipped,
    jump,
    choose,
    playScene,
    make,
    save,
    create,
    split,
    changeScene,
    openMarker,
    addMarker,
    updateMarker,
    operate,
    range,
  };
}
export type StoryModel = ReturnType<typeof useModel>;

export function sceneItemDataAttributes(model: StoryModel, scene: ProjectScene) {
  const selected = model.selected.includes(scene.id);
  return {
    'data-selected': selected,
    'data-before': model.destination !== undefined && model.drag?.at === scene.start,
    'data-after': model.destination !== undefined && model.drag?.at === scene.end,
    'data-moving': !!model.drag && selected,
  };
}

/** One command for the scene list and the timeline menu. */
export function sceneCreation(model: StoryModel) {
  const fromRange = model.free(model.range);
  const split = !fromRange && !!model.activeScene;
  const label = split
    ? story('split')
    : fromRange
      ? `${story('newScene')} · ${story('fromSelection')}`
      : model.scenes.length
        ? story('createGap')
        : story('newScene');
  return {
    label,
    split,
    fromRange,
    disabled: model.busy || !model.duration || (split && !model.canSplit),
    run: () => (split ? model.split() : model.create(fromRange ? model.range! : undefined)),
  };
}
