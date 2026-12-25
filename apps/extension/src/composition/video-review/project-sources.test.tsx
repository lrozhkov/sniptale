// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import type { ReviewSequence } from '../../features/video/review/montage/model';
import { ReviewOriginalChoices, ReviewProjectSources } from './project-sources';
import { ReviewHostContext } from './review-host';
import { ReviewPresentationContext } from './review-resources';
import { resolveGroup } from './sequence-group';

const local = vi.hoisted(() => vi.fn());
vi.mock('../persistence/media-library', () => ({ getMediaLibraryEntry: local }));
vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (
    await import('../../platform/i18n/catalog-fixture.test-support')
  ).createCatalogFixtureTranslator('en'),
}));

function fixture(remote: boolean) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const sequence = sequenceFixture();
  const second = { ...sequence.sources[0]!, id: 'B', assetId: 'asset-B', mediaId: 'media-B' };
  const track = sequence.tracks[0]!;
  const clip = track.clips[0]!;
  const montage: ReviewSequence = {
    ...sequence,
    sources: [...sequence.sources, second],
    tracks: [
      {
        ...track,
        clips: [
          { ...clip, sourceEnd: 3 },
          { ...clip, id: 'a3', occurrenceId: 'again', start: 4, sourceEnd: 2 },
          {
            ...clip,
            id: 'cut',
            occurrenceId: 'skip',
            start: 6,
            sourceEnd: 1,
            cut: { id: 'gone', mode: 'background' },
          },
        ],
      },
      { ...track, id: 'alternate', clips: [{ ...clip, id: 'a2', start: 5, sourceStart: 3 }] },
    ],
    sounds: [
      {
        id: 'detached',
        lane: 'voiceover',
        sourceId: 'B',
        start: 2,
        sourceStart: 0,
        sourceEnd: 4,
        rate: 1,
        holds: [],
        offset: 0,
        audio: track.audio,
        gains: [],
      },
    ],
  };
  const select = vi.fn();
  const openResult = vi.fn().mockResolvedValue(undefined);
  const list = vi.fn().mockResolvedValue([
    [
      { id: 'media-A', filename: 'display.webm' },
      { id: 'media-B', filename: 'narration.webm' },
    ],
    [],
  ]);
  const connection = { list, thumbnail: vi.fn() };
  const render = (needle = '', grouped = false) =>
    act(async () =>
      root.render(
        <ReviewHostContext value={{ openResult }}>
          <ReviewPresentationContext value={remote ? connection : null}>
            <ul>
              <ReviewProjectSources
                sequence={montage}
                controls={{
                  select,
                  track,
                  clip: track.clips[0],
                  blocked: false,
                  focus: {
                    group: grouped
                      ? resolveGroup(montage, { anchor: 'a1', ids: ['a1', 'a2'] })
                      : undefined,
                  },
                }}
                needle={needle}
                locale="en"
                showEmpty
              />
            </ul>
          </ReviewPresentationContext>
        </ReviewHostContext>
      )
    );
  return { host, render, select, openResult, list, dispose: () => act(() => root.unmount()) };
}

afterEach(() => {
  local.mockReset();
  vi.unstubAllGlobals();
});

it('groups split parts across tracks, separates repeated insertions and selects without seeking', async () => {
  const view = fixture(true);
  try {
    await view.render();
    expect(view.list).toHaveBeenCalledExactlyOnceWith(true);
    expect(local).not.toHaveBeenCalled();
    const materials = view.host.querySelectorAll('[data-ui="gallery.videoReview.projectSource"]');
    expect(materials).toHaveLength(2);
    expect(materials[0]?.textContent).toContain('display.webm');
    const groups = materials[0]!.querySelectorAll('[data-ui="gallery.videoReview.sourceGroup"]');
    expect(groups).toHaveLength(2);
    expect(groups[0]?.textContent).toContain('Insertion 1');
    expect(groups[1]?.textContent).toContain('Insertion 2');
    const parts = groups[0]!.querySelectorAll('button');
    expect(parts).toHaveLength(2);
    expect(parts[0]?.getAttribute('aria-pressed')).toBe('true');
    expect(parts[1]?.textContent).toContain('Video 2 · 5.0 – 14.0');
    await act(async () => parts[1]!.click());
    expect(view.select).toHaveBeenCalledExactlyOnceWith({ trackId: 'alternate', clipId: 'a2' });
    expect(materials[1]?.textContent).toContain('narration.webm');
    expect(materials[1]?.textContent).toContain('2.0 – 6.0');
    view.openResult.mockRejectedValueOnce(Error('failed'));
    const show = materials[1]!.querySelector('button')!;
    await act(async () => show.click());
    expect(view.openResult).toHaveBeenCalledExactlyOnceWith('media-B');
    expect(view.host.querySelector('[role=alert]')).not.toBeNull();
    await act(async () => show.click());
    expect(view.host.querySelector('[role=alert]')).toBeNull();
    await view.render('video 2');
    expect(view.host.querySelectorAll('.review-track-items-open')).toHaveLength(1);
    expect(view.host.textContent).not.toContain('narration.webm');
    await view.render('no match');
    expect(view.host.querySelector('[role=status]')).not.toBeNull();
    expect(view.list).toHaveBeenCalledTimes(1);
  } finally {
    view.dispose();
  }
});

it('retains the fragment list on a failed label lookup without exposing local identifiers', async () => {
  const view = fixture(false);
  try {
    local.mockRejectedValueOnce(Error('private')).mockResolvedValue({ filename: 'audio.webm' });
    await view.render();
    expect(local).toHaveBeenCalledTimes(2);
    expect(view.host.textContent).not.toMatch(/media-A|private|asset-B/);
    expect(view.host.textContent).toContain('audio.webm');
    expect(view.host.querySelectorAll('.review-track-items-open')).toHaveLength(3);
  } finally {
    view.dispose();
  }
});

it('marks only grouped fragments across tracks, including during filtering', async () => {
  const view = fixture(true);
  try {
    await view.render('', true);
    const active = () => [
      ...view.host.querySelectorAll('.review-track-items-open[aria-pressed=true]'),
    ];
    expect(active()).toHaveLength(2);
    expect(active()[1]?.textContent).toContain('Video 2');
    await view.render('video 2', true);
    expect(active()).toHaveLength(1);
    await act(async () => (active()[0] as HTMLButtonElement).click());
    expect(view.select).toHaveBeenCalledExactlyOnceWith({ trackId: 'alternate', clipId: 'a2' });
  } finally {
    view.dispose();
  }
});

it('filters named lanes by identity and keeps original selection independent of the lane name', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  local.mockResolvedValue({ filename: 'original.webm' });
  const host = document.createElement('div');
  const root = createRoot(host);
  const project = sequenceFixture();
  const source = project.sources[0]!;
  const track = project.tracks[0]!;
  const sequence = {
    ...project,
    tracks: [
      { ...track, name: 'Camera' },
      { ...track, id: 'empty', name: 'Camera', clips: [] },
    ],
    sources: [source, { ...source, id: 'B', mediaId: 'media-B', assetId: 'asset-B' }],
  };
  const open = vi.fn();
  const select = vi.fn((_target: unknown, _time?: number, after?: () => void) => after?.());
  const render = (trackId: string) =>
    act(async () =>
      root.render(
        <ReviewProjectSources
          sequence={sequence}
          controls={{ track, clip: undefined, blocked: false, select }}
          trackId={trackId}
          needle="camera"
          locale="en"
          showEmpty
          onOpen={open}
        />
      )
    );
  try {
    await render('empty');
    expect(host.querySelector('[role="status"]')).toBeTruthy();
    await render(track.id);
    const row = host.querySelector('button')!;
    expect(row.getAttribute('aria-label')).toContain('Camera');
    expect(row.textContent).not.toContain('Camera');
    await act(async () => row.click());
    expect(open).toHaveBeenCalledWith(row, { keyboard: true });
    const onSelect = vi.fn();
    const originals = (count: number) =>
      act(async () =>
        root.render(
          <ReviewOriginalChoices
            sources={sequence.sources.slice(0, count)}
            selected={source.id}
            onSelect={onSelect}
          />
        )
      );
    await originals(2);
    expect(host.textContent).not.toContain('Camera');
    expect(host.querySelector('[aria-pressed="true"]')?.textContent).toContain('original.webm');
    await act(async () => host.querySelectorAll('button')[1]!.click());
    expect(onSelect).toHaveBeenCalledWith('B');
    await originals(1);
    expect(host.querySelector('button')).toBeNull();
    expect(host.textContent).toContain('original.webm');
    await originals(0);
    expect(host.querySelector('[role="alert"]')).toBeTruthy();
  } finally {
    await act(async () => root.unmount());
  }
});
