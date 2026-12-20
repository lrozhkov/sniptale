// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import type {
  ReviewTextDocument,
  ReviewTextFragment,
  ReviewVoiceTextSnapshot,
} from '../../features/video/review/text-document';
import { createTrackProjection } from './track-projection';
import {
  useReviewText,
  reviewTextRecordingMaximum,
  queryReviewText,
  type ReviewTextFilters,
} from './use-review-text';

const all: ReviewTextFilters = { query: '', origin: 'all', voice: 'all', visibility: 'all' };
const fragment = (index: number): ReviewTextFragment => ({
  id: `text-${index}`,
  start: index * 4,
  end: index * 4 + 3,
  text: `Урок ${index}`,
  originalText: '',
  revision: 0,
  timingRevision: 0,
  timeDomain: 'result',
  alignment: 'manual',
  showInVideo: true,
});
const snapshot = (text: ReviewTextFragment): ReviewVoiceTextSnapshot => ({
  kind: 'microphone',
  textId: text.id,
  text: text.text,
  revision: text.revision,
  timingRevision: text.timingRevision,
  timeDomain: text.timeDomain,
  start: text.start,
  end: text.end,
});

it('keeps selection beyond the first render page and excludes hidden selection from batch', () => {
  const fragments = Array.from({ length: 120 }, (_, index) => fragment(index));
  const selected = fragments.map((entry) => entry.id);
  const complete = queryReviewText(fragments, [], all, selected);
  expect(complete.eligible).toHaveLength(120);
  expect(complete.eligible).toContain('text-119');
  const filtered = queryReviewText(fragments, [], { ...all, query: 'УРОК 119' }, [
    ...selected,
    'deleted',
  ]);
  expect(filtered.eligible).toEqual(['text-119']);
  expect(filtered.hidden).toBe(119);
  expect(selected).toHaveLength(120);
});

it('distinguishes current and changed voice takes and does not lose alternative takes', () => {
  const text = fragment(0);
  const other = fragment(1);
  const current = snapshot(text);
  const changed = { ...current, revision: 1 };
  const snapshots = [current, changed, { ...snapshot(other), timingRevision: 3 }];
  expect(
    queryReviewText([text, other, fragment(2)], snapshots, { ...all, voice: 'current' }, []).found
  ).toEqual([text]);
  expect(
    queryReviewText([text, other, fragment(2)], snapshots, { ...all, voice: 'changed' }, []).found
  ).toEqual([text, other]);
  expect(
    queryReviewText([text, other, fragment(2)], snapshots, { ...all, voice: 'none' }, []).found.map(
      (entry) => entry.id
    )
  ).toEqual(['text-2']);
});

it('filters provenance and visibility independently of text and audio ownership', () => {
  const manual = fragment(0);
  const original = {
    ...fragment(1),
    origin: { kind: 'original' as const, start: 0, end: 3 },
    showInVideo: false,
  };
  const voiceover = {
    ...fragment(2),
    origin: { kind: 'voiceover' as const, clipId: 'source', start: 0, end: 3 },
  };
  const mixed = { ...fragment(3), origins: [original.origin, voiceover.origin] };
  expect(
    queryReviewText(
      [manual, original, voiceover],
      [],
      { ...all, origin: 'original', visibility: 'hidden' },
      [manual.id, original.id]
    ).eligible
  ).toEqual([original.id]);
  expect(
    queryReviewText([manual, original, voiceover, mixed], [], { ...all, origin: 'manual' }, [])
      .found
  ).toEqual([manual]);
  for (const origin of ['original', 'voiceover'] as const) {
    expect(queryReviewText([mixed], [], { ...all, origin }, [mixed.id]).eligible).toEqual([
      mixed.id,
    ]);
  }
});

it('uses optimistic result and source placement for the display cap across cuts and rates', () => {
  const projection = createTrackProjection(12, [
    { id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 },
    {
      id: 'speed',
      kind: 'speed',
      start: 6,
      end: 10,
      requestedStart: 6,
      requestedEnd: 10,
      rate: 2,
      audio: 'speed',
    },
  ]);
  const editor = {
    projection,
    document: {
      version: 1 as const,
      fragments: [
        { ...fragment(0), id: 'result', start: 1, end: 2 },
        { ...fragment(0), id: 'source', timeDomain: 'source' as const, start: 8, end: 9 },
        { ...fragment(0), id: 'past', start: 20, end: 21 },
      ],
    },
  };
  expect(projection.resultDuration).toBe(8);
  expect(reviewTextRecordingMaximum(editor, 'result')).toBe(7);
  expect(reviewTextRecordingMaximum(editor, 'source')).toBe(3);
  expect(reviewTextRecordingMaximum(editor, 'past')).toBe(0);
  expect(reviewTextRecordingMaximum(editor, 'missing')).toBe(0);
  expect(reviewTextRecordingMaximum(editor, undefined)).toBe(0);
});

const cuts = [
  { id: 'cut', kind: 'cut' as const, start: 2, end: 4, requestedStart: 2, requestedEnd: 4 },
];
const voice: ReviewTextFragment = {
  ...fragment(0),
  text: 'Alpha Beta',
  timeDomain: 'source',
  start: 4,
  end: 10,
  materialTime: buildReviewTimeMap(10, cuts).slice(1),
};
const absent = { ...voice, id: 'missing', materialTime: [] };

it('limits recording to the placed speech and excludes missing material', () => {
  const editor = {
    projection: createTrackProjection(10, cuts),
    document: { version: 1 as const, fragments: [voice, absent] },
  };
  expect(reviewTextRecordingMaximum(editor, voice.id)).toBe(6);
  expect(reviewTextRecordingMaximum(editor, absent.id)).toBe(0);
});

it('navigates and splits placed speech on its source clock after a cut', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div'));
  const select = vi.fn(),
    seek = vi.fn(),
    pause = vi.fn();
  let doc: ReviewTextDocument | undefined = { version: 1, fragments: [voice, absent] };
  let editor!: ReturnType<typeof useReviewText>;
  function Harness() {
    editor = useReviewText({
      local: true,
      document: doc,
      setText: (update) => {
        doc = update(doc);
      },
      sourceDuration: 6,
      edits: cuts,
      sourceTime: 3,
      select,
      seek,
      pause,
    });
    return null;
  }
  try {
    await act(async () => root.render(createElement(Harness)));
    expect(editor.sourceInterval(voice)).toEqual({ start: 2, end: 8 });
    expect(editor.sourceInterval(absent)).toEqual({ start: 0, end: 0 });
    await act(async () => editor.jump(voice, true));
    expect(seek).toHaveBeenLastCalledWith(2, false);
    expect(select).toHaveBeenCalledWith({ kind: 'text', id: voice.id }, undefined, {
      kind: 'preserve',
    });
    await act(async () => editor.jump(absent));
    expect(seek).toHaveBeenCalledTimes(1);
    await act(async () => {
      expect(editor.change(voice.id, { end: 9 })).toBe(true);
    });
    await act(async () => {
      expect(editor.change(voice.id, { end: 11 })).toBe(false);
    });
    expect(editor.error).toBe('invalid');
    // The editor projects material time onto the saved text at render.
    doc = { version: 1, fragments: [{ ...voice, end: 9 }] };
    await act(async () => root.render(createElement(Harness)));
    await act(async () => editor.splitAtPlayhead(voice.id, 5));
    expect(doc.fragments[0]!.end).toBe(5);
    expect(doc.fragments[1]!.start).toBe(5);
    doc = undefined;
    await act(async () => editor.remove(['deleted']));
    expect(doc).toBeUndefined();
    await act(async () => editor.add(false, { start: 1, end: 3 }, 'result'));
    await act(async () => editor.add(true, { start: 4, end: 6 }, 'source'));
    expect(editor.document.fragments).toMatchObject([
      { start: 1, end: 3 },
      { start: 2, end: 4 },
    ]);
    expect(select).toHaveBeenLastCalledWith({ kind: 'text', id: editor.createdId }, undefined, {
      kind: 'preserve',
    });
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
