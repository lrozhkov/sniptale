// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { createReviewAgent } from './review-agent';
import {
  InboxMenu,
  InboxName,
  ReviewInboxContext,
  ReviewInbox,
  useInboxEntry,
  orderedRows,
  reviewSelectionTarget,
} from './review-inbox';
import { ReviewCommentMarkers } from './timeline-comment-markers';
import type { ReviewAnnotation, ReviewSelection } from '../../features/video/review/types';
import { advanceReviewJob, reviewDraft, type ReviewLedger } from '../../features/video/review/jobs';

vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key.split('.').at(-1),
}));
it('preserves insertion order for ties, independently of queue, completion and lost links', () => {
  const ledger: ReviewLedger = { clock: 0, jobs: [] };
  const rows = [43, 5, -1, 5, 0].map((start, index) => {
    const id = String(index);
    const job = reviewDraft(ledger, id);
    job.state = 'queued';
    job.sent = index + 1;
    job.completed = 5 - index;
    job.missing = index === 4;
    const note: ReviewAnnotation = {
      id,
      text: id,
      anchor: start === -1 ? { kind: 'project' } : { kind: 'point', time: start },
    };
    return {
      note,
      job,
      target: { slices: [{ start, end: start }], name: '', missing: job.missing },
      position: index + 1,
    };
  });
  expect(orderedRows(rows, 'timeline').map((row) => row.note.id)).toEqual([
    '2',
    '1',
    '3',
    '0',
    '4',
  ]);
  for (const order of ['created', 'completed', 'queue'] as const)
    expect(orderedRows(rows, order)).toEqual(rows);
});

it('opens the separate inbox once after the current structure field loses focus', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const session = createVideoReviewSession({
    workspace: {
      aggregateId: 'recording:test',
      sourceAssetId: 'source',
      formatVersion: 1,
      source: { width: 640, height: 360, duration: 50, size: 10, mimeType: 'video/webm' },
      revision: 1,
      createdAt: 1,
      updatedAt: 1,
      history: [],
      cursor: 0,
      advanced: createQuickEditAdvancedState(),
    },
    draft: null,
  });
  const agent = createReviewAgent(session);
  const version = crypto.randomUUID();
  await agent.execute(
    { type: 'review.attach', client: 'codex', version, requestId: crypto.randomUUID() },
    () => version
  );
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);

  const dismiss = vi.fn();
  const setSection = vi.fn();
  const field = document.createElement('textarea');
  const scope = document.createElement('div');
  scope.dataset['ui'] = 'gallery.videoReview.inspector';
  document.body.append(scope);
  scope.append(field);
  function Entry() {
    const active = useInboxEntry(
      {
        agent,
        connection: agent.getSnapshot(),
        document: session.getSnapshot().document,
        selection: { kind: 'none' },
        current: () => ({ kind: 'point', time: 0 }),
        navigation: { shown: 'project', setSection },
        session,
      },
      dismiss
    );
    return <span>{active ? 'queue' : 'notes'}</span>;
  }
  try {
    field.focus();
    act(() => root.render(<Entry />));
    expect(host.textContent).toBe('notes');
    expect(dismiss).not.toHaveBeenCalled();
    act(() => field.blur());
    expect(host.textContent).toBe('queue');
    expect(setSection).toHaveBeenCalledWith('comments');
    act(() => root.render(<Entry />));
    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(setSection).toHaveBeenCalledTimes(1);
    agent.detach();
    act(() => root.render(<Entry />));
    expect(host.textContent).toBe('notes');
  } finally {
    act(() => root.unmount());
    agent.detach();
    await session.dispose();
    host.remove();
    scope.remove();
    vi.unstubAllGlobals();
  }
});
it('keeps drafts and their anchors across replies, card edits, visibility and IME', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const session = createVideoReviewSession({
    workspace: {
      aggregateId: 'recording:test',
      sourceAssetId: 'source',
      formatVersion: 1,
      source: { width: 640, height: 360, duration: 50, size: 10, mimeType: 'video/webm' },
      revision: 1,
      createdAt: 1,
      updatedAt: 1,
      history: [],
      cursor: 0,
      advanced: createQuickEditAdvancedState(),
    },
    draft: null,
  });
  const agent = createReviewAgent(session);
  const version = crypto.randomUUID();
  await agent.execute(
    { type: 'review.attach', client: 'codex', version, requestId: crypto.randomUUID() },
    () => version
  );
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const ledger: ReviewLedger = { clock: 0, jobs: [] };
  const job = reviewDraft(ledger, 'ask');
  job.state = 'question';
  job.messages.push({ role: 'question', text: 'When?' });
  const snapshot = session.getSnapshot();
  const doc = {
    ...snapshot.document,
    annotations: [
      { id: 'ask', text: 'Cut', anchor: { kind: 'point' as const, time: 1 } },
      { id: 'other', text: 'Trim', anchor: { kind: 'point' as const, time: 2 } },
    ],
  };
  const model = {
    ...session,
    getSnapshot: () => ({
      ...snapshot,
      snapshot: {
        ...snapshot.snapshot,
        workspace: {
          ...snapshot.snapshot.workspace,
          advanced: {
            ...snapshot.snapshot.workspace.advanced,
            ui: { ...snapshot.snapshot.workspace.advanced.ui, review: ledger },
          },
        },
      },
    }),
  };
  const setSection = vi.fn();
  const render = (selection: ReviewSelection, shown: 'comments' | 'project' = 'comments') =>
    act(() =>
      root.render(
        <ReviewInbox
          value={{
            agent,
            connection: agent.getSnapshot(),
            document: doc,
            selection,
            current: () => ({ kind: 'point', time: 43 }),
            navigation: { shown, setSection },
            session: model,
          }}
          selectedId={null}
          exit={vi.fn()}
          onHover={vi.fn()}
          onSelect={vi.fn()}
        />
      )
    );
  try {
    render({ kind: 'none' });
    const field = host.querySelector('textarea')!;
    const type = (value: string) =>
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(
          field,
          value
        );
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
    type('keep this');
    const key = new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true });
    act(() => {
      field.dispatchEvent(key);
      field.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true })
      );
    });
    expect(field.value).toBe('keep this');
    const selected = { kind: 'text' as const, id: 'second' };
    expect(reviewSelectionTarget(selected, doc)).toEqual({
      kind: 'element',
      type: 'text',
      id: 'second',
    });
    render(selected);
    expect(host.querySelector('.review-compose')?.textContent).toContain('deleted');
    act(() => agent.target({ kind: 'range', start: 5.149, end: 59.983 }));
    expect(host.querySelector('.review-compose')?.textContent).toContain('00:05.1–01:00.0');
    const click = (key: string) =>
      act(() => host.querySelector<HTMLButtonElement>('[aria-label="' + key + '"]')!.click());
    click('unbind');
    render(selected, 'project');
    render(selected);
    expect(host.querySelector('.review-compose')?.textContent).toContain('bind');
    const editOther = () => {
      const row = host.querySelector('[data-note-row="other"]')!.closest('article')!;
      act(() => row.querySelector('summary')!.click());
      click('edit');
    };
    click('answer');
    type('reply');
    editOther();
    expect(field.value).toBe('Trim');
    type('Trim the start');
    click('unbind');
    click('answer');
    expect(field.value).toBe('reply');
    click('cancel');
    expect(field.value).toBe('keep this');
    editOther();
    expect(field.value).toBe('Trim the start');
    expect(host.querySelector('.review-compose')?.textContent).toContain('bind');
    click('cancel');
    editOther();
    expect(field.value).toBe('Trim');
    click('answer');
    expect(field.value).toBe('');
    click('cancel');
    expect(field.value).toBe('keep this');
    expect(host.querySelector('.review-compose')?.textContent).toContain('bind');
    render(selected, 'project');
    act(() => agent.target({ kind: 'compose', anchor: { kind: 'point', time: 6.7 } }));
    expect(setSection).toHaveBeenCalledWith('comments');
    render(selected);
    expect(host.querySelector('.review-compose')?.textContent).toContain('00:06.7');
    expect(field.value).toBe('keep this');
    expect(document.activeElement).toBe(field);
  } finally {
    act(() => root.unmount());
    agent.detach();
    await session.dispose();
    host.remove();
    vi.unstubAllGlobals();
  }
});
it('cycles each coincident marker and excludes general notes', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const notes: ReviewAnnotation[] = [
    { id: 'x', text: 'X', anchor: { kind: 'project' } },
    { id: 'a', text: 'A', anchor: { kind: 'point', time: 5 } },
    { id: 'b', text: 'B', anchor: { kind: 'point', time: 5 } },
  ];
  const picked: string[] = [];
  try {
    act(() =>
      root.render(
        <ReviewCommentMarkers
          annotations={notes}
          duration={50}
          onComment={(item) => picked.push(item.id)}
        />
      )
    );
    expect(host.querySelectorAll('button')).toHaveLength(1);
    const marker = host.querySelector('button')!;
    marker.click();
    marker.click();
    marker.click();
    expect(picked).toEqual(['a', 'b', 'a']);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('keeps task numbers independent of sorting, editing and replies in the mounted inbox', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const { parseVideoWorkspace } = await import('../persistence/review-workspaces/parser');
  const session = createVideoReviewSession(
    {
      workspace: {
        aggregateId: 'recording:test',
        sourceAssetId: 'source',
        formatVersion: 1,
        source: { width: 640, height: 360, duration: 50, size: 10, mimeType: 'video/webm' },
        revision: 1,
        createdAt: 1,
        updatedAt: 1,
        history: [],
        cursor: 0,
        advanced: createQuickEditAdvancedState(),
      },
      draft: null,
    },
    {
      readVideoWorkspace: vi.fn(),
      saveVideoWorkspaceAdvanced: vi.fn(),
      saveVideoWorkspaceDraft: vi.fn(),
      commitVideoWorkspace: vi.fn(),
      moveVideoWorkspaceHistory: vi.fn(),
      saveVideoWorkspaceSnapshot: async (args) => {
        const workspace = parseVideoWorkspace(args.workspace)!;
        return { workspace: { ...workspace, revision: args.expectedRevision + 1 }, draft: null };
      },
    }
  );

  const agent = createReviewAgent(session);
  const version = () => 'v';
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const seek = vi.fn();
  const hover = vi.fn();
  const select = vi.fn();
  host.dataset['ui'] = 'gallery.videoReview.workspace';
  const render = (selectedId: string | null = null) =>
    act(() => {
      const value = {
        agent,
        connection: agent.getSnapshot(),
        document: session.getSnapshot().document,
        selection: { kind: 'none' as const },
        current: () => ({ kind: 'point' as const, time: 43 }),
        navigation: { shown: 'comments' as const, setSection: vi.fn() },
        session,
      };
      root.render(
        <ReviewInboxContext.Provider value={value}>
          <InboxName />
          <InboxMenu history={vi.fn()} />
          <ReviewInbox
            value={value}
            selectedId={selectedId}
            exit={vi.fn()}
            onHover={hover}
            onSelect={select}
            onSeek={seek}
          />
        </ReviewInboxContext.Provider>
      );
    });
  const click = async (selector: string) => {
    const node = host.querySelector<HTMLButtonElement>(selector);
    if (!node) throw new Error('missing ' + selector);
    await act(async () => node.click());
    render();
  };
  const button = (key: string) => click('button[aria-label="' + key + '"]');
  const send = async (text: string) => {
    const field = host.querySelector('textarea')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(
        field,
        text
      );
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click('.review-submit');
    expect(host.querySelector('[role=alert]')).toBeNull();
  };
  try {
    await agent.execute(
      {
        type: 'review.attach',
        client: 'codex',
        requestId: crypto.randomUUID(),
        version: version(),
      },
      version
    );
    const connectionId = agent.getSnapshot()!.id;
    const doc = session.getSnapshot().document;
    expect(reviewSelectionTarget({ kind: 'annotation-effect', id: 'box' }, doc)).toEqual({
      kind: 'element',
      type: 'effect',
      id: 'box',
    });
    expect(reviewSelectionTarget({ kind: 'audio', id: 'score', lane: 'music' }, doc)).toEqual({
      kind: 'element',
      type: 'music',
      id: 'score',
    });
    render();
    await button('unbind');
    await send('General');
    await button('bind');
    await button('automaticSend');
    await send('First');
    act(() => agent.target({ kind: 'range', start: 5, end: 7 }));
    await send('Second');
    const sort = host.querySelector<HTMLDetailsElement>('.review-tabs details')!;
    const trigger = sort.querySelector('summary')!;
    act(() => {
      trigger.click();
      sort.querySelector<HTMLButtonElement>('[aria-label="timeline"]')!.focus();
    });
    await button('timeline');
    expect(sort.open).toBe(false);
    expect(document.activeElement).toBe(trigger);
    expect(trigger.title).toBe('sortLabel · timeline');
    expect(sort.querySelector('[aria-pressed=true]')?.getAttribute('aria-label')).toBe('timeline');
    expect(host.querySelectorAll('section')).toHaveLength(2);
    const general = host.querySelector<HTMLElement>('section [data-note-row]')!;
    await click('section > button');
    expect(host.querySelector('.review-message')?.textContent).toBe('Second');
    render(general.dataset['noteRow']!);
    expect(host.querySelector('.review-message')?.textContent).toBe('General');
    render();
    expect(host.querySelector('.review-message')?.textContent).toBe('Second');
    expect(host.querySelector('.review-position')?.textContent).toBe('2');
    await click('.review-entry .review-link button');
    expect(seek).toHaveBeenCalledOnce();
    await button('withdraw');
    const row = host.querySelector<HTMLButtonElement>('[data-note-row]')!;
    const id = row.dataset['noteRow']!;
    const highlight = document.createElement('span');
    highlight.dataset['reviewMarkers'] = JSON.stringify([id]);
    host.append(highlight);
    act(() => row.focus());
    expect(highlight.dataset['reviewHighlight']).toBe('true');
    expect(hover).toHaveBeenLastCalledWith(expect.objectContaining({ id }));
    act(() => row.blur());
    expect(highlight.hasAttribute('data-review-highlight')).toBe(false);
    highlight.remove();
    act(() => row.click());
    expect(select).toHaveBeenCalledWith(expect.objectContaining({ id }));
    const scroll = vi.fn();
    row.scrollIntoView = scroll;
    render(id);
    await act(async () => {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    });
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
    act(() => {
      row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    const editor = host.querySelector('textarea')!;
    expect(editor.value).toBe('Second');
    act(() => {
      editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(editor.value).toBe('');
    await button('edit');
    await send('Edited');
    await button('submit');
    await button('queue');
    expect(host.querySelector('.review-message')?.textContent).toBe('First');
    const active = await agent.execute({ type: 'review.next', connectionId }, version);
    if (!('assignment' in active) || !active.assignment) throw new Error('claim');
    render();
    const marker = () => host.querySelector('.review-agent-name')?.getAttribute('aria-label');
    expect(marker()).toContain('Codex · working');
    agent.heartbeat({ connectionId, delivery: 'offline' }, version);
    render();
    expect(marker()).toBe('Codex · offline');
    expect(host.querySelector('.review-delivery[role=alert]')?.textContent).toContain('offline');
    expect(host.querySelector('[data-state=working]')).toBeNull();
    await button('retryLink');
    expect(agent.getSnapshot()?.retry).toBe(1);
    agent.heartbeat({ connectionId, delivery: 'automatic' }, version);
    render();
    expect(host.querySelector('.review-delivery')).toBeNull();
    expect(marker()).toContain('Codex · working');
    await button('clarification');
    await session.changeReview((ledger) => {
      const job = ledger.jobs.find((x) => x.state === 'working')!;
      advanceReviewJob(ledger, job.id, job.revision, {
        kind: 'applied',
        requestId: crypto.randomUUID(),
      });
      return undefined;
    });
    render();
    await send('More details');
    const job = session
      .getSnapshot()
      .snapshot.workspace.advanced.ui.review!.jobs.find((x) => x.state === 'working')!;
    expect(job.messages.at(-1)?.text).toBe('More details');
    await button('clarification');
    const pending = host.querySelector('textarea')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(
        pending,
        'Pending clarification'
      );
      pending.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await agent.execute(
      {
        type: 'review.resolve',
        review: { connectionId, noteId: job.id, revision: job.revision },
        version: version(),
        requestId: crypto.randomUUID(),
        outcome: 'summary',
        text: 'All done',
      },
      version
    );
    render();
    await click('.review-submit');
    expect(host.querySelector('[role=alert]')?.textContent).toContain('Pending clarification');
    expect(host.querySelector('[role=alert] [aria-label=retry]')).toBeNull();
    await click('[role=alert] [aria-label=cancel]');
    await button('show');
    await click('[role=tab][aria-selected=false]');
    expect(host.textContent).toContain('All done');
    await button('reopen');
    await click('[role=tab][aria-selected=false]');
    await click(':scope > button');
    expect(agent.getSnapshot()).toBeNull();
  } finally {
    act(() => root.unmount());
    agent.detach();
    await session.dispose();
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('renders reopen once per card when an inline reopen control is already shown', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const session = createVideoReviewSession({
    workspace: {
      aggregateId: 'recording:test',
      sourceAssetId: 'source',
      formatVersion: 1,
      source: { width: 640, height: 360, duration: 50, size: 10, mimeType: 'video/webm' },
      revision: 1,
      createdAt: 1,
      updatedAt: 1,
      history: [],
      cursor: 0,
      advanced: createQuickEditAdvancedState(),
    },
    draft: null,
  });
  const agent = createReviewAgent(session);
  const version = crypto.randomUUID();
  await agent.execute(
    { type: 'review.attach', client: 'codex', version, requestId: crypto.randomUUID() },
    () => version
  );
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const ledger: ReviewLedger = { clock: 0, jobs: [] };
  const uncertain = reviewDraft(ledger, 'uncertain');
  uncertain.state = 'check';
  uncertain.uncertain = true;
  const question = reviewDraft(ledger, 'question');
  question.state = 'question';
  const finished = reviewDraft(ledger, 'done');
  finished.state = 'done';
  finished.completed = 1;
  const snapshot = session.getSnapshot();
  const doc = {
    ...snapshot.document,
    annotations: [
      { id: 'uncertain', text: 'Uncertain', anchor: { kind: 'point' as const, time: 1 } },
      { id: 'question', text: 'Question', anchor: { kind: 'point' as const, time: 2 } },
      { id: 'done', text: 'Done', anchor: { kind: 'point' as const, time: 3 } },
    ],
  };
  const model = {
    ...session,
    getSnapshot: () => ({
      ...snapshot,
      snapshot: {
        ...snapshot.snapshot,
        workspace: {
          ...snapshot.snapshot.workspace,
          advanced: {
            ...snapshot.snapshot.workspace.advanced,
            ui: { ...snapshot.snapshot.workspace.advanced.ui, review: ledger },
          },
        },
      },
    }),
  };
  const card = (id: string) =>
    host.querySelector(`[data-note-row="${id}"]`)!.closest('article.review-entry')!;
  try {
    act(() =>
      root.render(
        <ReviewInbox
          value={{
            agent,
            connection: agent.getSnapshot(),
            document: doc,
            selection: { kind: 'none' },
            current: () => ({ kind: 'point', time: 0 }),
            navigation: { shown: 'comments', setSection: vi.fn() },
            session: model,
          }}
          selectedId={null}
          exit={vi.fn()}
          onHover={vi.fn()}
          onSelect={vi.fn()}
        />
      )
    );
    expect(card('uncertain').querySelectorAll('button[aria-label="reopen"]')).toHaveLength(1);
    expect(
      card('uncertain').querySelector('.review-options button[aria-label="reopen"]')
    ).toBeNull();
    expect(card('question').querySelectorAll('button[aria-label="reopen"]')).toHaveLength(1);
    expect(
      card('question').querySelector('.review-options button[aria-label="reopen"]')
    ).not.toBeNull();
    act(() => {
      host.querySelector<HTMLButtonElement>('[role=tab][aria-selected=false]')!.click();
    });
    expect(card('done').querySelectorAll('button[aria-label="reopen"]')).toHaveLength(1);
    expect(card('done').querySelector('.review-options button[aria-label="reopen"]')).toBeNull();
  } finally {
    act(() => root.unmount());
    agent.detach();
    await session.dispose();
    host.remove();
    vi.unstubAllGlobals();
  }
});
