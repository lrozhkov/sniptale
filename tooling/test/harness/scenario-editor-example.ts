import { saveRecordingTelemetry } from '../../../apps/extension/src/composition/persistence/recordings/telemetry';
import { saveRecording } from '../../../apps/extension/src/composition/persistence/recordings';
import {
  getMediaLibraryEntry,
  saveScreenshotMediaAsset,
} from '../../../apps/extension/src/composition/persistence/media-library';
import {
  createGuideProject,
  createGuideStep,
  createGuideImageBlock,
  createGuideParagraphs,
  createTourDocument,
  createTourImageSlide,
} from '../../../apps/extension/src/features/scenario/project/public';
import { commitScenarioAggregateMutation } from '../../../apps/extension/src/composition/persistence/scenario/aggregate-mutations';
import { getScenarioProject } from '../../../apps/extension/src/composition/persistence/scenario/projects';
import { createScenarioAssetEntryFromBlob } from '../../../apps/extension/src/composition/persistence/scenario/store/capture-step/asset-entry';

/** Render a local sample without fetching third-party assets. */
export async function createFixtureImage(demo = false): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = 960;
  canvas.height = 540;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Visual fixture canvas is unavailable');
  context.fillStyle = '#e8eef5';
  context.fillRect(0, 0, 960, 540);
  context.fillStyle = '#15263d';
  context.fillRect(40, 40, 880, 80);
  context.fillStyle = '#ffffff';
  context.font = '28px sans-serif';
  context.fillText(demo ? 'Библиотека     /     Материалы' : 'Local guide screenshot', 64, 92);
  context.fillStyle = '#3672ce';
  context.fillRect(64, 170, 330, 220);
  context.fillStyle = '#ffffff';
  context.fillRect(430, 170, 450, 220);
  if (demo) {
    context.font = 'bold 24px sans-serif';
    context.fillText('Изображения', 94, 290);
    context.fillStyle = '#15263d';
    context.fillText('Видеопроекты', 484, 290);
    context.font = '20px sans-serif';
    context.fillText('Открыть коллекцию', 64, 465);
  }
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Fixture image encoding failed'))),
      'image/png'
    )
  );
}

/** Reuse an existing project to preserve changes on reload. */
export async function seedGuide(
  projectId: string,
  withTour: boolean,
  withAccent: boolean,
  performanceFixture = false,
  demo = false,
  distinctImages = false
): Promise<void> {
  if (await getScenarioProject(projectId)) return;
  const project = createGuideProject(demo ? 'Работа с библиотекой' : 'Local step guide', projectId);
  const { assetEntry } = await createScenarioAssetEntryFromBlob({
    blob: await createFixtureImage(demo),
    projectId,
  });
  const alternate = distinctImages
    ? (await createScenarioAssetEntryFromBlob({ blob: await createFixtureImage(true), projectId }))
        .assetEntry
    : null;
  const step = createGuideStep(demo ? 'Выберите коллекцию' : 'Compare two images', 'compare');
  step.blocks = [
    {
      kind: 'text',
      id: 'description',
      paragraphs: createGuideParagraphs(
        demo
          ? 'Откройте изображения, чтобы увидеть снимки и добавить их в проект.'
          : 'Two images belong to this one step.\nKeep the explanation with the screenshots.'
      ),
    },
    ...(demo ? ['collection'] : ['before', 'after']).map((id) => ({
      ...createGuideImageBlock({
        id,
        assetId: id === 'after' && alternate ? alternate.id : assetEntry.id,
        width: 960,
        height: 540,
        source: { kind: 'import', filename: 'example.png' },
      }),
      alt: demo ? 'Библиотека материалов' : `${id} screenshot`,
      caption: demo ? 'Изображения' : id,
    })),
  ];
  project.items = [
    {
      kind: 'section',
      id: 'intro',
      title: demo ? 'Быстрый старт' : 'Introduction',
      paragraphs: withAccent
        ? [
            {
              runs: [
                {
                  text: demo ? 'Как выбрать материалы для проекта' : 'Accent link',
                  href: 'https://example.com/guide',
                  bold: false,
                  italic: false,
                },
              ],
            },
          ]
        : createGuideParagraphs('A guide built and stored locally.'),
    },
    step,
    createGuideStep(demo ? 'Добавьте снимок в проект' : 'Text-only step', 'text-only'),
  ];
  if (withTour) {
    const longTour = projectId === 'guide-long';
    if (longTour) {
      project.name = demo ? 'Знакомство с библиотекой' : 'Explore the library';
      project.items = [];
    }
    project.tour = {
      ...createTourDocument('fixture-tour'),
      slides: (performanceFixture
        ? Array.from({ length: 100 }, (_, index) => `performance-${index}`)
        : longTour
          ? Array.from({ length: 32 }, (_, i) => String(i + 1))
          : ['before', 'after']
      ).map((id) => {
        const slide = createTourImageSlide(`tour-${id}`);
        slide.title = demo
          ? id === 'before'
            ? 'Выбор коллекции'
            : 'Просмотр материалов'
          : `Tour ${id}`;
        if (longTour) {
          const titles = demo
            ? ['Выбор коллекции', 'Поиск по названию', 'Просмотр материалов', 'Добавление в проект']
            : ['Choose a collection', 'Search by name', 'Preview materials', 'Add to project'];
          slide.title = titles[(Number(id) - 1) % titles.length]!;
        }
        slide.image = {
          assetId: assetEntry.id,
          width: 960,
          height: 540,
          alt: demo ? 'Библиотека материалов' : `${id} screenshot`,
          galleryAssetId: null,
          editDocumentId: null,
          source: { kind: 'import', filename: 'example.png' },
        };
        if (demo) {
          slide.actions = [
            {
              type: 'annotation',
              object: {
                id: `hint-${id}`,
                text: longTour
                  ? slide.title
                  : id === 'before'
                    ? 'Выберите «Изображения»'
                    : 'Откройте выделенную коллекцию',
                anchor: { x: 0.23, y: id === 'before' ? 0.52 : 0.85 },
                appearance: null,
              },
            },
          ];
        }
        if (performanceFixture)
          slide.actions = [
            {
              type: 'annotation',
              object: {
                id: `action-${id}`,
                text: 'Description '.repeat(300),
                anchor: null,
                appearance: null,
              },
            },
          ];
        return slide;
      }),
    };
  }
  await commitScenarioAggregateMutation(project, {
    children: { assetPuts: alternate ? [assetEntry, alternate] : [assetEntry] },
  });
}

export async function seedLibrary(video: boolean, actions: boolean, demo = false) {
  if (!(await getMediaLibraryEntry('guide-visual-library-image'))) {
    await saveScreenshotMediaAsset({
      id: 'guide-visual-library-image',
      filename: demo ? 'Библиотека.png' : 'Library screenshot.png',
      blob: await createFixtureImage(demo),
    });
  }
  if (demo && !(await getMediaLibraryEntry('guide-demo-second'))) {
    await saveScreenshotMediaAsset({
      id: 'guide-demo-second',
      filename: 'Коллекция.png',
      blob: await createFixtureImage(),
    });
  }
  const freshVideo = video && !(await getMediaLibraryEntry('guide-preview-video'));
  if (freshVideo) {
    await saveRecording(
      'guide-preview-video',
      await createFixtureVideo(),
      demo ? 'Навигация.webm' : 'Library motion.webm'
    );
  }
  if (actions && (!demo || freshVideo))
    await saveRecordingTelemetry({
      recordingId: 'guide-preview-video',
      createdAt: 1,
      updatedAt: 1,
      captureMode: null,
      viewport: null,
      cursorTrack: null,
      signals: [],
      actionEvents: [
        {
          id: 'fixture-click',
          kind: 'CLICK',
          time: 1.2,
          duration: 0.45,
          point: null,
          recordingPoint: { x: 0.25, y: 0.5 },
          label: 'Open settings',
          data: { targetName: 'Open settings', targetTag: 'button' },
          preset: 'NONE',
        },
        {
          id: 'fixture-key',
          kind: 'KEY',
          time: 0.2,
          duration: 0.5,
          point: null,
          label: 'Ctrl + K',
          data: {},
          preset: 'NONE',
        },
      ],
    });
}

async function createFixtureVideo(): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 180;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Video fixture canvas unavailable');
  const stream = canvas.captureStream(20);
  const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8' });
  const chunks: Blob[] = [];
  let frame = 0;
  const timer = setInterval(() => {
    context.fillStyle = frame++ < 15 ? '#cc3344' : '#2266dd';
    context.fillRect(0, 0, 320, 180);
  }, 50);
  try {
    return await new Promise((resolve, reject) => {
      recorder.ondataavailable = (event) => chunks.push(event.data);
      recorder.onerror = () => reject(new Error('Video fixture recording failed'));
      recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType }));
      recorder.start();
      setTimeout(() => recorder.stop(), 1800);
    });
  } finally {
    clearInterval(timer);
    stream.getTracks().forEach((track) => track.stop());
  }
}
