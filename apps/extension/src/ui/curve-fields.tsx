import type { KeySpeed } from '@sniptale/runtime-contracts/video/rectangle';
import { KeySpeedGraph } from './key-speed';
import { useState } from 'react';
import { ChevronLeft, ChevronRight, DiamondPlus, DiamondMinus } from 'lucide-react';
import { translate } from '../platform/i18n';
import {
  keySpeed,
  editablePropertyKey,
  MAX_PROPERTY_KEYS,
  type PropertyKey,
} from '../features/video/project/motion/property-keys';
import { ColorField, SelectField } from './compact-inspector-controls';
import { DraftNumericRow } from './compact-inspector-controls/numeric-preview';

type ChannelSpec = { min: number; max: number; step: number; unit: string } | { format: string };
type Point = PropertyKey<string | number>;
export function CurveFields<K extends string>({
  channels,
  labels,
  curves,
  time,
  fields,
  sample,
  speedControl = false,
  snapTarget,
  onChange,
}: {
  channels: readonly K[];
  labels: Record<K, string>;
  curves: Partial<Record<K, readonly Point[]>> | undefined;
  time: number;
  fields: Record<K, ChannelSpec>;
  speedControl?: boolean;
  snapTarget?: (property: K, key: Point) => { result: number; move: () => void } | null;
  sample: (property: K, at: number) => string | number;
  onChange: (
    property: K,
    at: number,
    value: string | number | null,
    transition?: Point['transition'],
    speed?: KeySpeed
  ) => void;
}) {
  const [open, expand] = useState(false);
  const [selected, setSelected] = useState<K>();
  const property =
    selected && channels.includes(selected)
      ? selected
      : (channels.find((field) => curves?.[field]) ?? channels[0]!);
  const [picked, pick] = useState<{ clock: number; id: string }>();
  const keys = curves?.[property] ?? [];
  const active = picked?.clock === time ? keys.find((k) => k.id === picked.id) : undefined;
  const current = active ?? editablePropertyKey(keys, time);
  const snap = current && snapTarget?.(property, current);
  const at = current?.at ?? time;
  const tenths = Math.round(at * 10);
  const prev = keys.findLast((k) => k.at < at);
  const next = keys.find((k) => k.at > at);
  const spec = fields[property];
  const value = sample(property, at);
  const disabled = !current && keys.length >= MAX_PROPERTY_KEYS;
  const speed = current && keySpeed(current);
  const change = (
    value: string | number | null,
    transition: Point['transition'] | undefined = speedControl ? undefined : current?.transition
  ) => onChange(property, at, value, transition);
  const scale = 'unit' in spec && spec.unit === 'fraction' ? 100 : 1;
  const button =
    'inline-flex size-7 items-center justify-center rounded hover:bg-white/10 disabled:opacity-40';
  const action = translate(
    current ? 'gallery.videoReview.focusDeleteKey' : 'gallery.videoReview.focusAddKey'
  );
  const label = labels[property];
  return (
    <>
      {channels.length > 1 && (
        <SelectField
          className="w-full min-w-0"
          label={translate('editor.scene.paintChannel')}
          value={property}
          options={channels.map((value) => ({ value, label: labels[value] }))}
          onChange={(v) => {
            setSelected(v);
            pick(undefined);
          }}
        />
      )}
      <div className="flex items-center justify-between gap-1">
        <button
          type="button"
          className={button}
          aria-label={translate('gallery.videoReview.focusKeyPrev')}
          disabled={!prev}
          onClick={() => prev && pick({ clock: time, id: prev.id })}
        >
          <ChevronLeft size={14} />
        </button>
        <button
          type="button"
          className="min-w-0 truncate text-xs tabular-nums"
          title={translate('editor.scene.paintPlayhead')}
          onClick={() => pick(undefined)}
        >
          {active && active.at !== time ? '↩ ' : ''}
          {Math.floor(tenths / 600)}:{((tenths % 600) / 10).toFixed(1).padStart(4, '0')}
        </button>
        <button
          type="button"
          className={button}
          aria-label={action}
          title={action}
          aria-pressed={!!current}
          disabled={disabled}
          onClick={() => change(current ? null : value)}
        >
          {current ? <DiamondMinus size={16} /> : <DiamondPlus size={16} />}
        </button>
        <button
          type="button"
          className={button}
          aria-label={translate('gallery.videoReview.focusKeyNext')}
          disabled={!next}
          onClick={() => next && pick({ clock: time, id: next.id })}
        >
          <ChevronRight size={14} />
        </button>
      </div>
      {snap && current && (
        <button
          type="button"
          className="text-xs hover:underline"
          onClick={() => {
            pick({ clock: time, id: current.id });
            snap.move();
          }}
        >
          {translate('gallery.videoReview.snapBeat')} · {snap.result.toFixed(1)}
        </button>
      )}
      {typeof value === 'number' && 'min' in spec ? (
        <DraftNumericRow
          label={label}
          unit={
            scale === 100
              ? '%'
              : spec.unit === 'degrees'
                ? 'deg'
                : spec.unit === '%' || spec.unit === 'deg'
                  ? spec.unit
                  : 'px'
          }
          precision={spec.step < 1 ? 1 : 0}
          value={value * scale}
          min={spec.min * scale}
          max={spec.max * scale}
          step={spec.step * scale}
          disabled={disabled}
          onChange={(v) => change(v / scale)}
        />
      ) : (
        <ColorField
          className="w-full min-w-0"
          label={label}
          title={label}
          disabled={disabled}
          value={String(value)}
          onChange={(v) => change(v)}
        />
      )}
      {current && (
        <SelectField
          className="w-full min-w-0"
          label={translate('gallery.videoReview.focusKeyTransition')}
          value={current.transition}
          options={[
            { value: 'hold', label: translate('gallery.videoReview.focusKeyHold') },
            { value: 'linear', label: translate('gallery.videoReview.shapeLinear') },
            { value: 'ease-in-out', label: translate('gallery.videoReview.shapeSmooth') },
          ]}
          onChange={(v) => change(current.value, v)}
        />
      )}
      {speedControl && current && next && speed && (
        <>
          <button
            type="button"
            className="w-full rounded py-1 text-xs hover:bg-current/10"
            aria-expanded={open}
            onClick={() => expand(!open)}
          >
            {translate('gallery.videoReview.keySpeedGraph')}
          </button>
          {open && (
            <KeySpeedGraph
              key={current.id}
              interval={{
                name: label,
                from: current.at,
                to: next.at,
                speed,
                close: () => expand(false),
                commit: (value) => onChange(property, current.at, current.value, undefined, value),
              }}
            />
          )}
        </>
      )}
    </>
  );
}
