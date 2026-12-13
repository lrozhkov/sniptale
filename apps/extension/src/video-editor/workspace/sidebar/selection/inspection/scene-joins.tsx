import { MAX_VIDEO_PROJECT_DURATION_SECONDS } from '../../../../../features/video/project/validation/primitives';
import { useGlTransitionCatalog } from '../../../../../composition/gl-transition-presets/catalog';
import { GlTransitionPresetActions } from '../../../../../composition/gl-transition-presets/actions';
import { DetailList, DetailItem } from '../shared/panel';
import { useLayoutEffect, useState } from 'react';
import { ArrowRightLeft, LocateFixed } from 'lucide-react';
import { InspectorActionButton } from '../shared/actions';
import type { CompositionJoinSettings } from '../../../../../features/video/project/scene/composition-join';
import {
  compositionJoinSeam,
  parseVideoProjectCompositionJoins,
} from '../../../../../features/video/project/scene/joins';
import type { VideoProjectCompositionJoin } from '../../../../../features/video/project/scene/joins-types';
import type { VideoProject } from '../../../../../features/video/project/types/model';
import { formatNumber, translate, useAppLocale } from '../../../../../platform/i18n';
import { ToggleField } from '../../../../../ui/compact-inspector-controls';
import {
  PresentationJoinFields,
  TransitionScopeField,
} from '../../../../../ui/presentation-join-fields';
import type { VideoEditorSceneEdgesInspectorRuntime } from '../../../../contracts/workspace';
import {
  useVideoEditorPlaybackPort,
  useVideoEditorTimelineEditingPort,
} from '../../../../runtime/controller/store';
import { InspectorDetails } from '../shared/details';

/** Instances author exact accepted boundaries through the existing command and preview ports. */
export function SceneJoinFields(props: {
  project: VideoProject;
  runtime: VideoEditorSceneEdgesInspectorRuntime;
}) {
  const locale = useAppLocale();
  const glCatalog = useGlTransitionCatalog();
  const update = useVideoEditorTimelineEditingPort((port) => port.updateCompositionJoins);
  const playback = useVideoEditorPlaybackPort((port) => ({
    seek: port.setCurrentTime,
    stop: port.setPlaying,
  }));
  const [refused, setRefused] = useState(false);
  const onPreview = props.runtime.onPreview;
  useLayoutEffect(() => () => onPreview(null), [props.project, onPreview]);
  const boundaries = props.project.compositionJoins ?? [];
  if (boundaries.length === 0) return null;
  const propose = (
    boundary: VideoProjectCompositionJoin,
    value: CompositionJoinSettings | null,
    disabled: boolean = boundary.disabled ?? false
  ) => {
    const { transition: _previous, disabled: _disabled, ...rest } = boundary;
    return parseVideoProjectCompositionJoins(
      boundaries.map((item) =>
        item.id === boundary.id
          ? { ...rest, ...(value ? { transition: value, ...(disabled ? { disabled } : {}) } : {}) }
          : item
      )
    );
  };
  return (
    <InspectorDetails
      label={translate('videoEditor.sidebar.compositionJoins')}
      preferenceId="scene.compositionJoins"
      icon={ArrowRightLeft}
      initiallyOpen
    >
      {[...boundaries]
        .sort((a, b) => {
          if (!!a.clipId !== !!b.clipId) return a.clipId ? -1 : 1;
          return a.clipId
            ? seam(a) - seam(b)
            : (a.sourceRange?.start ?? 0) - (b.sourceRange?.start ?? 0);
        })
        .map((boundary) => {
          const clip = props.project.clips.find((item) => item.id === boundary.clipId);
          if (clip && clip.type !== 'VIDEO' && clip.type !== 'IMAGE') return null;
          const assetId = clip?.assetId ?? boundary.sourceRange?.assetId;
          const asset = props.project.assets.find((item) => item.id === assetId);
          const commitTransition = (
            value: CompositionJoinSettings | null,
            disabled: boolean = boundary.disabled ?? false
          ) => {
            const proposal = propose(boundary, value, disabled);
            const result = proposal ? update(proposal, props.project) : null;
            setRefused(!result || result.status === 'rejected');
            onPreview(null);
            return !!result && result.status !== 'rejected';
          };
          return (
            <InspectorDetails
              key={boundary.id}
              level="group"
              label={asset?.name ?? translate('videoEditor.sidebar.originalAudioMissingSource')}
              preferenceId={`scene.compositionJoins.${boundary.id}`}
              initiallyOpen
            >
              {clip ? (
                <InspectorActionButton
                  type="button"
                  className="flex max-w-full items-center gap-1.5 tabular-nums"
                  aria-label={translate('videoEditor.sidebar.compositionJoinSeek')}
                  title={translate('videoEditor.sidebar.compositionJoinSeek')}
                  onClick={() => {
                    playback.stop(false);
                    playback.seek(seam(boundary));
                  }}
                >
                  <LocateFixed size={14} aria-hidden="true" />
                  {formatNumber(seam(boundary), { maximumFractionDigits: 3 }, locale)}
                  <span>{translate('videoEditor.sidebar.typingSeconds')}</span>
                </InspectorActionButton>
              ) : boundary.sourceRange ? (
                <DetailList>
                  <DetailItem
                    label={translate('videoEditor.sidebar.sourceIn')}
                    value={[
                      formatNumber(
                        boundary.sourceRange.start,
                        { maximumFractionDigits: 3 },
                        locale
                      ),
                      translate('videoEditor.sidebar.typingSeconds'),
                    ].join(' ')}
                  />
                  <DetailItem
                    label={translate('videoEditor.sidebar.sourceOut')}
                    value={[
                      formatNumber(boundary.sourceRange.end, { maximumFractionDigits: 3 }, locale),
                      translate('videoEditor.sidebar.typingSeconds'),
                    ].join(' ')}
                  />
                </DetailList>
              ) : null}
              {boundary.transition && (
                <ToggleField
                  label={translate('videoEditor.sidebar.compositionJoinEnabled')}
                  value={!boundary.disabled}
                  onChange={(enabled) => commitTransition(boundary.transition ?? null, !enabled)}
                />
              )}
              {boundary.transition && boundary.sampling === 'cut' && (
                <TransitionScopeField
                  scope={boundary.scope}
                  onChange={(scope) => {
                    const { scope: _scope, ...rest } = boundary;
                    const value = scope === 'video' ? { ...rest, scope } : rest;
                    const result = update(
                      boundaries.map((item) => (item === boundary ? value : item)),
                      props.project
                    );
                    setRefused(!result || result.status === 'rejected');
                    onPreview(null);
                  }}
                />
              )}
              <PresentationJoinFields
                maximumDuration={boundary.point ? MAX_VIDEO_PROJECT_DURATION_SECONDS : 60}
                glCatalog={glCatalog}
                label={translate('videoEditor.sidebar.compositionJoin')}
                value={boundary.transition}
                glPresetActions={
                  boundary.transition?.type === 'gl' ? (
                    <GlTransitionPresetActions
                      ownerKey={`${props.project.id}:join:${boundary.id}`}
                      ownerRevision={props.project}
                      selection={boundary.transition.selection}
                      onApply={(selection) =>
                        boundary.transition?.type === 'gl'
                          ? commitTransition({ ...boundary.transition, selection })
                          : false
                      }
                    />
                  ) : undefined
                }
                Details={InspectorDetails}
                preferenceId={`scene.compositionJoins.${boundary.id}`}
                onChange={commitTransition}
                onPreview={(value) => {
                  const proposal = value ? propose(boundary, value) : null;
                  onPreview(
                    proposal ? { project: props.project, compositionJoins: proposal } : null
                  );
                }}
              />
            </InspectorDetails>
          );
        })}
      {refused && (
        <p role="alert" className="text-xs">
          {translate('common.errors.actionFailed')}
        </p>
      )}
    </InspectorDetails>
  );
  function seam(boundary: VideoProjectCompositionJoin) {
    const clip = props.project.clips.find((item) => item.id === boundary.clipId);
    return clip ? (compositionJoinSeam(boundary, clip) ?? clip.startTime) : 0;
  }
}
