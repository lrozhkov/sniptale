import { composeWindowHeaderSvg } from '../../browser-frame/appearance';
import { buildTourPlaybackPlan } from '../project/tour-playback-plan';
import interfaceFaces from '@sniptale/ui/styles/fonts?raw';
import designTokens from '@sniptale/ui/styles/design-tokens?raw';
import golosVariable from '@sniptale/ui/styles/interface-font?inline';
import interfaceLicense from '@sniptale/ui/styles/interface-font-license?raw';
import documentVariable from '@sniptale/ui/styles/document-font?inline';
import documentLicense from '@sniptale/ui/styles/document-font-license?raw';
import { getTourNarrationTargets } from '../project/tour-resources';
import script from './runtime.js?tour-player-script';
import styles from './player.css?raw';
import { parseTourDocument } from '@sniptale/runtime-contracts/scenario/tour-parser';
import {
  tourFontUsage,
  type TourDocument,
  type TourImage,
} from '@sniptale/runtime-contracts/scenario/types/tour';
import type { LibraryFont } from '@sniptale/runtime-contracts/validation/text';

/** Passive artwork is disposable and never enters the authored project contract. */
export function prepareTourWindowHeaders(tour: TourDocument): Record<string, string> {
  const header = tour.stage.windowHeader;
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const slide of tour.slides) {
    if (slide.kind !== 'image' || !slide.image) continue;
    const source = slide.image;
    const key = `${source.width}x${source.height}`;
    if (!result[key])
      result[key] =
        `data:image/svg+xml;charset=utf-8,${encodeURIComponent(composeWindowHeaderSvg(header, source))}`;
  }
  return result;
}

export interface TourPlayerLabels {
  musicMute?: string;
  musicUnmute?: string;
  musicRetry?: string;
  musicBlocked?: string;
  musicError?: string;
  audioBlocked?: string;
  audioError?: string;
  narrationReplay?: string;
  narrationPause?: string;
  narrationResume?: string;
  volume?: string;
  mute?: string;
  unmute?: string;
  resize?: string;
  expand: string;
  collapse: string;
  previous: string;
  next: string;
  contents: string;
  close: string;
  restart: string;
  finished: string;
  empty: string;
  point: string;
  details: string;
  fullView?: string;
  authoredView?: string;
  end?: string;
  manual?: string;
  showHints?: string;
  hideHints?: string;
  play: string;
  pause: string;
  seek: string;
  retry: string;
  loading: string;
  mediaError: string;
  choose: string;
}
export interface TourPlayerAsset {
  id: string;
  mime: string;
  base64: string;
}
const imageMimes = new Set(['image/png', 'image/jpeg', 'image/webp']);
const audioMimes = new Set([
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/mpeg',
  'audio/wav',
  'audio/x-wav',
]);

/** Fixed executable digest is generated from the bundled player, never from restored metadata. */
export async function getTourPlayerRuntimeHash(): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(script));
  return btoa(String.fromCharCode(...new Uint8Array(digest)));
}
function escape(value: string): string {
  return value.replace(
    /[&<>"']/gu,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!
  );
}
// Project only the two known bundled faces; authored font declarations cannot enter the artifact.
function playerFontStyles(): string {
  const sources = new Map([
    [
      './golos-ui/golos-ui-vf.woff2',
      { family: 'Sniptale Interface', weight: '400 700', data: golosVariable },
    ],
    [
      './golos-text/golos-text-vf.woff2',
      { family: 'Sniptale Text', weight: '400 900', data: documentVariable },
    ],
  ]);
  const faces = [...interfaceFaces.matchAll(/@font-face\s*\{[^}]*\}/gu)]
    .map(([block]) => block)
    .filter((block) => /font-family:\s*'Sniptale (?:Interface|Text)'\s*;/u.test(block));
  if (faces.length !== sources.size) throw new Error('Unexpected Tour interface font weights.');
  const seen = new Set<string>();
  const embedded = faces.map((face) => {
    const urls = [...face.matchAll(/url\(\s*(['"])([^'"]+)\1\s*\)/gu)];
    const url = urls[0]?.[2];
    const source = url ? sources.get(url) : undefined;
    if (urls.length !== 1 || !url || !source || seen.has(url))
      throw new Error('Unexpected Tour interface font source.');
    if (
      !face.includes(`font-family: '${source.family}';`) ||
      !face.includes(`font-weight: ${source.weight};`)
    )
      throw new Error('Unexpected Tour interface font weight range.');
    seen.add(url);
    return face.replace(url, source.data);
  });
  const fontProperties = [
    ['interface', /--sniptale-font-interface:\s*([^;]+);/gu],
    ['document-sans', /--sniptale-font-document-sans:\s*([^;]+);/gu],
  ] as const;
  const properties = fontProperties.map(([role, pattern]) => {
    const families = [...designTokens.matchAll(pattern)];
    if (families.length !== 1) throw new Error('Unexpected Tour interface font family.');
    return `--sniptale-font-${role}:${families[0]![1]};`;
  });
  return `${embedded.join('\n')}\n:root{${properties.join('')}}`;
}
function imageProjection(image: TourImage | null) {
  if (!image) return null;
  return { assetId: image.assetId, width: image.width, height: image.height, alt: image.alt };
}

function selectAssets<T extends { id: string; mime: string }>(
  tour: TourDocument,
  inputAssets: readonly T[]
) {
  const required = new Map<string, 'image' | 'audio'>();
  if (tour.stage.image) required.set(tour.stage.image.assetId, 'image');
  for (const slide of tour.slides.filter(
    (slide) => slide.kind === 'navigation' || slide.actions.length
  )) {
    if (slide.kind === 'image' && slide.requiresTargetReview)
      throw new Error('Tour image targets require review before export.');
    const image = slide.kind === 'image' ? slide.image : slide.background.image;
    if (image) {
      if (required.get(image.assetId) === 'audio') throw new Error('Conflicting tour media roles.');
      required.set(image.assetId, 'image');
    }
    for (const target of getTourNarrationTargets(slide)) {
      if (!target.narration) continue;
      if (required.get(target.narration.assetId) === 'image')
        throw new Error('Conflicting tour media roles.');
      required.set(target.narration.assetId, 'audio');
    }
    if (slide.kind === 'image' && slide.masks.some((mask) => mask.kind === 'redact'))
      throw new Error('Tour redaction must be rasterized before export.');
  }
  if (tour.backgroundMusic) {
    const id = tour.backgroundMusic.assetId;
    if (required.get(id) === 'image') throw new Error('Conflicting tour media roles.');
    required.set(id, 'audio');
  }
  const seen = new Set<string>();
  const assets = inputAssets.flatMap((asset) => {
    if (seen.has(asset.id)) throw new Error('Duplicate tour media.');
    seen.add(asset.id);
    const kind = required.get(asset.id);
    if (!kind) return [];
    if (!(kind === 'image' ? imageMimes : audioMimes).has(asset.mime))
      throw new Error('Invalid embedded tour media.');
    return [asset];
  });
  if ([...required.keys()].some((id) => !seen.has(id))) throw new Error('Missing tour media.');
  return assets;
}

type TourPlayerInput = {
  tour: TourDocument;
  title: string;
  labels: TourPlayerLabels;
  /** Implemented by the trusted font library, never read from the project. */
  embedFonts?: (
    usage: ReadonlyMap<LibraryFont, string>,
    additional: readonly LibraryFont[]
  ) => Promise<{ css: string; licenses: string }>;
};

/** Fixed executable source, inert authored JSON and embedded media form the exact preview/export artifact. */
async function buildTourPlayerShell(args: TourPlayerInput): Promise<readonly [string, string]> {
  const parsed = parseTourDocument(args.tour);
  if (parsed.status !== 'ok') throw new Error('Invalid tour.');
  const tour = {
    ...parsed.document,
    slides: parsed.document.slides.filter(
      (slide) => slide.kind === 'navigation' || slide.actions.length
    ),
  };
  const plan = buildTourPlaybackPlan(tour);
  if (!plan.actionCount) throw new Error('Add an action before exporting the tour.');
  const actionIds = new Set(
    plan.entries.flatMap((entry) => (entry.actionId ? [entry.actionId] : []))
  );
  for (const slide of tour.slides) {
    if (
      slide.kind === 'image' &&
      slide.actions.some((entry) => entry.type === 'hotspot') &&
      !slide.image
    )
      throw new Error('Missing tour image.');
    if (
      slide.kind === 'navigation' &&
      slide.buttons.some(({ action }) =>
        action.kind === 'action'
          ? !actionIds.has(action.actionId)
          : action.kind === 'slide' &&
            !plan.entries.some((entry) => entry.sourceSlideId === action.slideId)
      )
    )
      throw new Error('Tour navigation target is missing.');
  }
  const { audioResources: _materials, ...viewerTour } = tour;
  const usage = tourFontUsage(tour);
  const additional = [...usage.keys()].filter((id) => id !== 'face-golos');
  const embedded = usage.size ? await args.embedFonts?.(usage, additional) : undefined;
  if ((additional.length && !embedded?.css) || /[<>]/u.test(embedded?.css ?? ''))
    throw new Error('Tour font is unavailable.');
  const payload = {
    headers: prepareTourWindowHeaders(tour),
    tour: {
      ...viewerTour,
      stage: {
        ...tour.stage,
        ...(tour.stage.image !== undefined ? { image: imageProjection(tour.stage.image) } : {}),
      },
      slides: tour.slides.map((slide) => {
        if (slide.kind === 'navigation')
          return {
            ...slide,
            background: { ...slide.background, image: imageProjection(slide.background.image) },
          };
        const { origin: _origin, ...rendering } = slide;
        return { ...rendering, image: imageProjection(slide.image) };
      }),
    },
    labels: args.labels,
  };
  const json = JSON.stringify(payload)
    .replace(/</gu, '\\u003c')
    .replace(/\u2028/gu, '\\u2028')
    .replace(/\u2029/gu, '\\u2029');
  const hash = await getTourPlayerRuntimeHash();
  const policy = `default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; img-src data:; media-src data:; font-src data:; base-uri 'none'; form-action 'none'`;
  const labels = args.labels;
  return [
    `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${escape(policy)}">
<title>${escape(args.title)}</title>
<style>${playerFontStyles()}\n${embedded?.css ?? ''}\n${styles}</style>
</head>
<body>
<pre hidden data-tour-interface-font-license>${escape(interfaceLicense)}</pre>
<pre hidden data-tour-document-font-license>${escape(documentLicense)}</pre>
${embedded?.licenses ? `<pre hidden data-tour-font-licenses>${escape(embedded.licenses)}</pre>` : ''}
<main id="tour-player">
<div class="tour-viewport" data-tour-viewport>
<section class="tour-stage" data-tour-stage>
<div class="tour-scene" data-tour-scene>
</div>
</section>
<aside class="tour-hint" data-tour-hint hidden>
<div class="tour-hint-header">
<button class="tour-button tour-caption-title" data-tour-hint-toggle hidden aria-expanded="true"
 aria-label="${escape(labels.collapse)}">
<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
<path d="m6 15 6-6 6 6"/>
</svg>
</button>
<button class="tour-button" data-tour-hint-close aria-label="${escape(labels.close)}">
<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
<path d="m6 6 12 12M6 18 18 6"/>
</svg>
</button>
</div>
<div class="tour-hint-text" data-tour-hint-text></div>
<div class="tour-hint-controls">
<button class="tour-button" data-tour-hint-previous aria-label="${escape(labels.previous)}">
<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
<path d="m15 18-6-6 6-6"/>
</svg>
</button>
<span data-tour-hint-point-count hidden></span>
<span data-tour-hint-count hidden></span>
<button class="tour-button" data-tour-hint-next aria-label="${escape(labels.next)}">
<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
<path d="m9 18 6-6-6-6"/>
</svg>
</button>
</div>
</aside>
<dialog class="tour-navigation" data-tour-navigation aria-label="${escape(labels.contents)}">
</dialog>
</div>
<footer class="tour-toolbar">
<div class="tour-feedback">
<span class="tour-title" data-tour-title aria-live="polite">
</span>
<span class="tour-playback-status" data-tour-status role="status" hidden></span>
</div>
<div class="tour-controls">
<div class="tour-playback" data-tour-playback></div>
<div class="tour-nav">
<button class="tour-button tour-icon-button" data-tour-previous
 aria-label="${escape(labels.previous)}" title="${escape(labels.previous)}">
<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
<path d="m15 18-6-6 6-6"/>
</svg>
</button>
<span class="tour-counter" data-tour-counter aria-live="polite">
</span>
<button class="tour-button tour-icon-button" data-tour-next
 aria-label="${escape(labels.next)}" title="${escape(labels.next)}">
<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
<path d="m9 18 6-6-6-6"/>
</svg>
</button>
</div>
<button id="hints" class="tour-button tour-icon-button" data-tour-hints aria-pressed="true"
 aria-label="${escape(labels.showHints || labels.details)}">
<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
<path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H3l2-5a8.5 8.5 0 1 1 16-3.5Z"/>
</svg>
</button>
<button class="tour-button tour-contents-trigger" data-tour-contents
 aria-haspopup="dialog" aria-expanded="false"
 aria-label="${escape(labels.contents)}" title="${escape(labels.contents)}">
<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>
</svg>
<span>${escape(labels.contents)}</span>
</button>
</div>
</footer>
</main>
<script id="tour-data" type="application/json">${json.slice(0, -1)},"assets":[`,
    `]}</script>
<script>${script}</script>
</body>
</html>`,
  ] as const;
}

/** Small fixtures and existing consumers use the same shell and media validation. */
export async function buildTourPlayerHtml(
  args: TourPlayerInput & {
    assets: readonly TourPlayerAsset[];
  }
): Promise<string> {
  const [start, end] = await buildTourPlayerShell(args);
  const assets = selectAssets(args.tour, args.assets).map((asset) => {
    if (!asset.base64 || !/^[A-Za-z0-9+/]+={0,2}$/u.test(asset.base64))
      throw new Error('Invalid embedded tour media.');
    return { id: asset.id, src: `data:${asset.mime};base64,${asset.base64}` };
  });
  return start + JSON.stringify(assets).slice(1, -1).replace(/</gu, '\\u003c') + end;
}

/** Encodes bounded chunks once; preview and save retain the identical immutable Blob. */
export async function buildTourPlayerBlob(
  args: TourPlayerInput & {
    assets: readonly { id: string; mime: string; blob: Blob }[];
    signal: AbortSignal;
  }
): Promise<Blob> {
  args.signal.throwIfAborted();
  const [start, end] = await buildTourPlayerShell(args);
  const parts: BlobPart[] = [start];
  let index = 0;
  for (const asset of selectAssets(args.tour, args.assets)) {
    if (!asset.blob.size) throw new Error('Empty tour media.');
    const id = JSON.stringify(asset.id).replace(/</gu, '\\u003c');
    parts.push(`${index++ ? ',' : ''}{"id":${id},"src":"data:${asset.mime};base64,`);
    for (let offset = 0; offset < asset.blob.size; offset += 96 * 1024) {
      args.signal.throwIfAborted();
      const bytes = new Uint8Array(
        await asset.blob.slice(offset, offset + 96 * 1024).arrayBuffer()
      );
      let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      parts.push(btoa(binary));
    }
    parts.push('"}');
  }
  args.signal.throwIfAborted();
  parts.push(end);
  return new Blob(parts, { type: 'text/html;charset=utf-8' });
}
