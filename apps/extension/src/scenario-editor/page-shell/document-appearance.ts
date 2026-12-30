import type { CSSProperties } from 'react';
import {
  isPortableLibraryFont,
  libraryFontFamily,
  type LibraryFont,
} from '@sniptale/runtime-contracts/validation/text';
import {
  guideParagraphText,
  resolveGuideNumbering,
  resolveGuideTextStyle,
} from '../../features/scenario/project/public';
import type {
  GuideStyle,
  GuideBlock,
  GuideProject,
  GuideParagraph,
} from '@sniptale/runtime-contracts/scenario/types/guide';

const palettes = {
  paper: {
    surface: '#ffffff',
    text: '#202124',
    muted: '#606773',
    border: '#dfe2e7',
    accent: '#514ac4',
  },
  warm: {
    surface: '#fffaf0',
    text: '#30291f',
    muted: '#706454',
    border: '#e3d8c5',
    accent: '#98541b',
  },
  graphite: {
    surface: '#20222c',
    text: '#f3f4f6',
    muted: '#b8bec9',
    border: '#535966',
    accent: '#b4b2ff',
  },
};

type GuideDocumentStyle = CSSProperties & Record<`--guide-${string}`, string>;

const sans = 'var(--sniptale-font-document-sans, var(--sniptale-font-sans))';

export type GuideFontSample = { text: string; weight?: number; italic?: boolean };

function firstPhrase(paragraphs: GuideParagraph[]): GuideFontSample | undefined {
  for (const paragraph of paragraphs) {
    const first = paragraph.runs.find((run) => run.text.trim());
    if (first) return { text: first.text, weight: first.bold ? 700 : 400, italic: first.italic };
  }
  return undefined;
}

export function guideFontSample(items: GuideProject['items']): GuideFontSample {
  for (const item of items) {
    if (item.title.trim()) return { text: item.title, weight: 700 };
    if (item.kind === 'section') {
      const sample = firstPhrase(item.paragraphs);
      if (sample) return sample;
      continue;
    }
    for (const block of item.blocks) {
      if (block.kind === 'heading' && block.text.trim()) return { text: block.text, weight: 650 };
      if (block.kind === 'image' && block.caption.trim()) return { text: block.caption };
      if (block.kind === 'text' || block.kind === 'note') {
        const sample = firstPhrase(block.paragraphs);
        if (sample) return sample;
      }
    }
  }
  return { text: '' };
}

function documentFamily(font: GuideStyle['font']) {
  if (font === 'serif') return 'Georgia, "Times New Roman", serif';
  return isPortableLibraryFont(font) && font !== 'face-golos'
    ? `${libraryFontFamily(font)}, ${sans}`
    : sans;
}

export class GuideFontUnavailableError extends Error {
  constructor(
    readonly legacy = false,
    readonly character?: string
  ) {
    super('Guide font unavailable.');
  }
}

/** Both the font projection and the streamed HTML must fit the standalone viewer's budget. */
export class GuideHtmlBudgetError extends Error {
  constructor() {
    super('Guide preview budget exceeded');
  }
}

/** Only document text and effective step overrides can require additional embedded bytes. */
export function guideDocumentFonts(project: GuideProject, standalone = false) {
  const fonts = new Set<LibraryFont>();
  const add = (font: GuideStyle['font']) => {
    if (font === 'sans' || font === 'face-golos') return;
    if (isPortableLibraryFont(font)) fonts.add(font);
    else if (standalone) throw new GuideFontUnavailableError(font === 'serif');
  };
  add(project.style.font);
  for (const item of project.items) {
    if (item.kind === 'step' && item.styleOverrides.font !== undefined)
      add(item.styleOverrides.font);
  }
  return [...fonts];
}

/** Match the reader's visible content, excluding image metadata, links and navigation controls. */
export function guideFontUsage(project: GuideProject) {
  const usage = new Map<LibraryFont, string>();
  const numbers = resolveGuideNumbering(project.items);
  const add = (font: GuideStyle['font'], text: string) => {
    const id = font === 'sans' ? 'face-golos' : font;
    if (text && isPortableLibraryFont(id)) usage.set(id, (usage.get(id) ?? '') + text);
  };
  add(project.style.font, project.name);
  for (const item of project.items) {
    if (item.kind === 'section') {
      add(project.style.font, item.title);
      add(project.style.font, guideParagraphText(item.paragraphs));
      continue;
    }
    const font = item.styleOverrides.font ?? project.style.font;
    add(font, numbers.get(item.id)?.label ?? '');
    add(font, item.title);
    for (const block of item.blocks) {
      if (block.kind === 'heading') add(font, block.text);
      if (block.kind === 'image') add(font, block.caption);
      if (block.kind === 'text' || block.kind === 'note')
        add(font, guideParagraphText(block.paragraphs));
    }
  }
  return usage;
}

/** Projects canonical appearance into local document variables, independent of app chrome. */
export function guideDocumentStyle(style: GuideStyle): GuideDocumentStyle {
  const palette = palettes[style.theme];
  return {
    '--guide-paper': palette.surface,
    '--guide-ink': palette.text,
    '--guide-muted': palette.muted,
    '--guide-border': palette.border,
    '--guide-accent': style.accentColor ?? palette.accent,
    '--guide-font': documentFamily(style.font),
    '--guide-padding': { compact: '1.25rem', comfortable: '2rem', spacious: '3rem' }[style.density],
    '--guide-gap': { compact: '0.75rem', comfortable: '1.25rem', spacious: '2rem' }[style.density],
    '--guide-width': { narrow: '640px', standard: '900px', wide: '1200px' }[style.contentWidth],
    '--guide-image-border': { none: '0px', subtle: '1px', strong: '3px' }[style.imageBorder],
    '--guide-number-background': style.numberStyle === 'plain' ? 'transparent' : palette.border,
  };
}

/** Shared heading hierarchy stays between ordinary body and the fixed step title. */
export function guideTextAppearance(
  block: Extract<GuideBlock, { kind: 'heading' | 'text' | 'note' }>
): CSSProperties {
  const style = resolveGuideTextStyle(block.textStyle);
  const scale =
    block.kind === 'heading'
      ? { small: 1.125, normal: 1.25, large: 1.375 }[block.textStyle?.size ?? 'normal']
      : style.scale;
  return {
    fontSize: `${scale}rem`,
    textAlign: style.alignment,
  };
}

/** Complementary percentages share one row, including the inter-block gap. */
export function guideBlockWidthStyle(percent: number, minHeight = 0): GuideDocumentStyle {
  return {
    '--guide-block-min-height': `${minHeight}px`,
    '--guide-block-width': `${percent}%`,
    '--guide-block-gap-share': String(1 - percent / 100),
  };
}
