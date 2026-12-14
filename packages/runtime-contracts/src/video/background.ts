/** Result-time channels of the decorated source window and its scene paint. */
function scalar(min: number, max: number, unit: 'px' | '%' | 'deg', initial: number, step = 1) {
  return { min, max, unit, initial, step };
}
export const windowFields = {
  offsetX: scalar(-100, 100, '%', 0, 0.1),
  offsetY: scalar(-100, 100, '%', 0, 0.1),
  windowScale: scalar(1, 400, '%', 100, 0.1),
  padding: scalar(0, 4096, 'px', 40),
  cornerRadius: scalar(0, 4096, 'px', 12),
  shadowIntensity: scalar(0, 100, '%', 0),
  shadowColor: { format: '#RRGGBBAA', initial: '#475569ff' },
};
export const backgroundFields = {
  solidColor: { format: '#RRGGBBAA' },
  firstColor: { format: '#RRGGBBAA' },
  lastColor: { format: '#RRGGBBAA' },
  angle: scalar(0, 360, 'deg', 135),
  ...windowFields,
};
export type BackgroundChannel = keyof typeof backgroundFields;
export type WindowChannel = keyof typeof windowFields;
export const isBackgroundChannel = (name: string): name is BackgroundChannel =>
  Object.hasOwn(backgroundFields, name);
export const isWindowChannel = (name: string): name is WindowChannel =>
  Object.hasOwn(windowFields, name);
export const windowChannels = Object.keys(windowFields).filter(isWindowChannel);
export const backgroundTransitions = ['linear', 'ease-in-out', 'hold'] as const;
