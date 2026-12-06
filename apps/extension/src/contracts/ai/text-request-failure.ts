/** Request-specific failures do not describe provider credential or service health. */
export const AI_TEXT_REQUEST_FAILURE_CODES = [
  'context-window-exceeded',
  'response-truncated',
] as const;
export type AITextRequestFailureCode = (typeof AI_TEXT_REQUEST_FAILURE_CODES)[number];

export function isAITextRequestFailureCode(value: unknown): value is AITextRequestFailureCode {
  return AI_TEXT_REQUEST_FAILURE_CODES.some((code) => code === value);
}
