export const PCM_WAV_HEADER_BYTES = 44;
const PCM_SAMPLE_RATE = 24_000;
const PCM_BYTES_PER_SAMPLE = 2;
const RIFF_SIGNATURES: readonly string[] = ['RIFF', 'RIFX', 'RF64'];

/** This wire profile is S16LE/24 kHz/mono; declared alternatives are not reinterpreted. */
export function isSupportedPcmContentType(contentType: string | null): boolean {
  if (!contentType) return false;
  const [essence, ...parameters] = contentType.split(';');
  if (essence?.trim().toLowerCase() !== 'audio/pcm') return false;
  for (const parameter of parameters) {
    if (!parameter.trim()) continue;
    const equals = parameter.indexOf('=');
    if (equals <= 0) return false;
    const name = parameter.slice(0, equals).trim().toLowerCase();
    const value = parameter
      .slice(equals + 1)
      .trim()
      .replace(/^"(.*)"$/u, '$1');
    const expected =
      name === 'channels'
        ? 1
        : ['rate', 'samplerate', 'sample-rate', 'sample_rate'].includes(name)
          ? PCM_SAMPLE_RATE
          : null;
    if (expected !== null && (!/^\d+$/u.test(value) || Number(value) !== expected)) return false;
  }
  return true;
}

/** Reads one printable RIFF identifier, or returns null for truncated or non-identifier bytes. */
function readFourCc(bytes: Uint8Array, offset: number): string | null {
  if (offset + 4 > bytes.byteLength) return null;
  let id = '';
  for (let index = offset; index < offset + 4; index += 1) {
    const code = bytes[index] ?? 0;
    if (code < 0x20 || code > 0x7e) return null;
    id += String.fromCharCode(code);
  }
  return id;
}

/** Admits only the plain PCM format of this wire profile. The chunk bounds are checked by the caller. */
function isSupportedPcmFormat(view: DataView, offset: number, size: number): boolean {
  if (size !== 16 && !(size === 18 && view.getUint16(offset + 16, true) === 0)) return false;
  return (
    view.getUint16(offset, true) === 1 &&
    view.getUint16(offset + 2, true) === 1 &&
    view.getUint32(offset + 4, true) === PCM_SAMPLE_RATE &&
    view.getUint32(offset + 8, true) === PCM_SAMPLE_RATE * PCM_BYTES_PER_SAMPLE &&
    view.getUint16(offset + 12, true) === PCM_BYTES_PER_SAMPLE &&
    view.getUint16(offset + 14, true) === 16
  );
}

/**
 * Returns the sample bytes of an admitted PCM payload without copying or changing them.
 * A raw stream passes through. A payload with a RIFF-family signature must be exactly one
 * little-endian RIFF/WAVE container of this wire profile: only its data chunk is returned and
 * valid ancillary chunks are discarded. Other or inconsistent containers are refused.
 */
export function extractPcmSamples(payload: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  const signature = readFourCc(payload, 0);
  if (signature === null || !RIFF_SIGNATURES.includes(signature)) return payload;
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  if (
    signature !== 'RIFF' ||
    payload.byteLength < 12 ||
    view.getUint32(4, true) !== payload.byteLength - 8 ||
    readFourCc(payload, 8) !== 'WAVE'
  )
    throw new Error('invalid-response');
  let hasFormat = false;
  let samples: Uint8Array<ArrayBuffer> | null = null;
  for (let offset = 12; offset < payload.byteLength;) {
    const id = readFourCc(payload, offset);
    if (id === null || offset + 8 > payload.byteLength) throw new Error('invalid-response');
    const size = view.getUint32(offset + 4, true);
    const start = offset + 8;
    const next = start + size + (size % 2);
    if (next > payload.byteLength) throw new Error('invalid-response');
    if (id === 'fmt ') {
      if (hasFormat || !isSupportedPcmFormat(view, start, size))
        throw new Error('invalid-response');
      hasFormat = true;
    } else if (id === 'data') {
      if (!hasFormat || samples) throw new Error('invalid-response');
      samples = payload.subarray(start, start + size);
    }
    offset = next;
  }
  if (!samples) throw new Error('invalid-response');
  return samples;
}

/** Adds a RIFF header without transforming samples or allocating another complete audio buffer. */
export function wrapPcmWav(pcm: Uint8Array<ArrayBuffer>): Blob {
  if (
    pcm.byteLength === 0 ||
    pcm.byteLength % PCM_BYTES_PER_SAMPLE !== 0 ||
    pcm.byteLength > 0xffff_ffff - 36
  )
    throw new Error('invalid-response');
  const header = new Uint8Array(PCM_WAV_HEADER_BYTES);
  const view = new DataView(header.buffer);
  const text = new TextEncoder();
  header.set(text.encode('RIFF'), 0);
  view.setUint32(4, pcm.byteLength + 36, true);
  header.set(text.encode('WAVEfmt '), 8);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, PCM_SAMPLE_RATE, true);
  view.setUint32(28, PCM_SAMPLE_RATE * PCM_BYTES_PER_SAMPLE, true);
  view.setUint16(32, PCM_BYTES_PER_SAMPLE, true);
  view.setUint16(34, 16, true);
  header.set(text.encode('data'), 36);
  view.setUint32(40, pcm.byteLength, true);
  return new Blob([header, pcm], { type: 'audio/wav' });
}
