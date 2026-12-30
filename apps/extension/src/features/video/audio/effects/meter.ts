import { z } from 'zod';

/** Fixed processor in the same local module as the playback effects. */
export const AUDIO_METER_PROCESSOR = 'sniptale-audio-meter-v1';

const frame = z.number().int().nonnegative();
const peak = z.strictObject({ frame, value: z.number().finite().nonnegative() });
const meterWindow = z.strictObject({
  generation: z.number().int().positive(),
  start: frame,
  end: frame,
  channels: z.array(peak).min(1).max(2),
  overload: peak.extend({ channel: z.literal([0, 1]) }).nullable(),
});

/** Only extrema and graph frames cross the meter port. PCM stays on the rendering thread. */
export type AudioMeterWindow = z.infer<typeof meterWindow>;

/** Reject inconsistent windows before advancing the host's session clock or overload record. */
export function parseAudioMeterWindow(value: unknown): AudioMeterWindow | null {
  const parsed = meterWindow.safeParse(value);
  if (!parsed.success) return null;
  const { start, end, channels, overload } = parsed.data;
  if (end <= start || end - start > 8192) return null;
  if (channels.some((item) => item.frame < start || item.frame >= end)) return null;
  if (overload) {
    const channel = channels[overload.channel];
    if (
      !channel ||
      overload.value <= 1 ||
      overload.value > channel.value ||
      overload.frame < start ||
      overload.frame > channel.frame ||
      channels.some((item) => item.value > 1 && item.frame < overload.frame)
    )
      return null;
  } else if (channels.some((item) => item.value > 1)) return null;
  return parsed.data;
}
