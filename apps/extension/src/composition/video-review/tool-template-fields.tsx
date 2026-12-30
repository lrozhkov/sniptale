import type { ReactNode } from 'react';
import { useInspectorDisclosure } from '../inspector-disclosures/state';
import { formatPreciseTime } from '../library-preview/time-format';
import { templateGroups } from '../../features/video/review/templates/registry';
import { CheckboxField } from '../../ui/compact-inspector-controls';
import { InspectorDisclosureView } from '../../ui/compact-inspector-controls/disclosure';
import { TextWithOverflowHint } from '../../ui/compact-inspector-controls/overflow-hint';
import { label, groupLabel, outcomeLabel, toolLabel, countLabel } from './tool-template-labels';
import type { TemplateController } from './use-tool-templates';
import { trackName } from './sequence-position';

function toggle(keys: ReadonlySet<string>, key: string) {
  const next = new Set(keys);
  if (keys.has(key)) next.delete(key);
  else next.add(key);
  return next;
}

function TemplateDetails(props: {
  preferenceId: string;
  initiallyOpen?: boolean;
  title: string;
  value: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useInspectorDisclosure(props.preferenceId, props.initiallyOpen ?? false);
  return (
    <InspectorDisclosureView
      dataUi="gallery.videoReview.disclosure"
      label={props.title}
      summary={<TextWithOverflowHint className="block truncate" text={props.value} />}
      summaryLayout="inline"
      bodyClassName="review-template-details"
      open={open}
      onOpenChange={setOpen}
      atomicToggle
    >
      {props.children}
    </InspectorDisclosureView>
  );
}

function TemplateCheck(props: {
  name: string;
  status?: string | undefined;
  checked: boolean;
  disabled: boolean;
  onChange(): void;
}) {
  const { name, status } = props;
  return (
    <>
      <CheckboxField
        standalone
        label={status ? `${name} · ${status}` : name}
        value={props.checked}
        disabled={props.disabled}
        onChange={props.onChange}
      />
      <TextWithOverflowHint text={name} />
      {status && <small>{status}</small>}
    </>
  );
}

function styleRecipientLabels({ basis, resolved }: TemplateController) {
  const labels = new Map<string, string>();
  const sequence = basis.sequence;
  const owner = resolved.projection?.owner;
  if (!sequence || !owner || owner === 'track') return labels;
  for (const track of sequence.tracks) {
    const name = trackName({ sequence }, track.id);
    for (const item of owner === 'clip' ? track.clips : track.styles) {
      labels.set(item.id, formatPreciseTime(item.start) + ' · ' + name);
    }
  }
  return labels;
}

function TemplateRecipients({ owner }: { owner: TemplateController }) {
  const { draft, patch, plan, resolved } = owner;
  if (!draft) return null;
  const { excluded, tool } = draft;
  const styles = styleRecipientLabels(owner);
  const choose = (track: boolean) => {
    const excluded = new Set(
      plan.rows
        .filter(({ target }) => track && target?.lane !== resolved.single?.lane)
        .map(({ key }) => key)
    );
    patch({ excluded });
  };
  const relevant = plan.rows.filter((row) => row.target?.tool === tool);
  const picked = relevant.filter(({ key, outcome }) => !excluded.has(key) && outcome !== 'locked');
  const hasOtherLanes = relevant.some(({ target }) => target?.lane !== resolved.single?.lane);
  const summary =
    draft.mode !== 'others' && picked.length === plan.rows.length
      ? label('selection')
      : !picked.length && draft.mode === 'others'
        ? label('select')
        : countLabel('items', picked.length, plan.rows.length);
  return (
    <TemplateDetails
      preferenceId={`template:${tool}:${draft.mode === 'others' ? 'others' : 'selection'}`}
      initiallyOpen={draft.mode === 'others'}
      title={label('target')}
      value={summary}
    >
      {draft.mode === 'others' && (
        <div className="review-template-scope">
          {hasOtherLanes && (
            <button type="button" onClick={() => choose(true)}>
              {label('track')}
            </button>
          )}
          <button type="button" onClick={() => choose(false)}>
            {label('project')}
          </button>
        </div>
      )}
      {plan.rows.map(({ key, target, outcome }, index) => {
        const style =
          target?.selection.kind === 'source-style' ? styles.get(target.selection.id) : undefined;
        const name =
          style ||
          target?.name ||
          (target
            ? toolLabel(target.tool) + ' ' + (index + 1)
            : label('object').replace('{index}', String(index + 1)));
        return (
          <label key={key} data-outcome={outcome}>
            <TemplateCheck
              name={name}
              status={outcomeLabel(outcome)}
              checked={outcome !== 'other' && outcome !== 'locked' && !excluded.has(key)}
              disabled={outcome === 'other' || outcome === 'locked' || owner.busy}
              onChange={() => patch({ excluded: toggle(excluded, key) })}
            />
          </label>
        );
      })}
    </TemplateDetails>
  );
}

export function TemplateFields({
  owner,
  editing = false,
}: {
  owner: TemplateController;
  editing?: boolean;
}) {
  const { draft, snapshot, plan, resolved, patch } = owner;
  if (!draft?.option) return null;
  const keys = new Set(draft.keys);
  const multi = draft.mode === 'others' || !resolved.single;
  const summary = draft.keys.map(groupLabel).join(', ');
  const reason = plan.rows[0]?.outcome;
  const incompatible = plan.rows.filter((row) => row.outcome === 'incompatible');
  const unavailable = new Set<string>();
  if (!editing && snapshot && incompatible.length) {
    for (const key of draft.keys) {
      const group = templateGroups(snapshot, [key]);
      if (
        group &&
        incompatible.some(({ target }) => target?.apply(resolved.content, group) === null)
      )
        unavailable.add(key);
    }
  }
  return (
    <>
      {!editing && multi && <TemplateRecipients owner={owner} />}
      <TemplateDetails
        preferenceId={`template:${draft.tool}:contents`}
        title={label('contents')}
        value={summary || label('empty')}
      >
        {Object.keys(draft.option.snapshot.groups).map((key) => (
          <label key={key}>
            <TemplateCheck
              name={groupLabel(key)}
              status={unavailable.has(key) ? outcomeLabel('incompatible') : undefined}
              disabled={owner.busy}
              checked={keys.has(key)}
              onChange={() => patch({ keys: [...toggle(keys, key)] })}
            />
          </label>
        ))}
        <p>{label(draft.tool === 'text' ? 'keepText' : 'keep')}</p>
      </TemplateDetails>
      {!editing && (
        <div className="review-template-status" role="status">
          <TextWithOverflowHint
            text={
              !snapshot
                ? label('empty')
                : owner.blocked
                  ? label('mismatch')
                  : multi
                    ? countLabel('count', plan.changes, plan.rows.length)
                    : reason === 'incompatible'
                      ? label('mismatch')
                      : reason && reason !== 'changed'
                        ? outcomeLabel(reason)
                        : draft.option.name
            }
          />
          {draft.tool !== 'audio' && plan.changes > 0 && (
            <div className="review-template-compare">
              <button
                type="button"
                aria-pressed={draft.before}
                onClick={() => patch({ before: true })}
              >
                {label('before')}
              </button>
              <button
                type="button"
                aria-pressed={!draft.before}
                onClick={() => patch({ before: false })}
              >
                {label('after')}
              </button>
            </div>
          )}
        </div>
      )}
    </>
  );
}
