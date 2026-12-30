import {
  idleIcon,
  type ActionCaption,
  type ActionIcon,
} from '../../../../../application/action-indicator';
import { loadActionFrames, pausedIcon, recordingIcon } from './frames';

type Phase = 'idle' | 'preparing' | 'recording' | 'paused' | 'saving';
type Step = readonly [atMs: number, frame: number];
type Show = (value: (ActionCaption & { icon: ActionIcon; fallback: ActionIcon }) | null) => void;

const start: readonly Step[] = [
  [0, 1],
  [66, 2],
  [132, 3],
  [198, 4],
  [273, 5],
  [337, 6],
  [411, 7],
  [474, 8],
  [540, 9],
  [670, 9],
];
const pause: readonly Step[] = [
  [0, 10],
  [58, 11],
  [116, 12],
  [174, 13],
];
const resume: readonly Step[] = [
  [0, 12],
  [58, 11],
  [116, 10],
  [174, 9],
];

function reverse(from: number, paused: boolean): Step[] {
  const order = paused
    ? [13, 14, 15, 16, 4, 3, 2, 1, 0]
    : [9, 8, 7, 6, 5, 4, 3, 2, 1, 0].slice(9 - Math.min(9, from));
  return order.map((frame, i) => [i * 55, frame]);
}

function transition(before: Phase, next: Phase, frame: number) {
  if (next === 'recording' && before === 'preparing') return { steps: start, hideTimer: true };
  if (next === 'paused' && before === 'recording') return { steps: pause, hideTimer: false };
  if (next === 'recording' && before === 'paused') return { steps: resume, hideTimer: false };
  if ((next === 'saving' || next === 'idle') && (before === 'recording' || before === 'paused')) {
    return { steps: reverse(frame, before === 'paused'), hideTimer: true };
  }
  return null;
}

/** A transition changes only the presentation. Recording state supplies every timer value. */
export function createRecordingMotion(show: Show, load = loadActionFrames) {
  let phase: Phase = 'idle';
  let caption: ActionCaption = { title: '', text: '' };
  let frames: readonly ActionIcon[] | undefined;
  let loading = false;
  let frame = 0;
  let hidden = false;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let revision = 0;

  function paint() {
    if (phase === 'idle' && frame === 0) {
      show(null);
      return;
    }
    const fallback =
      phase === 'recording' ? recordingIcon : phase === 'paused' ? pausedIcon : idleIcon;
    const icon = frame === 0 ? idleIcon : (frames?.[frame] ?? fallback);
    show({ ...caption, icon, fallback, text: hidden ? '' : caption.text });
  }

  function prepare() {
    if (frames || loading) return;
    loading = true;
    void load().then(
      (result) => {
        frames = result;
        loading = false;
        // A late decoder may improve the current frame but cannot replay an old transition.
        if (frame) paint();
      },
      () => {
        loading = false;
      }
    );
  }

  function play(steps: readonly Step[], hideTimer: boolean) {
    const playback = revision;
    const origin = performance.now();
    function advance(i: number) {
      if (revision !== playback) return;
      frame = steps[i]![1];
      const next = steps[i + 1];
      hidden = hideTimer && !!next;
      paint();
      if (next) {
        timeout = setTimeout(
          () => advance(i + 1),
          Math.max(0, origin + next[0] - performance.now())
        );
      }
    }
    advance(0);
  }

  return (next: Phase, value: ActionCaption) => {
    const before = phase;
    if (next !== 'paused' || before !== 'paused') caption = value;
    phase = next;
    if (before === next || (before === 'saving' && next === 'idle')) return paint();
    revision++;
    clearTimeout(timeout);
    if (next !== 'saving' && next !== 'idle') prepare();
    const change = transition(before, next, frame);
    if (change) return play(change.steps, change.hideTimer);
    // A worker joining an existing session should publish its stable frame directly.
    frame = next === 'recording' ? 9 : next === 'paused' ? 13 : 0;
    hidden = false;
    paint();
  };
}
