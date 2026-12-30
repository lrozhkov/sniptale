import { useState } from 'react';
import { Diamond } from 'lucide-react';
import { backgroundFields } from '@sniptale/runtime-contracts/video/background';
import type { WindowLayout } from '../features/video/project/scene/window-motion';
import { translate } from '../platform/i18n';
import {
  backgroundChannels,
  backgroundValues,
  editBackgroundKeys,
  type BackgroundChannel,
} from '../features/video/project/scene/background-keys';
import type { VideoSceneBackgroundMotion } from '../features/video/project/types/layout';
import { CurveFields } from './curve-fields';
import { InspectorDisclosureView } from './compact-inspector-controls/disclosure';

type Props = {
  paint: Pick<Parameters<typeof backgroundChannels>[0], 'color' | 'gradient'> | undefined;
  layout?: WindowLayout | undefined;
  motion: VideoSceneBackgroundMotion | undefined;
  time: number;
  disclosure?: readonly [boolean, (open: boolean) => void];
  onChange: (motion: VideoSceneBackgroundMotion) => void;
};

export function BackgroundKeys(props: Props) {
  const local = useState(false);
  const [open, setOpen] = props.disclosure ?? local;
  const channels = backgroundChannels({
    ...props.paint,
    ...(props.layout ? { layout: props.layout } : {}),
  });
  if (!channels.length) return null;
  const count = channels.reduce(
    (n, property) => n + (props.motion?.keys?.[property]?.length ?? 0),
    0
  );
  return (
    <InspectorDisclosureView
      dataUi="scene.backgroundKeys"
      summaryLayout="inline"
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
  layout,
  motion,
  time,
  onChange,
  channels,
}: Props & { channels: BackgroundChannel[] }) {
  const labels = {
    offsetX: translate('editor.scene.windowOffsetX'),
    offsetY: translate('editor.scene.windowOffsetY'),
    windowScale: translate('editor.scene.windowScale'),
    padding: translate('gallery.videoReview.backgroundPadding'),
    cornerRadius: translate('gallery.videoReview.backgroundCornerRadius'),
    shadowIntensity: translate('gallery.videoReview.backgroundShadow'),
    shadowColor: translate('gallery.videoReview.backgroundShadowColor'),
    firstColor: translate('editor.scene.firstColor'),
    lastColor: translate('editor.scene.lastColor'),
    angle: translate('editor.scene.paintAngle'),
    solidColor: translate('videoEditor.sidebar.sceneBackgroundColorLabel'),
  };
  const surface = { ...paint, ...(motion ? { motion } : {}), ...(layout ? { layout } : {}) };
  return (
    <CurveFields
      channels={channels}
      labels={labels}
      curves={motion?.keys}
      time={time}
      fields={backgroundFields}
      sample={(property, at) => backgroundValues(surface, at)[property]!}
      onChange={(property, at, value, transition) =>
        onChange(editBackgroundKeys(surface, [{ property, at, value, transition }]))
      }
    />
  );
}
