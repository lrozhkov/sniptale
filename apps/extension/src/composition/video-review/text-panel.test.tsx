// @vitest-environment jsdom
import { createReviewCommandFixture } from './editor-fixture.test-support';
import type { ReviewSelection } from '../../features/video/review/types';

import { InspectorLayout } from '../../ui/compact-inspector-controls/layout';
import { Captions } from 'lucide-react';
import { act, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { InspectorDisclosurePreferences } from '../inspector-disclosures/state';
import { createInspectorDisclosureStore } from '../persistence/inspector-disclosures/store';
import { ReviewTextDocumentPanel } from './text-panel';
import { ReviewPresetDrawerHost } from './preset-drawer';
import { ReviewSelectedTextProperties } from './selected-properties';
import { ReviewTrackWorkspace } from './track-workspace';
import { ReviewInspectorPresentation } from './inspector-sections';
import {
  createReviewInspectorTrackView,
  type ReviewInspectorTrackView,
} from './inspector-navigation';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { SequenceControlsContext, type Controls } from './use-sequence-controls';
import type { ReviewTextVoiceAccess } from './use-text-voice';
import { useReviewText } from './use-review-text';
import {
  createReviewCaptionSettings,
  type ReviewTextDocument,
  type ReviewTextFragment,
} from '../../features/video/review/text-document';

vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));
vi.mock('./text-rewrite-panel', () => ({
  ReviewTextRewriteForm: (props: {
    ids: readonly string[];
    wholeDocument: boolean;
    onClose(): void;
  }) => (
    <section
      data-form="rewrite"
      data-ids={props.ids.join(',')}
      data-whole={String(props.wholeDocument)}
    >
      <button onClick={props.onClose}>Back</button>
    </section>
  ),
}));
vi.mock('./text-voice-panel', () => ({
  ReviewTextVoiceForm: (props: {
    ids: readonly string[];
    recordingMaximum?: number;
    onClose(): void;
  }) => (
    <section data-form="voice" data-ids={props.ids.join(',')} data-maximum={props.recordingMaximum}>
      <button onClick={props.onClose}>Back</button>
    </section>
  ),
}));
vi.mock('./text-subtitles-panel', () => ({
  ReviewTextSubtitlesForm: (props: {
    ids: readonly string[];
    wholeDocument: boolean;
    onClose(): void;
  }) => (
    <section
      data-form="subtitles"
      data-ids={props.ids.join(',')}
      data-whole={String(props.wholeDocument)}
    >
      <button onClick={props.onClose}>Back</button>
    </section>
  ),
}));

let host: HTMLDivElement;
let root: Root;
let current: ReviewTextDocument;
const seek = vi.fn();
const phrase = (index: number): ReviewTextFragment => ({
  id: `text-${index}`,
  text: `Phrase ${index}`,
  originalText: '',
  start: index * 4,
  end: index * 4 + 3,
  timeDomain: 'result',
  revision: 0,
  timingRevision: 0,
  alignment: 'manual',
  showInVideo: true,
});
function Fixture({
  count = 120,
  fragments,
  captionsEnabled = false,
  voice,
  selectedId,
  sourceClock = false,
  materialTime,
  sourceTime = 0,
  scope = 'track',
  trackView,
}: {
  count?: number;
  fragments?: ReviewTextFragment[];
  captionsEnabled?: boolean;
  voice?: ReviewTextVoiceAccess;
  selectedId?: string;
  sourceClock?: boolean;
  materialTime?: ReviewTextFragment['materialTime'];
  sourceTime?: number;
  scope?: string;
  trackView?: ReviewInspectorTrackView;
}) {
  const document = useRef<ReviewTextDocument>({
    version: 1,
    fragments:
      fragments ??
      Array.from({ length: count }, (_, index) => ({
        ...phrase(index),
        ...(sourceClock ? { timeDomain: 'source' as const } : {}),
        ...(materialTime ? { materialTime } : {}),
      })),
  });
  const [, refresh] = useState(0);
  const [selection, setSelection] = useState<ReviewSelection>({ kind: 'none' });
  const inspectedId = selectedId ?? (selection.kind === 'text' ? selection.id : undefined);
  current = document.current;
  const editor = useReviewText({
    commands: createReviewCommandFixture(() => ({
      duration: 600,
      time: sourceTime,
      selection,
      advanced: { ...createQuickEditAdvancedState(), text: document.current },
    })),
    document: document.current,
    captions: { ...createReviewCaptionSettings(), enabled: captionsEnabled },
    sourceDuration: 600,
    edits: [],
    sourceTime,
    setText: (update) => {
      document.current = update(document.current) ?? { version: 1, fragments: [] };
      refresh((version) => version + 1);
    },
    selection,
    select: setSelection,
    seek,
    pause: vi.fn(),
  });
  const panel = (
    <ReviewTextDocumentPanel editor={editor} snapshots={[]} busy={false} voice={voice} />
  );
  return (
    <InspectorLayout>
      {inspectedId ? (
        <ReviewSelectedTextProperties editor={editor} id={inspectedId} busy={false} voice={voice} />
      ) : (
        <ReviewPresetDrawerHost scope={scope}>
          {trackView ? (
            <ReviewTrackWorkspace
              id="text-track"
              track="text"
              view={trackView}
              list={panel}
              sections={[
                {
                  id: 'captions',
                  label: 'Text in video',
                  icon: Captions,
                  content: (
                    <button type="button" data-test-captions>
                      Caption setting
                    </button>
                  ),
                },
              ]}
            />
          ) : (
            panel
          )}
        </ReviewPresetDrawerHost>
      )}
    </InspectorLayout>
  );
}
function list() {
  const control = host.querySelector<HTMLButtonElement>(
    '[data-ui="text-document.commands"] [title="gallery.videoReview.textViewList"]'
  );
  if (control) act(() => control.click());
}
function voiceAccess(): ReviewTextVoiceAccess {
  return {
    beforeRequest: vi.fn(async () => undefined),
    session: createVideoReviewSession({
      workspace: {
        aggregateId: 'video',
        sourceAssetId: 'source',
        formatVersion: 1,
        revision: 1,
        source: { duration: 600, width: 640, height: 360, size: 5, mimeType: 'video/webm' },
        advanced: createQuickEditAdvancedState(),
        history: [],
        cursor: 0,
        createdAt: 1,
        updatedAt: 1,
      },
      draft: null,
    }),
  };
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  seek.mockClear();
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: vi.fn(),
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const button = (label: string) =>
  host.querySelector<HTMLButtonElement>(`[aria-label="gallery.videoReview.${label}"]`)!;

const detail = () =>
  host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.textPhraseDrawer"]');
const rowOpen = (id: string) =>
  host.querySelector<HTMLButtonElement>('[data-text-open="' + id + '"]')!;
const rows = () => host.querySelectorAll<HTMLElement>('[data-text-open]');
const closeDetail = () => act(() => button('textPhraseBack').click());

it('keeps document commands beside search', () => {
  act(() => root.render(<Fixture count={3} voice={voiceAccess()} />));
  list();
  const searchRow = host.querySelector('input[type="search"]')!.parentElement!.parentElement!;
  expect(searchRow.contains(button('subtitlesDownload'))).toBe(true);
  expect(searchRow.contains(button('textRewriteAll'))).toBe(true);
  expect(searchRow.contains(button('textFragmentAdd'))).toBe(true);
});

it('keeps search and selection across modes and remembers expanded filters on reentry', () => {
  const trackView = createReviewInspectorTrackView();
  const render = (value: 'sections' | 'all', instance = 'first') =>
    act(() =>
      root.render(
        <ReviewInspectorPresentation value={value} section="track">
          <Fixture key={instance} count={3} trackView={trackView} />
        </ReviewInspectorPresentation>
      )
    );
  render('sections');
  act(() => button('textFragmentFilters').click());
  list();
  act(() => button('speechBatch').click());
  act(() => button('textFragmentSelectFound').click());
  const search = () => host.querySelector<HTMLInputElement>('input[type="search"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      search(),
      'Phrase 2'
    );
    search().dispatchEvent(new Event('input', { bubbles: true }));
  });
  act(() => trackView.choose('text', 'captions'));
  render('all');
  expect(search().value).toBe('Phrase 2');
  expect(host.querySelectorAll('input[type="checkbox"]:checked')).toHaveLength(1);
  expect(button('textFragmentFilters').getAttribute('aria-expanded')).toBe('true');
  act(() => button('textViewDocument').click());
  expect(host.querySelector('.review-text-bar-count')?.textContent).toContain(
    'gallery.videoReview.textSelectionHiddenCount'
  );
  render('sections');
  expect(host.querySelector<HTMLElement>('#text-track-list')!.hidden).toBe(true);
  act(() => trackView.choose('text', 'list'));
  expect(search().value).toBe('Phrase 2');
  render('sections', 'second');
  expect(button('textFragmentFilters').getAttribute('aria-expanded')).toBe('true');
  expect(search().value).toBe('');
  expect(host.querySelector('.review-text-selection-bar')).toBeNull();
});

it('keeps jump metadata independent from opening the detail drawer', () => {
  act(() => root.render(<Fixture count={3} />));
  list();
  const card = host.querySelector('[data-text-id="text-1"]')!;
  const jump = card.querySelector<HTMLButtonElement>(
    '[aria-label="gallery.videoReview.speechJump"]'
  )!;
  expect(jump.textContent).toContain('2');
  expect(jump.textContent).toContain('00:04.00–00:07.00');
  const jumpDescriptionId = jump.getAttribute('aria-describedby');
  expect(jumpDescriptionId).toBeTruthy();
  expect(document.getElementById(jumpDescriptionId!)?.textContent).toBe('2 · 00:04.00–00:07.00');
  const open = card.querySelector<HTMLButtonElement>('[data-text-open]')!;
  const openDescriptionId = open.getAttribute('aria-describedby');
  expect(openDescriptionId).toBeTruthy();
  expect(document.getElementById(openDescriptionId!)?.textContent).toBe(
    'gallery.videoReview.textPhraseEdit'
  );
  expect(open.textContent).toBe('Phrase 1');
  act(() => jump.click());
  expect(seek).toHaveBeenCalledWith(4, false);
  expect(host.querySelectorAll('textarea')).toHaveLength(0);
});

it('labels a recorded phrase by its visible intervals and jumps to its first visible frame', () => {
  const materialTime: ReviewTextFragment['materialTime'] = [
    { kind: 'keep', sourceStart: 4, sourceEnd: 5, resultStart: 8.508, resultEnd: 9.508, rate: 1 },
    { kind: 'speed', sourceStart: 5, sourceEnd: 7, resultStart: 11, resultEnd: 12, rate: 2 },
  ];
  act(() => root.render(<Fixture count={2} sourceClock materialTime={materialTime} />));
  list();
  const jumps = host.querySelectorAll<HTMLButtonElement>(
    '[aria-label="gallery.videoReview.speechJump"]'
  );
  const interval = '00:08.51–00:09.51 · 00:11.00–00:12.00';
  expect(jumps[1]!.textContent).toContain(interval);
  expect(jumps[1]!.title).toContain(interval);
  expect(jumps[0]!.disabled).toBe(true);
  act(() => jumps[1]!.click());
  expect(seek).toHaveBeenLastCalledWith(8.508, false);
  act(() => rowOpen('text-1').click());
  const jump = detail()!.querySelector<HTMLButtonElement>(
    '[aria-label="gallery.videoReview.speechJump"]'
  )!;
  expect(jump.getAttribute('aria-description')).toBe(interval);
  act(() => jump.click());
  expect(seek).toHaveBeenLastCalledWith(8.508, false);
});

it('opens exclusive local subtitles without configured voice access and returns focus to scope trigger', () => {
  act(() => root.render(<Fixture count={3} />));
  list();
  act(() => button('subtitlesDownload').click());
  expect(host.querySelector('[data-form]')?.getAttribute('data-ids')).toBe('text-0,text-1,text-2');
  expect(host.querySelector('[data-form]')?.getAttribute('data-whole')).toBe('true');
  expect(host.querySelector('[data-ui="gallery.videoReview.textDocument"]')).not.toBeNull();
  act(() => host.querySelector<HTMLButtonElement>('[data-form] button')!.click());
  expect(document.activeElement).toBe(button('subtitlesDownload'));
  act(() => button('speechBatch').click());
  act(() => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
  act(() => button('subtitlesSelected').click());
  expect(host.querySelector('[data-form]')?.getAttribute('data-ids')).toBe('text-0');
  expect(host.querySelector('[data-form]')?.getAttribute('data-whole')).toBe('false');
  act(() => host.querySelector<HTMLButtonElement>('[data-form] button')!.click());
  expect(document.activeElement).toBe(button('subtitlesSelected'));
});

it('opens all-text rewriting independently of search and filtered batch scope, returning focus to its trigger', () => {
  act(() => root.render(<Fixture count={3} voice={voiceAccess()} />));
  list();
  const search = host.querySelector<HTMLInputElement>('input[type="search"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      search,
      'Phrase 2'
    );
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  act(() => button('textRewriteAll').click());
  expect(host.querySelector('[data-form]')?.getAttribute('data-ids')).toBe('text-0,text-1,text-2');
  expect(host.querySelector('[data-form]')?.getAttribute('data-whole')).toBe('true');
  act(() => host.querySelector<HTMLButtonElement>('[data-form] button')!.click());
  expect(document.activeElement).toBe(button('textRewriteAll'));
  expect(host.querySelector<HTMLInputElement>('input[type="search"]')!.value).toBe('Phrase 2');
  act(() => button('speechBatch').click());
  act(() => button('textFragmentSelectFound').click());
  act(() =>
    host.querySelector<HTMLButtonElement>('[data-text-voice-trigger="rewrite:batch"]')!.click()
  );
  expect(host.querySelector('[data-form]')?.getAttribute('data-ids')).toBe('text-2');
  expect(host.querySelector('[data-form]')?.getAttribute('data-whole')).toBe('false');
  act(() => host.querySelector<HTMLButtonElement>('[data-form] button')!.click());
  act(() => host.querySelector<HTMLButtonElement>('[data-text-open]')!.click());
  act(() =>
    host.querySelector<HTMLButtonElement>('[data-text-voice-trigger="rewrite:text-2"]')!.click()
  );
  expect(host.querySelector('[data-form="rewrite"]')).not.toBeNull();
  act(() => host.querySelector<HTMLButtonElement>('[data-form] button')!.click());
  act(() =>
    host.querySelector<HTMLButtonElement>('[data-text-voice-trigger="fragment:text-2"]')!.click()
  );
  expect(host.querySelector('[data-form="voice"]')).not.toBeNull();
});

it('keeps a selected fragment form exclusive and drops it on selection change or deletion', () => {
  const voice = voiceAccess();
  const render = (selectedId: string) =>
    act(() => root.render(<Fixture count={2} voice={voice} selectedId={selectedId} />));
  list();
  render('text-0');
  act(() =>
    host.querySelector<HTMLButtonElement>('[data-text-voice-trigger="rewrite:selected"]')!.click()
  );
  expect(host.querySelector('[data-form]')?.getAttribute('data-ids')).toBe('text-0');
  render('text-1');
  expect(host.querySelector('[data-form]')).toBeNull();
  act(() => host.querySelector<HTMLButtonElement>('[data-text-voice-trigger="selected"]')!.click());
  expect(host.querySelector('[data-form="voice"]')?.getAttribute('data-ids')).toBe('text-1');
  act(() => host.querySelector<HTMLButtonElement>('[data-form] button')!.click());
  expect(document.activeElement).toBe(host.querySelector('[data-text-voice-trigger="selected"]'));
  render('missing');
  expect(host.querySelector('textarea')).toBeNull();
});

it('edits, hides and removes canonical text without changing timing or mounting an audio controller', () => {
  act(() => root.render(<Fixture count={1} />));
  list();
  act(() => host.querySelector<HTMLButtonElement>('[data-text-open]')!.click());
  const textarea = host.querySelector('textarea')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
      textarea,
      'Updated narration'
    );
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(current.fragments[0]).toMatchObject({
    text: 'Updated narration',
    start: 0,
    end: 3,
    timeDomain: 'result',
    showInVideo: true,
  });
  expect(detail()?.textContent).not.toContain('gallery.videoReview.textFragmentShown');
  const visibility = button('hideFromVideo');
  expect(visibility.closest('.review-text-phrase-toolbar')).not.toBeNull();
  expect(detail()?.textContent).toContain('gallery.videoReview.textFragmentCaptionsOff');
  act(() => {
    visibility.focus();
    visibility.click();
  });
  expect(current.fragments[0]).toMatchObject({
    text: 'Updated narration',
    start: 0,
    end: 3,
    showInVideo: false,
  });
  expect(button('showInVideo')).toBe(visibility);
  expect(document.activeElement).toBe(visibility);
  expect(detail()?.textContent).not.toContain('gallery.videoReview.textFragmentCaptionsOff');
  const row = rowOpen('text-0');
  expect(document.getElementById(row.getAttribute('aria-describedby')!)?.textContent).toContain(
    'gallery.videoReview.textFragmentHidden'
  );
  expect(row.title).toContain('Updated narration');
  expect(row.title).toContain('gallery.videoReview.textFragmentHidden');
  act(() => button('showInVideo').click());
  expect(current.fragments[0]?.showInVideo).toBe(true);
  expect(detail()?.textContent).toContain('gallery.videoReview.textFragmentCaptionsOff');
  expect(row.title).not.toContain('gallery.videoReview.textFragmentHidden');
  act(() => button('textFragmentDelete').click());
  expect(current.fragments).toHaveLength(0);
});

it('opens one details drawer, keeps seeking separate, and restores the opening row', () => {
  act(() => root.render(<Fixture count={3} />));
  list();
  const row = rowOpen('text-1');
  const jump = row
    .closest('article')!
    .querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.speechJump"]')!;
  act(() => jump.click());
  expect(seek).toHaveBeenCalledWith(4, false);
  expect(detail()).toBeNull();
  act(() => row.click());
  expect(detail()?.querySelector('textarea')?.value).toBe('Phrase 1');
  expect(host.querySelectorAll('textarea')).toHaveLength(1);
  expect(row.getAttribute('aria-current')).toBe('true');
  closeDetail();
  expect(detail()).toBeNull();
  expect(row.hasAttribute('aria-current')).toBe(false);
  expect(document.activeElement).toBe(row);
});

it('reopens the same phrase after the inspector releases its drawer', () => {
  act(() => root.render(<Fixture count={3} />));
  list();
  act(() => rowOpen('text-1').click());
  expect(detail()).not.toBeNull();
  act(() => root.render(<Fixture count={3} scope="different inspector" />));
  expect(detail()).toBeNull();
  act(() => rowOpen('text-1').click());
  expect(detail()?.querySelector('textarea')?.value).toBe('Phrase 1');
});

it('selects all matching phrases beyond the first fifty rendered rows and removes text in one action', () => {
  act(() => root.render(<Fixture />));
  list();
  expect(host.querySelectorAll('[data-ui="gallery.videoReview.textPhrase"]')).toHaveLength(50);
  act(() => button('speechBatch').click());
  act(() => button('textFragmentSelectFound').click());
  expect(host.querySelectorAll('input[type="checkbox"]:checked')).toHaveLength(50);
  expect(button('textFragmentDelete').disabled).toBe(false);
  act(() => button('textFragmentDelete').click());
  expect(current.fragments).toHaveLength(0);
  expect(host.querySelector('[data-ui="text-document.batch"]')).toBeNull();
});

it('lets the user clear a fully filtered selection without acting on hidden phrases', () => {
  act(() => root.render(<Fixture count={3} voice={voiceAccess()} />));
  list();
  act(() => button('speechBatch').click());
  act(() => button('textFragmentSelectFound').click());
  act(() => button('textViewDocument').click());
  const search = host.querySelector<HTMLInputElement>('input[type="search"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      search,
      'No match'
    );
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const bar = host.querySelector<HTMLElement>('.review-text-selection-bar')!;
  expect(bar.querySelector('[role="status"]')?.textContent).toContain(
    'gallery.videoReview.textSelectionHiddenCount'
  );
  expect(bar.querySelectorAll('button')).toHaveLength(1);
  act(() => button('speechDeselectAll').click());
  expect(host.querySelector('.review-text-selection-bar')).toBeNull();
  act(() => button('textFragmentResetFilters').click());
  list();
  expect(rows()).toHaveLength(3);
  expect(host.querySelector('input[type="checkbox"]:checked')).toBeNull();
  expect(button('speechGenerateSelected').disabled).toBe(true);
});

it('offers one way to add the first phrase and reveals search after creation', () => {
  act(() => root.render(<Fixture count={0} />));
  expect(host.querySelector('.review-text-chrome')).toBeNull();
  act(() => button('textFragmentAdd').click());
  expect(current.fragments).toHaveLength(1);
  expect(host.querySelector('.review-text-chrome')).not.toBeNull();
  expect(document.activeElement).toBe(host.querySelector('textarea'));
});

it('creates an empty manual fragment without mounting speech API and focuses its editor', () => {
  act(() => root.render(<Fixture count={1} />));
  list();
  act(() => button('textFragmentAdd').click());
  expect(current.fragments).toHaveLength(2);
  const created = current.fragments[1]!;
  expect(created).toMatchObject({ text: '', start: 0, end: 3, alignment: 'manual' });
  expect(document.activeElement).toBe(host.querySelector('textarea'));
});

it('keeps large documents paged when a new fragment opens beyond the rendered page', () => {
  act(() => root.render(<Fixture />));
  list();
  act(() => button('textFragmentAdd').click());
  expect(current.fragments).toHaveLength(121);
  expect(rows()).toHaveLength(50);
  expect(detail()).not.toBeNull();
  expect(host.querySelectorAll('textarea')).toHaveLength(1);
  expect(document.activeElement).toBe(host.querySelector('textarea'));
  expect(HTMLElement.prototype.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
});

it('limits batch deletion to matching selection and resets an empty search without losing other text', () => {
  act(() => root.render(<Fixture />));
  list();
  act(() => button('speechBatch').click());
  act(() => button('textFragmentSelectFound').click());
  const body = host.querySelector<HTMLElement>('.review-text-body')!;
  body.scrollTop = 400;
  act(() => button('textFragmentFilters').click());
  expect(body.scrollTop).toBe(0);
  const search = host.querySelector<HTMLInputElement>('input[type="search"]')!;
  const input = (value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        search,
        value
      );
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
  input('Phrase 119');
  expect(host.querySelectorAll('[data-ui="gallery.videoReview.textPhrase"]')).toHaveLength(1);
  expect(host.querySelector('input[type="checkbox"]')?.getAttribute('aria-label')).toBe(
    'gallery.videoReview.speechSelectPhrase 120'
  );
  act(() => button('textFragmentDelete').click());
  expect(current.fragments).toHaveLength(119);
  expect(current.fragments.some((entry) => entry.id === 'text-119')).toBe(false);
  expect(button('textFragmentDelete').disabled).toBe(true);
  expect(button('textFragmentSelectFound').disabled).toBe(true);
  expect(host.querySelector('.review-text-filters-reset')).toBeNull();
  act(() => button('textFragmentResetFilters').click());
  expect(host.querySelectorAll('[data-ui="gallery.videoReview.textPhrase"]')).toHaveLength(50);
  act(() => button('speechDeselectAll').click());
  expect(host.querySelectorAll('input[type="checkbox"]:checked')).toHaveLength(0);
});

it('keeps a selected text detail distinct from an expandable numbered list row', () => {
  act(() => root.render(<Fixture count={1} selectedId="text-0" />));
  list();
  const article = host.querySelector('[data-ui="gallery.videoReview.textPhrase"]')!;
  expect(article.querySelector(':scope > div:first-child button[aria-expanded]')).toBeNull();
  expect(article.querySelector('textarea')?.rows).toBe(6);
  expect(
    article.querySelector('input[aria-label="gallery.videoReview.textFragmentStart"]')
  ).toBeNull();
  expect(article.querySelector('[aria-label="gallery.videoReview.speechJump"]')).toBeNull();
  const tabs = [...article.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  expect(tabs.map((tab) => tab.getAttribute('aria-label'))).toEqual([
    'videoEditor.effectsLibrary.objectText',
    'videoEditor.effectsLibrary.objectAppearance',
  ]);
});

it('keeps the caption clip binding with the selected text commands and out of Appearance', () => {
  const sequence = sequenceFixture();
  const advancedContent = {
    ...createQuickEditAdvancedState(),
    text: { version: 1, fragments: [phrase(0)] },
  };
  const controls = {
    sequence,
    resource: { session: { getSnapshot: () => ({ document: { advancedContent } }) } },
  } as unknown as Controls;
  act(() =>
    root.render(
      <SequenceControlsContext value={controls}>
        <Fixture count={1} selectedId="text-0" />
      </SequenceControlsContext>
    )
  );
  const content = host.querySelector('[data-section="content"]')!;
  expect(content.textContent).toContain('gallery.videoReview.audioBinding');
  expect(content.querySelector('.review-text-phrase-toolbar')).not.toBeNull();
  expect(
    content.querySelector('input[aria-label="gallery.videoReview.textFragmentStart"]')
  ).toBeNull();
  act(() => host.querySelectorAll<HTMLButtonElement>('[role="tab"]')[1]!.click());
  expect(host.textContent).not.toContain('gallery.videoReview.audioBinding');
});

it('passes the current source-clock fragment cap into the selected voice form without joining the session', () => {
  const voice = voiceAccess();
  act(() => root.render(<Fixture count={2} voice={voice} selectedId="text-1" sourceClock />));
  list();
  act(() => host.querySelector<HTMLButtonElement>('[data-text-voice-trigger="selected"]')!.click());
  expect(host.querySelector('[data-form="voice"]')?.getAttribute('data-maximum')).toBe('596');
  expect(voice.beforeRequest).not.toHaveBeenCalled();
  expect(voice.session.getSnapshot().document.advancedContent.text?.fragments ?? []).toEqual([]);
});

it('keeps voice unavailable for a newly created blank fragment until the user enters text', () => {
  const voice = voiceAccess();
  act(() => root.render(<Fixture count={1} voice={voice} />));
  list();
  act(() => button('textFragmentAdd').click());
  const id = current.fragments[1]!.id;
  act(() => root.render(<Fixture count={1} voice={voice} selectedId={id} />));
  list();
  const start = host.querySelector<HTMLButtonElement>('[data-text-voice-trigger="selected"]')!;
  expect(start.disabled).toBe(true);
  act(() => start.click());
  expect(host.querySelector('[data-form="voice"]')).toBeNull();
  expect(voice.beforeRequest).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(host.querySelector('textarea'));
});

it('defaults to connected text and keeps search and selected phrase after closing the editor', () => {
  act(() => root.render(<Fixture />));
  expect(host.querySelectorAll('[data-text-phrase-id]')).toHaveLength(120);
  expect(host.querySelector('[aria-label="gallery.videoReview.textFragmentMore"]')).toBeNull();
  const last = host.querySelector<HTMLElement>('[data-text-phrase-id="text-119"]')!;
  act(() => last.click());
  expect(seek).toHaveBeenLastCalledWith(476, false);
  const search = host.querySelector<HTMLInputElement>('input[type="search"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      search,
      'Phrase 119'
    );
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  act(() => button('textPhraseEdit').click());
  expect(detail()?.querySelector('textarea')?.value).toBe('Phrase 119');
  expect(document.activeElement).toBe(detail()?.querySelector('textarea'));
  closeDetail();
  expect(document.activeElement).toBe(button('textPhraseEdit'));
  expect(search.value).toBe('Phrase 119');
  expect(last.getAttribute('aria-pressed')).toBe('true');
  list();
  expect(rows()).toHaveLength(1);
  act(() => button('textViewDocument').click());
  expect(host.querySelector<HTMLInputElement>('input[type="search"]')!.value).toBe('Phrase 119');
});

it('remembers the text view across track visits without restoring a phrase selection', async () => {
  const store = createInspectorDisclosureStore({
    get: async () => ({}),
    set: async () => undefined,
  });
  const visit = () =>
    root.render(
      <InspectorDisclosurePreferences scope="gallery:track" store={store}>
        <Fixture count={3} />
      </InspectorDisclosurePreferences>
    );
  await act(async () => visit());
  act(() => host.querySelector<HTMLElement>('[data-text-phrase-id="text-1"]')!.click());
  list();
  act(() => root.render(null));
  await act(async () => visit());
  expect(rows()).toHaveLength(3);
  act(() => button('textViewDocument').click());
  expect(host.querySelector('[data-text-phrase-id][aria-pressed="true"]')).toBeNull();
  act(() => root.render(null));
  await act(async () => visit());
  expect(host.querySelectorAll('[data-text-phrase-id]')).toHaveLength(3);
});

it('keeps Document mounted through real phrase navigation instead of routing to the fragment inspector', () => {
  act(() => root.render(<Fixture count={56} />));
  const documentRoot = host.querySelector('[data-ui="gallery.videoReview.textDocument"]');
  const last = host.querySelector<HTMLElement>('[data-text-phrase-id="text-55"]')!;
  act(() => last.click());
  expect(seek).toHaveBeenLastCalledWith(220, false);
  expect(host.querySelector('[data-ui="gallery.videoReview.textDocument"]')).toBe(documentRoot);
  expect(last.getAttribute('aria-pressed')).toBe('true');
  expect(host.querySelector('[data-ui="text-document.actions"]')).not.toBeNull();
  const first = host.querySelector<HTMLElement>('[data-text-phrase-id="text-0"]')!;
  act(() => first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(seek).toHaveBeenLastCalledWith(0, false);
  expect(host.querySelector('[data-ui="gallery.videoReview.textDocument"]')).toBe(documentRoot);
  expect(first.getAttribute('aria-pressed')).toBe('true');
  expect(host.querySelectorAll('[data-text-phrase-id]')).toHaveLength(56);
});

it('distinguishes track visibility from the current phrase setting', () => {
  const render = (enabled: boolean) =>
    act(() => root.render(<Fixture count={1} captionsEnabled={enabled} />));
  render(false);
  list();
  act(() => rowOpen('text-0').click());
  const hint = 'gallery.videoReview.textFragmentCaptionsOff';
  expect(detail()?.textContent).toContain(hint);
  render(true);
  expect(detail()?.textContent).not.toContain(hint);
  expect(current.fragments[0]?.showInVideo).toBe(true);
});

it('steps through search matches without merging a hidden neighbor', () => {
  const fragments = [{ ...phrase(0), end: 4 }, { ...phrase(1), text: 'Middle' }, phrase(2)];
  act(() => root.render(<Fixture fragments={fragments} />));
  list();
  const search = host.querySelector<HTMLInputElement>('input[type="search"]')!;
  const filter = (value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        search,
        value
      );
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
  filter('Phrase');
  act(() => rowOpen('text-0').click());
  expect(button('textFragmentMerge').disabled).toBe(true);
  expect(detail()?.textContent).toContain('gallery.videoReview.textFragmentMergeFiltered');
  act(() => button('textFragmentMerge').click());
  expect(current.fragments).toEqual(fragments);
  act(() => button('textFragmentNext').click());
  expect(detail()?.querySelector('textarea')?.value).toBe('Phrase 2');
  closeDetail();
  filter('');
  act(() => rowOpen('text-0').click());
  expect(button('textFragmentMerge').disabled).toBe(false);
  act(() => button('textFragmentMerge').click());
  expect(current.fragments.map((entry) => entry.id)).toEqual(['text-0', 'text-2']);
  expect(current.fragments[0]?.text).toContain('Middle');
});

it('steps filtered phrases via prev/next without remounting and keeps non-duplicate headers', () => {
  act(() => root.render(<Fixture count={4} voice={voiceAccess()} />));
  list();
  const search = host.querySelector<HTMLInputElement>('input[type="search"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      search,
      'Phrase'
    );
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  act(() => rowOpen('text-1').click());
  const drawer = detail()!;
  expect(drawer.querySelector('h2')?.textContent).toContain('gallery.videoReview.subtitlesTitle');
  expect(drawer.querySelector('h2')?.textContent).toContain('gallery.videoReview.textFragment 2');

  expect(button('textFragmentNext')?.title).toBe('gallery.videoReview.textFragmentNext');
  act(() => button('textFragmentNext').click());
  expect(detail()).toBe(drawer);
  expect(drawer.querySelector('textarea')?.value).toBe('Phrase 2');
  expect(drawer.querySelector('h2')?.textContent).toContain('gallery.videoReview.textFragment 3');

  expect(button('textFragmentPrevious')?.title).toBe('gallery.videoReview.textFragmentPrevious');
  act(() => button('textFragmentPrevious').click());
  expect(detail()).toBe(drawer);
  expect(drawer.querySelector('textarea')?.value).toBe('Phrase 1');

  closeDetail();
  expect(detail()).toBeNull();
  expect(document.activeElement).toBe(rowOpen('text-1'));

  act(() => button('subtitlesDownload').click());
  const opHeader = host.querySelector(
    '[data-ui="gallery.videoReview.textOperationDrawer"] h2'
  )?.textContent;
  expect(opHeader).toContain('gallery.videoReview.subtitlesTitle');
  expect(opHeader).toContain('gallery.videoReview.subtitlesFileTitle');
});

it('returns focus to the document phrase after Enter/Escape and to operation triggers after Back', () => {
  act(() => root.render(<Fixture count={3} voice={voiceAccess()} />));
  const targetPhrase = host.querySelector<HTMLElement>('[data-text-phrase-id="text-1"]')!;
  act(() => {
    targetPhrase.focus();
    targetPhrase.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(detail()?.querySelector('textarea')?.value).toBe('Phrase 1');
  const voiceTrigger = detail()!.querySelector<HTMLButtonElement>(
    '[data-text-voice-trigger="fragment:text-1"]'
  )!;
  act(() => voiceTrigger.click());
  expect(host.querySelector('[data-form="voice"]')).not.toBeNull();
  act(() => host.querySelector<HTMLButtonElement>('[data-form] button')!.click());
  expect(host.querySelector('[data-form="voice"]')).toBeNull();
  expect(document.activeElement).toBe(
    detail()!.querySelector('[data-text-voice-trigger="fragment:text-1"]')
  );

  const rewriteTrigger = detail()!.querySelector<HTMLButtonElement>(
    '[data-text-voice-trigger="rewrite:text-1"]'
  )!;
  act(() => rewriteTrigger.click());
  expect(host.querySelector('[data-form="rewrite"]')).not.toBeNull();
  act(() => host.querySelector<HTMLButtonElement>('[data-form] button')!.click());
  expect(host.querySelector('[data-form="rewrite"]')).toBeNull();
  expect(document.activeElement).toBe(
    detail()!.querySelector('[data-text-voice-trigger="rewrite:text-1"]')
  );

  const textarea = detail()!.querySelector('textarea')!;
  act(() => {
    textarea.focus();
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(detail()).toBeNull();
  expect(document.activeElement).toBe(targetPhrase);
});

it('switches drawer and split pane across 523/524/525 without remounting or resetting an operation', () => {
  const observers = new Set<{ cb: ResizeObserverCallback; targets: Set<Element> }>();
  let currentWidth = 523;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      private readonly entry: { cb: ResizeObserverCallback; targets: Set<Element> };
      constructor(cb: ResizeObserverCallback) {
        this.entry = { cb, targets: new Set() };
        observers.add(this.entry);
      }
      observe(target: Element) {
        this.entry.targets.add(target);
      }
      unobserve(target: Element) {
        this.entry.targets.delete(target);
      }
      disconnect() {
        this.entry.targets.clear();
        observers.delete(this.entry);
      }
    }
  );
  const originalRect = HTMLElement.prototype.getBoundingClientRect;
  const rectSpy = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: HTMLElement) {
      if (this.dataset?.['ui'] === 'gallery.videoReview.textDocument') {
        return {
          width: currentWidth,
          height: 500,
          top: 0,
          left: 0,
          right: currentWidth,
          bottom: 500,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        } as DOMRect;
      }
      return originalRect.call(this);
    });

  const resizeTo = (width: number) => {
    currentWidth = width;
    act(() => {
      for (const entry of observers) {
        for (const target of entry.targets) {
          if (
            target instanceof HTMLElement &&
            target.dataset['ui'] === 'gallery.videoReview.textDocument'
          ) {
            entry.cb([], {} as ResizeObserver);
          }
        }
      }
    });
  };

  try {
    act(() => root.render(<Fixture count={3} voice={voiceAccess()} />));
    list();
    act(() => rowOpen('text-1').click());
    expect(detail()).not.toBeNull();
    expect(host.querySelector('[data-ui="gallery.videoReview.textSplitDetail"]')).toBeNull();
    expect(host.querySelectorAll('textarea')).toHaveLength(1);

    const textarea = host.querySelector('textarea')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
        textarea,
        'Edited across resize'
      );
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });

    resizeTo(524);
    expect(detail()).toBeNull();
    expect(host.querySelector('[data-ui="gallery.videoReview.textSplitDetail"]')).not.toBeNull();
    expect(host.querySelectorAll('textarea')).toHaveLength(1);
    expect(host.querySelector('textarea')?.value).toBe('Edited across resize');

    resizeTo(525);
    expect(host.querySelectorAll('textarea')).toHaveLength(1);
    expect(host.querySelector('textarea')?.value).toBe('Edited across resize');

    act(() =>
      host.querySelector<HTMLButtonElement>('[data-text-voice-trigger="fragment:text-1"]')!.click()
    );
    const opForm = host.querySelector('[data-form="voice"]');
    expect(opForm).not.toBeNull();

    resizeTo(523);
    expect(host.querySelector('[data-form="voice"]')).toBe(opForm);
    resizeTo(525);
    expect(host.querySelector('[data-form="voice"]')).toBe(opForm);

    act(() => host.querySelector<HTMLButtonElement>('[data-form] button')!.click());
    expect(host.querySelector('[data-form="voice"]')).toBeNull();
    expect(document.activeElement).toBe(
      host.querySelector('[data-text-voice-trigger="fragment:text-1"]')
    );

    closeDetail();
    expect(host.querySelector('textarea')).toBeNull();
    expect(document.activeElement).toBe(rowOpen('text-1'));
  } finally {
    rectSpy.mockRestore();
  }
});

function mockPanelWidth(initialWidth: number) {
  const observers = new Set<{ cb: ResizeObserverCallback; targets: Set<Element> }>();
  let currentWidth = initialWidth;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      private readonly entry: { cb: ResizeObserverCallback; targets: Set<Element> };
      constructor(cb: ResizeObserverCallback) {
        this.entry = { cb, targets: new Set() };
        observers.add(this.entry);
      }
      observe(target: Element) {
        this.entry.targets.add(target);
      }
      unobserve(target: Element) {
        this.entry.targets.delete(target);
      }
      disconnect() {
        this.entry.targets.clear();
        observers.delete(this.entry);
      }
    }
  );
  const originalRect = HTMLElement.prototype.getBoundingClientRect;
  const rectSpy = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: HTMLElement) {
      if (this.dataset?.['ui'] === 'gallery.videoReview.textDocument') {
        return {
          width: currentWidth,
          height: 500,
          top: 0,
          left: 0,
          right: currentWidth,
          bottom: 500,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        } as DOMRect;
      }
      return originalRect.call(this);
    });
  return {
    resizeTo(width: number) {
      currentWidth = width;
      act(() => {
        for (const entry of observers) {
          for (const target of entry.targets) {
            if (
              target instanceof HTMLElement &&
              target.dataset['ui'] === 'gallery.videoReview.textDocument'
            ) {
              entry.cb([], {} as ResizeObserver);
            }
          }
        }
      });
    },
    restore() {
      rectSpy.mockRestore();
    },
  };
}

function placeTestCaret(textarea: HTMLTextAreaElement, position: number) {
  act(() => {
    textarea.focus();
    textarea.setSelectionRange(position, position);
    textarea.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight', bubbles: true }));
  });
}

it.each([523, 524])('keeps focus while stepping and returns to the new row at %i px', (size) => {
  const width = mockPanelWidth(size);
  try {
    act(() => root.render(<Fixture count={3} />));
    list();
    act(() => rowOpen('text-0').click());
    const field = host.querySelector('textarea')!;
    placeTestCaret(field, 3);
    act(() => button('textFragmentNext').click());
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe('Phrase 1');
    expect(field.selectionStart).toBe(0);
    expect(field.selectionEnd).toBe(0);
    closeDetail();
    expect(document.activeElement).toBe(rowOpen('text-1'));
  } finally {
    width.restore();
  }
});

it('returns from a split editor to the current phrase after switching from Enter to click', () => {
  const width = mockPanelWidth(524);
  try {
    act(() => root.render(<Fixture count={3} />));
    const first = host.querySelector<HTMLElement>('[data-text-phrase-id="text-0"]')!;
    const second = host.querySelector<HTMLElement>('[data-text-phrase-id="text-1"]')!;
    act(() => first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(document.activeElement).toBe(host.querySelector('textarea'));
    closeDetail();
    expect(document.activeElement).toBe(first);
    act(() => second.click());
    expect(host.querySelector('textarea')?.value).toBe('Phrase 1');
    closeDetail();
    expect(document.activeElement).toBe(second);
  } finally {
    width.restore();
  }
});

it('keeps wide layout and opened fragment without opening a portal when track tab is hidden', () => {
  const width = mockPanelWidth(524);
  const trackView = createReviewInspectorTrackView();
  try {
    act(() => root.render(<Fixture count={3} sourceTime={5} trackView={trackView} />));
    list();
    act(() => rowOpen('text-1').click());
    const textarea = host.querySelector('textarea')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
        textarea,
        'Edited before captions'
      );
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    placeTestCaret(textarea, 6);
    expect(button('textFragmentSplit').disabled).toBe(false);

    width.resizeTo(0);
    expect(detail()).toBeNull();
    expect(
      host
        .querySelector('[data-ui="gallery.videoReview.textDocument"]')
        ?.getAttribute('data-layout')
    ).toBe('split');

    act(() => trackView.choose('text', 'captions'));
    width.resizeTo(0);

    expect(detail()).toBeNull();
    const captionControl = host.querySelector<HTMLButtonElement>('[data-test-captions]')!;
    expect(captionControl).not.toBeNull();
    expect(captionControl.closest('[inert]')).toBeNull();
    expect(
      host
        .querySelector('[data-ui="gallery.videoReview.textDocument"]')
        ?.getAttribute('data-layout')
    ).toBe('split');

    width.resizeTo(524);
    act(() => trackView.choose('text', 'list'));
    expect(detail()).toBeNull();
    expect(host.querySelector('[data-ui="gallery.videoReview.textSplitDetail"]')).not.toBeNull();
    const restored = host.querySelector('textarea')!;
    expect(restored.value).toBe('Edited before captions');
    expect(restored.selectionStart).toBe(6);
    expect(button('textFragmentSplit').disabled).toBe(false);
  } finally {
    width.restore();
  }
});

it('retains Split caret position across 523/524/525 for the same fragment without transferring to another', () => {
  const width = mockPanelWidth(523);
  try {
    act(() => root.render(<Fixture count={3} sourceTime={5} />));
    list();
    act(() => rowOpen('text-1').click());
    const narrowTextarea = detail()!.querySelector('textarea')!;
    placeTestCaret(narrowTextarea, 6);
    expect(button('textFragmentSplit').disabled).toBe(false);

    width.resizeTo(524);
    expect(detail()).toBeNull();
    const wideTextarea = host.querySelector<HTMLTextAreaElement>(
      '[data-ui="gallery.videoReview.textSplitDetail"] textarea'
    )!;
    expect(wideTextarea.selectionStart).toBe(6);
    expect(wideTextarea.selectionEnd).toBe(6);
    expect(button('textFragmentSplit').disabled).toBe(false);
    expect(button('textFragmentNext')?.title).toBe('gallery.videoReview.textFragmentNext');
    expect(button('textFragmentPrevious')?.title).toBe('gallery.videoReview.textFragmentPrevious');

    width.resizeTo(525);
    expect(host.querySelector('textarea')?.selectionStart).toBe(6);
    expect(button('textFragmentSplit').disabled).toBe(false);

    width.resizeTo(523);
    const returnedTextarea = detail()!.querySelector('textarea')!;
    expect(returnedTextarea.selectionStart).toBe(6);
    expect(returnedTextarea.selectionEnd).toBe(6);
    expect(button('textFragmentSplit').disabled).toBe(false);

    act(() => button('textFragmentNext').click());
    expect(detail()?.querySelector('textarea')?.value).toBe('Phrase 2');
    expect(button('textFragmentSplit').disabled).toBe(true);
  } finally {
    width.restore();
  }
});

it('returns focus to the exact right-column batch button when matching left batch controls exist', () => {
  const width = mockPanelWidth(524);
  try {
    act(() => root.render(<Fixture count={3} voice={voiceAccess()} />));
    list();
    act(() => button('speechBatch').click());
    const checks = host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    act(() => checks[0]!.click());
    act(() => checks[1]!.click());

    const rightPane = () =>
      host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.textSplitDetail"]')!;
    expect(host.querySelector('[data-ui="text-document.batch"]')).not.toBeNull();
    expect(rightPane()).not.toBeNull();

    for (const [key, formKind] of [
      ['split:voice', 'voice'],
      ['split:rewrite', 'rewrite'],
      ['split:subtitles', 'subtitles'],
    ] as const) {
      const trigger = rightPane().querySelector<HTMLButtonElement>(
        `[data-text-voice-trigger="${key}"]`
      )!;
      expect(trigger).not.toBeNull();
      act(() => trigger.click());
      expect(host.querySelector(`[data-form="${formKind}"]`)).not.toBeNull();
      act(() => host.querySelector<HTMLButtonElement>('[data-form] button')!.click());
      expect(host.querySelector(`[data-form="${formKind}"]`)).toBeNull();
      expect(document.activeElement).toBe(
        rightPane().querySelector(`[data-text-voice-trigger="${key}"]`)
      );
    }
  } finally {
    width.restore();
  }
});
