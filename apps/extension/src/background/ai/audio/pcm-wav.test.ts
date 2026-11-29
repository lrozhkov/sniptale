import { expect, it } from 'vitest';
import { extractPcmSamples, isSupportedPcmContentType, wrapPcmWav } from './pcm-wav';

const ascii = (text: string) => Uint8Array.from(text, (character) => character.charCodeAt(0));

function int16(values: readonly number[]) {
  const bytes = new Uint8Array(values.length * 2);
  const view = new DataView(bytes.buffer);
  values.forEach((value, index) => view.setInt16(index * 2, value, true));
  return bytes;
}

function chunk(id: string, body: Uint8Array, { size = body.length, pad = body.length % 2 } = {}) {
  const bytes = new Uint8Array(8 + body.length + pad);
  bytes.set(ascii(id), 0);
  new DataView(bytes.buffer).setUint32(4, size, true);
  bytes.set(body, 8);
  return bytes;
}

type FormatField = 'tag' | 'channels' | 'rate' | 'byteRate' | 'blockAlign' | 'bits';

function fmt(overrides: Partial<Record<FormatField, number>> = {}, extension?: number) {
  const field = {
    tag: 1,
    channels: 1,
    rate: 24_000,
    byteRate: 48_000,
    blockAlign: 2,
    bits: 16,
    ...overrides,
  };
  const body = new Uint8Array(extension === undefined ? 16 : 18);
  const view = new DataView(body.buffer);
  view.setUint16(0, field.tag, true);
  view.setUint16(2, field.channels, true);
  view.setUint32(4, field.rate, true);
  view.setUint32(8, field.byteRate, true);
  view.setUint16(12, field.blockAlign, true);
  view.setUint16(14, field.bits, true);
  if (extension !== undefined) view.setUint16(16, extension, true);
  return chunk('fmt ', body);
}

function riff(parts: Uint8Array[], { magic = 'RIFF', form = 'WAVE', sizeDelta = 0 } = {}) {
  const length = 12 + parts.reduce((sum, part) => sum + part.length, 0);
  const bytes = new Uint8Array(length);
  bytes.set(ascii(magic), 0);
  new DataView(bytes.buffer).setUint32(4, length - 8 + sizeDelta, true);
  bytes.set(ascii(form), 8);
  let offset = 12;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

const samples = int16([68, -32768, 0, 32767, -1, 6]);
const metadata = ascii('INFOISFTsynthetic'); // An odd metadata length exercises padding.

it('wraps signed, silent and extreme samples in a precise mono 24 kHz WAV header', async () => {
  const pcm = new Uint8Array(48_000);
  const samples = new DataView(pcm.buffer);
  for (const [index, value] of [-32768, -1, 0, 1, 32767].entries())
    samples.setInt16(index * 2, value, true);
  const blob = wrapPcmWav(pcm);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(bytes.buffer);
  const tag = (start: number, end: number) => new TextDecoder().decode(bytes.subarray(start, end));
  expect(blob.type).toBe('audio/wav');
  expect(blob.size).toBe(48_044);
  expect(tag(0, 4)).toBe('RIFF');
  expect(view.getUint32(4, true)).toBe(blob.size - 8);
  expect(tag(8, 16)).toBe('WAVEfmt ');
  expect(view.getUint32(16, true)).toBe(16);
  expect(view.getUint16(20, true)).toBe(1);
  expect(view.getUint16(22, true)).toBe(1);
  expect(view.getUint32(24, true)).toBe(24_000);
  expect(view.getUint32(28, true)).toBe(48_000);
  expect(view.getUint16(32, true)).toBe(2);
  expect(view.getUint16(34, true)).toBe(16);
  expect(tag(36, 40)).toBe('data');
  expect(view.getUint32(40, true)).toBe(pcm.length);
  expect(view.getUint32(40, true) / view.getUint32(28, true)).toBe(1);
  expect(bytes.subarray(44)).toEqual(pcm);
});

it.each([0, 1, 3])('rejects incomplete aggregate length %s', (length) => {
  expect(() => wrapPcmWav(new Uint8Array(length))).toThrow('invalid-response');
});

it.each([new Uint8Array(0), new Uint8Array(3), int16([18770]), int16([68, 6]), ascii('RIF')])(
  'passes raw sample payload %# through as the same view',
  (raw) => {
    expect(extractPcmSamples(raw)).toBe(raw);
  }
);

it.each<[string, Uint8Array[]]>([
  ['canonical', [fmt(), chunk('data', samples)]],
  ['zero-length format extension', [fmt({}, 0), chunk('data', samples)]],
  [
    'ancillary chunks around every required chunk',
    [
      chunk('JUNK', new Uint8Array(3)),
      fmt(),
      chunk('LIST', metadata),
      chunk('data', samples),
      chunk('LIST', metadata),
    ],
  ],
  ['odd trailing metadata after data', [fmt(), chunk('data', samples), chunk('id3 ', metadata)]],
])('extracts exactly the data samples from a %s container', async (_name, parts) => {
  const container = riff(parts);
  const extracted = extractPcmSamples(container);
  expect(extracted.buffer).toBe(container.buffer);
  expect(extracted).toEqual(samples);
  const bytes = new Uint8Array(await wrapPcmWav(extracted).arrayBuffer());
  const view = new DataView(bytes.buffer);
  expect(bytes.length).toBe(44 + samples.length);
  expect(view.getUint32(40, true) / 2).toBe(6);
  expect(view.getInt16(44, true)).toBe(68);
  expect(view.getInt16(bytes.length - 2, true)).toBe(6);
  expect(bytes.subarray(44)).toEqual(samples);
});

it.each<[string, Uint8Array<ArrayBuffer>]>([
  ['a bare signature', ascii('RIFF')],
  ['a declared size beyond the payload', riff([fmt(), chunk('data', samples)], { sizeDelta: 2 })],
  [
    'a declared size before the payload end',
    riff([fmt(), chunk('data', samples)], { sizeDelta: -2 }),
  ],
  ['a big-endian container', riff([fmt(), chunk('data', samples)], { magic: 'RIFX' })],
  ['a 64-bit container', riff([fmt(), chunk('data', samples)], { magic: 'RF64' })],
  ['a non-WAVE form', riff([fmt(), chunk('data', samples)], { form: 'AVI ' })],
  ['a truncated data chunk', riff([fmt(), chunk('data', samples, { size: samples.length + 2 })])],
  ['a truncated chunk header', riff([fmt(), chunk('data', samples), ascii('LIST')])],
  [
    'a missing pad byte',
    riff([fmt(), chunk('data', samples), chunk('LIST', metadata, { pad: 0 })]),
  ],
  [
    'an invalid chunk identifier',
    riff([fmt(), chunk('\u0000\u0001ab', new Uint8Array(2)), chunk('data', samples)]),
  ],
  ['a missing format', riff([chunk('data', samples)])],
  ['data before format', riff([chunk('data', samples), fmt()])],
  ['a missing data chunk', riff([fmt(), chunk('LIST', metadata)])],
  ['a duplicate format', riff([fmt(), fmt(), chunk('data', samples)])],
  ['a duplicate data chunk', riff([fmt(), chunk('data', samples), chunk('data', samples)])],
  ['48 kHz', riff([fmt({ rate: 48_000, byteRate: 96_000 }), chunk('data', samples)])],
  ['stereo', riff([fmt({ channels: 2, blockAlign: 4, byteRate: 96_000 }), chunk('data', samples)])],
  ['8-bit', riff([fmt({ bits: 8, blockAlign: 1, byteRate: 24_000 }), chunk('data', samples)])],
  [
    'float',
    riff([fmt({ tag: 3, bits: 32, blockAlign: 4, byteRate: 96_000 }), chunk('data', samples)]),
  ],
  ['extensible', riff([fmt({ tag: 0xfffe }), chunk('data', samples)])],
  ['an inconsistent byte rate', riff([fmt({ byteRate: 24_000 }), chunk('data', samples)])],
  ['an inconsistent block alignment', riff([fmt({ blockAlign: 1 }), chunk('data', samples)])],
  ['a non-empty format extension', riff([fmt({}, 22), chunk('data', samples)])],
  ['a short format chunk', riff([chunk('fmt ', new Uint8Array(14)), chunk('data', samples)])],
  ['odd sample bytes', riff([fmt(), chunk('data', samples.subarray(0, 5))])],
  ['empty data', riff([fmt(), chunk('data', new Uint8Array(0))])],
])('refuses a PCM container with %s', (_name, payload) => {
  expect(() => wrapPcmWav(extractPcmSamples(payload))).toThrow('invalid-response');
});

it.each([
  'audio/pcm',
  ' Audio/PCM ; RATE="24000"; CHANNELS=1 ',
  'audio/pcm; samplerate=24000; channels=1',
  'audio/pcm; sample-rate=24000; sample_rate=24000; charset=binary;',
])('accepts only the configured profile for %s', (mime) => {
  expect(isSupportedPcmContentType(mime)).toBe(true);
});

it.each([
  null,
  '',
  'audio/L16',
  'audio/wav',
  'application/octet-stream',
  'text/html',
  'audio/pcm; rate=48000',
  'audio/pcm; channels=2',
  'audio/pcm; samplerate=0',
  'audio/pcm; rate=24000; rate=44100',
  'audio/pcm; channels=mono',
  'audio/pcm; sample_rate=NaN',
  'audio/pcm; rate',
])('rejects unsupported or contradictory content type %s', (mime) => {
  expect(isSupportedPcmContentType(mime)).toBe(false);
});
