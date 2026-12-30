import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { Contrast } from 'lucide-react';
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { paletteDecision } from '../../../contracts/settings/palette-colors';
import { translate } from '../../../platform/i18n';
import {
  getAppThemeSnapshot,
  showStandardPagePalette,
  standardPaletteScope,
  subscribeAppTheme,
  type AppTheme,
} from '../../../ui/theme';

function focusPalette(theme: AppTheme) {
  const opener = document.querySelector<HTMLButtonElement>(
    `[data-ui="settings.palette.open"][data-mode="${theme}"]`
  );
  const target = opener?.closest('details:not([open])')?.querySelector('summary') ?? opener;
  target?.focus({ preventScroll: true });
  target?.scrollIntoView?.({ block: 'center' });
}

/** The first Tab stop remains available even when the current colors pass the checks. */
export function PaletteRecovery(props: {
  atAppearance: boolean;
  locked: boolean;
  onOpenAppearance: () => void;
}) {
  const { theme, colors, paletteFallback } = useSyncExternalStore(
    subscribeAppTheme,
    getAppThemeSnapshot
  );
  const [standard, setStandard] = useState(false);
  const focusAfterNavigation = useRef(false);
  const visible = standard || !!paletteFallback || paletteDecision(theme, colors[theme]) !== 'pass';

  useLayoutEffect(() => (standard ? showStandardPagePalette() : undefined), [standard]);

  useLayoutEffect(() => {
    if (!focusAfterNavigation.current) return;
    focusAfterNavigation.current = false;
    if (props.atAppearance && !props.locked) focusPalette(theme);
  }, [props.atAppearance, props.locked, theme]);

  const openAppearance = () => {
    if (props.atAppearance) {
      focusPalette(theme);
      return;
    }
    focusAfterNavigation.current = true;
    props.onOpenAppearance();
  };

  // When Tab reveals the shortcut, keep the page still through a pointer down/up elsewhere.
  return (
    <div className={visible ? 'shrink-0' : 'relative z-10 h-0 shrink-0'}>
      <div
        {...standardPaletteScope(theme)}
        data-ui="settings.palette.recovery"
        className={visible ? undefined : 'sr-only focus-within:not-sr-only'}
      >
        <div
          className={
            'mx-auto flex max-h-[34dvh] w-full max-w-[1440px] flex-wrap items-center gap-2 ' +
            'overflow-y-auto overscroll-contain px-3 py-1'
          }
        >
          <ProductActionButton
            compact
            data-ui={standard ? 'settings.palette.exit-standard' : 'settings.palette.open-standard'}
            data-command-layout="multiline"
            disabled={props.locked}
            onClick={() => setStandard((current) => !current)}
          >
            <Contrast size={16} aria-hidden />
            {standard
              ? translate('settings.appearance.palette.exitStandard')
              : translate('settings.appearance.palette.openStandard')}
          </ProductActionButton>
          {standard ? (
            <>
              <ProductActionButton
                compact
                tone="secondary"
                data-ui="settings.palette.open-appearance"
                data-command-layout="multiline"
                disabled={props.locked}
                onClick={openAppearance}
              >
                {translate('settings.appearance.palette.openAppearance')}
              </ProductActionButton>
              <p role="status" className="min-w-0 flex-[1_1_22rem] px-2">
                {paletteFallback === 'invalid'
                  ? translate('settings.appearance.palette.invalid')
                  : paletteFallback === 'unavailable'
                    ? translate('settings.appearance.palette.unavailable')
                    : translate('settings.appearance.palette.standardHint')}
              </p>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
