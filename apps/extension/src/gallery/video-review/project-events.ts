import type { ReviewPresence } from './project-review';
import { replayReviewHistory } from '../../features/video/review/document';
import { projectReviewWorkspace } from '../../workflows/video-review/session-durable-access';
import type { ReviewSessionState } from '../../workflows/video-review/session-types';
import type { LoadedReview } from '../../composition/video-review/use-session';

type Workspace = ReviewSessionState['snapshot']['workspace'];
type Session = LoadedReview['session'];
type DocumentChange = {
  fields: Omit<Workspace, 'history' | 'baseline' | 'effectSnapshots' | 'advanced'>;
  history: { retained: number; appended: Workspace['history'] };
  baseline?: Workspace['baseline'] | null;
  effectSnapshots?: Workspace['effectSnapshots'] | null;
  advanced?: Workspace['advanced'];
  draft: ReviewSessionState['snapshot']['draft'];
};

export type ProjectUpdate = {
  presence: ReviewPresence | null;
  from: number;
  sequence: number;
  version: string;
  pendingOriginal: boolean;
  status: Omit<ReviewSessionState, 'document' | 'snapshot'>;
  change?: DocumentChange;
};

function matches(a: unknown, b: unknown) {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

function changes(before: Workspace, next: ReviewSessionState['snapshot']): DocumentChange {
  const { history, baseline, effectSnapshots, advanced, ...fields } = next.workspace;
  let retained = 0;
  while (
    retained < Math.min(before.history.length, history.length) &&
    matches(before.history[retained], history[retained])
  )
    retained++;
  return {
    fields,
    history: { retained, appended: history.slice(retained) },
    ...(!matches(before.baseline, baseline) ? { baseline: baseline ?? null } : {}),
    ...(!matches(before.effectSnapshots, effectSnapshots)
      ? { effectSnapshots: effectSnapshots ?? null }
      : {}),
    ...(!matches(before.advanced, advanced) ? { advanced } : {}),
    draft: next.draft,
  };
}

function sameEditingBase(before: ReviewSessionState, after: ReviewSessionState) {
  if (before.autosaveEnabled !== after.autosaveEnabled) return false;
  if (before.snapshot === after.snapshot && before.document === after.document) return true;
  const a = before.snapshot,
    b = after.snapshot;
  if (a.workspace.revision === b.workspace.revision) return false;
  const { revision: _a, updatedAt: _t, ...previous } = a.workspace;
  const { revision: _b, updatedAt: _u, ...current } = b.workspace;
  return (
    matches(previous, current) &&
    matches(a.draft?.annotation, b.draft?.annotation) &&
    matches(a.draft?.before, b.draft?.before)
  );
}

/** A save notification advances the event cursor without invalidating the editing base. */
export function projectEvents(
  session: Session,
  notify: () => void,
  presence: () => ReviewPresence | null = () => null
) {
  let sequence = 0;
  let version = crypto.randomUUID();
  let current = session.getSnapshot();
  const bases = new Map<string, ReviewSessionState>();
  const accepted = new WeakMap<
    ReviewSessionState['snapshot'],
    { sequence: number; version: string }
  >();
  const published = new Map<number, ReviewSessionState>();
  const unsubscribe = session.subscribe(() => {
    const next = session.getSnapshot();
    if (current === next) return;
    if (!sameEditingBase(current, next)) {
      bases.set(version, current);
      if (bases.size > 8) bases.delete(bases.keys().next().value!);
      version = crypto.randomUUID();
    }
    sequence++;
    current = next;
    accepted.set(current.snapshot, { sequence, version });
    notify();
  });
  function capture() {
    published.set(sequence, current);
    if (published.size > 4) published.delete(published.keys().next().value!);
    return { sequence, version, presence: presence() };
  }
  function update(from: number): ProjectUpdate | null {
    if (from === sequence) return null;
    const previous = published.get(from);
    const { snapshot, document: _document, ...status } = current;
    return {
      from,
      ...capture(),
      pendingOriginal: session.hasPendingOriginal(),
      status,
      ...(previous?.snapshot === snapshot
        ? {}
        : {
            change: previous
              ? changes(previous.snapshot.workspace, snapshot)
              : {
                  ...changes({ ...snapshot.workspace, history: [] }, snapshot),
                  baseline: snapshot.workspace.baseline ?? null,
                  effectSnapshots: snapshot.workspace.effectSnapshots ?? null,
                  advanced: snapshot.workspace.advanced,
                },
          }),
    };
  }
  function receipt(snapshot: ReviewSessionState['snapshot']) {
    return accepted.get(snapshot) ?? (snapshot === current.snapshot ? capture() : null);
  }
  return {
    basis: (key: string) => (key === version ? current : bases.get(key)),
    capture,
    update,
    unsubscribe,
    invalidate() {
      sequence++;
      notify();
    },
    version: () => version,
    receipt,
  };
}

export function applyProjectUpdate(
  previous: ReviewSessionState,
  update: ProjectUpdate
): ReviewSessionState {
  const { change, status } = update;
  if (!change) return { snapshot: previous.snapshot, document: previous.document, ...status };
  const before = previous.snapshot.workspace;
  const { history, fields } = change;
  if (fields.aggregateId !== before.aggregateId || history.retained > before.history.length)
    throw new Error('invalid-project-update');
  const workspace: Workspace = {
    ...fields,
    history: [...before.history.slice(0, history.retained), ...history.appended],
    advanced: change.advanced ?? before.advanced,
  };
  const baseline = change.baseline === undefined ? before.baseline : change.baseline;
  const effects =
    change.effectSnapshots === undefined ? before.effectSnapshots : change.effectSnapshots;
  if (baseline) workspace.baseline = baseline;
  if (effects) workspace.effectSnapshots = effects;
  const snapshot = { workspace, draft: change.draft };
  const extend =
    history.retained >= before.cursor &&
    workspace.cursor >= before.cursor &&
    change.baseline === undefined &&
    !change.advanced &&
    matches(before.source, workspace.source);
  if (!extend) return { snapshot, document: projectReviewWorkspace(snapshot), ...status };
  const document =
    workspace.cursor === before.cursor
      ? previous.document
      : replayReviewHistory(
          workspace.history.slice(before.cursor, workspace.cursor),
          workspace.cursor - before.cursor,
          workspace.source,
          previous.document
        );
  return { snapshot, document, ...status };
}
