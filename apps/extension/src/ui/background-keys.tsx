import { useState } from 'react';
import { ChevronLeft, ChevronRight, Diamond, DiamondPlus, DiamondMinus } from 'lucide-react';
import type { Paint } from '@sniptale/foundation/paint';
import { translate } from '../platform/i18n';
import {
  backgroundChannels,
  backgroundValues,
  editBackgroundKeys,
  type BackgroundChannel,
} from '../features/video/project/scene/background-keys';
import type { VideoSceneBackgroundMotion } from '../features/video/project/types/layout';
import { MAX_PROPERTY_KEYS } from '../features/video/project/motion/property-keys';
import { InspectorDisclosureView } from './compact-inspector-controls/disclosure';
import { ColorField, SelectField } from './compact-inspector-controls';
import { DraftNumericRow } from './compact-inspector-controls/numeric-preview';

type Props = {
  paint: Paint;
  motion: VideoSceneBackgroundMotion | undefined;
  time: number;
  onChange: (motion: VideoSceneBackgroundMotion) => void;
};

export function BackgroundKeys(props: Props) {
  const [open, setOpen] = useState(false);
  const channels = backgroundChannels(props.paint);
  const count = channels.reduce(
    (n, property) => n + (props.motion?.keys?.[property]?.length ?? 0),
    0
  );
  return (
    <InspectorDisclosureView
      dataUi="scene.backgroundKeys"
      label={translate('editor.scene.paintKeys')}
      icon={Diamond}
      variant="structural"
      open={open}
      onOpenChange={setOpen}
      bodyClassName="sniptale-parameter-stack"
      {...(count ? { summary: ' · ' + count } : {})}
    >
      {open && <KeyFields {...props} channels={channels} />}
    </InspectorDisclosureView>
  );
}

function KeyFields({
  paint,
  motion,
  time,
  onChange,
  channels,
}: Props & { channels: BackgroundChannel[] }) {
  const labels = {
    firstColor: translate('editor.scene.firstColor'),
    lastColor: translate('editor.scene.lastColor'),
    angle: translate('editor.scene.paintAngle'),
    solidColor: translate('videoEditor.sidebar.sceneBackgroundColorLabel'),
  };
  const [selected, setSelected] = useState<BackgroundChannel>();
  const property =
    selected && channels.includes(selected)
      ? selected
      : (channels.find((field) => motion?.keys?.[field]) ?? channels[0]!);
  const [picked, pick] = useState<{ clock: number; id: string }>();
  const keys = motion?.keys?.[property] ?? [];
  const active = picked?.clock === time ? keys.find((k) => k.id === picked.id) : undefined;
  // A paused video can round its clock down to microseconds after an edit.
  const current =
    active ?? keys.find((k) => k.at === time) ?? keys.find((k) => Math.abs(k.at - time) < 1e-6);
  const at = current?.at ?? time;
  const tenths = Math.round(at * 10);
  const prev = keys.findLast((k) => k.at < at);
  const next = keys.find((k) => k.at > at);
  const surface = motion ? { ...paint, motion } : paint;
  const value = backgroundValues(surface, at)[property]!;
  const disabled = !current && keys.length >= MAX_PROPERTY_KEYS;
  const change = (value: string | number | null, transition = current?.transition) =>
    onChange(editBackgroundKeys(surface, [{ property, at, value, transition }]));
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
      {typeof value === 'number' ? (
        <DraftNumericRow
          label={label}
          unit="deg"
          value={value}
          min={0}
          max={360}
          step={1}
          disabled={disabled}
          onChange={(v) => change(v)}
        />
      ) : (
        <ColorField
          className="w-full min-w-0"
          label={label}
          title={label}
          disabled={disabled}
          value={value}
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
    </>
  );
}
