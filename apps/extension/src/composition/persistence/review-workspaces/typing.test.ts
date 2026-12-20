import { expect, it, vi } from 'vitest';
import { createQuickEditAdvancedState } from '../../../features/video/review/advanced/defaults';
import { editReviewTextFragment } from '../../../features/video/review/text-document';
import { sequenceFixture } from '../../../features/video/review/montage/test-support';
import { EDITOR_HISTORY_LIMITS } from '../../../features/editor-history/policy';
import {
  replayReviewHistory,
  reviewDocumentBaseline,
} from '../../../features/video/review/document';
import type { VideoWorkspace } from './contracts';
import { parseVideoWorkspace } from './parser';
import { compactVideoWorkspaceHistory } from './history-retention';
import {
  parseVideoWorkspaceTypingChange,
  prepareVideoWorkspaceTyping,
  withoutVideoWorkspaceTyping,
} from './typing';

vi.mock('../../../features/editor-history/policy', async (original) => {
  const policy = await original<typeof import('../../../features/editor-history/policy')>();
  return {
    ...policy,
    // Force one admitted typing group over the budget with an ordinary bounded text fixture.
    EDITOR_HISTORY_LIMITS: { ...policy.EDITOR_HISTORY_LIMITS, maxBytes: 8 * 1024 * 1024 },
  };
});

const firstAction = '00000000-0000-4000-8000-000000000001';
const secondAction = '00000000-0000-4000-8000-000000000002';
const target = { kind: 'text' as const, fragmentId: 'phrase-0', field: 'text' as const };

function initial(fragments = 1): VideoWorkspace {
  const advanced = createQuickEditAdvancedState();
  advanced.text = {
    version: 1,
    fragments: Array.from({ length: fragments }, (_, index) => ({
      id: `phrase-${index}`,
      start: 0,
      end: 2,
      text: fragments > 1 ? '界'.repeat(1600) : '',
      originalText: fragments > 1 ? '界'.repeat(1600) : '',
      revision: 0,
      timingRevision: 0,
      alignment: 'manual',
      timeDomain: 'result',
      showInVideo: false,
    })),
  };
  const workspace = parseVideoWorkspace({
    aggregateId: 'recording:typing',
    sourceAssetId: 'source',
    formatVersion: 1,
    source: { duration: 4, width: 640, height: 360, size: 15, mimeType: 'video/webm' },
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
    advanced,
    history: [],
    cursor: 0,
  });
  if (!workspace) throw new Error('Invalid initial fixture');
  return workspace;
}

function edit(
  workspace: VideoWorkspace,
  text: string,
  continuation: boolean,
  actionId = firstAction
) {
  const document = replayReviewHistory(
    workspace.history,
    workspace.cursor,
    workspace.source,
    reviewDocumentBaseline(workspace)
  );
  const before = document.advancedContent;
  if (!before.text) throw new Error('Missing text fixture');
  const changed = editReviewTextFragment(before.text, target.fragmentId, { text });
  if (!changed.ok) throw new Error('Invalid text fixture');
  const change = parseVideoWorkspaceTypingChange({
    actionId,
    writeId: crypto.randomUUID(),
    target,
    continuation,
    before,
    after: { ...before, text: changed.document },
    at: 2,
  });
  if (!change) throw new Error('Invalid typing fixture');
  return { change, candidate: prepareVideoWorkspaceTyping(workspace, document, change) };
}

it('keeps the first identity, timestamp and before across acknowledged writes, with different write captures', () => {
  const first = edit(initial(), 'One', false);
  const second = edit(first.candidate, 'Final', true);
  expect(second.candidate.history).toHaveLength(1);
  expect(second.candidate.history[0]).toMatchObject({
    id: firstAction,
    at: 2,
    before: { text: { fragments: [{ text: '' }] } },
    after: { text: { fragments: [{ text: 'Final' }] } },
  });
  expect(second.change.writeId).not.toBe(first.change.writeId);
  expect(parseVideoWorkspace(second.candidate)).not.toBeNull();
  const undo = { ...withoutVideoWorkspaceTyping(second.candidate), cursor: 0 };
  expect(
    replayReviewHistory(undo.history, undo.cursor, undo.source, reviewDocumentBaseline(undo))
      .advancedContent.text?.fragments[0]?.text
  ).toBe('');
});

it('refuses continuation after another command instead of appending a partial group', () => {
  const first = edit(initial(), 'One', false);
  expect(() => edit(withoutVideoWorkspaceTyping(first.candidate), 'Final', true)).toThrow(
    'expired'
  );
  const next = edit(first.candidate, 'Second action', false, secondAction);
  expect(next.candidate.history).toHaveLength(2);
  expect(next.candidate.history.map((operation) => operation.id)).toEqual([
    firstAction,
    secondAction,
  ]);
});

it('retains an oversized group as current baseline without resurrecting its suffix after shrinking', () => {
  const first = edit(initial(429), '界'.repeat(16000), false);
  const compacted = compactVideoWorkspaceHistory(first.candidate).workspace;
  expect(compacted.history).toEqual([]);
  expect(compacted.typing?.operationId).toBeNull();
  expect(parseVideoWorkspace(compacted)).not.toBeNull();
  const second = edit(compacted, 'Short', true);
  const hypothetical = [{ ...first.candidate.history[0], after: second.change.after }];
  expect(new TextEncoder().encode(JSON.stringify(hypothetical)).byteLength).toBeLessThanOrEqual(
    EDITOR_HISTORY_LIMITS.maxBytes
  );
  expect(second.candidate.history).toEqual([]);
  expect(second.candidate.baseline?.advancedContent.text?.fragments[0]?.text).toBe('Short');
  expect(parseVideoWorkspace(second.candidate)).not.toBeNull();
});

it('retains the sequence on typed edits and after continuing a compacted typing group', () => {
  const original = initial();
  const sequence = sequenceFixture(original.source.duration);
  const input: VideoWorkspace = {
    ...original,
    formatVersion: 5,
    baseline: {
      ...replayReviewHistory([], 0, original.source, reviewDocumentBaseline(original)),
      sequence,
    },
    project: {
      name: 'Named project',
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 2 },
    },
  };
  const first = edit(input, 'First', false).candidate;
  expect(parseVideoWorkspace(first)).toMatchObject({
    formatVersion: 5,
    project: input.project,
    baseline: { sequence },
  });
  const baseline = replayReviewHistory(first.history, first.cursor, first.source, first.baseline);
  const compacted = parseVideoWorkspace({
    ...first,
    history: [],
    cursor: 0,
    baseline,
    advanced: { ...baseline.advancedContent, ui: first.advanced.ui },
    typing: { ...first.typing, operationId: null },
  });
  expect(compacted).not.toBeNull();
  const second = edit(compacted!, 'Final', true).candidate;
  expect(parseVideoWorkspace(second)).toMatchObject({
    formatVersion: 5,
    project: input.project,
    history: [],
    cursor: 0,
    baseline: { sequence, advancedContent: { text: { fragments: [{ text: 'Final' }] } } },
    typing: { actionId: firstAction, operationId: null },
  });
});

it('rejects field captures that also alter gain, geometry or another fragment', () => {
  const { change } = edit(initial(), 'One', false);
  expect(
    parseVideoWorkspaceTypingChange({
      ...change,
      after: {
        ...change.after,
        audio: { ...change.after.audio, original: { muted: true, volume: 0.5 } },
      },
    })
  ).toBeNull();
  expect(
    parseVideoWorkspaceTypingChange({
      ...change,
      after: {
        ...change.after,
        text: {
          ...change.after.text,
          fragments: change.after.text!.fragments.map((fragment) => ({ ...fragment, start: 0.5 })),
        },
      },
    })
  ).toBeNull();
});

it('rejects forged tail and baseline-only markers before mutation', () => {
  const { candidate } = edit(initial(), 'One', false);
  expect(
    parseVideoWorkspace({ ...candidate, typing: { ...candidate.typing, operationId: null } })
  ).toBeNull();
  expect(
    parseVideoWorkspace({ ...candidate, typing: { ...candidate.typing, writeId: 'invalid' } })
  ).toBeNull();
  expect(parseVideoWorkspace({ ...candidate, cursor: 0 })).toBeNull();
});

it('preserves project metadata when typing upgrades a legacy baseline and continues the same group', () => {
  const input: VideoWorkspace = {
    ...initial(),
    formatVersion: 3,
    project: {
      name: 'Named project',
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 2, trashedAt: 3 },
    },
  };
  const first = edit(input, 'One', false);
  const second = edit(first.candidate, 'Final', true);
  const admitted = parseVideoWorkspace(second.candidate);
  expect(admitted?.formatVersion).toBe(4);
  expect(admitted?.project).toEqual(input.project);
  expect(admitted?.history).toHaveLength(1);
  expect(withoutVideoWorkspaceTyping(admitted!).project).toEqual(input.project);
});
