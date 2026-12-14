import { useState } from 'react';
import { useGlTransitionCatalog } from '../../../../../composition/gl-transition-presets/catalog';
import { maximumMediaPadding } from '../../../../../features/video/project/factories/framing-presets';
import { getProjectSceneBackground } from '../../../../../features/video/project/scene/background';
import { retainSceneBackgroundVariants } from '../../../../../features/video/project/scene/background-settings';
import type { VideoSourceStyle } from '../../../../../features/video/project/scene/source-styles';
import {
  getClipPlaybackOffset,
  normalizeClipPlaybackRate,
} from '../../../../../features/video/project/timeline/rate';
import type { VideoProjectVideoClip } from '../../../../../features/video/project/types';
import { translate } from '../../../../../platform/i18n';
import {
  NumericRow,
  SegmentedRow,
  SelectField,
  ToggleField,
} from '../../../../../ui/compact-inspector-controls';
import { PresentationJoinFields } from '../../../../../ui/presentation-join-fields';
import { SourceImageFilterFields } from '../../../../../ui/source-image-filter-fields';
import { WindowHeaderSettings } from '../../../../../workflows/browser-frame/settings';
import type { WorkspaceSidebarSelectionPanelProps } from '../../contracts/selection-panel';
import { SceneBackgroundFields } from '../scene-background/fields';
import { InspectorActionButton } from '../shared/actions';
import { InspectorDetails } from '../shared/details';

type Props = Pick<WorkspaceSidebarSelectionPanelProps, 'project' | 'onEditMediaClip'> &
  Partial<
    Pick<
      WorkspaceSidebarSelectionPanelProps,
      'currentTime' | 'recentColors' | 'onRememberRecentColor'
    >
  > & { clip: VideoProjectVideoClip; locked: boolean };
type Update = (next: VideoSourceStyle) => void;

export function SourceStyles(props: Props) {
  return (
    <InspectorDetails
      preferenceId="media-frame:source-styles"
      label={translate('videoEditor.sidebar.sourceStyleIntervals')}
    >
      {(open) => (open ? <Intervals {...props} /> : null)}
    </InspectorDetails>
  );
}

function Intervals(props: Props) {
  const { clip } = props;
  const [picked, pick] = useState<number>();
  const styles = clip.sourceStyles ?? [];
  const held = clip.playbackWindow?.holdAt !== undefined;
  const clock = (time: number) =>
    held
      ? getClipPlaybackOffset(clip, time)
      : clip.sourceStart +
        getClipPlaybackOffset(clip, time) * normalizeClipPlaybackRate(clip.playbackRate ?? 1);
  const now = props.currentTime ?? clip.startTime;
  const start = clock(now);
  const current = styles.findIndex((style) => style.start <= start && style.end > start);
  const index = picked !== undefined && styles[picked] ? picked : Math.max(current, 0);
  const style = styles[index];
  const end = Math.min(
    clock(now + 2),
    styles.find((item) => item.start > start)?.start ?? Infinity
  );
  const locked = props.locked || !props.onEditMediaClip;
  const save = (next: VideoSourceStyle[]) => {
    if (!locked)
      props.onEditMediaClip?.(clip.id, {
        kind: 'source-styles',
        previous: clip.sourceStyles,
        styles: next,
      });
  };
  const update: Update = (next) => save(styles.map((item, i) => (index === i ? next : item)));
  return (
    <fieldset
      disabled={locked}
      className="min-w-0 sniptale-parameter-stack space-y-2"
      data-ui="video-editor.source-styles"
    >
      <InspectorActionButton
        compact
        disabled={
          locked || current >= 0 || now < clip.startTime || end <= start || styles.length >= 512
        }
        onClick={() => {
          const added = { id: crypto.randomUUID(), start, end };
          const next = [...styles, added].sort((a, b) => a.start - b.start);
          save(next);
          pick(next.indexOf(added));
        }}
      >
        {translate('videoEditor.sidebar.sourceStyleAdd')}
      </InspectorActionButton>
      {style && (
        <>
          <SelectField
            label={translate('videoEditor.sidebar.sourceStyleIntervals')}
            value={String(index)}
            options={styles.map((item, i) => ({
              value: String(i),
              label: `${i + 1} · ${Number(item.start.toFixed(3))}–${Number(item.end.toFixed(3))}`,
            }))}
            onChange={(value) => pick(Number(value))}
          />
          <ToggleField
            label={translate('videoEditor.sidebar.sourceStyleEnabled')}
            value={!style.disabled}
            onChange={(enabled) => {
              const next = { ...style };
              if (enabled) delete next.disabled;
              else next.disabled = true;
              update(next);
            }}
          />
          {(['start', 'end'] as const).map((field) => (
            <NumericRow
              key={field}
              label={translate(
                field === 'start'
                  ? 'videoEditor.sidebar.sourceStyleStart'
                  : 'videoEditor.sidebar.sourceStyleEnd'
              )}
              value={style[field]}
              min={
                field === 'start'
                  ? (styles[index - 1]?.end ?? 0)
                  : Math.min(style.end, style.start + 0.001)
              }
              max={
                field === 'end'
                  ? Math.min(
                      styles[index + 1]?.start ?? Infinity,
                      Math.max(style.end, clock(clip.startTime + clip.duration))
                    )
                  : Math.max(style.start, style.end - 0.001)
              }
              precision={3}
              step={0.01}
              unit="s"
              disabled={locked}
              onPreviewValue={() => undefined}
              onCommitValue={(value) => update({ ...style, [field]: value })}
            />
          ))}
          <StyleFields
            key={style.id + index}
            {...props}
            locked={locked}
            style={style}
            update={update}
          />
          <InspectorActionButton
            compact
            disabled={locked}
            onClick={() => {
              save(styles.filter((_, i) => i !== index));
              pick(undefined);
            }}
          >
            {translate('videoEditor.sidebar.sourceStyleDelete')}
          </InspectorActionButton>
        </>
      )}
    </fieldset>
  );
}

function StyleFields(props: Props & { style: VideoSourceStyle; update: Update }) {
  const { style, update, clip, project, locked } = props;
  const glCatalog = useGlTransitionCatalog();
  const background = style.background;
  const mode = (family: 'background' | 'sourceFilters' | 'windowHeader') => (
    <SegmentedRow<'inherit' | 'custom'>
      columns={2}
      ariaLabel={translate('gallery.videoReview.styleFamilyMode')}
      value={style[family] === undefined ? 'inherit' : 'custom'}
      options={[
        {
          value: 'inherit',
          label: translate('videoEditor.sidebar.sourceStyleDefault'),
          disabled: locked,
        },
        {
          value: 'custom',
          label: translate('gallery.videoReview.styleModeCustom'),
          disabled: locked,
        },
      ]}
      onChange={(value) => {
        const next = { ...style };
        if (value === 'inherit') delete next[family];
        else if (style[family] !== undefined) return;
        else if (family === 'background')
          next.background = {
            fill: getProjectSceneBackground(project),
            layout: clip.rememberedWindowLayout ?? {
              padding: 0,
              windowCornerRadius: clip.windowCornerRadius ?? 0,
            },
          };
        else if (family === 'windowHeader') next.windowHeader = clip.windowHeader ?? null;
        else next.sourceFilters = clip.sourceFilters ?? null;
        update(next);
      }}
    />
  );
  return (
    <>
      <InspectorDetails
        preferenceId="source-style:background"
        label={translate('videoEditor.sidebar.sourceStyleBackground')}
      >
        {mode('background')}
        {background && (
          <>
            <SceneBackgroundFields
              currentTime={props.currentTime}
              imageAssets={project.assets.filter((asset) => asset.type === 'IMAGE')}
              sceneBackground={background.fill}
              recentColors={props.recentColors ?? []}
              onRememberRecentColor={props.onRememberRecentColor ?? (async () => undefined)}
              onPreviewSceneBackground={() => undefined}
              onResetSceneBackgroundPreview={() => undefined}
              onSetSceneBackground={(patch) =>
                update({
                  ...style,
                  background: {
                    ...background,
                    fill:
                      'kind' in patch
                        ? retainSceneBackgroundVariants(background.fill, patch)
                        : { ...background.fill, ...patch },
                  },
                })
              }
            />
            {(['padding', 'windowCornerRadius'] as const).map((field) => (
              <NumericRow
                key={field}
                label={translate(
                  field === 'padding'
                    ? 'gallery.videoReview.backgroundPadding'
                    : 'gallery.videoReview.backgroundCornerRadius'
                )}
                value={background.layout[field]}
                min={0}
                max={
                  field === 'padding' ? maximumMediaPadding(project.width, project.height) : 4096
                }
                precision={2}
                step={1}
                unit="px"
                disabled={locked}
                onPreviewValue={() => undefined}
                onCommitValue={(value) =>
                  update({
                    ...style,
                    background: { ...background, layout: { ...background.layout, [field]: value } },
                  })
                }
              />
            ))}
          </>
        )}
      </InspectorDetails>
      <InspectorDetails
        preferenceId="source-style:header"
        label={translate('gallery.videoReview.styleHeader')}
      >
        {mode('windowHeader')}
        {style.windowHeader !== undefined && (
          <WindowHeaderSettings
            header={style.windowHeader ?? undefined}
            disabled={locked}
            onChange={(header) => update({ ...style, windowHeader: header ?? null })}
          />
        )}
      </InspectorDetails>
      <InspectorDetails
        preferenceId="source-style:filters"
        label={translate('videoEditor.sidebar.sourceFiltersTitle')}
      >
        {mode('sourceFilters')}
        {style.sourceFilters !== undefined && (
          <SourceImageFilterFields
            value={style.sourceFilters ?? undefined}
            disabled={locked}
            onChange={(stack) => update({ ...style, sourceFilters: stack ?? null })}
          />
        )}
      </InspectorDetails>
      <InspectorDetails
        preferenceId="source-style:transitions"
        label={translate('gallery.videoReview.styleTransitions')}
      >
        {(['enter', 'exit'] as const).map((edge) => {
          const transition = style[edge];
          const value = transition
            ? { ...transition, before: transition.duration / 2, after: transition.duration / 2 }
            : undefined;
          return (
            <PresentationJoinFields
              key={edge}
              value={value}
              hideTiming
              Details={InspectorDetails}
              preferenceId={'source-style:' + edge}
              glCatalog={glCatalog}
              label={translate(
                edge === 'enter'
                  ? 'gallery.videoReview.styleTransitionEnter'
                  : 'gallery.videoReview.styleTransitionExit'
              )}
              onPreview={() => undefined}
              onChange={(settings) => {
                const next = { ...style };
                if (!settings) delete next[edge];
                else {
                  const { before, after, ...effect } = settings;
                  next[edge] = { ...effect, duration: before + after };
                }
                update(next);
              }}
            />
          );
        })}
      </InspectorDetails>
    </>
  );
}
