import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Diamond } from 'lucide-react';
import {
  cameraFields,
  cameraPositionFields,
  cameraPresets,
  perspectiveScale,
  type CameraPreset,
} from '@sniptale/runtime-contracts/video/spatial';
import {
  defaultVirtualCamera,
  focalLengthMm,
  positionCamera,
  positionForPose,
  type CameraDepthOfField,
} from '../../features/video/project/motion/virtual-camera';
import {
  DEFAULT_CAMERA_DEPTH,
  DEFAULT_CAMERA_PERSPECTIVE,
  type CameraPerspective,
} from '../../features/video/project/motion/spatial';
import { translate } from '../../platform/i18n';
import { SelectField } from '../compact-inspector-controls';
import {
  findVisibleDisclosureControl,
  InspectorDisclosureView,
} from '../compact-inspector-controls/disclosure';
import { InspectorColumn } from '../compact-inspector-controls/layout';
import { PreviewNumericRow } from '../compact-inspector-controls/numeric-preview';
import {
  formatCompactEditNumber,
  resolveCompactUnitLabel,
  type CompactInspectorUnit,
} from '../compact-inspector-controls/shared';

export type CameraPoseFieldId =
  | 'targetX'
  | 'targetY'
  | 'distance'
  | 'fov'
  | 'x'
  | 'y'
  | 'z'
  | 'blur'
  | 'focusDistance'
  | 'focusRange'
  | 'rotateX'
  | 'rotateY'
  | 'rotateZ'
  | 'strength'
  | 'depthStrength'
  | 'depthSoftness'
  | 'depthX'
  | 'depthY'
  | 'depthWidth';

type CameraPoseFieldGroup =
  | 'framing'
  | 'tilt'
  | 'rotation'
  | 'position'
  | 'focus'
  | 'depth'
  | 'depthPrecise';

type CameraPoseChangedField = {
  id: CameraPoseFieldId;
  label: string;
  valueText: string;
  group: CameraPoseFieldGroup;
};

export type CameraPoseDiff = {
  isFirstKey: boolean;
  changed: Readonly<Record<CameraPoseFieldId, boolean>>;
  summary: readonly CameraPoseChangedField[];
};

type CameraPoseSnapshot = {
  perspective?: CameraPerspective | undefined;
  depthOfField?: CameraDepthOfField | undefined;
};

const FIELD_LABEL_KEYS: Record<CameraPoseFieldId, Parameters<typeof translate>[0]> = {
  targetX: 'gallery.videoReview.camera_targetX',
  targetY: 'gallery.videoReview.camera_targetY',
  distance: 'gallery.videoReview.camera_distance',
  fov: 'gallery.videoReview.camera_fov',
  x: 'gallery.videoReview.camera_x',
  y: 'gallery.videoReview.camera_y',
  z: 'gallery.videoReview.camera_z',
  blur: 'gallery.videoReview.camera_blur',
  focusDistance: 'gallery.videoReview.camera_focusDistance',
  focusRange: 'gallery.videoReview.camera_focusRange',
  rotateX: 'gallery.videoReview.perspectiveX',
  rotateY: 'gallery.videoReview.perspectiveY',
  rotateZ: 'gallery.videoReview.perspectiveZ',
  strength: 'gallery.videoReview.perspectiveStrength',
  depthStrength: 'gallery.videoReview.depthStrength',
  depthSoftness: 'gallery.videoReview.depthSoftness',
  depthX: 'gallery.videoReview.depthX',
  depthY: 'gallery.videoReview.depthY',
  depthWidth: 'gallery.videoReview.depthWidth',
};

function formatDisplayedNumber(value: number, precision: number): string {
  const rounded = Number(value.toFixed(precision));
  return formatCompactEditNumber(rounded === 0 ? 0 : rounded, { precision });
}

function formatDisplayedValueWithUnit(
  value: number,
  precision: number,
  unit: CompactInspectorUnit
): string {
  return `${formatDisplayedNumber(value, precision)}${resolveCompactUnitLabel(unit)}`;
}

/** Computes per-parameter visual diff at each field's displayed precision. */
export function computeCameraPoseDiff(
  current: CameraPoseSnapshot,
  reference: CameraPoseSnapshot | null | undefined,
  isFirstKey: boolean
): CameraPoseDiff {
  const curP = current.perspective ?? DEFAULT_CAMERA_PERSPECTIVE;
  const refP = reference?.perspective ?? DEFAULT_CAMERA_PERSPECTIVE;
  const curC = curP.camera ?? defaultVirtualCamera();
  const refC = refP.camera ?? defaultVirtualCamera();
  const curPos = positionForPose(curP);
  const refPos = positionForPose(refP);
  const curD = current.depthOfField ?? DEFAULT_CAMERA_DEPTH;
  const refD = reference?.depthOfField ?? DEFAULT_CAMERA_DEPTH;
  const anyDepthEnabled = curD.enabled || refD.enabled;
  const manualFocus = curD.enabled;

  const differs = (a: number, b: number, precision: number) =>
    formatDisplayedNumber(a, precision) !== formatDisplayedNumber(b, precision);

  const strengthFactor = 100 * perspectiveScale;
  const changed: Record<CameraPoseFieldId, boolean> = {
    targetX: differs(curC.targetX * 100, refC.targetX * 100, 1),
    targetY: differs(curC.targetY * 100, refC.targetY * 100, 1),
    distance: differs(100 / curC.distance, 100 / refC.distance, 1),
    fov: differs(curC.fov, refC.fov, 1),
    x: differs(curPos.x * 100, refPos.x * 100, 2),
    y: differs(curPos.y * 100, refPos.y * 100, 2),
    z: differs(curPos.z * 100, refPos.z * 100, 2),
    blur: differs(curC.blur * 100, refC.blur * 100, 1),
    focusDistance: differs(curC.focusDistance * 100, refC.focusDistance * 100, 1),
    focusRange: differs(curC.focusRange * 100, refC.focusRange * 100, 1),
    rotateX: differs(curP.rotateX, refP.rotateX, 1),
    rotateY: differs(curP.rotateY, refP.rotateY, 1),
    rotateZ: differs(curP.rotateZ, refP.rotateZ, 1),
    strength: differs(curP.strength * strengthFactor, refP.strength * strengthFactor, 1),
    depthStrength: differs(
      (curD.enabled ? curD.strength : 0) * 100,
      (refD.enabled ? refD.strength : 0) * 100,
      1
    ),
    depthSoftness: anyDepthEnabled && differs(curD.softness * 100, refD.softness * 100, 1),
    depthX: anyDepthEnabled && differs(curD.x * 100, refD.x * 100, 1),
    depthY: anyDepthEnabled && differs(curD.y * 100, refD.y * 100, 1),
    depthWidth: anyDepthEnabled && differs(curD.width * 100, refD.width * 100, 1),
  };

  const summary: CameraPoseChangedField[] = [];
  const push = (
    id: CameraPoseFieldId,
    value: number,
    precision: number,
    unit: CompactInspectorUnit,
    group: CameraPoseFieldGroup
  ) => {
    if (!changed[id]) return;
    summary.push({
      id,
      label: translate(FIELD_LABEL_KEYS[id]),
      valueText: formatDisplayedValueWithUnit(value, precision, unit),
      group,
    });
  };

  push('targetX', curC.targetX * 100, 1, '%', 'framing');
  push('targetY', curC.targetY * 100, 1, '%', 'framing');
  push('distance', 100 / curC.distance, 1, '%', 'framing');
  push('rotateX', curP.rotateX, 1, 'deg', 'tilt');
  push('rotateY', curP.rotateY, 1, 'deg', 'tilt');
  push('rotateZ', curP.rotateZ, 1, 'deg', 'rotation');
  push('strength', curP.strength * strengthFactor, 1, '%', 'tilt');
  push('fov', curC.fov, 1, 'deg', 'position');

  const showEyeInSummary =
    curP.travel === true || !(changed.rotateX || changed.rotateY || changed.distance);
  if (showEyeInSummary) {
    push('x', curPos.x * 100, 2, '%', 'position');
    push('y', curPos.y * 100, 2, '%', 'position');
    push('z', curPos.z * 100, 2, '%', 'position');
  }

  if (!manualFocus) {
    push('blur', curC.blur * 100, 1, '%', 'focus');
    push('focusDistance', curC.focusDistance * 100, 1, '%', 'focus');
    push('focusRange', curC.focusRange * 100, 1, '%', 'focus');
  }

  push('depthStrength', (curD.enabled ? curD.strength : 0) * 100, 1, '%', 'depth');
  push('depthSoftness', curD.softness * 100, 1, '%', 'depth');
  push('depthX', curD.x * 100, 1, '%', 'depthPrecise');
  push('depthY', curD.y * 100, 1, '%', 'depthPrecise');
  push('depthWidth', curD.width * 100, 1, '%', 'depthPrecise');

  return { isFirstKey, changed, summary };
}

/** Visual-only per-parameter keyframe diff indicator inside a single pose key. */
function CameraPoseFieldRow(props: {
  field: CameraPoseFieldId;
  changed?: boolean | undefined;
  children: ReactNode;
}) {
  if (props.changed === undefined) return <>{props.children}</>;
  return (
    <div
      className="review-camera-pose-field"
      data-camera-field={props.field}
      data-pose-changed={props.changed ? 'true' : 'false'}
    >
      <div className="review-camera-pose-field-control min-w-0 flex-1">{props.children}</div>
      <span className="review-camera-pose-field-mark" aria-hidden="true">
        <Diamond size={13} fill={props.changed ? 'currentColor' : 'none'} />
      </span>
    </div>
  );
}

function CameraDetails(props: {
  label: string;
  children: ReactNode;
  summary?: string | undefined;
  open?: boolean | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
  hasChanged?: boolean | undefined;
  className?: string | undefined;
  groupId?: string | undefined;
  keepMounted?: boolean;
  actions?: ReactNode;
}) {
  const [localOpen, setLocalOpen] = useState(false);
  const open = props.open ?? localOpen;
  const setOpen = props.onOpenChange ?? setLocalOpen;
  const view = (
    <InspectorDisclosureView
      label={props.label}
      {...(props.summary ? { summary: props.summary } : {})}
      {...(props.hasChanged ? { icon: Diamond } : {})}
      dataUi="focus.camera.details"
      actions={props.actions}
      open={open}
      onOpenChange={setOpen}
      variant="structural"
      summaryLayout="inline"
      atomicToggle
      bodyClassName="sniptale-parameter-stack"
    >
      {open || props.keepMounted ? props.children : null}
    </InspectorDisclosureView>
  );
  if (!props.hasChanged && !props.className && !props.groupId) return view;
  return (
    <div
      className={props.className}
      data-camera-group={props.groupId}
      data-camera-group-changed={props.hasChanged ? 'true' : undefined}
    >
      {view}
    </div>
  );
}

export function CameraPresetField(props: {
  disabled?: boolean | undefined;
  onPreset(preset: CameraPreset): void;
}) {
  return (
    <SelectField<CameraPreset>
      label={translate('gallery.videoReview.cameraMove')}
      placeholder={translate('gallery.videoReview.cameraAddKeys')}
      disabled={Boolean(props.disabled)}
      value=""
      options={cameraPresets.map((value) => ({
        value,
        label: translate(`gallery.videoReview.cameraPreset_${value}`),
      }))}
      onChange={props.onPreset}
    />
  );
}

function isDepthPreciseField(field: CameraPoseFieldId): boolean {
  return field === 'depthX' || field === 'depthY' || field === 'depthWidth';
}

function isPositionSectionField(field: CameraPoseFieldId): boolean {
  return (
    field === 'targetX' ||
    field === 'targetY' ||
    field === 'distance' ||
    field === 'x' ||
    field === 'y' ||
    field === 'z'
  );
}

type CameraSectionState = readonly [open: boolean, setOpen: (open: boolean) => void];

function useCameraSection(controlled: CameraSectionState | undefined) {
  const local = useState(true);
  return controlled ?? local;
}

export function CameraFields(props: {
  groups?: Record<'pose' | 'lens' | 'focus' | 'target' | 'eye' | 'motion', CameraSectionState>;
  value: CameraPerspective | undefined;
  preview: CameraPerspective | undefined;
  keyed: boolean;
  manualFocus?: boolean | undefined;
  layout?: 'default' | 'gallery' | undefined;
  section?: 'all' | 'camera' | 'position' | undefined;
  header?: ReactNode;
  toolHeader?: ReactNode;
  previewSurface?: ReactNode;
  previewPlacement?: 'top' | 'middle' | undefined;
  focusActions?: ReactNode;
  poseDiff?: CameraPoseDiff | undefined;
  showRowMarks?: boolean | undefined;
  showPoseSummary?: boolean | undefined;
  revealRequest?: { field: CameraPoseFieldId; seq: number } | null | undefined;
  onRevealHandled?: ((seq: number) => void) | undefined;
  onRevealField?: ((field: CameraPoseFieldId) => void) | undefined;
  children?: ReactNode;
  orientationControls?: ReactNode;
  orientationSummary?: string | undefined;
  opticsControls?: ReactNode;
  depthControls?: ReactNode;
  lensSummary?: string | undefined;
  motionControls?: ReactNode;
  motionSummary?: string | undefined;
  bindingControl?: ReactNode;
  cursor?: ReactNode;
  cursorSummary?: string | undefined;
  onPreset?: ((preset: CameraPreset) => void) | undefined;
  onChange(pose: CameraPerspective): void;
  onPreview(pose: CameraPerspective | null): void;
}) {
  const [invalid, setInvalid] = useState(false);
  const [positionOpen, setPositionOpen] = useState(false);
  const [focusOpen, setFocusOpen] = useState(false);
  const [poseOpen, setPoseOpen] = useCameraSection(props.groups?.pose);
  const [lensOpen, setLensOpen] = useCameraSection(props.groups?.lens);
  const [focusGroupOpen, setFocusGroupOpen] = useCameraSection(props.groups?.focus);
  const [targetOpen, setTargetOpen] = useCameraSection(props.groups?.target);
  const [eyePositionOpen, setEyePositionOpen] = useCameraSection(props.groups?.eye);
  const [motionOpen, setMotionOpen] = useCameraSection(props.groups?.motion);
  const [pendingFocus, setPendingFocus] = useState<{
    field: CameraPoseFieldId;
    seq: number;
    requestSeq?: number | undefined;
  } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const pose = props.value ?? DEFAULT_CAMERA_PERSPECTIVE;
  const camera = pose.camera ?? defaultVirtualCamera();
  const preview = props.preview?.camera;
  const position = positionForPose(pose);
  const displayed = props.preview && positionForPose(props.preview);
  const poseDiff = props.poseDiff;
  const showRowMarks = props.showRowMarks ?? true;
  const showPoseSummary = props.showPoseSummary ?? true;
  const isGallery = props.layout === 'gallery';
  const section = props.section ?? 'all';
  const onRevealHandled = props.onRevealHandled;
  const previewAtTop = props.previewPlacement === 'top';
  const lastRevealSeqRef = useRef(0);

  useEffect(() => {
    const req = props.revealRequest;
    if (!req) {
      lastRevealSeqRef.current = 0;
      return;
    }
    if (req.seq === lastRevealSeqRef.current) return;
    if (
      isGallery &&
      section !== 'all' &&
      (isPositionSectionField(req.field) ? section !== 'position' : section !== 'camera')
    ) {
      return;
    }
    lastRevealSeqRef.current = req.seq;
    if (isGallery) {
      if (req.field === 'rotateX' || req.field === 'rotateY' || req.field === 'rotateZ') {
        setPoseOpen(true);
      } else if (req.field === 'strength' || req.field === 'fov') {
        setLensOpen(true);
      } else if (req.field === 'targetX' || req.field === 'targetY' || req.field === 'distance') {
        setTargetOpen(true);
      } else if (req.field === 'x' || req.field === 'y' || req.field === 'z') {
        setEyePositionOpen(true);
      } else {
        setFocusGroupOpen(true);
      }
    } else if (req.field === 'fov' || req.field === 'x' || req.field === 'y' || req.field === 'z') {
      setPositionOpen(true);
    } else if (
      req.field === 'blur' ||
      req.field === 'focusDistance' ||
      req.field === 'focusRange'
    ) {
      setFocusOpen(true);
    }
    if (isGallery && isDepthPreciseField(req.field)) {
      onRevealHandled?.(req.seq);
    } else {
      setPendingFocus((current) => ({
        field: req.field,
        seq: (current?.seq ?? 0) + 1,
        requestSeq: req.seq,
      }));
    }
  }, [
    props.revealRequest,
    isGallery,
    section,
    onRevealHandled,
    setPoseOpen,
    setTargetOpen,
    setFocusGroupOpen,
    setLensOpen,
    setEyePositionOpen,
  ]);

  useEffect(() => {
    if (!pendingFocus || !containerRef.current) return;
    const targetGroupOpen = isGallery
      ? pendingFocus.field === 'rotateX' ||
        pendingFocus.field === 'rotateY' ||
        pendingFocus.field === 'rotateZ'
        ? poseOpen
        : pendingFocus.field === 'strength' || pendingFocus.field === 'fov'
          ? lensOpen
          : pendingFocus.field === 'targetX' ||
              pendingFocus.field === 'targetY' ||
              pendingFocus.field === 'distance'
            ? targetOpen
            : pendingFocus.field === 'x' || pendingFocus.field === 'y' || pendingFocus.field === 'z'
              ? eyePositionOpen
              : focusGroupOpen
      : pendingFocus.field === 'fov' ||
          pendingFocus.field === 'x' ||
          pendingFocus.field === 'y' ||
          pendingFocus.field === 'z'
        ? positionOpen
        : pendingFocus.field === 'blur' ||
            pendingFocus.field === 'focusDistance' ||
            pendingFocus.field === 'focusRange'
          ? focusOpen
          : true;
    if (!targetGroupOpen) return;
    const label = translate(FIELD_LABEL_KEYS[pendingFocus.field]);
    const target = findVisibleDisclosureControl(containerRef.current, label);
    if (target) {
      target.focus({ preventScroll: false });
      target.scrollIntoView?.({ block: 'nearest' });
    }
    setPendingFocus(null);
    if (pendingFocus.requestSeq !== undefined) {
      onRevealHandled?.(pendingFocus.requestSeq);
    }
  }, [
    pendingFocus,
    isGallery,
    positionOpen,
    focusOpen,
    poseOpen,
    lensOpen,
    focusGroupOpen,
    targetOpen,
    eyePositionOpen,
    onRevealHandled,
  ]);

  function revealField(item: CameraPoseChangedField) {
    if (item.group === 'position') setPositionOpen(true);
    else if (item.group === 'focus') setFocusOpen(true);
    props.onRevealField?.(item.id);
    setPendingFocus((current) => ({ field: item.id, seq: (current?.seq ?? 0) + 1 }));
  }

  function commit(value: CameraPerspective | null) {
    setInvalid(!value);
    if (value) props.onChange(value);
    else props.onPreview(null);
  }
  function lens(field: keyof typeof cameraFields) {
    const limits = cameraFields[field];
    const angle = field === 'fov';
    const zoom = field === 'distance';
    const factor = angle ? 1 : 100;
    const show = (value: number) => (zoom ? 100 / value : value * factor);
    const patch = (value: number) => ({
      ...pose,
      enabled: true,
      camera: { ...camera, [field]: zoom ? 100 / value : value / factor },
    });
    return (
      <CameraPoseFieldRow
        key={field}
        field={field}
        changed={showRowMarks ? poseDiff?.changed[field] : undefined}
      >
        <PreviewNumericRow
          label={translate(`gallery.videoReview.camera_${field}`)}
          enterBehavior="blur"
          rangePresentation="field"
          value={show(camera[field])}
          previewValue={preview ? show(preview[field]) : undefined}
          unit={angle ? 'deg' : '%'}
          min={show(zoom ? limits.max : limits.min)}
          max={show(zoom ? limits.min : limits.max)}
          step={zoom ? 1 : limits.step * factor}
          precision={1}
          onChange={(value) => commit(patch(value))}
          onPreview={(value) => props.onPreview(value === null ? null : patch(value))}
        />
      </CameraPoseFieldRow>
    );
  }

  const positionChanged =
    showRowMarks && poseDiff ? poseDiff.summary.some((item) => item.group === 'position') : false;
  const focusChanged =
    showRowMarks && poseDiff ? poseDiff.summary.some((item) => item.group === 'focus') : false;

  const framingFields = (
    <div
      className={
        previewAtTop
          ? 'review-camera-framing-group sniptale-parameter-stack'
          : 'sniptale-parameter-stack'
      }
      data-ui={previewAtTop ? 'focus.camera.framing' : undefined}
    >
      {lens('targetX')}
      {lens('targetY')}
      {lens('distance')}
    </div>
  );

  const toolFields = props.children ? (
    previewAtTop ? (
      <div
        className="review-camera-tool-group sniptale-parameter-stack"
        data-ui="focus.camera.tool"
      >
        {props.toolHeader}
        {props.children}
      </div>
    ) : (
      props.children
    )
  ) : null;

  const poseSummary =
    showPoseSummary && poseDiff && poseDiff.summary.length > 0 ? (
      <div
        className="review-camera-pose-summary"
        data-ui="focus.camera.poseSummary"
        data-first-key={poseDiff.isFirstKey ? 'true' : 'false'}
      >
        {poseDiff.summary.map((item) => (
          <button
            key={item.id}
            type="button"
            className="review-camera-pose-chip"
            data-ui="focus.camera.changedField"
            data-camera-field={item.id}
            title={`${item.label}: ${item.valueText}`}
            onClick={() => revealField(item)}
          >
            <Diamond size={10} fill="currentColor" aria-hidden="true" />
            <span className="review-camera-pose-chip-label">{item.label}</span>
            <span className="review-camera-pose-chip-value">{item.valueText}</span>
          </button>
        ))}
      </div>
    ) : null;

  const eyePositionFields = (
    <>
      {(['x', 'y', 'z'] as const).map((field) => {
        const limits = cameraPositionFields[field];
        const patch = (value: number) =>
          positionCamera({ ...pose, enabled: true }, { [field]: value / 100 });
        return (
          <CameraPoseFieldRow
            key={field}
            field={field}
            changed={showRowMarks ? poseDiff?.changed[field] : undefined}
          >
            <PreviewNumericRow
              label={translate(`gallery.videoReview.camera_${field}`)}
              enterBehavior="blur"
              rangePresentation="field"
              value={position[field] * 100}
              previewValue={displayed ? displayed[field] * 100 : undefined}
              unit="%"
              min={limits.min * 100}
              max={limits.max * 100}
              step={limits.step * 100}
              precision={2}
              onChange={(value) => commit(patch(value))}
              onPreview={(value) => props.onPreview(value === null ? null : patch(value))}
            />
          </CameraPoseFieldRow>
        );
      })}
      {invalid ? (
        <p role="alert">{translate('gallery.videoReview.cameraPositionInvalid')}</p>
      ) : null}
    </>
  );

  const focalLabel =
    Math.round(focalLengthMm(preview?.fov ?? camera.fov)) +
    ' ' +
    translate('gallery.videoReview.cameraMm');

  if (isGallery) {
    const showCamera = section === 'all' || section === 'camera';
    const showPosition = section === 'all' || section === 'position';
    return (
      <div ref={containerRef} className="sniptale-inspector-columns" data-ui="focus.camera">
        {props.header}
        {poseSummary}
        {showCamera ? (
          <>
            <InspectorColumn>
              <CameraDetails
                label={translate('gallery.videoReview.cameraPoseGroup')}
                open={poseOpen}
                onOpenChange={setPoseOpen}
                summary={props.orientationSummary}
                className="review-camera-group"
                groupId="pose"
                keepMounted={focusGroupOpen && !!props.previewSurface}
              >
                {props.previewSurface}
                {poseOpen ? props.orientationControls : null}
              </CameraDetails>
              <CameraDetails
                label={translate('gallery.videoReview.cameraLensGroup')}
                open={lensOpen}
                onOpenChange={setLensOpen}
                summary={focalLabel}
                className="review-camera-group"
                groupId="lens"
              >
                {props.opticsControls}
                {lens('fov')}
              </CameraDetails>
            </InspectorColumn>
            <CameraDetails
              label={translate('gallery.videoReview.cameraFocus')}
              open={focusGroupOpen}
              onOpenChange={setFocusGroupOpen}
              summary={props.lensSummary}
              className="review-camera-group"
              groupId="focus"
              actions={props.focusActions}
            >
              {props.depthControls}
              {!props.manualFocus ? (
                <>
                  {lens('blur')}
                  {lens('focusDistance')}
                  {lens('focusRange')}
                </>
              ) : null}
            </CameraDetails>
          </>
        ) : null}
        {showPosition ? (
          <>
            <CameraDetails
              label={translate('gallery.videoReview.zoomPreview')}
              open={targetOpen}
              onOpenChange={setTargetOpen}
              className="review-camera-group"
              groupId="target"
            >
              {lens('targetX')}
              {lens('targetY')}
              {lens('distance')}
            </CameraDetails>
            <CameraDetails
              label={translate('videoEditor.sidebar.cameraPlacementLabel')}
              open={eyePositionOpen}
              onOpenChange={setEyePositionOpen}
              className="review-camera-group"
              groupId="eye"
            >
              {eyePositionFields}
            </CameraDetails>
          </>
        ) : null}
        {section === 'all' &&
        !props.keyed &&
        (props.cursor || props.motionControls || props.bindingControl) ? (
          <CameraDetails
            label={translate('gallery.videoReview.cameraMotionGroup')}
            open={motionOpen}
            onOpenChange={setMotionOpen}
            summary={props.motionSummary ?? props.cursorSummary}
            className="review-camera-group"
            groupId="motion"
          >
            {props.cursor}
            {props.motionControls}
            {props.bindingControl}
          </CameraDetails>
        ) : null}
      </div>
    );
  }

  return (
    <div ref={containerRef} className="sniptale-parameter-stack" data-ui="focus.camera">
      {props.header}
      {poseSummary}
      {previewAtTop ? (
        <>
          {props.previewSurface}
          {toolFields}
          {framingFields}
        </>
      ) : (
        <>
          {lens('targetX')}
          {lens('targetY')}
          {lens('distance')}
          {props.children}
          {props.previewSurface}
        </>
      )}
      <CameraDetails
        label={translate('gallery.videoReview.cameraPosition')}
        open={positionOpen}
        onOpenChange={setPositionOpen}
        hasChanged={positionChanged}
        summary={focalLabel}
      >
        {lens('fov')}
        {eyePositionFields}
      </CameraDetails>
      {!props.manualFocus ? (
        <CameraDetails
          label={translate('gallery.videoReview.cameraFocus')}
          open={focusOpen}
          onOpenChange={setFocusOpen}
          hasChanged={focusChanged}
        >
          {lens('blur')}
          {lens('focusDistance')}
          {lens('focusRange')}
        </CameraDetails>
      ) : null}
      {props.cursor ? (
        <CameraDetails
          label={translate('gallery.videoReview.cameraCursor')}
          summary={props.cursorSummary}
          className={previewAtTop ? 'review-camera-cursor-group' : undefined}
        >
          {props.cursor}
        </CameraDetails>
      ) : null}
      {!props.keyed && props.onPreset ? <CameraPresetField onPreset={props.onPreset} /> : null}
    </div>
  );
}
