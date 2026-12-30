// @vitest-environment jsdom
import { act } from 'react';
import { expect, it, vi } from 'vitest';
import { REVIEW_TIMELINE_DRAG_HOLD_MS } from './timeline-drag';
vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));

// These integration fixtures contain synthetic bytes, not a decodable media stream.
vi.mock('./use-zoom-preview-source', async (original) => ({
  ...(await original<typeof import('./use-zoom-preview-source')>()),
  useZoomPreviewSource: () => null,
}));

const integration = vi.hoisted(() => ({
  load: vi.fn(),
  index: vi.fn(),
  draft: vi.fn(),
  commit: vi.fn(),
  history: vi.fn(),
  read: vi.fn(),
  advanced: vi.fn(),
  snapshot: vi.fn(),
  download: vi.fn(),
  export: vi.fn(),
}));
vi.mock('../../workflows/video-review/export-lifecycle', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../workflows/video-review/export-lifecycle')>()),
  exportReviewedVideo: integration.export,
}));
vi.mock('../../workflows/video-review/media-index', () => ({
  inspectReviewMedia: integration.index,
  supportedReviewVideoCodecs: vi.fn(async (format: string) =>
    format === 'mp4' ? ['avc'] : ['vp9', 'vp8']
  ),
}));
vi.mock('../../workflows/video-review/source', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../workflows/video-review/source')>()),
  loadVideoReviewSource: integration.load,
  loadVideoReviewSequenceOpening: integration.load,
}));
vi.mock('../persistence/review-workspaces/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../persistence/review-workspaces/store')>()),
  saveVideoWorkspaceDraft: integration.draft,
  saveVideoWorkspaceAdvanced: integration.advanced,
  saveVideoWorkspaceSnapshot: integration.snapshot,
  commitVideoWorkspace: integration.commit,
  commitVideoWorkspaceWithProjection: async (
    args: Parameters<
      typeof import('../persistence/review-workspaces/store').commitVideoWorkspaceWithProjection
    >[0]
  ) => committedEditorFixtureProjection(await integration.commit(args)),
  moveVideoWorkspaceHistory: integration.history,
  readVideoWorkspace: integration.read,
}));
vi.mock('../../workflows/video-review/audio-import', () => ({
  importReviewAudio: vi.fn(
    async (args: {
      attach(assetId: string, duration: number): Promise<void>;
      assertCurrentTarget(): void;
      signal: AbortSignal;
    }) => {
      args.signal.throwIfAborted();
      args.assertCurrentTarget();
      await args.attach('project-asset:drop', 2);
    }
  ),
  importedAudioClip: (
    assetId: string,
    duration: number,
    atTime: number,
    timelineDuration: number
  ) => ({
    id: `audio-${assetId}`,
    assetId,
    timelineStart: Math.max(0, Math.min(atTime, Math.max(0, timelineDuration - 0.2))),
    sourceOffset: 0,
    duration,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
  }),
}));
vi.mock('../../platform/media-utils/blob-download', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/media-utils/blob-download')>()),
  downloadGalleryBlob: integration.download,
}));
import { VideoReview } from './index';
import {
  createEditorFixture,
  committedEditorFixtureProjection,
} from './editor-fixture.test-support';

it('saves a new note before editing an existing one and preserves the chosen edit', async () => {
  const fixture = createEditorFixture(integration);
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('addComment');
    await fixture.fill('Existing note');
    await fixture.click('save');
    await fixture.click('addComment');
    await fixture.fill('New note');
    await fixture.click('editComment');
    expect(fixture.snapshot.workspace.history).toHaveLength(2);
    expect(fixture.host.querySelector('textarea')?.value).toBe('Existing note');
    await fixture.fill('Changed existing');
    await fixture.click('save');
    expect(fixture.snapshot.workspace.history).toHaveLength(3);
    expect(fixture.host.textContent).toContain('New note');
    expect(fixture.host.textContent).toContain('Changed existing');
  } finally {
    await fixture.cleanup();
  }
});

it('retains a new note when native ended arrives after the previous End command', async () => {
  const fixture = createEditorFixture(integration);
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('addComment');
    await fixture.fill('Before End');
    await act(async () => {
      const plane = fixture.host.querySelector<HTMLElement>(
        '[data-ui="gallery.videoReview.timePlane"]'
      )!;
      plane.focus();
      plane.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', code: 'End', bubbles: true }));
    });
    expect(fixture.host.querySelector('textarea')).toBeNull();
    await fixture.click('addComment');
    const field = fixture.host.querySelector('textarea');
    expect(field).not.toBeNull();
    await act(async () => {
      const video = fixture.host.querySelector('video');
      expect(video).not.toBeNull();
      video!.dispatchEvent(new Event('ended', { bubbles: true }));
    });
    expect(fixture.host.querySelector('textarea')).toBe(field);
    expect(field?.disabled).toBe(false);
    await fixture.fill('After End');
    await fixture.click('save');
    expect(
      fixture.snapshot.workspace.history.filter(
        (operation) => operation.target === 'annotation' && operation.after?.text === 'After End'
      )
    ).toHaveLength(1);
  } finally {
    await fixture.cleanup();
  }
});

it('keeps the note field focused while drawing its region', async () => {
  const fixture = createEditorFixture(integration);
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('addComment');
    await fixture.fill('Region note');
    const field = fixture.host.querySelector('textarea');
    const stage = fixture.host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.stage"]')!;
    Object.assign(stage, {
      getBoundingClientRect: () => new DOMRect(0, 0, 640, 360),
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
    for (const [type, x, y] of [
      ['pointerdown', 160, 90],
      ['pointermove', 480, 270],
      ['pointerup', 480, 270],
    ] as const) {
      const event = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: x,
        clientY: y,
      });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      await act(async () => {
        stage.dispatchEvent(event);
        // Native mouse focus moves to the enclosing dialog unless pointerdown prevents it.
        if (type === 'pointerdown' && !event.defaultPrevented)
          fixture.host.querySelector('dialog')!.focus();
      });
    }
    expect(fixture.host.querySelector('textarea')).toBe(field);
    expect(document.activeElement).toBe(field);
    expect(fixture.host.querySelector('[data-region-corner="se"]')).not.toBeNull();
    await fixture.click('save');
    expect(fixture.snapshot.workspace.history.at(-1)).toMatchObject({
      target: 'annotation',
      after: { text: 'Region note', region: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 } },
    });
  } finally {
    await fixture.cleanup();
  }
});

it('restores a deleted note with keyboard Undo after its focused action disappears', async () => {
  const fixture = createEditorFixture(integration);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('addComment');
    await fixture.fill('Restore this note');
    await fixture.click('save');
    await act(async () => {
      fixture.host.querySelector<HTMLButtonElement>('.review-inspector-list > li button')!.click();
    });
    const remove = fixture.host.querySelector<HTMLButtonElement>('[data-note-delete]')!;
    expect(remove).not.toBeNull();
    const commit = fixture.liveSession.commit;
    vi.spyOn(fixture.liveSession, 'commit').mockImplementationOnce(async (...args) => {
      await gate;
      return commit(...args);
    });
    await act(async () => {
      remove.focus();
      remove.click();
    });
    expect(remove.disabled).toBe(true);
    // Native disabling removes focus before the accepted delete commits.
    if (document.activeElement === remove) {
      document.body.tabIndex = -1;
      document.body.focus();
      document.body.removeAttribute('tabindex');
    }
    await act(async () => release());
    expect(fixture.snapshot.workspace.history.at(-1)).toMatchObject({
      target: 'annotation',
      after: null,
    });
    expect(fixture.host.querySelector('.review-inspector-list')?.textContent).not.toContain(
      'Restore this note'
    );
    await act(async () => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'z',
          code: 'KeyZ',
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        })
      );
    });
    expect(fixture.snapshot.workspace.cursor).toBe(1);
    expect(fixture.host.querySelector('.review-inspector-list')?.textContent).toContain(
      'Restore this note'
    );
  } finally {
    release();
    await fixture.cleanup();
  }
});

it('retains failed new-note text and blocks Back until retry succeeds', async () => {
  const fixture = createEditorFixture(integration);
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('addComment');
    await fixture.fill('Keep on failure');
    const save = integration.snapshot.getMockImplementation()!;
    integration.snapshot.mockRejectedValue(new Error('Quota'));
    await fixture.click('common.actions.close');
    expect(fixture.back).not.toHaveBeenCalled();
    expect(fixture.host.querySelector('textarea')?.value).toBe('Keep on failure');
    expect(fixture.host.textContent).toContain('gallery.videoReview.saveFailed');
    integration.snapshot.mockImplementation(save);
    await fixture.click('common.actions.close');
    expect(fixture.back).toHaveBeenCalledOnce();
    expect(fixture.persistedSnapshot.workspace.history).toHaveLength(1);
  } finally {
    await fixture.cleanup();
  }
});

it('saves before Home, a tool shortcut and history while existing edits stay explicit', async () => {
  const fixture = createEditorFixture(integration);
  const key = async (key: string, code = key, ctrlKey = false) =>
    act(async () => {
      const plane = fixture.host.querySelector<HTMLElement>(
        '[data-ui="gallery.videoReview.timePlane"]'
      )!;
      plane.focus();
      plane.dispatchEvent(new KeyboardEvent('keydown', { key, code, ctrlKey, bubbles: true }));
    });
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('addComment');
    await fixture.fill('Before Home');
    await key('Home');
    expect(fixture.host.querySelector('textarea')).toBeNull();
    expect(fixture.snapshot.workspace.history).toHaveLength(1);
    await fixture.click('addComment');
    await fixture.fill('Before pointer');
    await key('v', 'KeyV');
    expect(fixture.snapshot.workspace.history).toHaveLength(2);
    await fixture.click('addComment');
    await fixture.fill('Before undo');
    await key('z', 'KeyZ', true);
    expect(fixture.snapshot.workspace.history).toHaveLength(3);
    expect(fixture.snapshot.workspace.cursor).toBe(2);
    await fixture.click('editComment');
    await fixture.fill('Explicit edit');
    await key('v', 'KeyV');
    expect(fixture.host.querySelector('textarea')?.value).toBe('Explicit edit');
    expect(fixture.snapshot.workspace.cursor).toBe(2);
    await fixture.click('discard');
  } finally {
    await fixture.cleanup();
  }
});

it('keeps Scene and Export after the accompanying draft context reset', async () => {
  const fixture = createEditorFixture(integration);
  const section = (name: string) => fixture.click(name);
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    await fixture.click('addComment');
    await fixture.fill('Before Scene');
    await section('scene');
    expect(fixture.host.querySelector('textarea')).toBeNull();
    expect(
      fixture.snapshot.workspace.history.filter((operation) => operation.target === 'annotation')
    ).toHaveLength(1);
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.inspector"]')?.textContent
    ).toContain('gallery.videoReview.canvas');
    await fixture.click('addComment');
    await fixture.fill('Before Export');
    await fixture.click('exportSection');
    expect(
      fixture.snapshot.workspace.history.filter((operation) => operation.target === 'annotation')
    ).toHaveLength(2);
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.exportSection"]')
    ).not.toBeNull();
    await fixture.click('addComment');
    const field = fixture.host.querySelector('textarea');
    expect(field).not.toBeNull();
    expect(document.activeElement).toBe(field);
    await fixture.fill('After Export');
    await act(async () => {
      const plane = fixture.host.querySelector<HTMLElement>(
        '[data-ui="gallery.videoReview.timePlane"]'
      )!;
      plane.focus();
      plane.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', code: 'End', bubbles: true }));
    });
    expect(fixture.host.querySelector('textarea')).toBeNull();
    expect(
      fixture.snapshot.workspace.history.findLast((operation) => operation.target === 'annotation')
    ).toMatchObject({ target: 'annotation', after: { text: 'After Export' } });
  } finally {
    await fixture.cleanup();
  }
});

it('retains a failed new note on Project/Scene open and enters Scene after retry', async () => {
  const fixture = createEditorFixture(integration);
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    await fixture.click('addComment');
    await fixture.fill('Before Project failure');
    vi.spyOn(fixture.liveSession, 'commit').mockRejectedValueOnce(new Error('Quota'));
    await act(async () =>
      fixture.host
        .querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.previewSettings"]')!
        .click()
    );
    expect(fixture.host.querySelector('textarea')?.value).toBe('Before Project failure');
    expect(fixture.host.textContent).toContain('gallery.videoReview.saveFailed');
    expect(
      fixture.snapshot.workspace.history.filter((operation) => operation.target === 'annotation')
    ).toHaveLength(0);
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.previewInspector"]')
    ).toBeNull();

    // Retry succeeds, commits the note, and preserves Project/Scene across the draft context reset.
    await fixture.click('scene');
    expect(fixture.host.querySelector('textarea')).toBeNull();
    expect(
      fixture.snapshot.workspace.history.filter((operation) => operation.target === 'annotation')
    ).toHaveLength(1);
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.inspector"]')?.textContent
    ).toContain('gallery.videoReview.canvas');

    // Switching to Export and back to Comments continues to work normally.
    await fixture.click('exportSection');
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.exportSection"]')
    ).not.toBeNull();
    await fixture.click('comments');
    expect(fixture.host.textContent).toContain('Before Project failure');
  } finally {
    await fixture.cleanup();
  }
});

it.each(['success', 'cancel', 'failure'] as const)(
  'keeps Export available during playback and releases the editor after %s',
  async (outcome) => {
    vi.useFakeTimers();
    const fixture = createEditorFixture(integration);
    // Synthetic media verifies transport controls; native browser proof owns raster painting.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    integration.index.mockResolvedValue({
      duration: 4,
      width: 320,
      height: 180,
      boundaries: [0, 2, 4],
      videoCodec: 'vp8',
      audioCodec: null,
      container: 'webm',
      rotation: 0,
      processedVideoCodec: 'vp9',
    });
    let finish!: () => void;
    integration.export.mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          finish = () =>
            outcome === 'success'
              ? resolve({
                  file: new File(['copy'], 'copy.webm'),
                  receipt: { filename: 'copy.webm' },
                })
              : reject(new Error(outcome));
        })
    );
    try {
      await act(async () =>
        fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
      );
      await fixture.click('advancedEditing');
      await fixture.addFocus();
      await act(async () => vi.advanceTimersByTimeAsync(300));
      await fixture.click('exportSection');
      await fixture.click('play');
      expect(fixture.button('exportVideo').disabled).toBe(false);
      await fixture.click('exportVideo');
      expect(fixture.button('play').disabled).toBe(true);
      await fixture.click('moreActions');
      const exit = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
        (item) => item.textContent === 'gallery.videoReview.returnBasicMode'
      )!;
      expect(exit.disabled).toBe(true);
      await fixture.click('moreActions');
      const calls = vi.mocked(HTMLMediaElement.prototype.play).mock.calls.length;
      await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' })));
      expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(calls);
      await fixture.flush();
      const revision = fixture.persistedSnapshot.workspace.revision;
      await act(async () =>
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'z', code: 'KeyZ', ctrlKey: true })
        )
      );
      expect(fixture.persistedSnapshot.workspace.revision).toBe(revision);
      if (outcome === 'cancel') await fixture.click('cancelExport');
      await act(async () => finish());
      expect(fixture.button('play').disabled).toBe(false);
      expect(fixture.button('moreActions').disabled).toBe(false);
      expect(fixture.button('exportVideo').disabled).toBe(false);
      expect(fixture.host.textContent?.includes('gallery.videoReview.exportFailed')).toBe(
        outcome === 'failure'
      );
    } finally {
      finish?.();
      await fixture.cleanup();
      vi.useRealTimers();
    }
  }
);

it.each(['inspector', 'shortcut'] as const)(
  'anchors %s Notes to the ruler range, then the playhead with action history hidden',
  async (entry) => {
    const fixture = createEditorFixture(integration);
    const add = async () => {
      if (entry === 'inspector') {
        const add =
          fixture.host.querySelector<HTMLButtonElement>(
            'button[aria-label="gallery.videoReview.commentRange"]'
          ) ?? fixture.button('addComment');
        await act(async () => add.click());
      } else
        await act(async () =>
          fixture.key(new KeyboardEvent('keydown', { key: 'm', code: 'KeyM' }))
        );
    };
    try {
      await act(async () =>
        fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
      );
      await fixture.selectRulerRange(1, 3);
      await fixture.click('comments');
      expect(fixture.button('commentRange').disabled).toBe(false);
      await add();
      await fixture.fill('Ruler note');
      await fixture.click('save');
      expect(fixture.snapshot.workspace.history.at(-1)).toMatchObject({
        target: 'annotation',
        after: { anchor: { kind: 'range', start: 1, end: 3 } },
      });
      expect(fixture.host.querySelector('[data-ui="gallery.videoReview.historyTrack"]')).toBeNull();
      const marker = fixture.host.querySelector<HTMLButtonElement>(
        '[data-review-task-rail] button[title="Ruler note"]'
      )!;
      expect(marker).not.toBeNull();
      await act(async () => marker.click());
      await fixture.click('clearPlaybackRange');
      expect(
        fixture.host.querySelector(
          '[data-ui="gallery.videoReview.inspector"] [aria-label="gallery.videoReview.addComment"]'
        )
      ).not.toBeNull();
      await fixture.selectRulerRange(2, 2);
      await add();
      await fixture.fill('Playhead note');
      await fixture.click('save');
      expect(fixture.snapshot.workspace.history.at(-1)).toMatchObject({
        target: 'annotation',
        after: { anchor: { kind: 'point', time: 2 } },
      });
    } finally {
      await fixture.cleanup();
    }
  }
);

it('retains the requested playhead while admission finishes the previous draft', async () => {
  const fixture = createEditorFixture(integration);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.selectRulerRange(2, 2);
    await fixture.click('addComment');
    await fixture.fill('Previous draft');
    const commit = fixture.liveSession.commit;
    vi.spyOn(fixture.liveSession, 'commit').mockImplementationOnce(async (...args) => {
      await gate;
      return commit(...args);
    });
    await fixture.click('addComment');
    const video = fixture.host.querySelector('video')!;
    await act(async () => {
      video.currentTime = 3;
      video.dispatchEvent(new Event('timeupdate'));
    });
    await act(async () => release());
    await fixture.fill('Captured request');
    await fixture.click('save');
    expect(fixture.snapshot.workspace.history.at(-1)).toMatchObject({
      target: 'annotation',
      after: { text: 'Captured request', anchor: { kind: 'point', time: 2 } },
    });
  } finally {
    release();
    await fixture.cleanup();
  }
});

it('edits notes with the keyboard and restores focus', async () => {
  const fixture = createEditorFixture(integration);
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('comments');
    const feedAdd = fixture.host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.feedAddComment"]'
    )!;
    expect(feedAdd).not.toBeNull();
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.headerAddComment"]')
    ).toBeNull();
    await act(async () => feedAdd.click());
    await fixture.fill('Keyboard note');
    const newField = fixture.host.querySelector<HTMLTextAreaElement>('textarea')!;
    // IME composition ignores Ctrl+Enter and Escape
    const imeEnter = new KeyboardEvent('keydown', {
      key: 'Enter',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(imeEnter, 'isComposing', { value: true });
    await act(async () => newField.dispatchEvent(imeEnter));
    expect(fixture.host.querySelector('textarea')).toBe(newField);

    // Ctrl+Enter saves, selects the saved row, and focuses it
    await act(async () =>
      newField.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        })
      )
    );
    expect(fixture.host.querySelector('textarea')).toBeNull();
    expect(fixture.snapshot.workspace.history).toHaveLength(1);
    const savedRow = fixture.host.querySelector<HTMLButtonElement>('button[data-note-row]')!;
    expect(savedRow.closest('li')?.getAttribute('data-selected')).toBe('true');
    expect(savedRow.getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(savedRow);

    // Double-click opens inline edit with caret at end
    await act(async () => savedRow.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
    const editField = fixture.host.querySelector<HTMLTextAreaElement>('textarea')!;
    expect(editField).not.toBeNull();
    expect(editField.value).toBe('Keyboard note');
    expect(document.activeElement).toBe(editField);
    expect(editField.selectionStart).toBe('Keyboard note'.length);
    expect(editField.selectionEnd).toBe('Keyboard note'.length);

    // Escape discards without leaving notes and restores focus to row
    await act(async () =>
      editField.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      )
    );
    expect(fixture.back).not.toHaveBeenCalled();
    expect(fixture.host.querySelector('textarea')).toBeNull();
    expect(document.activeElement).toBe(
      fixture.host.querySelector<HTMLButtonElement>('button[data-note-row]')
    );
  } finally {
    await fixture.cleanup();
  }
});

it('switches notes, preserves failed drafts, and seeks by timestamp', async () => {
  const fixture = createEditorFixture(integration);
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.selectRulerRange(1, 3);
    await fixture.click('comments');
    await fixture.click('commentRange');
    await fixture.fill('Note A');
    await fixture.click('save');
    await fixture.click('clearPlaybackRange');
    await fixture.selectRulerRange(3.5, 3.5);
    await fixture.click('addComment');
    await fixture.fill('Note B');
    await fixture.click('save');
    expect(fixture.snapshot.workspace.history).toHaveLength(2);

    const noteButton = (text: string, selector: string) => {
      const row = [...fixture.host.querySelectorAll<HTMLButtonElement>('[data-note-row]')]
        .find((button) => button.textContent === text)
        ?.closest('li');
      const button = row?.querySelector<HTMLButtonElement>(selector);
      if (!button) throw new Error(`Missing note action for ${text}`);
      return button;
    };
    const editNote = (text: string) =>
      act(async () => noteButton(text, '[aria-label="gallery.videoReview.editComment"]').click());

    const video = fixture.host.querySelector<HTMLVideoElement>('video')!;
    await act(async () => {
      video.currentTime = 2;
      video.dispatchEvent(new Event('timeupdate'));
      noteButton('Note A', '[data-ui="gallery.videoReview.noteTimestamp"]').click();
    });
    expect(video.currentTime).toBeCloseTo(1, 2);

    await editNote('Note A');
    await fixture.fill('Note A edited');
    await editNote('Note B');
    expect(fixture.snapshot.workspace.history).toHaveLength(3);
    expect(fixture.host.querySelector('textarea')?.value).toBe('Note B');
    expect(fixture.host.textContent).toContain('Note A edited');

    // Leave Note B unchanged and click pinned bottom Add -> discards B without extra history and opens new note
    await act(async () =>
      fixture.host
        .querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.feedAddComment"]')!
        .click()
    );
    expect(fixture.snapshot.workspace.history).toHaveLength(3);
    const freshField = fixture.host.querySelector<HTMLTextAreaElement>('textarea')!;
    expect(freshField.value).toBe('');
    expect(document.activeElement).toBe(freshField);
    await fixture.click('discard');

    // Empty existing Note A -> attempt switch refuses with localized hint and keeps focus
    await editNote('Note A edited');
    await fixture.fill('   ');
    const composer = fixture.host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.commentComposer"]'
    )!;
    const reveal = vi.fn();
    composer.scrollIntoView = reveal;
    await editNote('Note B');
    const refusal = composer.querySelector('[data-ui="gallery.videoReview.commentRefusal"]')!;
    expect(refusal.textContent).toBe('gallery.videoReview.emptyCommentSwitch');
    const refusedField = composer.querySelector('textarea')!;
    expect(refusedField.value).toBe('   ');
    expect(document.activeElement).toBe(refusedField);
    expect(refusedField.getAttribute('aria-invalid')).toBe('true');
    expect(refusedField.getAttribute('aria-describedby')).toBe(refusal.id);
    expect(reveal).toHaveBeenCalledWith({ block: 'nearest' });

    // Non-empty change with failing commit keeps draft and allows retry
    await fixture.fill('Retry note A');
    expect(fixture.host.querySelector('[data-ui="gallery.videoReview.commentRefusal"]')).toBeNull();
    expect(refusedField.hasAttribute('aria-invalid')).toBe(false);
    expect(refusedField.hasAttribute('aria-describedby')).toBe(false);
    vi.spyOn(fixture.liveSession, 'commit').mockRejectedValueOnce(new Error('Quota'));
    await editNote('Note B');
    expect(fixture.host.querySelector('textarea')?.value).toBe('Retry note A');
    expect(fixture.host.textContent).toContain('gallery.videoReview.saveFailed');

    await editNote('Note B');
    expect(fixture.host.querySelector('textarea')?.value).toBe('Note B');
    expect(fixture.host.textContent).toContain('Retry note A');
  } finally {
    await fixture.cleanup();
  }
});

it('upgrades pending note switch on double-click of the same target without duplicate save', async () => {
  const fixture = createEditorFixture(integration);
  let release!: () => void;
  let rejectSave!: (error: Error) => void;
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('comments');
    await fixture.click('addComment');
    await fixture.fill('Note A');
    await fixture.click('save');
    await fixture.click('addComment');
    await fixture.fill('Note B');
    await fixture.click('save');
    expect(fixture.snapshot.workspace.history).toHaveLength(2);

    const rowFor = (text: string) => {
      const row = [
        ...fixture.host.querySelectorAll<HTMLButtonElement>('button[data-note-row]'),
      ].find((button) => button.textContent === text);
      if (!row) throw new Error(`Missing note row for ${text}`);
      return row;
    };

    // Dirty existing Note A, then hold its durable commit pending while physically double-clicking Note B.
    await act(async () =>
      rowFor('Note A').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    );
    await fixture.fill('Note A edited');
    const originalCommit = fixture.liveSession.commit;
    const commitSpy = vi
      .spyOn(fixture.liveSession, 'commit')
      .mockImplementationOnce(async (...args) => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return originalCommit(...args);
      });

    const rowB = rowFor('Note B');
    await act(async () => {
      rowB.click();
    });
    expect(commitSpy).toHaveBeenCalledTimes(1);
    await act(async () => {
      rowB.click();
      rowB.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    // Second click + double-click upgrades the same pending switch without starting another save.
    expect(commitSpy).toHaveBeenCalledTimes(1);

    await act(async () => release());
    expect(fixture.snapshot.workspace.history).toHaveLength(3);
    expect(fixture.host.textContent).toContain('Note A edited');
    const fieldB = fixture.host.querySelector<HTMLTextAreaElement>('textarea')!;
    expect(fieldB).not.toBeNull();
    expect(fieldB.value).toBe('Note B');
    expect(document.activeElement).toBe(fieldB);
    expect(fieldB.selectionStart).toBe('Note B'.length);
    expect(fieldB.selectionEnd).toBe('Note B'.length);

    // A rejected save leaves the current draft open.
    await fixture.fill('Note B edited');
    commitSpy.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectSave = reject;
        })
    );
    const rowA = rowFor('Note A edited');
    await act(async () => {
      rowA.click();
    });
    await act(async () => {
      rowA.click();
      rowA.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    await act(async () => rejectSave(new Error('Quota')));
    expect(fixture.host.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe(
      'Note B edited'
    );
    expect(fixture.host.textContent).toContain('gallery.videoReview.saveFailed');
  } finally {
    release?.();
    await fixture.cleanup();
  }
});

it('retains draft and avoids selecting on failed explicit Save, then selects and focuses after retry', async () => {
  const fixture = createEditorFixture(integration);
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('comments');
    await fixture.click('addComment');
    await fixture.fill('Retry save selection');
    vi.spyOn(fixture.liveSession, 'commit').mockRejectedValueOnce(new Error('Quota'));
    await fixture.click('save');
    const field = fixture.host.querySelector<HTMLTextAreaElement>('textarea');
    expect(field?.value).toBe('Retry save selection');
    expect(
      fixture.host.querySelectorAll('.review-inspector-list > li[data-selected="true"]')
    ).toHaveLength(0);
    expect(fixture.host.textContent).toContain('gallery.videoReview.saveFailed');

    await fixture.click('save');
    expect(fixture.host.querySelector('textarea')).toBeNull();
    const savedRow = fixture.host.querySelector<HTMLButtonElement>('button[data-note-row]')!;
    expect(savedRow.closest('li')?.getAttribute('data-selected')).toBe('true');
    expect(savedRow.getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(savedRow);
  } finally {
    await fixture.cleanup();
  }
});

it('consumes timeline pointer once across async note save and never leaks after refusal', async () => {
  const fixture = createEditorFixture(integration, {
    history: [
      {
        id: 'speed-op',
        at: 1,
        target: 'edit',
        before: null,
        after: {
          id: 'speed-async',
          kind: 'speed',
          start: 1,
          end: 3,
          requestedStart: 1,
          requestedEnd: 3,
          rate: 2,
          audio: 'speed',
        },
      },
    ],
  });
  let releaseCommit!: () => void;
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    const video = fixture.host.querySelector<HTMLVideoElement>('video')!;
    const plane = fixture.host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.timePlane"]'
    )!;
    const gutter = Number.parseFloat(plane.style.getPropertyValue('--review-track-gutter')) || 0;
    vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(-gutter, 0, gutter + 400, 120)
    );
    Object.assign(plane, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
    const speedBlock = fixture.host.querySelector<HTMLElement>(
      '[data-review-removal-key="edit:speed-async"]'
    )!;
    const speedButton = speedBlock.querySelector<HTMLButtonElement>('button')!;
    Object.assign(speedBlock, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
    const pointerEvent = (type: string, clientX: number, pointerId = 1) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX });
      Object.defineProperty(event, 'pointerId', { value: pointerId });
      return event;
    };

    // Open a dirty new note, hold its commit pending, click speed bar at x=250 (2.5s).
    await fixture.click('comments');
    await fixture.click('addComment');
    await fixture.fill('Pending note before timeline click');
    const originalCommit = fixture.liveSession.commit;
    vi.spyOn(fixture.liveSession, 'commit').mockImplementationOnce(async (...args) => {
      await new Promise<void>((resolve) => {
        releaseCommit = resolve;
      });
      return originalCommit(...args);
    });
    await act(async () => {
      speedButton.dispatchEvent(pointerEvent('pointerdown', 250));
      speedButton.dispatchEvent(pointerEvent('pointerup', 250));
      speedButton.click();
      plane.dispatchEvent(pointerEvent('pointermove', 260));
    });
    await act(async () => releaseCommit());
    expect(video.currentTime).toBeCloseTo(2.5, 2);
  } finally {
    releaseCommit?.();
    await fixture.cleanup();
  }
});

it('cancels pressed timeline drag and never leaks pointer intent after note refusal', async () => {
  const fixture = createEditorFixture(integration, {
    history: [
      {
        id: 'speed-op-1',
        at: 1,
        target: 'edit',
        before: null,
        after: {
          id: 'speed-refusal',
          kind: 'speed',
          start: 1,
          end: 2.5,
          requestedStart: 1,
          requestedEnd: 2.5,
          rate: 2,
          audio: 'speed',
        },
      },
      {
        id: 'speed-op-2',
        at: 2,
        target: 'edit',
        before: null,
        after: {
          id: 'speed-drag',
          kind: 'speed',
          start: 3,
          end: 4,
          requestedStart: 3,
          requestedEnd: 4,
          rate: 2,
          audio: 'speed',
        },
      },
    ],
  });
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    const video = fixture.host.querySelector<HTMLVideoElement>('video')!;
    const plane = fixture.host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.timePlane"]'
    )!;
    const gutter = Number.parseFloat(plane.style.getPropertyValue('--review-track-gutter')) || 0;
    vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(-gutter, 0, gutter + 400, 120)
    );
    const speedRefusalBlock = fixture.host.querySelector<HTMLElement>(
      '[data-review-removal-key="edit:speed-refusal"]'
    )!;
    const speedRefusalButton = speedRefusalBlock.querySelector<HTMLButtonElement>('button')!;
    const speedDragBlock = fixture.host.querySelector<HTMLElement>(
      '[data-review-removal-key="edit:speed-drag"]'
    )!;
    const speedDragButton = speedDragBlock.querySelector<HTMLButtonElement>('button')!;
    for (const target of [plane, speedRefusalBlock, speedDragBlock]) {
      Object.assign(target, {
        setPointerCapture: vi.fn(),
        hasPointerCapture: () => true,
        releasePointerCapture: vi.fn(),
      });
    }
    const pointerEvent = (type: string, clientX: number, pointerId = 1) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX });
      Object.defineProperty(event, 'pointerId', { value: pointerId });
      return event;
    };

    // 1. Refused async note commit consumes the timeline pointer so a later keyboard click seeks to 1s, not 2s.
    await fixture.click('comments');
    await fixture.click('addComment');
    await fixture.fill('Refused note before timeline click');
    vi.spyOn(fixture.liveSession, 'commit').mockRejectedValueOnce(new Error('Quota'));
    await act(async () => {
      speedRefusalButton.dispatchEvent(pointerEvent('pointerdown', 200, 1));
      speedRefusalButton.dispatchEvent(pointerEvent('pointerup', 200, 1));
      speedRefusalButton.click();
    });
    expect(fixture.host.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe(
      'Refused note before timeline click'
    );
    expect(video.currentTime).toBeCloseTo(0, 2);
    await fixture.click('save');
    await act(async () => {
      speedRefusalButton.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
      );
      speedRefusalButton.click();
    });
    expect(video.currentTime).toBeCloseTo(1, 2);

    // 2. Held drag (> 6px after hold) cancels pointer intent and falls back to interval start 3s.
    let now = 1000;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      await act(async () => {
        speedDragButton.dispatchEvent(pointerEvent('pointerdown', 350, 2));
        now += REVIEW_TIMELINE_DRAG_HOLD_MS;
        plane.dispatchEvent(pointerEvent('pointermove', 360, 2));
        speedDragButton.dispatchEvent(pointerEvent('pointerup', 360, 2));
        speedDragButton.click();
      });
    } finally {
      clock.mockRestore();
    }
    expect(video.currentTime).toBeCloseTo(3, 2);
  } finally {
    await fixture.cleanup();
  }
});

it('prevents premature blur on note-row edit pointerdown while a new note is open', async () => {
  const fixture = createEditorFixture(integration);
  const randomUuid = vi
    .spyOn(crypto, 'randomUUID')
    .mockReturnValueOnce('ffffffff-ffff-4fff-8fff-ffffffffffff')
    .mockReturnValueOnce('00000000-0000-4000-8000-000000000001')
    .mockReturnValueOnce('00000000-0000-4000-8000-000000000000')
    .mockReturnValueOnce('00000000-0000-4000-8000-000000000002');
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('comments');
    await fixture.click('addComment');
    await fixture.fill('Existing note');
    await fixture.click('save');
    const restingEdit = fixture.host.querySelector<HTMLButtonElement>(
      '.review-inspector-list > li button[aria-label="gallery.videoReview.editComment"]'
    )!;
    const restingPointerDown = new MouseEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    Object.defineProperty(restingPointerDown, 'pointerId', { value: 1 });
    await act(async () => {
      restingEdit.dispatchEvent(restingPointerDown);
    });
    expect(restingPointerDown.defaultPrevented).toBe(false);

    await fixture.click('addComment');
    await fixture.fill('Automatic note');
    const composer = fixture.host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.commentComposer"]'
    )!;
    const edit = [...fixture.host.querySelectorAll<HTMLLIElement>('.review-inspector-list > li')]
      .find((item) => item.textContent?.includes('Existing note'))
      ?.querySelector<HTMLButtonElement>('button[aria-label="gallery.videoReview.editComment"]');
    if (!edit) throw new Error('Missing Existing note edit button');
    const pointerDown = new MouseEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    Object.defineProperty(pointerDown, 'pointerId', { value: 1 });
    await act(async () => {
      edit.dispatchEvent(pointerDown);
      if (!pointerDown.defaultPrevented) edit.focus();
    });
    expect(pointerDown.defaultPrevented).toBe(true);
    expect(composer.contains(document.activeElement)).toBe(true);
    expect(fixture.snapshot.workspace.history).toHaveLength(1);

    await act(async () => {
      edit.click();
    });
    expect(fixture.snapshot.workspace.history).toHaveLength(2);
    expect(fixture.host.querySelectorAll('.review-inspector-list > li')).toHaveLength(2);
    expect(fixture.host.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe(
      'Existing note'
    );
  } finally {
    randomUuid.mockRestore();
    await fixture.cleanup();
  }
});

it('confirms note entry on Enter with focus restore and deletes an unselected task directly', async () => {
  const fixture = createEditorFixture(integration);
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('comments');
    await fixture.click('addComment');
    await fixture.fill('First line\nSecond line');
    const field = fixture.host.querySelector<HTMLTextAreaElement>('textarea.review-note-editor')!;
    expect(fixture.host.querySelector('.sniptale-field-clear')).toBeNull();

    // Shift+Enter does not submit or prevent default newline input.
    const shiftEnter = new KeyboardEvent('keydown', {
      key: 'Enter',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      field.dispatchEvent(shiftEnter);
    });
    expect(shiftEnter.defaultPrevented).toBe(false);
    expect(fixture.snapshot.workspace.history).toHaveLength(0);

    // Plain Enter confirms through the existing save path and restores focus to the saved note row.
    const enter = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      field.dispatchEvent(enter);
    });
    expect(enter.defaultPrevented).toBe(true);
    expect(fixture.snapshot.workspace.history).toHaveLength(1);
    const savedRow = fixture.host.querySelector<HTMLButtonElement>('button[data-note-row]')!;
    expect(document.activeElement).toBe(savedRow);

    // Add a second note (becomes selected), then delete the first unselected note directly.
    await fixture.click('addComment');
    await fixture.fill('Second note');
    await fixture.click('save');
    const cards = [...fixture.host.querySelectorAll<HTMLLIElement>('.review-inspector-list > li')];
    expect(cards).toHaveLength(2);
    const unselectedCard = cards.find((card) => card.textContent?.includes('First line'))!;
    expect(unselectedCard.getAttribute('data-selected')).toBe('false');
    const deleteUnselected = unselectedCard.querySelector<HTMLButtonElement>('[data-note-delete]')!;
    expect(deleteUnselected).not.toBeNull();

    await act(async () => {
      deleteUnselected.click();
    });
    const remainingText = fixture.host.querySelector('.review-inspector-list')?.textContent ?? '';
    expect(remainingText).not.toContain('First line');
    expect(remainingText).toContain('Second note');
  } finally {
    await fixture.cleanup();
  }
});

vi.mock('../../workflows/sync-transfer/editing-admission', () => ({
  ensureNativeEditingRootAvailable: vi.fn(async () => undefined),
}));
