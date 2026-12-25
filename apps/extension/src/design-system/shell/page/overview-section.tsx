import { translate, type AppLocale } from '../../../platform/i18n';
export function DesignSystemOverviewSection({
  title,
  locale,
}: {
  title: string;
  locale: AppLocale;
}) {
  return (
    <section id="overview">
      <h1>{title}</h1>
      <p>{translate('designSystem.page.catalogStatsDescription', locale)}</p>
    </section>
  );
}
