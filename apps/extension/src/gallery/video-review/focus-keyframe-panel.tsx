import { ChevronLeft, ChevronRight, CirclePlus, CornerDownRight, Trash2 } from 'lucide-react';
import {
  createQuickEditBorder,
  createQuickEditSpotlight,
} from '../../features/video/project/scene/focus-appearance';
import type { ReviewTimeSegment } from '../../features/video/review/timeline';
import { quickEditFocusType } from '../../features/video/review/advanced/focus-layout';
import {
  MAX_QUICK_EDIT_FOCUS_KEYS,
  MIN_FOCUS_KEY_GAP,
  materializeSpotlightFromKey,
  recoverUnreachableFocusKey,
  resolveQuickEditFocusKeyPresentedTime,
  updateQuickEditFocusKey,
  type QuickEditBorderKeyPayload,
  type QuickEditFocusKey,
  type QuickEditFocusKeyEasing,
  type QuickEditLensKeyPayload,
  type QuickEditSpotlightKeyPayload,
} from '../../features/video/review/advanced/focus-keyframes';
import type { QuickEditZoomRegion } from '../../features/video/review/advanced/types';
import type { QuickEditZoomRegionPatch } from '../../features/video/review/advanced/zoom';
import { formatNumber, translate, useAppLocale, type AppLocale } from '../../platform/i18n';
import { SegmentedRow } from '../../ui/compact-inspector-controls';
import { ReviewButton, reviewTextButtonClassName } from './controls';
import { focusKeyBoundaryKind, resolveFocusKeyLabel } from './keyframe-markers';

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/** Shared outgoing transition selector for a non-terminal Focus keyframe. */
export function ReviewFocusKeyTransitionControl(props: {
  selectedKey: QuickEditFocusKey;
  targetLabel?: string | undefined;
  onChange(transition: QuickEditFocusKeyEasing): void;
}) {
  const label = props.targetLabel
    ? translate('gallery.videoReview.focusKeyTransitionTo').replace('{target}', props.targetLabel)
    : translate('gallery.videoReview.focusKeyTransition');
  return (
    <div data-ui="gallery.videoReview.focusKeyTransition">
      <SegmentedRow<QuickEditFocusKeyEasing>
        columns={3}
        ariaLabel={label}
        label={label}
        layout={props.targetLabel ? 'stacked' : 'inline'}
        value={props.selectedKey.transition ?? 'ease-in-out'}
        options={[
          { value: 'linear', label: translate('gallery.videoReview.focusCurveLinear') },
          { value: 'ease-in-out', label: translate('gallery.videoReview.transitionSmooth') },
          { value: 'hold', label: translate('gallery.videoReview.focusKeyHold') },
        ]}
        onChange={props.onChange}
      />
    </div>
  );
}

interface EditableFocusTarget {
  selectedKey: QuickEditFocusKey | null;
  selectedIndex: number;
  keyCount: number;
  requiresKeySelection: boolean;
  isTerminal: boolean;
  presentedTime: number | null;
  unreachable: boolean;
  editableRegion: QuickEditZoomRegion;
  toRegionPatch(patch: QuickEditZoomRegionPatch): QuickEditZoomRegionPatch | null;
}

function materializeEditableRegion(
  region: QuickEditZoomRegion,
  key: QuickEditFocusKey
): QuickEditZoomRegion {
  if (key.family === 'zoom') {
    return { ...region, transform: { ...key.transform } };
  }
  if (key.family === 'spotlight' || key.family === 'lens') {
    const base = region.spotlight ?? createQuickEditSpotlight();
    return {
      ...region,
      spotlight: materializeSpotlightFromKey(base, key),
    };
  }
  if (key.family === 'border') {
    const base = region.border ?? createQuickEditBorder();
    return {
      ...region,
      border: {
        ...base,
        area: { ...key.border.area },
        color: key.border.color,
        width: key.border.width,
        roundness: key.border.roundness,
        style: key.border.style,
      },
    };
  }
  const { depthOfField: _depth, spatialMotion: _motion, ...rest } = region;
  return {
    ...rest,
    perspective: { ...key.perspective },
    ...(key.depthOfField ? { depthOfField: { ...key.depthOfField } } : {}),
  };
}

function adaptKeyedPatch(
  region: QuickEditZoomRegion,
  selectedKey: QuickEditFocusKey,
  patch: QuickEditZoomRegionPatch
): QuickEditZoomRegionPatch | null {
  const family = quickEditFocusType(region);
  const globalPatch: QuickEditZoomRegionPatch = { ...patch };
  if (region.keys?.length && globalPatch.spatialMotion?.enabled) {
    delete globalPatch.spatialMotion;
  }

  if (selectedKey.family === 'zoom' && family === 'zoom') {
    const hasTransform =
      patch.scale !== undefined || patch.centerX !== undefined || patch.centerY !== undefined;
    if (!hasTransform) return globalPatch;
    delete globalPatch.scale;
    delete globalPatch.centerX;
    delete globalPatch.centerY;
    const nextTransform = {
      scale: clamp(patch.scale ?? selectedKey.transform.scale, 1, 4),
      centerX: clamp(patch.centerX ?? selectedKey.transform.centerX, 0, 1),
      centerY: clamp(patch.centerY ?? selectedKey.transform.centerY, 0, 1),
    };
    const updated = updateQuickEditFocusKey(region, selectedKey.id, { transform: nextTransform });
    if (!updated?.keys) return null;
    return { ...globalPatch, keys: updated.keys };
  }

  if (selectedKey.family === 'spotlight' && family === 'spotlight') {
    if (!patch.spotlight) return globalPatch;
    const nextSpotlight = patch.spotlight;
    const base = region.spotlight ?? createQuickEditSpotlight();
    const keyPayload: QuickEditSpotlightKeyPayload = {
      area: { ...nextSpotlight.area },
      effect: nextSpotlight.effect === 'blur' ? 'blur' : 'dim',
      strength: nextSpotlight.strength,
      blur: nextSpotlight.blur,
      roundness: nextSpotlight.roundness,
    };
    const updated = updateQuickEditFocusKey(region, selectedKey.id, { spotlight: keyPayload });
    if (!updated?.keys) return null;
    const revealChanged =
      nextSpotlight.reveal !== base.reveal || nextSpotlight.exitReveal !== base.exitReveal;
    if (revealChanged) {
      globalPatch.spotlight = {
        ...base,
        reveal: nextSpotlight.reveal,
        exitReveal: nextSpotlight.exitReveal,
      };
    } else {
      delete globalPatch.spotlight;
    }
    return { ...globalPatch, keys: updated.keys };
  }

  if (selectedKey.family === 'lens' && family === 'lens') {
    if (!patch.spotlight) return globalPatch;
    const nextSpotlight = patch.spotlight;
    const base = region.spotlight ?? createQuickEditSpotlight();
    const keyPayload: QuickEditLensKeyPayload = {
      area: { ...nextSpotlight.area },
      ...(nextSpotlight.magnification === undefined
        ? {}
        : { magnification: nextSpotlight.magnification }),
      ...(nextSpotlight.lensOptics === undefined ? {} : { lensOptics: nextSpotlight.lensOptics }),
      ...(nextSpotlight.lensShape === undefined ? {} : { lensShape: nextSpotlight.lensShape }),
      ...(nextSpotlight.lensEdgeWidth === undefined
        ? {}
        : { lensEdgeWidth: nextSpotlight.lensEdgeWidth }),
      roundness: nextSpotlight.roundness,
    };
    const updated = updateQuickEditFocusKey(region, selectedKey.id, { spotlight: keyPayload });
    if (!updated?.keys) return null;
    const revealChanged =
      nextSpotlight.reveal !== base.reveal || nextSpotlight.exitReveal !== base.exitReveal;
    if (revealChanged) {
      globalPatch.spotlight = {
        ...base,
        reveal: nextSpotlight.reveal,
        exitReveal: nextSpotlight.exitReveal,
      };
    } else {
      delete globalPatch.spotlight;
    }
    return { ...globalPatch, keys: updated.keys };
  }

  if (selectedKey.family === 'border' && family === 'border') {
    if (!patch.border) return globalPatch;
    const nextBorder = patch.border;
    const base = region.border ?? createQuickEditBorder();
    const keyPayload: QuickEditBorderKeyPayload = {
      area: { ...nextBorder.area },
      color: nextBorder.color,
      width: nextBorder.width,
      roundness: nextBorder.roundness,
      style: nextBorder.style,
    };
    const updated = updateQuickEditFocusKey(region, selectedKey.id, { border: keyPayload });
    if (!updated?.keys) return null;
    const animationChanged =
      nextBorder.reveal !== base.reveal ||
      nextBorder.exitReveal !== base.exitReveal ||
      nextBorder.loop !== base.loop ||
      nextBorder.motion !== base.motion ||
      nextBorder.period !== base.period ||
      nextBorder.segmentPercent !== base.segmentPercent;
    if (animationChanged) {
      globalPatch.border = {
        ...base,
        reveal: nextBorder.reveal,
        exitReveal: nextBorder.exitReveal,
        loop: nextBorder.loop,
        motion: nextBorder.motion,
        period: nextBorder.period,
        segmentPercent: nextBorder.segmentPercent,
      };
    } else {
      delete globalPatch.border;
    }
    return { ...globalPatch, keys: updated.keys };
  }

  if (selectedKey.family === '3d' && family === '3d') {
    delete globalPatch.scale;
    delete globalPatch.centerX;
    delete globalPatch.centerY;
    delete globalPatch.spatialMotion;
    const hasSpatial = patch.perspective !== undefined || patch.depthOfField !== undefined;
    if (!hasSpatial) return Object.keys(globalPatch).length > 0 ? globalPatch : null;
    delete globalPatch.perspective;
    delete globalPatch.depthOfField;
    const updated = updateQuickEditFocusKey(region, selectedKey.id, {
      ...(patch.perspective !== undefined ? { perspective: patch.perspective } : {}),
      ...(patch.depthOfField !== undefined ? { depthOfField: patch.depthOfField } : {}),
    });
    if (!updated?.keys) return null;
    return { ...globalPatch, keys: updated.keys };
  }

  return globalPatch;
}

/**
 * Resolves the editable Focus target for either a selected keyframe or legacy unkeyed region.
 * Preserves element-global fields while scoping family pose writes strictly to the selected key.
 */
export function resolveEditableFocusTarget(
  region: QuickEditZoomRegion,
  selectedKeyId: string | null | undefined,
  segments?: readonly ReviewTimeSegment[]
): EditableFocusTarget {
  const keys = region.keys ?? [];
  const selectedIndex = selectedKeyId ? keys.findIndex((key) => key.id === selectedKeyId) : -1;
  const selectedKey = selectedIndex >= 0 ? keys[selectedIndex]! : null;
  const presentedTime = selectedKey
    ? resolveQuickEditFocusKeyPresentedTime(region, selectedKey.at, segments)
    : null;
  const unreachable = selectedKey !== null && presentedTime === null;
  const requiresKeySelection = keys.length > 0 && selectedKey === null;
  const editableRegion = selectedKey ? materializeEditableRegion(region, selectedKey) : region;
  return {
    selectedKey,
    selectedIndex,
    keyCount: keys.length,
    requiresKeySelection,
    isTerminal: selectedKey !== null && selectedIndex === keys.length - 1,
    presentedTime,
    unreachable,
    editableRegion,
    toRegionPatch: (patch) =>
      selectedKey
        ? adaptKeyedPatch(region, selectedKey, patch)
        : requiresKeySelection || selectedKeyId
          ? null
          : patch,
  };
}

function formatFocusKeySummary(key: QuickEditFocusKey, locale: AppLocale): string {
  if (key.family === 'zoom') {
    return `${formatNumber(key.transform.scale, { maximumFractionDigits: 2 }, locale)}×`;
  }
  if (key.family === 'spotlight') {
    return translate(
      key.spotlight.effect === 'blur'
        ? 'gallery.videoReview.focusBlur'
        : 'gallery.videoReview.focusDim'
    );
  }
  if (key.family === 'lens') {
    return `${formatNumber(key.spotlight.magnification ?? 2, { maximumFractionDigits: 2 }, locale)}×`;
  }
  if (key.family === 'border') {
    return `${formatNumber(key.border.width, { maximumFractionDigits: 0 }, locale)}px`;
  }
  return `${formatNumber(key.perspective.rotateX, { maximumFractionDigits: 0 }, locale)}° / ${formatNumber(
    key.perspective.rotateY,
    { maximumFractionDigits: 0 },
    locale
  )}°`;
}

/** Compact 1-row active keyframe navigator shown inside Framing when keys exist. */
export function ReviewFocusActiveKeyBar(props: {
  region: QuickEditZoomRegion;
  selectedKeyId: string | null | undefined;
  segments?: readonly ReviewTimeSegment[] | undefined;
  canAddKey: boolean;
  onSelectKey(keyId: string): void;
  onAddKey(): void;
}) {
  const locale = useAppLocale();
  const keys = props.region.keys;
  if (!keys?.length) return null;
  const index = props.selectedKeyId ? keys.findIndex((key) => key.id === props.selectedKeyId) : -1;
  const selected = index >= 0 ? keys[index]! : null;
  const presented = selected
    ? resolveQuickEditFocusKeyPresentedTime(props.region, selected.at, props.segments)
    : null;
  const prevKey = index > 0 ? keys[index - 1]! : null;
  const nextKey = index < 0 ? keys[0]! : index < keys.length - 1 ? keys[index + 1]! : null;
  const activeLabel = selected
    ? `${resolveFocusKeyLabel(props.region, selected, index)} · ${
        presented === null
          ? translate('gallery.videoReview.focusKeyHidden')
          : translate('gallery.videoReview.intervalSeconds').replace(
              '{value}',
              formatNumber(presented, { maximumFractionDigits: 2 }, locale)
            )
      }`
    : `${translate('gallery.videoReview.focusPoints')} (${keys.length})`;
  return (
    <div
      data-ui="gallery.videoReview.focusActiveKeyBar"
      className="review-focus-key-bar"
      role="group"
      aria-label={translate('gallery.videoReview.focusPoints')}
    >
      <ReviewButton
        label={translate('gallery.videoReview.focusKeyPrev')}
        disabled={!prevKey}
        className="review-focus-key-nav"
        onClick={() => prevKey && props.onSelectKey(prevKey.id)}
      >
        <ChevronLeft size={14} aria-hidden="true" />
      </ReviewButton>
      <ReviewButton
        label={activeLabel}
        className="review-focus-key-current"
        onClick={() => props.onSelectKey(selected ? selected.id : keys[0]!.id)}
      >
        <span className="truncate">{activeLabel}</span>
      </ReviewButton>
      <ReviewButton
        label={translate('gallery.videoReview.focusKeyNext')}
        disabled={!nextKey}
        className="review-focus-key-nav"
        onClick={() => nextKey && props.onSelectKey(nextKey.id)}
      >
        <ChevronRight size={14} aria-hidden="true" />
      </ReviewButton>
      <ReviewButton
        data-ui="gallery.videoReview.focusBarAddKey"
        label={translate('gallery.videoReview.focusAddKey')}
        disabled={!props.canAddKey}
        className="review-focus-key-nav"
        onClick={props.onAddKey}
      >
        <CirclePlus size={14} aria-hidden="true" />
      </ReviewButton>
    </div>
  );
}

/** Shared ordered Focus keyframe list, per-key outgoing transition, and cut-hidden recovery. */
export function ReviewFocusPointsSection(props: {
  region: QuickEditZoomRegion;
  selectedKeyId: string | null | undefined;
  segments?: readonly ReviewTimeSegment[] | undefined;
  canAddKey: boolean;
  onSelectKey(keyId: string): void;
  onAddKey(): void;
  onAddKeyAtPhase?: ((phase: number) => void) | undefined;
  onDeleteKey(keyId: string): void;
  onChangeTransition(keyId: string, transition: QuickEditFocusKeyEasing): void;
  onRecoverKey(keyId: string): void;
}) {
  const locale = useAppLocale();
  const keys = props.region.keys ?? [];
  const isZoom = quickEditFocusType(props.region) === 'zoom';
  const isKeyedZoom = isZoom && keys.length > 0;
  const selectedIndex = props.selectedKeyId
    ? keys.findIndex((key) => key.id === props.selectedKeyId)
    : -1;
  const selected = selectedIndex >= 0 ? keys[selectedIndex]! : null;
  const isTerminal = selected !== null && selectedIndex === keys.length - 1;
  const selectedPresented = selected
    ? resolveQuickEditFocusKeyPresentedTime(props.region, selected.at, props.segments)
    : null;
  const selectedUnreachable = selected !== null && selectedPresented === null;
  const canRecover =
    selectedUnreachable &&
    selected !== null &&
    focusKeyBoundaryKind(selected) === null &&
    recoverUnreachableFocusKey(props.region, selected.id, props.segments) !== null;

  const startKey =
    isKeyedZoom && keys[0] && focusKeyBoundaryKind(keys[0]) === 'start' ? keys[0] : null;
  const endKey =
    isKeyedZoom && keys.at(-1) && focusKeyBoundaryKind(keys.at(-1)!) === 'end'
      ? keys.at(-1)!
      : null;
  const hasHeldBoundary = isKeyedZoom && (!startKey || !endKey);

  const renderKeyRow = (key: QuickEditFocusKey, index: number, boundary?: 'start' | 'end') => {
    const name = resolveFocusKeyLabel(props.region, key, index);
    const presented = resolveQuickEditFocusKeyPresentedTime(props.region, key.at, props.segments);
    const unreachable = presented === null;
    const detail = unreachable
      ? translate('gallery.videoReview.focusKeyHidden')
      : `${translate('gallery.videoReview.intervalSeconds').replace(
          '{value}',
          formatNumber(presented, { maximumFractionDigits: 2 }, locale)
        )} · ${formatFocusKeySummary(key, locale)}`;
    return (
      <ReviewButton
        key={key.id}
        label={boundary ? `${name} · ${detail}` : name}
        data-focus-key-row={key.id}
        data-focus-boundary={boundary}
        data-focus-boundary-state={boundary ? 'authored' : undefined}
        data-keyframe-unreachable={unreachable ? 'true' : undefined}
        aria-pressed={selected?.id === key.id}
        className="review-cursor-point-row"
        onClick={() => props.onSelectKey(key.id)}
      >
        <span>{name}</span>
        <span className="review-cursor-point-values">{detail}</span>
      </ReviewButton>
    );
  };

  const renderBoundaryRow = (boundary: 'start' | 'end') => {
    const existing = boundary === 'start' ? startKey : endKey;
    if (existing) {
      const index = keys.findIndex((item) => item.id === existing.id);
      return renderKeyRow(existing, index, boundary);
    }
    const phase = boundary === 'start' ? 0 : 1;
    const name = translate(
      boundary === 'start' ? 'gallery.videoReview.focusKeyStart' : 'gallery.videoReview.focusKeyEnd'
    );
    const presented = resolveQuickEditFocusKeyPresentedTime(props.region, phase, props.segments);
    const unreachable = presented === null;
    const canMaterialize =
      !props.region.dormant &&
      !unreachable &&
      Boolean(props.onAddKeyAtPhase) &&
      keys.length < MAX_QUICK_EDIT_FOCUS_KEYS &&
      !keys.some((item) => Math.abs(item.at - phase) < MIN_FOCUS_KEY_GAP);
    const detail = unreachable
      ? translate('gallery.videoReview.focusKeyHidden')
      : `${translate('gallery.videoReview.intervalSeconds').replace(
          '{value}',
          formatNumber(presented, { maximumFractionDigits: 2 }, locale)
        )} · ${translate('gallery.videoReview.focusBoundaryHeld')}`;
    return (
      <ReviewButton
        key={`boundary:${boundary}`}
        label={`${name} · ${detail}`}
        data-focus-boundary={boundary}
        data-focus-boundary-state="held"
        data-keyframe-unreachable={unreachable ? 'true' : undefined}
        aria-pressed={false}
        disabled={!canMaterialize}
        className="review-cursor-point-row"
        onClick={() => canMaterialize && props.onAddKeyAtPhase?.(phase)}
      >
        <span>{name}</span>
        <span className="review-cursor-point-values">{detail}</span>
      </ReviewButton>
    );
  };

  return (
    <div className="sniptale-parameter-stack" data-ui="gallery.videoReview.focusPointsSection">
      {keys.length > 0 ? (
        <div
          className="sniptale-parameter-stack"
          role="group"
          aria-label={translate('gallery.videoReview.focusPoints')}
        >
          {isKeyedZoom ? (
            <>
              {renderBoundaryRow('start')}
              {keys.map((key, index) =>
                focusKeyBoundaryKind(key) === null ? renderKeyRow(key, index) : null
              )}
              {renderBoundaryRow('end')}
            </>
          ) : (
            keys.map((key, index) => renderKeyRow(key, index))
          )}
        </div>
      ) : null}

      {hasHeldBoundary ? (
        <p data-ui="gallery.videoReview.focusBoundaryHoldHint" className="review-inspector-notice">
          {translate('gallery.videoReview.focusBoundaryHoldHint')}
        </p>
      ) : null}

      {selected && selectedUnreachable ? (
        <div
          role="status"
          data-ui="gallery.videoReview.focusKeyHiddenNotice"
          className="review-inspector-notice space-y-2"
        >
          <p>{translate('gallery.videoReview.focusKeyHiddenNotice')}</p>
          {canRecover ? (
            <ReviewButton
              data-ui="gallery.videoReview.focusKeyRecover"
              label={translate('gallery.videoReview.focusKeyRecover')}
              className={`${reviewTextButtonClassName} !w-full justify-start`}
              onClick={() => props.onRecoverKey(selected.id)}
            >
              <CornerDownRight size={14} aria-hidden="true" />
              <span>{translate('gallery.videoReview.focusKeyRecover')}</span>
            </ReviewButton>
          ) : null}
        </div>
      ) : null}

      {!isZoom && selected && !isTerminal ? (
        <ReviewFocusKeyTransitionControl
          selectedKey={selected}
          onChange={(transition) => props.onChangeTransition(selected.id, transition)}
        />
      ) : null}

      <ReviewButton
        data-ui="gallery.videoReview.focusInspectorAddKey"
        label={translate('gallery.videoReview.focusAddKey')}
        disabled={!props.canAddKey}
        onClick={props.onAddKey}
        className={`${reviewTextButtonClassName} !w-full justify-start`}
      >
        <CirclePlus size={15} aria-hidden="true" />
        <span>{translate('gallery.videoReview.focusAddKey')}</span>
      </ReviewButton>
      <ReviewButton
        data-ui="gallery.videoReview.focusInspectorDeleteKey"
        label={translate('gallery.videoReview.focusDeleteKey')}
        disabled={!selected}
        onClick={() => selected && props.onDeleteKey(selected.id)}
        className={`${reviewTextButtonClassName} !w-full justify-start`}
      >
        <Trash2 size={15} aria-hidden="true" />
        <span>{translate('gallery.videoReview.focusDeleteKey')}</span>
      </ReviewButton>
    </div>
  );
}
