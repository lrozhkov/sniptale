import type { CalloutSettings } from '@sniptale/runtime-contracts/highlighter/callout';
import { isLibraryFont, type LibraryFont } from '@sniptale/runtime-contracts/validation/text';
import type { FrameAnnotationVisualState } from '../model';
import { getFrameCallouts } from './collection';
import { resolveCalloutCustomCss } from '../../callout-custom-css';

export const FRAME_CALLOUT_HANDWRITTEN_FONT_LOAD = '400 16px "Sniptale Handwritten"';
const FRAME_CALLOUT_FONT_PROBE_TEXT = 'AaБб';

/** Covers all callouts, including independently styled titles and secondary notes. */
export function getFrameCalloutLibraryFonts(
  frame: FrameAnnotationVisualState,
  includeInactive = false
): LibraryFont[] {
  const result = new Set<LibraryFont>();
  for (const callout of getFrameCallouts(frame)) {
    if (!includeInactive && !callout.enabled) continue;
    const { typography, title } = callout.style;
    if (isLibraryFont(typography.fontFamily)) result.add(typography.fontFamily);
    if ((includeInactive || title.enabled) && isLibraryFont(title.fontFamily)) {
      result.add(title.fontFamily);
    }
  }
  return [...result];
}

export function requiresFrameCalloutHandwrittenFont(
  callout: CalloutSettings | undefined
): callout is CalloutSettings {
  if (callout?.enabled !== true) return false;
  if (callout.style.typography.fontFamily === 'cursive') return true;
  if (callout.style.title.enabled && callout.style.title.fontFamily === 'cursive') return true;
  const customStyles = resolveCalloutCustomCss(callout.style.customCss).styles;
  return [customStyles.body.fontFamily, customStyles.title.fontFamily].some(
    (family) => typeof family === 'string' && family.includes('Sniptale Handwritten')
  );
}

export function getFrameCalloutFontProbeText(callout: CalloutSettings): string {
  return [FRAME_CALLOUT_FONT_PROBE_TEXT, callout.content.titleText, callout.content.bodyHtml]
    .filter(Boolean)
    .join(' ');
}

export async function loadFrameCalloutHandwrittenFont(
  document: { fonts: Pick<FontFaceSet, 'check' | 'load'> },
  text: string
): Promise<boolean> {
  const fonts = document.fonts;
  if (!fonts) return false;
  const loaded = await fonts.load(FRAME_CALLOUT_HANDWRITTEN_FONT_LOAD, text);
  return loaded.length > 0 && fonts.check(FRAME_CALLOUT_HANDWRITTEN_FONT_LOAD, text);
}
