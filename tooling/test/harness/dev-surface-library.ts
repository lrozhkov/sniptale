import { setStoredItems } from './browser-mocks/browser-mocks.shared';
import {
  GALLERY_SAVED_VIEWS_STORAGE_KEY,
  listGallerySavedViews,
  parsePortableGallerySavedViews,
  type GallerySavedView,
  type GallerySavedViewFacetFilters,
  type GallerySavedViewFolder,
  type GallerySavedViewScope,
} from '../../../apps/extension/src/composition/persistence/gallery-saved-views';
import { moveLibraryItemsToTrash } from '../../../apps/extension/src/workflows/media-hub/trash';
import { createVideoThumbnailBlob } from '../../../apps/extension/src/platform/media-utils/video-thumbnails';
import { loadVideoReviewSource } from '../../../apps/extension/src/workflows/video-review/source';
import JSZip from 'jszip';
import { PAGE_PACKAGE_ARCHIVE_PATHS as paths } from '@sniptale/runtime-contracts/page-package';
import { createPagePackageManifestFixture } from '../../../apps/extension/src/features/web-snapshot/manifest.test-support';
import { saveWebSnapshotMediaAsset } from '../../../apps/extension/src/composition/persistence/web-snapshots';
import {
  listMediaLibrary,
  saveScreenshotMediaAsset,
} from '../../../apps/extension/src/composition/persistence/media-library';
import {
  saveImageAggregateCopyFromDocument,
  readImageAggregateOriginalDocument,
} from '../../../apps/extension/src/composition/persistence/image-aggregates';
import { readImageOriginalSource } from '../../../apps/extension/src/composition/persistence/image-workspaces';
import {
  captureEditorHistoryCheckpoint,
  createEditorSnapshotHistory,
  pushEditorSnapshotHistory,
} from '../../../apps/extension/src/editor/controller/history';
import {
  createScenarioProjectRecord,
  listScenarioProjectSummaries,
  saveScenarioExportRecord,
} from '../../../apps/extension/src/composition/persistence/scenario/store/public';
import { saveScenarioCaptureStepToProject } from '../../../apps/extension/src/composition/persistence/scenario/store/capture-step';
import { createScenarioHtmlCapture } from '../../../apps/extension/src/composition/persistence/scenario/export-artifacts';
import { saveVideoWorkspaceSnapshot } from '../../../apps/extension/src/composition/persistence/review-workspaces/store';
import { listVideoWorkspaceSummaries } from '../../../apps/extension/src/composition/persistence/review-workspaces/summaries';
import { importLocalMediaFile } from '../../../apps/extension/src/workflows/media-hub/import-file';

const title = 'Недельный отчёт';
const url = 'https://example.test/reports';
function reportCanvas(view: 'chart' | 'guide' | 'archive') {
  const page = document.createElement('canvas');
  page.width = 960;
  page.height = 540;
  const ctx = page.getContext('2d')!;
  ctx.fillStyle = view === 'chart' ? '#edf1f8' : view === 'guide' ? '#263651' : '#e6f4f0';
  ctx.fillRect(0, 0, 960, 540);
  ctx.fillStyle = view === 'guide' ? '#ffffff' : '#24345d';
  ctx.font = '600 42px sans-serif';
  ctx.fillText(view === 'guide' ? '01   /   Откройте отчёты' : title, 52, 80);
  ctx.fillStyle = '#fff';
  ctx.fillRect(52, 122, 856, 370);
  [98, 180, 145, 204, 238, 156, 273].forEach((value, i) => {
    ctx.fillStyle =
      view === 'chart'
        ? i === 6
          ? '#5e61bd'
          : '#adbfea'
        : view === 'guide'
          ? '#efa981'
          : '#77b3a5';
    ctx.fillRect(100 + 110 * i, 432 - value, 82, value);
    ctx.fillStyle = '#384761';
    ctx.font = '22px sans-serif';
    ctx.fillText(String(value), 120 + i * 110, 418 - value);
  });
  return page;
}

async function makeImage(blob: Blob) {
  const { id } = await saveScreenshotMediaAsset({
    filename: 'Динамика за неделю.png',
    blob,
    storageClass: 'library',
    sourceUrl: url,
    sourceTitle: title,
    tags: ['Отчёты'],
  });
  const original = await readImageAggregateOriginalDocument(id);
  if (!original) throw new Error('Missing demo image');
  const document = { ...original, displayName: 'График для презентации' };
  const stack = createEditorSnapshotHistory(original);
  pushEditorSnapshotHistory({ history: stack, muted: false, exportDocument: () => document });
  const history = captureEditorHistoryCheckpoint(stack);
  if (!history) throw new Error('Missing demo history');
  const observed = await readImageOriginalSource(id, { includeBlob: false });
  await saveImageAggregateCopyFromDocument({
    targetAggregateId: crypto.randomUUID(),
    original: { mediaId: id, generation: observed.sourceGeneration },
    document,
    history,
    previewBlob: blob,
    thumbnailBlob: blob,
  });
}

async function makeGuide(dataUrl: string) {
  const { project } = await createScenarioProjectRecord('Как прочитать отчёт');
  const projectId = project.id;
  const steps = ['Откройте раздел «Отчёты»', 'Сравните значения за неделю'];
  for (const step of steps) {
    await saveScenarioCaptureStepToProject({
      projectId,
      title: step,
      dataUrl,
      captureSurface: 'visible',
      sourceKind: 'manual',
      page: {
        title,
        url,
        viewport: { x: 0, y: 0, width: 960, height: 540 },
        scrollX: 0,
        scrollY: 0,
        devicePixelRatio: 1,
      },
    });
  }
  const html = [
    '<!doctype html><meta charset="utf-8">',
    `<title>${project.name}</title>`,
    `<h1>${project.name}</h1>`,
    `<ol>${steps.map((step) => `<li>${step}</li>`).join('')}</ol>`,
    `<img width="720" src="${dataUrl}" alt="${title}">`,
  ].join('');
  const bytes = new TextEncoder().encode(html);
  const capture = await createScenarioHtmlCapture();
  try {
    await capture.append(bytes);
    const { ref } = await capture.finalize();
    await saveScenarioExportRecord({
      projectId,
      filename: 'Как прочитать отчёт.html',
      size: bytes.length,
      format: 'html',
      html: { mode: 'guide', ref },
    });
  } catch (error) {
    await capture.abort();
    throw error;
  }
}

async function makeArchive(page: HTMLCanvasElement, screenshotBlob: Blob) {
  const zip = new JSZip();
  const thumb = await fetch(page.toDataURL('image/webp')).then((res) => res.blob());
  const html = new Blob(
    [
      `<!doctype html><meta charset="utf-8"><title>${title}</title><img alt="${title}" src="${page.toDataURL()}">`,
    ],
    { type: 'text/html' }
  );
  const entries = await Promise.all(
    (
      [
        [paths.snapshotHtml, html],
        [paths.screenshot, screenshotBlob],
        [paths.thumbnail, thumb],
      ] as const
    ).map(async ([path, blob]) => {
      const bytes = await blob.arrayBuffer();
      zip.file(path, bytes);
      const hash = await crypto.subtle.digest('SHA-256', bytes);
      const sha256 = Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join(
        ''
      );
      return { path, component: 'webCopy' as const, mimeType: blob.type, size: blob.size, sha256 };
    })
  );
  const manifest = createPagePackageManifestFixture({
    id: crypto.randomUUID(),
    capturedAt: new Date().toISOString(),
    diagnosticsLevel: 'none',
    entries,
    source: { title, url, faviconUrl: null },
  });
  zip.file(paths.manifest, JSON.stringify(manifest));
  const packageBlob = await zip.generateAsync({ type: 'blob' });
  await saveWebSnapshotMediaAsset({
    filename: 'Недельный отчёт.sniptale-page-package.zip',
    manifest,
    packageBlob,
    screenshotBlob,
    storageClass: 'library',
  });
}

async function fixture(path: string, name: string, type: string) {
  const response = await fetch(path);
  if (!response.ok) throw new Error('Missing demo media');
  return new File([await response.blob()], name, { type });
}

async function makeVideo(file: File) {
  const recordingId = await importLocalMediaFile(file, new AbortController().signal);
  const media = (await listMediaLibrary()).find(
    (row) => row.source.kind === 'recording' && row.source.recordingId === recordingId
  );
  if (!media?.duration || !media.width || !media.height) throw new Error('Missing demo recording');
  const aggregateId = 'recording:quick-project:' + crypto.randomUUID();
  const {
    snapshot: { workspace },
    original,
  } = await loadVideoReviewSource(
    aggregateId,
    new AbortController().signal,
    media.id,
    false,
    'sequence'
  );
  if (!original || !workspace.project) throw new Error('Missing demo video project');
  await saveVideoWorkspaceSnapshot({
    aggregateId,
    expectedRevision: workspace.revision,
    expectedDraftRevision: null,
    expectedSourceAssetId: workspace.sourceAssetId,
    original,
    workspace: { ...workspace, project: { ...workspace.project, name: 'Обзор экрана · монтаж' } },
    draft: null,
    explicitCover: true,
    initialCover: await createVideoThumbnailBlob(file),
  });
}

function demoViews(): GallerySavedView[] {
  const now = Date.now();
  function view(
    folderFilter: GallerySavedViewFolder,
    name: string,
    facets: Partial<GallerySavedViewFacetFilters> = {},
    scope: GallerySavedViewScope = 'all',
    activeTags: string[] = []
  ): GallerySavedView {
    return {
      folderFilter,
      name,
      createdAt: now,
      updatedAt: now,
      id: crypto.randomUUID(),
      filters: {
        scope,
        activeTags,
        facetFilters: {
          created: [],
          updated: [],
          format: [],
          size: [],
          source: [],
          duration: [],
          resolution: [],
          ...facets,
        },
      },
    };
  }
  return [
    view('screenshot', 'Черновики', {}, 'temporary'),
    view('screenshot', 'Отчёты', {}, 'all', ['Отчёты']),
    view('screenshot', 'Сегодня', { created: ['today'] }),
    view('screenshot', 'Для презентации', {}, 'all', ['Презентация']),
    view('screenshot', 'Снимки с example.test', { source: ['example.test'] }),
    view('screenshot', 'До 100 КБ', { size: ['0:102400'] }),
    view('screenshot', 'PNG в библиотеке', { format: ['png'] }, 'library'),
    view('recording', 'До минуты', { duration: ['under-minute'] }),
    view('recording', 'Записи WebM', { format: ['webm'] }),
    view('recording', 'Сегодня', { created: ['today'] }),
    view('audio', 'Записи WAV', { format: ['wav'] }),
  ];
}

// The development chrome.storage mock is recreated on every navigation.
// Keep just this tab's views across reloads, including an intentionally emptied list.
async function installDemoViews() {
  const key = 'sniptale-library-demo:views:v1';
  const field = GALLERY_SAVED_VIEWS_STORAGE_KEY;
  const existing = await listGallerySavedViews();
  if (existing.length) return;
  let views = demoViews();
  try {
    const raw = sessionStorage.getItem(key);
    if (raw !== null) views = parsePortableGallerySavedViews(JSON.parse(raw));
  } catch {
    // Invalid disposable demo state can be recreated from the examples.
  }
  setStoredItems({ [field]: { version: 1, views } });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes[field]) return;
    try {
      const current = changes[field].newValue as { views?: unknown } | undefined;
      sessionStorage.setItem(
        key,
        JSON.stringify(parsePortableGallerySavedViews(current?.views ?? []))
      );
    } catch {
      // Storage restrictions affect only reloads of this demo tab.
    }
  });
}

async function seedLifecycleExamples() {
  const key = 'sniptale-library-demo:lifecycle:v1';
  if (localStorage.getItem(key)) return;
  const examples = [
    ['Макет обложки', 'guide', 'temporary', false],
    ['Черновик отчёта', 'chart', 'temporary', false],
    ['Первая версия отчёта', 'archive', 'library', true],
    ['Старый эскиз', 'guide', 'temporary', true],
  ] as const;
  for (const [name, style, storageClass, trashed] of examples) {
    const page = reportCanvas(style);
    const ctx = page.getContext('2d')!;
    ctx.fillStyle = style === 'guide' ? '#263651' : '#edf1f8';
    ctx.fillRect(0, 0, page.width, 116);
    ctx.fillStyle = style === 'guide' ? '#fff' : '#24345d';
    ctx.font = '600 42px sans-serif';
    ctx.fillText(name, 52, 80);
    const blob = await fetch(page.toDataURL()).then((response) => response.blob());
    const { id } = await saveScreenshotMediaAsset({
      filename: name + '.png',
      blob,
      storageClass,
      tags: [style === 'guide' ? 'Презентация' : 'Отчёты'],
      sourceUrl: url,
      sourceTitle: name,
    });
    if (trashed) await moveLibraryItemsToTrash([{ kind: 'media', id }]);
  }
  localStorage.setItem(key, 'ready');
}

async function seedLongLibrary() {
  const key = 'sniptale-library-demo:collection:v1';
  if (localStorage.getItem(key)) return;
  const topics = ['Регистрации', 'Заказы', 'Переходы', 'Просмотры', 'Аудитория', 'Продажи'];
  const sizes = [
    [720, 400],
    [400, 640],
    [520, 520],
    [860, 310],
  ] as const;
  const known = new Set((await listMediaLibrary()).map((item) => item.id));
  const now = Date.now();
  for (let i = 0; i < 54; i++) {
    const id = 'library-demo-chart-' + i;
    if (known.has(id)) continue;
    const topic = topics[i % topics.length]!;
    const [width, height] = sizes[i % sizes.length]!;
    const page = document.createElement('canvas');
    page.width = width;
    page.height = height;
    const ctx = page.getContext('2d')!;
    const hue = (i * 47 + 210) % 360;
    ctx.fillStyle = `hsl(${hue} 30% 18%)`;
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#fff';
    ctx.font = '600 26px sans-serif';
    ctx.fillText(topic + ' · ' + (i + 1), 28, 48);
    ctx.fillStyle = `hsl(${hue} 58% 76%)`;
    for (let j = 0; j < 12; j++) {
      const step = (width - 56) / 12;
      const value = (height - 110) * (0.25 + 0.75 * Math.abs(Math.sin(i + j * 0.4)));
      ctx.fillRect(28 + j * step, height - 28 - value, step - 5, value);
    }
    const jpeg = i % 3 === 1;
    const blob = await fetch(page.toDataURL(jpeg ? 'image/jpeg' : 'image/png')).then((res) =>
      res.blob()
    );
    const name =
      i % 7 === 0 ? topic + ' по регионам за предыдущий квартал · итоговая версия' : topic;
    await saveScreenshotMediaAsset({
      id,
      filename: name + ' ' + (i + 1) + (jpeg ? '.jpg' : '.png'),
      blob,
      createdAt: now - (i + 1) * 86400000,
      storageClass: i % 5 === 0 ? 'temporary' : 'library',
      tags: i % 4 === 1 ? [] : ['Отчёты', topic, ...(i % 3 ? [] : ['Презентация'])],
      sourceUrl: i % 2 ? url : 'https://analytics.example.test/dashboard',
      sourceTitle: name,
    });
    if (i % 6 === 0) await moveLibraryItemsToTrash([{ kind: 'media', id }]);
  }
  localStorage.setItem(key, 'ready');
}

/** Only the explicit server flag allows adding examples alongside an existing fixture. */
export async function seedLibraryDemo(append: boolean) {
  await navigator.locks.request('sniptale-library-demo', async () => {
    const marker = 'sniptale-library-demo:v1';
    if (localStorage.getItem(marker)) {
      await installDemoViews();
      await seedLifecycleExamples();
      await seedLongLibrary();
      return;
    }
    if (
      !append &&
      ((await listMediaLibrary()).length ||
        (await listScenarioProjectSummaries()).length ||
        (await listVideoWorkspaceSummaries()).length)
    )
      return;
    const audio = await fixture(
      new URL('../e2e/fixtures/review-voice-speech.wav', import.meta.url).href,
      'Комментарий к отчёту.wav',
      'audio/wav'
    );
    const video = await fixture(
      new URL('../e2e/fixtures/review-vp8-opus.webm', import.meta.url).href,
      'Обзор экрана.webm',
      'video/webm'
    );
    const page = reportCanvas('chart');
    const blob = await fetch(page.toDataURL()).then((res) => res.blob());
    await makeImage(blob);
    await makeGuide(reportCanvas('guide').toDataURL());
    const archive = reportCanvas('archive');
    await makeArchive(archive, await fetch(archive.toDataURL()).then((res) => res.blob()));
    await importLocalMediaFile(audio, new AbortController().signal);
    await makeVideo(video);
    localStorage.setItem(marker, 'ready');
    await installDemoViews();
    await seedLifecycleExamples();
    await seedLongLibrary();
  });
}
