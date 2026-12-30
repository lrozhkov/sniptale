import { numericControl, openNumericControl } from '../support/inspector-numeric';
import {
  syntheticSpeechWav,
  installSpeechPortFixture,
  persistedReviewContent,
} from '../support/voiceover-speech-fixture';
import {
  installTextPortFixture,
  textModelResponse,
  textRewriteRequests,
} from '../support/text-rewrite-fixture';
import type { ReviewAnnotationEffectSnapshot } from '../../../../apps/extension/src/features/video/review/annotation-effects/types';
import { reviewSpeechTextSignature } from '../../../../apps/extension/src/features/video/review/speech-transcript';
import { inspectVideoWorkspace } from '../../../../apps/extension/src/composition/persistence/review-workspaces/parser';
import { createQuickEditZoomRegion } from '../../../../apps/extension/src/features/video/review/advanced/zoom';
import { buildReviewTimeMap } from '../../../../apps/extension/src/features/video/review/timeline';
import { planReviewPresentationSequence } from '../../../../apps/extension/src/features/video/review/presentation-sequence';
import {
  replayReviewHistory,
  reviewDocumentBaseline,
} from '../../../../apps/extension/src/features/video/review/document';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import { expect, test, type Page, type Locator } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { parseAnimationTemplateSource } from '@sniptale/runtime-contracts/animation-template';
import { translate } from '../support/catalog-fixture';
import { startHostServer } from '../support/host-server';
import {
  applyHarnessBootstrap,
  GALLERY_HARNESS_PATH,
  SETTINGS_HARNESS_PATH,
} from '../extension-critical.helpers';
import { addReviewFocus, seedReviewVideo } from '../support/quick-editor-media-fixture';
import {
  readNativeReviewWorkspace,
  seedNativeReviewWorkspace,
  replaceNativeReviewWorkspace,
} from '../support/native-review-workspace';
import { checkInspectorPaintedFont, chooseInspectorValue } from '../support/inspector-utilities';

async function selectRulerInterval(page: Page, start: number, end: number) {
  const lane = page.locator('[data-ui="gallery.videoReview.ruler"]');
  await lane.scrollIntoViewIfNeeded();
  const box = (await lane.boundingBox())!;
  const duration = Number(
    await page.locator('[data-ui="gallery.videoReview.timePlane"]').getAttribute('aria-valuemax')
  );
  await page.mouse.move(box.x + (box.width * start) / duration, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + (box.width * end) / duration, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
}

async function resourceAnnotationSource(
  title: string,
  clocked = false,
  spatialDetails = false,
  accent = false
) {
  // The former SVG mark is authored as a self-contained PNG in the supported Lottie format.
  const base64 = spatialDetails
    ? 'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAPUlEQVR4nO3OMQ0AIAwAsEkh+D/wggEU' +
      'YAFuDDASevRvjNJWphB4LlD7PAj8F7hNQEBAQEBAQEBAQCA9sAE/L7/HkImmLQAAAABJRU5ErkJggg=='
    : 'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAMElEQVR4nO3OIQEAAAgDMKLQXxGJJhDj' +
      'ZmJ+tT2XVAICAgICAgICAgICAgICAunAAwiBvJfkt9HyAAAAAElFTkSuQmCC';
  const bytes = Buffer.from(base64, 'base64');
  const source = JSON.stringify({
    format: 'sniptale-animation',
    version: 1,
    id: 'transfer-mark',
    label: { en: title, ru: title },
    controls: [
      {
        id: 'reveal',
        kind: 'number',
        min: 20,
        max: 100,
        step: 10,
        defaultValue: 100,
        unit: 'percent',
        label: { en: 'Reveal', ru: 'Появление' },
        group: 'appearance',
      },
      ...(accent
        ? [
            {
              id: 'accent',
              kind: 'color',
              defaultValue: '#20b060',
              label: { en: 'Accent', ru: 'Акцент' },
              group: 'appearance',
            },
          ]
        : []),
    ],
    resources: [
      {
        path: 'images/mark.png',
        mimeType: 'image/png',
        byteLength: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        base64,
      },
    ],
    bindings: [
      { kind: 'scalar', slot: 'reveal', control: 'reveal' },
      ...(accent ? [{ kind: 'color', slot: 'accent', control: 'accent' }] : []),
    ],
    animation: {
      v: '5.12.2',
      w: 160,
      h: 90,
      fr: 30,
      ip: 0,
      op: 90,
      ddd: 0,
      assets: [{ id: 'mark', w: 32, h: 32, u: 'images/', p: 'mark.png', e: 0 }],
      slots: {
        reveal: { p: { a: 0, k: 100 } },
        ...(accent ? { accent: { p: { a: 0, k: [32 / 255, 176 / 255, 96 / 255, 1] } } } : {}),
      },
      layers: [
        ...(accent
          ? [
              {
                ty: 4,
                ind: 2,
                ddd: 0,
                sr: 1,
                ip: 0,
                op: 90,
                st: 0,
                ks: {
                  p: { a: 0, k: [0, 0, 0] },
                  a: { a: 0, k: [0, 0, 0] },
                  s: { a: 0, k: [100, 100, 100] },
                  r: { a: 0, k: 0 },
                  o: { a: 0, k: 100 },
                },
                shapes: [
                  {
                    ty: 'rc',
                    p: { a: 0, k: [112, 58.5] },
                    s: { a: 0, k: [16, 9] },
                    r: { a: 0, k: 0 },
                  },
                  {
                    ty: 'fl',
                    c: { a: 0, k: [32 / 255, 176 / 255, 96 / 255, 1], sid: 'accent' },
                    o: { a: 0, k: 100 },
                    r: 1,
                  },
                ],
              },
            ]
          : []),
        {
          ty: 2,
          ind: 1,
          refId: 'mark',
          ddd: 0,
          sr: 1,
          ip: 0,
          op: 90,
          st: 0,
          ks: {
            a: { a: 0, k: [0, 0, 0] },
            s: { a: 0, k: [500, 281.25, 100] },
            r: { a: 0, k: 0 },
            o: { a: 0, k: 100, sid: 'reveal' },
            p: clocked
              ? {
                  a: 1,
                  k: [
                    { t: 0, s: [0, 0, 0], e: [64, 0, 0], i: { x: 1, y: 1 }, o: { x: 0, y: 0 } },
                    { t: 90, s: [64, 0, 0] },
                  ],
                }
              : { a: 0, k: [0, 0, 0] },
          },
        },
      ],
    },
  });
  const parsed = parseAnimationTemplateSource(source);
  if (!parsed.template) throw new Error('Invalid transfer animation fixture.');
  return source;
}

type InspectorLabel = (key: Parameters<typeof translate>[0]) => string;

const frozenVoiceText = {
  kind: 'microphone',
  textId: 'deleted-historical-phrase',
  revision: 2,
  timingRevision: 3,
  text: 'Frozen historical voice words. Привет, мир!',
  start: 1,
  end: 3,
  timeDomain: 'result',
} as const;

async function prepareResultVoiceGalleryFixture(
  page: Page,
  dialog: Locator,
  origin: string,
  theme: string,
  aggregate: string,
  label: InspectorLabel,
  outputPath: (name: string) => string
) {
  await expect(dialog.locator('[data-ui="autosave-control"] button').first()).toHaveAttribute(
    'aria-label',
    `${label('editor.documentActions.autosaveTitle')}: ${label('common.states.saved')}`
  );
  await page.goto(`${origin}${GALLERY_HARNESS_PATH}?theme=${theme}`);
  const stored = (await readNativeReviewWorkspace(page, aggregate))!;
  const document = replayReviewHistory(
    stored.history,
    stored.cursor,
    stored.source,
    reviewDocumentBaseline(stored)
  );
  const takeBytes = syntheticSpeechWav(5, 220);
  // The source interval of the passive replacement is silent in the accepted take.
  takeBytes.fill(0, 44 + 16000 * 2, 44 + 1.5 * 16000 * 2);
  await page.evaluate(
    async (resources) => {
      const objects = await (
        await (await navigator.storage.getDirectory()).getDirectoryHandle('sniptale-assets')
      ).getDirectoryHandle('objects');
      for (const resource of resources) {
        const bytes = Uint8Array.from(atob(resource.body), (value) => value.charCodeAt(0));
        const writer = await (
          await objects.getFileHandle(resource.id, { create: true })
        ).createWritable();
        await writer.write(bytes);
        await writer.close();
      }
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('sniptale-db');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const tx = db.transaction(['project_assets', 'asset_refs', 'asset_owners'], 'readwrite');
      const done = new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
      for (const resource of resources) {
        const size = atob(resource.body).length;
        tx.objectStore('project_assets').put({
          id: resource.id,
          assetId: resource.id,
          mimeType: 'audio/wav',
          size,
          createdAt: 1,
        });
        tx.objectStore('asset_refs').put({
          assetId: resource.id,
          mimeType: 'audio/wav',
          size,
          createdAt: 1,
          sha256: null,
          location: { kind: 'opfs', objectKey: `objects/${resource.id}` },
        });
        tx.objectStore('asset_owners').put({
          assetId: resource.id,
          ownerKind: 'project-asset',
          ownerId: resource.id,
          role: 'body',
        });
      }
      await done;
      db.close();
    },
    [
      { id: 'result-voice-take', body: takeBytes.toString('base64') },
      { id: 'result-voice-passive', body: syntheticSpeechWav(0.5, 880).toString('base64') },
    ]
  );
  const profile = {
    modelId: 'legacy-result-model',
    voiceId: 'voice',
    responseFormat: 'wav' as const,
  };
  document.advancedContent.audio.original = { muted: true, volume: 1 };
  document.advancedContent.audio.voiceover = [
    {
      id: 'result-voice',
      assetId: 'project-asset:result-voice-take',
      timelineStart: 1,
      sourceOffset: 0.5,
      duration: 4,
      tempo: 0.5,
      volume: 0.8,
      muted: false,
      fadeIn: 0.1,
      fadeOut: 0.2,
      textSnapshot: frozenVoiceText,
      transcript: {
        version: 1,
        phrases: [
          {
            id: 'legacy-result-phrase',
            start: 1,
            end: 1.5,
            originalText: 'Recorded words',
            text: 'Passive replacement words',
            revision: 2,
            alignment: 'manual',
          },
        ],
        replacements: [
          {
            id: 'legacy-result-replacement',
            phraseId: 'legacy-result-phrase',
            start: 1,
            end: 1.5,
            duration: 0.5,
            assetId: 'project-asset:result-voice-passive',
            revision: 2,
            text: 'Passive replacement words',
            textSignature: reviewSpeechTextSignature('Passive replacement words', profile),
            profile,
          },
        ],
      },
    },
  ];
  document.advancedContent.text = {
    version: 1,
    fragments: [
      {
        id: 'current-result-phrase',
        start: 1,
        end: 3,
        timeDomain: 'result',
        originalText: 'Current editable words',
        text: 'Current editable words',
        revision: 1,
        timingRevision: 1,
        alignment: 'manual',
        showInVideo: false,
      },
    ],
  };
  const inspected = inspectVideoWorkspace({
    ...stored,
    formatVersion: stored.project ? 4 : 2,
    baseline: document,
    history: [],
    cursor: 0,
    revision: stored.revision + 1,
    updatedAt: Date.now(),
    advanced: { ...document.advancedContent, ui: stored.advanced.ui },
  });
  if (!inspected.workspace)
    throw new Error(`Invalid result voice Gallery workspace: ${JSON.stringify(inspected.failure)}`);
  await replaceNativeReviewWorkspace(page, aggregate, inspected.workspace);
  await writeFile(outputPath('result-voice-gallery.json'), JSON.stringify(inspected.workspace));
  await page.goto(
    `${origin}${GALLERY_HARNESS_PATH}?mediaId=${encodeURIComponent(aggregate)}&mode=edit&theme=${theme}`
  );
  await expect(dialog).toBeVisible();
}

function checkedAnimationResources(snapshot: ReviewAnnotationEffectSnapshot) {
  expect(snapshot.assets).toHaveLength(0);
  expect(createHash('sha256').update(snapshot.source).digest('hex')).toBe(snapshot.sha256);
  const parsed = parseAnimationTemplateSource(snapshot.source);
  expect(parsed.ok, JSON.stringify(parsed.diagnostics)).toBe(true);
  if (!parsed.template) throw new Error('Missing accepted animation template');
  for (const resource of parsed.template.resources) {
    const bytes = Buffer.from(resource.base64, 'base64');
    expect(bytes.length).toBe(resource.byteLength);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(resource.sha256);
  }
  return parsed.template.resources;
}

async function createGallerySpeech(
  page: Page,
  dialog: Locator,
  label: InspectorLabel,
  outputPath: (name: string) => string
) {
  await installSpeechPortFixture(page, 1);
  await installTextPortFixture(page);
  const command = (key: Parameters<typeof translate>[0]) =>
    dialog.getByRole('button', { name: label(key), exact: true });
  const original = dialog
    .locator('[data-ui="gallery.videoReview.trackHeader"]')
    .filter({ hasText: label('gallery.videoReview.audioOriginal') });
  await original.locator('[data-review-track-select]').click();
  const speech = dialog.locator('[data-ui="gallery.videoReview.speechPanel"]');
  const volume = speech.getByRole('textbox', {
    name: label('gallery.videoReview.volume'),
    exact: true,
  });
  await volume.fill('0');
  await volume.press('Tab');
  await expect
    .poll(async () => (await persistedReviewContent(page))?.audio.original.volume)
    .toBe(0);
  await speech
    .getByRole('button', { name: label('gallery.videoReview.recognitionStart'), exact: true })
    .click();
  await speech
    .getByRole('button', { name: label('gallery.videoReview.speechConsentContinue'), exact: true })
    .click();
  const result = speech.locator('[data-ui="gallery.videoReview.recognitionResult"]');
  await expect(result.locator('[data-ui="gallery.videoReview.textPhrase"]')).toHaveCount(1);
  expect((await persistedReviewContent(page))?.text?.fragments.length ?? 0).toBe(0);
  const applyRecognition = result.getByRole('button', {
    name: label('gallery.videoReview.recognitionApply'),
    exact: true,
  });
  await applyRecognition.scrollIntoViewIfNeeded();
  await applyRecognition.click();
  await expect
    .poll(async () => (await persistedReviewContent(page))?.text?.fragments.length)
    .toBe(1);
  await dialog.locator('[data-review-header-track="text"] [data-review-track-select]').click();
  const document = dialog.locator('[data-ui="gallery.videoReview.textDocument"]');
  await document
    .getByRole('button', { name: label('gallery.videoReview.textViewList'), exact: true })
    .click();
  await document.locator('[data-text-open]').click();
  const phrase = dialog.locator('[data-ui="gallery.videoReview.textPhraseDrawer"]');
  const text = phrase.getByRole('textbox', {
    name: label('gallery.videoReview.speechText'),
    exact: true,
  });
  await text.fill('Corrected recognition for the shared editor journey.');
  await text.press('Tab');
  await expect
    .poll(async () => (await persistedReviewContent(page))?.text?.fragments[0]?.text)
    .toBe('Corrected recognition for the shared editor journey.');
  const hide = phrase.getByRole('button', {
    name: label('gallery.videoReview.hideFromVideo'),
    exact: true,
  });
  if (await hide.isVisible()) await hide.click();
  await expect
    .poll(async () => (await persistedReviewContent(page))?.text?.fragments[0]?.showInVideo)
    .toBe(false);
  const corrected = (await persistedReviewContent(page))!;
  expect(corrected.text!.fragments[0]!.text).toBe(
    'Corrected recognition for the shared editor journey.'
  );
  await command('gallery.videoReview.textRewriteTitle').click();
  const rewrite = dialog.locator('[data-ui="gallery.videoReview.textRewrite"]');
  await rewrite
    .getByRole('textbox', { name: label('gallery.videoReview.textRewritePrompt'), exact: true })
    .fill('Keep the meaning and simplify the wording.');
  await rewrite
    .getByRole('button', { name: label('gallery.videoReview.textRewriteStart'), exact: true })
    .click();
  const proposed = rewrite.getByRole('textbox', {
    name: label('gallery.videoReview.textRewriteResult').replace('{index}', '1'),
    exact: true,
  });
  await expect(proposed).toHaveValue(`AI: ${corrected.text!.fragments[0]!.text}`);
  expect((await persistedReviewContent(page))!.text).toEqual(corrected.text);
  const replace = rewrite.getByRole('button', {
    name: label('gallery.videoReview.textRewriteReplace'),
    exact: true,
  });
  await replace.scrollIntoViewIfNeeded();
  await checkInspectorPaintedFont(page, proposed, 'input');
  await page.screenshot({
    path: outputPath('gallery-created-speech-rewrite.png'),
    fullPage: false,
  });
  await replace.click();
  await expect(rewrite).toContainText(label('gallery.videoReview.textRewriteApplied'));
  await command('gallery.videoReview.textVoiceBack').click();
  await command('gallery.videoReview.speechGenerate').click();
  const voice = dialog.locator('[data-ui="gallery.videoReview.textVoice"]');
  await chooseInspectorValue(page, voice, label('gallery.videoReview.speechFormat'), 'WAV');
  await dialog
    .locator('[data-ui="gallery.videoReview.textOperationDrawer"]')
    .getByRole('button', { name: label('gallery.videoReview.speechGenerate'), exact: true })
    .click();
  await voice
    .getByRole('button', { name: label('gallery.videoReview.speechConsentContinue'), exact: true })
    .click();
  const preview = voice.locator('audio');
  await expect(preview).toHaveCount(1);
  await expect.poll(() => preview.evaluate((element) => element.duration)).toBe(1);
  expect((await persistedReviewContent(page))!.audio.voiceover).toHaveLength(0);
  await preview.evaluate((element) => element.play());
  await expect.poll(() => preview.evaluate((element) => element.currentTime)).toBeGreaterThan(0);
  await preview.evaluate((element) => element.pause());
  const applyVoice = voice.getByRole('button', {
    name: label('gallery.videoReview.speechApply'),
    exact: true,
  });
  await applyVoice.scrollIntoViewIfNeeded();
  await page.screenshot({ path: outputPath('gallery-created-speech-apply.png'), fullPage: false });
  await applyVoice.click();
  await expect
    .poll(async () => (await persistedReviewContent(page))?.audio.voiceover.length)
    .toBe(1);
  const accepted = (await persistedReviewContent(page))!;
  const take = accepted.audio.voiceover[0]!;
  expect(take.textSnapshot?.text).toBe(`AI: ${corrected.text!.fragments[0]!.text}`);
  expect(take.sourceAnchor?.length).toBeGreaterThan(0);
  expect(accepted.text!.fragments[0]!.showInVideo).toBe(false);
  const requests: unknown = await page.evaluate(() => Reflect.get(window, 'speechFixtureRequests'));
  expect(requests).toEqual([
    { operation: 'transcription' },
    { operation: 'input', inputBytes: expect.any(Number), wav: true },
    { operation: 'speech', text: take.textSnapshot!.text },
  ]);
  const rewrites = await textRewriteRequests(page);
  expect(rewrites).toHaveLength(1);
  expect(rewrites[0]!.context.fragments[0]!.text).toBe(corrected.text!.fragments[0]!.text);
  await writeFile(
    outputPath('gallery-created-speech.json'),
    JSON.stringify({ accepted, requests, rewrites })
  );
  await command('gallery.videoReview.textVoiceBack').click();
  return { take, fragment: accepted.text!.fragments[0]! };
}

async function configureGallerySpatialDetails(page: Page, dialog: Locator, label: InspectorLabel) {
  await dialog
    .locator('[data-ui="gallery.videoReview.spatialTools"]')
    .getByRole('button', { name: label('gallery.videoReview.spatialToolFocus'), exact: true })
    .click();
  for (const [key, value] of [
    ['gallery.videoReview.depthStrength', '55'],
    ['gallery.videoReview.depthSoftness', '35'],
  ] as const) {
    const input = numericControl(dialog, label(key));
    await (await openNumericControl(dialog, label(key))).fill(value);
    await input.press('Enter');
  }
  for (const phase of ['enter', 'exit'] as const) {
    const blur = dialog.locator(
      `[data-ui="gallery.videoReview.motionBlurSettings"][data-phase="${phase}"]`
    );
    if (!(await blur.isVisible()))
      await dialog
        .getByRole('heading', {
          name: label('videoEditor.sidebar.inspectorGroupAnimation'),
          exact: true,
        })
        .click();
    await blur
      .getByRole('switch', { name: label('gallery.videoReview.motionBlur'), exact: true })
      .click();
    const strength = numericControl(blur, label('gallery.videoReview.motionBlurStrength'));
    await (
      await openNumericControl(blur, label('gallery.videoReview.motionBlurStrength'))
    ).fill('65');
    await strength.press('Enter');
    await checkInspectorPaintedFont(page, strength, `gallery-resource-motion-blur-${phase}`);
  }
}

const baseCase = {
  viewport: PRIMARY_BROWSER_VIEWPORTS[0]!,
  format: 'WEBM',
  locale: 'en',
  theme: 'light',
  crop: false,
  spatial: false,
  spatialDetails: false,
  accent: false,
  grouped: false,
  spotlight: false,
  spotlightEffect: 'dim',
  galleryCut: 'none',
  bookends: false,
  activeIntro: false,
  fractionalVideo: false,
  fractionalMain: false,
  heldExposure: false,
  lateExposureEnd: false,
  emptyMedia: false,
  resultVoice: false,
} as const;

for (const {
  viewport,
  format,
  locale,
  theme,
  crop,
  spatial,
  spatialDetails,
  accent,
  grouped,
  spotlight,
  spotlightEffect,
  galleryCut,
  bookends,
  activeIntro,
  fractionalVideo,
  fractionalMain,
  heldExposure,
  lateExposureEnd,
  emptyMedia,
  resultVoice,
} of [
  { ...baseCase, resultVoice: true },
  {
    ...baseCase,
    viewport: PRIMARY_BROWSER_VIEWPORTS[1]!,
    format: 'MP4',
    locale: 'ru',
    theme: 'dark',
    resultVoice: true,
  },
  { ...baseCase, accent: true },
  { ...baseCase, bookends: true, heldExposure: true, emptyMedia: true },
  {
    ...baseCase,
    viewport: PRIMARY_BROWSER_VIEWPORTS[1]!,
    format: 'MP4',
    locale: 'ru',
    theme: 'dark',
    bookends: true,
    heldExposure: true,
    emptyMedia: true,
  },
  { ...baseCase, bookends: true, heldExposure: true },
  { ...baseCase, bookends: true, heldExposure: true, lateExposureEnd: true },
  {
    ...baseCase,
    viewport: PRIMARY_BROWSER_VIEWPORTS[1]!,
    format: 'MP4',
    locale: 'ru',
    theme: 'dark',
    bookends: true,
    heldExposure: true,
    lateExposureEnd: true,
  },
  {
    ...baseCase,
    viewport: PRIMARY_BROWSER_VIEWPORTS[1]!,
    format: 'MP4',
    locale: 'ru',
    theme: 'dark',
    bookends: true,
    heldExposure: true,
  },
  {
    ...baseCase,
    crop: true,
    accent: true,
    galleryCut: 'dissolve',
    bookends: true,
    fractionalVideo: true,
    fractionalMain: true,
  },
  {
    ...baseCase,
    viewport: PRIMARY_BROWSER_VIEWPORTS[1]!,
    format: 'MP4',
    locale: 'ru',
    theme: 'dark',
    crop: true,
    accent: true,
    galleryCut: 'fade-black',
    bookends: true,
    fractionalVideo: true,
    fractionalMain: true,
  },
  {
    ...baseCase,
    crop: true,
    accent: true,
    galleryCut: 'dissolve',
    bookends: true,
    fractionalVideo: true,
  },
  {
    ...baseCase,
    viewport: PRIMARY_BROWSER_VIEWPORTS[1]!,
    format: 'MP4',
    locale: 'ru',
    theme: 'dark',
    crop: true,
    accent: true,
    galleryCut: 'fade-black',
    bookends: true,
    fractionalVideo: true,
  },
  {
    ...baseCase,
    crop: true,
    accent: true,
    galleryCut: 'dissolve',
    bookends: true,
    activeIntro: true,
  },
  { ...baseCase, crop: true, accent: true, galleryCut: 'dissolve', bookends: true },
  {
    ...baseCase,
    viewport: PRIMARY_BROWSER_VIEWPORTS[1]!,
    format: 'MP4',
    locale: 'ru',
    theme: 'dark',
    crop: true,
    accent: true,
    galleryCut: 'fade-black',
    bookends: true,
  },
  {
    ...baseCase,
    viewport: PRIMARY_BROWSER_VIEWPORTS[1]!,
    format: 'MP4',
    locale: 'ru',
    theme: 'dark',
    crop: true,
    accent: true,
    galleryCut: 'fade-black',
    bookends: true,
    activeIntro: true,
  },
  {
    ...baseCase,
    viewport: PRIMARY_BROWSER_VIEWPORTS[1]!,
    format: 'MP4',
    locale: 'ru',
    theme: 'dark',
  },
  { ...baseCase, crop: true },
  { ...baseCase, crop: true, spatial: true, spatialDetails: true },
  { ...baseCase, crop: true, accent: true },
  {
    ...baseCase,
    viewport: PRIMARY_BROWSER_VIEWPORTS[1]!,
    format: 'MP4',
    locale: 'ru',
    theme: 'dark',
    crop: true,
    spatial: true,
    accent: true,
  },
  { ...baseCase, crop: true, spotlight: true, accent: true },
  { ...baseCase, crop: true, spotlight: true, accent: true, grouped: true },
  {
    ...baseCase,
    viewport: PRIMARY_BROWSER_VIEWPORTS[1]!,
    format: 'MP4',
    locale: 'ru',
    theme: 'dark',
    crop: true,
    spatial: true,
    spotlight: true,
    accent: true,
    grouped: true,
  },
  {
    ...baseCase,
    crop: true,
    spotlight: true,
    spotlightEffect: 'blur',
    accent: true,
    grouped: true,
  },
  { ...baseCase, crop: true, spatial: true, spotlight: true, accent: true },
  { ...baseCase, crop: true, spotlight: true, spotlightEffect: 'blur', accent: true },
  {
    ...baseCase,
    viewport: PRIMARY_BROWSER_VIEWPORTS[1]!,
    format: 'MP4',
    locale: 'ru',
    theme: 'dark',
    crop: true,
    spotlight: true,
    accent: true,
  },
  { ...baseCase, crop: true, accent: true, galleryCut: 'dissolve' },
  {
    ...baseCase,
    viewport: PRIMARY_BROWSER_VIEWPORTS[1]!,
    format: 'MP4',
    locale: 'ru',
    theme: 'dark',
    crop: true,
    spatial: true,
    spatialDetails: true,
    accent: true,
    galleryCut: 'fade-black',
  },
] as const) {
  test(
    `resource-bearing Gallery annotations remain editable after reopening ` +
      `${viewport.name} ${locale}${crop ? ' crop-header' : ''}` +
      `${spatial ? ' 3D' : ''}` +
      `${accent && !grouped ? ' accent' : ''}` +
      `${spotlight ? ` spotlight-${spotlightEffect}` : ''}` +
      `${galleryCut === 'none' ? '' : ` gallery-cut-${galleryCut}`}` +
      `${bookends ? ' gallery-bookends' : ''}${activeIntro ? ' active-intro' : ''}` +
      `${fractionalVideo ? ' fractional-video' : ''}${fractionalMain ? ' fractional-main' : ''}` +
      `${heldExposure ? ' held-exposure' : ''}${lateExposureEnd ? ' late-end' : ''}` +
      `${emptyMedia ? ' empty-media' : ''}${resultVoice ? ' result-voice' : ''}` +
      `${spatialDetails ? ' spatial-details speech-created' : ''}`,
    async ({ page }, info) => {
      test.setTimeout(240000);
      page.setDefaultTimeout(15000);
      await page.setViewportSize({ ...viewport.size });
      const host = await startHostServer();
      await page.emulateMedia({ colorScheme: theme });
      const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
      const title = 'Retained SVG annotation';
      const outroFixture =
        activeIntro || fractionalVideo ? 'review-cut-vfr-audio.webm' : 'review-cut-vfr.webm';
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      try {
        await applyHarnessBootstrap(page, {
          preserveMediaLibrary: true,
          storage: {
            'sniptale-locale-preference': locale,
            'sniptale-theme-preference': theme,
          },
          ...(spatialDetails
            ? {
                runtimeResponses: {
                  AI_SETTINGS_QUERY: textModelResponse,
                  AI_SETTINGS_MUTATION: { success: true },
                  REQUEST_LLM_SESSION: { success: true, token: 'fixture-review-text-token' },
                },
              }
            : {}),
        });
        await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${theme}`);
        await page.locator('[data-ui="gallery.page.root"]').waitFor();
        await seedReviewVideo(page, 'review-vp8-opus.webm', {
          width: 160,
          height: 90,
          duration: 12,
        });
        const source = await resourceAnnotationSource(
          title,
          heldExposure,
          spatialDetails,
          accent && !grouped
        );
        const admitted = parseAnimationTemplateSource(source);
        expect(admitted.diagnostics).toEqual([]);
        expect(admitted.ok).toBe(true);
        await page.goto(
          `${host.origin}${SETTINGS_HARNESS_PATH}?section=video-effects&theme=${theme}`
        );
        const chooser = page.waitForEvent('filechooser');
        await page
          .locator('[data-ui="settings.video-effects"]')
          .getByRole('button', {
            name: label('videoEditor.effectsLibrary.importMany'),
            exact: true,
          })
          .click();
        await (
          await chooser
        ).setFiles({
          name: 'transfer-mark.sniptale-animation.json',
          mimeType: 'application/json',
          buffer: Buffer.from(source),
        });
        await expect(
          page.locator('[data-settings-collection-item]').filter({ hasText: title })
        ).toBeVisible();
        await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${theme}`);
        await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
        await page.locator('[data-ui="gallery.videoReview.enter"]').click();
        const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
        const button = (key: Parameters<typeof translate>[0]) =>
          dialog.getByRole('button', { name: label(key), exact: true });
        await button('gallery.videoReview.advancedEditing').click();
        await expect
          .poll(() => new URL(page.url()).searchParams.get('mediaId'))
          .toMatch(/^recording:quick-project:/);
        const aggregate = new URL(page.url()).searchParams.get('mediaId')!;
        const sourceTab = async (key: Parameters<typeof translate>[0]) => {
          await dialog
            .locator('[data-review-header-track="source"] [data-review-track-select]')
            .click();
          await dialog.getByRole('tab', { name: label(key), exact: true }).click();
        };
        if (crop) {
          // Open a project that already has an outer crop. New projects use clip placement.
          const legacyUrl = page.url();
          const legacyId = new URL(legacyUrl).searchParams.get('mediaId')!;
          await page.goto(host.origin + GALLERY_HARNESS_PATH);
          const project = (await readNativeReviewWorkspace(page, legacyId))!;
          const { width, height } = project.source;
          const before = replayReviewHistory(
            project.history,
            project.cursor,
            project.source,
            reviewDocumentBaseline(project)
          ).advancedContent;
          const after = {
            ...before,
            canvas: { width, height, crop: { x: 0, y: 0, width: 1, height: 1 } },
          };
          const history = [
            ...project.history.slice(0, project.cursor),
            {
              id: 'legacy-crop',
              target: 'advancedContent' as const,
              at: Date.now(),
              before,
              after,
            },
          ];
          await seedNativeReviewWorkspace(page, {
            ...project,
            revision: project.revision + 1,
            history,
            cursor: history.length,
          });
          await page.goto(legacyUrl);
          await expect(dialog).toBeVisible();
          await dialog.locator('[data-ui="gallery.videoReview.previewSettings"]').click();
          await dialog
            .locator('[data-ui="gallery.videoReview.projectWorkspace"]')
            .getByRole('tab', { name: label('gallery.videoReview.canvas'), exact: true })
            .click();
          await chooseInspectorValue(
            page,
            dialog,
            label('gallery.videoReview.framingCanvasCrop'),
            label('gallery.videoReview.sourceCropEnable')
          );
          await button('gallery.videoReview.sourceCropEdit').click();
          const size = await openNumericControl(
            dialog,
            label('gallery.videoReview.sourceCropSize')
          );
          await size.fill('80');
          await size.press('Enter');
          await button('gallery.videoReview.sourceCropApply').click();
          await dialog
            .locator('[data-review-header-track="style"] [data-review-track-select]')
            .click();
          const track = dialog.locator('[data-ui="gallery.videoReview.trackWorkspace"]');
          await track
            .getByRole('tab', { name: label('gallery.videoReview.styleHeader'), exact: true })
            .click();
          await chooseInspectorValue(
            page,
            track.locator('[data-track-panel="header"]'),
            label('windowHeader.type'),
            label('windowHeader.browser')
          );
        }
        if (spotlight) {
          for (const start of [0, 6]) {
            const ruler = dialog.locator('[data-ui="gallery.videoReview.ruler"]');
            await ruler.scrollIntoViewIfNeeded();
            const box = (await ruler.boundingBox())!;
            const duration = Number(
              await dialog
                .locator('[data-ui="gallery.videoReview.timePlane"]')
                .getAttribute('aria-valuemax')
            );
            await page.mouse.click(box.x + (box.width * start) / duration + 0.1, box.y + 10);
            await addReviewFocus(page, locale);
            await dialog
              .getByRole('complementary')
              .getByRole('button', {
                name: label('gallery.videoReview.focusSpotlight'),
                exact: true,
              })
              .click();
            await chooseInspectorValue(
              page,
              dialog,
              label('gallery.videoReview.focusOutside'),
              label(
                spotlightEffect === 'blur'
                  ? 'gallery.videoReview.focusBlur'
                  : 'gallery.videoReview.focusDim'
              )
            );
            if (
              !(await dialog
                .getByRole('textbox', {
                  name: label('gallery.videoReview.focusAreaWidth'),
                  exact: true,
                })
                .isVisible())
            )
              await dialog
                .getByRole('heading', {
                  name: label('gallery.videoReview.preciseArea'),
                  exact: true,
                })
                .click();
            for (const key of [
              'gallery.videoReview.focusAreaWidth',
              'gallery.videoReview.focusAreaHeight',
            ] as const) {
              const input = numericControl(dialog, label(key));
              await (await openNumericControl(dialog, label(key))).fill('10');
              await input.press('Enter');
            }
          }
        }
        if (spatial) {
          const ruler = dialog.locator('[data-ui="gallery.videoReview.ruler"]');
          await ruler.scrollIntoViewIfNeeded();
          const box = (await ruler.boundingBox())!;
          await page.mouse.click(box.x + 0.1, box.y + 10);
          await addReviewFocus(page, locale);
          await dialog
            .locator('[data-ui="gallery.videoReview.spatialTools"]')
            .getByRole('button', {
              name: label('gallery.videoReview.spatialToolTilt'),
              exact: true,
            })
            .click();
          const tilt = dialog.getByRole('textbox', {
            name: label('gallery.videoReview.perspectiveY'),
            exact: true,
          });
          await tilt.fill('25');
          await tilt.press('Enter');
          if (spatialDetails) await configureGallerySpatialDetails(page, dialog, label);
        }
        const addAnnotation = async (start: number, end: number) => {
          await dialog
            .locator('[data-review-header-track="annotationEffects"] [data-review-track-select]')
            .click();
          await selectRulerInterval(page, start, end);
          await button('gallery.videoReview.annotationEffectsAdd').click();
          const drawer = dialog.locator('[data-ui="gallery.videoReview.presetDrawer"]');
          await drawer.getByRole('button', { name: title, exact: true }).dblclick();
          await expect(drawer).toBeHidden();
        };
        await addAnnotation(1, 5);
        await addAnnotation(6, 10);
        await expect(dialog.locator('[data-annotation-effect-id]')).toHaveCount(2);
        await page.keyboard.press('v');
        await dialog.locator('[data-annotation-effect-id]').last().click();
        const attachment = button('gallery.videoReview.annotationAttachment');
        if (!(await attachment.isVisible()))
          await dialog
            .getByRole('tab', {
              name: label('gallery.videoReview.annotationPlacement'),
              exact: true,
            })
            .click();
        await attachment.click();
        await page
          .getByRole('option', {
            name: label('gallery.videoReview.annotationViewportAttachment'),
            exact: true,
          })
          .click();
        await addAnnotation(0.1, 0.6);
        await expect(dialog.locator('[data-annotation-effect-id]')).toHaveCount(3);
        if (spatialDetails)
          await createGallerySpeech(page, dialog, label, (name) => info.outputPath(name));
        await dialog
          .locator('[data-review-header-track="source"] [data-review-track-select]')
          .click();
        const plane = dialog.locator('[data-ui="gallery.videoReview.timePlane"]');
        const sourceDuration = Number(await plane.getAttribute('aria-valuemax'));
        const cutStart = bookends ? 0.03 : 0.05;
        const cutEnd = bookends ? sourceDuration - (fractionalMain ? 11.21 : 11.2) + cutStart : 0.8;
        await selectRulerInterval(page, cutStart, cutEnd);
        await button('gallery.videoReview.cutMode').click();
        await expect(dialog.locator('[data-ui="gallery.videoReview.editBlock"]')).toHaveCount(1);
        if (bookends) {
          await sourceTab('gallery.videoReview.presentation');
          const presentation = dialog.locator(
            '[data-ui="gallery.videoReview.presentationInspector"]'
          );
          const intro = presentation.locator(
            `section[aria-label="${label('gallery.videoReview.presentationIntro')}"]`
          );
          await intro
            .getByRole('button', {
              name: label('gallery.videoReview.presentationBookend'),
              exact: true,
            })
            .click();
          const image = await page.evaluate(() => {
            const canvas = document.createElement('canvas');
            canvas.width = 32;
            canvas.height = 16;
            const context = canvas.getContext('2d')!;
            context.fillStyle = '#ff0000';
            context.fillRect(0, 0, 32, 16);
            return canvas.toDataURL('image/png').split(',')[1]!;
          });
          const card = page.waitForEvent('filechooser');
          await intro
            .getByRole('button', {
              name: label('gallery.videoReview.presentationComputer'),
              exact: true,
            })
            .click();
          await (
            await card
          ).setFiles({
            name: 'retained-opening.png',
            mimeType: 'image/png',
            buffer: Buffer.from(image, 'base64'),
          });
          await expect(presentation).toHaveAttribute('aria-busy', 'false');
          if (activeIntro) {
            const duration = intro
              .locator('[data-ui="shared.ui.presentation-media-fields"]')
              .getByRole('textbox', {
                name: label('gallery.videoReview.presentationDuration'),
                exact: true,
              });
            await duration.fill('0.15');
            await duration.press('Enter');
            await chooseInspectorValue(
              page,
              intro,
              label('gallery.videoReview.presentationJoinIntro'),
              label(
                format === 'WEBM'
                  ? 'gallery.videoReview.cutDissolve'
                  : 'gallery.videoReview.cutFadeColor'
              )
            );
          } else if (!fractionalVideo) {
            await intro
              .getByRole('button', {
                name: label('gallery.videoReview.presentationNoEffect'),
                exact: true,
              })
              .click();
          }
          if (fractionalVideo) {
            await expect
              .poll(async () => (await persistedReviewContent(page))?.presentation?.intro.mode)
              .toBe('image');
            await expect(
              dialog.locator('[data-ui="autosave-control"] button').first()
            ).toHaveAttribute(
              'aria-label',
              `${label('editor.documentActions.autosaveTitle')}: ${label('common.states.saved')}`
            );
            await page.goto(
              `${host.origin}${GALLERY_HARNESS_PATH}?mediaId=${encodeURIComponent(aggregate)}&mode=edit&theme=${theme}`
            );
            await sourceTab('gallery.videoReview.presentation');
            await expect(intro).toContainText('retained-opening.png');
            const movie = page.waitForEvent('filechooser');
            await intro
              .getByRole('button', {
                name: label('gallery.videoReview.presentationComputer'),
                exact: true,
              })
              .click();
            await (await movie).setFiles(`tooling/test/e2e/fixtures/${outroFixture}`);
            await expect(presentation).toHaveAttribute('aria-busy', 'false');
            const trim = intro.getByRole('textbox', {
              name: label('gallery.videoReview.presentationTrimEnd'),
              exact: true,
            });
            if (!(await trim.isVisible()))
              await intro
                .locator('summary')
                .filter({ hasText: label('gallery.videoReview.presentationTrim') })
                .click();
            await trim.fill('0.15');
            await trim.press('Enter');
            await expect
              .poll(async () => {
                const workspace = (await readNativeReviewWorkspace(page, aggregate))!;
                return replayReviewHistory(
                  workspace.history,
                  workspace.cursor,
                  workspace.source,
                  reviewDocumentBaseline(workspace)
                ).advancedContent.presentation?.intro.video?.trim.end;
              })
              .toBe(0.15);
          }
          await presentation
            .getByRole('tab', { name: label('gallery.videoReview.presentationOutro'), exact: true })
            .click();
          const outro = presentation.locator(
            `section[aria-label="${label('gallery.videoReview.presentationOutro')}"]`
          );
          if (activeIntro) {
            await outro
              .getByRole('button', {
                name: label('gallery.videoReview.presentationFadeOut'),
                exact: true,
              })
              .click();
            const plain = outro.locator('[data-ui="shared.ui.presentation-fade-fields"]');
            const duration = plain.getByRole('textbox', {
              name: label('gallery.videoReview.presentationDuration'),
              exact: true,
            });
            await duration.fill('0.7');
            await duration.press('Enter');
          }
          await outro
            .getByRole('button', {
              name: label('gallery.videoReview.presentationBookend'),
              exact: true,
            })
            .click();
          const movie = page.waitForEvent('filechooser');
          await outro
            .getByRole('button', {
              name: label('gallery.videoReview.presentationComputer'),
              exact: true,
            })
            .click();
          await (await movie).setFiles(`tooling/test/e2e/fixtures/${outroFixture}`);
          await expect(presentation).toHaveAttribute('aria-busy', 'false');
          const trim = outro.getByRole('textbox', {
            name: label('gallery.videoReview.presentationTrimEnd'),
            exact: true,
          });
          if (!(await trim.isVisible()))
            await outro
              .locator('summary')
              .filter({ hasText: label('gallery.videoReview.presentationTrim') })
              .click();
          await trim.fill('1');
          await trim.press('Enter');
          if (activeIntro) {
            const gain = outro.getByRole('textbox', {
              name: label('gallery.videoReview.presentationVolume'),
              exact: true,
            });
            await gain.fill('70');
            await gain.press('Enter');
          }
          await expect
            .poll(async () => {
              const workspace = (await readNativeReviewWorkspace(page, aggregate))!;
              const content = replayReviewHistory(
                workspace.history,
                workspace.cursor,
                workspace.source,
                reviewDocumentBaseline(workspace)
              ).advancedContent;
              return content.presentation?.outro.video?.trim.end;
            })
            .toBe(1);
          if (activeIntro) {
            await presentation
              .getByRole('tab', {
                name: label('gallery.videoReview.presentationIntro'),
                exact: true,
              })
              .click();
            const duration = intro
              .locator('[data-ui="shared.ui.presentation-media-fields"]')
              .getByRole('textbox', {
                name: label('gallery.videoReview.presentationDuration'),
                exact: true,
              });
            await duration.fill('0.1');
            await duration.press('Enter');
          }
          await page.screenshot({ path: info.outputPath('gallery-bookends.png'), fullPage: false });
          await page.keyboard.press('v');
          await dialog.locator('[data-ui="gallery.videoReview.editBlock"]').first().click();
        }
        if (heldExposure) {
          await expect(
            dialog.locator('[data-ui="autosave-control"] button').first()
          ).toHaveAttribute(
            'aria-label',
            `${label('editor.documentActions.autosaveTitle')}: ${label('common.states.saved')}`
          );
          await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${theme}`);
          const stored = (await readNativeReviewWorkspace(page, aggregate))!;
          const document = replayReviewHistory(
            stored.history,
            stored.cursor,
            stored.source,
            reviewDocumentBaseline(stored)
          );
          const mainDuration = emptyMedia ? 1.1955 : 1.198;
          const sourceEnd = stored.source.duration;
          const cutEnd = sourceEnd - 1.198 + 0.03;
          document.edits = [
            {
              id: 'held-main-cut',
              kind: 'cut',
              start: 0.03,
              end: cutEnd,
              requestedStart: 0.03,
              requestedEnd: cutEnd,
            },
          ];
          if (emptyMedia)
            document.edits.push({
              id: 'last-subframe-speed',
              kind: 'speed',
              start: sourceEnd - 0.005,
              end: sourceEnd,
              requestedStart: sourceEnd - 0.005,
              requestedEnd: sourceEnd,
              rate: 2,
              audio: 'speed',
            });
          document.advancedContent.audio.voiceoverSegments = buildReviewTimeMap(
            sourceEnd,
            document.edits
          );
          for (const [
            i,
            annotation,
          ] of document.advancedContent.annotationEffects!.instances.entries()) {
            if (i > 1) continue;
            annotation.start = 0;
            annotation.end = sourceEnd - (lateExposureEnd ? 0.005 : 0);
            annotation.transform = {
              x: i === 0 ? 0.1 : 0.65,
              y: i === 0 ? 0.1 : 0.65,
              width: 0.2,
              height: 0.2,
              rotation: 0,
            };
          }
          document.advancedContent.zoom = {
            enabled: true,
            regions: [
              {
                ...createQuickEditZoomRegion({
                  id: 'held-camera',
                  at: mainDuration - 0.8,
                  duration: 0.8,
                  sourceAnchor: { start: sourceEnd - 0.8, end: sourceEnd },
                }),
                transform: { scale: 3, centerX: 0.7, centerY: 0.3 },
                followCursor: false,
                enter: { type: 'none', duration: 0 },
                exit: { type: 'linear', duration: 0.8 },
                motionBlur: { exit: { enabled: true, strength: 1 } },
              },
            ],
          };
          const presentation = document.advancedContent.presentation!;
          presentation.intro.mode = 'none';
          presentation.outro.mode = 'none';
          presentation.introControl!.mode = 'none';
          presentation.outroControl!.mode = 'none';
          delete presentation.introTransition;
          delete presentation.outroTransition;
          const reopen = async () => {
            const inspected = inspectVideoWorkspace({
              ...stored,
              formatVersion: stored.project ? 4 : 2,
              baseline: document,
              history: [],
              cursor: 0,
              revision: stored.revision + 1,
              updatedAt: Date.now(),
              advanced: {
                ...document.advancedContent,
                ui: {
                  ...stored.advanced.ui,
                  mode: 'advanced',
                  tracks: { ...stored.advanced.ui.tracks, zoom: true },
                },
              },
            });
            const fixture = inspected.workspace;
            if (!fixture)
              throw new Error(
                `Invalid held exposure Gallery workspace: ${JSON.stringify(inspected.failure)}`
              );
            await replaceNativeReviewWorkspace(page, aggregate, fixture);
            await page.goto(
              `${host.origin}${GALLERY_HARNESS_PATH}?mediaId=${encodeURIComponent(aggregate)}&mode=edit&theme=${theme}`
            );
            await expect(dialog).toBeVisible();
            await expect(dialog.locator('[data-ui="gallery.videoReview.timePlane"]')).toBeVisible();
            const accepted = (await readNativeReviewWorkspace(page, aggregate))!;
            expect(accepted.effectSnapshots).toEqual(fixture.effectSnapshots);
            return accepted;
          };
          const reference = await reopen();
          presentation.intro.mode = 'image';
          presentation.intro.image!.duration = emptyMedia ? 0.15 : 0.14;
          presentation.introControl!.mode = 'media';
          presentation.introControl!.media.enabled = false;
          const sequence = planReviewPresentationSequence({
            settings: presentation,
            mainDuration,
            fragmentOffset: 0,
            includeBookends: true,
            rate: { numerator: 30, denominator: 1 },
          });
          if (!sequence.ok) throw new Error('Missing held exposure sequence');
          const main = sequence.plan.segments.find(({ name }) => name === 'main')!;
          const last = (sequence.plan.candidateCount - 1) / 30;
          if (emptyMedia) expect(last - main.startTick / 30).toBeLessThan(mainDuration);
          else expect(last - main.startTick / 30).toBeGreaterThanOrEqual(mainDuration);
          await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${theme}`);
          const project = await reopen();
          expect(project.effectSnapshots).toEqual(reference.effectSnapshots);
          const resources = checkedAnimationResources(project.effectSnapshots![0]!);
          expect(resources).toHaveLength(1);
          expect(resources[0]!.mimeType).toBe('image/png');
          expect(resources[0]!.byteLength).toBeGreaterThan(0);
          expect(errors).toEqual([]);
          return;
        }
        if (galleryCut !== 'none') {
          const settings = dialog.locator('[data-ui="gallery.videoReview.cutTransition"]');
          if (!(await settings.isVisible()))
            await dialog
              .locator('summary')
              .filter({ hasText: label('gallery.videoReview.cutTransition') })
              .click();
          await settings
            .getByRole('button', { name: label('gallery.videoReview.cutTransition'), exact: true })
            .click();
          await dialog
            .locator('[data-ui="gallery.videoReview.presetDrawer"]')
            .getByRole('button', {
              name: label(
                galleryCut === 'dissolve'
                  ? 'gallery.videoReview.cutDissolve'
                  : 'gallery.videoReview.cutFadeColor'
              ),
              exact: true,
            })
            .dblclick();
        }
        await expect
          .poll(
            async () => (await readNativeReviewWorkspace(page, aggregate))?.effectSnapshots?.length
          )
          .toBe(1);
        if (activeIntro) {
          await sourceTab('gallery.videoReview.watermark');
          const watermark = dialog.locator('[data-ui="gallery.videoReview.watermarkInspector"]');
          await chooseInspectorValue(
            page,
            watermark,
            label('gallery.videoReview.watermark'),
            label('gallery.videoReview.watermarkImage')
          );
          const logo = await page.evaluate(() => {
            const canvas = document.createElement('canvas');
            canvas.width = 32;
            canvas.height = 32;
            const context = canvas.getContext('2d')!;
            context.fillStyle = '#ffff00';
            context.fillRect(0, 0, 32, 32);
            return canvas.toDataURL('image/png').split(',')[1]!;
          });
          await watermark.locator('input[type="file"]').setInputFiles({
            name: 'source-watermark.png',
            mimeType: 'image/png',
            buffer: Buffer.from(logo, 'base64'),
          });
          await expect(watermark).toHaveAttribute('aria-busy', 'false');
          const size = watermark.getByRole('textbox', {
            name: label('gallery.videoReview.watermarkSize'),
            exact: true,
          });
          await size.fill('20');
          await size.press('Enter');
          await watermark
            .locator('[data-ui="watermark.anchors"]')
            .getByRole('button', {
              name: label('gallery.videoReview.watermarkAnchor_bottom-left'),
              exact: true,
            })
            .click();
          const presentationCategory = dialog
            .locator('[data-ui="gallery.videoReview.inspectorCategories"] nav')
            .getByRole('button', { name: label('gallery.videoReview.presentation'), exact: true });
          if (await presentationCategory.count()) await presentationCategory.click();
          await button('gallery.videoReview.presentationPreviewJoinIntro').click();
          const preview = page.locator('[data-ui="gallery.videoReview.presentationPreview"]');
          const clip = preview.locator('video');
          await expect(clip).toBeVisible({ timeout: 45_000 });
          await expect
            .poll(() => clip.evaluate((video: HTMLVideoElement) => video.readyState))
            .toBeGreaterThanOrEqual(4);
          await clip.evaluate(async (video: HTMLVideoElement) => {
            await video.play();
            video.pause();
            video.currentTime = 0.001;
          });
          await expect
            .poll(() =>
              clip.evaluate((video: HTMLVideoElement) => !video.seeking && video.readyState >= 2)
            )
            .toBe(true);
          const reference = await clip.evaluate((video: HTMLVideoElement) => {
            const canvas = document.createElement('canvas');
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            const context = canvas.getContext('2d')!;
            context.drawImage(video, 0, 0);
            return {
              width: canvas.width,
              height: canvas.height,
              time: video.currentTime,
              pixel: Array.from(
                context.getImageData(
                  Math.round((canvas.width * 10) / 160),
                  Math.round((canvas.height * 70) / 100),
                  1,
                  1
                ).data
              ),
            };
          });
          await writeFile(
            info.outputPath('gallery-bookend-watermark-reference.json'),
            JSON.stringify(reference, null, 2)
          );
          for (const [channel, value] of [255, 255, 0].entries())
            expect(Math.abs(reference.pixel[channel]! - value)).toBeLessThanOrEqual(12);
          await page.screenshot({
            path: info.outputPath('gallery-bookend-watermark-reference.png'),
            fullPage: false,
          });
          await page.keyboard.press('Escape');
          await expect(preview).toHaveCount(0);
        }
        if (activeIntro) {
          const saved = async () =>
            expect(dialog.locator('[data-ui="autosave-control"] button').first()).toHaveAttribute(
              'aria-label',
              `${label('editor.documentActions.autosaveTitle')}: ${label('common.states.saved')}`
            );
          await saved();
          const beforeCut = (await readNativeReviewWorkspace(page, aggregate))!;
          await button('gallery.videoReview.cutMode').click();
          const plane = dialog.locator('[data-ui="gallery.videoReview.timePlane"]');
          const lane = plane.locator(
            (await plane.getAttribute('data-active-tool-lane')) === 'source'
              ? '[data-ui="gallery.videoReview.sourceLane"]'
              : '[data-ui="gallery.videoReview.ruler"]'
          );
          await lane.scrollIntoViewIfNeeded();
          const box = (await lane.boundingBox())!;
          const duration = Number(await plane.getAttribute('aria-valuemax'));
          await page.mouse.move(box.x + box.width / duration, box.y + 12);
          await page.mouse.down();
          await page.mouse.move(box.x + (box.width * 11) / duration, box.y + 12, { steps: 8 });
          await page.mouse.up();
          const fields = dialog.locator('[data-ui="gallery.videoReview.editRangeFields"]');
          for (const [key, value] of [
            ['gallery.videoReview.rangeStart', '1'],
            ['gallery.videoReview.rangeEnd', '11'],
          ] as const) {
            const field = numericControl(fields, label(key));
            await (await openNumericControl(fields, label(key))).fill(value);
            await field.press('Enter');
          }
          await saved();
          const cutWorkspace = (await readNativeReviewWorkspace(page, aggregate))!;
          for (let cursor = cutWorkspace.cursor; cursor > beforeCut.cursor; cursor--) {
            await button('gallery.videoReview.undo').click();
            await expect
              .poll(async () => (await readNativeReviewWorkspace(page, aggregate))?.cursor)
              .toBe(cursor - 1);
          }
          await saved();
          const restored = (await readNativeReviewWorkspace(page, aggregate))!;
          expect(
            replayReviewHistory(
              restored.history,
              restored.cursor,
              restored.source,
              reviewDocumentBaseline(restored)
            )
          ).toEqual(
            replayReviewHistory(
              beforeCut.history,
              beforeCut.cursor,
              beforeCut.source,
              reviewDocumentBaseline(beforeCut)
            )
          );
          await sourceTab('gallery.videoReview.canvas');
        }
        if (resultVoice)
          await prepareResultVoiceGalleryFixture(
            page,
            dialog,
            host.origin,
            theme,
            aggregate,
            label,
            (name) => info.outputPath(name)
          );
        await expect(dialog.locator('[data-ui="autosave-control"] button').first()).toHaveAttribute(
          'aria-label',
          `${label('editor.documentActions.autosaveTitle')}: ${label('common.states.saved')}`
        );
        const before = (await readNativeReviewWorkspace(page, aggregate))!;
        await page.reload();
        await expect(dialog.locator('[data-ui="gallery.videoReview.timePlane"]')).toBeVisible();
        const reopened = (await readNativeReviewWorkspace(page, aggregate))!;
        expect(reopened.effectSnapshots).toEqual(before.effectSnapshots);
        expect(reopened.history).toEqual(before.history);
        expect(reopened.cursor).toBe(before.cursor);
        const resources = checkedAnimationResources(reopened.effectSnapshots![0]!);
        expect(resources).toHaveLength(1);
        expect(resources[0]!.mimeType).toBe('image/png');
        expect(resources[0]!.byteLength).toBeGreaterThan(0);
        await page.screenshot({
          path: info.outputPath('annotation-reopened.png'),
          fullPage: false,
        });
        expect(errors).toEqual([]);
      } finally {
        host.server.closeAllConnections();
        await new Promise<void>((resolve) => host.server.close(() => resolve()));
      }
    }
  );
}
