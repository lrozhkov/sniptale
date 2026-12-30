import { expect, it, vi } from 'vitest';
import {
  createQuickEditAdvancedContent,
  createQuickEditAdvancedState,
} from '../../features/video/review/advanced/defaults';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import { reviewBuiltinTextTemplates } from '../../features/video/review/annotation-effects/text-templates';
import { replayReviewHistory } from '../../features/video/review/document';
import { planTemplate } from '../../features/video/review/templates/plan';
import { textSnapshot } from '../../features/video/review/templates/text';
import type { ReviewDocument, ReviewOperation } from '../../features/video/review/types';
import { commitTemplate, type TemplateSubmission } from './tool-template-commit';
import { resolveTemplateSelection } from './tool-template-selection';

const fonts = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('../../workflows/fonts/prepare', () => ({ prepareLibraryFonts: fonts }));

function setup() {
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const basis: ReviewDocument = {
    advancedContent: {
      ...createQuickEditAdvancedContent(),
      annotationEffects: {
        instances: [],
        enabled: true,
        textClips: ['a', 'b'].map((id, i) =>
          createReviewAnnotationTextClip(id, 'Title ' + id, i, i + 1, i)
        ),
      },
    },
    edits: [],
    annotations: [],
    canvasComments: [],
  };
  const selection = {
    active: { kind: 'annotation-effect' as const, id: 'a' },
    graphics: ['a', 'b'],
  };
  const { content, selected } = resolveTemplateSelection(selection, basis);
  const snapshot = textSnapshot(reviewBuiltinTextTemplates.marker);
  const excluded = new Set<string>();
  const forecast = planTemplate(content, advanced.ui, selected, snapshot, excluded);
  const request: TemplateSubmission = {
    basis,
    ui: advanced.ui,
    selection,
    snapshot,
    excluded,
    forecast,
    others: false,
  };
  const history: ReviewOperation[] = [];
  const current = { document: structuredClone(basis), snapshot: { workspace: { advanced } } };
  const commands = {
    session: {
      getSnapshot: () => current,
      commit: vi.fn(async (operation: ReviewOperation) => {
        history.push(operation);
      }),
    },
    canStart: () => true,
    run: async (action: () => Promise<unknown>) => action(),
    flush: vi.fn(async () => {}),
  };
  return { commands, request, history, current };
}

it('commits two recipients as one reversible edit with no dependence on the library', async () => {
  const { commands, request, history } = setup();
  expect(await commitTemplate(commands, request, () => true)).toBe('changed');
  expect(history).toHaveLength(1);
  const source = { width: 1280, height: 720, duration: 5, size: 12, mimeType: 'video/webm' };
  const read = (cursor: number) => replayReviewHistory(history, cursor, source, request.basis);
  expect(read(1).advancedContent).toEqual(request.forecast.after);
  expect(read(0)).toEqual(request.basis);
  expect(read(1).advancedContent).toEqual(request.forecast.after);
  expect(fonts).toHaveBeenCalledWith(expect.any(Array), { strict: true });
});

it('invalidates an old preview on a concurrent edit and cancels work on selection replacement', async () => {
  const { commands, request, history, current } = setup();
  commands.flush.mockImplementationOnce(async () => {
    current.document.advancedContent.annotationEffects!.textClips!.pop();
  });
  expect(await commitTemplate(commands, request, () => true)).toBe('stale');
  expect(history).toEqual([]);
  let active = true;
  commands.flush.mockImplementationOnce(async () => {
    active = false;
  });
  await commitTemplate(commands, request, () => active);
  expect(commands.session.commit).not.toHaveBeenCalled();
});

it('keeps the previous result on a missing font or failed write and admits a retry', async () => {
  const { commands, request, history, current } = setup();
  fonts.mockRejectedValueOnce(new Error('Unavailable'));
  expect(await commitTemplate(commands, request, () => true)).toBe('font');
  commands.session.commit.mockRejectedValueOnce(new Error('Failed'));
  expect(await commitTemplate(commands, request, () => true)).toBe('failed');
  expect(history).toEqual([]);
  expect(current.document).toEqual(request.basis);
  expect(await commitTemplate(commands, request, () => true)).toBe('changed');
  expect(history).toHaveLength(1);
});

it('refuses obsolete recipients, empty plans and writes cancelled during preparation', async () => {
  const { commands, request, history } = setup();
  expect(await commitTemplate(commands, request, () => false)).toBe('stale');
  expect(await commitTemplate({ ...commands, canStart: () => false }, request, () => true)).toBe(
    'stale'
  );
  const empty = { ...request, forecast: { ...request.forecast, changes: 0 } };
  expect(await commitTemplate(commands, empty, () => true)).toBe('same');
  const changed = { ...request, excluded: new Set([request.forecast.rows[0]!.key]) };
  expect(await commitTemplate(commands, changed, () => true)).toBe('stale');
  let active = true;
  fonts.mockImplementationOnce(async () => {
    active = false;
  });
  await commitTemplate(commands, request, () => active);
  expect(history).toHaveLength(0);
});

it('applies to the other titles and skips the source', async () => {
  const { commands, request, history } = setup();
  const selection = { active: request.selection.active };
  const { content, others } = resolveTemplateSelection(selection, request.basis);
  const forecast = planTemplate(content, request.ui, others, request.snapshot, request.excluded);
  expect(forecast.changes).toBe(1);
  expect(
    await commitTemplate(commands, { ...request, others: true, selection, forecast }, () => true)
  ).toBe('changed');
  expect(history).toHaveLength(1);
  expect(forecast.after.annotationEffects?.textClips?.[0]).toEqual(
    request.basis.advancedContent.annotationEffects?.textClips?.[0]
  );
});
