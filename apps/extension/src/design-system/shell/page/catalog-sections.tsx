import { useEffect, useRef, useState } from 'react';
import { translate, type AppLocale } from '../../../platform/i18n';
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

export function DesignSystemTokenGroupsSection({
  locale,
  theme,
}: {
  locale: AppLocale;
  theme: AppTheme;
}) {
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
  }, [theme]);
  return (
    <section id="tokens" ref={section}>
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
                  <dd>{values[token] || '—'}</dd>
                </div>
              );
            })}
          </dl>
        </article>
      ))}
    </section>
  );
}
