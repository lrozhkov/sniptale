import { useEffect, useId, useRef, useState } from 'react';
import { libraryFontFamily } from '@sniptale/runtime-contracts/validation/text';
import type { FontEntry } from '../../workflows/fonts/catalog';
import { fontSource, prepareLibraryFonts } from '../../workflows/fonts/prepare';
import { translate } from '../../platform/i18n';
import { weightRange } from '../../features/fonts/types';

async function preview(font: FontEntry, alias: string) {
  if (font.source === 'bundled') {
    await prepareLibraryFonts([font.id], { strict: true });
    return { family: libraryFontFamily(font.id) };
  }
  const source =
    font.source === 'system'
      ? `local("${CSS.escape(font.postscriptName)}")`
      : (await fontSource(font.id, false)).sources[0]!.bytes;
  const face = await new FontFace(alias, source, {
    weight: weightRange(font),
    style: font.italic ? 'italic' : 'normal',
  }).load();
  return { family: '"' + alias + '"', face };
}

function hasSample(family: string, text: string) {
  const context = document.createElement('canvas').getContext('2d');
  if (!context) return false;
  const measure = (fallback: string) => {
    context.font = `32px ${family}, ${fallback}`;
    return context.measureText(text).width;
  };
  return measure('serif') === measure('monospace');
}

export function FontSample({
  font,
  label,
  hint = label,
  text,
  weight = 400,
}: {
  font: FontEntry;
  label: string;
  hint?: string;
  text: string;
  weight?: number;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const alias = 'Sniptale-sample-' + useId().replace(/[^a-zA-Z0-9]/gu, '');
  const [sample, setSample] = useState<{ family?: string; title?: string }>({});
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof FontFace === 'undefined') return;
    let active = true;
    let face: FontFace | undefined;
    const start = () => {
      void preview(font, alias)
        .then((result) => {
          if (!active) return;
          if ('face' in result && result.face) {
            face = result.face;
            document.fonts.add(face);
          }
          setSample(
            hasSample(result.family, text || label)
              ? { family: result.family }
              : { title: translate('fonts.unsupported') }
          );
        })
        .catch(() => {
          if (active) setSample({ title: translate('fonts.unavailable') });
        });
    };
    const observer =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver((items) => {
            if (items.some((entry) => entry.isIntersecting)) {
              observer?.disconnect();
              start();
            }
          });
    if (observer) observer.observe(node);
    else start();
    return () => {
      active = false;
      observer?.disconnect();
      if (face) document.fonts.delete(face);
    };
  }, [alias, font, text, label]);

  return (
    <>
      <span
        ref={ref}
        className="font-sample"
        title={sample.title ? hint + ' · ' + sample.title : hint}
        style={
          sample.family
            ? {
                fontFamily: sample.family,
                fontStyle: font.italic ? 'italic' : 'normal',
                fontWeight: Math.max(font.minWeight, Math.min(weight, font.maxWeight)),
              }
            : undefined
        }
      >
        {sample.family && text ? text : label}
      </span>
      {sample.family && (text || /ding|symbol|emoji|d050000l|icon|awesome/iu.test(font.family)) && (
        <span className="font-sample-caption">{label}</span>
      )}
    </>
  );
}
