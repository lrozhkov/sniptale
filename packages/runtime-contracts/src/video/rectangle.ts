function scalar(min: number, max: number, step: number, unit: string, initial: number) {
  return { min, max, step, unit, initial };
}

/** The upper left of the composition is the origin. Width and height use their own axes. */
export const rectangleFields = {
  x: scalar(-4, 4, 0.001, 'fraction', 0.25),
  y: scalar(-4, 4, 0.001, 'fraction', 0.375),
  width: scalar(0.000001, 4, 0.001, 'fraction', 0.5),
  height: scalar(0.000001, 4, 0.001, 'fraction', 0.25),
  rotation: scalar(-360, 360, 1, 'degrees', 0),
  radius: scalar(0, 2048, 1, 'px', 0),
  opacity: scalar(0, 1, 0.01, 'fraction', 1),
  fill: { initial: '#17191fff', format: '#RRGGBBAA' },
};
export const graphicKinds = ['rectangle', 'ellipse', 'line', 'arrow'] as const;
export type GraphicKind = (typeof graphicKinds)[number];
export const graphicTypes = {
  rectangle: 'RECTANGLE',
  ellipse: 'ELLIPSE',
  line: 'LINE',
  arrow: 'ARROW',
} as const;
export const connectorWidth = scalar(1, 32, 1, 'px', 4);
export const privacyBlurRadius = scalar(1, 40, 1, 'px', 12);
export const privacyBox = {
  x: rectangleFields.x.initial,
  y: 0.45,
  width: rectangleFields.width.initial,
  height: 0.1,
} as const;
export function isGraphicKind(value: unknown): value is GraphicKind {
  return graphicKinds.some((kind) => kind === value);
}
export function isConnector(kind: GraphicKind) {
  return kind === 'line' || kind === 'arrow';
}
export const rectangleColor = /^#[0-9a-fA-F]{8}$/;
export type KeySpeed = { start: number; end: number };
export const keySpeedLimits = { min: 0, max: 2, maxSum: 2 } as const;
export function validKeySpeed({ start, end }: KeySpeed) {
  return (
    Number.isFinite(start) &&
    Number.isFinite(end) &&
    start >= 0 &&
    end >= 0 &&
    start + end <= keySpeedLimits.maxSum
  );
}

export const rectangleTransitions = ['linear', 'ease-in-out', 'hold'] as const;

/** Normalized sampling region on the primary recording, independent of the output transform. */
export const liveFields = {
  sourceX: scalar(0, 1, 0.001, 'fraction', 0.15),
  sourceY: scalar(0, 1, 0.001, 'fraction', 0.4),
  sourceWidth: scalar(0.000001, 1, 0.001, 'fraction', 0.7),
  sourceHeight: scalar(0.000001, 1, 0.001, 'fraction', 0.2),
  shadow: scalar(0, 1, 0.01, 'fraction', 0.3),
};
export const isLiveField = (name: string): name is keyof typeof liveFields =>
  Object.hasOwn(liveFields, name);
