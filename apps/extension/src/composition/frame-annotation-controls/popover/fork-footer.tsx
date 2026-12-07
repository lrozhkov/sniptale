import { BookmarkPlus, Settings2, SlidersHorizontal } from 'lucide-react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { translate } from '../../../platform/i18n';

const FOOTER_ACTION_CLASS_NAME = 'min-w-0 max-w-full shrink !gap-1.5 !px-2.5';

export function TemplateForkFooterBar(props: {
  onToggleSave: () => void;
  onUseForNewFrames?: () => void;
  saveOpen: boolean;
}) {
  const futureActionFullLabel = translate('content.templateFork.futureSettingsAction');
  const saveActionFullLabel = translate('content.callout.savePreset');

  return (
    <div
      className="sniptale-popover-footer-bar w-full min-w-0 max-w-full !gap-1.5"
      data-ui="content.template-fork.footer"
    >
      {props.onUseForNewFrames ? (
        <div className="sniptale-popover-footer-start flex-initial min-w-0 max-w-full">
          <ProductActionButton
            aria-label={futureActionFullLabel}
            className={FOOTER_ACTION_CLASS_NAME}
            compact
            data-settings-action="apply-to-future"
            onClick={props.onUseForNewFrames}
            title={futureActionFullLabel}
            tone="secondary"
            type="button"
          >
            <Settings2 aria-hidden="true" className="shrink-0" size={14} />
            <span className="truncate">
              {translate('content.templateFork.futureSettingsFooterAction')}
            </span>
          </ProductActionButton>
        </div>
      ) : null}
      <div className="sniptale-popover-footer-end ml-auto flex-initial min-w-0 max-w-full">
        <ProductActionButton
          {...(props.saveOpen
            ? {}
            : { 'aria-label': saveActionFullLabel, title: saveActionFullLabel })}
          className={FOOTER_ACTION_CLASS_NAME}
          compact
          data-footer-tone={props.saveOpen ? 'secondary' : 'cta'}
          data-settings-action="toggle-save-panel"
          onClick={props.onToggleSave}
          tone="secondary"
          type="button"
        >
          {props.saveOpen ? (
            <span className="truncate">{translate('common.actions.cancel')}</span>
          ) : (
            <>
              <BookmarkPlus aria-hidden="true" className="shrink-0" size={14} />
              <span className="truncate">
                {translate('content.templateFork.saveTemplateFooterAction')}
              </span>
            </>
          )}
        </ProductActionButton>
      </div>
    </div>
  );
}

export function PresetListCustomizeFooter(props: { disabled?: boolean; onClick: () => void }) {
  return (
    <div
      className="sniptale-popover-footer-bar sniptale-popover-footer-bar--single w-full min-w-0 max-w-full"
      data-ui="content.template-fork.customize-footer"
    >
      <ProductActionButton
        className="w-full min-w-0 max-w-full !gap-1.5 !px-2.5"
        compact
        data-settings-action="customize-current"
        disabled={props.disabled === true}
        onClick={props.onClick}
        tone="secondary"
        type="button"
      >
        <SlidersHorizontal aria-hidden="true" className="shrink-0" size={14} />
        <span className="truncate">{translate('content.templateFork.customizeCurrent')}</span>
      </ProductActionButton>
    </div>
  );
}
