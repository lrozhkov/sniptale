import { useEffect, useRef } from 'react';
import { useInspectorGroupFocusIntent } from './focus';
import type React from 'react';
import { PANEL_META_CLASS_NAME } from '../shared/panel';

export function InspectorGroupSection(props: {
  children: React.ReactNode;
  groupId?: string;
  label?: string;
  meta?: React.ReactNode;
}) {
  const intent = useInspectorGroupFocusIntent();
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!intent || intent.groupId !== props.groupId) return;
    if (intent.detail) {
      const details = section.current?.querySelector<HTMLDetailsElement>(
        `[data-clip-detail="${intent.detail}"] > details`
      );
      if (details) {
        details.open = true;
        details.querySelector('summary')?.scrollIntoView?.({ block: 'start' });
      }
    }
    intent.onHandled?.();
  }, [intent, props.groupId]);
  const headerVisible = props.label || props.meta;

  return (
    <section ref={section} className="space-y-2">
      {headerVisible ? (
        <div className="flex items-baseline justify-between gap-3">
          {props.label ? <p className={PANEL_META_CLASS_NAME}>{props.label}</p> : <span />}
          {props.meta ? (
            <span className="text-xs font-normal text-[var(--sniptale-color-text-secondary)]">
              {props.meta}
            </span>
          ) : null}
        </div>
      ) : null}
      <div className="sniptale-parameter-stack space-y-2">{props.children}</div>
    </section>
  );
}
