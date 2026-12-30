import { DEFAULT_WINDOW_HEADER } from '../window-header';
import {
  getTourHotspots,
  getTourAnnotations,
} from '@sniptale/runtime-contracts/scenario/types/tour';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseTourDocument, tourDocumentSchema } from './tour-parser';
import {
  getTourSlideObjects,
  resolveTourMask,
  resolveTourHighlightAnimation,
  TOUR_HIGHLIGHT_ANIMATION_DEFAULTS,
  resolveTourMarkerAppearance,
  TOUR_MARKER_DEFAULTS,
  resolveTourTextAppearance,
  tourTextDefaults,
  tourFontUsage,
  TOUR_MASK_DEFAULTS,
  TOUR_HINT_SURFACE,
  TOUR_LIMITS,
  type TourDocument,
  type TourImageSlide,
} from './types/tour';

function imageSlide(): TourImageSlide {
  return {
    kind: 'image',
    id: 'slide',
    title: 'Настройки',
    image: {
      assetId: 'asset',
      galleryAssetId: null,
      editDocumentId: null,
      width: 1600,
      height: 900,
      alt: 'Settings',
      source: { kind: 'import', filename: 'settings.png' },
    },
    origin: null,
    fit: 'contain',
    camera: { mode: 'auto', center: { x: 0.5, y: 0.5 }, zoom: 2 },
    masks: [
      {
        id: 'mask',
        rect: { x: 0, y: 0, width: 0.1, height: 0.1 },
        kind: 'blur',
        color: '#ff9900',
        opacity: 0.5,
      },
    ],
    narration: null,
    timing: { mode: 'auto', holdSeconds: 4, truncateNarration: false },
    actions: [
      {
        type: 'hotspot' as const,
        object: {
          id: 'point',
          narration: {
            ...{
              assetId: 'audio',
              duration: 12,
              trimStart: 1,
              trimEnd: 10,
              gain: 1,
              transcript: 'Настройки',
            },
            trigger: 'enter',
          },
          point: { x: 0.2, y: 0.3 },
          targetRect: { x: 0.1, y: 0.2, width: 0.2, height: 0.2 },
          label: 'Open settings',
          text: 'Нажмите сюда',
          appearance: null,
          visual: { kind: 'point' as const, pulse: true },
        },
      },
      {
        type: 'annotation' as const,
        object: {
          id: 'hint',
          text: 'Подсказка',
          anchor: null,
          appearance: {
            presentation: 'caption-bottom' as const,
            alignment: 'start' as const,
            placement: 'auto' as const,
          },
        },
      },
    ],
  };
}
function document(): TourDocument {
  return {
    version: 2,
    id: 'tour',
    stage: { aspect: '16:9', background: '#101820' },
    style: {
      accent: '#ff9900',
      text: '#ffffff',
      surface: '#202830',
      textAppearance: {
        presentation: 'callout' as const,
        alignment: 'start' as const,
        placement: 'auto' as const,
      },
    },
    playback: { autoplay: false, loop: false, minimumHoldSeconds: 4, autoZoom: true },
    transition: { kind: 'fade', durationMs: 250, hotspotTravelMs: 300 },
    slides: [
      imageSlide(),
      {
        kind: 'navigation',
        id: 'menu',
        title: 'Оглавление',
        description: 'Выберите раздел',
        background: { color: '#202830', image: null },
        buttons: [{ id: 'button', label: 'В начало', action: { kind: 'slide', slideId: 'slide' } }],
        narration: null,
        timing: { mode: 'manual', holdSeconds: 4, truncateNarration: false },
      },
    ],
    endScreen: {
      enabled: true,
      title: 'Готово',
      description: 'Спасибо',
      button: { label: 'Подробнее', url: 'https://example.com/docs' },
      restart: true,
    },
  };
}
function mutateSlide(change: (slide: TourImageSlide) => void) {
  const value = document();
  const slide = imageSlide();
  change(slide);
  value.slides[0] = slide;
  return value;
}

describe('interactive tour boundary', () => {
  it('roundtrips detached scenes, narration, geometry and navigation', () => {
    const value = document();
    const parsed = parseTourDocument(value);
    expect(parsed).toEqual({ status: 'ok', document: value });
    if (parsed.status !== 'ok') throw new Error('Expected document');
    parsed.document.slides[0]!.title = 'changed';
    expect(value.slides[0]!.title).toBe('Настройки');
  });
  it('resolves inherited and custom faces while rejecting non-portable caption and point fonts', () => {
    const value = document();
    const slide = value.slides[0]!;
    if (slide.kind !== 'image') throw new Error('Expected image');
    const point = getTourHotspots(slide)[0]!;
    const defaults = tourFontUsage(value);
    expect([...defaults.keys()]).toEqual(['face-golos']);
    expect(defaults.get('face-golos')).toContain(point.text);
    expect(defaults.get('face-golos')).toContain('Готово');
    expect(defaults.get('face-golos')).not.toContain('Подробнее');
    value.style.textAppearance.font = 'face-literata';
    value.style.hotspotAppearance = { ...value.style.textAppearance, font: 'face-oswald' };
    point.appearance = { ...value.style.hotspotAppearance };
    delete point.appearance.font;
    expect(
      resolveTourTextAppearance('hotspot', point.appearance, value.style.hotspotAppearance).font
    ).toBe('face-oswald');
    expect([...tourFontUsage(value).keys()]).toEqual(['face-literata', 'face-oswald']);
    point.appearance.font = 'face-marck';
    expect(parseTourDocument(value)).toEqual({ status: 'ok', document: value });
    expect([...tourFontUsage(value).keys()]).toEqual(['face-literata', 'face-marck']);
    expect(tourFontUsage(value).get('face-marck')).toBe(point.text);
    expect(tourFontUsage(value).get('face-literata')).toContain('Подсказка');
    expect(tourFontUsage(value).get('face-literata')).toContain('Оглавление');
    expect(tourFontUsage(value).get('face-literata')).not.toContain('В начало');
    point.appearance.font = 'sans';
    expect([...tourFontUsage(value).keys()]).toEqual(['face-literata', 'face-golos']);
    expect(tourFontUsage(value).get('face-golos')).toBe(point.text);
    point.appearance.font = 'face-golos';
    expect(tourFontUsage(value).get('face-golos')).toBe(point.text);
    for (const font of ['serif', 'face-unknown', `face-system-4152-${'b'.repeat(64)}`, 'url(x)']) {
      Object.assign(point.appearance, { font });
      expect(parseTourDocument(value).status).toBe('invalid');
      point.appearance.font = 'sans';
      Object.assign(value.style.textAppearance, { font });
      expect(parseTourDocument(value).status).toBe('invalid');
      value.style.textAppearance.font = 'face-literata';
    }
  });
  it('retains explanation surfaces and rejects out-of-range dimensions', () => {
    const value = document();
    value.style.textAppearance.surface = { ...TOUR_HINT_SURFACE, width: 280, radius: 20 };
    expect(parseTourDocument(value)).toEqual({ status: 'ok', document: value });
    for (const patch of [{ width: 0 }, { width: 641 }, { padding: 25 }, { radius: -1 }]) {
      value.style.textAppearance.surface = { ...TOUR_HINT_SURFACE, ...patch };
      expect(parseTourDocument(value).status).not.toBe('ok');
    }
  });
  it('allows unfinished image slots without pretending they are exportable', () => {
    expect(
      parseTourDocument(
        mutateSlide((slide) => {
          slide.image = null;
        })
      ).status
    ).toBe('ok');
  });
  it('accepts an empty editable document and no end screen', () => {
    const value = document();
    value.slides = [];
    value.endScreen.enabled = false;
    expect(parseTourDocument(value).status).toBe('ok');
  });
  it('distinguishes unsupported version from malformed input', () => {
    expect(parseTourDocument({ ...document(), version: 1 })).toEqual({
      status: 'unsupported',
      version: 1,
    });
    expect(parseTourDocument({ ...document(), version: '1' })).toEqual({ status: 'invalid' });
  });
  it.each([NaN, Infinity, -0.1, 1.1])('rejects invalid normalized point %s', (x) => {
    expect(
      parseTourDocument(
        mutateSlide((slide) => {
          getTourHotspots(slide)[0]!.point.x = x;
        })
      ).status
    ).toBe('invalid');
  });
  it('rejects rectangles crossing the source boundary', () => {
    expect(
      parseTourDocument(
        mutateSlide((slide) => {
          getTourHotspots(slide)[0]!.targetRect = { x: 0.9, y: 0, width: 0.2, height: 0.2 };
        })
      ).status
    ).toBe('invalid');
  });
  it.each([
    'javascript:alert(1)',
    'data:text/html,hello',
    'file:///tmp/private',
    'https://user:pass@example.com',
    ' https://example.com',
    'https://example.com/\nunsafe',
  ])('rejects unsafe navigation %s', (url) => {
    const value = document();
    value.endScreen.button = { label: 'Visit', url };
    expect(parseTourDocument(value).status).toBe('invalid');
  });
  it('rejects deleted destination and autoplay target', () => {
    expect(
      parseTourDocument(
        mutateSlide((slide) => {
          Object.assign(getTourHotspots(slide)[0]!, {
            action: { kind: 'slide', slideId: 'missing' },
          });
        })
      ).status
    ).toBe('invalid');
    expect(
      parseTourDocument(
        mutateSlide((slide) => {
          Object.assign(slide.timing, { autoplayTarget: 'missing' });
        })
      ).status
    ).toBe('invalid');
  });
  it('allows contents to target a stable action identity', () => {
    const value = document();
    const menu = value.slides[1]!;
    if (menu.kind !== 'navigation') throw new Error('Expected contents.');
    menu.buttons[0]!.action = { kind: 'action', actionId: 'point' };
    expect(parseTourDocument(value).status).toBe('ok');
  });
  it('rejects identity collisions across nested objects and slides', () => {
    for (const id of ['tour', 'slide', 'menu', 'hint', 'mask', 'button'])
      expect(
        parseTourDocument(
          mutateSlide((slide) => {
            getTourHotspots(slide)[0]!.id = id;
          })
        ).status
      ).toBe('invalid');
  });
  it('rejects zero and out-of-range audio trims', () => {
    expect(
      parseTourDocument(
        mutateSlide((slide) => {
          getTourHotspots(slide)[0]!.narration!.trimEnd = 1;
        })
      ).status
    ).toBe('invalid');
    expect(
      parseTourDocument(
        mutateSlide((slide) => {
          getTourHotspots(slide)[0]!.narration!.trimEnd = 13;
        })
      ).status
    ).toBe('invalid');
  });
  it('rejects excess counts, arbitrary properties and excessive text', () => {
    const value = document();
    value.slides = Array.from({ length: 301 }, (_, i) => ({ ...imageSlide(), id: `slide-${i}` }));
    expect(parseTourDocument(value).status).toBe('invalid');
    expect(parseTourDocument({ ...document(), script: 'alert(1)' }).status).toBe('invalid');
    expect(
      parseTourDocument(
        mutateSlide((slide) => {
          getTourAnnotations(slide)[0]!.text = 'a'.repeat(4001);
        })
      ).status
    ).toBe('invalid');
  });
  it('rejects cyclic, accessor and nonplain input before schema evaluation', () => {
    const cyclic: Record<string, unknown> = {};
    cyclic['self'] = cyclic;
    expect(parseTourDocument(cyclic).status).toBe('invalid');
    let called = false;
    const getter = Object.defineProperty({}, 'version', {
      enumerable: true,
      get: () => {
        called = true;
        return 1;
      },
    });
    expect(parseTourDocument(getter).status).toBe('invalid');
    expect(called).toBe(false);
    expect(parseTourDocument(new Date()).status).toBe('invalid');
  });
  it('retains video evidence but rejects action outside captured source time', () => {
    const value = mutateSlide((slide) => {
      slide.image!.source = {
        kind: 'video-frame',
        recordingId: 'recording',
        filename: 'recording.webm',
        timeSeconds: 3,
        action: {
          id: 'event',
          kind: 'CLICK',
          time: 2,
          duration: 2,
          label: 'Open',
          point: { x: 0.2, y: 0.3 },
          target: null,
        },
      };
    });
    expect(parseTourDocument(value).status).toBe('ok');
    const image = value.slides[0];
    if (image?.kind !== 'image' || image.image?.source.kind !== 'video-frame')
      throw new Error('Expected video');
    image.image.source.timeSeconds = 5;
    expect(parseTourDocument(value).status).toBe('invalid');
  });
  it('exports the same structural vocabulary to JSON schema without executable content', () => {
    const schema = z.toJSONSchema(tourDocumentSchema);
    const serialized = JSON.stringify(schema);
    expect(serialized).toContain('hotspotTravelMs');
    expect(serialized).not.toContain('autoplayTarget');
    expect(serialized).toContain('caption-top');
  });
});

it('preserves explicit target-review state and rejects non-boolean values', () => {
  const tour = document();
  const slide = tour.slides[0];
  if (slide?.kind !== 'image') throw new Error('Missing image fixture');
  slide.requiresTargetReview = true;
  const parsed = parseTourDocument(tour);
  expect(parsed.status).toBe('ok');
  if (parsed.status === 'ok')
    expect(parsed.document.slides[0]).toMatchObject({ requiresTargetReview: true });
  expect(
    parseTourDocument({ ...tour, slides: [{ ...slide, requiresTargetReview: 'false' }] }).status
  ).toBe('invalid');
});

it('admits independent audio materials and preserves per-object activation semantics', () => {
  const tour = document();
  const slide = imageSlide();
  const voice = { ...getTourHotspots(slide)[0]!.narration!, trigger: 'activation' as const };
  const value = {
    ...tour,
    audioResources: [{ assetId: 'audio', duration: 12, name: 'Voice.wav' }],
    slides: [
      {
        ...slide,
        actions: [
          ...getTourHotspots(slide)
            .map((h) => ({ ...h, narration: voice }))
            .map((object) => ({ type: 'hotspot' as const, object })),
        ],
      },
    ],
  };
  expect(parseTourDocument(value)).toEqual({ status: 'ok', document: value });
  expect(
    parseTourDocument({
      ...value,
      audioResources: [{ assetId: 'audio', duration: -1, name: 'Bad' }],
    }).status
  ).toBe('invalid');
});

it('roundtrips narration on all object kinds and rejects conflicting resources or invalid triggers', () => {
  const value = document();
  const slide = value.slides[0]!;
  const menu = value.slides[1]!;
  if (slide.kind !== 'image' || menu.kind !== 'navigation') throw Error('fixture');
  const voice = { ...getTourHotspots(slide)[0]!.narration!, trigger: 'enter' as const };
  for (const object of [
    ...getTourHotspots(slide),
    ...getTourAnnotations(slide),
    ...slide.masks,
    ...menu.buttons,
  ])
    object.narration = voice;
  expect(parseTourDocument(value)).toEqual({ status: 'ok', document: value });
  expect(
    parseTourDocument({
      ...value,
      audioResources: [{ assetId: 'audio', duration: 9, name: 'Mismatch' }],
    }).status
  ).toBe('invalid');
  expect(
    parseTourDocument({
      ...value,
      audioResources: [
        { assetId: 'audio', duration: 12, name: 'A' },
        { assetId: 'audio', duration: 12, name: 'B' },
      ],
    }).status
  ).toBe('invalid');
  const invalid = {
    ...value,
    slides: [
      {
        ...slide,
        actions: [
          {
            type: 'annotation' as const,
            object: { ...getTourAnnotations(slide)[0], narration: { ...voice, trigger: 'hover' } },
          },
        ],
      },
    ],
  };
  expect(parseTourDocument(invalid).status).toBe('invalid');
});

it('retains bounded navigation composition and structured paint in the published schema', () => {
  const tour = document();
  const slide = tour.slides.find((entry) => entry.kind === 'navigation')!;
  if (slide.kind !== 'navigation') throw new Error('navigation fixture');
  slide.layout = { width: 60, align: 'end', vertical: 'start', padding: 8, gap: 16, columns: 2 };
  slide.background.paint = {
    kind: 'gradient',
    gradient: {
      type: 'linear',
      angle: 45,
      interpolation: 'srgb',
      repeat: { enabled: false, span: 1 },
      stops: [
        { id: 'one', color: '#111827ff', position: 0, midpoint: 0.5 },
        { id: 'two', color: '#2563ebff', position: 1, midpoint: 0.5 },
      ],
    },
  };
  expect(parseTourDocument(tour)).toEqual({ status: 'ok', document: tour });
  expect(JSON.stringify(z.toJSONSchema(tourDocumentSchema))).toContain('midpoint');
  const invalid = structuredClone(tour);
  const candidate = invalid.slides.find((entry) => entry.kind === 'navigation')!;
  if (candidate.kind !== 'navigation' || !candidate.layout) throw new Error('navigation fixture');
  candidate.layout.width = 101;
  expect(parseTourDocument(invalid).status).toBe('invalid');
  candidate.layout.width = 60;
  candidate.background.paint = { kind: 'solid', color: 'url(https://example.com)' };
  expect(parseTourDocument(invalid).status).toBe('invalid');
});

it('validates independent mask effect parameters for editor and generated AI operations', () => {
  const schema = tourDocumentSchema.shape.slides;
  const slide = imageSlide();
  slide.masks[0] = {
    ...slide.masks[0]!,
    kind: 'blur',
    blurRadius: 20,
    spotlightColor: '#111827',
    spotlightOpacity: 0.6,
    paint: { kind: 'solid', color: '#f97316' },
  };
  expect(schema.safeParse([slide]).success).toBe(true);
  for (const blurRadius of [0, 81, Infinity]) {
    expect(
      schema.safeParse([{ ...slide, masks: [{ ...slide.masks[0], blurRadius }] }]).success
    ).toBe(false);
  }
  expect(
    schema.safeParse([
      { ...slide, masks: [{ ...slide.masks[0], spotlightColor: 'url(https://example.com)' }] },
    ]).success
  ).toBe(false);
});

it('bounds the camera entrance duration, delay and explicit automatic zoom', () => {
  const slide = imageSlide();
  slide.camera = { ...slide.camera, targetZoom: 2.5, delayMs: 300, durationMs: 700 };
  expect(tourDocumentSchema.shape.slides.safeParse([slide]).success).toBe(true);
  for (const invalid of [
    { targetZoom: 9 },
    { delayMs: -1 },
    { durationMs: 0 },
    { durationMs: Infinity },
  ]) {
    expect(
      tourDocumentSchema.shape.slides.safeParse([
        { ...slide, camera: { ...slide.camera, ...invalid } },
      ]).success
    ).toBe(false);
  }
});

describe('ordered actions', () => {
  it('stores mixed action order once and keeps permanent effects separate', () => {
    const value = mutateSlide((slide) => slide.actions.reverse());
    expect(parseTourDocument(value)).toEqual({ status: 'ok', document: value });
    const slide = value.slides[0]!;
    if (slide.kind !== 'image') throw new Error('Expected image.');
    expect(getTourSlideObjects(slide).map((entry) => entry.object.id)).toEqual([
      'hint',
      'point',
      'mask',
    ]);
    expect(
      parseTourDocument({ ...value, slides: [{ ...slide, objectOrder: ['point', 'hint'] }] }).status
    ).toBe('invalid');
  });
  it('rejects duplicate action identities and unknown action kinds', () => {
    const slide = imageSlide();
    slide.actions.push(slide.actions[0]!);
    expect(parseTourDocument({ ...document(), slides: [slide] }).status).toBe('invalid');
    expect(
      tourDocumentSchema.shape.slides.safeParse([
        { ...imageSlide(), actions: [{ type: 'mask', object: imageSlide().masks[0] }] },
      ]).success
    ).toBe(false);
  });
  it('rejects oversized action lists and standalone attention effects', () => {
    const slide = imageSlide();
    slide.actions = Array.from({ length: TOUR_LIMITS.maxHotspots + 1 }, (_, index) => ({
      type: 'hotspot' as const,
      object: { ...getTourHotspots(slide)[0]!, id: `a-${index}` },
    }));
    expect(parseTourDocument({ ...document(), slides: [slide] }).status).toBe('invalid');
    expect(
      tourDocumentSchema.shape.slides.safeParse([
        { ...imageSlide(), masks: [{ ...imageSlide().masks[0], kind: 'highlight' }] },
      ]).success
    ).toBe(false);
  });
});

it('roundtrips central defaults and inheritance while retaining legacy overrides', () => {
  const value = document();
  const slide = imageSlide();
  value.slides[0] = slide;
  value.style.hotspotAppearance = {
    ...value.style.textAppearance,
    surface: { ...TOUR_HINT_SURFACE, width: 400 },
  };
  value.style.maskDefaults = structuredClone(TOUR_MASK_DEFAULTS);
  value.style.maskDefaults.blur.radius = 30;
  slide.masks[0]!.inheritStyle = true;
  const parsed = parseTourDocument(JSON.parse(JSON.stringify(value)));
  expect(parsed).toEqual({ status: 'ok', document: value });
  expect(resolveTourMask(slide.masks[0]!, value.style.maskDefaults).blurRadius).toBe(30);
  const local = {
    ...resolveTourMask(slide.masks[0]!, value.style.maskDefaults),
    inheritStyle: false,
  };
  value.style.maskDefaults.blur.radius = 40;
  expect(resolveTourMask(local, value.style.maskDefaults).blurRadius).toBe(30);
  expect(
    resolveTourMask({ ...local, inheritStyle: true }, value.style.maskDefaults).blurRadius
  ).toBe(40);
  expect(resolveTourMask(imageSlide().masks[0]!, value.style.maskDefaults)).toEqual(
    imageSlide().masks[0]
  );
  const redaction = { ...local, kind: 'redact' as const, inheritStyle: true };
  expect(resolveTourMask(redaction, value.style.maskDefaults)).toEqual(redaction);
  const defaults = tourTextDefaults(value.style, 'hotspot');
  expect(resolveTourTextAppearance('hotspot', null, defaults).surface?.width).toBe(400);
  expect(
    resolveTourTextAppearance('annotation', null, tourTextDefaults(value.style, 'annotation'))
      .surface
  ).toBeUndefined();
  expect(
    resolveTourTextAppearance('hotspot', { ...value.style.textAppearance }, defaults).surface?.width
  ).toBe(400);
});

it('rejects malformed style defaults and inheritance flags without losing legacy admission', () => {
  for (const patch of [
    { maskDefaults: { ...TOUR_MASK_DEFAULTS, blur: { radius: 0 } } },
    { maskDefaults: { ...TOUR_MASK_DEFAULTS, spotlight: { color: 'url(x)', opacity: 0.6 } } },
    { hotspotAppearance: { presentation: 'unknown' } },
  ])
    expect(
      parseTourDocument({ ...document(), style: { ...document().style, ...patch } }).status
    ).toBe('invalid');
  const value = document();
  const slide = imageSlide();
  expect(
    parseTourDocument({
      ...value,
      slides: [{ ...slide, masks: [{ ...slide.masks[0], inheritStyle: 'true' }] }],
    }).status
  ).toBe('invalid');
  expect(parseTourDocument(value)).toEqual({ status: 'ok', document: value });
});

describe('marker appearance and callout distance', () => {
  it('preserves legacy absence and resolves fresh defaults without materializing fields', () => {
    const value = document();
    const before = structuredClone(value);
    expect(parseTourDocument(value)).toEqual({ status: 'ok', document: before });
    const resolved = resolveTourMarkerAppearance(value.style);
    expect(resolved).toEqual({ color: null, pulseColor: null, size: 30 });
    expect(resolved).not.toBe(TOUR_MARKER_DEFAULTS);
    resolved.size = 64;
    expect(resolveTourMarkerAppearance(value.style).size).toBe(30);
    expect(resolveTourTextAppearance('hotspot', null, value.style.textAppearance).calloutGap).toBe(
      30
    );
    expect(value).toEqual(before);
  });
  it('uses whole-object local precedence and null reset without aliasing defaults', () => {
    const style = {
      ...document().style,
      markerAppearance: { color: '#123456', pulseColor: '#abcdef', size: 48 },
    };
    const local = { markerAppearance: { color: null, pulseColor: null, size: 16 } };
    expect(resolveTourMarkerAppearance(style, local)).toEqual(local.markerAppearance);
    expect(resolveTourMarkerAppearance(style, local)).not.toBe(local.markerAppearance);
    expect(resolveTourMarkerAppearance(style, { markerAppearance: null })).toEqual(
      style.markerAppearance
    );
    expect(resolveTourMarkerAppearance(style)).not.toBe(style.markerAppearance);
    const defaults = { ...style.textAppearance, calloutGap: 70 };
    expect(resolveTourTextAppearance('hotspot', style.textAppearance, defaults).calloutGap).toBe(
      70
    );
    expect(
      resolveTourTextAppearance('hotspot', { ...defaults, calloutGap: 0 }, defaults).calloutGap
    ).toBe(0);
  });
  it.each([
    [16, 0],
    [64, 120],
  ])('roundtrips marker size %s and gap %s boundaries', (size, calloutGap) => {
    const value = document();
    value.style.markerAppearance = { color: '#Ab12EF', pulseColor: null, size };
    value.style.hotspotAppearance = { ...value.style.textAppearance, calloutGap };
    const slide = imageSlide();
    getTourHotspots(slide)[0]!.markerAppearance = { color: null, pulseColor: '#abcdef', size };
    getTourHotspots(slide)[0]!.appearance = { ...value.style.textAppearance, calloutGap };
    value.slides[0] = slide;
    expect(parseTourDocument(value)).toEqual({ status: 'ok', document: value });
    getTourHotspots(slide)[0]!.markerAppearance = null;
    expect(parseTourDocument(value)).toEqual({ status: 'ok', document: value });
  });
  it('rejects malformed marker fields at both global and local boundaries', () => {
    const valid = { color: null, pulseColor: null, size: 30 };
    for (const markerAppearance of [
      ...[15, 65, NaN, Infinity, -Infinity, '30'].map((size) => ({ ...valid, size })),
      ...['red', '#fff', '#12345678', 'url(x)', 'transparent'].flatMap((color) => [
        { ...valid, color },
        { ...valid, pulseColor: color },
      ]),
      { ...valid, extra: true },
      { size: 30 },
    ]) {
      const value = document();
      expect(
        parseTourDocument({ ...value, style: { ...value.style, markerAppearance } }).status
      ).toBe('invalid');
      const slide = imageSlide();
      expect(
        parseTourDocument({
          ...value,
          slides: [
            {
              ...slide,
              actions: [
                {
                  type: 'hotspot' as const,
                  object: { ...getTourHotspots(slide)[0], markerAppearance },
                },
              ],
            },
          ],
        }).status
      ).toBe('invalid');
    }
    const value = document();
    expect(
      parseTourDocument({ ...value, style: { ...value.style, markerAppearance: null } }).status
    ).toBe('invalid');
  });
  it('rejects invalid distances and unknown appearance fields', () => {
    const value = document();
    for (const patch of [
      ...[-1, 121, NaN, Infinity, -Infinity, '30', null].map((calloutGap) => ({ calloutGap })),
      { extra: true },
    ]) {
      const appearance = { ...value.style.textAppearance, ...patch };
      expect(
        parseTourDocument({ ...value, style: { ...value.style, hotspotAppearance: appearance } })
          .status
      ).toBe('invalid');
      const slide = imageSlide();
      expect(
        parseTourDocument({
          ...value,
          slides: [
            {
              ...slide,
              actions: [
                { type: 'hotspot' as const, object: { ...getTourHotspots(slide)[0], appearance } },
              ],
            },
          ],
        }).status
      ).toBe('invalid');
    }
  });
});

describe('stage background boundary', () => {
  it('retains legacy absence without materializing background defaults', () => {
    const value = document();
    const parsed = parseTourDocument(value);
    expect(parsed).toEqual({ status: 'ok', document: value });
    if (parsed.status !== 'ok') throw new Error('Expected document');
    expect(Object.keys(parsed.document.stage).sort()).toEqual(['aspect', 'background']);
  });
  it.each(['contain', 'cover'] as const)(
    'roundtrips a gradient and stage image with %s fit',
    (imageFit) => {
      const value = document();
      value.stage.image = imageSlide().image;
      value.stage.imageFit = imageFit;
      value.stage.paint = {
        kind: 'gradient',
        gradient: {
          type: 'linear',
          angle: 45,
          interpolation: 'srgb',
          repeat: { enabled: false, span: 1 },
          stops: [
            { id: 'a', color: '#112233ff', position: 0, midpoint: 0.5 },
            { id: 'b', color: '#abcdef80', position: 1, midpoint: 0.5 },
          ],
        },
      };
      const before = structuredClone(value);
      const parsed = parseTourDocument(value);
      expect(parsed).toEqual({ status: 'ok', document: before });
      if (parsed.status !== 'ok') throw new Error('Expected document');
      parsed.document.stage.image!.alt = 'changed';
      expect(value).toEqual(before);
      value.stage.image = null;
      value.stage.paint = { kind: 'solid', color: '#123456ff' };
      expect(parseTourDocument(value)).toEqual({ status: 'ok', document: value });
    }
  );
  it('rejects malformed stage fields using existing paint and image admission', () => {
    const value = document();
    for (const patch of [
      { imageFit: 'stretch' },
      { imageFit: null },
      { paint: null },
      { paint: { kind: 'solid', color: 'url(https://example.com)' } },
      { paint: { kind: 'solid', color: '#123456ff', extra: true } },
      { image: { ...imageSlide().image, width: 0 } },
      { image: { ...imageSlide().image, assetId: 'bad id!' } },
      { image: { ...imageSlide().image, url: 'https://example.com' } },
      { background: 'url(https://example.com)' },
      { extra: true },
    ]) {
      expect(parseTourDocument({ ...value, stage: { ...value.stage, ...patch } }).status).toBe(
        'invalid'
      );
    }
  });
  it('rejects stage images sharing an audio resource or narration identity', () => {
    const value = document();
    value.stage.image = { ...imageSlide().image!, assetId: 'audio' };
    expect(parseTourDocument(value).status).toBe('invalid');
    value.slides = [];
    value.audioResources = [{ assetId: 'audio', duration: 12, name: 'Voice' }];
    expect(parseTourDocument(value).status).toBe('invalid');
    value.audioResources = [];
    expect(parseTourDocument(value)).toEqual({ status: 'ok', document: value });
  });
});

it('resolves independent highlight phases without persisting defaults or animating other effects', () => {
  const value = document();
  const slide = imageSlide();
  const mask = slide.masks[0]!;
  mask.kind = 'highlight';
  const defaults = (value.style.maskDefaults = structuredClone(TOUR_MASK_DEFAULTS));
  const animation = {
    enter: { kind: 'fade' as const, durationMs: 100 },
    exit: { kind: 'none' as const, durationMs: 1000 },
  };
  expect(resolveTourHighlightAnimation(mask)).toEqual(TOUR_HIGHLIGHT_ANIMATION_DEFAULTS);
  defaults.highlight.animation = animation;
  expect(resolveTourHighlightAnimation(mask, defaults)).toEqual(animation);
  mask.highlightAnimation = structuredClone(TOUR_HIGHLIGHT_ANIMATION_DEFAULTS);
  expect(resolveTourHighlightAnimation(mask, defaults)).toEqual(mask.highlightAnimation);
  const resolved = resolveTourHighlightAnimation(mask, defaults);
  resolved.enter.durationMs = 700;
  expect(mask.highlightAnimation.enter.durationMs).toBe(250);
  mask.highlightAnimation = null;
  expect(resolveTourHighlightAnimation(mask, defaults)).toEqual(animation);
  for (const kind of ['spotlight', 'blur', 'redact'] as const) {
    mask.kind = kind;
    mask.highlightAnimation = animation;
    expect(resolveTourHighlightAnimation(mask, defaults)).toEqual(
      TOUR_HIGHLIGHT_ANIMATION_DEFAULTS
    );
  }
  value.slides[0] = slide;
  expect(parseTourDocument(value)).toEqual({ status: 'ok', document: value });
});
it('strictly admits complete bounded global and local highlight phase pairs', () => {
  const phase = { kind: 'fade', durationMs: 100 };
  const value = document();
  value.style.maskDefaults = structuredClone(TOUR_MASK_DEFAULTS);
  const slide = imageSlide();
  value.slides[0] = slide;
  for (const animation of [
    null,
    {},
    { enter: phase },
    { enter: phase, exit: phase, extra: true },
    { enter: { ...phase, extra: true }, exit: phase },
    ...[99, 1001, NaN, Infinity].map((durationMs) => ({
      enter: { ...phase, durationMs },
      exit: phase,
    })),
    { enter: { ...phase, kind: 'zoom' }, exit: phase },
  ]) {
    Reflect.set(value.style.maskDefaults.highlight, 'animation', animation);
    expect(parseTourDocument(value).status).toBe('invalid');
    Reflect.deleteProperty(value.style.maskDefaults.highlight, 'animation');
    expect(
      parseTourDocument({
        ...value,
        slides: [{ ...slide, masks: [{ ...slide.masks[0], highlightAnimation: animation }] }],
      }).status
    ).toBe(animation === null ? 'ok' : 'invalid');
  }
});

it('retains global window headers and independent image placement without changing source coordinates', () => {
  const value = document();
  value.stage.windowHeader = { ...DEFAULT_WINDOW_HEADER, kind: 'application', title: 'Window' };
  const slide = value.slides[0]!;
  if (slide.kind !== 'image') throw new Error('Expected image');
  slide.imagePlacement = { center: { x: 0.3, y: 0.7 }, zoom: 2.5 };
  const before = structuredClone(value);
  const parsed = parseTourDocument(value);
  expect(parsed).toEqual({ status: 'ok', document: before });
  expect(value).toEqual(before);
  if (parsed.status !== 'ok') throw new Error('Expected parsed tour');
  parsed.document.stage.windowHeader!.title = 'Other';
  expect(value.stage.windowHeader.title).toBe('Window');
});
it('rejects remote header icons and nonfinite or out-of-range source placement', () => {
  const value = document();
  value.stage.windowHeader = {
    ...DEFAULT_WINDOW_HEADER,
    faviconEnabled: true,
    faviconDataUrl: 'https://site.test/icon.png',
  };
  expect(parseTourDocument(value).status).toBe('invalid');
  delete value.stage.windowHeader;
  const slide = value.slides[0]!;
  if (slide.kind !== 'image') throw new Error('Expected image');
  for (const zoom of [NaN, Infinity, 0, 8.1]) {
    slide.imagePlacement = { center: { x: 0.5, y: 0.5 }, zoom };
    expect(parseTourDocument(value).status).toBe('invalid');
  }
  slide.imagePlacement = { center: { x: 1.1, y: 0.5 }, zoom: 1 };
  expect(parseTourDocument(value).status).toBe('invalid');
});
