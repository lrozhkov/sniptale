import { createLogger } from '@sniptale/platform/observability/logger';
import { useInspectorDisclosure } from '../inspector-disclosures/state';
import { ReviewHostContext } from './review-host';
import { VoiceInputButton } from '../voice-input/button';
import { getVoiceInputProviderErrorKey } from '../voice-input/provider-error-copy';
import { useReviewVoice } from './voice';
import { ReviewButton, reviewTextButtonClassName } from './controls';
import { ReviewInspectorSectionNavigation } from './inspector-section-navigation';
import {
  createContext,
  useId,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  Bot,
  Unplug,
  Pause,
  Zap,
  List,
  CheckCheck,
  ArrowUp,
  ArrowUpDown,
  Clock,
  Plus,
  X,
  MoreHorizontal,
  Type,
  Focus,
  Music,
  CaseSensitive,
  MoveHorizontal,
} from 'lucide-react';
import { translate, type TranslationDictionary } from '../../platform/i18n';
import { tryRunWithPersistenceMutationPermit } from '../persistence/infrastructure/mutation-barrier';
import { reviewOrder, reviewTargets, type ReviewJob } from '../../features/video/review/jobs';
import type {
  ReviewAnnotation,
  ReviewAnchor,
  ReviewNoteContext,
  ReviewSelection,
  ReviewDocument,
} from '../../features/video/review/types';
import type { ReviewControls as ReviewAgent } from './review-agent';
import type { ReviewInput } from './review-write';
import type { LoadedReview } from './use-session';
import type { ReviewInspectorNavigation } from './inspector-navigation';

type ReviewAction = Extract<ReviewInput, { type: 'action' }>['action'];
type Label = keyof TranslationDictionary['gallery']['reviewTasks'];
const label = (key: Label) => translate(`gallery.reviewTasks.${key}`);
type TaskGroup = 'general' | 'timed';
type Sort = 'created' | 'timeline' | 'completed' | 'queue';
type Connection = NonNullable<ReturnType<ReviewAgent['getSnapshot']>>;
type Context = {
  session: LoadedReview['session'];
  agent: ReviewAgent;
  connection: Connection | null;
  document: ReviewDocument;
  selection: ReviewSelection;
  current: () => ReviewAnchor;
  navigation: Pick<ReviewInspectorNavigation, 'shown' | 'setSection'>;
};
export const ReviewInboxContext = createContext<Context | null>(null);
export function useReviewInbox() {
  return useContext(ReviewInboxContext);
}
/** Open a new connection once, allowing a focused inspector field to finish first. */
export function useInboxEntry(
  value: Context | null,
  dismiss: ((next: null) => void) | null | undefined
) {
  const [opened, setOpened] = useState<string | null>(null);
  const connection = value?.connection;
  useEffect(() => {
    if (!value || !connection || opened === connection.id) return;
    let pending: Element | null = null;
    const enter = () => {
      if (value.agent.getSnapshot()?.id !== connection.id) return;
      const field = document.activeElement;
      if (
        field?.closest('[data-ui="gallery.videoReview.inspector"]') &&
        field.matches('textarea,input,select,[contenteditable=true]')
      ) {
        pending = field;
        field.addEventListener('blur', enter, { once: true });
        return;
      }
      setOpened(connection.id);
      dismiss?.(null);
      value.navigation.setSection('comments');
    };
    enter();
    return () => pending?.removeEventListener('blur', enter);
  }, [value, connection, opened, dismiss]);
  return !!connection && opened === connection.id;
}

const names = { codex: 'Codex', claude: 'Claude', opencode: 'OpenCode' };
function name(connection: Connection) {
  return connection.client === 'other' ? label('other') : names[connection.client];
}
const tasksLog = createLogger({ namespace: 'tasks' });
function interruptedConnection(connection: Connection) {
  return (
    connection.delivery === 'offline' ||
    connection.delivery === 'denied' ||
    connection.delivery === 'unknown'
  );
}
export function reviewAgentHint(value: Context) {
  const ledger = value.session.getSnapshot().snapshot.workspace.advanced.ui.review;
  const working = ledger?.jobs.some((item) => item.state === 'working');
  if (!value.connection) return '';
  if (interruptedConnection(value.connection))
    return [
      name(value.connection),
      label(value.connection.expired ? 'expired' : value.connection.delivery),
    ].join(' · ');
  return [
    name(value.connection),
    label(working && !value.connection.paused ? 'working' : 'idle'),
    label('queued') + ' ' + (ledger ? reviewOrder(ledger).length : 0),
    label(value.connection.delivery),
  ].join(' · ');
}
export function InboxMenu({ history }: { history: () => void }) {
  const value = useReviewInbox();
  if (!value) return null;
  const { agent, connection, navigation } = value;
  const jobs = value.session.getSnapshot().snapshot.workspace.advanced.ui.review?.jobs;
  const menuButtonClassName = `${reviewTextButtonClassName} justify-start`;
  if (!connection)
    return jobs?.some((entry) => entry.state === 'done') ? (
      <ReviewButton
        label={label('doneTab')}
        className={menuButtonClassName}
        onClick={() => {
          history();
          navigation.setSection('comments');
        }}
      >
        <span>{label('doneTab')}</span>
      </ReviewButton>
    ) : null;
  return (
    <>
      <span className="px-1.5 py-1 text-xs text-[var(--sniptale-color-text-secondary)]">
        {label(connection.delivery)}
      </span>
      {!connection.expired && connection.paused && (
        <ReviewButton
          label={label('resume')}
          className={menuButtonClassName}
          onClick={() => agent.configure({ paused: false })}
        >
          <span>{label('resume')}</span>
        </ReviewButton>
      )}
      {!connection.expired && interruptedConnection(connection) && (
        <ReviewButton
          label={label('retryLink')}
          className={menuButtonClassName}
          onClick={() => agent.configure({ retry: connection.retry + 1 })}
        >
          <span>{label('retryLink')}</span>
        </ReviewButton>
      )}
      <ReviewButton
        label={label('disconnect')}
        className={menuButtonClassName}
        onClick={agent.detach}
      >
        <span>{label('disconnect')}</span>
      </ReviewButton>
    </>
  );
}
export function InboxName() {
  const value = useReviewInbox();
  if (!value?.connection) return null;
  const Icon = interruptedConnection(value.connection)
    ? Unplug
    : value.connection.paused
      ? Pause
      : Bot;
  const hint = reviewAgentHint(value);
  return (
    <span
      className="review-agent-name"
      data-interrupted={interruptedConnection(value.connection)}
      role="img"
      title={hint}
      aria-label={hint}
    >
      <Icon aria-hidden="true" size={14} />
      {name(value.connection)}
    </span>
  );
}

export function reviewSelectionTarget(
  selection: ReviewSelection,
  document: ReviewDocument
): ReviewNoteContext | undefined {
  switch (selection.kind) {
    case 'annotation-effect':
      return {
        kind: 'element',
        type: document.advancedContent.annotationEffects?.textClips?.some(
          (item) => item.id === selection.id
        )
          ? 'title'
          : 'effect',
        id: selection.id,
      };
    case 'audio':
      return { kind: 'element', type: selection.lane, id: selection.id };
    case 'edit':
    case 'zoom':
    case 'text':
      return { kind: 'element', type: selection.kind, id: selection.id };
    case 'annotation':
    case 'cursor-focus':
    case 'cursor-motion':
    case 'none':
    case 'original-audio':
    case 'source-style':
    case 'telemetry':
    case 'webcam':
    case 'webcam-hidden':
    case 'webcam-position':
    case 'zoom-link':
      return undefined;
  }
}
function clock(value: number) {
  const tenths = Math.round(value * 10);
  const minutes = String(Math.floor(tenths / 600)).padStart(2, '0');
  const seconds = String(Math.floor(tenths / 10) % 60).padStart(2, '0');
  return `${minutes}:${seconds}.${tenths % 10}`;
}
function sortKey(done: boolean) {
  return 'sniptale.review.order.' + (done ? 'done' : 'active');
}
function readOrder(done: boolean): Sort {
  const fallback = done ? 'completed' : 'created';
  try {
    const value = window.localStorage.getItem(sortKey(done));
    return value === 'created' ||
      value === 'timeline' ||
      (value === 'completed' && done) ||
      (value === 'queue' && !done)
      ? value
      : fallback;
  } catch {
    return fallback;
  }
}
function order(done: boolean, value: Sort) {
  void tryRunWithPersistenceMutationPermit(() =>
    window.localStorage.setItem(sortKey(done), value)
  ).catch(() => undefined);
}
type Target = ReturnType<ReturnType<typeof reviewTargets>>;
type Row = { note: ReviewAnnotation; job: ReviewJob; target: Target; position: number };
function rank(row: Row) {
  switch (row.job.state) {
    case 'working':
      return 0;
    case 'queued':
      return 1;
    case 'draft':
      return 3;
    case 'check':
    case 'done':
    case 'question':
      return 2;
  }
}
export function orderedRows(rows: Row[], sort: Sort) {
  const start = (row: Row) =>
    row.note.anchor.kind === 'project'
      ? -1
      : row.job.missing
        ? Infinity
        : (row.target.slices[0]?.start ?? Infinity);
  return [...rows].sort((a, b) => {
    const delta =
      sort === 'timeline'
        ? start(a) - start(b)
        : sort === 'queue'
          ? rank(a) - rank(b) || a.position - b.position
          : sort === 'completed'
            ? b.job.completed - a.job.completed
            : 0;
    return delta || a.job.created - b.job.created;
  });
}
function Chip({
  anchor,
  target,
  remove,
  click,
  missing,
  lastTime,
  reply,
}: {
  anchor: ReviewNoteContext;
  target: Target;
  remove?: () => void;
  click?: (() => void) | undefined;
  missing?: boolean | undefined;
  lastTime?: number | undefined;
  reply?: boolean;
}) {
  const general = anchor.kind === 'project';
  const element = anchor.kind === 'element';
  const Icon = element
    ? anchor.type === 'title'
      ? Type
      : anchor.type === 'text'
        ? CaseSensitive
        : anchor.type === 'music' || anchor.type === 'voiceover'
          ? Music
          : Focus
    : general
      ? Plus
      : anchor.kind === 'range'
        ? MoveHorizontal
        : Clock;
  const first = element
    ? target.slices[0]?.start
    : anchor.kind === 'point'
      ? anchor.time
      : anchor.kind === 'range'
        ? anchor.start
        : undefined;
  const end = element
    ? target.slices.at(-1)?.end
    : anchor.kind === 'range'
      ? anchor.end
      : undefined;
  const gone = missing || target.missing;
  const text = gone
    ? label('deleted') + (lastTime !== undefined ? ' · ' + clock(lastTime) : '')
    : general
      ? remove && !reply
        ? label('bind')
        : translate('gallery.videoReview.generalNote')
      : first === undefined
        ? label('excluded')
        : clock(first) + (end === undefined ? '' : '–' + clock(end));
  const hint = (reply ? label('to') + ' ' : '') + (target.name ? target.name + ' · ' : '') + text;
  const content = (
    <>
      {reply && <span className="review-link-name">{label('to')}</span>}
      {(!general || remove) && <Icon size={12} />}
      {element && target.name && !gone && <span className="review-link-name">{target.name}</span>}
      <span className="review-link-time" data-timed={!general}>
        {text}
      </span>
    </>
  );
  return (
    <span className="review-link">
      {click && !gone ? (
        <button type="button" title={hint} aria-label={hint} onClick={click}>
          {content}
        </button>
      ) : (
        <span tabIndex={0} title={hint} aria-label={hint}>
          {content}
        </span>
      )}
      {remove && (!general || reply) && (
        <button
          type="button"
          aria-label={label(reply ? 'cancel' : 'unbind')}
          title={label(reply ? 'cancel' : 'unbind')}
          className="review-unlink"
          onClick={remove}
        >
          <X size={12} strokeWidth={1.6} />
        </button>
      )}
    </span>
  );
}
function closeOptions(details: HTMLDetailsElement) {
  details.open = false;
  details.querySelector('summary')?.focus();
}
function Action({
  actionKey: title,
  children,
  pressed,
  run,
}: {
  actionKey: Label;
  children?: ReactNode;
  pressed?: boolean;
  run: () => void;
}) {
  return (
    <button
      type="button"
      onClick={(event) => {
        const details = event.currentTarget.closest('details');
        if (details?.open) closeOptions(details);
        run();
      }}
      aria-pressed={pressed}
      title={label(title)}
      aria-label={label(title)}
    >
      {children ?? label(title)}
    </button>
  );
}
type Response = {
  row: Row;
  kind: 'answer' | 'clarification' | 'edit';
  text: string;
  anchor: ReviewNoteContext;
};
type Draft = Pick<ReviewAnnotation, 'text' | 'anchor' | 'telemetryRef'>;
type InboxProps = {
  exit: () => void;
  value: Context;
  selectedId: string | null;
  onHover: (note: ReviewAnnotation | null) => void;
  onSelect: (note: ReviewAnnotation) => void;
  onSeek?: ((note: ReviewAnnotation) => void) | undefined;
};
export function ReviewInbox({ exit, value, selectedId, onHover, onSelect, onSeek }: InboxProps) {
  const { openDeliveryLog } = useContext(ReviewHostContext);
  const { agent, connection, session, document: doc, navigation } = value;
  const workspace = session.getSnapshot().snapshot.workspace;
  const ledger = workspace.advanced.ui.review;
  const resolve = useMemo(
    () => reviewTargets(doc, workspace.source.duration),
    [doc, workspace.source.duration]
  );
  const tabs = useId();
  const [done, setDone] = useState(!connection);
  const [orders, setOrders] = useState(() => ({ active: readOrder(false), done: readOrder(true) }));
  const sort = orders[done ? 'done' : 'active'];
  const groupScope = done ? 'tasks:done' : 'tasks:active';
  const groups = {
    general: useInspectorDisclosure(groupScope + ':general', true),
    timed: useInspectorDisclosure(groupScope + ':timed', true),
  };
  const [revealed, setRevealed] = useState<TaskGroup>();
  const [draft, setDraft] = useState<Draft>(() => ({
    text: '',
    anchor: reviewSelectionTarget(value.selection, doc) ?? value.current(),
  }));
  const [response, respond] = useState<Response>();
  const responseDrafts = useRef(new Map<string, Response>());
  useEffect(() => {
    const drafts = responseDrafts.current;
    if (!drafts.size) return;
    const ids = new Set(doc.annotations.map((note) => note.id));
    for (const [key, draft] of drafts) {
      if (!ids.has(draft.row.note.id)) drafts.delete(key);
    }
  }, [doc.annotations]);
  const [stopEdit, setStopEdit] = useState<string>();
  const [pending, setPending] = useState(0);
  const [failed, setFailed] = useState<{ retry: (() => void) | null; text: string }[]>([]);
  const highlight = useRef<HTMLElement[]>([]);
  function clearHighlight() {
    for (const node of highlight.current) node.removeAttribute('data-review-highlight');
    highlight.current = [];
  }
  useLayoutEffect(() => clearHighlight, [navigation.shown, done, sort, doc]);
  function light(note: ReviewAnnotation) {
    clearHighlight();
    const root = list.current?.closest('[data-ui="gallery.videoReview.workspace"]');
    if (!root) return;
    for (const node of root.querySelectorAll<HTMLElement>('[data-review-markers]')) {
      if (node.dataset['reviewMarkers']?.includes(JSON.stringify(note.id)))
        highlight.current.push(node);
    }
    const anchor = note.anchor;
    if (anchor.kind === 'element') {
      const type =
        anchor.type === 'zoom'
          ? 'focus'
          : anchor.type === 'title' || anchor.type === 'effect'
            ? 'annotation'
            : anchor.type === 'music' || anchor.type === 'voiceover'
              ? 'audio'
              : anchor.type;
      for (const node of root.querySelectorAll<HTMLElement>('[data-review-removal-key]')) {
        if (node.dataset['reviewRemovalKey'] === type + ':' + anchor.id)
          highlight.current.push(node);
      }
    }
    for (const node of highlight.current) node.setAttribute('data-review-highlight', 'true');
  }
  const [notice, setNotice] = useState<Row>();
  const [newer, setNewer] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const focusComposer = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const lastConnection = useRef<string | null>(null);
  const source = response ?? draft;
  const unavailable =
    connection && (connection.delivery === 'offline' || connection.delivery === 'denied');
  const deliveryFailure = connection && interruptedConnection(connection);
  const visible = navigation.shown === 'comments';
  const voiceOwner =
    visible && !done && connection
      ? JSON.stringify([connection.id, response?.kind, response?.row.note.id])
      : '';
  const voice = useReviewVoice({
    annotation: { id: voiceOwner, text: source.text, anchor: source.anchor },
    textarea: input,
    onText(text) {
      if (voiceOwner)
        update({ text: text.slice(0, response && response.kind !== 'edit' ? 4000 : 100000) });
    },
  });
  const voiceError = voice.state.errorCode;
  const dictating = voice.state.active || voice.state.pending;
  const rows = useMemo(() => {
    const positions = new Map(
      ledger ? reviewOrder(ledger).map((entry, index) => [entry.id, index + 1]) : []
    );
    const jobs = new Map(ledger?.jobs.map((entry) => [entry.id, entry]));
    return doc.annotations.map((note, index): Row => ({
      note,
      job: jobs.get(note.id) ?? {
        id: note.id,
        created: index,
        revision: 0,
        state: 'draft',
        messages: [],
        completed: 0,
        sent: 0,
        applied: [],
      },
      target: resolve(note.anchor),
      position: positions.get(note.id) ?? 0,
    }));
  }, [doc.annotations, ledger, resolve]);
  const resumeEdit = useEffectEvent((row: Row) => begin(row, 'edit'));
  useEffect(() => {
    if (!stopEdit) return;
    const stopped = rows.find((row) => row.note.id === stopEdit);
    if (stopped?.job.state === 'draft') {
      setStopEdit(undefined);
      resumeEdit(stopped);
    }
  }, [rows, stopEdit]);
  const finished = rows.filter((row) => row.job.state === 'done');
  const shown = orderedRows(
    rows.filter((row) => (row.job.state === 'done') === done),
    sort
  );
  const latest = finished.reduce<Row | undefined>(
    (last, row) => (!last || last.job.completed < row.job.completed ? row : last),
    undefined
  );
  const completed = useRef(latest?.job.completed ?? 0);
  const lastId = rows.at(-1)?.note.id;
  const showCompletion = useEffectEvent(() => {
    if (latest && latest.job.completed > completed.current) {
      completed.current = latest.job.completed;
      setNotice(latest);
      const timer = setTimeout(() => setNotice(undefined), 6000);
      return () => clearTimeout(timer);
    }
  });
  useEffect(() => showCompletion(), [latest?.job.completed]);
  const followNewTask = useEffectEvent(() => {
    if (!done && sort === 'created' && list.current) {
      if (atEnd.current) list.current.scrollTop = list.current.scrollHeight;
      else setNewer(true);
    }
  });
  useLayoutEffect(() => followNewTask(), [lastId]);
  const revealSelection = useEffectEvent(() => {
    const row = visible && selectedId && shown.find((item) => item.note.id === selectedId);
    if (!row) {
      setRevealed(undefined);
      return;
    }
    setRevealed(row.note.anchor.kind === 'project' ? 'general' : 'timed');
    const id = requestAnimationFrame(() =>
      list.current
        ?.querySelector('[aria-pressed=true][data-note-row]')
        ?.scrollIntoView({ block: 'nearest' })
    );
    return () => cancelAnimationFrame(id);
  });
  useLayoutEffect(() => revealSelection(), [visible, selectedId, done]);
  useLayoutEffect(() => {
    if (connection && lastConnection.current !== connection.id) {
      lastConnection.current = connection.id;
      setDone(false);
      responseDrafts.current.clear();
      respond(undefined);
      setDraft((old) => ({
        ...old,
        anchor: reviewSelectionTarget(value.selection, doc) ?? value.current(),
      }));
    }
  }, [connection, doc, value]);
  useLayoutEffect(() => {
    if (focusComposer.current && visible && !done && input.current) {
      focusComposer.current = false;
      input.current.focus();
    }
  });
  useLayoutEffect(
    () =>
      agent.onIntent((intent) => {
        if (intent === 'active') {
          setDone(false);
          return;
        }
        if (intent.kind === 'compose') {
          if (!connection) return;
          navigation.setSection('comments');
          setDone(false);
          if (!response)
            setDraft((old) => ({
              text: old.text,
              anchor: intent.anchor,
              ...(intent.telemetryRef ? { telemetryRef: intent.telemetryRef } : {}),
            }));
          if (visible && !done) input.current?.focus();
          else focusComposer.current = true;
          return;
        }
        if (
          !visible ||
          !connection ||
          response?.kind === 'answer' ||
          response?.kind === 'clarification'
        )
          return;
        if (response) respond({ ...response, anchor: intent });
        else setDraft((prev) => ({ text: prev.text, anchor: intent }));
      }),
    [agent, visible, connection, response, navigation, done]
  );
  const syncSelection = useEffectEvent(() => {
    if (!visible || !connection) return;
    const anchor = reviewSelectionTarget(value.selection, doc);
    if (anchor) agent.target(anchor);
  });
  useLayoutEffect(() => syncSelection(), [value.selection]);
  useLayoutEffect(() => {
    const field = input.current;
    if (field) {
      field.style.height = 'auto';
      field.style.height = Math.min(68, field.scrollHeight) + 'px';
    }
  }, [source.text, done, visible]);
  function run(write: () => Promise<unknown>, text = '') {
    const attempt = () => {
      setPending((count) => count + 1);
      void write()
        .then(() => tasksLog.info('saved'))
        .catch((error: unknown) => {
          tasksLog.error('failed');
          const stale =
            error instanceof Error &&
            (error.message === 'stale-review' || error.message === 'review-closed');
          setFailed((items) => [...items, { text, retry: stale ? null : attempt }]);
        })
        .finally(() => setPending((count) => count - 1));
    };
    attempt();
  }
  function action({ job, note }: Row, change: ReviewAction) {
    let applied = false;
    run(
      async () => {
        if (applied) return session.saveBuffered();
        return agent.change(
          connection?.id,
          {
            type: 'action',
            id: note.id,
            revision: job.revision,
            created: job.created,
            sent: job.sent,
            action: change,
          },
          () => {
            applied = true;
          }
        );
      },
      'text' in change ? change.text : ''
    );
  }
  function begin(row: Row, kind: Response['kind'], anchor?: ReviewNoteContext) {
    const drafts = responseDrafts.current;
    if (response) {
      const note = response.row.note;
      const initial = response.kind === 'edit' ? note.text : '';
      // Keep the original revision so a restored draft cannot overwrite a newer edit.
      if (response.text !== initial || response.anchor !== note.anchor)
        drafts.set(response.kind + ':' + note.id, response);
    }
    const key = kind + ':' + row.note.id;
    const next = drafts.get(key) ?? {
      row,
      kind,
      text: kind === 'edit' ? row.note.text : '',
      anchor: row.note.anchor,
    };
    drafts.delete(key);
    respond(anchor ? { ...next, anchor } : next);
    requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
  }
  function save() {
    const text = source.text.trim();
    if (!text || !connection || dictating) return;
    voice.cancel();
    const id = crypto.randomUUID();
    const anchor = source.anchor;
    if (response && response.kind !== 'edit') {
      action(response.row, { kind: response.kind, text });
      respond(undefined);
      return;
    }
    const before = response?.row.note ?? null;
    const after: ReviewAnnotation = before
      ? { ...before, text, anchor }
      : { ...draft, id, text, anchor };
    const auto = connection.auto && !before;
    const write = async () => {
      if (session.getSnapshot().snapshot.workspace.history.some((op) => op.id === id))
        return session.saveBuffered();
      return agent.change(connection.id, {
        type: 'write',
        id,
        before,
        after,
        auto,
        revision: response?.row.job.revision ?? 0,
      });
    };
    run(write, text);
    if (response) respond(undefined);
    else setDraft((prev) => ({ ...prev, text: '' }));
  }
  function update(change: Partial<Draft>) {
    if (response) respond({ ...response, ...change });
    else if (change.anchor) setDraft({ text: draft.text, anchor: change.anchor });
    else setDraft({ ...draft, ...change });
  }
  function seek(row: Row) {
    const anchor = row.target.anchor;
    if (anchor && !row.job.missing) onSeek?.({ ...row.note, anchor });
  }
  function line(row: Row) {
    const { note, job, target, position } = row;
    const canSeek = !!target.anchor && !job.missing && target.slices.length > 0;
    const hover = () => {
      if (canSeek) {
        light(note);
        onHover({ ...note, anchor: target.anchor! });
      }
    };
    const leave = () => {
      clearHighlight();
      onHover(null);
    };
    const interrupted = job.state === 'working' && !!unavailable;
    const canEdit = job.state === 'draft' || job.state === 'check';
    const hasInlineReopen = done || (job.state === 'check' && !!job.uncertain);
    const last = job.messages.at(-1);
    return (
      <article
        key={note.id}
        className="review-entry"
        onFocus={hover}
        onBlur={leave}
        onMouseEnter={hover}
        onMouseLeave={leave}
      >
        <div className="review-line">
          <Chip
            anchor={note.anchor}
            target={target}
            click={canSeek ? () => seek(row) : undefined}
            missing={job.missing}
            lastTime={job.lastTime}
          />
          <span
            className="review-status"
            data-state={interrupted ? 'check' : job.state}
            aria-live={job.state === 'working' ? 'polite' : undefined}
          >
            {position > 0 && <span className="review-position">{position}</span>}
            {label(interrupted ? 'check' : job.state)}
          </span>
          {job.state === 'draft' && connection && !connection.expired && (
            <Action actionKey="submit" run={() => action(row, { kind: 'submit' })}>
              <ArrowUp size={15} />
            </Action>
          )}
          <details
            className="review-options"
            onToggle={(event) => {
              if (event.currentTarget.open)
                event.currentTarget.querySelector('div')?.scrollIntoView({ block: 'nearest' });
            }}
          >
            <summary aria-label={label('more')} title={label('more')}>
              <MoreHorizontal size={15} />
            </summary>
            <div>
              {canEdit && connection && <Action actionKey="edit" run={() => begin(row, 'edit')} />}
              {job.state === 'queued' && (
                <Action actionKey="withdraw" run={() => action(row, { kind: 'withdraw' })} />
              )}
              {job.state === 'working' && (
                <>
                  {!interrupted && (
                    <Action actionKey="clarification" run={() => begin(row, 'clarification')} />
                  )}
                  <Action
                    actionKey="stop"
                    run={() => {
                      setStopEdit(row.note.id);
                      action(row, { kind: 'stop' });
                    }}
                  />
                </>
              )}
              {!hasInlineReopen &&
                job.state !== 'draft' &&
                job.state !== 'working' &&
                job.state !== 'queued' && (
                  <Action actionKey="reopen" run={() => action(row, { kind: 'reopen' })} />
                )}
              <Action
                actionKey={job.state === 'working' ? 'stopDelete' : 'remove'}
                run={() => action(row, { kind: 'remove' })}
              />
            </div>
          </details>
        </div>
        <button
          type="button"
          className="review-message"
          data-note-row={note.id}
          aria-pressed={selectedId === note.id}
          onClick={() => onSelect(note)}
          onDoubleClick={() => {
            if (canEdit && connection) begin(row, 'edit');
          }}
        >
          {note.text}
        </button>
        {target.anchor && !target.slices.length && !job.missing && <p>{label('excluded')}</p>}
        {last && <p>{last.text}</p>}
        {job.applied.length > 0 && (
          <p>
            {label('applied')} {job.applied.length}
          </p>
        )}
        {(job.uncertain || interrupted) && (
          <div>
            <p>{label('uncertain')}</p>
            {canSeek && <Action actionKey="show" run={() => seek(row)} />}
            {job.state === 'check' && (
              <Action actionKey="reopen" run={() => action(row, { kind: 'reopen' })} />
            )}
          </div>
        )}
        {job.messages.length > 1 && (
          <details>
            <summary>{label('history')}</summary>
            {job.messages.map((item, index) => (
              <p key={index}>
                {label(item.role)} · {item.text}
              </p>
            ))}
          </details>
        )}
        {job.state === 'question' && connection && !connection.expired && (
          <Action actionKey="answer" run={() => begin(row, 'answer')} />
        )}
        {job.state === 'check' &&
          !job.uncertain &&
          !job.missing &&
          connection &&
          !connection.expired && (
            <Action actionKey="retry" run={() => action(row, { kind: 'retry' })} />
          )}
        {job.missing && connection && canEdit && (
          <>
            <Action
              actionKey="rebind"
              run={() =>
                begin(row, 'edit', reviewSelectionTarget(value.selection, doc) ?? value.current())
              }
            />
            <Action actionKey="makeGeneral" run={() => begin(row, 'edit', { kind: 'project' })} />
          </>
        )}
        {done && <Action actionKey="reopen" run={() => action(row, { kind: 'reopen' })} />}
      </article>
    );
  }
  function group(key: TaskGroup) {
    const items = shown.filter(
      (row) => (row.note.anchor.kind === 'project') === (key === 'general')
    );
    if (!items.length) return null;
    const [expanded, setExpanded] = groups[key];
    const open = expanded || revealed === key;
    return (
      <section>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => {
            if (revealed === key) setRevealed(undefined);
            setExpanded(!open);
          }}
        >
          <span aria-hidden="true">{open ? '▾' : '▸'}</span>
          {label(key)} {items.length}
        </button>
        {open && items.map(line)}
      </section>
    );
  }
  const reply = response && response.kind !== 'edit';
  const actionLabel = response
    ? response.kind === 'edit'
      ? 'apply'
      : response.kind
    : connection?.auto
      ? 'submit'
      : 'create';
  const sortTitle = translate('gallery.app.sortLabel') + ' · ' + label(sort);
  const sorts: Sort[] = done
    ? ['completed', 'created', 'timeline']
    : ['created', 'timeline', 'queue'];
  return (
    <div
      className="review-inbox"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !(event.target instanceof Element)) return;
        const details = event.target.closest('details');
        if (details?.open) {
          event.stopPropagation();
          closeOptions(details);
        } else if (
          !connection &&
          !event.repeat &&
          !event.defaultPrevented &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.shiftKey
        ) {
          event.preventDefault();
          event.stopPropagation();
          exit();
        }
      }}
      onBlur={(event) => {
        if (!(event.target instanceof Element)) return;
        const details = event.target.closest('details.review-options');
        if (details instanceof HTMLDetailsElement && !details.contains(event.relatedTarget))
          details.open = false;
      }}
      hidden={!visible || (!connection && !done)}
    >
      <div className="review-line review-tabs">
        <div className="min-w-0 flex-1">
          <ReviewInspectorSectionNavigation
            id={tabs}
            variant="track"
            label={translate('gallery.videoReview.comments')}
            value={done ? 'done' : 'active'}
            items={[
              {
                id: 'active',
                icon: List,
                label: label('active') + ' ' + (rows.length - finished.length),
              },
              { id: 'done', icon: CheckCheck, label: label('doneTab') + ' ' + finished.length },
            ]}
            onChange={(key) => {
              if (key === 'active' && !connection) exit();
              else setDone(key === 'done');
            }}
          />
        </div>
        <details className="review-options">
          <summary aria-label={sortTitle} title={sortTitle}>
            <ArrowUpDown size={15} />
          </summary>
          <div>
            {sorts.map((key) => (
              <Action
                key={key}
                actionKey={key}
                pressed={sort === key}
                run={() => {
                  setOrders({ ...orders, [done ? 'done' : 'active']: key });
                  order(done, key);
                }}
              >
                {sort === key ? '✓ ' : ''}
                {label(key)}
              </Action>
            ))}
          </div>
        </details>
      </div>
      {connection && deliveryFailure && (
        <div className="review-delivery" role="alert">
          <Unplug size={15} aria-hidden />
          <strong>{label(connection.expired ? 'expired' : connection.delivery)}</strong>
          <div>
            {!connection.expired && (
              <Action
                actionKey="retryLink"
                run={() => agent.configure({ retry: connection.retry + 1 })}
              />
            )}
            {openDeliveryLog && <Action actionKey="openLog" run={openDeliveryLog} />}
          </div>
        </div>
      )}
      {connection?.paused && !deliveryFailure && (
        <Action actionKey="resume" run={() => agent.configure({ paused: false })} />
      )}
      <div
        hidden
        id={tabs + (done ? '-active' : '-done')}
        role="tabpanel"
        aria-labelledby={tabs + (done ? '-active-tab' : '-done-tab')}
      />
      <div
        role="tabpanel"
        id={tabs + (done ? '-done' : '-active')}
        aria-labelledby={tabs + (done ? '-done-tab' : '-active-tab')}
        className="review-inbox-list"
        ref={list}
        onScroll={(event) => {
          const el = event.currentTarget;
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
          if (atEnd.current) setNewer(false);
        }}
      >
        {!shown.length ? (
          <p>{done ? label('emptyDone') : translate('gallery.videoReview.commentsEmpty')}</p>
        ) : sort === 'timeline' ? (
          <>
            {group('general')}
            {group('timed')}
          </>
        ) : (
          shown.map(line)
        )}
      </div>
      {newer && !done && sort === 'created' && (
        <Action
          actionKey="newer"
          run={() => {
            if (list.current) list.current.scrollTop = list.current.scrollHeight;
          }}
        />
      )}
      {notice && !done && (
        <div className="review-line" role="status">
          {label('done')}
          {notice.target.anchor && (
            <>
              {' '}
              ·{' '}
              {clock(
                notice.target.anchor.kind === 'point'
                  ? notice.target.anchor.time
                  : notice.target.anchor.start
              )}{' '}
              <Action actionKey="show" run={() => seek(notice)} />
            </>
          )}
        </div>
      )}
      {pending > 0 && <span role="status">{label('saving')}</span>}
      {failed.length > 0 && (
        <div className="review-failures">
          {failed.map((item, i) => (
            <div key={i} role="alert">
              {label(item.retry ? 'failed' : 'changed')}{' '}
              <span className="select-text">{item.text}</span>
              <Action
                actionKey="cancel"
                run={() => setFailed((items) => items.filter((entry) => entry !== item))}
              />
              {item.retry && (
                <Action
                  actionKey="retry"
                  run={() => {
                    setFailed((items) => items.filter((entry) => entry !== item));
                    item.retry?.();
                  }}
                />
              )}
            </div>
          ))}
        </div>
      )}
      {!done && connection && (
        <div className="review-compose">
          {voice.state.pending ? (
            <span role="status">{translate('settings.voiceInput.phaseProcessingAsr')}</span>
          ) : (
            voiceError && (
              <span role="alert">
                {translate(
                  voiceError === 'model-unavailable'
                    ? 'settings.voiceInput.errorModel'
                    : (getVoiceInputProviderErrorKey(voiceError) ??
                        'gallery.videoReview.voiceError')
                )}
              </span>
            )
          )}
          <textarea
            ref={input}
            value={source.text}
            rows={1}
            placeholder={label('placeholder')}
            aria-label={label('placeholder')}
            maxLength={reply ? 4000 : 100000}
            onSelect={voice.moveCaret}
            onChange={(event) => {
              voice.cancel();
              update({ text: event.target.value });
            }}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (
                event.key === 'Enter' &&
                !event.shiftKey &&
                !event.nativeEvent.isComposing &&
                event.keyCode !== 229
              ) {
                event.preventDefault();
                if (!event.repeat) save();
              }
              if (event.key === 'Escape') {
                if (dictating || voiceError) voice.cancel();
                else if (response) respond(undefined);
              }
            }}
          />
          <div className="review-line">
            <Chip
              anchor={source.anchor}
              target={resolve(source.anchor)}
              reply={!!reply}
              remove={() => (reply ? respond(undefined) : update({ anchor: { kind: 'project' } }))}
              click={
                !reply && source.anchor.kind === 'project'
                  ? () => update({ anchor: value.current() })
                  : undefined
              }
            />
            {response?.kind === 'edit' && (
              <Action actionKey="cancel" run={() => respond(undefined)}>
                <X size={14} />
              </Action>
            )}
            {!response && !connection.expired && (
              <button
                type="button"
                className="review-auto"
                role="switch"
                aria-label={label('automaticSend')}
                title={label('automaticSend')}
                aria-checked={connection.auto}
                onClick={() => agent.configure({ auto: !connection.auto })}
              >
                <Zap size={13} fill={connection.auto ? 'currentColor' : 'none'} />
                {label('auto')}
              </button>
            )}
            <VoiceInputButton
              dataUi="gallery.videoReview.taskVoice"
              className="review-task-mic"
              state={voice.state}
              disabled={false}
              onStart={voice.start}
              onStop={voice.stop}
              onCancel={voice.cancel}
              labels={{
                start: translate('gallery.videoReview.voiceStart'),
                stop: translate('gallery.videoReview.voiceStop'),
                error: translate('gallery.videoReview.voiceError'),
              }}
            />
            <button
              type="button"
              className="review-submit"
              aria-label={label(actionLabel)}
              title={label(actionLabel)}
              disabled={!source.text.trim() || dictating}
              onClick={save}
            >
              {actionLabel === 'create' ? <Plus size={16} /> : <ArrowUp size={16} />}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
