import type { ScenarioMetadataSection } from './types';

export function ScenarioMetadataSectionView(props: ScenarioMetadataSection) {
  return (
    <section
      className="grid min-w-0 gap-2 rounded-[var(--sniptale-radius-md)] border
        border-[color:var(--sniptale-control-edge)] bg-[var(--sniptale-color-field)] p-3"
    >
      <h2
        className="m-0 [font-family:var(--sniptale-font-interface)] text-[13px] leading-5
          font-[var(--sniptale-font-weight-interface-heading)]
          text-[var(--sniptale-color-text-primary-strong)]"
      >
        {props.title}
      </h2>
      <dl className="m-0 grid divide-y divide-[var(--sniptale-color-border-subtle)]">
        {props.items.map((item) => (
          <div
            key={`${props.title}-${item.label}`}
            className="grid min-h-[var(--sniptale-control-height)] min-w-0 grid-cols-1 items-start
              gap-x-3 gap-y-0.5 py-1.5 min-[440px]:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]"
          >
            <dt
              className="min-w-0 [font-family:var(--sniptale-font-interface)] text-[12px]
                leading-[18px] text-[var(--sniptale-color-text-secondary)] [overflow-wrap:anywhere]"
            >
              {item.label}
            </dt>
            <dd
              className="m-0 min-w-0 !select-text [font:var(--sniptale-control-value-font)]
                tabular-nums [overflow-wrap:anywhere] text-[var(--sniptale-color-text-primary)]"
            >
              {item.value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
