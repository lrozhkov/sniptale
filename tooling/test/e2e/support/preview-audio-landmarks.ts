import { expect, type Locator, type Page } from '@playwright/test';
import { translate } from './catalog-fixture';
import { readFixtureReviewWorkspace } from './quick-editor-media-fixture';
import { captureVisiblePreview } from './preview-visible-frames';
import { observePreviewAudioAlignment } from './preview-audio-alignment';
import { previewAudioPilot, type PreviewAudioLevel } from './preview-audio-levels';
import {
  replayReviewHistory,
  reviewAdvancedContentBaseline,
} from '../../../../apps/extension/src/features/video/review/document';

type Lane = 'voiceover' | 'music';
type Landmark = 'original' | Lane;
export type AudioScene = 'calibration' | Landmark | 'mix' | 'staggered';
const tones = { original: 880, voiceover: 2000, music: 4000 } as const;
const phases = { voiceover: 0.2, music: 0.4 } as const;

function landmarkWave(lane: Lane, measureFades: boolean) {
  const rate = 16000,
    frames = 36 * rate;
  const wave = Buffer.alloc(44 + 2 * frames);
  wave.write('RIFF', 0);
  wave.writeUInt32LE(wave.length - 8, 4);
  wave.write('WAVEfmt ', 8);
  wave.writeUInt32LE(16, 16);
  wave.writeUInt16LE(1, 20);
  wave.writeUInt16LE(1, 22);
  wave.writeUInt32LE(rate, 24);
  wave.writeUInt32LE(2 * rate, 28);
  wave.writeUInt16LE(2, 32);
  wave.writeUInt16LE(16, 34);
  wave.write('data', 36);
  wave.writeUInt32LE(2 * frames, 40);
  for (let frame = 0; frame < frames; frame++) {
    const time = (frame % rate) / rate;
    const t = time - phases[lane];
    const pulse =
      t < 0 || t >= 0.08
        ? 0
        : 10000 *
          Math.min(1, t / 0.002, (0.08 - t) / 0.002) *
          Math.sin(2 * Math.PI * tones[lane] * t);
    const pilot = measureFades
      ? 32767 *
        previewAudioPilot.amplitude *
        Math.sin(2 * Math.PI * previewAudioPilot.frequencies[lane] * time)
      : 0;
    wave.writeInt16LE(Math.round(pulse + pilot), 44 + 2 * frame);
  }
  return wave;
}

export async function importPreviewAudio(
  page: Page,
  dialog: Locator,
  scene: AudioScene,
  measureFades = false
) {
  for (const lane of ['voiceover', 'music'] as const) {
    if (scene !== 'mix' && scene !== 'staggered' && scene !== lane) continue;
    const header = dialog.locator('[data-review-header-track="' + lane + '"]');
    const key =
      lane === 'music' ? 'gallery.videoReview.musicLibrary' : 'gallery.videoReview.audioImport';
    await header.locator('[data-review-track-select]').click();
    await dialog.getByRole('button', { name: translate(key, 'en'), exact: true }).click();
    const library = dialog.locator('[data-audio-library-drawer]');
    await expect(
      library.getByRole('heading', { name: translate(key, 'en'), exact: true })
    ).toBeVisible();
    await library.locator('input[type="file"]').setInputFiles({
      name: lane + '-landmark.wav',
      mimeType: 'audio/wav',
      buffer: landmarkWave(lane, measureFades),
    });
    await expect(library).toHaveCount(0);
    await expect
      .poll(async () => {
        const row = await readFixtureReviewWorkspace(page);
        return (
          row &&
          replayReviewHistory(
            row.history,
            row.cursor,
            row.source,
            reviewAdvancedContentBaseline(row.advanced)
          ).advancedContent.audio[lane].length
        );
      })
      .toBe(1);
  }
}

interface AudioLandmarks {
  sampleRate: number;
  framesRead: number;
  missingFrames: number;
  clockPairs: number;
  maxClockStepMs: number;
  onsetsMs: Record<Landmark, number[]>;
  levels?: PreviewAudioLevel[];
}

interface OutputProbe {
  start(): void;
  end(): AudioLandmarks[];
}

/** Observe PCM connected to the browser destination and timestamp it against its physical output estimate. */
export async function installPreviewAudioProbe(page: Page, measureFades = false) {
  await page.addInitScript(
    ({ frequencies, pilots }) => {
      if (window !== window.top) return;
      type Slice = { start: number; pcm: Float32Array };
      type Stamp = { frame: number; ms: number };
      type Bus = {
        sources: Set<AudioNode>;
        analyser: AnalyserNode;
        samples: Float32Array<ArrayBuffer>;
        lastFrame: number;
        slices: Slice[];
        stamps: Stamp[];
        missing: number;
        framesRead: number;
      };
      const buses = new Map<AudioContext, Bus>();
      const connect = AudioNode.prototype.connect;
      const disconnect = AudioNode.prototype.disconnect;
      let timer: number | undefined;
      function observe(node: AudioNode, destination: unknown) {
        const context = node.context;
        if (!(context instanceof AudioContext) || destination !== context.destination) return;
        let bus = buses.get(context);
        if (!bus) {
          const analyser = context.createAnalyser();
          analyser.fftSize = 16384;
          bus = {
            sources: new Set(),
            analyser,
            samples: new Float32Array(analyser.fftSize),
            lastFrame: 0,
            slices: [],
            stamps: [],
            missing: 0,
            framesRead: 0,
          };
          buses.set(context, bus);
        }
        if (!bus.sources.has(node)) {
          bus.sources.add(node);
          Reflect.apply(connect, node, [bus.analyser]);
        }
      }
      Object.defineProperty(AudioNode.prototype, 'connect', {
        ...Object.getOwnPropertyDescriptor(AudioNode.prototype, 'connect'),
        value(this: AudioNode, ...args: unknown[]) {
          const result = Reflect.apply(connect, this, args);
          observe(this, args[0]);
          return result;
        },
      });
      Object.defineProperty(AudioNode.prototype, 'disconnect', {
        ...Object.getOwnPropertyDescriptor(AudioNode.prototype, 'disconnect'),
        value(this: AudioNode, ...args: unknown[]) {
          const result = Reflect.apply(disconnect, this, args);
          const context = this.context;
          if (
            context instanceof AudioContext &&
            (!args.length || args[0] === context.destination || args[0] === 0)
          ) {
            const bus = buses.get(context);
            if (bus?.sources.delete(this) && args[0] === context.destination) {
              Reflect.apply(disconnect, this, [bus.analyser]);
            }
          }
          return result;
        },
      });
      function sample() {
        for (const [context, bus] of buses) {
          if (context.state !== 'running') continue;
          const rate = context.sampleRate;
          const end = Math.round(context.currentTime * rate);
          if (end <= bus.lastFrame) continue;
          const start = Math.max(bus.lastFrame, end - bus.samples.length);
          bus.missing += start - bus.lastFrame;
          bus.analyser.getFloatTimeDomainData(bus.samples);
          // Cap retained mono PCM at 60 seconds per Play, even if a test is interrupted.
          if (bus.framesRead + end - start <= 60 * rate) {
            bus.slices.push({ start, pcm: bus.samples.slice(bus.samples.length - (end - start)) });
            bus.framesRead += end - start;
          } else bus.missing += end - start;
          bus.lastFrame = end;
          const stamp = context.getOutputTimestamp?.();
          if (stamp?.contextTime && stamp.performanceTime) {
            bus.stamps.push({
              frame: stamp.contextTime * rate,
              ms: performance.timeOrigin + stamp.performanceTime,
            });
          }
        }
      }
      function finish(context: AudioContext, bus: Bus): AudioLandmarks {
        const rate = context.sampleRate;
        const windowFrames = Math.round(rate * 0.01);
        const entries = Object.entries(frequencies) as [Landmark, number][];
        const coefficients = [...entries.map(([, frequency]) => frequency), ...(pilots ?? [])].map(
          (frequency) => 2 * Math.cos((2 * Math.PI * frequency) / rate)
        );
        const onsetsMs: Record<Landmark, number[]> = { original: [], voiceover: [], music: [] };
        const last = [false, false, false];
        const levels: PreviewAudioLevel[] = [];
        const a = coefficients.map(() => 0),
          b = coefficients.map(() => 0);
        function level(index: number) {
          const power =
            a[index]! ** 2 + b[index]! ** 2 - coefficients[index]! * a[index]! * b[index]!;
          return (2 * Math.sqrt(Math.max(0, power))) / windowFrames;
        }
        function timestamp(frame: number) {
          const clock = bus.stamps.reduce((best, stamp) =>
            Math.abs(stamp.frame - frame) < Math.abs(best.frame - frame) ? stamp : best
          );
          return clock.ms + (1000 * (frame - clock.frame)) / rate;
        }
        let fill = 0,
          previousEnd = -1;
        for (const slice of bus.slices) {
          if (slice.start !== previousEnd) {
            a.fill(0);
            b.fill(0);
            last.fill(false);
            fill = 0;
          }
          for (let offset = 0; offset < slice.pcm.length; offset++) {
            const value = slice.pcm[offset]!;
            for (let k = 0; k < coefficients.length; k++) {
              const next = value + coefficients[k]! * a[k]! - b[k]!;
              b[k] = a[k]!;
              a[k] = next;
            }
            if (++fill < windowFrames) continue;
            const frame = slice.start + offset + 1 - windowFrames / 2;
            for (const [k, [lane]] of entries.entries()) {
              const present = level(k) > 0.045;
              if (present && !last[k] && bus.stamps.length) onsetsMs[lane].push(timestamp(frame));
              last[k] = present;
            }
            if (pilots && bus.stamps.length)
              levels.push({
                ms: timestamp(frame),
                voiceover: level(entries.length),
                music: level(entries.length + 1),
              });
            a.fill(0);
            b.fill(0);
            fill = 0;
          }
          previousEnd = slice.start + slice.pcm.length;
        }
        const offsets = bus.stamps.map((s) => s.ms - (1000 * s.frame) / rate);
        return {
          sampleRate: rate,
          framesRead: bus.framesRead,
          missingFrames: bus.missing,
          clockPairs: offsets.length,
          maxClockStepMs: offsets.reduce(
            (max, v, i) => (i ? Math.max(max, Math.abs(v - offsets[i - 1]!)) : max),
            0
          ),
          onsetsMs,
          ...(pilots ? { levels } : {}),
        };
      }
      const probe: OutputProbe = {
        start() {
          if (timer !== undefined) throw new Error('Audio landmark observation already active.');
          for (const [context, bus] of buses) {
            bus.lastFrame = Math.round(context.currentTime * context.sampleRate);
            bus.slices = [];
            bus.stamps = [];
            bus.missing = 0;
            bus.framesRead = 0;
          }
          timer = window.setInterval(sample, 45);
        },
        end() {
          window.clearInterval(timer);
          timer = undefined;
          sample();
          return Array.from(buses, ([context, bus]) => {
            const output = finish(context, bus);
            bus.slices = [];
            return output;
          }).filter((b) => b.framesRead > 0);
        },
      };
      Reflect.set(window, 'sniptaleTestPreviewAudio', probe);
    },
    {
      frequencies: tones,
      pilots: measureFades
        ? [previewAudioPilot.frequencies.voiceover, previewAudioPilot.frequencies.music]
        : null,
    }
  );
}

export function startPreviewAudioProbe(page: Page) {
  return page.evaluate(() =>
    (Reflect.get(window, 'sniptaleTestPreviewAudio') as OutputProbe).start()
  );
}

export function endPreviewAudioProbe(page: Page) {
  return page.evaluate(() =>
    (Reflect.get(window, 'sniptaleTestPreviewAudio') as OutputProbe).end()
  );
}

/** Calibrate the screen observer against unedited native playback without passing through Gallery's renderer or audio engine. */
export async function nativePreviewAudioReference(
  page: Page,
  galleryVideo: Locator,
  front: Locator,
  size: { width: number; height: number; fps: number },
  duration: number
) {
  const bounds = await front.boundingBox();
  if (!bounds) throw new Error('The Gallery reference rectangle is unavailable.');
  const src = await galleryVideo.evaluate((video: HTMLVideoElement) => video.currentSrc);
  const reference = await page.context().newPage();
  try {
    await installPreviewAudioProbe(reference);
    const url = new URL('/preview-native-audio-reference', page.url()).href;
    await reference.route(url, (route) =>
      route.fulfill({
        contentType: 'text/html',
        body:
          '<!doctype html><meta charset="utf-8">' +
          '<title>Native video timing reference</title><video></video><button>Play</button>',
      })
    );
    await reference.goto(url);
    await reference.bringToFront();
    const video = reference.locator('video');
    await video.evaluate(
      (element: HTMLVideoElement, input) => {
        Object.assign(element.style, {
          position: 'fixed',
          left: input.bounds.x + 'px',
          top: input.bounds.y + 'px',
          width: input.bounds.width + 'px',
          height: input.bounds.height + 'px',
        });
        element.src = input.src;
        const context = new AudioContext({ sampleRate: 48000 });
        const source = context.createMediaElementSource(element);
        source.connect(context.destination);
        document.querySelector('button')!.onclick = () => {
          void context.resume().then(() => element.play());
        };
      },
      { bounds, src }
    );
    await expect
      .poll(() => video.evaluate((element: HTMLVideoElement) => element.readyState))
      .toBeGreaterThanOrEqual(2);
    const results = [];
    for (const play of ['1', '2']) {
      await video.evaluate((element: HTMLVideoElement) => {
        element.currentTime = 0;
      });
      await expect
        .poll(() =>
          video.evaluate(
            (element: HTMLVideoElement) => !element.seeking && element.currentTime === 0
          )
        )
        .toBe(true);
      const capture = await captureVisiblePreview(reference, video, size);
      try {
        await startPreviewAudioProbe(reference);
        await reference.getByRole('button', { name: 'Play' }).click();
        await expect
          .poll(() => video.evaluate((element: HTMLVideoElement) => !element.paused))
          .toBe(true);
        const clock = await video.evaluate(
          (element: HTMLVideoElement, ms) =>
            new Promise<{
              window: { start: number; end: number };
              displayClock: { time: number; elapsedMs: number }[];
              nativeFlashFrames: {
                mediaTime: number;
                submittedMs: number;
                expectedDisplayMs: number;
              }[];
            }>((resolve) => {
              const start = performance.now(),
                displayClock: { time: number; elapsedMs: number }[] = [];
              const nativeFlashFrames: {
                mediaTime: number;
                submittedMs: number;
                expectedDisplayMs: number;
              }[] = [];
              const observeFrame: VideoFrameRequestCallback = (_now, frame) => {
                // The source's white square starts at each whole second. The WebM time base is 1 ms.
                if (Math.abs(frame.mediaTime - Math.round(frame.mediaTime)) < 0.001) {
                  nativeFlashFrames.push({
                    mediaTime: frame.mediaTime,
                    submittedMs: performance.timeOrigin + frame.presentationTime,
                    expectedDisplayMs: performance.timeOrigin + frame.expectedDisplayTime,
                  });
                }
                callback = element.requestVideoFrameCallback(observeFrame);
              };
              let callback = element.requestVideoFrameCallback(observeFrame);
              const tick = () => {
                const now = performance.now();
                displayClock.push({ time: element.currentTime, elapsedMs: now - start });
                if (now - start < ms) requestAnimationFrame(tick);
                else {
                  element.cancelVideoFrameCallback(callback);
                  resolve({
                    window: {
                      start: performance.timeOrigin + start,
                      end: performance.timeOrigin + now,
                    },
                    displayClock,
                    nativeFlashFrames,
                  });
                }
              };
              tick();
            }),
          duration
        );
        let output: AudioLandmarks[] = [];
        const pixels = await capture.finish(clock.window, async () => {
          await video.evaluate((element: HTMLVideoElement) => element.pause());
          output = await endPreviewAudioProbe(reference);
        });
        const observation = {
          scene: 'calibration' as const,
          ...clock,
          flashesMs: pixels.flashesMs,
          output,
        };
        results.push({
          play,
          observation,
          alignment: observePreviewAudioAlignment(observation, pixels.valid, {
            samplesMs: pixels.captureTimesMs,
            frameMs: 1000 / size.fps,
          }),
        });
      } finally {
        await capture.dispose();
      }
    }
    return results;
  } finally {
    await reference.close();
  }
}
