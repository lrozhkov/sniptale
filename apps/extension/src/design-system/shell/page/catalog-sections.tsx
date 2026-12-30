import { ProductInput, ProductRange, ProductToggle } from '@sniptale/ui/product-form-controls';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { AudioLines, MicOff, Monitor, RotateCcw, TriangleAlert } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { translate, type AppLocale } from '../../../platform/i18n';
import {
  normalizePaletteHex,
  paletteContrast,
  paletteIssues,
  resolvePalette,
  suggestPaletteColor,
} from '../../../contracts/settings/palette-colors';
import type { PalettePreview } from '../../theme';
import { GlassSelect } from '../../../ui/glass-select';
import { PaletteChoices } from './primitives';
import type { AppTheme } from '../../../ui/theme';
import { DESIGN_TOKEN_GROUPS } from '../../catalog/registry';

function sampleStyle(token: string) {
  const value = 'var(' + token + ')';
  if (token.startsWith('--sniptale-radius') || token.endsWith('-radius'))
    return { borderRadius: value };
  if (token.startsWith('--sniptale-shadow')) return { boxShadow: value };
  if (token.includes('-color-') || token.endsWith('-edge')) return { background: value };
  return undefined;
}

type PaletteSampleProps = { locale: AppLocale; theme: AppTheme; palette: PalettePreview };

function AccentPreview({ locale, theme, palette }: PaletteSampleProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const label = translate('designSystem.page.paletteAccent', locale);
  const { selected, overrides } = palette.profile;
  const input = draft ?? palette.colors.accent;
  const hex = normalizePaletteHex(input);
  const patch = { ...overrides[selected], accent: hex ?? palette.colors.accent };
  const candidate = resolvePalette(theme, selected, patch);
  const problem = paletteIssues(theme, candidate)[0];
  const feedback = useId();
  const reset = () => {
    setDraft(null);
    palette.setAccent(null);
  };
  return (
    <form
      className="palette-accent"
      onSubmit={(event) => {
        event.preventDefault();
        if (hex && !problem) {
          palette.setAccent(hex);
          setDraft(null);
        }
      }}
    >
      <div className="palette-line">
        <label htmlFor={feedback + '-accent'}>{label}</label>
        <span className="palette-contrast">
          {translate('designSystem.page.paletteContrast', locale)}{' '}
          {paletteContrast(candidate.accent, candidate.panel).toFixed(2)}∶1
        </span>
      </div>
      <div className="palette-actions">
        <span className="palette-input">
          <span aria-hidden="true" style={{ backgroundColor: hex ?? palette.colors.accent }} />
          <ProductInput
            id={feedback + '-accent'}
            value={input}
            spellCheck={false}
            autoComplete="off"
            invalid={!hex || !!problem}
            aria-invalid={!hex || !!problem}
            aria-describedby={feedback}
            onChange={(event) => setDraft(event.currentTarget.value)}
          />
        </span>
        <ProductActionButton
          type="submit"
          className="palette-try"
          compact
          disabled={!hex || !!problem}
        >
          {translate('designSystem.page.paletteTry', locale)}
        </ProductActionButton>
        <ProductActionButton
          tone="secondary"
          compact
          aria-label={translate('designSystem.page.paletteReset', locale)}
          disabled={draft === null && !overrides[selected]?.accent}
          onClick={reset}
        >
          <RotateCcw size={15} aria-hidden="true" />
        </ProductActionButton>
      </div>
      <div id={feedback} aria-live="polite" className="palette-feedback">
        {!hex ? (
          translate('designSystem.page.paletteInvalid', locale)
        ) : problem ? (
          <>
            <span>
              {problem.foreground} / {problem.background} · {problem.ratio.toFixed(2)}∶1
            </span>
            <button
              type="button"
              onClick={() => {
                const suggestion = suggestPaletteColor(theme, selected, patch, 'accent');
                if (suggestion) setDraft(suggestion);
              }}
            >
              {translate('designSystem.page.paletteSuggest', locale)}
            </button>
          </>
        ) : null}
      </div>
    </form>
  );
}

function PaletteTimeline({ locale, audio }: { locale: AppLocale; audio: boolean }) {
  const [position, setPosition] = useState(12);
  const [track, setTrack] = useState<'video' | 'audio'>('video');
  const video = translate('designSystem.page.paletteVideo', locale);
  const sound = translate('designSystem.page.paletteAudio', locale);
  const active = audio ? track : 'video';
  return (
    <div className="palette-timeline">
      <div className="palette-line">
        <strong>{translate('designSystem.page.paletteRecording', locale)}</strong>
        <span className="palette-time">00:{String(position).padStart(2, '0')} / 00:30</span>
      </div>
      <ProductRange
        aria-label={translate('designSystem.page.palettePosition', locale)}
        min={0}
        max={30}
        value={position}
        onChange={(event) => setPosition(event.currentTarget.valueAsNumber)}
      />
      <div
        className="palette-tracks"
        role="group"
        aria-label={translate('designSystem.page.paletteSelection', locale)}
      >
        <button type="button" onClick={() => setTrack('video')} aria-pressed={active === 'video'}>
          <Monitor size={15} aria-hidden="true" />
          {video}
          <span className="palette-clip" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => setTrack('audio')}
          aria-pressed={active === 'audio'}
          disabled={!audio}
        >
          <AudioLines size={15} aria-hidden="true" />
          {sound}
          <span className="palette-clip palette-wave" aria-hidden="true" />
        </button>
        <span className="palette-playback" aria-hidden="true">
          <span style={{ left: (position / 30) * 100 + '%' }} />
        </span>
      </div>
    </div>
  );
}

function PaletteSample(props: PaletteSampleProps) {
  const { locale, theme, palette } = props;
  const [audio, setAudio] = useState(true);
  const [source, setSource] = useState('tab');
  const label = translate('designSystem.page.paletteSource', locale);
  const sound = translate('designSystem.page.paletteAudio', locale);
  return (
    <div data-ui="design-system.palette-preview" className="palette-preview">
      <div className="palette-line palette-title">
        <h2>{translate('designSystem.page.palettePreview', locale)}</h2>
        <span>{translate('designSystem.page.paletteHint', locale)}</span>
      </div>
      <PaletteChoices {...props} />
      <div className="palette-grid">
        <div className="palette-controls">
          <AccentPreview key={theme + palette.profile.selected} {...props} />
          <div className="palette-line">
            <span>{label}</span>
            <GlassSelect
              portal
              value={source}
              onChange={setSource}
              aria-label={label}
              size="sm"
              options={[
                { value: 'tab', label: translate('designSystem.page.paletteTab', locale) },
                { value: 'window', label: translate('designSystem.page.paletteWindow', locale) },
                { value: 'screen', label: translate('designSystem.page.paletteScreen', locale) },
              ]}
            />
          </div>
          <div className="palette-line">
            <span>{sound}</span>
            <ProductToggle checked={audio} aria-label={sound} onClick={() => setAudio(!audio)} />
          </div>
        </div>
        <PaletteTimeline locale={locale} audio={audio} />
      </div>
      <div className="palette-states">
        <span data-state="warning">
          <TriangleAlert size={16} aria-hidden="true" />
          {translate('designSystem.page.paletteWarning', locale)}
        </span>
        <span data-state="danger">
          <MicOff size={16} aria-hidden="true" />
          {translate('designSystem.page.paletteFailure', locale)}
        </span>
      </div>
    </div>
  );
}

export function DesignSystemTokenGroupsSection({ locale, theme, palette }: PaletteSampleProps) {
  const section = useRef<HTMLElement>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (!section.current) return;
      const style = getComputedStyle(section.current);
      setValues(
        Object.fromEntries(
          DESIGN_TOKEN_GROUPS.flatMap((group) =>
            group.items.map((token) => [token, style.getPropertyValue(token).trim()])
          )
        )
      );
    });
    return () => cancelAnimationFrame(frame);
  }, [theme, palette.colors]);
  return (
    <section id="tokens" ref={section}>
      <PaletteSample locale={locale} theme={theme} palette={palette} />
      <h2>{translate('designSystem.page.tokenGroupsTitle', locale)}</h2>
      <p>{translate('designSystem.page.tokenGroupsDescription', locale)}</p>
      {DESIGN_TOKEN_GROUPS.map((group) => (
        <article key={group.tokenGroupId}>
          <h3>{locale === 'ru' ? group.labelRu : group.labelEn}</h3>
          <dl>
            {group.items.map((token) => {
              const style = sampleStyle(token);
              return (
                <div key={token}>
                  <dt>
                    {style && <i aria-hidden style={style} />}
                    <code>{token}</code>
                  </dt>
                  <dd data-token={token}>{values[token] || '—'}</dd>
                </div>
              );
            })}
          </dl>
        </article>
      ))}
    </section>
  );
}
