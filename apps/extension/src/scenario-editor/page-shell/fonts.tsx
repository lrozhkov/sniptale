import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  isPortableLibraryFont,
  type LibraryFont,
} from '@sniptale/runtime-contracts/validation/text';
import type { GuideStyle } from '@sniptale/runtime-contracts/scenario/types/guide';
import type { Translate } from '../../platform/i18n';
import { FontField } from '../../ui/font-field';
import { SegmentedRow } from '../../ui/compact-inspector-controls';
import { InspectorParameterRow } from '../../ui/compact-inspector-controls/layout';
import { prepareLibraryFonts } from '../../workflows/fonts/prepare';

type PortableChoice = 'sans' | LibraryFont;

/** Both document formats ship Golos Text already, including projects saved as "sans". */
export function ScenarioFontField({
  editor,
  value,
  text,
  weight,
  italic,
  disabled,
  onChange,
  t,
}: {
  editor: 'guide' | 'tour';
  value: GuideStyle['font'];
  text: string;
  weight?: number | undefined;
  italic?: boolean | undefined;
  disabled: boolean;
  onChange: (font: PortableChoice) => void;
  t: Translate;
}) {
  const label = t('scenario.editor.appearanceFont');
  const family = value === 'sans' ? 'face-golos' : value;
  const custom =
    isPortableLibraryFont(family) && family !== 'face-golos' && family !== 'face-literata';
  const [nameSlot, setNameSlot] = useState<HTMLSpanElement | null>(null);
  const select = (font: LibraryFont) => {
    if (!disabled && isPortableLibraryFont(font)) onChange(font === 'face-golos' ? 'sans' : font);
  };
  return (
    <>
      <InspectorParameterRow
        label={label}
        labelAccessory={custom ? <span ref={setNameSlot} className="inline-flex" /> : null}
      >
        <FontField
          editor={editor}
          label={label}
          value={family}
          text={text}
          weight={weight}
          italic={italic}
          disabled={disabled}
          onChange={select}
        >
          {(name) => (
            <>
              {custom &&
                nameSlot &&
                createPortal(
                  <span className="max-w-14 truncate" title={name}>
                    {name}
                  </span>,
                  nameSlot
                )}
              <SegmentedRow
                ariaLabel={custom ? `${label} · ${name}` : label}
                columns={2}
                value={family}
                options={[
                  { value: 'face-golos', label: t('scenario.editor.appearanceSans'), disabled },
                  { value: 'face-literata', label: t('scenario.editor.appearanceSerif'), disabled },
                ]}
                onChange={(font) => {
                  if (isPortableLibraryFont(font)) select(font);
                }}
              />
            </>
          )}
        </FontField>
      </InspectorParameterRow>
      {value === 'serif' && (
        <p className="guide-inspector-hint">{t('scenario.editor.legacySerif')}</p>
      )}
    </>
  );
}

/** Content edits alone do not re-load the fonts or disturb playback. */
export function useScenarioFonts(fonts: readonly LibraryFont[]) {
  const key = fonts.join(',');
  const [result, setResult] = useState<{ key: string; failed: boolean }>();
  useEffect(() => {
    if (!key) return;
    const request = new AbortController();
    const { signal } = request;
    const prepare = async () => {
      let failed = false;
      for (const id of key.split(',')) {
        try {
          await prepareLibraryFonts([id], { portable: true, strict: true, signal });
        } catch {
          failed = true;
        }
        if (signal.aborted) return;
      }
      setResult({ key, failed });
      if (failed) window.addEventListener('focus', prepare, { once: true, signal });
    };
    void prepare();
    return () => request.abort();
  }, [key]);
  if (!key) return 'ready';
  if (result?.key !== key) return 'pending';
  return result.failed ? 'failed' : 'ready';
}
