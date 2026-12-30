import { useContext, useRef } from 'react';
import { AudioLines, RotateCcw } from 'lucide-react';
import {
  AudioComparisonDrawer,
  AudioComparisonPlayer,
  AudioComparisonTrigger,
} from './audio-comparison';
import type { QuickEditAudioClip } from '../../features/video/review/advanced/types';
import { reviewAudioClipResultRange } from '../../features/video/review/voiceover-edits';
import type { SpeechScope, SpeechWindow } from '../../workflows/video-review/speech-enhancement';
import { translate } from '../../platform/i18n';
import { ToggleField, SelectField } from '../../ui/compact-inspector-controls';
import { TextWithOverflowHint } from '../../ui/compact-inspector-controls/overflow-hint';
import { ReviewButton, ReviewDetails, reviewTimeLabel } from './controls';
import { ReviewInspectorColumns } from './inspector-sections';
import { ReviewDetailDrawerChrome } from './preset-drawer';
import {
  SpeechAccessContext,
  useSpeechEnhancement,
  type SpeechAccess,
} from './use-speech-enhancement';

type Props = {
  scope: SpeechScope;
  disabled: boolean;
  label?: string;
  clip?: QuickEditAudioClip;
};

type Editor = ReturnType<typeof useSpeechEnhancement>;

const button = 'review-inspector-parameter-command';

function interval({ start, end }: SpeechWindow) {
  return reviewTimeLabel(start) + '–' + reviewTimeLabel(end);
}

function target(
  access: SpeechAccess,
  editor: Editor,
  props: Props
): { name: string; extent?: string } {
  if (props.label) return { name: props.label };
  const lane = translate('gallery.videoReview.audioVoiceover');
  if (props.clip) {
    const range = reviewAudioClipResultRange(props.clip, access.model.segments, 'voiceover');
    return {
      name: access.clipName || lane,
      extent: range ? interval(range) : translate('gallery.videoReview.enhanceSpeechWindow'),
    };
  }
  const track = access.track;
  const number =
    (access.model.document.sequence?.tracks.findIndex((item) => item.id === track?.id) ?? -1) + 1;
  const name =
    editor.scope.kind === 'lane'
      ? lane
      : track && number
        ? (track.name ??
          translate('gallery.videoReview.sequenceTrack').replace('{number}', String(number)))
        : translate('gallery.videoReview.audioOriginal');
  const extent = editor.range
    ? translate('gallery.videoReview.enhanceSpeechRange') + ' ' + interval(editor.range)
    : translate('gallery.videoReview.enhanceSpeechTrack');
  return { name, extent };
}

function speechStatus(editor: Editor, adjustable: boolean) {
  const { phase, proposal, comparison } = editor;
  if (phase === 'checking')
    return translate('gallery.videoReview.mixProgress').replace(
      '{percent}',
      String(editor.progress)
    );
  if (phase === 'reading') return translate('gallery.videoReview.enhanceSpeechBusy');
  if (phase === 'stale') return translate('gallery.videoReview.enhanceSpeechStale');
  if (phase === 'shared') return translate('gallery.videoReview.enhanceSpeechShared');
  if (phase === 'empty') return translate('gallery.videoReview.enhanceSpeechEmpty');
  if (!proposal) return translate('gallery.videoReview.enhanceSpeechError');
  if (comparison?.peak || editor.overload)
    return translate('gallery.videoReview.enhanceSpeechPeak');
  if (adjustable && !proposal.canApply)
    return translate('gallery.videoReview.enhanceSpeechNoChanges');
  if (proposal.canApply && !comparison)
    return translate('gallery.videoReview.enhanceSpeechPreparing');
  return proposal.corrected
    ? translate('gallery.videoReview.enhanceSpeechDifference').replace(
        '{count}',
        String(proposal.corrected)
      )
    : translate('gallery.videoReview.enhanceSpeechFlat');
}

export function EnhanceSpeech(props: Props) {
  const access = useContext(SpeechAccessContext);
  if (!access?.change) return null;
  return <SpeechEditor {...props} access={access} />;
}

/** Closing the draft never writes to the edit session. */
function SpeechEditor({ access, ...props }: Props & { access: SpeechAccess }) {
  const editor = useSpeechEnhancement(access, props.scope, props.disabled);
  const { phase, applied, comparison, proposal } = editor;
  const adjustable = Boolean(
    proposal &&
    editor.window &&
    (proposal.corrected > 0 ||
      proposal.canClarify ||
      proposal.canDenoise ||
      (proposal.before && proposal.after))
  );
  const disabled = editor.disabled || phase === 'checking';
  const open = phase !== 'closed';
  const root = useRef<HTMLDivElement>(null);
  const heading = translate('gallery.videoReview.enhanceSpeech');
  const source = open && !editor.lostRange ? target(access, editor, props) : undefined;
  const alert = phase === 'error' || comparison?.peak || !!editor.overload;
  return (
    <div
      ref={root}
      className="sniptale-parameter-stack min-w-0"
      data-ui="gallery.videoReview.enhanceSpeech"
      data-phase={phase}
    >
      <AudioComparisonTrigger
        label={applied ? translate('gallery.videoReview.enhanceSpeechEdit') : heading}
        icon={<AudioLines size={16} aria-hidden="true" />}
        disabled={disabled}
        onOpen={editor.open}
      />
      {applied && (
        <ReviewButton
          label={translate('gallery.videoReview.enhanceSpeechOff')}
          className={button}
          disabled={disabled}
          onClick={editor.remove}
        >
          <RotateCcw size={16} aria-hidden="true" />
          {translate('gallery.videoReview.enhanceSpeechOff')}
        </ReviewButton>
      )}
      {open && (
        <AudioComparisonDrawer
          title={heading}
          dataUi="gallery.videoReview.speechComparison"
          restoreFocus={() => root.current?.querySelector('button') ?? null}
          cancel={editor.cancel}
          apply={adjustable ? editor.apply : undefined}
          retry={!proposal && phase !== 'reading' && phase !== 'shared' ? editor.open : undefined}
          disabled={
            disabled ||
            (proposal
              ? !proposal.canApply || !comparison || comparison.peak || !!editor.overload
              : editor.lostRange)
          }
        >
          {source && (
            <ReviewDetailDrawerChrome>
              <div className="flex min-w-0 items-center gap-2">
                <AudioLines size={16} className="shrink-0" aria-hidden />
                <TextWithOverflowHint className="min-w-0 flex-1 truncate" text={source.name} />
                {source.extent && (
                  <span
                    className={[
                      'max-w-[65%] text-right text-xs tabular-nums',
                      'text-[var(--sniptale-color-text-secondary)]',
                    ].join(' ')}
                  >
                    {source.extent}
                  </span>
                )}
              </div>
            </ReviewDetailDrawerChrome>
          )}
          {adjustable && <Comparison editor={editor} disabled={disabled} />}
          <div className="min-w-0 space-y-1 px-3 py-1 text-xs leading-4 text-[var(--sniptale-color-text-secondary)]">
            <p
              className={alert ? 'text-[var(--sniptale-color-danger)]' : undefined}
              role={alert ? 'alert' : 'status'}
              aria-live={phase === 'checking' ? 'off' : alert ? 'assertive' : 'polite'}
            >
              {speechStatus(editor, adjustable)}
            </p>
            {proposal && editor.scope.kind === 'lane' && (
              <p>
                {translate('gallery.videoReview.enhanceSpeechMatched')
                  .replace('{count}', String(proposal.count))
                  .replace('{skipped}', String(proposal.excluded))}
              </p>
            )}
            {proposal?.mixed && <p>{translate('gallery.videoReview.enhanceSpeechMixed')}</p>}
          </div>
        </AudioComparisonDrawer>
      )}
    </div>
  );
}

function Comparison({ editor, disabled }: { editor: Editor; disabled: boolean }) {
  const { proposal, comparison, playing, choices, window } = editor;
  if (!proposal || !window) return null;
  const label =
    proposal.before || proposal.after || proposal.moments.length > 1
      ? translate('gallery.videoReview.enhanceSpeechJoin')
      : translate('gallery.videoReview.enhanceSpeechSample');
  return (
    <ReviewInspectorColumns>
      <AudioComparisonPlayer<typeof editor.variant>
        label={label}
        playing={playing}
        disabled={disabled || !comparison}
        play={editor.play}
        variant={editor.variant}
        select={editor.select}
        next={proposal.moments.length > 1 ? editor.next : undefined}
        excerpt={{
          interval: translate('gallery.videoReview.previewInterval').replace(
            '{time}',
            interval(window)
          ),
          controls: (
            <ToggleField
              label={translate('gallery.videoReview.sequenceSoundSolo')}
              value={editor.solo}
              onChange={editor.isolate}
              disabled={disabled || !proposal.canApply}
            />
          ),
        }}
        options={[
          { value: 'before', label: translate('gallery.videoReview.enhanceSpeechBefore') },
          { value: 'after', label: translate('gallery.videoReview.enhanceSpeechAfter') },
          ...(editor.raw
            ? [{ value: 'raw' as const, label: translate('gallery.videoReview.enhanceSpeechRaw') }]
            : []),
        ]}
      />
      <ReviewDetails
        level="group"
        preferenceId="audio:speech-enhancement"
        label={translate('gallery.videoReview.enhanceSpeechChanges')}
        initiallyOpen
      >
        <div className="sniptale-parameter-stack">
          {proposal.before && proposal.after && (
            <SelectField<typeof choices.reference>
              label={translate('gallery.videoReview.enhanceSpeechRef')}
              disabled={disabled}
              value={choices.reference}
              onChange={(reference) => editor.change({ reference })}
              options={[
                { value: 'auto', label: translate('gallery.videoReview.enhanceSpeechAuto') },
                {
                  value: 'before',
                  label:
                    translate('gallery.videoReview.enhanceSpeechPrevious') +
                    ' · ' +
                    reviewTimeLabel(proposal.before.position),
                },
                {
                  value: 'after',
                  label:
                    translate('gallery.videoReview.enhanceSpeechFollowing') +
                    ' · ' +
                    reviewTimeLabel(proposal.after.position),
                },
              ]}
            />
          )}
          {proposal.corrected > 0 && (
            <ToggleField
              label={translate('gallery.videoReview.enhanceSpeechLevel')}
              value={choices.level}
              onChange={(level) => editor.change({ level })}
              disabled={disabled}
            />
          )}
          {proposal.canClarify && (
            <ToggleField
              label={translate('gallery.videoReview.enhanceSpeechClarity')}
              value={choices.clarity}
              onChange={(clarity) => editor.change({ clarity })}
              disabled={disabled}
            />
          )}
          {proposal.canDenoise && (
            <ToggleField
              label={translate('gallery.videoReview.enhanceSpeechDenoise')}
              value={choices.denoise}
              onChange={(denoise) => editor.change({ denoise })}
              disabled={disabled}
            />
          )}
        </div>
      </ReviewDetails>
    </ReviewInspectorColumns>
  );
}
